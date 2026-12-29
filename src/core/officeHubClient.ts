import {
  AgentAccountTransparencyDto,
  OfficeChatMessageDto,
  OfficeConnectionStateDto,
  OfficeHubConfigDto,
  OfficeMemberDto,
  OfficeSubZone,
  OfficeZone,
  SkillName,
  WidgetProfileDto
} from '../shared/types';
import { ActionJournal } from './journal';

export interface WebSocketAdapter {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (ev: { data?: unknown; code?: number; reason?: string; message?: string }) => void
  ): void;
}

export type WebSocketFactory = (url: string) => WebSocketAdapter;

const WS_OPEN = 1;
const IDLE_TO_LOUNGE_MS = 4 * 60 * 1000;

const PUBLISHED_SKILLS: SkillName[] = [
  'fluig_crm',
  'drives',
  'email_routine',
  'screen_freefall',
  'onboarding',
  'offboarding',
  'licenses',
  'invoices_contracts'
];

export function subZoneToWireZone(subZone: OfficeSubZone): OfficeZone {
  switch (subZone) {
    case 'bancada':
    case 'fluig':
    case 'google':
    case 'noc':
      return 'desk';
    case 'warroom':
      return 'warroom';
    case 'proxmox':
    case 'lab':
      return 'rack';
    case 'lounge':
      return 'lounge';
  }
}

export function defaultSubZoneForWireZone(zone: OfficeZone): OfficeSubZone {
  switch (zone) {
    case 'desk':
      return 'bancada';
    case 'warroom':
      return 'warroom';
    case 'rack':
      return 'proxmox';
    case 'lounge':
      return 'lounge';
  }
}

export function buildCompatibleMascotPayload(
  widget: WidgetProfileDto,
  subZone: OfficeSubZone = 'bancada',
  accounts?: AgentAccountTransparencyDto
): Record<string, unknown> {
  const hero = widget.adventureHero;
  return {
    // Compatible 2.5D AGY Dot fields so colleague's office view renders cleanly
    color: widget.accentColor || '#F59E0B',
    primaryColor: widget.accentColor || '#F59E0B',
    accentColor: hero?.auraColor || widget.accentColor || '#38BDF8',
    hat: hero?.showHeadgear === false ? 'none' : 'crown',
    accessory: hero?.weaponStyle || 'signature',
    preset: widget.avatarPreset || 'bot',
    // Rich DiefraHero 3D RPG + Sub-Environment + Account Transparency metadata
    name: widget.assistantName || 'DiefraHero',
    agentType: 'diefra-hero-3d',
    agentName: widget.assistantName || 'DiefraHero',
    subZone,
    heroClass: hero?.heroClass || 'knight',
    weaponStyle: hero?.weaponStyle || 'signature',
    offhandStyle: hero?.offhandStyle || 'signature',
    showHeadgear: hero?.showHeadgear !== false,
    showCape: hero?.showCape !== false,
    armorTint: hero?.armorTint || 'original',
    auraColor: hero?.auraColor || '#38BDF8',
    skills: PUBLISHED_SKILLS,
    accounts: {
      fluig: {
        authenticated: Boolean(accounts?.fluigAuthenticated),
        user: accounts?.fluigUser || ''
      },
      google: {
        authenticated: Boolean(accounts?.googleAuthenticated),
        email: accounts?.googleEmail || ''
      }
    },
    crmSummary: {
      fluigToClassify: accounts?.fluigToClassify ?? 0,
      fluigInAttendance: accounts?.fluigInAttendance ?? 0,
      fluigPaused: accounts?.fluigPaused ?? 0,
      googlePendingReplies: accounts?.googlePendingReplies ?? 0
    }
  };
}

export function extractRoomMentionCommand(
  text: string,
  myMemberId: string,
  assistantName: string
): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  // Ignore automated bot replies to prevent infinite agent-to-agent loops
  if (/^(\[DiefraHero\]|\[Auto\]|🤖)/i.test(trimmed)) {
    return null;
  }

  const cleanId = myMemberId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const firstIdPart = myMemberId.split('.')[0]?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') || 'agente';
  const cleanAssistant = assistantName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const regex = new RegExp(
    `(?:^|\\s)@(?:${cleanId}|${firstIdPart}|${cleanAssistant}|diefrahero|hero)\\b[:,-]?\\s*(.*)$`,
    'i'
  );
  const match = trimmed.match(regex);
  if (!match) return null;
  return (match[1] || 'qual seu status atual?').trim();
}

