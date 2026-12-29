import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  screen,
  shell,
  Tray
} from 'electron';
import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigManager } from '../core/config';
import { AppNotesManager } from '../core/freefall/appNotes';
import {
  FreefallWindowsExecutor,
  RealWin32PythonDriver
} from '../core/freefall/windowsExecutor';
import {
  GoogleWorkspaceGateway,
  HomologacaoWorkspaceGateway,
  RestGoogleWorkspaceGateway
} from '../core/googleClients';
import { InfraServerClient } from '../core/infraServerClient';
import { ActionJournal } from '../core/journal';
import { OAuthDpapiVault } from '../core/oauthDpapi';
import {
  OfficeHubClient,
  subZoneToWireZone
} from '../core/officeHubClient';
import { OrchestratorRouter } from '../core/orchestrator';
import { PolicyKernel } from '../core/policyKernel';
import { DrivesWorker } from '../core/skills/drivesSkill';
import { EmailRoutineWorker } from '../core/skills/emailRoutineSkill';
import { FluigCrmWorker } from '../core/skills/fluigCrmSkill';
import { InvoicesContractsWorker } from '../core/skills/invoicesContractsSkill';
import { LicensesWorker } from '../core/skills/licensesSkill';
import { OffboardingWorker } from '../core/skills/offboardingSkill';
import { OnboardingWorker } from '../core/skills/onboardingSkill';
import { ScreenFreefallWorker } from '../core/skills/screenFreefallSkill';
import {
  AppNoteEntryDto,
  AuthStatusDto,
  FreefallMode,
  InfraServerConfigDto,
  InfraServerStatusDto,
  OfficeHubConfigDto,
  OfficeSubZone,
  OfficeZone,
  OverlayCueDto,
  SkillName,
  WidgetProfileDto
} from '../shared/types';

let mainWindow: BrowserWindow | null = null;
let petWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let routineHubProcess: ChildProcess | null = null;
let win32Driver: RealWin32PythonDriver | null = null;
let fgTrackerInterval: ReturnType<typeof setInterval> | null = null;
let overlayHideTimer: ReturnType<typeof setTimeout> | null = null;
let officeHubClient: OfficeHubClient | null = null;
let isExpanded = true;
let isOfficeWide = false;

function loadLocalDotEnv(): void {
  const candidates = [
    path.join(process.cwd(), '.env'),
    path.resolve(__dirname, '..', '..', '.env')
  ];
  for (const envFile of candidates) {
    if (!fs.existsSync(envFile)) continue;
    const raw = fs.readFileSync(envFile, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

async function ensureRoutineHubRunning(routineHubUrl: string): Promise<void> {
  try {
    const res = await fetch(`${routineHubUrl.replace(/\/+$/, '')}/api/health`, {
      signal: AbortSignal.timeout(1500)
    });
    if (res.ok) return;
  } catch {
    // Not running yet — spawn local routine-hub server if available
  }

  const hubDir =
    process.env.ROUTINE_HUB_DIR ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'routine-hub');
  const hubScript = path.join(hubDir, 'src', 'server.js');
  if (!fs.existsSync(hubScript)) {
    return;
  }

  routineHubProcess = spawn('node', [hubScript], {
    cwd: hubDir,
    stdio: 'ignore',
    windowsHide: true
  });
  routineHubProcess.unref();
}

const COMPACT_SIZE = { width: 184, height: 242 };
const EXPANDED_SIZE = { width: 452, height: 715 };
const OFFICE_WIDE_SIZE = { width: 880, height: 735 };

function createTrayIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#091720"/>
    <circle cx="16" cy="16" r="9" fill="#BAD405"/>
    <circle cx="13" cy="14" r="2" fill="#091720"/>
    <circle cx="19" cy="14" r="2" fill="#091720"/>
    <path d="M12 19 Q16 22 20 19" stroke="#091720" stroke-width="2" fill="none" stroke-linecap="round"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl);
}

function clampWindowToVisibleWorkArea(win: BrowserWindow): void {
  const bounds = win.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const wa = display.workArea;

  let x = bounds.x;
  let y = bounds.y;
  if (x + bounds.width > wa.x + wa.width) {
    x = wa.x + wa.width - bounds.width;
  }
  if (x < wa.x) {
    x = wa.x;
  }
  if (y + bounds.height > wa.y + wa.height) {
    y = wa.y + wa.height - bounds.height;
  }
  if (y < wa.y) {
    y = wa.y;
  }
  if (x !== bounds.x || y !== bounds.y) {
    win.setPosition(x, y);
  }
}

