import { AppConfigV1, AuditReceiptDto } from '../../shared/types';
import { GoogleWorkspaceGateway } from '../googleClients';
import {
  generateSecureTemporaryPassword,
  PlanOutcome,
  SkillWorker
} from '../policyKernel';

export class OnboardingWorker implements SkillWorker {
  readonly name = 'onboarding' as const;

  constructor(
    private readonly gateway: GoogleWorkspaceGateway,
    private readonly getConfig: () => AppConfigV1,
    /** Base retry delay in ms (1000ms in production; overridable in tests for fast assertions) */
    private readonly baseBackoffMs = 1000
  ) {}

  async plan(params: Record<string, unknown>): Promise<PlanOutcome> {
    const cfg = this.getConfig();
    const givenName = String(params.givenName ?? '').trim();
    const familyName = String(params.familyName ?? '').trim();
    const rawEmail = String(params.primaryEmail ?? params.userEmail ?? '')
      .trim()
      .toLowerCase();
    const orgUnitPath =
      String(params.orgUnitPath ?? '').trim() || cfg.defaultOnboardingOuPath;

    const missing: string[] = [];
    if (!givenName) missing.push('Nome (givenName)');
    if (!familyName) missing.push('Sobrenome (familyName)');
    if (!rawEmail) missing.push(`E-mail (@${cfg.domain})`);
    if (missing.length > 0) {
      return {
        kind: 'missing_slots',
        prompt: `Para criar o novo usuário no Google Workspace, informe: ${missing.join(', ')}.`,
        missingSlots: missing
      };
    }

    if (!rawEmail.endsWith(`@${cfg.domain}`)) {
      throw new Error(
        `Domínio inválido: "${rawEmail}" deve pertencer a @${cfg.domain}.`
      );
    }

    const existing = await this.gateway.getUser(rawEmail);
    if (existing) {
      throw new Error(
        `Colisão detectada: a conta "${rawEmail}" já existe no diretório (${existing.orgUnitPath}).`
      );
    }

    // Validate global group existence via groups.get (avoids false 404 on members.hasMember)
    const group = await this.gateway.getGroup(cfg.globalGroupEmail);
    if (!group) {
      throw new Error(
        `Grupo global configurado "${cfg.globalGroupEmail}" não foi encontrado via groups.get. Verifique config.v1.json.`
      );
    }

    return {
      kind: 'mutation_preview',
      title: 'Criação de Usuário Google Workspace (Onboarding)',
      summary: `Criar ${givenName} ${familyName} (${rawEmail}) em ${orgUnitPath} e adicionar em ${cfg.globalGroupEmail}.`,
      diffs: [
        { label: 'Nome Completo', after: `${givenName} ${familyName}` },
        { label: 'Novo E-mail', after: rawEmail },
        { label: 'Unidade Organizacional', after: orgUnitPath },
        { label: 'Troca de Senha no 1º Login', after: 'Obrigatória (true)' },
        { label: 'Grupo Global', after: cfg.globalGroupEmail }
      ],
      warnings: [
        'A senha temporária será gerada localmente fora da IA e exibida uma única vez para cópia após a criação.'
      ],
      commitPayload: {
        primaryEmail: rawEmail,
        givenName,
        familyName,
        orgUnitPath,
        globalGroupEmail: cfg.globalGroupEmail
      }
    };
  }

  /**
   * Step indices:
   * 0 -> users.insert with CSPRNG password & changePasswordAtNextLogin: true
   * 1 -> members.insert into global group with exponential backoff (1x, 2x, 4x, 8x, 16x)
   */
  async commit(
    traceId: string,
    commitPayload: Record<string, unknown>,
    startStep: number,
    _operatorEmail: string,
    onStepProgress: (step: number, partialReceipt?: unknown, secrets?: string[]) => void
  ): Promise<AuditReceiptDto> {
    const primaryEmail = String(commitPayload.primaryEmail);
    const givenName = String(commitPayload.givenName);
    const familyName = String(commitPayload.familyName);
    const orgUnitPath = String(commitPayload.orgUnitPath);
    const globalGroupEmail = String(commitPayload.globalGroupEmail);

    let generatedPassword: string | undefined;

    if (startStep <= 0) {
      generatedPassword = generateSecureTemporaryPassword();
      await this.gateway.insertUser({
        primaryEmail,
        givenName,
        familyName,
        orgUnitPath,
        password: generatedPassword,
        changePasswordAtNextLogin: true
      });
      onStepProgress(1, { step1: 'user_created' }, [generatedPassword]);
    }

    if (startStep <= 1) {
      const multipliers = [1, 2, 4, 8, 16];
      let added = false;
      let lastErr: unknown;

      for (let attempt = 0; attempt <= multipliers.length; attempt++) {
        try {
          await this.gateway.insertGroupMember(globalGroupEmail, primaryEmail);
          added = true;
          break;
        } catch (err) {
          lastErr = err;
          const status = (err as { status?: number }).status;
          if (status === 409) {
            // Already member (idempotent)
            added = true;
            break;
          }
          if (attempt < multipliers.length) {
            const waitMs = this.baseBackoffMs * multipliers[attempt];
            await new Promise((r) => setTimeout(r, waitMs));
          }
        }
      }

      if (!added) {
        // Return structured PARTIAL_FAILURE instead of losing the generated password!
        const errMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
        return {
          traceId,
          skillName: 'onboarding',
          state: 'PARTIAL_FAILURE',
          message: `Conta ${primaryEmail} criada com sucesso, mas a inclusão em ${globalGroupEmail} falhou após retentativas (${errMsg}). Use "Retomar Etapa" no histórico.`,
          completedStep: 1,
          totalSteps: 2,
          ephemeralPassword: generatedPassword
        };
      }

      onStepProgress(2, { step2: 'added_to_global_group' });
    }

    return {
      traceId,
      skillName: 'onboarding',
      state: 'COMPLETED',
      message: `Conta ${primaryEmail} criada em ${orgUnitPath} e incluída no grupo ${globalGroupEmail}.`,
      completedStep: 2,
      totalSteps: 2,
      ephemeralPassword: generatedPassword
    };
  }
}
