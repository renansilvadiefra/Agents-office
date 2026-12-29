import { AppConfigV1, AuditReceiptDto } from '../../shared/types';
import { PlanOutcome, SkillWorker } from '../policyKernel';
import { extractDiefraObraRequests, ObraDriveRequestItem } from './drivesSkill';

export interface FluigTicketItem {
  protocolo: string;
  titulo?: string;
  descricao?: string;
  solicitante?: string;
  solicitante_email?: string;
  responsavel?: string;
  stage?: string;
  categoria?: string;
  subcategoria?: string;
  criticidade?: string;
  fluig_url?: string;
  raw_json?: string;
  suggested_classification?: {
    departamento_cod?: string;
    fila_cod?: string;
    catalogo_cod?: string;
    categoria?: string;
    subcategoria?: string;
    tipo_cod?: string;
  };
}

interface FluigTicketsResponse {
  ok?: boolean;
  counts?: {
    total?: number;
    to_classify?: number;
    unassigned?: number;
    in_attendance?: number;
    paused?: number;
    validation?: number;
  };
  items?: FluigTicketItem[];
}

export interface EnrichedFluigTicketDetails {
  protocolo: string;
  titulo: string;
  descricao: string;
  solicitante: string;
  solicitanteEmail: string;
  responsavel: string;
  stage: string;
  categoria: string;
  subcategoria: string;
  fluigUrl: string;
  extractedObras: ObraDriveRequestItem[];
}

export class FluigCrmWorker implements SkillWorker {
  readonly name = 'fluig_crm' as const;

  constructor(
    private readonly getConfig: () => AppConfigV1,
    private readonly fetchFn: typeof fetch = fetch
  ) {}

  private baseUrl(): string {
    return (this.getConfig().routineHubUrl || 'http://127.0.0.1:3847').replace(/\/+$/, '');
  }