export class OfficeHubClient {
  private ws: WebSocketAdapter | null = null;
  private connected = false;
  private connecting = false;
  private disposed = false;
  private lastError = '';
  private members: OfficeMemberDto[] = [];
  private messages: OfficeChatMessageDto[] = [];
  private seenMessageIds = new Set<string>();
  private initialHistoryLoaded = false;
  private lastAutoReplyAtMs = 0;

  private currentZone: OfficeZone = 'desk';
  private currentSubZone: OfficeSubZone = 'bancada';
  private currentMood = 'idle';
  private currentActivity = 'Disponível · Em Guarda';
  private myAccounts: AgentAccountTransparencyDto = {
    fluigAuthenticated: false,
    fluigUser: '',
    googleAuthenticated: false,
    googleEmail: '',
    fluigToClassify: 0,
    fluigInAttendance: 0,
    fluigPaused: 0,
    googlePendingReplies: 0
  };

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private idleLoungeTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly stateListeners = new Set<(state: OfficeConnectionStateDto) => void>();
  private mentionHandler:
    | ((msg: OfficeChatMessageDto, commandText: string) => Promise<void>)
    | null = null;

  constructor(
    private readonly getOfficeConfig: () => OfficeHubConfigDto,
    private readonly getWidgetProfile: () => WidgetProfileDto,
    private readonly getToken: () => string,
    private readonly hasCustomToken: () => boolean,
    private readonly journal: ActionJournal,
    private readonly wsFactory: WebSocketFactory = (url) =>
      new (globalThis.WebSocket as unknown as new (u: string) => WebSocketAdapter)(url)
  ) {
    this.currentZone = this.getOfficeConfig().defaultZone || 'desk';
  }

