import type { AssistantBridgeApi } from '../preload/preload';
import type {
  AdventureHeroClass,
  AdventureHeroConfigDto,
  AdventureOffhandStyle,
  AdventureWeaponStyle,
  AppNoteEntryDto,
  DiagnosticsEntryDto,
  FreefallMode,
  InfraAuthScheme,
  InfraServerStatusDto,
  OfficeConnectionStateDto,
  OfficeMemberDto,
  OfficeRole,
  OfficeSubZone,
  QueryResultCardDto,
  ScreenCapturePreviewDto,
  TurnResponseDto,
  WidgetProfileDto
} from '../shared/types';
import { createActionPreviewCardElement } from './actionPreviewCard';
import { AdventureHeroViewport, HeroActionTrigger } from './adventureHero3d';
import {
  extractMemberAccounts,
  IsometricOffice3dViewport,
  OFFICE_STATIONS,
  resolveMemberSubZone
} from './isometricOffice3d';
import { getUiIconSvg, MascotReactionState } from './mascotSvg';

declare global {
  interface Window {
    diefraAssistant: AssistantBridgeApi;
  }
}

const HERO_CLASS_LABELS: Record<AdventureHeroClass, string> = {
  knight: 'CAVALEIRO',
  mage: 'MAGO ARCANO',
  rogue: 'EXPLORADOR',
  barbarian: 'BÁRBARO',
  guardian_tech: 'GUARDIÃO TECH'
};

const DEFAULT_HERO: AdventureHeroConfigDto = {
  heroClass: 'knight',
  weaponStyle: 'signature',
  offhandStyle: 'signature',
  showHeadgear: true,
  showCape: true,
  armorTint: 'original',
  auraColor: '#38BDF8'
};

let currentHeroConfig: AdventureHeroConfigDto = { ...DEFAULT_HERO };
let draftHeroConfig: AdventureHeroConfigDto = { ...DEFAULT_HERO };
let draftUiColor = '#F59E0B';

let currentProfile: WidgetProfileDto = {
  assistantName: 'DiefraHero',
  avatarPreset: 'bot',
  accentColor: '#F59E0B',
  hotkey: 'Alt+Space',
  freefallMode: 'drive',
  voiceRepliesEnabled: false,
  adventureHero: currentHeroConfig
};

let currentMascotState: MascotReactionState = 'idle';
let stagedCapture: ScreenCapturePreviewDto | null = null;
let isListening = false;

let header3d: AdventureHeroViewport | null = null;
let compact3d: AdventureHeroViewport | null = null;
let wardrobe3d: AdventureHeroViewport | null = null;
let office3d: IsometricOffice3dViewport | null = null;
let preferOfficeWide = true;
let latestOfficeSnapshot: OfficeConnectionStateDto | null = null;

const messagesList = document.getElementById('messages-list')!;
const statusPill = document.getElementById('status-pill')!;
const statusDot = document.getElementById('status-dot')!;
const compactStateDot = document.getElementById('compact-state-dot')!;
const compactNametag = document.getElementById('compact-nametag')!;
const assistantNameEl = document.getElementById('assistant-name')!;
const heroClassBadgeEl = document.getElementById('hero-class-badge')!;
const envBadgeEl = document.getElementById('env-badge')!;
const compactPet = document.getElementById('compact-pet')!;
const drawerShell = document.getElementById('drawer-shell')!;
const chatForm = document.getElementById('chat-form') as HTMLFormElement;
const chatInput = document.getElementById('chat-input') as HTMLInputElement;
const visionPreviewBar = document.getElementById('vision-preview-bar')!;
const visionThumb = document.getElementById('vision-thumb') as HTMLImageElement;
const visionSource = document.getElementById('vision-source')!;
const btnPttVoice = document.getElementById('btn-ptt-voice') as HTMLButtonElement;
const btnToggleTts = document.getElementById('btn-toggle-tts') as HTMLButtonElement;
const serverRouteIndicator = document.getElementById('server-route-indicator')!;

const IS_PET_WINDOW = new URLSearchParams(window.location.search).get('mode') === 'pet';

function init3dViewports(cfg: AdventureHeroConfigDto): void {
  const loadBin = (name: string) => window.diefraAssistant.loadModelAssetBinary(name);
  const headerContainer = document.getElementById('header-avatar-slot')!;
  const compactContainer = document.getElementById('compact-3d-stage')!;
  const wardrobeContainer = document.getElementById('wardrobe-3d-stage')!;

  if (IS_PET_WINDOW) {
    drawerShell.classList.add('hidden');
    compactPet.classList.remove('hidden');
    document.getElementById('app-root')!.classList.add('is-pet-mode');
    compact3d = new AdventureHeroViewport(
      {
        container: compactContainer,
        width: 168,
        height: 164,
        framing: 'full_pet',
        loadBinary: loadBin
      },
      cfg
    );
    return;
  }

  header3d = new AdventureHeroViewport(
    {
      container: headerContainer,
      width: 72,
      height: 72,
      framing: 'bust_header',
      loadBinary: loadBin
    },
    cfg
  );
  wardrobe3d = new AdventureHeroViewport(
    {
      container: wardrobeContainer,
      width: 280,
      height: 185,
      framing: 'wardrobe_turntable',
      interactiveRotate: true,
      onSittingChange: (sitting) => {
        const sitBtn = document.querySelector<HTMLButtonElement>('.emote-btn[data-action="sit"]');
        if (sitBtn) {
          sitBtn.textContent = sitting ? 'Levantar' : 'Sentar';
          sitBtn.classList.toggle('active-emote', sitting);
        }
      },
      loadBinary: loadBin
    },
    cfg
  );

  headerContainer.addEventListener('click', () => {
    header3d?.triggerHeroAction('cheer');
  });
}

function setMascotState(state: MascotReactionState, text: string): void {
  currentMascotState = state;
  statusPill.textContent = text;

  header3d?.setReactionState(state);
  compact3d?.setReactionState(state);
  wardrobe3d?.setReactionState(state);

  const dotColor =
    state === 'alert'
      ? '#F59E0B'
      : state === 'listening'
        ? '#38BDF8'
        : state === 'thinking'
          ? '#A855F7'
          : '#22C55E';

  statusDot.style.background = dotColor;
  statusDot.style.boxShadow = `0 0 8px ${dotColor}`;
  compactStateDot.style.background = dotColor;
  compactStateDot.style.boxShadow = `0 0 8px ${dotColor}`;
}

