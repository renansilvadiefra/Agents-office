import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppNoteEntryDto,
  AuditReceiptDto,
  AuthStatusDto,
  DiagnosticsEntryDto,
  FreefallMode,
  InfraServerConfigDto,
  InfraServerHealthResultDto,
  InfraServerStatusDto,
  OfficeConnectionStateDto,
  OfficeHubConfigDto,
  OfficeSubZone,
  OfficeZone,
  OverlayCueDto,
  ScreenCapturePreviewDto,
  SkillName,
  TurnResponseDto,
  WidgetProfileDto
} from '../shared/types';

export interface AssistantBridgeApi {
  getBootstrap(): Promise<{
    widget: WidgetProfileDto;
    auth: AuthStatusDto;
    infraServer: InfraServerStatusDto;
    officeHub: OfficeConnectionStateDto;
    diagnostics: DiagnosticsEntryDto[];
    appNotes: AppNoteEntryDto[];
  }>;
  sendChatTurn(userText: string): Promise<TurnResponseDto>;
  resolveDisambiguation(
    skillName: SkillName,
    folderId: string,
    pendingParams: Record<string, unknown>
  ): Promise<TurnResponseDto>;
  approveMutation(traceId: string, payloadHash: string): Promise<AuditReceiptDto>;
  rejectMutation(traceId: string): Promise<void>;
  resumeFailedStep(traceId: string): Promise<AuditReceiptDto>;
  prepareScreenCapture(mode: 'active_screen' | 'clipboard'): Promise<ScreenCapturePreviewDto>;
  sendVisionTurn(captureId: string, question: string): Promise<string>;
  discardCapture(captureId: string): Promise<void>;
  updateWidgetProfile(profile: Partial<WidgetProfileDto>): Promise<WidgetProfileDto>;
  setFreefallMode(mode: FreefallMode): Promise<WidgetProfileDto>;
  stopFreefallNow(): Promise<void>;
  startVoiceDictation(): Promise<void>;
  getAppNotes(): Promise<AppNoteEntryDto[]>;
  saveAppNotes(entries: AppNoteEntryDto[]): Promise<AppNoteEntryDto[]>;
  saveInfraServerConfig(
    configPatch: Partial<InfraServerConfigDto>,
    newSecretToken?: string
  ): Promise<InfraServerStatusDto>;
  saveGeminiApiKey(apiKey: string): Promise<AuthStatusDto>;
  testInfraServerConnection(
    draftConfig?: Partial<InfraServerConfigDto>,
    draftToken?: string
  ): Promise<InfraServerHealthResultDto>;
  startOAuthLogin(): Promise<AuthStatusDto>;
  setWindowExpanded(expanded: boolean): Promise<void>;
  getDiagnostics(): Promise<DiagnosticsEntryDto[]>;
  openRoutineHub(): Promise<void>;
  loadModelAssetBinary(fileName: string): Promise<Uint8Array>;
  getOfficeState(): Promise<OfficeConnectionStateDto>;
  saveOfficeConfig(
    patch: Partial<OfficeHubConfigDto>,
    newToken?: string
  ): Promise<OfficeConnectionStateDto>;
  sendOfficeChat(text: string, kind?: 'chat' | 'ping'): Promise<OfficeConnectionStateDto>;
  setOfficeZone(
    zoneOrSub: OfficeZone | OfficeSubZone,
    activityText?: string
  ): Promise<OfficeConnectionStateDto>;
  authenticateFluigAccount(
    username: string,
    password: string
  ): Promise<{ ok: boolean; username?: string; error?: string; officeState: OfficeConnectionStateDto }>;
  syncGoogleWorkspaceAccount(): Promise<{
    ok: boolean;
    connectedAccount?: string;
    error?: string;
    officeState: OfficeConnectionStateDto;
  }>;
  setOfficeWideMode(wide: boolean): Promise<void>;
  onOfficeState(cb: (state: OfficeConnectionStateDto) => void): void;
  onOfficeDelegatedTurn(
    cb: (payload: { fromName: string; commandText: string; turn: TurnResponseDto }) => void
  ): void;
  onWidgetProfileUpdated(cb: (profile: WidgetProfileDto) => void): void;
}

