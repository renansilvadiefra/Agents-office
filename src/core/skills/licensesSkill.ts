import { AppConfigV1, AuditReceiptDto } from '../../shared/types';
import { GoogleWorkspaceGateway } from '../googleClients';
import { PlanOutcome, SkillWorker } from '../policyKernel';
import {
  buildAppendRow,
  normalizeHeader,
  validateSheetHeadersAndFormulas
} from './sheetValidator';

export class LicensesWorker implements SkillWorker {
  readonly name = 'licenses' as const;

  constructor(
    private readonly gateway: GoogleWorkspaceGateway,
    private readonly getConfig: () => AppConfigV1
  ) {}

  async plan(params: Record<string, unknown>): Promise<PlanOutcome> {
    const profile = this.getConfig().sheets.licenses;
    const snapshot = await this.gateway.readSheetTable(profile.spreadsheetId, profile.sheetName);
    const layout = validateSheetHeadersAndFormulas(snapshot, profile);

    const action = String(params.action ?? 'query').toLowerCase();
    if (action === 'query') {
      const filterText = String(params.software ?? params.query ?? '')
        .trim()
        .toLowerCase();
      const idxSw = layout.headerIndexByName.get(normalizeHeader('Software'))!;
      const idxUser = layout.headerIndexByName.get(normalizeHeader('UsuarioEmail'))!;
      const idxDept = layout.headerIndexByName.get(normalizeHeader('Setor'))!;
      const idxDate = layout.headerIndexByName.get(normalizeHeader('DataAtribuicao'))!;
      const idxSaldo = layout.headerIndexByName.get(normalizeHeader('SaldoRestante'));

      const filtered = snapshot.rows.filter((r) => {
        if (!filterText) return true;
        return r.some((cell) => String(cell ?? '').toLowerCase().includes(filterText));
      });

      return {
        kind: 'query',
        reply: `Encontradas ${filtered.length} atribuição(ões) na planilha "${profile.sheetName}".`,
        card: {
          skillName: 'licenses',
          title: 'Controle de Licenças e Softwares — TI',
          summaryMetrics: [
            { label: 'Atribuições Listadas', value: String(filtered.length) }
          ],
          columns: ['Software', 'Usuário', 'Setor', 'Data', 'Saldo Restante'],
          rows: filtered.slice(0, 30).map((r) => [
            String(r[idxSw] ?? ''),
            String(r[idxUser] ?? ''),
            String(r[idxDept] ?? ''),
            String(r[idxDate] ?? ''),
            idxSaldo !== undefined ? String(r[idxSaldo] ?? '-') : '-'
          ])
        }
      };
    }

    const software = String(params.software ?? '').trim();
    const userEmail = String(params.userEmail ?? '').trim().toLowerCase();
    const department = String(params.department ?? '').trim();
    const licenseType = String(params.licenseType ?? 'Assinatura').trim();
    const assignedDate =
      String(params.assignedDate ?? '').trim() ||
      new Date().toLocaleDateString('pt-BR');

    const missing: string[] = [];
    if (!software) missing.push('Software');
    if (!userEmail) missing.push('E-mail do Usuário');
    if (!department) missing.push('Setor');
    if (missing.length > 0) {
      return {
        kind: 'missing_slots',
        prompt: `Para registrar atribuição de licença, informe: ${missing.join(', ')}.`,
        missingSlots: missing
      };
    }

    const rowValues = buildAppendRow(layout, {
      Software: software,
      UsuarioEmail: userEmail,
      Setor: department,
      DataAtribuicao: assignedDate,
      ChaveOuTipo: licenseType
    });

    return {
      kind: 'mutation_preview',
      title: 'Atribuição de Licença de Software',
      summary: `Atribuir "${software}" para ${userEmail} (${department})`,
      diffs: [
        { label: 'Software', after: software },
        { label: 'Usuário', after: userEmail },
        { label: 'Setor', after: department },
        { label: 'Modalidade', after: licenseType },
        { label: 'Data', after: assignedDate }
      ],
      warnings: ['Escrita append-only; coluna de saldo calculado preservada com null.'],
      commitPayload: {
        spreadsheetId: profile.spreadsheetId,
        sheetName: profile.sheetName,
        rowValues,
        software,
        userEmail
      }
    };
  }

  async commit(
    traceId: string,
    commitPayload: Record<string, unknown>,
    _startStep: number,
    _operatorEmail: string,
    onStepProgress: (step: number, partialReceipt?: unknown) => void
  ): Promise<AuditReceiptDto> {
    const spreadsheetId = String(commitPayload.spreadsheetId);
    const sheetName = String(commitPayload.sheetName);
    const rowValues = commitPayload.rowValues as (string | number | null)[];
    const software = String(commitPayload.software);
    const userEmail = String(commitPayload.userEmail);

    const res = await this.gateway.appendSheetRow(spreadsheetId, sheetName, rowValues);
    onStepProgress(1, { updatedRange: res.updatedRange });

    return {
      traceId,
      skillName: 'licenses',
      state: 'COMPLETED',
      message: `Licença "${software}" registrada para ${userEmail} em ${res.updatedRange}.`,
      completedStep: 1,
      totalSteps: 1
    };
  }
}