function mountStaticIcons(): void {
  document.getElementById('btn-open-crm')!.innerHTML = getUiIconSvg('crm', 15);
  document.getElementById('btn-tab-chat')!.innerHTML = getUiIconSvg('chat', 15);
  document.getElementById('btn-tab-office-icon')!.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
  // Shield & Sword RPG icon for Hero Hall tab!
  document.getElementById('btn-tab-customize')!.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
  document.getElementById('btn-tab-server')!.innerHTML = getUiIconSvg('server', 15);
  document.getElementById('btn-tab-history')!.innerHTML = getUiIconSvg('history', 15);
  document.getElementById('btn-collapse')!.innerHTML = getUiIconSvg('collapse', 16);
  document.getElementById('btn-stop-freefall')!.innerHTML = `${getUiIconSvg('stop', 11)} Parar`;
  document.getElementById('btn-capture-screen')!.innerHTML = `${getUiIconSvg('camera', 13)} Janela`;
  document.getElementById('btn-capture-clip')!.innerHTML = `${getUiIconSvg('scissors', 13)} Recorte`;
  document.getElementById('btn-send')!.innerHTML = getUiIconSvg('send', 15);
  document.getElementById('btn-office-send')!.innerHTML = getUiIconSvg('send', 15);
  btnPttVoice.innerHTML = `${getUiIconSvg('mic', 13)} Falar`;
}

function speakOfflineIfEnabled(text: string): void {
  if (!currentProfile.voiceRepliesEnabled || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const clean = text.replace(/\[TRC-[^\]]+\]/g, '').slice(0, 260);
    const utt = new SpeechSynthesisUtterance(clean);
    utt.lang = 'pt-BR';
    utt.rate = 1.08;
    window.speechSynthesis.speak(utt);
  } catch {
    // ignore
  }
}

function stopSpeechAndScreenNow(): void {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  window.diefraAssistant.stopFreefallNow().catch(console.error);
  setMascotState('alert', 'Em Guarda (Esc) · Parado');
  setTimeout(() => {
    if (currentMascotState === 'alert') {
      setMascotState('idle', 'Em Guarda · Pronto');
    }
  }, 1500);
}

function applyModeButtons(mode: FreefallMode): void {
  document.querySelectorAll<HTMLButtonElement>('.mode-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
}

function applyTtsButton(enabled: boolean): void {
  btnToggleTts.innerHTML = enabled
    ? `${getUiIconSvg('speakerOn', 13)} Voz On`
    : `${getUiIconSvg('speakerOff', 13)} Voz Off`;
  btnToggleTts.classList.toggle('active-toggle', enabled);
}

function syncHeroHallControls(): void {
  document.querySelectorAll<HTMLButtonElement>('.hero-class-btn').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.hero === draftHeroConfig.heroClass);
  });

  (document.getElementById('sel-hero-weapon') as HTMLSelectElement).value =
    draftHeroConfig.weaponStyle;
  (document.getElementById('sel-hero-offhand') as HTMLSelectElement).value =
    draftHeroConfig.offhandStyle;
  (document.getElementById('chk-hero-headgear') as HTMLInputElement).checked =
    draftHeroConfig.showHeadgear;
  (document.getElementById('chk-hero-cape') as HTMLInputElement).checked =
    draftHeroConfig.showCape;

  document.querySelectorAll<HTMLButtonElement>('#swatches-tint .color-swatch').forEach((btn) => {
    btn.classList.toggle(
      'selected',
      (btn.dataset.val ?? '').toLowerCase() === draftHeroConfig.armorTint.toLowerCase()
    );
  });

  document.querySelectorAll<HTMLButtonElement>('#swatches-aura .color-swatch').forEach((btn) => {
    btn.classList.toggle(
      'selected',
      (btn.dataset.val ?? '').toLowerCase() === draftHeroConfig.auraColor.toLowerCase()
    );
  });

  document.querySelectorAll<HTMLButtonElement>('.ui-accent-swatch').forEach((btn) => {
    btn.classList.toggle(
      'selected',
      (btn.dataset.color ?? '').toLowerCase() === draftUiColor.toLowerCase()
    );
  });

  wardrobe3d?.updateConfig(draftHeroConfig);
}

function applyProfileToUi(profile: WidgetProfileDto): void {
  currentProfile = profile;
  currentHeroConfig = profile.adventureHero
    ? { ...profile.adventureHero }
    : { ...DEFAULT_HERO };
  draftHeroConfig = { ...currentHeroConfig };
  draftUiColor = profile.accentColor || '#F59E0B';

  document.documentElement.style.setProperty('--accent', draftUiColor);
  assistantNameEl.textContent = profile.assistantName;
  compactNametag.textContent = profile.assistantName;
  heroClassBadgeEl.textContent = HERO_CLASS_LABELS[currentHeroConfig.heroClass] || 'HERÓI';

  const inpName = document.getElementById('inp-pet-name') as HTMLInputElement;
  if (inpName) inpName.value = profile.assistantName;

  header3d?.updateConfig(currentHeroConfig);
  compact3d?.updateConfig(currentHeroConfig);
  syncHeroHallControls();

  applyModeButtons(profile.freefallMode ?? 'drive');
  applyTtsButton(Boolean(profile.voiceRepliesEnabled));
}

function applyInfraServerToUi(srv: InfraServerStatusDto): void {
  const cfg = srv.config;
  (document.getElementById('chk-srv-enabled') as HTMLInputElement).checked = cfg.enabled;
  (document.getElementById('inp-srv-url') as HTMLInputElement).value = cfg.baseUrl;
  (document.getElementById('inp-srv-dispatch') as HTMLInputElement).value = cfg.dispatchPath;
  (document.getElementById('inp-srv-health') as HTMLInputElement).value = cfg.healthPath;
  (document.getElementById('sel-srv-scheme') as HTMLSelectElement).value = cfg.authScheme;
  (document.getElementById('inp-srv-header') as HTMLInputElement).value = cfg.authHeaderName;
  (document.getElementById('inp-srv-station') as HTMLInputElement).value = cfg.stationId;
  (document.getElementById('inp-srv-timeout') as HTMLInputElement).value = String(cfg.timeoutMs);
  (document.getElementById('inp-srv-token') as HTMLInputElement).value = '';

  const tokenPill = document.getElementById('dpapi-token-pill')!;
  if (srv.hasTokenInDpapi) {
    tokenPill.textContent = 'Protegido no DPAPI';
    tokenPill.classList.add('saved');
  } else {
    tokenPill.textContent = 'Sem token salvo';
    tokenPill.classList.remove('saved');
  }

  const badge = document.getElementById('srv-health-badge')!;
  if (cfg.enabled && cfg.baseUrl) {
    badge.textContent = 'Ativo · Configurado';
    badge.className = 'srv-badge online';
    serverRouteIndicator.textContent = 'Servidor TI Ativo';
    serverRouteIndicator.classList.add('server-on');
  } else {
    badge.textContent = 'Desativado';
    badge.className = 'srv-badge';
    serverRouteIndicator.textContent = 'Modo Local';
    serverRouteIndicator.classList.remove('server-on');
  }
}

function readDraftInfraServerFromUi() {
  return {
    enabled: (document.getElementById('chk-srv-enabled') as HTMLInputElement).checked,
    baseUrl: (document.getElementById('inp-srv-url') as HTMLInputElement).value.trim(),
    dispatchPath:
      (document.getElementById('inp-srv-dispatch') as HTMLInputElement).value.trim() ||
      '/api/v1/agents/dispatch',
    healthPath:
      (document.getElementById('inp-srv-health') as HTMLInputElement).value.trim() || '/health',
    authScheme: (document.getElementById('sel-srv-scheme') as HTMLSelectElement)
      .value as InfraAuthScheme,
    authHeaderName:
      (document.getElementById('inp-srv-header') as HTMLInputElement).value.trim() ||
      'Authorization',
    stationId:
      (document.getElementById('inp-srv-station') as HTMLInputElement).value.trim() ||
      'estacao-ti',
    timeoutMs:
      Number((document.getElementById('inp-srv-timeout') as HTMLInputElement).value) || 15000,
    forwardChatToServer: true
  };
}

