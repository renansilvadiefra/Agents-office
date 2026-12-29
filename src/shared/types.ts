export type SkillName =
  | 'drives'
  | 'invoices_contracts'
  | 'licenses'
  | 'offboarding'
  | 'onboarding'
  | 'fluig_crm'
  | 'email_routine'
  | 'screen_freefall';

export type MutationState =
  | 'DRAFT'
  | 'PLANNED_PENDING_APPROVAL'
  | 'APPROVED_EXECUTING'
  | 'COMPLETED'
  | 'PARTIAL_FAILURE'
  | 'REJECTED';

export type AvatarPreset = 'bot' | 'cat' | 'owl' | 'orb';

export type RobloxHatStyle =
  | 'none'
  | 'headphones'
  | 'cap'
  | 'hard_hat'
  | 'hair_spiky'
  | 'crown';

export type RobloxFaceStyle = 'classic' | 'cool' | 'happy' | 'bot_led';

export type RobloxFaceAccessory = 'none' | 'glasses' | 'shades' | 'visor';

export type RobloxBackItem = 'none' | 'backpack' | 'jetpack' | 'cape';

export type RobloxShirtBadge = 'diefra' | 'roblox_r' | 'terminal' | 'none';

export interface RobloxAvatarConfigDto {
  skinColor: string;
  shirtColor: string;
  shirtBadge: RobloxShirtBadge;
  pantsColor: string;
  hatStyle: RobloxHatStyle;
  hatColor: string;
  faceStyle: RobloxFaceStyle;
  faceAccessory: RobloxFaceAccessory;
  backItem: RobloxBackItem;
}

export type FreefallMode = 'dry_run' | 'background' | 'drive' | 'guide';

export type CompanionState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'working'
  | 'paused'
  | 'error'
  | 'done';

export type FreefallCommandVerb =
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'move'
  | 'drag'
  | 'scroll'
  | 'type'
  | 'press'
  | 'open'
  | 'focus'
  | 'wait'
  | 'point';

export interface FreefallCommand {
  raw: string;
  verb: FreefallCommandVerb;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  amount?: number;
  text?: string;
  label?: string;
}

export interface SixClocksDto {
  observationMs: number;
  inferenceMs: number;
  gateMs: number;
  dispatchMs: number;
  totalMs: number;
  instantZeroToken: boolean;
}

export interface OverlayCueDto {
  mode: FreefallMode;
  companionState: CompanionState;
  statusText: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  label?: string;
  durationMs?: number;
}

export interface AppNoteEntryDto {
  appPattern: string;
  notes: string[];
}

export type AdventureHeroClass =
  | 'knight'
  | 'mage'
  | 'rogue'
  | 'barbarian'
  | 'guardian_tech';

export type AdventureWeaponStyle = 'signature' | 'heavy' | 'alt' | 'unarmed';

export type AdventureOffhandStyle = 'signature' | 'heavy' | 'none';

export interface AdventureHeroConfigDto {
  heroClass: AdventureHeroClass;
  weaponStyle: AdventureWeaponStyle;
  offhandStyle: AdventureOffhandStyle;
  showHeadgear: boolean;
  showCape: boolean;
  armorTint: string;
  auraColor: string;
}

export interface WidgetProfileDto {
  assistantName: string;
  avatarPreset: AvatarPreset;
  accentColor: string;
  hotkey: string;
  freefallMode?: FreefallMode;
  voiceRepliesEnabled?: boolean;
  robloxAvatar?: RobloxAvatarConfigDto;
  adventureHero?: AdventureHeroConfigDto;
}

export type InfraAuthScheme = 'Bearer' | 'ApiKey';

export interface InfraServerConfigDto {
  enabled: boolean;
  baseUrl: string;
  dispatchPath: string;
  healthPath: string;
  authScheme: InfraAuthScheme;
  authHeaderName: string;
  stationId: string;
  timeoutMs: number;
  forwardChatToServer: boolean;
}

export interface InfraServerStatusDto {
  config: InfraServerConfigDto;
  hasTokenInDpapi: boolean;
}

export interface InfraServerHealthResultDto {
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  endpoint: string;
  message: string;
  detectedAgents: string[];
}

export type OfficeRole = 'gerente' | 'infra' | 'suporte' | 'estagiario';

export type OfficeZone = 'desk' | 'warroom' | 'rack' | 'lounge';

