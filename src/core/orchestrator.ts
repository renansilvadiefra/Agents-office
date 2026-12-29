import {
  ActionPreviewDto,
  AppConfigV1,
  OfficeSubZone,
  OfficeZone,
  QueryResultCardDto,
  ScreenCapturePreviewDto,
  SkillName,
  TurnResponseDto
} from '../shared/types';
import { matchInstantCommand } from './freefall/commandGrammar';
import { InfraServerClient } from './infraServerClient';
import { OfficeHubClient } from './officeHubClient';
import { generateTraceId, PolicyKernel } from './policyKernel';
import { extractDiefraObraRequests, ObraDriveRequestItem } from './skills/drivesSkill';
import { EnrichedFluigTicketDetails, FluigCrmWorker } from './skills/fluigCrmSkill';

export interface SkillIntentDto {
  skillName: SkillName;
  params: Record<string, unknown>;
}

export interface RouterSchemaOutput {
  assistantReply: string;
  intents: SkillIntentDto[];
}

interface PendingSlotState {
  skillName: SkillName;
  pendingParams: Record<string, unknown>;
  missingSlots: string[];
  chainedFollowUp?: 'grant_drives_from_fluig';
}

const ROUTER_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['assistantReply', 'intents'],
  properties: {
    assistantReply: { type: 'STRING' },
    intents: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['skillName', 'params'],
        properties: {
          skillName: {
            type: 'STRING',
            enum: [
              'drives',
              'invoices_contracts',
              'licenses',
              'offboarding',
              'onboarding',
              'fluig_crm',
              'email_routine',
              'screen_freefall'
            ]
          },
          params: {
            type: 'OBJECT'
          }
        }
      }
    }
  }
};