function renderAppNotesTextarea(entries: AppNoteEntryDto[]): void {
  const area = document.getElementById('inp-app-notes') as HTMLTextAreaElement | null;
  if (!area) return;
  const lines: string[] = [];
  for (const e of entries) {
    for (const n of e.notes) {
      lines.push(`${e.appPattern}: ${n}`);
    }
  }
  area.value = lines.join('\n');
}

function parseAppNotesTextarea(raw: string): AppNoteEntryDto[] {
  const map = new Map<string, string[]>();
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const app = line.slice(0, idx).trim();
    const note = line.slice(idx + 1).trim();
    if (!app || !note) continue;
    const arr = map.get(app) ?? [];
    arr.push(note);
    map.set(app, arr);
  }
  return Array.from(map.entries()).map(([appPattern, notes]) => ({ appPattern, notes }));
}

function appendBubble(role: 'user' | 'bot', text: string): void {
  const div = document.createElement('div');
  div.className = `msg-bubble ${role === 'user' ? 'msg-user' : 'msg-bot'}`;
  div.textContent = text;
  messagesList.appendChild(div);
  messagesList.scrollTop = messagesList.scrollHeight;
  if (role === 'bot') {
    speakOfflineIfEnabled(text);
  }
}

function appendQueryCard(card: QueryResultCardDto): void {
  const wrap = document.createElement('div');
  wrap.className = 'query-card';

  const title = document.createElement('div');
  title.className = 'query-card-title';
  title.textContent = card.title;
  wrap.appendChild(title);

  if (card.summaryMetrics.length > 0) {
    const metrics = document.createElement('div');
    metrics.className = 'query-metrics';
    for (const m of card.summaryMetrics) {
      const pill = document.createElement('span');
      pill.className = 'metric-pill';
      pill.textContent = `${m.label}: ${m.value}`;
      metrics.appendChild(pill);
    }
    wrap.appendChild(metrics);
  }

  const tableWrap = document.createElement('div');
  tableWrap.className = 'query-table-wrap';
  const table = document.createElement('table');
  table.className = 'query-table';

  const thead = document.createElement('thead');
  const trHead = document.createElement('tr');
  for (const col of card.columns) {
    const th = document.createElement('th');
    th.textContent = col;
    trHead.appendChild(th);
  }
  thead.appendChild(trHead);

  const tbody = document.createElement('tbody');
  for (const r of card.rows) {
    const tr = document.createElement('tr');
    for (const cell of r) {
      const td = document.createElement('td');
      td.textContent = cell;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
  tableWrap.appendChild(table);
  wrap.appendChild(tableWrap);

  messagesList.appendChild(wrap);
  messagesList.scrollTop = messagesList.scrollHeight;
}

function appendEphemeralPasswordBox(password: string): void {
  const box = document.createElement('div');
  box.className = 'secret-box';
  const lbl = document.createElement('span');
  lbl.textContent = 'Senha inicial gerada fora da IA (uso único): ••••••••••••';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-approve';
  btn.textContent = 'Copiar Senha';
  btn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(password);
    lbl.textContent = 'Senha copiada e limpa da tela.';
    btn.remove();
  });
  box.append(lbl, btn);
  messagesList.appendChild(box);
  messagesList.scrollTop = messagesList.scrollHeight;
}

async function renderTurnResponse(res: TurnResponseDto): Promise<void> {
  if (res.assistantReply) {
    const prefix = res.routedViaInfraServer ? '[Servidor TI] ' : '';
    appendBubble('bot', `${prefix}${res.assistantReply}`);
  }
  for (const qc of res.queryCards) {
    appendQueryCard(qc);
  }
  if (res.disambiguation) {
    setMascotState('alert', 'Escolha um caminho abaixo');
    const dCard = document.createElement('div');
    dCard.className = 'disambig-card';
    for (const opt of res.disambiguation.options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'disambig-option-btn';
      btn.textContent = `${opt.label} (${opt.description})`;
      btn.addEventListener('click', async () => {
        dCard.remove();
        setMascotState('thinking', 'Conjurando validação...');
        const next = await window.diefraAssistant.resolveDisambiguation(
          res.disambiguation!.skillName,
          opt.id,
          res.disambiguation!.pendingParams
        );
        await renderTurnResponse(next);
      });
      dCard.appendChild(btn);
    }
    messagesList.appendChild(dCard);
    messagesList.scrollTop = messagesList.scrollHeight;
  }

  for (const prev of res.actionPreviews) {
    // Hero raises shield in Blocking pose when Safety Gate triggers!
    setMascotState('alert', 'Escudo Ativo · Aprovação necessária');
    const cardEl = createActionPreviewCardElement(document, prev, {
      onApprove: async (traceId, payloadHash) => {
        setMascotState('working', 'Executando missão aprovada...');
        try {
          const receipt = await window.diefraAssistant.approveMutation(traceId, payloadHash);
          appendBubble('bot', `[${receipt.traceId}] ${receipt.message}`);
          header3d?.triggerHeroAction('cheer');
          if (receipt.ephemeralPassword) {
            appendEphemeralPasswordBox(receipt.ephemeralPassword);
          }
          setMascotState('idle', 'Em Guarda · Pronto');
        } catch (err) {
          setMascotState('alert', 'Falha na execução');
          throw err;
        }
      },
      onReject: async (traceId) => {
        await window.diefraAssistant.rejectMutation(traceId);
        appendBubble('bot', `[${traceId}] Operação cancelada.`);
        setMascotState('idle', 'Em Guarda · Pronto');
      }
    });
    messagesList.appendChild(cardEl);
    messagesList.scrollTop = messagesList.scrollHeight;
  }
}

async function submitUserPrompt(text: string): Promise<void> {
  appendBubble('user', text);
  setMascotState('thinking', 'Planejando ação...');
  try {
    const res = await window.diefraAssistant.sendChatTurn(text);
    if (res.queryCards.some((c) => c.skillName === 'screen_freefall')) {
      header3d?.triggerHeroAction('attack');
      compact3d?.triggerHeroAction('attack');
      await renderTurnResponse(res);
      setMascotState('idle', 'Em Guarda · Pronto');
      return;
    }
    await renderTurnResponse(res);
    if (res.actionPreviews.length === 0 && !res.disambiguation) {
      setMascotState('idle', 'Em Guarda · Pronto');
    }
  } catch (err) {
    setMascotState('alert', 'Bloqueado pelo Escudo');
    appendBubble('bot', `Bloqueio/Erro: ${err instanceof Error ? err.message : String(err)}`);
    setTimeout(() => {
      if (currentMascotState === 'alert') setMascotState('idle', 'Em Guarda · Pronto');
    }, 2400);
  }
}

