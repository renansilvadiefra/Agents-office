import { AppConfigV1, AuditReceiptDto } from '../../shared/types';
import { PlanOutcome, SkillWorker } from '../policyKernel';

interface RoutineTopicItem {
  id: number;
  title: string;
  person_name?: string;
  reply_to_email?: string;
  source_channel?: string;
  when_bucket?: string;
  needs_reply?: number;
  reply_draft?: string;
  reply_status?: string;
  status?: string;
}

export class EmailRoutineWorker implements SkillWorker {
  readonly name = 'email_routine' as const;

  constructor(
    private readonly getConfig: () => AppConfigV1,
    private readonly fetchFn: typeof fetch = fetch
  ) {}

  private baseUrl(): string {
    return (this.getConfig().routineHubUrl || 'http://127.0.0.1:3847').replace(/\/+$/, '');
  }

  async plan(params: Record<string, unknown>): Promise<PlanOutcome> {
    const action = String(params.action ?? 'query').toLowerCase();

    if (action === 'sync') {
      const res = await this.fetchFn(`${this.baseUrl()}/api/sync-google`, { method: 'POST' });
      if (!res.ok) {
        throw new Error(`Falha ao sincronizar Gmail/Agenda/Chat no Routine Hub (${res.status}).`);
      }
      const syncInfo = (await res.json()) as { pendingRepliesCount?: number };
      const listRes = await this.fetchFn(`${this.baseUrl()}/api/topics?status=open`);
      const listData = (await listRes.json()) as { items?: RoutineTopicItem[] };
      const items = listData.items ?? [];

      return {
        kind: 'query',
        reply: `Sincronização Gmail + Agenda + Chat concluída (${syncInfo.pendingRepliesCount ?? 0} resposta(s) aguardando revisão).`,
        card: this.buildTopicsCard(items, syncInfo.pendingRepliesCount ?? 0)
      };
    }

    if (action === 'query' || action === 'list') {
      const onlyPending = Boolean(params.onlyPendingReplies);
      const search = String(params.search ?? '').trim();
      const qs = new URLSearchParams({ status: 'open' });
      if (onlyPending) qs.set('needs_reply', '1');
      if (search) qs.set('search', search);

      const res = await this.fetchFn(`${this.baseUrl()}/api/topics?${qs.toString()}`);
      if (!res.ok) {
        throw new Error(`Routine Hub (${this.baseUrl()}) indisponível (${res.status}).`);
      }
      const data = (await res.json()) as {
        items?: RoutineTopicItem[];
        pendingRepliesCount?: number;
      };
      const items = data.items ?? [];

      return {
        kind: 'query',
        reply: `Caderno de Rotina (E-mail/Chat/Agenda): ${items.length} item(ns) aberto(s), ${data.pendingRepliesCount ?? 0} resposta(s) pronta(s) para validar.`,
        card: this.buildTopicsCard(items, data.pendingRepliesCount ?? 0)
      };
    }

    // Draft & prepare reply approval for topic ID
    const topicId = Number(params.topicId ?? 0);
    if (!topicId || !Number.isFinite(topicId)) {
      return {
        kind: 'missing_slots',
        prompt: 'Informe o ID do item de e-mail/rotina para elaborar ou enviar a resposta (ex.: responder item 12).',
        missingSlots: ['ID do item (topicId)']
      };
    }

    const deliveryMode =
      String(params.deliveryMode ?? 'save_gmail_draft') === 'send_email'
        ? 'send_email'
        : 'save_gmail_draft';

    const draftRes = await this.fetchFn(`${this.baseUrl()}/api/topics/${topicId}/draft-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        style: params.style ?? 'padrao',
        customInstruction: params.customInstruction ?? ''
      })
    });
    if (!draftRes.ok) {
      throw new Error(`Não foi possível gerar rascunho para o item #${topicId} (${draftRes.status}).`);
    }
    const drafted = (await draftRes.json()) as { item?: RoutineTopicItem };
    const topic = drafted.item;
    if (!topic) {
      throw new Error(`Item #${topicId} não encontrado no Caderno de Rotina.`);
    }

    return {
      kind: 'mutation_preview',
      title:
        deliveryMode === 'send_email'
          ? `Enviar Resposta de E-mail (Item #${topic.id})`
          : `Salvar Rascunho no Gmail (Item #${topic.id})`,
      summary: `${topic.title} — Para: ${topic.reply_to_email || topic.person_name || '-'}`,
      diffs: [
        { label: 'Destinatário', after: topic.reply_to_email || topic.person_name || '-' },
        { label: 'Assunto', after: `Re: ${topic.title}` },
        {
          label: 'Ação no Gmail',
          after: deliveryMode === 'send_email' ? 'Enviar E-mail Agora' : 'Salvar como Rascunho'
        },
        {
          label: 'Prévia do Texto',
          after: (topic.reply_draft || '').slice(0, 180) + ((topic.reply_draft || '').length > 180 ? '...' : '')
        }
      ],
      warnings: [
        deliveryMode === 'send_email'
          ? 'O e-mail será disparado na sua conta conectada após o clique em Aprovar.'
          : 'O rascunho será gravado no seu Gmail sem disparar envio imediato.'
      ],
      commitPayload: {
        topicId: topic.id,
        action: deliveryMode,
        replyDraft: topic.reply_draft || '',
        toEmail: topic.reply_to_email || ''
      }
    };
  }

  private buildTopicsCard(items: RoutineTopicItem[], pendingRepliesCount: number) {
    return {
      skillName: 'email_routine' as const,
      title: 'CRM de Rotina — E-mails, Google Chat & Agenda',
      summaryMetrics: [
        { label: 'Pendências Abertas', value: String(items.length) },
        { label: 'Respostas Pendentes', value: String(pendingRepliesCount) }
      ],
      columns: ['ID', 'Canal', 'Remetente / Pessoa', 'Assunto', 'Resposta'],
      rows: items.slice(0, 25).map((t) => [
        `#${t.id}`,
        t.source_channel || '-',
        t.person_name || '-',
        t.title,
        t.needs_reply ? (t.reply_draft ? 'Rascunho Pronto' : 'Aguardando') : '-'
      ])
    };
  }

  async commit(
    traceId: string,
    commitPayload: Record<string, unknown>,
    _startStep: number,
    _operatorEmail: string,
    onStepProgress: (step: number, partialReceipt?: unknown) => void
  ): Promise<AuditReceiptDto> {
    const topicId = Number(commitPayload.topicId);
    const action = String(commitPayload.action);
    const replyDraft = String(commitPayload.replyDraft ?? '');
    const toEmail = String(commitPayload.toEmail ?? '');

    const res = await this.fetchFn(
      `${this.baseUrl()}/api/topics/${topicId}/approve-reply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          reply_draft: replyDraft,
          to_email: toEmail
        })
      }
    );
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Falha ao processar resposta do item #${topicId}: ${txt}`);
    }
    const out = await res.json();
    onStepProgress(1, out);

    return {
      traceId,
      skillName: 'email_routine',
      state: 'COMPLETED',
      message:
        action === 'send_email'
          ? `Resposta do item #${topicId} enviada por e-mail com sucesso.`
          : `Rascunho de resposta do item #${topicId} salvo no Gmail com sucesso.`,
      completedStep: 1,
      totalSteps: 1
    };
  }
}
