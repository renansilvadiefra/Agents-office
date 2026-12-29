import { AppConfigV1, AuditReceiptDto } from '../../shared/types';
import { GoogleWorkspaceGateway } from '../googleClients';
import {
  generateSecureTemporaryPassword,
  PlanOutcome,
  SkillWorker
} from '../policyKernel';
import { buildAppendRow, validateSheetHeadersAndFormulas } from './sheetValidator';

export class OffboardingWorker implements SkillWorker {
  readonly name = 'offboarding' as const;

  constructor(
    private readonly gateway: GoogleWorkspaceGateway,
    private readonly getConfig: () => AppConfigV1
  ) {}

  async plan(
    params: Record<string, unknown>,
    operatorEmail: string
  ): Promise<PlanOutcome> {
    const targetEmail = String(params.userEmail ?? params.email ?? '')
      .trim()
      .toLowerCase();

    if (!targetEmail) {
      return {
        kind: 'missing_slots',
        prompt: 'Informe o e-mail exato do colaborador a ser inativado (ex.: nome@empresa.com.br).',
        missingSlots: ['e-mail a inativar']
      };
    }

    const cfg = this.getConfig();
    if (!targetEmail.endsWith(`@${cfg.domain}`)) {
      throw new Error(
        `Formato inválido: "${targetEmail}" não pertence ao domínio @${cfg.domain}.`
      );
    }

    if (
      targetEmail === operatorEmail.toLowerCase() ||
      cfg.protectedAccounts.map((a) => a.toLowerCase()).includes(targetEmail)
    ) {
      throw new Error(
        ` Operação bloqueada: "${targetEmail}" consta na lista de contas protegidas / operador atual.`
      );
    }

    const user = await this.gateway.getUser(targetEmail);
    if (!user) {
      throw new Error(
        `Conta "${targetEmail}" não encontrada no Google Workspace Directory.`
      );
    }

    if (user.isAdmin || user.isDelegatedAdmin) {
      throw new Error(
        `Bloqueio de segurança: "${targetEmail}" possui privilégios de Administrador no Workspace e não pode ser inativada pelo assistente.`
      );
    }

    if (user.orgUnitPath === cfg.inactiveOuPath) {
      throw new Error(
        `A conta "${targetEmail}" já se encontra na Unidade Organizacional ${cfg.inactiveOuPath}.`
      );
    }

    // Validate audit sheet headers upfront during plan() so commit won't fail on broken columns
    const auditProfile = cfg.sheets.offboardingAudit;
    const auditSnap = await this.gateway.readSheetTable(
      auditProfile.spreadsheetId,
      auditProfile.sheetName
    );
    validateSheetHeadersAndFormulas(auditSnap, auditProfile);

    return {
      kind: 'mutation_preview',
      title: 'Desligamento de Conta Google Workspace (Offboarding)',
      summary: `Mover ${user.fullName} (${user.primaryEmail}) para ${cfg.inactiveOuPath}, redefinir senha aleatória, encerrar sessões e gravar auditoria.`,
      diffs: [
        { label: 'Nome Completo', after: user.fullName },
        { label: 'Conta Alvo', after: user.primaryEmail },
        {
          label: 'Unidade Organizacional (OU)',
          before: user.orgUnitPath,
          after: cfg.inactiveOuPath
        },
        {
          label: 'Senha & Sessões',
          before: 'Ativas',
          after: 'Senha aleatória CSPRNG local + users.signOut'
        },
        {
          label: 'Auditoria Planilha',
          after: `${auditProfile.sheetName} (append-only, zero linhas apagadas)`
        }
      ],
      warnings: [
        'A senha anterior do colaborador será substituída imediatamente e todas as sessões web/mobile serão desconectadas.'
      ],
      commitPayload: {
        primaryEmail: user.primaryEmail,
        fullName: user.fullName,
        previousOuPath: user.orgUnitPath,
        targetOuPath: cfg.inactiveOuPath,
        suspendAccount: cfg.suspendOnOffboarding
      },
      preMutationSnapshot: {
        primaryEmail: user.primaryEmail,
        previousOuPath: user.orgUnitPath,
        previousSuspended: user.suspended
      }
    };
  }

  /**
   * Step indices:
   * 0 -> Move OU + random CSPRNG password reset
   * 1 -> users.signOut
   * 2 -> Append immutable audit row to Auditoria_Desligamentos
   */
  async commit(
    traceId: string,
    commitPayload: Record<string, unknown>,
    startStep: number,
    operatorEmail: string,
    onStepProgress: (step: number, partialReceipt?: unknown, secrets?: string[]) => void
  ): Promise<AuditReceiptDto> {
    const primaryEmail = String(commitPayload.primaryEmail);
    const previousOuPath = String(commitPayload.previousOuPath);
    const targetOuPath = String(commitPayload.targetOuPath);
    const suspendAccount = Boolean(commitPayload.suspendAccount);

    if (startStep <= 0) {
      const randomPwd = generateSecureTemporaryPassword();
      await this.gateway.updateUserOffboarding({
        primaryEmail,
        orgUnitPath: targetOuPath,
        password: randomPwd,
        suspended: suspendAccount
      });
      onStepProgress(1, { step1: 'ou_and_password_updated' }, [randomPwd]);
    }

    if (startStep <= 1) {
      await this.gateway.signOutUser(primaryEmail);
      onStepProgress(2, { step2: 'sessions_signed_out' });
    }

    if (startStep <= 2) {
      const auditProfile = this.getConfig().sheets.offboardingAudit;
      const snap = await this.gateway.readSheetTable(
        auditProfile.spreadsheetId,
        auditProfile.sheetName
      );
      const layout = validateSheetHeadersAndFormulas(snap, auditProfile);
      const auditRow = buildAppendRow(layout, {
        DataHora: new Date().toISOString(),
        TraceId: traceId,
        EmailInativado: primaryEmail,
        OuOrigem: previousOuPath,
        OuDestino: targetOuPath,
        Operador: operatorEmail
      });
      await this.gateway.appendSheetRow(
        auditProfile.spreadsheetId,
        auditProfile.sheetName,
        auditRow
      );
      onStepProgress(3, { step3: 'audit_row_appended' });
    }

    return {
      traceId,
      skillName: 'offboarding',
      state: 'COMPLETED',
      message: `Conta ${primaryEmail} movida de ${previousOuPath} para ${targetOuPath}, sessões encerradas e registro gravado em Auditoria_Desligamentos.`,
      completedStep: 3,
      totalSteps: 3
    };
  }
}