async function refreshDiagnostics(): Promise<void> {
  const items: DiagnosticsEntryDto[] = await window.diefraAssistant.getDiagnostics();
  const listEl = document.getElementById('diagnostics-list')!;
  listEl.innerHTML = '';
  if (items.length === 0) {
    listEl.textContent = 'Nenhuma mutação registrada ainda em state.db.';
    return;
  }
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'diag-item';
    row.innerHTML = `<div><strong>${item.traceId}</strong> · <span>${item.state}</span> (passo ${item.currentStep})</div>
      <div style="color:#94a3b8;margin-top:2px;">${item.summary}</div>`;
    if (item.state === 'PARTIAL_FAILURE') {
      const resumeBtn = document.createElement('button');
      resumeBtn.type = 'button';
      resumeBtn.className = 'tool-btn';
      resumeBtn.style.marginTop = '5px';
      resumeBtn.textContent = 'Retomar Etapa Falha';
      resumeBtn.addEventListener('click', async () => {
        setMascotState('working', 'Retomando etapa...');
        const rec = await window.diefraAssistant.resumeFailedStep(item.traceId);
        appendBubble('bot', `[Retomada ${rec.traceId}] ${rec.message}`);
        await refreshDiagnostics();
        setMascotState('idle', 'Em Guarda · Pronto');
      });
      row.appendChild(resumeBtn);
    }
    listEl.appendChild(row);
  }
}

const OFFICE_ROLE_LABELS: Record<OfficeRole, string> = {
  gerente: 'Gerente TI',
  infra: 'Infra',
  suporte: 'Suporte',
  estagiario: 'Estagiário'
};

function ensureIsometricOfficeInitialized(): void {
  if (office3d) {
    office3d.handleResize();
    return;
  }
  const container = document.getElementById('office-3d-stage');
  if (!container) return;

  office3d = new IsometricOffice3dViewport({
    container,
    loadBinary: (name) => window.diefraAssistant.loadModelAssetBinary(name),
    onSelectSubZone: async (subZone) => {
      const st = await window.diefraAssistant.setOfficeZone(subZone);
      renderOfficeHubState(st);
    },
    onClickMember: (member) => {
      const inp = document.getElementById('office-chat-input') as HTMLInputElement;
      inp.value = `@${member.id} `;
      inp.focus();
    }
  });

  if (latestOfficeSnapshot) {
    office3d.syncMembers(latestOfficeSnapshot.members, latestOfficeSnapshot.config.memberId);
  }
}