const api: AssistantBridgeApi = {
  getBootstrap: () => ipcRenderer.invoke('assistant:getBootstrap'),
  sendChatTurn: (userText) => ipcRenderer.invoke('assistant:sendChatTurn', userText),
  resolveDisambiguation: (skillName, folderId, pendingParams) =>
    ipcRenderer.invoke('assistant:resolveDisambiguation', skillName, folderId, pendingParams),
  approveMutation: (traceId, payloadHash) =>
    ipcRenderer.invoke('assistant:approveMutation', traceId, payloadHash),
  rejectMutation: (traceId) => ipcRenderer.invoke('assistant:rejectMutation', traceId),
  resumeFailedStep: (traceId) => ipcRenderer.invoke('assistant:resumeFailedStep', traceId),
  prepareScreenCapture: (mode) => ipcRenderer.invoke('assistant:prepareScreenCapture', mode),
  sendVisionTurn: (captureId, question) =>
    ipcRenderer.invoke('assistant:sendVisionTurn', captureId, question),
  discardCapture: (captureId) => ipcRenderer.invoke('assistant:discardCapture', captureId),
  updateWidgetProfile: (profile) => ipcRenderer.invoke('assistant:updateWidgetProfile', profile),
  setFreefallMode: (mode) => ipcRenderer.invoke('assistant:setFreefallMode', mode),
  stopFreefallNow: () => ipcRenderer.invoke('assistant:stopFreefallNow'),
  startVoiceDictation: () => ipcRenderer.invoke('assistant:startVoiceDictation'),
  getAppNotes: () => ipcRenderer.invoke('assistant:getAppNotes'),
  saveAppNotes: (entries) => ipcRenderer.invoke('assistant:saveAppNotes', entries),
  saveInfraServerConfig: (configPatch, newSecretToken) =>
    ipcRenderer.invoke('assistant:saveInfraServerConfig', configPatch, newSecretToken),
  saveGeminiApiKey: (apiKey) => ipcRenderer.invoke('assistant:saveGeminiApiKey', apiKey),
  testInfraServerConnection: (draftConfig, draftToken) =>
    ipcRenderer.invoke('assistant:testInfraServerConnection', draftConfig, draftToken),
  startOAuthLogin: () => ipcRenderer.invoke('assistant:startOAuthLogin'),
  setWindowExpanded: (expanded) => ipcRenderer.invoke('assistant:setWindowExpanded', expanded),
  getDiagnostics: () => ipcRenderer.invoke('assistant:getDiagnostics'),
  openRoutineHub: () => ipcRenderer.invoke('assistant:openRoutineHub'),
  loadModelAssetBinary: (fileName) =>
    ipcRenderer.invoke('assistant:loadModelAssetBinary', fileName),
  getOfficeState: () => ipcRenderer.invoke('assistant:getOfficeState'),
  saveOfficeConfig: (patch, newToken) =>
    ipcRenderer.invoke('assistant:saveOfficeConfig', patch, newToken),
  sendOfficeChat: (text, kind) => ipcRenderer.invoke('assistant:sendOfficeChat', text, kind),
  setOfficeZone: (zoneOrSub, activityText) =>
    ipcRenderer.invoke('assistant:setOfficeZone', zoneOrSub, activityText),
  authenticateFluigAccount: (username, password) =>
    ipcRenderer.invoke('assistant:authenticateFluigAccount', username, password),
  syncGoogleWorkspaceAccount: () => ipcRenderer.invoke('assistant:syncGoogleWorkspaceAccount'),
  setOfficeWideMode: (wide) => ipcRenderer.invoke('assistant:setOfficeWideMode', wide),
  onOfficeState: (cb) => {
    ipcRenderer.on('office:state', (_evt, state: OfficeConnectionStateDto) => cb(state));
  },
  onOfficeDelegatedTurn: (cb) => {
    ipcRenderer.on('office:delegatedTurn', (_evt, payload) => cb(payload));
  },
  onWidgetProfileUpdated: (cb) => {
    ipcRenderer.on('widget:profileUpdated', (_evt, profile: WidgetProfileDto) => cb(profile));
  }
};

contextBridge.exposeInMainWorld('diefraAssistant', api);

contextBridge.exposeInMainWorld('diefraOverlay', {
  onCue: (cb: (cue: OverlayCueDto) => void) => {
    ipcRenderer.on('overlay:cue', (_evt, cue: OverlayCueDto) => cb(cue));
  },
  onClear: (cb: () => void) => {
    ipcRenderer.on('overlay:clear', () => cb());
  }
});