async function createOverlayCompanionWindow(): Promise<void> {
  overlayWindow = new BrowserWindow({
    x: 0,
    y: 0,
    width: 310,
    height: 88,
    show: false,
    title: '',
    frame: false,
    thickFrame: false,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  await overlayWindow.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
}

function hideOverlayNow(): void {
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer);
    overlayHideTimer = null;
  }
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send('overlay:clear');
    overlayWindow.hide();
  }
}

function emitOverlayCue(cue: OverlayCueDto): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;

  // Never keep a permanent overlay on screen: ONLY show brief spot-pointer during Guide or Dry-run when (x, y) is present!
  if (
    (cue.mode !== 'guide' && cue.mode !== 'dry_run') ||
    typeof cue.x !== 'number' ||
    typeof cue.y !== 'number'
  ) {
    hideOverlayNow();
    return;
  }

  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer);
    overlayHideTimer = null;
  }

  const dipPt = screen.screenToDipPoint({
    x: Math.round(cue.x),
    y: Math.round(cue.y)
  });

  overlayWindow.setBounds({
    x: Math.round(dipPt.x - 36),
    y: Math.round(dipPt.y - 44),
    width: 310,
    height: 88
  });
  overlayWindow.webContents.send('overlay:cue', cue);
  overlayWindow.showInactive();

  overlayHideTimer = setTimeout(() => {
    hideOverlayNow();
  }, Math.min(3500, cue.durationMs ?? 2800));
}

async function capturePrimaryScreenFrame(): Promise<{
  pngBuffer: Buffer;
  width: number;
  height: number;
} | null> {
  const disp = screen.getPrimaryDisplay().size;
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: disp.width, height: disp.height }
  });
  const primary = sources[0];
  if (!primary) return null;
  const sz = primary.thumbnail.getSize();
  return {
    pngBuffer: primary.thumbnail.toPNG(),
    width: sz.width,
    height: sz.height
  };
}

