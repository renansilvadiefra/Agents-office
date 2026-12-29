import { SheetProfileConfig } from '../../shared/types';
import { SheetTableSnapshot } from '../googleClients';

export interface ValidatedSheetLayout {
  headerIndexByName: Map<string, number>;
  readonlyFormulaIndices: Set<number>;
  totalColumns: number;
}

export function normalizeHeader(name: string): string {
  return name
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function validateSheetHeadersAndFormulas(
  snapshot: SheetTableSnapshot,
  profile: SheetProfileConfig
): ValidatedSheetLayout {
  if (snapshot.headers.length === 0) {
    throw new Error(`Aba "${profile.sheetName}" está sem linha de cabeçalho.`);
  }

  const headerIndexByName = new Map<string, number>();
  snapshot.headers.forEach((rawHeader, idx) => {
    const norm = normalizeHeader(rawHeader);
    if (!norm) {
      return;
    }
    if (headerIndexByName.has(norm)) {
      throw new Error(
        `Cabeçalho duplicado detectado na aba "${profile.sheetName}": "${rawHeader}". Escrita abortada.`
      );
    }
    headerIndexByName.set(norm, idx);
  });

  for (const reqCol of profile.requiredColumns) {
    const normReq = normalizeHeader(reqCol);
    if (!headerIndexByName.has(normReq)) {
      throw new Error(
        `Coluna obrigatória "${reqCol}" ausente na aba "${profile.sheetName}". Verifique o cabeçalho da planilha.`
      );
    }
  }

  const readonlyFormulaIndices = new Set<number>(snapshot.detectedFormulaColumnIndices);
  for (const fCol of profile.formulaColumns) {
    const idx = headerIndexByName.get(normalizeHeader(fCol));
    if (idx !== undefined) {
      readonlyFormulaIndices.add(idx);
    }
  }

  for (const reqCol of profile.requiredColumns) {
    const idx = headerIndexByName.get(normalizeHeader(reqCol))!;
    if (readonlyFormulaIndices.has(idx)) {
      throw new Error(
        `Conflito de integridade na aba "${profile.sheetName}": a coluna obrigatória "${reqCol}" contém fórmula e não pode ser sobrescrita.`
      );
    }
  }

  return {
    headerIndexByName,
    readonlyFormulaIndices,
    totalColumns: snapshot.headers.length
  };
}

/**
 * Builds an append-only row mapping values by header name and placing null in all formula/untouched columns
 * so Google Sheets ARRAYFORMULAs continue expanding cleanly.
 */
export function buildAppendRow(
  layout: ValidatedSheetLayout,
  valuesByColumnName: Record<string, string | number>
): (string | number | null)[] {
  const row: (string | number | null)[] = new Array(layout.totalColumns).fill(null);

  for (const [colName, val] of Object.entries(valuesByColumnName)) {
    const idx = layout.headerIndexByName.get(normalizeHeader(colName));
    if (idx === undefined) {
      throw new Error(`Coluna "${colName}" não mapeada no cabeçalho da aba.`);
    }
    if (layout.readonlyFormulaIndices.has(idx)) {
      throw new Error(
        `Tentativa bloqueada de escrita em coluna de fórmula (índice ${idx}: "${colName}").`
      );
    }
    row[idx] = val;
  }

  return row;
}

export function parseBrlToCents(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.round(raw * 100);
  }
  if (typeof raw !== 'string') {
    return 0;
  }
  const cleaned = raw.replace(/[R$\s]/g, '').trim();
  if (!cleaned) {
    return 0;
  }
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Valor monetário inválido: "${raw}"`);
  }
  return Math.round(parsed * 100);
}

export function formatCentsToBrl(cents: number): string {
  const reais = (cents / 100).toFixed(2);
  const [intPart, decPart] = reais.split('.');
  const withThousands = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${withThousands},${decPart}`;
}