function getMemberBadgeColor(m: OfficeMemberDto): string {
  const mascotObj = m.mascot;
  if (mascotObj && typeof mascotObj === 'object') {
    const c = mascotObj.color || mascotObj.primaryColor || mascotObj.accentColor;
    if (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c)) {
      return c;
    }
  }
  return '#F59E0B';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TI';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatShortTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function renderOfficeHubState(office: OfficeConnectionStateDto): void {
  latestOfficeSnapshot = office;

  const dot = document.getElementById('office-conn-dot')!;
  const lbl = document.getElementById('office-conn-label')!;
  const badge = document.getElementById('office-count-badge')!;
  const pip = document.getElementById('office-online-pip')!;

  if (office.connected) {
    dot.style.background = '#22c55e';
    dot.style.boxShadow = '0 0 8px #22c55e';
    lbl.textContent = `Sala Ativa · ${office.wsUrl.replace(/^wss?:\/\//, '')}`;
    pip.classList.toggle('hidden', office.onlineCount === 0);
    serverRouteIndicator.textContent = `Escritório TI (${office.onlineCount} online)`;
    serverRouteIndicator.classList.add('server-on');
  } else if (office.connecting) {
    dot.style.background = '#f59e0b';
    dot.style.boxShadow = '0 0 8px #f59e0b';
    lbl.textContent = `Conectando a ${office.wsUrl}...`;
    pip.classList.add('hidden');
  } else {
    dot.style.background = '#ef4444';
    dot.style.boxShadow = '0 0 8px #ef4444';
    lbl.textContent = office.lastError
      ? `Offline: ${office.lastError}`
      : 'Escritório TI desconectado';
    pip.classList.add('hidden');
  }

  badge.textContent = `${office.onlineCount} online / ${office.members.length} total`;

  const cfgDrawer = document.getElementById('office-cfg-drawer')!;
  if (cfgDrawer.classList.contains('hidden')) {
    (document.getElementById('inp-office-ws') as HTMLInputElement).value = office.config.wsUrl;
    (document.getElementById('inp-office-name') as HTMLInputElement).value =
      office.config.displayName;
    (document.getElementById('sel-office-role') as HTMLSelectElement).value = office.config.role;
    (document.getElementById('chk-office-enabled') as HTMLInputElement).checked =
      office.config.enabled;
    (document.getElementById('chk-office-mentions') as HTMLInputElement).checked =
      office.config.respondToMentions;
  }

  // Update our own Account Transparency drawer pills
  const myAcc = office.myAccounts;
  const fluigPill = document.getElementById('my-fluig-acct-pill');
  const googlePill = document.getElementById('my-google-acct-pill');
  const googleDesc = document.getElementById('my-google-acct-desc');
  const btnAccountsTop = document.getElementById('btn-toggle-office-accounts');
  if (myAcc && fluigPill && googlePill) {
    if (myAcc.fluigAuthenticated) {
      fluigPill.textContent = `${myAcc.fluigUser} ✓`;
      fluigPill.classList.add('saved');
    } else {
      fluigPill.textContent = 'Não autenticado';
      fluigPill.classList.remove('saved');
    }
    if (myAcc.googleAuthenticated) {
      googlePill.textContent = `${myAcc.googleEmail.replace(/@diefra\.com\.br$/i, '@diefra')} ✓`;
      googlePill.classList.add('saved');
      if (googleDesc) {
        googleDesc.textContent = `Autenticado como ${myAcc.googleEmail} (${myAcc.googlePendingReplies} pendência(s) no CRM).`;
      }
    } else {
      googlePill.textContent = 'Não autenticado';
      googlePill.classList.remove('saved');
    }
    if (btnAccountsTop) {
      const bothOk = myAcc.fluigAuthenticated && myAcc.googleAuthenticated;
      btnAccountsTop.textContent = bothOk ? 'Contas ✓' : 'Contas !';
      btnAccountsTop.classList.toggle('active-toggle', bothOk);
    }
  }

  // Highlight our active 8-environment pill & sync environment zone to companion viewports
  const me = office.members.find((m) => m.id === office.config.memberId);
  const mySubZone: OfficeSubZone = me ? resolveMemberSubZone(me) : 'bancada';
  document.querySelectorAll<HTMLButtonElement>('.zone-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.subzone === mySubZone);
  });
  compact3d?.setEnvironmentZone(mySubZone);
  wardrobe3d?.setEnvironmentZone(mySubZone);

  // Sync 3D Isometric Diorama live avatars!
  office3d?.syncMembers(office.members, office.config.memberId);

  // Render Side Roster of Online Agents
  const rosterEl = document.getElementById('office-roster-list')!;
  rosterEl.innerHTML = '';
  const onlineList = office.members.filter((m) => m.online);

  if (onlineList.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'office-room-empty';
    empty.textContent = 'Nenhum agente online agora.';
    rosterEl.appendChild(empty);
  } else {
    for (const m of onlineList) {
      const sub = resolveMemberSubZone(m);
      const stationLabel = OFFICE_STATIONS[sub]?.label || m.zone;

      const chip = document.createElement('div');
      chip.className = 'office-agent-chip';
      chip.title = `Clique para mencionar @${m.id} na sala`;
      chip.addEventListener('click', () => {
        const inp = document.getElementById('office-chat-input') as HTMLInputElement;
        inp.value = `@${m.id} `;
        inp.focus();
      });

      const top = document.createElement('div');
      top.className = 'office-agent-top';

      const av = document.createElement('div');
      av.className = 'office-avatar-token';
      av.style.background = getMemberBadgeColor(m);
      av.textContent = getInitials(m.displayName);

      const meta = document.createElement('div');
      meta.className = 'office-agent-meta';

      const nameEl = document.createElement('div');
      nameEl.className = 'office-agent-name';
      nameEl.textContent =
        m.id === office.config.memberId ? `${m.displayName} (Você)` : m.displayName;

      const roleEl = document.createElement('div');
      roleEl.className = 'office-agent-role';
      roleEl.textContent = `${OFFICE_ROLE_LABELS[m.role] || m.role} · ${stationLabel}`;

      meta.append(nameEl, roleEl);
      top.append(av, meta);
      chip.appendChild(top);

      // Account Transparency Row (Fluig + Google per teammate!)
      const mAcc = extractMemberAccounts(m);
      const acctRow = document.createElement('div');
      acctRow.className = 'office-acct-row';

      const fTag = document.createElement('span');
      fTag.className = `office-acct-tag ${mAcc.fluigAuth ? 'is-ok' : 'is-pending'}`;
      fTag.textContent = mAcc.fluigAuth ? `Fluig: ${mAcc.fluigUser}` : 'Fluig: pendente';

      const gTag = document.createElement('span');
      gTag.className = `office-acct-tag ${mAcc.googleAuth ? 'is-ok' : 'is-pending'}`;
      gTag.textContent = mAcc.googleAuth
        ? `Google: ${mAcc.googleEmail.replace(/@diefra\.com\.br$/i, '')}`
        : 'Google: pendente';

      acctRow.append(fTag, gTag);
      chip.appendChild(acctRow);

      const act = document.createElement('div');
      const moodCls =
        m.mood === 'alert'
          ? 'mood-alert'
          : m.mood === 'working' || m.mood === 'thinking'
            ? 'mood-working'
            : '';
      act.className = `office-activity-badge ${moodCls}`.trim();
      act.textContent = m.activityText || 'Disponível';
      chip.appendChild(act);

      rosterEl.appendChild(chip);
    }
  }

  // Render offline registered teammates
  const offlineStrip = document.getElementById('office-offline-strip')!;
  const offlineMembers = office.members.filter((m) => !m.online);
  offlineStrip.innerHTML = '';
  if (offlineMembers.length === 0) {
    offlineStrip.classList.add('hidden');
  } else {
    offlineStrip.classList.remove('hidden');
    const hdr = document.createElement('div');
    hdr.style.fontWeight = '800';
    hdr.textContent = `Registrados offline (${offlineMembers.length}):`;
    offlineStrip.appendChild(hdr);
    for (const om of offlineMembers) {
      const row = document.createElement('div');
      row.className = 'office-offline-row';
      const left = document.createElement('span');
      left.textContent = `${om.displayName} (@${om.id})`;
      const right = document.createElement('span');
      right.textContent = om.lastSeen
        ? `visto ${formatShortTime(om.lastSeen)}`
        : om.activityText || '-';
      row.append(left, right);
      offlineStrip.appendChild(row);
    }
  }

  // Render Room Chat Messages
  const chatList = document.getElementById('office-chat-list')!;
  chatList.innerHTML = '';
  if (office.messages.length === 0) {
    const emptyMsg = document.createElement('div');
    emptyMsg.className = 'office-room-empty';
    emptyMsg.textContent = 'Nenhuma mensagem na sala ainda. Dê um oi para a equipe!';
    chatList.appendChild(emptyMsg);
  } else {
    for (const msg of office.messages) {
      const item = document.createElement('div');
      item.className = `office-msg-row ${msg.kind === 'ping' ? 'is-ping' : ''}`.trim();

      const head = document.createElement('div');
      head.className = 'office-msg-head';

      const author = document.createElement('span');
      author.className = 'office-msg-author';
      author.textContent = `${msg.fromName} (${OFFICE_ROLE_LABELS[msg.fromRole] || msg.fromRole})`;

      const time = document.createElement('span');
      time.textContent = formatShortTime(msg.timestamp);
      head.append(author, time);

      const body = document.createElement('div');
      body.textContent = msg.text;

      item.append(head, body);
      chatList.appendChild(item);
    }
    chatList.scrollTop = chatList.scrollHeight;
  }
}

function switchTab(tab: 'chat' | 'office' | 'customize' | 'server' | 'history'): void {
  document.getElementById('view-chat')!.classList.toggle('hidden', tab !== 'chat');
  document.getElementById('view-office')!.classList.toggle('hidden', tab !== 'office');
  document.getElementById('view-customize')!.classList.toggle('hidden', tab !== 'customize');
  document.getElementById('view-server')!.classList.toggle('hidden', tab !== 'server');
  document.getElementById('view-history')!.classList.toggle('hidden', tab !== 'history');

  document.getElementById('btn-tab-chat')!.classList.toggle('active', tab === 'chat');
  document.getElementById('btn-tab-office')!.classList.toggle('active', tab === 'office');
  document.getElementById('btn-tab-customize')!.classList.toggle('active', tab === 'customize');
  document.getElementById('btn-tab-server')!.classList.toggle('active', tab === 'server');
  document.getElementById('btn-tab-history')!.classList.toggle('active', tab === 'history');

  if (tab === 'office') {
    window.diefraAssistant
      .setOfficeWideMode(preferOfficeWide)
      .then(() => {
        setTimeout(() => {
          ensureIsometricOfficeInitialized();
          office3d?.handleResize();
        }, 60);
      })
      .catch(console.error);
    window.diefraAssistant.getOfficeState().then(renderOfficeHubState).catch(console.error);
  } else {
    window.diefraAssistant.setOfficeWideMode(false).catch(console.error);
  }

  if (tab === 'history') {
    refreshDiagnostics().catch(console.error);
  }
  if (tab === 'customize') {
    syncHeroHallControls();
    if (!wardrobe3d?.getIsSitting()) {
      wardrobe3d?.triggerHeroAction('cheer');
    }
  }
}