function extractProtocolNumber(text: string): string {
  const explicit =
    text.match(/#(\d{3,10})\b/) ??
    text.match(
      /(?:chamado|protocolo|ticket)(?:\s+(?:de\s+)?n[úu]mero|\s+n[º°o.]?|\s+id|\s+do\s+fluig|\s+no\s+fluig)?\s*[:#-]?\s*(\d{3,10})\b/i
    ) ??
    text.match(/\b(\d{4,8})\b(?=\s+(?:no|do|na)\s+fluig)/i);
  if (explicit) return explicit[1];

  if (/\b(fluig|chamado\w*|protocolo|ticket\w*)\b/i.test(text)) {
    const anyNum = text.match(/\b(\d{4,8})\b/);
    if (anyNum) return anyNum[1];
  }
  return '';
}

export class OrchestratorRouter {
  /** Circular in-memory buffer (max 10 text turns; zero vision bytes ever enter this buffer) */
  private readonly historyRam: Array<{ role: 'user' | 'model'; text: string }> = [];
  /** Volatile screen capture buffers in RAM only; zeroed immediately after vision turn or cancel */
  private readonly volatileCaptures = new Map<
    string,
    { pngBuffer: Buffer; sourceLabel: string; width: number; height: number }
  >();

  /** Conversational Working Memory for multi-turn slot filling & cross-skill chaining! */
  private pendingSlotState: PendingSlotState | null = null;
  private lastObraItems: ObraDriveRequestItem[] = [];
  private lastFluigTicket: EnrichedFluigTicketDetails | null = null;

  constructor(
    private readonly kernel: PolicyKernel,
    private readonly getConfig: () => AppConfigV1,
    private readonly getVertexAccessToken: () => Promise<string | null>,
    private readonly infraServer?: InfraServerClient,
    private readonly getGeminiApiKey?: () => string,
    private readonly officeHub?: OfficeHubClient
  ) {}

  private reportTelemetry(
    zone: OfficeZone,
    mood: string,
    activityText: string,
    subZone?: OfficeSubZone
  ): void {
    this.officeHub?.updatePresence({ zone, subZone, mood, activityText });
  }

  private describeIntentTelemetry(intent: SkillIntentDto): {
    zone: OfficeZone;
    subZone: OfficeSubZone;
    activity: string;
  } {
    const p = intent.params;
    switch (intent.skillName) {
      case 'fluig_crm': {
        const proto = String(p.protocolo ?? p.query ?? '').replace(/^#/, '').trim();
        return {
          zone: 'desk',
          subZone: 'fluig',
          activity: proto && /^\d+$/.test(proto)
            ? `Sala Fluig: triando chamado #${proto}`
            : 'Sala Fluig: consultando fila de chamados no CRM'
        };
      }
      case 'email_routine':
        return {
          zone: 'desk',
          subZone: 'google',
          activity: 'Sala Google: gerenciando e-mails e Google Chat'
        };
      case 'drives': {
        const obras = Array.isArray(p.obraItems) ? p.obraItems.length : 0;
        return {
          zone: 'desk',
          subZone: 'google',
          activity: obras > 0
            ? `Sala Google: liberando ${obras} drives compartilhados`
            : 'Sala Google: gerenciando permissões no Google Drive'
        };
      }
      case 'onboarding':
        return {
          zone: 'desk',
          subZone: 'google',
          activity: 'Sala Google: preparando criação de conta (Onboarding)'
        };
      case 'offboarding':
        return {
          zone: 'desk',
          subZone: 'google',
          activity: 'Sala Google: validando desligamento seguro (Offboarding)'
        };
      case 'licenses':
        return {
          zone: 'desk',
          subZone: 'google',
          activity: 'Sala Google: consultando planilha de licenças ativas'
        };
      case 'invoices_contracts':
        return {
          zone: 'desk',
          subZone: 'google',
          activity: 'Sala Google: conferindo planilha de NFs e contratos'
        };
      case 'screen_freefall':
        return { zone: 'warroom', subZone: 'warroom', activity: 'Operando controle de tela (Freefall)' };
      default:
        return { zone: 'desk', subZone: 'bancada', activity: 'Processando atividade de TI' };
    }
  }

  private pushRamHistory(role: 'user' | 'model', text: string): void {
    this.historyRam.push({ role, text });
    while (this.historyRam.length > 10) {
      this.historyRam.shift();
    }
  }

  /**
   * Attempts to satisfy a pending missing-slot question from the immediately preceding turn
   * (e.g. Bot asked for Fluig protocol and user replied "36551", or asked for email and user replied "solicitante@...").
   */
  private tryResolvePendingSlotTurn(trimmed: string): {
    intents: SkillIntentDto[];
    chainFluigToDrives: boolean;
  } | null {
    if (!this.pendingSlotState) return null;

    // Allow user to cancel or ask a completely new unrelated command
    if (/^(cancelar|esquece|parar|sair|voltar)$/i.test(trimmed)) {
      this.pendingSlotState = null;
      return null;
    }

    const state = this.pendingSlotState;
    const nextParams: Record<string, unknown> = { ...state.pendingParams };
    let filledAny = false;

    const emailMatch = trimmed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const numMatch = trimmed.match(/^#?(\d{3,10})$/) ?? trimmed.match(/(?:n[úu]mero|protocolo|chamado|#)\s*(\d{3,10})/i);
    const obrasInReply = extractDiefraObraRequests(trimmed);

    for (const slot of state.missingSlots) {
      const sLow = slot.toLowerCase();
      if ((sLow.includes('protocolo') || sLow === 'query') && numMatch) {
        nextParams.protocolo = numMatch[1];
        filledAny = true;
      } else if ((sLow.includes('email') || sLow === 'useremail' || sLow === 'primaryemail') && emailMatch) {
        if (state.skillName === 'onboarding') {
          nextParams.primaryEmail = emailMatch[0].toLowerCase();
        } else {
          nextParams.userEmail = emailMatch[0].toLowerCase();
        }
        filledAny = true;
      } else if (sLow === 'obraitems' && obrasInReply.length > 0) {
        nextParams.obraItems = obrasInReply;
        this.lastObraItems = obrasInReply;
        filledAny = true;
      } else if (sLow === 'foldername' && trimmed.length <= 80 && !/\b(fluig|nf|licen)\b/i.test(trimmed)) {
        nextParams.folderName = trimmed.replace(/^["']|["']$/g, '');
        filledAny = true;
      }
    }

    if (!filledAny) {
      // User switched to another topic — clear stale slot state and process normally
      this.pendingSlotState = null;
      return null;
    }

    const shouldChain = state.chainedFollowUp === 'grant_drives_from_fluig';
    this.pendingSlotState = null;
    return {
      intents: [{ skillName: state.skillName, params: nextParams }],
      chainFluigToDrives: shouldChain
    };
  }

  /**
   * Executes compound cross-skill workflow:
   * Inspects Fluig Ticket #N -> extracts `solicitanteEmail` + `extractedObras` -> chains into `drives` (`batch_grant`)!
   */
  private async executeFluigToDrivesChain(
    traceId: string,
    protocolo: string,
    role: 'reader' | 'writer',
    operatorEmail: string
  ): Promise<TurnResponseDto> {
    if (!protocolo) {
      this.pendingSlotState = {
        skillName: 'fluig_crm',
        pendingParams: { action: 'inspect', role },
        missingSlots: ['protocolo'],
        chainedFollowUp: 'grant_drives_from_fluig'
      };
      const prompt =
        'Qual é o número do chamado no Fluig para eu buscar o solicitante e preparar a liberação dos drives?';
      this.pushRamHistory('model', prompt);
      return {
        traceId,
        assistantReply: prompt,
        queryCards: [],
        actionPreviews: [],
        missingSlots: ['protocolo']
      };
    }

    this.reportTelemetry('desk', 'working', `Inspecionando Fluig #${protocolo} p/ Drives`);
    const fluigWorker = this.kernel.getWorker('fluig_crm') as FluigCrmWorker;
    const details = await fluigWorker.inspectTicketByProtocolo(protocolo);
    if (!details) {
      const msg = `Não encontrei o chamado #${protocolo} no Fluig/Routine Hub. Verifique o número ou sincronize o Fluig.`;
      this.pushRamHistory('model', msg);
      return { traceId, assistantReply: msg, queryCards: [], actionPreviews: [] };
    }

    this.lastFluigTicket = details;
    if (details.extractedObras.length > 0) {
      this.lastObraItems = details.extractedObras;
    }

    const queryCards: QueryResultCardDto[] = [];
    const actionPreviews: ActionPreviewDto[] = [];
    const replies: string[] = [];

    // 1. Plan Fluig inspection card first so user sees full transparency of what was read
    const fluigRes = await this.kernel.planSkill(
      `${traceId}-FLUIG`,
      'fluig_crm',
      { action: 'inspect', protocolo: details.protocolo },
      operatorEmail
    );
    if (fluigRes.kind === 'query') {
      queryCards.push(fluigRes.card);
      replies.push(fluigRes.reply);
    }

    // 2. Determine Obra/Drive items (from ticket description OR previously pasted Obra list in memory!)
    const effectiveObras =
      details.extractedObras.length > 0 ? details.extractedObras : this.lastObraItems;

    if (effectiveObras.length === 0) {
      const msg =
        replies.join('\n') +
        `\n\nO chamado #${details.protocolo} de ${
          details.solicitanteEmail || details.solicitante
        } não contém códigos numéricos de obra (ex.: 210217701) na descrição. Cole a lista de obras ou informe o nome da pasta que deseja liberar para ${
          details.solicitanteEmail || 'o solicitante'
        }.`;
      this.pushRamHistory('model', msg);
      return { traceId, assistantReply: msg, queryCards, actionPreviews };
    }

    // 3. Chain straight into Drives batch_grant!
    const driveRes = await this.kernel.planSkill(
      `${traceId}-DRIVES`,
      'drives',
      {
        action: 'batch_grant',
        userEmail: details.solicitanteEmail,
        role,
        sourceTicket: details.protocolo,
        obraItems: effectiveObras
      },
      operatorEmail
    );

    if (driveRes.kind === 'preview') {
      actionPreviews.push(driveRes.preview);
      replies.push(
        `Preparei a liberação em lote das ${effectiveObras.length} pastas/obras para ${details.solicitanteEmail}. Confira o cartão abaixo e clique em Aprovar para executar.`
      );
    } else if (driveRes.kind === 'missing_slots') {
      this.pendingSlotState = {
        skillName: 'drives',
        pendingParams: {
          action: 'batch_grant',
          role,
          sourceTicket: details.protocolo,
          obraItems: effectiveObras
        },
        missingSlots: driveRes.missingSlots
      };
      replies.push(driveRes.prompt);
    }

    const finalReply = replies.join('\n\n');
    this.pushRamHistory('model', finalReply);
    if (actionPreviews.length > 0) {
      this.reportTelemetry(
        'warroom',
        'alert',
        `Aguardando aprovação local (${effectiveObras.length} drives · #${details.protocolo})`
      );
    } else {
      this.reportTelemetry('desk', 'idle', `Fluig #${details.protocolo} verificado · Disponível`);
    }
    return {
      traceId,
      assistantReply: finalReply,
      queryCards,
      actionPreviews
    };
  }

  async handleUserTurn(userText: string, operatorEmail: string): Promise<TurnResponseDto> {
    const traceId = generateTraceId();
    const trimmed = userText.trim();
    if (!trimmed) {
      return {
        traceId,
        assistantReply: 'Digite ou fale um comando.',
        queryCards: [],
        actionPreviews: []
      };
    }

    this.pushRamHistory('user', trimmed);
    this.reportTelemetry('desk', 'thinking', 'Analisando solicitação...');
    const lower = trimmed.toLowerCase();

    // 1. Resolve multi-turn pending slot answer if user is replying to our previous question!
    const slotResolution = this.tryResolvePendingSlotTurn(trimmed);
    if (slotResolution) {
      if (slotResolution.chainFluigToDrives) {
        const proto = String(slotResolution.intents[0]?.params?.protocolo ?? '');
        const role =
          slotResolution.intents[0]?.params?.role === 'writer' ? 'writer' : 'reader';
        return this.executeFluigToDrivesChain(traceId, proto, role, operatorEmail);
      }
      return this.executeParsedIntents(
        traceId,
        { assistantReply: '', intents: slotResolution.intents },
        operatorEmail,
        false
      );
    }

    // 2. Check Compound Cross-Skill Mission: Fluig Ticket + Drive Liberation!
    const touchesFluig = /\b(fluig|chamado\w*|protocolo|ticket\w*)\b/i.test(lower);
    const touchesDrives = /\b(drive\w*|pasta\w*|obra\w*|libera\w*|acesso\w*)\b/i.test(lower);
    if (touchesFluig && touchesDrives) {
      const proto = extractProtocolNumber(trimmed) || this.lastFluigTicket?.protocolo || '';
      const role = /\b(edi\w*|writer|escrita)\b/i.test(lower) ? 'writer' : 'reader';
      return this.executeFluigToDrivesChain(traceId, proto, role, operatorEmail);
    }

    // 3. Check Pasted Table of 9-digit Obra / Drive Codes (e.g. "100 2177 210217701 DE-OBRA...")
    const pastedObras = extractDiefraObraRequests(trimmed);
    if (pastedObras.length >= 1) {
      this.lastObraItems = pastedObras;
      const emailInText = trimmed
        .match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0]
        ?.toLowerCase();
      const targetEmail =
        emailInText ||
        (/\b(solicitante|chamado|mesmo\s+e-?mail)\b/i.test(lower)
          ? this.lastFluigTicket?.solicitanteEmail
          : '');
      const role = /\b(edi\w*|writer|escrita)\b/i.test(lower) ? 'writer' : 'reader';

      if (targetEmail || /\b(libera\w*|conced\w*|dar\s+acesso)\b/i.test(lower)) {
        return this.executeParsedIntents(
          traceId,
          {
            assistantReply: '',
            intents: [
              {
                skillName: 'drives',
                params: {
                  action: 'batch_grant',
                  userEmail: targetEmail || '',
                  role,
                  obraItems: pastedObras,
                  sourceTicket: this.lastFluigTicket?.protocolo
                }
              }
            ]
          },
          operatorEmail,
          false
        );
      }

      return this.executeParsedIntents(
        traceId,
        {
          assistantReply: '',
          intents: [
            {
              skillName: 'drives',
              params: { action: 'parse_obras', obraItems: pastedObras }
            }
          ]
        },
        operatorEmail,
        false
      );
    }

    // 4. Follow-up referencing previously stored Obras or Fluig requester ("liberar essas obras para X" / "liberar para o solicitante")
    if (
      this.lastObraItems.length > 0 &&
      /\b(libera\w*|conced\w*|dar\s+acesso|essas\s+obras|esses\s+drives|essas\s+pastas|solicitante)\b/i.test(
        lower
      )
    ) {
      const emailInText = trimmed
        .match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0]
        ?.toLowerCase();
      const targetEmail = emailInText || this.lastFluigTicket?.solicitanteEmail || '';
      const role = /\b(edi\w*|writer|escrita)\b/i.test(lower) ? 'writer' : 'reader';
      return this.executeParsedIntents(
        traceId,
        {
          assistantReply: '',
          intents: [
            {
              skillName: 'drives',
              params: {
                action: 'batch_grant',
                userEmail: targetEmail,
                role,
                obraItems: this.lastObraItems,
                sourceTicket: this.lastFluigTicket?.protocolo
              }
            }
          ]
        },
        operatorEmail,
        false
      );
    }

    // 5. Freefall Zero-Token Fast-Path (~1ms, $0)
    const instantMatch = matchInstantCommand(trimmed);
    if (instantMatch) {
      return this.executeParsedIntents(
        traceId,
        {
          assistantReply: '',
          intents: [{ skillName: 'screen_freefall', params: { utterance: trimmed } }]
        },
        operatorEmail,
        false
      );
    }

    // 6. Central IT Infra Server (if enabled) -> Gemini API Key (AI Studio) -> Vertex AI OAuth -> Smart Local Planner
    let parsed: RouterSchemaOutput;
    let preloadedServerCards: QueryResultCardDto[] = [];
    let routedViaInfraServer = false;

    const geminiKey = this.getGeminiApiKey?.()?.trim() ?? '';

    if (this.infraServer?.isActiveForRouting()) {
      const centralRes = await this.infraServer.dispatchTurn({
        traceId,
        operatorEmail,
        domain: this.getConfig().domain,
        prompt: trimmed,
        history: [...this.historyRam]
      });
      routedViaInfraServer = true;
      preloadedServerCards = centralRes.queryCards;
      parsed = {
        assistantReply: centralRes.assistantReply,
        intents: centralRes.delegatedLocalIntents
      };
    } else if (geminiKey) {
      parsed = await this.callGeminiApiKeyRouter(trimmed, geminiKey).catch(() =>
        this.parseIntentLocallyForHomolog(trimmed)
      );
    } else {
      const token = await this.getVertexAccessToken().catch(() => null);
      parsed = token
        ? await this.callVertexSingleRouter(trimmed, token)
        : this.parseIntentLocallyForHomolog(trimmed);
    }

    return this.executeParsedIntents(
      traceId,
      parsed,
      operatorEmail,
      routedViaInfraServer,
      preloadedServerCards
    );
  }

  private async executeParsedIntents(
    traceId: string,
    parsed: RouterSchemaOutput,
    operatorEmail: string,
    routedViaInfraServer: boolean,
    initialCards: QueryResultCardDto[] = []
  ): Promise<TurnResponseDto> {
    const queryCards: QueryResultCardDto[] = [...initialCards];
    const actionPreviews: ActionPreviewDto[] = [];
    const replies: string[] = [];
    if (parsed.assistantReply) {
      replies.push(parsed.assistantReply);
    }

    for (let idx = 0; idx < parsed.intents.length; idx++) {
      const intent = parsed.intents[idx];
      const intentTraceId = idx === 0 ? traceId : `${traceId}-${idx + 1}`;
      const tele = this.describeIntentTelemetry(intent);
      this.reportTelemetry(tele.zone, 'working', tele.activity, tele.subZone);

      // Keep working memory synchronized whenever a Fluig ticket is inspected!
      if (
        intent.skillName === 'fluig_crm' &&
        (intent.params.action === 'inspect' || /^\d{3,10}$/.test(String(intent.params.query ?? '')))
      ) {
        const proto = String(intent.params.protocolo ?? intent.params.query ?? '');
        const fluigWorker = this.kernel.getWorker('fluig_crm') as FluigCrmWorker;
        const det = await fluigWorker.inspectTicketByProtocolo(proto).catch(() => null);
        if (det) {
          this.lastFluigTicket = det;
          if (det.extractedObras.length > 0) {
            this.lastObraItems = det.extractedObras;
          }
        }
      }

      const res = await this.kernel.planSkill(
        intentTraceId,
        intent.skillName,
        intent.params,
        operatorEmail
      );

      if (res.kind === 'query') {
        queryCards.push(res.card);
        replies.push(res.reply);
      } else if (res.kind === 'preview') {
        actionPreviews.push(res.preview);
        replies.push('Pré-validação concluída. Confira o cartão abaixo para aprovar a execução.');
      } else if (res.kind === 'disambiguation') {
        const finalReply = res.prompt;
        this.pushRamHistory('model', finalReply);
        return {
          traceId: intentTraceId,
          assistantReply: finalReply,
          queryCards,
          actionPreviews,
          disambiguation: {
            skillName: intent.skillName,
            prompt: res.prompt,
            options: res.options,
            pendingParams: res.pendingParams
          },
          routedViaInfraServer
        };
      } else if (res.kind === 'missing_slots') {
        // Save pending slot state so user's next short answer ("36551", "email@...") works seamlessly!
        this.pendingSlotState = {
          skillName: intent.skillName,
          pendingParams: { ...intent.params },
          missingSlots: res.missingSlots
        };
        const finalReply = res.prompt;
        this.pushRamHistory('model', finalReply);
        return {
          traceId: intentTraceId,
          assistantReply: finalReply,
          queryCards,
          actionPreviews,
          missingSlots: res.missingSlots,
          routedViaInfraServer
        };
      }
    }

    const combinedReply = replies.filter(Boolean).join('\n') || 'Solicitação processada.';
    this.pushRamHistory('model', combinedReply);

    if (actionPreviews.length > 0) {
      const previewSkill = actionPreviews[0].skillName;
      const targetSub: OfficeSubZone =
        previewSkill === 'fluig_crm'
          ? 'fluig'
          : previewSkill === 'screen_freefall'
            ? 'warroom'
            : 'google';
      const targetWire: OfficeZone = targetSub === 'warroom' ? 'warroom' : 'desk';
      this.reportTelemetry(
        targetWire,
        'alert',
        `Aguardando aprovação (${targetSub === 'fluig' ? 'Sala Fluig' : 'Sala Google'}): ${actionPreviews[0].title.slice(0, 58)}`,
        targetSub
      );
    } else if (parsed.intents.length > 0) {
      const lastTele = this.describeIntentTelemetry(parsed.intents[parsed.intents.length - 1]);
      this.reportTelemetry(lastTele.zone, 'idle', `${lastTele.activity} · Concluído`, lastTele.subZone);
    } else {
      this.reportTelemetry('desk', 'idle', 'Disponível · Em Guarda');
    }

    return {
      traceId,
      assistantReply: combinedReply,
      queryCards,
      actionPreviews,
      routedViaInfraServer
    };
  }

  /**
   * Processes an @mention sent by a teammate/agent in the shared Office Hub room.
   * SOVEREIGN SAFETY INVARIANT:
   * - Never allows remote screen control (screen_freefall).
   * - Never auto-executes mutations: any ActionPreviewCard is routed locally to the operator's UI for explicit approval.
   */
  async handleOfficeRoomMention(
    fromName: string,
    commandText: string,
    operatorEmail: string
  ): Promise<{
    roomReply: string;
    localDelegatedTurn?: { fromName: string; commandText: string; turn: TurnResponseDto };
  }> {
    const cleanCmd = commandText.trim();
    const lower = cleanCmd.toLowerCase();

    if (/^(status|oi|ola|olá|tudo bem|o que esta fazendo|oque esta fazendo|\?+)/i.test(lower)) {
      const ticketNote = this.lastFluigTicket
        ? ` Último chamado analisado: #${this.lastFluigTicket.protocolo}.`
        : '';
      return {
        roomReply: `[DiefraHero] Olá, ${fromName}! Estou online na estação local.${ticketNote}`
      };
    }

    // Block remote screen manipulation requests unconditionally
    if (
      matchInstantCommand(cleanCmd) ||
      /\b(clica\w*|mouse|digita\w*|teclado|abrir\s+bloco|rolar\s+tela|freefall)\b/i.test(lower)
    ) {
      return {
        roomReply: `[DiefraHero] @${fromName}: controle de tela (Freefall) só pode ser acionado localmente pelo operador desta estação.`
      };
    }

    const turn = await this.handleUserTurn(cleanCmd, operatorEmail);

    if (turn.actionPreviews.length > 0) {
      const firstTitle = turn.actionPreviews[0].title;
      return {
        roomReply: `[DiefraHero] @${fromName}: preparei "${firstTitle}" e deixei na estação local aguardando aprovação humana!`.slice(
          0,
          275
        ),
        localDelegatedTurn: {
          fromName,
          commandText: cleanCmd,
          turn
        }
      };
    }

    const compactReply = turn.assistantReply.replace(/\s+/g, ' ').trim();
    return {
      roomReply: `[DiefraHero] @${fromName}: ${compactReply}`.slice(0, 275)
    };
  }

  async resolveDisambiguation(
    skillName: SkillName,
    selectedFolderId: string,
    pendingParams: Record<string, unknown>,
    operatorEmail: string
  ): Promise<TurnResponseDto> {
    const traceId = generateTraceId();
    const res = await this.kernel.planSkill(
      traceId,
      skillName,
      { ...pendingParams, folderId: selectedFolderId },
      operatorEmail
    );
    if (res.kind === 'preview') {
      return {
        traceId,
        assistantReply: 'Pasta confirmada. Revise o cartão de pré-execução abaixo para aprovar:',
        queryCards: [],
        actionPreviews: [res.preview]
      };
    }
    return {
      traceId,
      assistantReply: 'Seleção aplicada.',
      queryCards: res.kind === 'query' ? [res.card] : [],
      actionPreviews: []
    };
  }

  stageVolatileCapture(params: {
    pngBuffer: Buffer;
    sourceLabel: string;
    width: number;
    height: number;
    thumbnailDataUrl: string;
  }): ScreenCapturePreviewDto {
    const captureId = `CAP-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.volatileCaptures.set(captureId, {
      pngBuffer: Buffer.from(params.pngBuffer),
      sourceLabel: params.sourceLabel,
      width: params.width,
      height: params.height
    });
    return {
      captureId,
      sourceLabel: params.sourceLabel,
      width: params.width,
      height: params.height,
      thumbnailDataUrl: params.thumbnailDataUrl
    };
  }

  discardVolatileCapture(captureId: string): void {
    const item = this.volatileCaptures.get(captureId);
    if (item) {
      item.pngBuffer.fill(0);
      this.volatileCaptures.delete(captureId);
    }
  }

  async executeVisionConsult(captureId: string, question: string): Promise<string> {
    const item = this.volatileCaptures.get(captureId);
    if (!item) {
      throw new Error('Captura expirada ou já descartada da memória RAM.');
    }

    try {
      this.reportTelemetry('warroom', 'working', `Analisando captura: ${item.sourceLabel.slice(0, 55)}`);
      const geminiKey = this.getGeminiApiKey?.()?.trim() ?? '';
      if (geminiKey) {
        const model = this.getConfig().gcp.modelId || 'gemini-2.5-flash';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: {
              parts: [
                {
                  text: 'Você é um consultor técnico de TI e Infraestrutura da Diefra. Analise a captura de tela em Português do Brasil de forma direta e prática.'
                }
              ]
            },
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: item.pngBuffer.toString('base64')
                    }
                  },
                  { text: question || 'Explique o que aparece neste recorte e o que checar primeiro.' }
                ]
              }
            ]
          })
        });
        if (!res.ok) {
          throw new Error(`Gemini Vision HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        return (
          data.candidates?.[0]?.content?.parts?.[0]?.text ??
          'Sem resposta textual retornada pelo modelo.'
        );
      }

      const token = await this.getVertexAccessToken().catch(() => null);
      if (!token) {
        return (
          `[Modo Consultivo — Sem Chave Gemini Configurada]\n` +
          `Fonte capturada: "${item.sourceLabel}" (${item.width}x${item.height}px).\n` +
          `Dica: cole sua chave gratuita/econômica do Google AI Studio (GEMINI_API_KEY) na aba Servidor & IA para habilitar análise visual completa com Gemini 2.5 Flash.`
        );
      }

      const cfg = this.getConfig();
      const url =
        `https://${cfg.gcp.location}-aiplatform.googleapis.com/v1/projects/` +
        `${encodeURIComponent(cfg.gcp.projectId)}/locations/${encodeURIComponent(cfg.gcp.location)}` +
        `/publishers/google/models/${encodeURIComponent(cfg.gcp.modelId)}:generateContent`;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: 'Você é um consultor técnico somente leitura para o administrador de TI da Diefra. Analise a captura de tela e responda de forma direta.'
              }
            ]
          },
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/png',
                    data: item.pngBuffer.toString('base64')
                  }
                },
                { text: question || 'Explique o que aparece neste recorte e o que checar primeiro.' }
              ]
            }
          ]
        })
      });

      if (!res.ok) {
        throw new Error(`Vertex AI Vision HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return (
        data.candidates?.[0]?.content?.parts?.[0]?.text ??
        'Sem resposta textual retornada pelo modelo.'
      );
    } finally {
      this.discardVolatileCapture(captureId);
      this.reportTelemetry('desk', 'idle', 'Disponível · Em Guarda');
    }
  }

  private buildRouterSystemPrompt(): string {
    const cfg = this.getConfig();
    const memCtx: string[] = [];
    if (this.lastFluigTicket) {
      memCtx.push(
        `Último chamado Fluig inspecionado na sessão: #${this.lastFluigTicket.protocolo} (Solicitante: ${this.lastFluigTicket.solicitanteEmail}, Obras: ${this.lastFluigTicket.extractedObras.length}).`
      );
    }
    if (this.lastObraItems.length > 0) {
      memCtx.push(`Lista de obras ativa em memória: ${this.lastObraItems.length} códigos.`);
    }

    return (
      `Você é ${cfg.widget.assistantName}, assistente inteligente de TI e Infraestrutura corporativa (${cfg.domain}). ` +
      `Conversa natural em Português do Brasil: se o usuário fizer uma pergunta técnica geral, dúvida de TI, script, rede ou conversa normal que não exige mutação em sistema, responda de forma útil e inteligente em 'assistantReply' com 'intents: []'. ` +
      `Quando o usuário pedir uma ação operacional, preencha 'intents' usando as 8 skills:\n` +
      `- fluig_crm: params { action: 'query' | 'inspect' | 'claim' | 'classify' | 'sync', protocolo?: string, query?: string }\n` +
      `- email_routine: params { action: 'query' | 'sync' | 'draft_and_send', topicId?: number, onlyPendingReplies?: boolean, deliveryMode?: 'save_gmail_draft' | 'send_email' }\n` +
      `- drives: params { action: 'list' | 'grant', folderName?: string, userEmail?: string, role?: 'reader' | 'writer' }\n` +
      `- invoices_contracts: params { action: 'query' | 'append', supplier?: string, invoiceNumber?: string, amount?: string, dueDate?: string, costCenter?: string }\n` +
      `- licenses: params { action: 'query' | 'assign', software?: string, userEmail?: string, department?: string }\n` +
      `- offboarding: params { userEmail: string }\n` +
      `- onboarding: params { givenName: string, familyName: string, primaryEmail: string }\n` +
      `- screen_freefall: params { utterance: string } (clicar, mover mouse, rolar tela, digitar ou guiar na tela)\n` +
      memCtx.join(' ')
    );
  }

  private async callGeminiApiKeyRouter(
    userText: string,
    apiKey: string
  ): Promise<RouterSchemaOutput> {
    const model = this.getConfig().gcp.modelId || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const contents = this.historyRam.map((h) => ({
      role: h.role,
      parts: [{ text: h.text }]
    }));
    if (contents.length === 0 || contents[contents.length - 1].parts[0].text !== userText) {
      contents.push({ role: 'user', parts: [{ text: userText }] });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: this.buildRouterSystemPrompt() }]
        },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: ROUTER_RESPONSE_SCHEMA,
          temperature: 0.15
        }
      })
    });

    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    return JSON.parse(rawJson) as RouterSchemaOutput;
  }

  private async callVertexSingleRouter(
    userText: string,
    accessToken: string
  ): Promise<RouterSchemaOutput> {
    const cfg = this.getConfig();
    const url =
      `https://${cfg.gcp.location}-aiplatform.googleapis.com/v1/projects/` +
      `${encodeURIComponent(cfg.gcp.projectId)}/locations/${encodeURIComponent(cfg.gcp.location)}` +
      `/publishers/google/models/${encodeURIComponent(cfg.gcp.modelId)}:generateContent`;

    const contents = this.historyRam.map((h) => ({
      role: h.role,
      parts: [{ text: h.text }]
    }));
    if (contents.length === 0 || contents[contents.length - 1].parts[0].text !== userText) {
      contents.push({ role: 'user', parts: [{ text: userText }] });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: this.buildRouterSystemPrompt() }]
        },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: ROUTER_RESPONSE_SCHEMA,
          temperature: 0.1
        }
      })
    });

    if (!res.ok) {
      throw new Error(`Vertex AI Router HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    return JSON.parse(rawJson) as RouterSchemaOutput;
  }

  /**
   * Smart Local Intent Extractor (used when neither Central Server nor Gemini/Vertex key is configured yet).
   */
  public parseIntentLocallyForHomolog(text: string): RouterSchemaOutput {
    const lower = text.toLowerCase();
    const intents: SkillIntentDto[] = [];
    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const email = emailMatch ? emailMatch[0].toLowerCase() : '';

    // Check external out-of-scope portals
    if (/\b(zabbix|proxmox|wazuh|fortdesk|grafana|keepit|selbetti)\b/i.test(lower)) {
      return {
        assistantReply:
          'Sistemas externos (Zabbix, Proxmox, Wazuh, FortDesk, Grafana) estão fora do escopo de API da Fase 1. Use o botão "Janela" ou o modo Guide para ajuda visual.',
        intents: []
      };
    }

    // 0A. Screen Control / Freefall
    const instant = matchInstantCommand(text);
    if (
      instant ||
      /\b(na\s+minha\s+tela|na\s+tela|clica\w*|clique|mover\s+mouse|rolar|digitar|digite|pressionar|aperte|onde\s+clico|onde\s+fica|me\s+mostr[ae]\s+onde|modo\s+guide|modo\s+drive|dry[- ]?run|focar\s+janela|painel\s+admin|admin\.google\.com|excluir\s+arquivo|apagar\s+arquivo|deletar\s+arquivo)\b/i.test(
        lower
      )
    ) {
      return {
        assistantReply: '',
        intents: [
          {
            skillName: 'screen_freefall',
            params: { utterance: text }
          }
        ]
      };
    }

    // 0B. TOTVS Fluig CRM (Gestão de Chamados — smart distinction between inspect vs claim vs classify!)
    if (/\b(fluig|chamado\w*|protocolo|ticket\w*)\b/i.test(lower) || /^#?\d{4,7}$/.test(text.trim())) {
      const protocolo =
        extractProtocolNumber(text) ||
        (text.trim().match(/^#?(\d{4,7})$/)?.[1] ?? '');

      // Note: "pegar o email" is inspect, whereas "assumir chamado" / "pegar o chamado" is claim!
      const isClaim =
        /\b(assum\w*|atender|claim)\b/i.test(lower) ||
        /\bpegar\s+(?:o\s+)?(?:chamado|protocolo|ticket)\b/i.test(lower);
      const isClassify = /\b(classific\w*|mover\s+chamado|encaminhar\s+chamado)\b/i.test(lower);
      const isSync = /\b(sincroniz\w*|atualiz\w*\s+fila|sync)\b/i.test(lower);

      if (isClaim) {
        intents.push({
          skillName: 'fluig_crm',
          params: { action: 'claim', protocolo }
        });
      } else if (isClassify) {
        intents.push({
          skillName: 'fluig_crm',
          params: { action: 'classify', protocolo }
        });
      } else if (isSync) {
        intents.push({
          skillName: 'fluig_crm',
          params: { action: 'sync' }
        });
      } else if (protocolo) {
        intents.push({
          skillName: 'fluig_crm',
          params: { action: 'inspect', protocolo }
        });
      } else {
        intents.push({
          skillName: 'fluig_crm',
          params: { action: 'query', query: '' }
        });
      }
      return { assistantReply: '', intents };
    }

    // 0C. Email, Chat & Agenda CRM (Caderno de Rotina)
    if (
      /\b(crm|rotina|pend[êe]ncia\w*|rascunho\w*|responder item|responder email|e-?mails?\s+pendente\w*|caixa de entrada|agenda|sincronizar rotina|sincronizar email\w*)\b/i.test(
        lower
      )
    ) {
      const itemMatch = text.match(/(?:item|id|topico|tópico|#)\s*(\d{1,8})/i);
      const topicId = itemMatch ? Number(itemMatch[1]) : 0;

      if (/\b(sincroniz\w*|sync)\b/i.test(lower)) {
        intents.push({
          skillName: 'email_routine',
          params: { action: 'sync' }
        });
      } else if (/\b(responder|elaborar|rascunho|enviar resposta)\b/i.test(lower) && topicId > 0) {
        const sendNow = /\b(enviar agora|disparar email|send_email)\b/i.test(lower);
        intents.push({
          skillName: 'email_routine',
          params: {
            action: 'draft_and_send',
            topicId,
            deliveryMode: sendNow ? 'send_email' : 'save_gmail_draft'
          }
        });
      } else {
        const onlyPending = /\b(pendente\w*|aguardando resposta|responder)\b/i.test(lower);
        intents.push({
          skillName: 'email_routine',
          params: { action: 'query', onlyPendingReplies: onlyPending }
        });
      }
      return { assistantReply: '', intents };
    }

    // 1. Offboarding
    if (/\b(inativ\w*|deslig\w*|bloquear conta|offboard\w*)\b/i.test(lower)) {
      intents.push({
        skillName: 'offboarding',
        params: { userEmail: email }
      });
    }

    // 2. Onboarding / User Creation
    if (/\b(criar usu\w*|criar conta|novo usu\w*|novo colaborador|onboard\w*)\b/i.test(lower)) {
      const nameMatch = text.match(
        /(?:usu[aá]rio|conta|colaborador|para)\s+([A-ZÀ-Úa-zà-ú]+)\s+([A-ZÀ-Úa-zà-ú]+)/i
      );
      intents.push({
        skillName: 'onboarding',
        params: {
          givenName: nameMatch?.[1] ?? '',
          familyName: nameMatch?.[2] ?? '',
          primaryEmail: email
        }
      });
    }

    // 3. Shared Drives & Folders
    if (/\b(drive\w*|pasta\w*|acesso|permiss\w*|libera\w*)\b/i.test(lower)) {
      const isGrant = /\b(libera\w*|conced\w*|dar acesso|permiss\w*)\b/i.test(lower);
      const folderMatch =
        text.match(/pasta\s+"?([A-Za-zÀ-ú0-9_\s-]+?)"?(?:\s+para|\s*$)/i) ??
        text.match(/em\s+"?([A-Za-zÀ-ú0-9_-]+)"?/i);
      const role = /\b(edi\w*|writer|escrita)\b/i.test(lower) ? 'writer' : 'reader';
      intents.push({
        skillName: 'drives',
        params: isGrant
          ? {
              action: 'grant',
              folderName: folderMatch?.[1]?.trim() ?? '',
              userEmail: email || (this.lastFluigTicket?.solicitanteEmail ?? ''),
              role
            }
          : {
              action: 'list',
              folderName: folderMatch?.[1]?.trim() ?? ''
            }
      });
    }

    // 4. Invoices & Contracts
    if (/\b(nf\b|nfs\b|nota\w* fisca\w*|contrato\w*|fornecedor\w*)\b/i.test(lower)) {
      const wantsQuery = /\b(quais|listar|consultar|vencem|soma|mostrar|ver)\b/i.test(lower);
      const wantsAppend = /\b(registr\w*|lan[çc]\w*|adicion\w*|cadastrar|inserir)\b/i.test(lower);

      if (wantsQuery || !wantsAppend) {
        const supMatch = text.match(/fornecedor(?:a)?\s+([A-Za-zÀ-ú0-9]+)/i);
        intents.push({
          skillName: 'invoices_contracts',
          params: { action: 'query', supplier: supMatch?.[1] ?? '' }
        });
      }
      if (wantsAppend) {
        const nfNum = text.match(/nf[-\s]*(\d+)/i)?.[1];
        const valMatch = text.match(/r\$\s*([\d.,]+)/i)?.[1];
        const dateMatch = text.match(/(\d{2}\/\d{2}(?:\/\d{4})?)/)?.[1];
        const ccMatch = text.match(/centro(?:\s+de)?\s+custo\s+([A-Za-z0-9_-]+)/i)?.[1];
        const supMatch = text.match(/fornecedor(?:a)?\s+([A-Za-zÀ-ú0-9]+)/i)?.[1];

        intents.push({
          skillName: 'invoices_contracts',
          params: {
            action: 'append',
            supplier: supMatch ?? '',
            invoiceNumber: nfNum ? `NF-${nfNum}` : '',
            amount: valMatch ?? '',
            dueDate: dateMatch && dateMatch.length === 5 ? `${dateMatch}/2026` : dateMatch ?? '',
            costCenter: ccMatch ?? ''
          }
        });
      }
    }

    // 5. Software Licenses
    if (/\b(licen[çc]\w*|software\w*|autodesk|autocad)\b/i.test(lower)) {
      const wantsAssign = /\b(atribu\w*|registr\w*|alocar|vincular)\b/i.test(lower) && Boolean(email);
      const swMatch = text.match(/(?:licen[çc]a|software)\s+([A-Za-z0-9\s]+?)(?:\s+para|\s*$)/i);
      const deptMatch = text.match(/setor\s+([A-Za-zÀ-ú0-9_-]+)/i);

      intents.push({
        skillName: 'licenses',
        params: wantsAssign
          ? {
              action: 'assign',
              software: swMatch?.[1]?.trim() ?? 'AutoCAD AEC Collection',
              userEmail: email,
              department: deptMatch?.[1]?.trim() ?? 'Engenharia'
            }
          : {
              action: 'query',
              software: /autocad|autodesk/i.test(lower) ? 'AutoCAD' : ''
            }
      });
    }

    // 6. Natural greetings / help
    if (/^(oi|ol[áa]|bom\s+dia|boa\s+tarde|boa\s+noite|e\s+a[íi]|tudo\s+bem|ajuda|help)\b/i.test(lower)) {
      return {
        assistantReply:
          'Olá! Estou pronto. Você pode me pedir fluxos completos (ex.: "acessar o chamado 36551 no Fluig e liberar os drives para o solicitante"), colar tabelas de obras, controlar a tela ou conectar sua chave Gemini 2.5 Flash na aba Servidor & IA para conversas abertas.',
        intents: []
      };
    }

    if (intents.length === 0) {
      return {
        assistantReply:
          'Ainda estou operando no planejador local (sem chave Gemini ativa). Para conversas abertas de IA, cole sua chave Gemini API na aba Servidor & IA (ícone de servidor no topo), ou peça uma rotina direta: ex. "consultar chamado 36551 no Fluig e liberar os drives".',
        intents: []
      };
    }

    return {
      assistantReply: '',
      intents
    };
  }
}