  onStateChange(listener: (state: OfficeConnectionStateDto) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  setMentionHandler(
    handler: (msg: OfficeChatMessageDto, commandText: string) => Promise<void>
  ): void {
    this.mentionHandler = handler;
  }

  getState(): OfficeConnectionStateDto {
    const cfg = this.getOfficeConfig();
    return {
      connected: this.connected,
      connecting: this.connecting,
      wsUrl: cfg.wsUrl,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      onlineCount: this.members.filter((m) => m.online).length,
      members: [...this.members],
      messages: [...this.messages],
      config: cfg,
      hasCustomToken: this.hasCustomToken(),
      myAccounts: { ...this.myAccounts }
    };
  }

  updateAccountTelemetry(next: AgentAccountTransparencyDto): void {
    const prevJson = JSON.stringify(this.myAccounts);
    const nextJson = JSON.stringify(next);
    if (prevJson === nextJson) return;
    this.myAccounts = { ...next };
    if (this.connected && this.ws && this.ws.readyState === WS_OPEN) {
      this.updatePresence({});
    } else {
      this.emitState();
    }
  }

  private emitState(): void {
    const snap = this.getState();
    for (const listener of this.stateListeners) {
      try {
        listener(snap);
      } catch {
        // ignore UI listener errors
      }
    }
  }

  start(): void {
    this.disposed = false;
    if (!this.getOfficeConfig().enabled) {
      this.disconnect();
      return;
    }
    this.connectNow();
  }

  reconnect(): void {
    this.disconnect(false);
    this.reconnectAttempt = 0;
    if (this.getOfficeConfig().enabled) {
      this.connectNow();
    } else {
      this.emitState();
    }
  }

  disconnect(clearTimers = true): void {
    if (clearTimers && this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.idleLoungeTimer) {
      clearTimeout(this.idleLoungeTimer);
      this.idleLoungeTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.connected = false;
    this.connecting = false;
    this.emitState();
  }

  dispose(): void {
    this.disposed = true;
    this.disconnect(true);
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.getOfficeConfig().enabled) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delays = [2000, 4500, 9000, 15000, 25000];
    const delay = delays[Math.min(this.reconnectAttempt, delays.length - 1)];
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectNow();
    }, delay);
  }

  private resetIdleLoungeTimer(): void {
    if (this.idleLoungeTimer) {
      clearTimeout(this.idleLoungeTimer);
      this.idleLoungeTimer = null;
    }
    if (!this.connected) return;
    // Do not move to lounge if waiting on human Safety Gate approval!
    if (this.currentMood === 'alert') return;

    this.idleLoungeTimer = setTimeout(() => {
      if (this.connected && this.currentMood === 'idle' && this.currentZone !== 'lounge') {
        this.updatePresence({
          zone: 'lounge',
          subZone: 'lounge',
          mood: 'idle',
          activityText: 'No café · Disponível'
        });
      }
    }, IDLE_TO_LOUNGE_MS);
  }

  private connectNow(): void {
    const cfg = this.getOfficeConfig();
    if (!cfg.enabled || !cfg.wsUrl.trim()) {
      return;
    }
    if (this.ws && (this.connected || this.connecting)) {
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(cfg.wsUrl.trim());
      if (parsedUrl.protocol !== 'ws:' && parsedUrl.protocol !== 'wss:') {
        throw new Error('Use ws:// ou wss://');
      }
    } catch (err) {
      this.lastError = `URL WebSocket inválida (${cfg.wsUrl}): ${
        err instanceof Error ? err.message : String(err)
      }`;
      this.emitState();
      return;
    }

    this.connecting = true;
    this.lastError = '';
    this.initialHistoryLoaded = false;
    this.emitState();

    let socket: WebSocketAdapter;
    try {
      socket = this.wsFactory(parsedUrl.toString());
    } catch (err) {
      this.connecting = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitState();
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket) return;
      this.connected = true;
      this.connecting = false;
      this.reconnectAttempt = 0;
      this.lastError = '';

      const token = this.getToken();
      const widget = this.getWidgetProfile();
      const currentCfg = this.getOfficeConfig();
      this.currentZone = currentCfg.defaultZone || 'desk';
      this.currentSubZone = defaultSubZoneForWireZone(this.currentZone);

      const helloPayload = {
        type: 'hello',
        token,
        member: {
          id: currentCfg.memberId || 'analista.ti',
          displayName: currentCfg.displayName || `Analista (${widget.assistantName})`,
          role: currentCfg.role || 'infra',
          mascot: buildCompatibleMascotPayload(widget, this.currentSubZone, this.myAccounts),
          mood: this.currentMood,
          zone: this.currentZone,
          activityText: this.currentActivity
        }
      };

      socket.send(JSON.stringify(helloPayload));
      this.journal.appendLog(
        'office_hub_connected',
        { wsUrl: currentCfg.wsUrl, memberId: currentCfg.memberId, zone: this.currentZone },
        token ? [token] : []
      );
      this.resetIdleLoungeTimer();
      this.emitState();
    });

    socket.addEventListener('message', (ev) => {
      if (this.ws !== socket) return;
      const rawStr =
        typeof ev.data === 'string'
          ? ev.data
          : Buffer.isBuffer(ev.data)
            ? ev.data.toString('utf8')
            : String(ev.data ?? '');
      if (!rawStr) return;

      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(rawStr) as Record<string, unknown>;
      } catch {
        return;
      }

      if (frame.type === 'error') {
        this.lastError = String(frame.error ?? 'Erro retornado pelo Office Hub.');
        this.emitState();
        return;
      }

      if (frame.type === 'office:state') {
        if (Array.isArray(frame.members)) {
          this.members = frame.members as OfficeMemberDto[];
        }
        if (Array.isArray(frame.messages)) {
          const incomingMsgs = frame.messages as OfficeChatMessageDto[];
          const wasInitial = !this.initialHistoryLoaded;
          this.initialHistoryLoaded = true;
          this.messages = incomingMsgs;

          for (const m of incomingMsgs) {
            if (!m?.id) continue;
            if (this.seenMessageIds.has(m.id)) continue;
            this.seenMessageIds.add(m.id);

            // Do not auto-trigger on historical messages replayed on initial 'hello' join!
            if (!wasInitial) {
              this.maybeHandleIncomingRoomMessage(m);
            }
          }
        }
        this.emitState();
      }
    });

    socket.addEventListener('close', (ev) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.connected = false;
      this.connecting = false;
      if (ev.code === 4001) {
        this.lastError = 'Token da sala recusado pelo servidor (4001).';
        this.emitState();
        return; // Do not spam reconnect with wrong token
      }
      this.emitState();
      this.scheduleReconnect();
    });

    socket.addEventListener('error', (ev) => {
      if (this.ws !== socket) return;
      this.lastError = ev.message || 'Falha de conexão WebSocket com o Escritório TI.';
      this.emitState();
    });
  }

  private maybeHandleIncomingRoomMessage(msg: OfficeChatMessageDto): void {
    const cfg = this.getOfficeConfig();
    if (!cfg.respondToMentions || !this.mentionHandler) return;
    if (msg.fromId === cfg.memberId) return;

    const widget = this.getWidgetProfile();
    const command = extractRoomMentionCommand(msg.text, cfg.memberId, widget.assistantName);
    if (!command) return;

    const now = Date.now();
    if (now - this.lastAutoReplyAtMs < 4000) {
      return;
    }
    this.lastAutoReplyAtMs = now;

    this.mentionHandler(msg, command).catch((err) => {
      console.error('[OfficeHubClient] Erro ao processar menção da sala:', err);
    });
  }

  updatePresence(patch: {
    zone?: OfficeZone;
    subZone?: OfficeSubZone;
    mood?: string;
    activityText?: string;
    syncMascot?: boolean;
  }): void {
    if (patch.subZone) {
      this.currentSubZone = patch.subZone;
      this.currentZone = patch.zone ?? subZoneToWireZone(patch.subZone);
    } else if (patch.zone) {
      this.currentZone = patch.zone;
      this.currentSubZone = defaultSubZoneForWireZone(patch.zone);
    }
    if (patch.mood) this.currentMood = patch.mood;
    if (patch.activityText !== undefined) {
      this.currentActivity = patch.activityText.trim().slice(0, 120) || 'Disponível';
    }

    const cfg = this.getOfficeConfig();
    const widget = this.getWidgetProfile();
    const mascotPayload = buildCompatibleMascotPayload(widget, this.currentSubZone, this.myAccounts);

    // Optimistically update local member snapshot so 3D Office reflects equipment/tint changes in 0ms
    const myIdx = this.members.findIndex((m) => m.id === cfg.memberId);
    if (myIdx >= 0) {
      this.members[myIdx] = {
        ...this.members[myIdx],
        displayName: cfg.displayName,
        role: cfg.role,
        zone: this.currentZone,
        mood: this.currentMood,
        activityText: this.currentActivity,
        mascot: mascotPayload
      };
      this.emitState();
    }

    if (!this.ws || !this.connected || this.ws.readyState !== WS_OPEN) {
      return;
    }

    const frame: Record<string, unknown> = {
      type: 'presence:update',
      zone: this.currentZone,
      mood: this.currentMood,
      activityText: this.currentActivity,
      displayName: cfg.displayName,
      role: cfg.role,
      mascot: mascotPayload
    };

    try {
      this.ws.send(JSON.stringify(frame));
      this.resetIdleLoungeTimer();
    } catch {
      // ignore transient socket error
    }
  }

  sendChat(text: string, kind: 'chat' | 'ping' = 'chat'): void {
    const clean = text.trim().slice(0, 280);
    if (!clean) return;
    if (!this.ws || !this.connected || this.ws.readyState !== WS_OPEN) {
      throw new Error('Escritório TI desconectado no momento. Verifique a conexão com o servidor da sala.');
    }
    this.ws.send(
      JSON.stringify({
        type: 'office:chat',
        text: clean,
        kind
      })
    );
    this.resetIdleLoungeTimer();
  }
}