function setupPushToTalkVoice(): void {
  let voiceSilenceTimer: ReturnType<typeof setTimeout> | null = null;

  const finishDictationUi = () => {
    isListening = false;
    btnPttVoice.classList.remove('recording');
    btnPttVoice.innerHTML = `${getUiIconSvg('mic', 13)} Falar`;
    if (voiceSilenceTimer) {
      clearTimeout(voiceSilenceTimer);
      voiceSilenceTimer = null;
    }
  };

  chatInput.addEventListener('input', () => {
    if (!isListening) return;
    if (voiceSilenceTimer) clearTimeout(voiceSilenceTimer);
    voiceSilenceTimer = setTimeout(() => {
      const spoken = chatInput.value.trim();
      if (isListening && spoken.length >= 2) {
        chatInput.value = '';
        finishDictationUi();
        submitUserPrompt(spoken).catch(console.error);
      }
    }, 1800);
  });

  btnPttVoice.addEventListener('click', async () => {
    if (isListening) {
      const pendingSpoken = chatInput.value.trim();
      finishDictationUi();
      setMascotState('idle', 'Em Guarda · Pronto');
      if (pendingSpoken) {
        chatInput.value = '';
        await submitUserPrompt(pendingSpoken);
      }
      return;
    }

    isListening = true;
    btnPttVoice.classList.add('recording');
    btnPttVoice.innerHTML = `${getUiIconSvg('stop', 11)} Ouvindo...`;
    setMascotState('listening', 'Ditado Windows ativo · Fale seu comando');
    chatInput.focus();

    try {
      await window.diefraAssistant.startVoiceDictation();
    } catch (err) {
      finishDictationUi();
      setMascotState('alert', 'Falha ao iniciar ditado');
      appendBubble(
        'bot',
        `Erro ao acionar microfone: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  });
}

function setupHeroHallHandlers(): void {
  // Real game animation preview buttons
  document.querySelectorAll<HTMLButtonElement>('.emote-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = (btn.dataset.action as HeroActionTrigger) || 'cheer';
      wardrobe3d?.triggerHeroAction(act);
    });
  });

  // Hero Class buttons
  document.querySelectorAll<HTMLButtonElement>('.hero-class-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cls = (btn.dataset.hero as AdventureHeroClass) || 'knight';
      draftHeroConfig.heroClass = cls;
      syncHeroHallControls();
      setTimeout(() => {
        if (!wardrobe3d?.getIsSitting()) {
          wardrobe3d?.triggerHeroAction('cheer');
        }
      }, 120);
    });
  });

  // Weapon & Offhand selectors
  document.getElementById('sel-hero-weapon')!.addEventListener('change', (ev) => {
    draftHeroConfig.weaponStyle = (ev.target as HTMLSelectElement)
      .value as AdventureWeaponStyle;
    wardrobe3d?.updateConfig(draftHeroConfig);
    wardrobe3d?.triggerHeroAction('attack');
  });

  document.getElementById('sel-hero-offhand')!.addEventListener('change', (ev) => {
    draftHeroConfig.offhandStyle = (ev.target as HTMLSelectElement)
      .value as AdventureOffhandStyle;
    wardrobe3d?.updateConfig(draftHeroConfig);
  });

  document.getElementById('chk-hero-headgear')!.addEventListener('change', (ev) => {
    draftHeroConfig.showHeadgear = (ev.target as HTMLInputElement).checked;
    wardrobe3d?.updateConfig(draftHeroConfig);
  });

  document.getElementById('chk-hero-cape')!.addEventListener('change', (ev) => {
    draftHeroConfig.showCape = (ev.target as HTMLInputElement).checked;
    wardrobe3d?.updateConfig(draftHeroConfig);
  });

  document.querySelectorAll<HTMLButtonElement>('#swatches-tint .color-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      draftHeroConfig.armorTint = btn.dataset.val || 'original';
      syncHeroHallControls();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#swatches-aura .color-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      draftHeroConfig.auraColor = btn.dataset.val || 'none';
      syncHeroHallControls();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.ui-accent-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      draftUiColor = btn.dataset.color || '#F59E0B';
      document.documentElement.style.setProperty('--accent', draftUiColor);
      syncHeroHallControls();
    });
  });

  document.getElementById('btn-save-profile')!.addEventListener('click', async () => {
    const inpName = document.getElementById('inp-pet-name') as HTMLInputElement;
    const saved = await window.diefraAssistant.updateWidgetProfile({
      assistantName: inpName.value.trim() || 'DiefraHero',
      accentColor: draftUiColor,
      adventureHero: { ...draftHeroConfig }
    });
    applyProfileToUi(saved);
    switchTab('chat');
    header3d?.triggerHeroAction('cheer');
    appendBubble(
      'bot',
      `${HERO_CLASS_LABELS[draftHeroConfig.heroClass]} "${saved.assistantName}" equipado e pronto para suas missões!`
    );
  });
}

async function init(): Promise<void> {
  mountStaticIcons();

  const boot = await window.diefraAssistant.getBootstrap();
  const initialHero = boot.widget.adventureHero ?? DEFAULT_HERO;
  init3dViewports(initialHero);

  applyProfileToUi(boot.widget);
  applyInfraServerToUi(boot.infraServer);
  renderOfficeHubState(boot.officeHub);
  renderAppNotesTextarea(boot.appNotes);

  window.diefraAssistant.onOfficeState((liveOffice) => {
    renderOfficeHubState(liveOffice);
  });

  window.diefraAssistant.onWidgetProfileUpdated((updatedProfile) => {
    applyProfileToUi(updatedProfile);
  });

  window.diefraAssistant.onOfficeDelegatedTurn(async ({ fromName, commandText, turn }) => {
    switchTab('chat');
    appendBubble(
      'bot',
      `[Sala Escritório TI · Pedido de ${fromName}]: "${commandText}"\nRevise abaixo e confirme se deseja autorizar na sua estação:`
    );
    await renderTurnResponse(turn);
  });

  envBadgeEl.textContent = boot.auth.environment === 'producao' ? 'PROD' : 'HOMOLOG';

  const applyGeminiKeyBadge = (hasKey?: boolean) => {
    const gPill = document.getElementById('gemini-key-pill');
    if (!gPill) return;
    if (hasKey) {
      gPill.textContent = 'Ativa no DPAPI';
      gPill.classList.add('saved');
    } else {
      gPill.textContent = 'Sem chave salva';
      gPill.classList.remove('saved');
    }
  };
  applyGeminiKeyBadge(boot.auth.hasGeminiApiKey);

  document.getElementById('btn-save-gemini-key')!.addEventListener('click', async () => {
    const inp = document.getElementById('inp-gemini-key') as HTMLInputElement;
    const st = await window.diefraAssistant.saveGeminiApiKey(inp.value.trim());
    inp.value = '';
    applyGeminiKeyBadge(st.hasGeminiApiKey);
    appendBubble(
      'bot',
      st.hasGeminiApiKey
        ? 'Chave Gemini 2.5 Flash salva no cofre Windows DPAPI! Inteligência conversacional completa ativada.'
        : 'Chave Gemini removida (usando planejador determinístico local).'
    );
    switchTab('chat');
  });

  const authBar = document.getElementById('auth-bar')!;
  authBar.innerHTML = `<span>Conta: <strong>${boot.auth.accountEmail}</strong> · DPAPI: ${
    boot.auth.dpapiAvailable ? 'Ativo' : 'Indisponível'
  }</span>`;
  const btnOAuth = document.createElement('button');
  btnOAuth.type = 'button';
  btnOAuth.className = 'tool-btn';
  btnOAuth.textContent = 'Conectar OAuth GCP';
  btnOAuth.addEventListener('click', async () => {
    try {
      const st = await window.diefraAssistant.startOAuthLogin();
      appendBubble('bot', `Autenticado como ${st.accountEmail}.`);
    } catch (err) {
      appendBubble('bot', err instanceof Error ? err.message : String(err));
      switchTab('chat');
    }
  });
  authBar.appendChild(btnOAuth);

  setTimeout(() => header3d?.triggerHeroAction('cheer'), 350);
  appendBubble(
    'bot',
    `Saudações! Seus heróis 3D de RPG de Aventura (Cavaleiro, Mago Arcano, Explorador, Bárbaro e Guardião Tech) estão prontos com 76 animações! Clique no escudo no topo para abrir o Salão de Heróis 3D ou no ícone de escritório para entrar na Sala Compartilhada.`
  );

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      stopSpeechAndScreenNow();
    }
  });

  document
    .getElementById('btn-stop-freefall')!
    .addEventListener('click', stopSpeechAndScreenNow);

  document.querySelectorAll<HTMLButtonElement>('.mode-pill').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mode = (btn.dataset.mode as FreefallMode) || 'drive';
      const updated = await window.diefraAssistant.setFreefallMode(mode);
      applyProfileToUi(updated);
      setMascotState('idle', `Modo Freefall: ${mode.toUpperCase()}`);
    });
  });

  btnToggleTts.addEventListener('click', async () => {
    const next = !currentProfile.voiceRepliesEnabled;
    if (!next && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const updated = await window.diefraAssistant.updateWidgetProfile({
      voiceRepliesEnabled: next
    });
    applyProfileToUi(updated);
  });

  setupPushToTalkVoice();
  setupHeroHallHandlers();

  // Navigation buttons
  document.getElementById('btn-open-crm')!.addEventListener('click', () => {
    window.diefraAssistant.openRoutineHub().catch(console.error);
  });
  document.getElementById('btn-tab-chat')!.addEventListener('click', () => switchTab('chat'));
  document.getElementById('btn-tab-office')!.addEventListener('click', () => switchTab('office'));
  document
    .getElementById('btn-tab-customize')!
    .addEventListener('click', () => switchTab('customize'));

  // Office Hub UI handlers
  document.getElementById('btn-office-reset-cam')!.addEventListener('click', () => {
    office3d?.resetCamera();
  });

  const btnWide = document.getElementById('btn-office-wide')!;
  btnWide.addEventListener('click', async () => {
    preferOfficeWide = !preferOfficeWide;
    btnWide.classList.toggle('active-toggle', preferOfficeWide);
    await window.diefraAssistant.setOfficeWideMode(preferOfficeWide);
    setTimeout(() => office3d?.handleResize(), 60);
  });

  document.getElementById('btn-toggle-office-cfg')!.addEventListener('click', () => {
    document.getElementById('office-accounts-drawer')!.classList.add('hidden');
    document.getElementById('office-cfg-drawer')!.classList.toggle('hidden');
  });

  document.getElementById('btn-toggle-office-accounts')!.addEventListener('click', () => {
    document.getElementById('office-cfg-drawer')!.classList.add('hidden');
    document.getElementById('office-accounts-drawer')!.classList.toggle('hidden');
  });

  document.getElementById('btn-open-crm-auth')!.addEventListener('click', () => {
    window.diefraAssistant.openRoutineHub().catch(console.error);
  });

  document.getElementById('btn-auth-fluig-now')!.addEventListener('click', async () => {
    const uInp = document.getElementById('inp-fluig-auth-user') as HTMLInputElement;
    const pInp = document.getElementById('inp-fluig-auth-pass') as HTMLInputElement;
    const fb = document.getElementById('office-acct-feedback')!;
    fb.textContent = 'Autenticando conta Fluig...';
    const res = await window.diefraAssistant.authenticateFluigAccount(uInp.value, pInp.value);
    pInp.value = '';
    renderOfficeHubState(res.officeState);
    fb.textContent = res.ok
      ? `Fluig autenticado com sucesso como ${res.username}! Seu boneco caminhou para a Sala Fluig.`
      : `Falha no login Fluig: ${res.error}`;
  });

  document.getElementById('btn-sync-google-now')!.addEventListener('click', async () => {
    const fb = document.getElementById('office-acct-feedback')!;
    fb.textContent = 'Sincronizando conta Google Workspace...';
    const res = await window.diefraAssistant.syncGoogleWorkspaceAccount();
    renderOfficeHubState(res.officeState);
    fb.textContent = res.ok
      ? `Conta Google sincronizada (${res.connectedAccount})! Seu boneco caminhou para a Sala Google.`
      : `Atenção Google: ${res.error}`;
  });

  document.getElementById('btn-save-office-cfg')!.addEventListener('click', async () => {
    const wsUrl = (document.getElementById('inp-office-ws') as HTMLInputElement).value.trim();
    const newToken = (document.getElementById('inp-office-token') as HTMLInputElement).value.trim();
    const displayName = (document.getElementById('inp-office-name') as HTMLInputElement).value.trim();
    const role = (document.getElementById('sel-office-role') as HTMLSelectElement)
      .value as OfficeRole;
    const enabled = (document.getElementById('chk-office-enabled') as HTMLInputElement).checked;
    const respondToMentions = (document.getElementById('chk-office-mentions') as HTMLInputElement)
      .checked;

    const updatedState = await window.diefraAssistant.saveOfficeConfig(
      { wsUrl, displayName, role, enabled, respondToMentions },
      newToken || undefined
    );
    (document.getElementById('inp-office-token') as HTMLInputElement).value = '';
    document.getElementById('office-cfg-drawer')!.classList.add('hidden');
    renderOfficeHubState(updatedState);
  });

  document.querySelectorAll<HTMLButtonElement>('.zone-pill').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const subZone = (btn.dataset.subzone as OfficeSubZone) || 'bancada';
      const st = await window.diefraAssistant.setOfficeZone(subZone);
      renderOfficeHubState(st);
    });
  });

  const officeChatForm = document.getElementById('office-chat-form') as HTMLFormElement;
  const officeChatInput = document.getElementById('office-chat-input') as HTMLInputElement;

  officeChatForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const txt = officeChatInput.value.trim();
    if (!txt) return;
    officeChatInput.value = '';
    try {
      const st = await window.diefraAssistant.sendOfficeChat(txt, 'chat');
      renderOfficeHubState(st);
    } catch (err) {
      appendBubble('bot', err instanceof Error ? err.message : String(err));
    }
  });

  document.getElementById('btn-office-ping')!.addEventListener('click', async () => {
    const txt = officeChatInput.value.trim() || 'Ping na sala TI: alguém disponível?';
    officeChatInput.value = '';
    try {
      const st = await window.diefraAssistant.sendOfficeChat(txt, 'ping');
      renderOfficeHubState(st);
    } catch (err) {
      appendBubble('bot', err instanceof Error ? err.message : String(err));
    }
  });
  document.getElementById('btn-tab-server')!.addEventListener('click', () => switchTab('server'));
  document.getElementById('btn-tab-history')!.addEventListener('click', () => switchTab('history'));
  document
    .getElementById('btn-refresh-history')!
    .addEventListener('click', () => refreshDiagnostics());

  // Central IT Infra Server handlers
  document.getElementById('sel-srv-scheme')!.addEventListener('change', (ev) => {
    const scheme = (ev.target as HTMLSelectElement).value as InfraAuthScheme;
    const headerInp = document.getElementById('inp-srv-header') as HTMLInputElement;
    if (scheme === 'ApiKey' && headerInp.value === 'Authorization') {
      headerInp.value = 'X-API-Key';
    } else if (scheme === 'Bearer' && headerInp.value === 'X-API-Key') {
      headerInp.value = 'Authorization';
    }
  });

  document.getElementById('btn-test-server')!.addEventListener('click', async () => {
    const pingBox = document.getElementById('srv-ping-result')!;
    const badge = document.getElementById('srv-health-badge')!;
    const draftCfg = readDraftInfraServerFromUi();
    const draftToken = (document.getElementById('inp-srv-token') as HTMLInputElement).value.trim();

    pingBox.classList.remove('hidden');
    pingBox.textContent = 'Testando handshake HTTP com o servidor...';
    setMascotState('thinking', 'Testando Servidor TI...');

    const res = await window.diefraAssistant.testInfraServerConnection(draftCfg, draftToken);
    if (res.ok) {
      badge.textContent = `Online · ${res.latencyMs}ms`;
      badge.className = 'srv-badge online';
      pingBox.innerHTML = `<strong style="color:#86efac;">● Conexão OK</strong> — ${res.message}${
        res.detectedAgents.length > 0
          ? `<br/>Agentes remotos: <code>${res.detectedAgents.join(', ')}</code>`
          : ''
      }`;
      setMascotState('idle', `Servidor TI Online (${res.latencyMs}ms)`);
    } else {
      badge.textContent = 'Sem resposta';
      badge.className = 'srv-badge offline';
      pingBox.innerHTML = `<strong style="color:#fca5a5;">● Falha no teste</strong> — ${res.message}`;
      setMascotState('alert', 'Servidor TI inacessível');
    }
  });

  document.getElementById('btn-save-server')!.addEventListener('click', async () => {
    try {
      const draftCfg = readDraftInfraServerFromUi();
      const rawToken = (document.getElementById('inp-srv-token') as HTMLInputElement).value.trim();
      const savedStatus = await window.diefraAssistant.saveInfraServerConfig(
        draftCfg,
        rawToken || undefined
      );
      applyInfraServerToUi(savedStatus);
      setMascotState('idle', 'Servidor TI salvo');
      appendBubble(
        'bot',
        savedStatus.config.enabled && savedStatus.config.baseUrl
          ? `Servidor Central TI Infra ativado (${savedStatus.config.baseUrl}).`
          : `Configurações do Servidor TI salvas (Modo Local).`
      );
      switchTab('chat');
    } catch (err) {
      appendBubble(
        'bot',
        `Erro ao salvar servidor: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  });

  // Collapse / Expand Full-Body 3D Adventure Hero Companion Mode (switches between mainWindow and dedicated transparent petWindow!)
  document.getElementById('btn-collapse')!.addEventListener('click', async () => {
    await window.diefraAssistant.setWindowExpanded(false);
  });

  const expandFromPet = async () => {
    await window.diefraAssistant.setWindowExpanded(true);
    header3d?.triggerHeroAction('cheer');
  };
  document.getElementById('btn-expand-pet')!.addEventListener('click', expandFromPet);
  compactPet.addEventListener('dblclick', expandFromPet);

  document.querySelectorAll<HTMLButtonElement>('.chip-btn').forEach((chip) => {
    chip.addEventListener('click', () => {
      chatInput.value = chip.dataset.prompt ?? '';
      chatInput.focus();
    });
  });

  // Screen capture 2-step consultive flow
  const runPrepareCapture = async (mode: 'active_screen' | 'clipboard') => {
    try {
      setMascotState('thinking', 'Capturando recorte em RAM...');
      if (stagedCapture) {
        await window.diefraAssistant.discardCapture(stagedCapture.captureId);
      }
      stagedCapture = await window.diefraAssistant.prepareScreenCapture(mode);
      visionThumb.src = stagedCapture.thumbnailDataUrl;
      visionSource.textContent = `${stagedCapture.sourceLabel} (${stagedCapture.width}x${stagedCapture.height})`;
      visionPreviewBar.classList.remove('hidden');
      chatInput.placeholder = 'Pergunte sobre o recorte e envie...';
      chatInput.focus();
      setMascotState('idle', 'Prévia pronta em RAM');
    } catch (err) {
      setMascotState('alert', 'Captura indisponível');
      appendBubble('bot', err instanceof Error ? err.message : String(err));
    }
  };

  document
    .getElementById('btn-capture-screen')!
    .addEventListener('click', () => runPrepareCapture('active_screen'));
  document
    .getElementById('btn-capture-clip')!
    .addEventListener('click', () => runPrepareCapture('clipboard'));
  document.getElementById('btn-discard-vision')!.addEventListener('click', async () => {
    if (stagedCapture) {
      await window.diefraAssistant.discardCapture(stagedCapture.captureId);
      stagedCapture = null;
    }
    visionPreviewBar.classList.add('hidden');
    chatInput.placeholder = 'Fale ou digite um comando...';
    setMascotState('idle', 'Em Guarda · Pronto');
  });

  chatForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = chatInput.value.trim();
    if (!text && !stagedCapture) return;
    chatInput.value = '';

    if (stagedCapture) {
      const cap = stagedCapture;
      stagedCapture = null;
      visionPreviewBar.classList.add('hidden');
      chatInput.placeholder = 'Fale ou digite um comando...';
      appendBubble('user', `[Recorte: ${cap.sourceLabel}] ${text || 'Analisar tela'}`);
      setMascotState('thinking', 'Analisando imagem em RAM...');
      try {
        const answer = await window.diefraAssistant.sendVisionTurn(cap.captureId, text);
        appendBubble('bot', answer);
      } catch (err) {
        appendBubble(
          'bot',
          `Erro na consulta de tela: ${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setMascotState('idle', 'Em Guarda · Pronto');
      }
      return;
    }

    await submitUserPrompt(text);
  });

  document.getElementById('btn-save-app-notes')!.addEventListener('click', async () => {
    const area = document.getElementById('inp-app-notes') as HTMLTextAreaElement;
    const parsed = parseAppNotesTextarea(area.value);
    const saved = await window.diefraAssistant.saveAppNotes(parsed);
    renderAppNotesTextarea(saved);
    appendBubble(
      'bot',
      `Notas por aplicativo salvas (${saved.length} aplicativo(s) configurado(s)).`
    );
    switchTab('chat');
  });
}

init().catch(console.error);
