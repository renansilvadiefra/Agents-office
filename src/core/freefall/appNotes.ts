import fs from 'node:fs';
import path from 'node:path';
import { AppNoteEntryDto } from '../../shared/types';

const MAX_APPS = 10;
const MAX_NOTES_PER_APP = 5;
const MAX_NOTE_LENGTH = 160;

function sanitizeLine(input: string): string {
  // Strip control chars and prompt-injection delimiters so app notes can NEVER weaken SafetyGate
  return input
    .replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ')
    .trim()
    .slice(0, MAX_NOTE_LENGTH);
}

/**
 * Freefall Per-App Notes Manager (`app-notes.v1.json`).
 * Stores short contextual hints per application (e.g., "Fluig", "Chrome", "Sheets")
 * injected ONLY when that app is active on screen. Never weakens SafetyGate rules.
 */
export class AppNotesManager {
  private readonly filePath: string;
  private entries: AppNoteEntryDto[];

  constructor(baseDir?: string) {
    const appData =
      baseDir ??
      path.join(process.env.APPDATA || path.join(process.cwd(), '.appdata'), 'DiefraAssistant');
    fs.mkdirSync(appData, { recursive: true });
    this.filePath = path.join(appData, 'app-notes.v1.json');
    this.entries = this.loadOrSeed();
  }

  private loadOrSeed(): AppNoteEntryDto[] {
    if (!fs.existsSync(this.filePath)) {
      const defaults: AppNoteEntryDto[] = [
        {
          appPattern: 'Fluig',
          notes: [
            'Priorizar visualização da fila de chamados antes de assumir ou classificar.',
            'Nunca fechar aba de chamado em edição sem salvar.'
          ]
        },
        {
          appPattern: 'Planilhas',
          notes: ['Preservar colunas de fórmulas automáticas ao navegar nas abas de TI.']
        }
      ];
      fs.writeFileSync(this.filePath, JSON.stringify(defaults, null, 2), 'utf8');
      return defaults;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as AppNoteEntryDto[];
      if (!Array.isArray(parsed)) return [];
      return this.normalizeEntries(parsed);
    } catch {
      return [];
    }
  }

  private normalizeEntries(raw: AppNoteEntryDto[]): AppNoteEntryDto[] {
    const out: AppNoteEntryDto[] = [];
    for (const item of raw.slice(0, MAX_APPS)) {
      const appPattern = sanitizeLine(String(item.appPattern ?? '')).slice(0, 48);
      if (!appPattern) continue;
      const notes = (Array.isArray(item.notes) ? item.notes : [])
        .map((n) => sanitizeLine(String(n)))
        .filter(Boolean)
        .slice(0, MAX_NOTES_PER_APP);
      if (notes.length > 0) {
        out.push({ appPattern, notes });
      }
    }
    return out;
  }

  listAll(): AppNoteEntryDto[] {
    return this.entries.map((e) => ({ appPattern: e.appPattern, notes: [...e.notes] }));
  }

  saveAll(entries: AppNoteEntryDto[]): AppNoteEntryDto[] {
    this.entries = this.normalizeEntries(entries);
    fs.writeFileSync(this.filePath, JSON.stringify(this.entries, null, 2), 'utf8');
    return this.listAll();
  }

  /**
   * Returns only the notes matching the currently active window title (Freefall App Scoping).
   */
  matchForWindowTitle(windowTitle: string): string[] {
    if (!windowTitle) return [];
    const lower = windowTitle.toLowerCase();
    const matched: string[] = [];
    for (const entry of this.entries) {
      if (lower.includes(entry.appPattern.toLowerCase())) {
        for (const n of entry.notes) {
          matched.push(`[${entry.appPattern}] ${n}`);
        }
      }
    }
    return matched;
  }
}
