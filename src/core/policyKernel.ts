import crypto from 'node:crypto';
import {
  ActionPreviewDto,
  AuditReceiptDto,
  DisambiguationOptionDto,
  QueryResultCardDto,
  SkillName
} from '../shared/types';
import { ActionJournal } from './journal';

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function computePayloadHash(skillName: SkillName, payload: unknown): string {
  return crypto
    .createHash('sha256')
    .update(`${skillName}:${canonicalJson(payload)}`, 'utf8')
    .digest('hex');
}

export function generateTraceId(): string {
  const ts = Date.now().toString(36).toUpperCase().padStart(9, '0');
  const rnd = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `TRC-${ts}-${rnd}`;
}

export function generateSecureTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$!%&*';
  const all = upper + lower + digits + symbols;
  const bytes = crypto.randomBytes(16);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length]
  ];
  for (let i = 4; i < 14; i++) {
    chars.push(all[bytes[i] % all.length]);
  }
  return `Df-${chars.join('')}`;
}

export type PlanOutcome =
  | {
      kind: 'query';
      card: QueryResultCardDto;
      reply: string;
    }
  | {
      kind: 'disambiguation';
      prompt: string;
      options: DisambiguationOptionDto[];
      pendingParams: Record<string, unknown>;
    }
  | {
      kind: 'missing_slots';
      prompt: string;
      missingSlots: string[];
    }
  | {
      kind: 'mutation_preview';
      title: string;
      summary: string;
      diffs: ActionPreviewDto['diffs'];
      warnings: string[];
      commitPayload: Record<string, unknown>;
      preMutationSnapshot?: Record<string, unknown>;
    };

export interface SkillWorker {
  readonly name: SkillName;
  plan(params: Record<string, unknown>, operatorEmail: string): Promise<PlanOutcome>;
  commit(
    traceId: string,
    commitPayload: Record<string, unknown>,
    startStep: number,
    operatorEmail: string,
    onStepProgress: (step: number, partialReceipt?: unknown, secrets?: string[]) => void
  ): Promise<AuditReceiptDto>;
}

export class PolicyKernel {
  private readonly workers = new Map<SkillName, SkillWorker>();

  constructor(private readonly journal: ActionJournal) {}

  registerWorker(worker: SkillWorker): void {
    this.workers.set(worker.name, worker);
  }

  getWorker(skillName: SkillName): SkillWorker {
    const worker = this.workers.get(skillName);
    if (!worker) {
      throw new Error(`Skill não registrada no PolicyKernel: ${skillName}`);
    }
    return worker;
  }

  async planSkill(
    traceId: string,
    skillName: SkillName,
    params: Record<string, unknown>,
    operatorEmail: string
  ): Promise<
    | { kind: 'query'; card: QueryResultCardDto; reply: string }
    | {
        kind: 'disambiguation';
        prompt: string;
        options: DisambiguationOptionDto[];
        pendingParams: Record<string, unknown>;
      }
    | { kind: 'missing_slots'; prompt: string; missingSlots: string[] }
    | { kind: 'preview'; preview: ActionPreviewDto }
  > {
    const worker = this.getWorker(skillName);
    const outcome = await worker.plan(params, operatorEmail);

    if (outcome.kind === 'query') {
      this.journal.appendLog('query_executed', { traceId, skillName });
      return outcome;
    }
    if (outcome.kind === 'disambiguation' || outcome.kind === 'missing_slots') {
      return outcome;
    }

    const payloadHash = computePayloadHash(skillName, outcome.commitPayload);
    const preview: ActionPreviewDto = {
      traceId,
      skillName,
      title: outcome.title,
      summary: outcome.summary,
      payloadHash,
      diffs: outcome.diffs,
      warnings: outcome.warnings
    };

    this.journal.insertPlanned({
      traceId,
      skillName,
      payloadHash,
      proposedPlan: {
        title: outcome.title,
        summary: outcome.summary,
        diffs: outcome.diffs,
        commitPayload: outcome.commitPayload
      },
      preMutationSnapshot: outcome.preMutationSnapshot
    });

    return { kind: 'preview', preview };
  }

