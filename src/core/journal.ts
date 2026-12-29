import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DiagnosticsEntryDto, MutationState, SkillName } from '../shared/types';
import { redactObject, redactString } from './redactor';

export interface JournalRecord {
  traceId: string;
  skillName: SkillName;
  state: MutationState;
  payloadHash: string;
  proposedPlanJson: string;
  preMutationSnapshotJson: string | null;
  currentStep: number;
  sanitizedApiReceiptJson: string | null;
  createdAt: string;
  updatedAt: string;
}

const MAX_LOG_BYTES = 10 * 1024 * 1024; // 10 MB per file

export class ActionJournal {
  private readonly db: DatabaseSync;
  private readonly logFilePath: string;

  constructor(localDataDir?: string) {
    const dir =
      localDataDir ??
      path.join(
        process.env.LOCALAPPDATA || path.join(process.cwd(), '.localappdata'),
        'DiefraAssistant'
      );
    const logsDir = path.join(dir, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    this.logFilePath = path.join(logsDir, 'audit.jsonl');

    const dbPath = path.join(dir, 'state.db');
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS action_journal (
        trace_id TEXT PRIMARY KEY,
        skill_name TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN (
          'DRAFT','PLANNED_PENDING_APPROVAL','APPROVED_EXECUTING',
          'COMPLETED','PARTIAL_FAILURE','REJECTED'
        )),
        payload_hash TEXT NOT NULL,
        proposed_plan_json TEXT NOT NULL,
        pre_mutation_snapshot_json TEXT,
        current_step INTEGER NOT NULL DEFAULT 0,
        sanitized_api_receipt_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_action_journal_state ON action_journal(state);
      CREATE INDEX IF NOT EXISTS idx_action_journal_updated ON action_journal(updated_at DESC);
    `);
  }

  /**
   * Reconciles interrupted APPROVED_EXECUTING records at boot into PARTIAL_FAILURE
   * so they are never stuck and can be inspected/resumed safely.
   */
  reconcileInterruptedAtBoot(): number {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      UPDATE action_journal
      SET state = 'PARTIAL_FAILURE',
          updated_at = ?
      WHERE state = 'APPROVED_EXECUTING'
    `);
    const result = stmt.run(now);
    const changed = Number(result.changes ?? 0);
    if (changed > 0) {
      this.appendLog('boot_reconcile', { transitionedToPartialFailure: changed });
    }
    return changed;
  }

  insertPlanned(
    params: {
      traceId: string;
      skillName: SkillName;
      payloadHash: string;
      proposedPlan: unknown;
      preMutationSnapshot?: unknown;
    },
    dynamicSecrets: string[] = []
  ): void {
    const now = new Date().toISOString();
    const sanitizedPlan = JSON.stringify(redactObject(params.proposedPlan, dynamicSecrets));
    const sanitizedSnap =
      params.preMutationSnapshot !== undefined
        ? JSON.stringify(redactObject(params.preMutationSnapshot, dynamicSecrets))
        : null;

    const stmt = this.db.prepare(`
      INSERT INTO action_journal (
        trace_id, skill_name, state, payload_hash,
        proposed_plan_json, pre_mutation_snapshot_json,
        current_step, sanitized_api_receipt_json, created_at, updated_at
      ) VALUES (?, ?, 'PLANNED_PENDING_APPROVAL', ?, ?, ?, 0, NULL, ?, ?)
    `);
    stmt.run(
      params.traceId,
      params.skillName,
      params.payloadHash,
      sanitizedPlan,
      sanitizedSnap,
      now,
      now
    );
    this.appendLog('plan_created', {
      traceId: params.traceId,
      skillName: params.skillName,
      payloadHash: params.payloadHash
    });
  }

  get(traceId: string): JournalRecord | undefined {
    const stmt = this.db.prepare(`
      SELECT
        trace_id as traceId,
        skill_name as skillName,
        state,
        payload_hash as payloadHash,
        proposed_plan_json as proposedPlanJson,
        pre_mutation_snapshot_json as preMutationSnapshotJson,
        current_step as currentStep,
        sanitized_api_receipt_json as sanitizedApiReceiptJson,
        created_at as createdAt,
        updated_at as updatedAt
      FROM action_journal
      WHERE trace_id = ?
    `);
    return stmt.get(traceId) as unknown as JournalRecord | undefined;
  }

  transitionState(
    traceId: string,
    newState: MutationState,
    currentStep: number,
    receipt?: unknown,
    dynamicSecrets: string[] = []
  ): void {
    const now = new Date().toISOString();
    const sanitizedReceipt =
      receipt !== undefined ? JSON.stringify(redactObject(receipt, dynamicSecrets)) : null;
    const stmt = this.db.prepare(`
      UPDATE action_journal
      SET state = ?,
          current_step = ?,
          sanitized_api_receipt_json = COALESCE(?, sanitized_api_receipt_json),
          updated_at = ?
      WHERE trace_id = ?
    `);
    stmt.run(newState, currentStep, sanitizedReceipt, now, traceId);
    this.appendLog(
      'state_transition',
      { traceId, newState, currentStep, receipt },
      dynamicSecrets
    );
  }

  listRecent(limit = 30): DiagnosticsEntryDto[] {
    const stmt = this.db.prepare(`
      SELECT
        trace_id as traceId,
        skill_name as skillName,
        state,
        proposed_plan_json as proposedPlanJson,
        current_step as currentStep,
        updated_at as updatedAt
      FROM action_journal
      ORDER BY updated_at DESC
      LIMIT ?
    `);
    const rows = stmt.all(limit) as Array<{
      traceId: string;
      skillName: SkillName;
      state: MutationState;
      proposedPlanJson: string;
      currentStep: number;
      updatedAt: string;
    }>;
    return rows.map((r) => {
      let summary: string = r.skillName;
      try {
        const parsed = JSON.parse(r.proposedPlanJson) as { summary?: string; title?: string };
        summary = parsed.summary || parsed.title || r.skillName;
      } catch {
        // ignore parse fallback
      }
      return {
        traceId: r.traceId,
        skillName: r.skillName,
        state: r.state,
        summary,
        currentStep: r.currentStep,
        updatedAt: r.updatedAt
      };
    });
  }

  appendLog(event: string, payload: unknown, dynamicSecrets: string[] = []): void {
    try {
      if (fs.existsSync(this.logFilePath)) {
        const stat = fs.statSync(this.logFilePath);
        if (stat.size > MAX_LOG_BYTES) {
          const rotated = `${this.logFilePath}.1`;
          fs.renameSync(this.logFilePath, rotated);
        }
      }
      const entry = {
        ts: new Date().toISOString(),
        event,
        data: redactObject(payload, dynamicSecrets)
      };
      const line = redactString(JSON.stringify(entry), dynamicSecrets) + '\n';
      fs.appendFileSync(this.logFilePath, line, 'utf8');
    } catch {
      // Never crash workflow on log I/O warning
    }
  }

  getLogFilePath(): string {
    return this.logFilePath;
  }

  close(): void {
    this.db.close();
  }
}
