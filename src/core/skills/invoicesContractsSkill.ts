import { AppConfigV1, AuditReceiptDto } from '../../shared/types';
import { GoogleWorkspaceGateway } from '../googleClients';
import { PlanOutcome, SkillWorker } from '../policyKernel';
import {
  buildAppendRow,
  formatCentsToBrl,
  normalizeHeader,
  parseBrlToCents,
  validateSheetHeadersAndFormulas
} from './sheetValidator';

export class InvoicesContractsWorker implements SkillWorker {
  readonly name = 'invoices_contracts' as const;

  constructor(
    private readonly gateway: GoogleWorkspaceGateway,
    private readonly getConfig: () => AppConfigV1
  ) {}

  async plan(params: Record<string, unknown>): Promise<PlanOutcome> {
    const profile = this.getConfig().sheets.invoicesContracts;
    const snapshot = await this.gateway.readSheetTable(profile.spreadsheetId, profile.sheetName);
    const layout = validateSheetHeadersAndFormulas(snapshot, profile);

    const action = String(params.action ?? 'query').toLowerCase();
    if (action === 'query') {
      const filterText = String(params.supplier ?? params.query ?? '')
        .trim()
        .toLowerCase();
      const idxSupplier = layout.headerIndexByName.get(normalizeHeader('Fornecedor'))!;
      const idxNf = layout.headerIndexByName.get(normalizeHeader('NumeroNF'))!;
      const idxValor = layout.headerIndexByName.get(normalizeHeader('Valor'))!;
      const idxVenc = layout.headerIndexByName.get(normalizeHeader('Vencimento'))!;
      const idxCc = layout.headerIndexByName.get(normalizeHeader('CentroCusto'))!;

      const filtered = snapshot.rows.filter((r) => {
        if (!filterText) return true;
        return r.some((cell) => String(cell ?? '').toLowerCase().includes(filterText));
      });

      let totalCents = 0;
      const formattedRows = filtered.slice(0, 30).map((r) => {
        const cents = parseBrlToCents(r[idxValor] ?? 0);
        return {
          cents,
          cells: [
            String(r[idxSupplier] ?? ''),
            String(r[idxNf] ?? ''),
            formatCentsToBrl(cents),
            String(r[idxVenc] ?? ''),
            String(r[idxCc] ?? '')
          ]
        };
      });

      for (const r of filtered) {
        totalCents += parseBrlToCents(r[idxValor] ?? 0);
      }

      return {
        kind: 'query',
        reply: `Consulta concluída em "${profile.sheetName}": ${filtered.length} registro(s), somando ${formatCentsToBrl(totalCents)}.`,
        card: {
          skillName: 'invoices_contracts',
          title: 'Gestão de Contratos e NFs — TI',
          summaryMetrics: [
            { label: 'NFs Filtradas', value: String(filtered.length) },
            { label: 'Soma Determinística', value: formatCentsToBrl(totalCents) }
          ],
          columns: ['Fornecedor', 'Nº NF', 'Valor', 'Vencimento', 'Centro Custo'],
          rows: formattedRows.map((x) => x.cells)
        }
      };
    }

    // Append new invoice
    const supplier = String(params.supplier ?? '').trim();
    const invoiceNumber = String(params.invoiceNumber ?? '').trim();
    const rawAmount = params.amount;
    const dueDate = String(params.dueDate ?? '').trim();
    const costCenter = String(params.costCenter ?? '').trim();

    const missing: string[] = [];
    if (!supplier) missing.push('Fornecedor');
    if (!invoiceNumber) missing.push('Número da NF');
    if (rawAmount === undefined || rawAmount === null || String(rawAmount).trim() === '') {
      missing.push('Valor (R$)');
    }
    if (!dueDate) missing.push('Data de Vencimento (DD/MM/AAAA)');
    if (!costCenter) missing.push('Centro de Custo');

    if (missing.length > 0) {
      return {
        kind: 'missing_slots',
        prompt: `Para lançar a NF em "${profile.sheetName}", informe os campos faltantes: ${missing.join(', ')}.`,
        missingSlots: missing
      };
    }

    const cents = parseBrlToCents(rawAmount);
    const amountDecimal = Number((cents / 100).toFixed(2));
    const rowValues = buildAppendRow(layout, {
      Fornecedor: supplier,
      NumeroNF: invoiceNumber,
      Valor: amountDecimal,
      Vencimento: dueDate,
      CentroCusto: costCenter
    });

    return {
      kind: 'mutation_preview',
      title: 'Lançamento Append-Only em Gestão de Contratos e NFs',
      summary: `Registrar NF ${invoiceNumber} (${supplier}) no valor de ${formatCentsToBrl(cents)}`,
      diffs: [
        { label: 'Planilha / Aba', after: `${profile.sheetName} (append-only)` },
        { label: 'Fornecedor', after: supplier },
        { label: 'Número NF', after: invoiceNumber },
        { label: 'Valor', after: formatCentsToBrl(cents) },
        { label: 'Vencimento', after: dueDate },
        { label: 'Centro de Custo', after: costCenter }
      ],
      warnings: [
        `Colunas de fórmula (${layout.readonlyFormulaIndices.size}) protegidas com null para expansão de ARRAYFORMULA.`
      ],
      commitPayload: {
        spreadsheetId: profile.spreadsheetId,
        sheetName: profile.sheetName,
        rowValues,
        invoiceNumber,
        supplier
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
    const invoiceNumber = String(commitPayload.invoiceNumber);

    const res = await this.gateway.appendSheetRow(spreadsheetId, sheetName, rowValues);
    onStepProgress(1, { updatedRange: res.updatedRange });

    return {
      traceId,
      skillName: 'invoices_contracts',
      state: 'COMPLETED',
      message: `NF ${invoiceNumber} adicionada em ${res.updatedRange} sem sobrescrever linhas ou fórmulas.`,
      completedStep: 1,
      totalSteps: 1
    };
  }
}