  /**
   * Deeply inspects a Fluig ticket by protocol number (from local synced DB + live /inspect-form fallback),
   * extracting requester email, full description, and any Diefra Obra codes!
   */
  public async inspectTicketByProtocolo(
    rawProtocolo: string
  ): Promise<EnrichedFluigTicketDetails | null> {
    const cleanProto = rawProtocolo.replace(/^#/, '').trim();
    if (!cleanProto) return null;

    const res = await this.fetchFn(`${this.baseUrl()}/api/fluig/tickets`);
    if (!res.ok) {
      throw new Error(
        `Servidor do CRM Fluig (${this.baseUrl()}) indisponível (${res.status}).`
      );
    }
    const payload = (await res.json()) as FluigTicketsResponse;
    let ticket = (payload.items ?? []).find((t) => String(t.protocolo) === cleanProto);

    // If not in local list yet, trigger a quick Fluig sync and retry once
    if (!ticket) {
      const syncRes = await this.fetchFn(`${this.baseUrl()}/api/fluig/sync`, {
        method: 'POST'
      }).catch(() => null);
      if (syncRes && syncRes.ok) {
        const synced = (await syncRes.json()) as FluigTicketsResponse;
        ticket = (synced.items ?? []).find((t) => String(t.protocolo) === cleanProto);
      }
    }

    let requesterEmail = ticket?.solicitante_email?.trim() ?? '';
    let requesterName = ticket?.solicitante?.trim() ?? '';
    let descricao = ticket?.descricao?.trim() ?? '';

    if (ticket?.raw_json) {
      try {
        const rawObj = JSON.parse(ticket.raw_json) as Record<string, unknown>;
        if (!requesterEmail && typeof rawObj.emailSolicitante === 'string') {
          requesterEmail = rawObj.emailSolicitante.trim();
        }
        if (!descricao && typeof rawObj.descricao === 'string') {
          descricao = rawObj.descricao.trim();
        }
      } catch {
        // ignore malformed raw_json
      }
    }

    // Fallback to live /inspect-form if requester email is still missing
    if (!requesterEmail) {
      const inspRes = await this.fetchFn(
        `${this.baseUrl()}/api/fluig/tickets/${encodeURIComponent(cleanProto)}/inspect-form`
      ).catch(() => null);
      if (inspRes && inspRes.ok) {
        const inspJson = (await inspRes.json()) as {
          tasks?: {
            rawTasks?: Array<{
              requester?: { mail?: string; name?: string };
              assignee?: { mail?: string; name?: string };
            }>;
          };
        };
        for (const rt of inspJson.tasks?.rawTasks ?? []) {
          if (rt.requester?.mail) {
            requesterEmail = rt.requester.mail.trim();
            requesterName = requesterName || rt.requester.name || '';
            break;
          }
        }
      }
    }

    if (!ticket && !requesterEmail) {
      return null;
    }

    // Also check if an email appears inside description text
    if (!requesterEmail && descricao) {
      const em = descricao.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      if (em) requesterEmail = em[0].toLowerCase();
    }

    const extractedObras = extractDiefraObraRequests(descricao);

    return {
      protocolo: cleanProto,
      titulo: ticket?.titulo || 'Chamado Fluig',
      descricao,
      solicitante: requesterName || 'Solicitante',
      solicitanteEmail: requesterEmail.toLowerCase(),
      responsavel: ticket?.responsavel || 'Fila TI',
      stage: ticket?.stage || '-',
      categoria: ticket?.categoria || '-',
      subcategoria: ticket?.subcategoria || '-',
      fluigUrl: ticket?.fluig_url || '',
      extractedObras
    };
  }

  async plan(params: Record<string, unknown>): Promise<PlanOutcome> {
    const action = String(params.action ?? 'query').toLowerCase();

    if (action === 'sync') {
      const res = await this.fetchFn(`${this.baseUrl()}/api/fluig/sync`, { method: 'POST' });
      if (!res.ok) {
        throw new Error(`Falha ao sincronizar Fluig no Routine Hub (${res.status}).`);
      }
      const data = (await res.json()) as FluigTicketsResponse;
      const items = data.items ?? [];
      return {
        kind: 'query',
        reply: `Sincronização Fluig concluída: ${items.length} chamado(s) ativo(s) no painel.`,
        card: this.buildTicketsCard(items, data.counts)
      };
    }

    if (action === 'inspect') {
      const protocolo = String(params.protocolo ?? params.query ?? '')
        .replace(/^#/, '')
        .trim();
      if (!protocolo) {
        return {
          kind: 'missing_slots',
          prompt: 'Qual é o número do protocolo do chamado no Fluig que devo consultar?',
          missingSlots: ['protocolo']
        };
      }

      const details = await this.inspectTicketByProtocolo(protocolo);
      if (!details) {
        throw new Error(`Chamado Fluig #${protocolo} não encontrado.`);
      }

      const rows: string[][] = [
        ['Protocolo', `#${details.protocolo}`],
        ['Assunto', details.titulo],
        ['Solicitante', `${details.solicitante} (${details.solicitanteEmail || 'sem e-mail'})`],
        ['Categoria', `${details.categoria} / ${details.subcategoria}`],
        ['Responsável', details.responsavel]
      ];
      if (details.extractedObras.length > 0) {
        rows.push([
          'Obras / Drives na Descrição',
          `${details.extractedObras.length} obra(s) identificada(s) (${details.extractedObras[0].code} ... ${
            details.extractedObras[details.extractedObras.length - 1].code
          })`
        ]);
      }

      return {
        kind: 'query',
        reply:
          `Chamado #${details.protocolo} lido com sucesso!\n` +
          `• Solicitante: ${details.solicitante} (${details.solicitanteEmail || 'e-mail não consta'})\n` +
          `• Assunto: ${details.titulo}` +
          (details.extractedObras.length > 0
            ? `\n• Detectei ${details.extractedObras.length} códigos de pastas/obras na descrição.`
            : `\n• Descrição: ${details.descricao.slice(0, 220)}${details.descricao.length > 220 ? '...' : ''}`),
        card: {
          skillName: 'fluig_crm',
          title: `Detalhes do Chamado Fluig #${details.protocolo}`,
          summaryMetrics: [
            { label: 'Solicitante', value: details.solicitanteEmail || details.solicitante },
            { label: 'Obras Detectadas', value: String(details.extractedObras.length) }
          ],
          columns: ['Campo', 'Valor'],
          rows
        }
      };
    }

    const res = await this.fetchFn(`${this.baseUrl()}/api/fluig/tickets`);
    if (!res.ok) {
      throw new Error(
        `Servidor do CRM Fluig (${this.baseUrl()}) indisponível (${res.status}). Verifique se o Routine Hub está ativo.`
      );
    }
    const payload = (await res.json()) as FluigTicketsResponse;
    const allItems = payload.items ?? [];

    if (action === 'query' || action === 'list') {
      const filter = String(params.query ?? params.stage ?? '').trim().toLowerCase();
      // If user queried a specific numeric protocol directly, show rich inspection!
      if (/^\d{3,10}$/.test(filter)) {
        return this.plan({ action: 'inspect', protocolo: filter });
      }

      const filtered = filter
        ? allItems.filter(
            (t) =>
              String(t.protocolo).toLowerCase().includes(filter) ||
              (t.titulo ?? '').toLowerCase().includes(filter) ||
              (t.solicitante ?? '').toLowerCase().includes(filter) ||
              (t.stage ?? '').toLowerCase().includes(filter)
          )
        : allItems;

      const toClassify = payload.counts?.to_classify ?? payload.counts?.unassigned ?? 0;
      return {
        kind: 'query',
        reply: `Gestão de Chamados Fluig: ${filtered.length} chamado(s) listado(s) (${toClassify} a classificar, ${payload.counts?.paused ?? 0} pausados, ${payload.counts?.validation ?? 0} em validação).`,
        card: this.buildTicketsCard(filtered, payload.counts)
      };
    }

    const protocolo = String(params.protocolo ?? '').replace(/^#/, '').trim();
    if (!protocolo) {
      return {
        kind: 'missing_slots',
        prompt: 'Informe o número do protocolo do chamado no Fluig (ex.: 36551).',
        missingSlots: ['protocolo']
      };
    }

    const ticket = allItems.find((t) => String(t.protocolo) === protocolo);
    if (!ticket) {
      throw new Error(`Chamado Fluig #${protocolo} não encontrado na fila local.`);
    }

    if (action === 'claim') {
      return {
        kind: 'mutation_preview',
        title: `Assumir Chamado TOTVS Fluig #${protocolo}`,
        summary: `Assumir atendimento do protocolo #${protocolo} (${ticket.titulo || 'Sem título'}) de ${ticket.solicitante || 'Solicitante'}`,
        diffs: [
          { label: 'Protocolo', after: `#${protocolo}` },
          { label: 'Título', after: ticket.titulo || '-' },
          {
            label: 'Solicitante',
            after: ticket.solicitante_email
              ? `${ticket.solicitante || ''} (${ticket.solicitante_email})`
              : ticket.solicitante || '-'
          },
          {
            label: 'Responsável',
            before: ticket.responsavel || 'Não atribuído',
            after: 'Assumir para meu usuário TI'
          }
        ],
        warnings: ['A ação será enviada ao conector Fluig do Routine Hub.'],
        commitPayload: {
          subAction: 'claim',
          protocolo,
          titulo: ticket.titulo || ''
        }
      };
    }

    if (action === 'classify') {
      const sug = ticket.suggested_classification ?? {};
      const filaCod = String(params.filaCod ?? sug.fila_cod ?? 'TI_INFRA');
      const catalogoCod = String(params.catalogoCod ?? sug.catalogo_cod ?? 'CAT_EMAIL_DIEFRA');
      const categoria = String(params.categoria ?? sug.categoria ?? 'TI INFRA');
      const subcategoria = String(params.subcategoria ?? sug.subcategoria ?? 'ATENDIMENTO');
      const tipoCod = String(params.tipoCod ?? sug.tipo_cod ?? 'R');

      return {
        kind: 'mutation_preview',
        title: `Classificar e Movimentar Chamado Fluig #${protocolo}`,
        summary: `Classificar #${protocolo} em ${filaCod} -> ${categoria} / ${subcategoria}`,
        diffs: [
          { label: 'Protocolo', after: `#${protocolo}` },
          { label: 'Fila Destino', after: filaCod },
          { label: 'Catálogo', after: `${categoria} / ${subcategoria} (${catalogoCod})` },
          { label: 'Tipo', after: tipoCod === 'I' ? 'Incidente (I)' : 'Requisição (R)' }
        ],
        warnings: ['Confirme a classificação antes de movimentar o workflow no TOTVS Fluig.'],
        commitPayload: {
          subAction: 'classify',
          protocolo,
          body: {
            departamento_cod: 'TI_INFRA',
            fila_cod: filaCod,
            catalogo_cod: catalogoCod,
            categoria,
            subcategoria,
            tipo_cod: tipoCod
          }
        }
      };
    }

    throw new Error(`Ação Fluig desconhecida: ${action}`);
  }

  private buildTicketsCard(
    items: FluigTicketItem[],
    counts?: FluigTicketsResponse['counts']
  ) {
    return {
      skillName: 'fluig_crm' as const,
      title: 'TOTVS Fluig — Gestão de Chamados TI',
      summaryMetrics: [
        { label: 'Total Listados', value: String(items.length) },
        {
          label: 'A Classificar',
          value: String(counts?.to_classify ?? counts?.unassigned ?? 0)
        },
        {
          label: 'Pausados / Valid.',
          value: String((counts?.paused ?? 0) + (counts?.validation ?? 0))
        }
      ],
      columns: ['Protocolo', 'Assunto', 'Solicitante', 'E-mail', 'Estágio'],
      rows: items.slice(0, 25).map((t) => [
        `#${t.protocolo}`,
        t.titulo || '-',
        t.solicitante || '-',
        t.solicitante_email || '-',
        t.stage || '-'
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
    const subAction = String(commitPayload.subAction);
    const protocolo = String(commitPayload.protocolo);

    if (subAction === 'claim') {
      const res = await this.fetchFn(
        `${this.baseUrl()}/api/fluig/tickets/${encodeURIComponent(protocolo)}/claim`,
        { method: 'POST' }
      );
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Falha ao assumir chamado #${protocolo}: ${txt}`);
      }
      const data = (await res.json()) as { mode?: string };
      onStepProgress(1, data);
      return {
        traceId,
        skillName: 'fluig_crm',
        state: 'COMPLETED',
        message: `Chamado Fluig #${protocolo} assumido com sucesso (${data.mode ?? 'registrado'}).`,
        completedStep: 1,
        totalSteps: 1
      };
    }

    const res = await this.fetchFn(
      `${this.baseUrl()}/api/fluig/tickets/${encodeURIComponent(protocolo)}/classify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(commitPayload.body ?? {})
      }
    );
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Falha ao classificar chamado #${protocolo}: ${txt}`);
    }
    const data = await res.json();
    onStepProgress(1, data);
    return {
      traceId,
      skillName: 'fluig_crm',
      state: 'COMPLETED',
      message: `Chamado Fluig #${protocolo} classificado e atualizado com sucesso.`,
      completedStep: 1,
      totalSteps: 1
    };
  }
}