export type OfficeSubZone =
  | 'bancada'
  | 'fluig'
  | 'google'
  | 'noc'
  | 'warroom'
  | 'proxmox'
  | 'lab'
  | 'lounge';

export interface AgentAccountTransparencyDto {
  fluigAuthenticated: boolean;
  fluigUser: string;
  googleAuthenticated: boolean;
  googleEmail: string;
  fluigToClassify: number;
  fluigInAttendance: number;
  fluigPaused: number;
  googlePendingReplies: number;
}

export interface OfficeMemberDto {
  id: string;
  displayName: string;
  role: OfficeRole;
  mascot: Record<string, unknown> | null;
  mood: string;
  zone: OfficeZone;
  activityText: string;
  bubbleText?: string;
  bubbleAt?: number;
  online: boolean;
  lastSeen: number;
}

export interface OfficeChatMessageDto {
  id: string;
  fromId: string;
  fromName: string;
  fromRole: OfficeRole;
  text: string;
  timestamp: number;
  kind: 'chat' | 'ping';
}

export interface OfficeHubConfigDto {
  enabled: boolean;
  wsUrl: string;
  memberId: string;
  displayName: string;
  role: OfficeRole;
  defaultZone: OfficeZone;
  respondToMentions: boolean;
}

export interface OfficeConnectionStateDto {
  connected: boolean;
  connecting: boolean;
  wsUrl: string;
  lastError?: string;
  onlineCount: number;
  members: OfficeMemberDto[];
  messages: OfficeChatMessageDto[];
  config: OfficeHubConfigDto;
  hasCustomToken: boolean;
  myAccounts?: AgentAccountTransparencyDto;
}

export interface SheetProfileConfig {
  spreadsheetId: string;
  sheetName: string;
  requiredColumns: string[];
  formulaColumns: string[];
}

export interface AppConfigV1 {
  version: number;
  environment: 'homologacao' | 'producao';
  domain: string;
  defaultOnboardingOuPath: string;
  inactiveOuPath: string;
  suspendOnOffboarding: boolean;
  globalGroupEmail: string;
  protectedAccounts: string[];
  gcp: {
    projectId: string;
    location: string;
    modelId: string;
    oauthClientId: string;
  };
  sheets: {
    invoicesContracts: SheetProfileConfig;
    licenses: SheetProfileConfig;
    offboardingAudit: SheetProfileConfig;
  };
  routineHubUrl: string;
  infraServer: InfraServerConfigDto;
  officeHub: OfficeHubConfigDto;
  widget: WidgetProfileDto;
}

export interface DiffFieldDto {
  label: string;
  before?: string;
  after: string;
}

export interface DisambiguationOptionDto {
  id: string;
  label: string;
  description: string;
}

export interface ActionPreviewDto {
  traceId: string;
  skillName: SkillName;
  title: string;
  summary: string;
  payloadHash: string;
  diffs: DiffFieldDto[];
  warnings: string[];
}

export interface QueryResultCardDto {
  skillName: SkillName;
  title: string;
  summaryMetrics: { label: string; value: string }[];
  columns: string[];
  rows: string[][];
}

export interface AuditReceiptDto {
  traceId: string;
  skillName: SkillName;
  state: MutationState;
  message: string;
  completedStep: number;
  totalSteps: number;
  ephemeralPassword?: string;
}

export interface TurnResponseDto {
  traceId: string;
  assistantReply: string;
  queryCards: QueryResultCardDto[];
  actionPreviews: ActionPreviewDto[];
  disambiguation?: {
    skillName: SkillName;
    prompt: string;
    options: DisambiguationOptionDto[];
    pendingParams: Record<string, unknown>;
  };
  missingSlots?: string[];
  sixClocks?: SixClocksDto;
  routedViaInfraServer?: boolean;
}

export interface ScreenCapturePreviewDto {
  captureId: string;
  sourceLabel: string;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}

export interface DiagnosticsEntryDto {
  traceId: string;
  skillName: SkillName;
  state: MutationState;
  summary: string;
  currentStep: number;
  updatedAt: string;
}

export interface AuthStatusDto {
  environment: 'homologacao' | 'producao';
  authenticated: boolean;
  accountEmail: string;
  dpapiAvailable: boolean;
  hasGeminiApiKey?: boolean;
}