async function bootstrapApplication(): Promise<void> {
  loadLocalDotEnv();
  const configManager = new ConfigManager();
  const appNotesManager = new AppNotesManager();
  const journal = new ActionJournal();
  journal.reconcileInterruptedAtBoot();

  const vault = new OAuthDpapiVault({
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (plain) => safeStorage.encryptString(plain),
    decryptString: (enc) => safeStorage.decryptString(enc)
  });

  const getVertexToken = async (): Promise<string | null> => {
    if (!vault.hasRefreshToken() || !configManager.get().gcp.oauthClientId) {
      return null;
    }
    return vault.getAccessToken(configManager.get().gcp.oauthClientId);
  };

  const homologGateway = new HomologacaoWorkspaceGateway();
  const restGateway = new RestGoogleWorkspaceGateway(() =>
    vault.getAccessToken(configManager.get().gcp.oauthClientId)
  );

  const activeGateway: GoogleWorkspaceGateway = {
    listSharedDrives: () =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.listSharedDrives()
        : homologGateway.listSharedDrives(),
    searchFoldersByName: (q) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.searchFoldersByName(q)
        : homologGateway.searchFoldersByName(q),
    grantFolderPermission: (p) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.grantFolderPermission(p)
        : homologGateway.grantFolderPermission(p),
    readSheetTable: (id, s) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.readSheetTable(id, s)
        : homologGateway.readSheetTable(id, s),
    appendSheetRow: (id, s, r) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.appendSheetRow(id, s, r)
        : homologGateway.appendSheetRow(id, s, r),
    getUser: (e) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.getUser(e)
        : homologGateway.getUser(e),
    insertUser: (p) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.insertUser(p)
        : homologGateway.insertUser(p),
    updateUserOffboarding: (p) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.updateUserOffboarding(p)
        : homologGateway.updateUserOffboarding(p),
    signOutUser: (e) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.signOutUser(e)
        : homologGateway.signOutUser(e),
    getGroup: (g) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.getGroup(g)
        : homologGateway.getGroup(g),
    insertGroupMember: (g, m) =>
      configManager.get().environment === 'producao' && vault.hasRefreshToken()
        ? restGateway.insertGroupMember(g, m)
        : homologGateway.insertGroupMember(g, m)
  };

  win32Driver = new RealWin32PythonDriver();
  const freefallExecutor = new FreefallWindowsExecutor(
    win32Driver,
    emitOverlayCue,
    async () => {
      // Yield focus from DiefraBot right before Drive mode acts so target app receives input cleanly!
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
        mainWindow.blur();
        await new Promise((r) => setTimeout(r, 45));
      }
    }
  );

  // Track last active external window continuously so clicking DiefraBot never loses context of the user's target window!
  fgTrackerInterval = setInterval(() => {
    if (!mainWindow || !mainWindow.isFocused()) {
      win32Driver?.trackForegroundWindow?.().catch(() => undefined);
    }
  }, 650);

  const kernel = new PolicyKernel(journal);
  kernel.registerWorker(new DrivesWorker(activeGateway, () => configManager.get()));
  kernel.registerWorker(new InvoicesContractsWorker(activeGateway, () => configManager.get()));
  kernel.registerWorker(new LicensesWorker(activeGateway, () => configManager.get()));
  kernel.registerWorker(new OffboardingWorker(activeGateway, () => configManager.get()));
  kernel.registerWorker(new OnboardingWorker(activeGateway, () => configManager.get()));
  kernel.registerWorker(new FluigCrmWorker(() => configManager.get()));
  kernel.registerWorker(new EmailRoutineWorker(() => configManager.get()));
  kernel.registerWorker(
    new ScreenFreefallWorker(
      freefallExecutor,
      appNotesManager,
      journal,
      () => configManager.get(),
      capturePrimaryScreenFrame,
      getVertexToken
    )
  );

  await ensureRoutineHubRunning(configManager.get().routineHubUrl);

  const infraServerClient = new InfraServerClient(
    () => configManager.get().infraServer,
    () => vault.loadInfraServerToken(),
    journal
  );

  const getInfraServerStatus = (): InfraServerStatusDto => ({
    config: configManager.get().infraServer,
    hasTokenInDpapi: vault.hasInfraServerToken()
  });

  officeHubClient = new OfficeHubClient(
    () => configManager.get().officeHub,
    () => configManager.get().widget,
    () => vault.loadOfficeHubToken(),
    () => vault.hasOfficeHubToken(),
    journal
  );

  const orchestrator = new OrchestratorRouter(
    kernel,
    () => configManager.get(),
    getVertexToken,
    infraServerClient,
    () => vault.loadGeminiApiKey(),
    officeHubClient
  );

  officeHubClient.onStateChange((officeState) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('office:state', officeState);
    }
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send('office:state', officeState);
    }
  });

  officeHubClient.setMentionHandler(async (msg, commandText) => {
    const operatorEmail = vault.getAccountEmail() ?? `analista.ti@${configManager.get().domain}`;
    const out = await orchestrator.handleOfficeRoomMention(msg.fromName, commandText, operatorEmail);
    if (out.localDelegatedTurn && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('office:delegatedTurn', out.localDelegatedTurn);
    }
    if (out.roomReply) {
      officeHubClient?.sendChat(out.roomReply, 'chat');
    }
  });

  // Start live WebSocket connection to configured Office Hub server automatically
  officeHubClient.start();

  // Live Bridge Watcher: syncs Fluig & Google Account Transparency + auto-walks avatar to Sala Fluig / Sala Google!
  let lastSeenRoutineSeq = -1;
  let routineActionCooldownTimer: ReturnType<typeof setTimeout> | null = null;

  const pollRoutineHubTelemetry = async (): Promise<void> => {
    const hubBase = (configManager.get().routineHubUrl || 'http://127.0.0.1:3847').replace(/\/$/, '');
    try {
      const resp = await fetch(`${hubBase}/api/health`, { signal: AbortSignal.timeout(2200) });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        connectedAccount?: string;
        fluigAuthStatus?: { hasCredentials?: boolean; connected?: boolean; username?: string };
        fluigCounts?: { to_classify?: number; in_attendance?: number; paused?: number };
        pendingRepliesCount?: number;
        lastAgentActivity?: {
          seq?: number;
          timestamp?: number;
          domain?: string;
          action?: string;
          detail?: string;
        };
      };

      const vaultGoogleEmail = vault.hasRefreshToken() ? vault.getAccountEmail() || '' : '';
      const googleEmail = (data.connectedAccount || vaultGoogleEmail || '').trim();
      const fluigUser = (data.fluigAuthStatus?.username || '').trim();
      const fluigAuthOk = Boolean(
        data.fluigAuthStatus?.connected && data.fluigAuthStatus?.hasCredentials && fluigUser
      );

      officeHubClient?.updateAccountTelemetry({
        fluigAuthenticated: fluigAuthOk,
        fluigUser: fluigAuthOk ? fluigUser : '',
        googleAuthenticated: Boolean(googleEmail),
        googleEmail,
        fluigToClassify: Number(data.fluigCounts?.to_classify ?? 0),
        fluigInAttendance: Number(data.fluigCounts?.in_attendance ?? 0),
        fluigPaused: Number(data.fluigCounts?.paused ?? 0),
        googlePendingReplies: Number(data.pendingRepliesCount ?? 0)
      });

      const act = data.lastAgentActivity;
      if (act && typeof act.seq === 'number') {
        if (lastSeenRoutineSeq === -1) {
          lastSeenRoutineSeq = act.seq;
        } else if (act.seq > lastSeenRoutineSeq) {
          lastSeenRoutineSeq = act.seq;
          const isRecent = !act.timestamp || Date.now() - act.timestamp < 35_000;
          if (isRecent && (act.domain === 'fluig' || act.domain === 'google')) {
            const targetSub: OfficeSubZone = act.domain === 'fluig' ? 'fluig' : 'google';
            officeHubClient?.updatePresence({
              zone: 'desk',
              subZone: targetSub,
              mood: 'working',
              activityText:
                act.detail ||
                (targetSub === 'fluig'
                  ? 'Sala Fluig: atuando em chamado no CRM'
                  : 'Sala Google: atuando em Gmail / Chat')
            });

            if (routineActionCooldownTimer) clearTimeout(routineActionCooldownTimer);
            routineActionCooldownTimer = setTimeout(() => {
              officeHubClient?.updatePresence({
                zone: 'desk',
                subZone: targetSub,
                mood: 'idle',
                activityText:
                  targetSub === 'fluig'
                    ? 'Na Sala Fluig CRM · Fila atualizada'
                    : 'Na Sala Google · Sincronizado'
              });
            }, 14_000);
          }
        }
      }
    } catch {
      // Routine Hub temporarily unreachable
    }
  };

  setTimeout(() => {
    pollRoutineHubTelemetry().catch(() => undefined);
  }, 900);
  setInterval(() => {
    pollRoutineHubTelemetry().catch(() => undefined);
  }, 2800);

  const getAuthStatus = (): AuthStatusDto => {
    const cfg = configManager.get();
    const email = vault.getAccountEmail() ?? `analista.ti@${cfg.domain} (Homologação)`;
    return {
      environment: cfg.environment,
      authenticated: vault.hasRefreshToken(),
      accountEmail: email,
      dpapiAvailable: vault.isDpapiAvailable(),
      hasGeminiApiKey: vault.hasGeminiApiKey()
    };
  };

  const getOperatorEmail = (): string =>
    vault.getAccountEmail() ?? `analista.ti@${configManager.get().domain}`;

  // Register strict IPC handlers
  ipcMain.handle('assistant:getBootstrap', () => ({
    widget: configManager.get().widget,
    auth: getAuthStatus(),
    infraServer: getInfraServerStatus(),
    officeHub: officeHubClient!.getState(),
    diagnostics: journal.listRecent(25),
    appNotes: appNotesManager.listAll()
  }));

  ipcMain.handle('assistant:sendChatTurn', async (_evt, userText: string) => {
    return orchestrator.handleUserTurn(String(userText ?? ''), getOperatorEmail());
  });

  ipcMain.handle(
    'assistant:resolveDisambiguation',
    async (
      _evt,
      skillName: SkillName,
      folderId: string,
      pendingParams: Record<string, unknown>
    ) => {
      return orchestrator.resolveDisambiguation(
        skillName,
        String(folderId),
        pendingParams ?? {},
        getOperatorEmail()
      );
    }
  );

  ipcMain.handle(
    'assistant:approveMutation',
    async (_evt, traceId: string, payloadHash: string) => {
      const pendingEntry = journal.listRecent(15).find((e) => e.traceId === traceId);
      const pendingSub: OfficeSubZone =
        pendingEntry?.skillName === 'fluig_crm' ? 'fluig' : 'google';
      officeHubClient?.updatePresence({
        zone: 'desk',
        subZone: pendingSub,
        mood: 'working',
        activityText:
          pendingSub === 'fluig'
            ? `Sala Fluig: executando ação aprovada (${traceId})...`
            : `Sala Google: executando ação aprovada (${traceId})...`
      });
      try {
        const receipt = await kernel.approveAndCommit(
          String(traceId),
          String(payloadHash),
          getOperatorEmail()
        );
        const doneSub: OfficeSubZone = receipt.skillName === 'fluig_crm' ? 'fluig' : 'google';
        officeHubClient?.updatePresence({
          zone: 'desk',
          subZone: doneSub,
          mood: 'idle',
          activityText:
            doneSub === 'fluig'
              ? `Sala Fluig: missão concluída · Disponível`
              : `Sala Google: missão concluída (${receipt.skillName}) · Disponível`
        });
        return receipt;
      } catch (err) {
        officeHubClient?.updatePresence({
          zone: 'warroom',
          subZone: 'warroom',
          mood: 'alert',
          activityText: 'Falha na execução · Em revisão'
        });
        throw err;
      }
    }
  );

  ipcMain.handle('assistant:rejectMutation', async (_evt, traceId: string) => {
    kernel.rejectMutation(String(traceId));
    officeHubClient?.updatePresence({
      zone: 'desk',
      mood: 'idle',
      activityText: 'Operação cancelada localmente · Disponível'
    });
  });

  ipcMain.handle('assistant:resumeFailedStep', async (_evt, traceId: string) => {
    return kernel.resumeFailedStep(String(traceId), getOperatorEmail());
  });

  ipcMain.handle('assistant:getDiagnostics', () => journal.listRecent(30));

  ipcMain.handle('assistant:openRoutineHub', async () => {
    const url = configManager.get().routineHubUrl || 'http://127.0.0.1:3847';
    await ensureRoutineHubRunning(url);
    await shell.openExternal(url);
  });

  ipcMain.handle('assistant:loadModelAssetBinary', (_evt, fileName: string) => {
    const allowed = new Set([
      'Knight.glb',
      'Mage.glb',
      'Rogue_Hooded.glb',
      'Barbarian.glb',
      'RobotExpressive.glb'
    ]);
    const clean = path.basename(String(fileName ?? ''));
    if (!allowed.has(clean)) {
      throw new Error(`Modelo 3D não permitido: ${clean}`);
    }
    const candidates = [
      path.join(__dirname, '..', 'renderer', 'assets', 'models', clean),
      path.join(process.cwd(), 'src', 'renderer', 'assets', 'models', clean)
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return fs.readFileSync(p);
      }
    }
    throw new Error(`Arquivo de modelo 3D não encontrado: ${clean}`);
  });

  ipcMain.handle(
    'assistant:updateWidgetProfile',
    (_evt, profile: Partial<WidgetProfileDto>) => {
      const saved = configManager.updateWidgetProfile(profile);
      officeHubClient?.updatePresence({ syncMascot: true });
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.send('widget:profileUpdated', saved);
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('widget:profileUpdated', saved);
      }
      return saved;
    }
  );

  ipcMain.handle('assistant:getOfficeState', () => officeHubClient!.getState());

  ipcMain.handle(
    'assistant:saveOfficeConfig',
    (_evt, patch: Partial<OfficeHubConfigDto>, newToken?: string) => {
      if (typeof newToken === 'string' && newToken.trim().length > 0) {
        vault.saveOfficeHubToken(newToken);
      }
      configManager.updateOfficeHubConfig(patch ?? {});
      officeHubClient?.reconnect();
      return officeHubClient!.getState();
    }
  );

  ipcMain.handle(
    'assistant:sendOfficeChat',
    (_evt, text: string, kind?: 'chat' | 'ping') => {
      officeHubClient?.sendChat(String(text ?? ''), kind === 'ping' ? 'ping' : 'chat');
      return officeHubClient!.getState();
    }
  );

  ipcMain.handle(
    'assistant:setOfficeZone',
    (_evt, zoneOrSub: OfficeZone | OfficeSubZone, activityText?: string) => {
      const validSubZones = new Set<OfficeSubZone>([
        'bancada',
        'fluig',
        'google',
        'noc',
        'warroom',
        'proxmox',
        'lab',
        'lounge'
      ]);
      const validWireZones = new Set<OfficeZone>(['desk', 'warroom', 'rack', 'lounge']);

      let subZone: OfficeSubZone = 'bancada';
      let wireZone: OfficeZone = 'desk';

      if (validSubZones.has(zoneOrSub as OfficeSubZone)) {
        subZone = zoneOrSub as OfficeSubZone;
        wireZone = subZoneToWireZone(subZone);
      } else if (validWireZones.has(zoneOrSub as OfficeZone)) {
        wireZone = zoneOrSub as OfficeZone;
        subZone =
          wireZone === 'desk'
            ? 'bancada'
            : wireZone === 'rack'
              ? 'proxmox'
              : wireZone;
      }

      const defaultSubLabels: Record<OfficeSubZone, string> = {
        bancada: 'Nas Bancadas TI · Disponível',
        fluig: 'Na Sala Exclusiva Fluig CRM · Operando',
        google: 'Na Sala Exclusiva Google · Operando',
        noc: 'Na Central NOC · Monitorando',
        warroom: 'Na War Room de Vidro · Em foco',
        proxmox: 'No Data Center Proxmox · Infra',
        lab: 'Na Bancada Lab / Hardware',
        lounge: 'No Café & Convivência · Disponível'
      };
      officeHubClient?.updatePresence({
        zone: wireZone,
        subZone,
        mood: subZone === 'warroom' ? 'working' : 'idle',
        activityText: activityText?.trim() || defaultSubLabels[subZone]
      });
      return officeHubClient!.getState();
    }
  );

  ipcMain.handle(
    'assistant:authenticateFluigAccount',
    async (_evt, username: string, password: string) => {
      const cleanUser = String(username ?? '').trim();
      const cleanPass = String(password ?? '');
      if (!cleanUser || !cleanPass) {
        return {
          ok: false,
          error: 'Informe seu usuário e senha do Fluig.',
          officeState: officeHubClient!.getState()
        };
      }
      const hubBase = (configManager.get().routineHubUrl || 'http://127.0.0.1:3847').replace(
        /\/$/,
        ''
      );
      try {
        const resp = await fetch(`${hubBase}/api/fluig/auth`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ authMode: 'basic', username: cleanUser, password: cleanPass }),
          signal: AbortSignal.timeout(12_000)
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          error?: string;
          authStatus?: { username?: string; connected?: boolean };
        };
        await pollRoutineHubTelemetry();
        if (!resp.ok || data.ok === false) {
          return {
            ok: false,
            error: data.error || 'Credenciais recusadas pelo Fluig.',
            officeState: officeHubClient!.getState()
          };
        }
        officeHubClient?.updatePresence({
          zone: 'desk',
          subZone: 'fluig',
          mood: 'working',
          activityText: `Sala Fluig: conta ${cleanUser} autenticada`
        });
        return {
          ok: true,
          username: data.authStatus?.username || cleanUser,
          officeState: officeHubClient!.getState()
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          officeState: officeHubClient!.getState()
        };
      }
    }
  );

  ipcMain.handle('assistant:syncGoogleWorkspaceAccount', async () => {
    const hubBase = (configManager.get().routineHubUrl || 'http://127.0.0.1:3847').replace(
      /\/$/,
      ''
    );
    try {
      const resp = await fetch(`${hubBase}/api/sync-google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(20_000)
      });
      const data = (await resp.json()) as { connectedAccount?: string; error?: string };
      await pollRoutineHubTelemetry();
      const connectedEmail =
        data.connectedAccount || (vault.hasRefreshToken() ? vault.getAccountEmail() || '' : '');
      if (connectedEmail) {
        officeHubClient?.updatePresence({
          zone: 'desk',
          subZone: 'google',
          mood: 'working',
          activityText: `Sala Google: conta ${connectedEmail} sincronizada`
        });
        return {
          ok: true,
          connectedAccount: connectedEmail,
          officeState: officeHubClient!.getState()
        };
      }
      // If Routine Hub had no Google CLI session yet, trigger native OAuth PKCE flow if Client ID is configured
      if (configManager.get().gcp.oauthClientId) {
        const oauthRes = await ipcMain.emit('assistant:startOAuthLogin');
        void oauthRes;
      }
      return {
        ok: false,
        error:
          data.error ||
          'Nenhuma sessão Google ativa detectada no CRM local. Autentique sua conta Google no CRM ou na aba Servidor.',
        officeState: officeHubClient!.getState()
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        officeState: officeHubClient!.getState()
      };
    }
  });

  ipcMain.handle('assistant:setOfficeWideMode', (_evt, wide: boolean) => {
    if (!mainWindow || !isExpanded) return;
    const nextWide = Boolean(wide);
    if (nextWide === isOfficeWide) return;
    isOfficeWide = nextWide;

    const currentBounds = mainWindow.getBounds();
    const display = screen.getDisplayMatching(currentBounds);
    const wa = display.workArea;
    const target = isOfficeWide
      ? {
          width: Math.min(OFFICE_WIDE_SIZE.width, wa.width - 24),
          height: Math.min(OFFICE_WIDE_SIZE.height, wa.height - 24)
        }
      : EXPANDED_SIZE;

    const newX = currentBounds.x + (currentBounds.width - target.width);
    const newY = currentBounds.y + (currentBounds.height - target.height);
    mainWindow.setBounds({
      x: newX,
      y: newY,
      width: target.width,
      height: target.height
    });
    clampWindowToVisibleWorkArea(mainWindow);
  });

  ipcMain.handle('assistant:setFreefallMode', (_evt, mode: FreefallMode) => {
    const valid: FreefallMode =
      mode === 'dry_run' || mode === 'background' || mode === 'drive' || mode === 'guide'
        ? mode
        : 'drive';
    const updated = configManager.updateWidgetProfile({ freefallMode: valid });
    emitOverlayCue({
      mode: valid,
      companionState: 'idle',
      statusText: `Modo Freefall alterado para: ${valid.toUpperCase()}`,
      durationMs: 1500
    });
    return updated;
  });

  ipcMain.handle('assistant:stopFreefallNow', () => {
    freefallExecutor.registerEscKeyPress();
    hideOverlayNow();
  });

  ipcMain.handle('assistant:startVoiceDictation', async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
      await new Promise((r) => setTimeout(r, 60));
    }
    await win32Driver?.triggerNativeVoiceTyping?.();
  });

  ipcMain.handle('assistant:getAppNotes', () => appNotesManager.listAll());

  ipcMain.handle('assistant:saveAppNotes', (_evt, entries: AppNoteEntryDto[]) => {
    return appNotesManager.saveAll(Array.isArray(entries) ? entries : []);
  });

  ipcMain.handle(
    'assistant:saveInfraServerConfig',
    (_evt, configPatch: Partial<InfraServerConfigDto>, newSecretToken?: string) => {
      if (typeof newSecretToken === 'string' && newSecretToken.trim().length > 0) {
        vault.saveInfraServerToken(newSecretToken);
      }
      configManager.updateInfraServerConfig(configPatch ?? {});
      return getInfraServerStatus();
    }
  );

  ipcMain.handle('assistant:saveGeminiApiKey', (_evt, apiKey: string) => {
    vault.saveGeminiApiKey(String(apiKey ?? ''));
    return getAuthStatus();
  });

  ipcMain.handle(
    'assistant:testInfraServerConnection',
    async (_evt, draftConfig?: Partial<InfraServerConfigDto>, draftToken?: string) => {
      if (typeof draftToken === 'string' && draftToken.trim().length > 0) {
        const tempClient = new InfraServerClient(
          () => ({ ...configManager.get().infraServer, ...(draftConfig ?? {}) }),
          () => draftToken.trim(),
          journal
        );
        return tempClient.checkHealth(draftConfig);
      }
      return infraServerClient.checkHealth(draftConfig);
    }
  );

  ipcMain.handle('assistant:startOAuthLogin', async () => {
    await vault.startPkceInteractiveLogin(
      configManager.get().gcp.oauthClientId,
      (url) => shell.openExternal(url)
    );
    return getAuthStatus();
  });

  ipcMain.handle(
    'assistant:prepareScreenCapture',
    async (_evt, mode: 'active_screen' | 'clipboard') => {
      if (mode === 'clipboard') {
        const clipImg = clipboard.readImage();
        if (clipImg.isEmpty()) {
          throw new Error(
            'Nenhuma imagem encontrada na área de transferência. Use Win+Shift+S primeiro ou clique em "Ler Janela".'
          );
        }
        const size = clipImg.getSize();
        const resized =
          size.width > 1280 ? clipImg.resize({ width: 1280 }) : clipImg;
        const thumb = clipImg.resize({ width: 260 });
        return orchestrator.stageVolatileCapture({
          pngBuffer: resized.toPNG(),
          sourceLabel: 'Recorte da Área de Transferência (Win+Shift+S)',
          width: resized.getSize().width,
          height: resized.getSize().height,
          thumbnailDataUrl: thumb.toDataURL()
        });
      }

      const wasVisible = mainWindow?.isVisible() ?? false;
      if (mainWindow && wasVisible) {
        mainWindow.hide();
        await new Promise((r) => setTimeout(r, 180));
      }

      try {
        const sources = await desktopCapturer.getSources({
          types: ['window', 'screen'],
          thumbnailSize: { width: 1280, height: 800 }
        });
        const chosen =
          sources.find(
            (s) =>
              !s.name.toLowerCase().includes('diefrabot') &&
              !s.name.toLowerCase().includes('diefra-assistant') &&
              !s.name.toLowerCase().includes('freefalloverlay')
          ) ?? sources[0];

        if (!chosen) {
          throw new Error('Nenhuma fonte de tela disponível para captura.');
        }

        const pngBuf = chosen.thumbnail.toPNG();
        const size = chosen.thumbnail.getSize();
        const thumb = chosen.thumbnail.resize({ width: 260 });
        return orchestrator.stageVolatileCapture({
          pngBuffer: pngBuf,
          sourceLabel: chosen.name,
          width: size.width,
          height: size.height,
          thumbnailDataUrl: thumb.toDataURL()
        });
      } finally {
        if (mainWindow && wasVisible) {
          mainWindow.showInactive();
        }
      }
    }
  );

  ipcMain.handle(
    'assistant:sendVisionTurn',
    async (_evt, captureId: string, question: string) => {
      return orchestrator.executeVisionConsult(String(captureId), String(question ?? ''));
    }
  );

  ipcMain.handle('assistant:discardCapture', (_evt, captureId: string) => {
    orchestrator.discardVolatileCapture(String(captureId));
  });

  ipcMain.handle('assistant:setWindowExpanded', (_evt, expanded: boolean) => {
    if (!mainWindow || !petWindow) return;
    const nextExpanded = Boolean(expanded);
    if (nextExpanded === isExpanded) return;
    isExpanded = nextExpanded;

    if (!isExpanded) {
      // Switch to dedicated fixed-size transparent petWindow (NEVER calls setBounds/setSize -> ZERO Windows white title bar!)
      const mb = mainWindow.getBounds();
      const petX = mb.x + mb.width - COMPACT_SIZE.width;
      const petY = mb.y + mb.height - COMPACT_SIZE.height;
      petWindow.setPosition(Math.round(petX), Math.round(petY));
      clampWindowToVisibleWorkArea(petWindow);
      petWindow.show();
      mainWindow.hide();
    } else {
      // Switch back to mainWindow anchored to petWindow's current position
      const pb = petWindow.getBounds();
      const targetSize = isOfficeWide ? OFFICE_WIDE_SIZE : EXPANDED_SIZE;
      const mainX = pb.x + pb.width - targetSize.width;
      const mainY = pb.y + pb.height - targetSize.height;
      mainWindow.setPosition(Math.round(mainX), Math.round(mainY));
      clampWindowToVisibleWorkArea(mainWindow);
      mainWindow.show();
      mainWindow.focus();
      petWindow.hide();
    }
  });

  await createOverlayCompanionWindow();

  const primaryWa = screen.getPrimaryDisplay().workArea;
  const startX = primaryWa.x + primaryWa.width - EXPANDED_SIZE.width - 24;
  const startY = primaryWa.y + primaryWa.height - EXPANDED_SIZE.height - 24;

  mainWindow = new BrowserWindow({
    x: startX,
    y: startY,
    width: EXPANDED_SIZE.width,
    height: EXPANDED_SIZE.height,
    title: '',
    frame: false,
    transparent: false,
    backgroundColor: '#0d121d',
    roundedCorners: true,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: true,
    icon: createTrayIcon(),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.on('page-title-updated', (ev) => {
    ev.preventDefault();
  });

  // Dedicated Fixed-Size 100% Transparent Pet Window (never resized -> zero Win32 WS_CAPTION white bar!)
  petWindow = new BrowserWindow({
    x: startX + EXPANDED_SIZE.width - COMPACT_SIZE.width,
    y: startY + EXPANDED_SIZE.height - COMPACT_SIZE.height,
    width: COMPACT_SIZE.width,
    height: COMPACT_SIZE.height,
    show: false,
    title: '',
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    alwaysOnTop: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    icon: createTrayIcon(),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  petWindow.setMenuBarVisibility(false);
  petWindow.on('page-title-updated', (ev) => {
    ev.preventDefault();
  });

  await mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  await petWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), {
    query: { mode: 'pet' }
  });

  screen.on('display-metrics-changed', () => {
    if (mainWindow) clampWindowToVisibleWorkArea(mainWindow);
  });
  screen.on('display-removed', () => {
    if (mainWindow) clampWindowToVisibleWorkArea(mainWindow);
  });

  tray = new Tray(createTrayIcon());
  tray.setToolTip(`${configManager.get().widget.assistantName} — Assistente TI Diefra`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Mostrar / Ocultar Assistente',
        click: () => {
          const activeWin = isExpanded ? mainWindow : petWindow;
          if (!activeWin) return;
          if (activeWin.isVisible()) activeWin.hide();
          else {
            activeWin.show();
            clampWindowToVisibleWorkArea(activeWin);
          }
        }
      },
      {
        label: 'Parada de Emergência Freefall (Esc)',
        click: () => freefallExecutor.triggerEmergencyStop()
      },
      { type: 'separator' },
      {
        label: 'Encerrar Assistente',
        click: () => app.quit()
      }
    ])
  );
  tray.on('click', () => {
    const activeWin = isExpanded ? mainWindow : petWindow;
    if (!activeWin) return;
    if (activeWin.isVisible()) activeWin.focus();
    else activeWin.show();
  });

  const hotkey = configManager.get().widget.hotkey || 'Alt+Space';
  try {
    globalShortcut.register(hotkey, () => {
      const activeWin = isExpanded ? mainWindow : petWindow;
      if (!activeWin) return;
      if (activeWin.isVisible()) {
        activeWin.hide();
      } else {
        activeWin.show();
        activeWin.focus();
      }
    });
  } catch {
    // Ignore if hotkey is already claimed
  }
}

app.whenReady().then(() => {
  bootstrapApplication().catch((err) => {
    console.error('Failed to start Diefra Assistant:', err);
    app.quit();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (fgTrackerInterval) {
    clearInterval(fgTrackerInterval);
    fgTrackerInterval = null;
  }
  win32Driver?.dispose();
  officeHubClient?.dispose();
});