  /**
   * Executes a planned mutation ONLY if it is in PLANNED_PENDING_APPROVAL
   * and the UI-approved payloadHash matches the exact SHA-256 of commitPayload.
   */
  async approveAndCommit(
    traceId: string,
    approvedPayloadHash: string,
    operatorEmail: string
  ): Promise<AuditReceiptDto> {
    const record = this.journal.get(traceId);
    if (!record) {
      throw new Error(`Operação não encontrada no ActionJournal: ${traceId}`);
    }
    if (record.state !== 'PLANNED_PENDING_APPROVAL') {
      throw new Error(
        `Transição inválida no PolicyKernel: estado atual "${record.state}" não permite aprovação direta.`
      );
    }
    if (record.payloadHash !== approvedPayloadHash) {
      throw new Error(
        'Violação de integridade (payloadHash divergente): execução bloqueada pelo PolicyKernel.'
      );
    }

    const parsedPlan = JSON.parse(record.proposedPlanJson) as {
      commitPayload: Record<string, unknown>;
    };
    const recomputed = computePayloadHash(record.skillName, parsedPlan.commitPayload);
    if (recomputed !== approvedPayloadHash) {
      throw new Error(
        'Violação de integridade no payload armazenado: execução bloqueada pelo PolicyKernel.'
      );
    }

    return this.executeWorkerCommit(
      record.traceId,
      record.skillName,
      parsedPlan.commitPayload,
      0,
      operatorEmail
    );
  }

  async resumeFailedStep(traceId: string, operatorEmail: string): Promise<AuditReceiptDto> {
    const record = this.journal.get(traceId);
    if (!record) {
      throw new Error(`Operação não encontrada no ActionJournal: ${traceId}`);
    }
    if (record.state !== 'PARTIAL_FAILURE') {
      throw new Error(
        `Apenas operações em PARTIAL_FAILURE podem ser retomadas (estado atual: ${record.state}).`
      );
    }
    const parsedPlan = JSON.parse(record.proposedPlanJson) as {
      commitPayload: Record<string, unknown>;
    };
    return this.executeWorkerCommit(
      record.traceId,
      record.skillName,
      parsedPlan.commitPayload,
      record.currentStep,
      operatorEmail
    );
  }

  rejectMutation(traceId: string): void {
    const record = this.journal.get(traceId);
    if (!record) {
      throw new Error(`Operação não encontrada: ${traceId}`);
    }
    if (record.state !== 'PLANNED_PENDING_APPROVAL') {
      throw new Error(`Não é possível rejeitar operação em estado ${record.state}.`);
    }
    this.journal.transitionState(traceId, 'REJECTED', record.currentStep, {
      reason: 'Rejeitado manualmente pelo administrador na UI'
    });
  }

  private async executeWorkerCommit(
    traceId: string,
    skillName: SkillName,
    commitPayload: Record<string, unknown>,
    startStep: number,
    operatorEmail: string
  ): Promise<AuditReceiptDto> {
    const worker = this.getWorker(skillName);
    this.journal.transitionState(traceId, 'APPROVED_EXECUTING', startStep);

    try {
      const receipt = await worker.commit(
        traceId,
        commitPayload,
        startStep,
        operatorEmail,
        (step, partialReceipt, secrets = []) => {
          this.journal.transitionState(
            traceId,
            'APPROVED_EXECUTING',
            step,
            partialReceipt,
            secrets
          );
        }
      );

      const secretsToMask = receipt.ephemeralPassword ? [receipt.ephemeralPassword] : [];
      this.journal.transitionState(
        traceId,
        receipt.state,
        receipt.completedStep,
        receipt,
        secretsToMask
      );
      return receipt;
    } catch (err) {
      const latest = this.journal.get(traceId);
      const failedAtStep = latest?.currentStep ?? startStep;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.journal.transitionState(traceId, 'PARTIAL_FAILURE', failedAtStep, {
        error: errMsg,
        failedAtStep
      });
      throw err;
    }
  }
}
