import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {
  AdventureHeroClass,
  AdventureOffhandStyle,
  AdventureWeaponStyle,
  OfficeMemberDto,
  OfficeRole,
  OfficeSubZone,
  OfficeZone
} from '../shared/types';

export type OfficeAvatarStyle = 'corporate' | 'rpg';

export interface IsometricOfficeOptions {
  container: HTMLElement;
  loadBinary: (fileName: string) => Promise<Uint8Array>;
  onSelectSubZone?: (subZone: OfficeSubZone) => void;
  onClickMember?: (member: OfficeMemberDto) => void;
}

export interface ParsedMemberAccounts {
  fluigAuth: boolean;
  fluigUser: string;
  googleAuth: boolean;
  googleEmail: string;
  fluigToClassify: number;
  fluigInAttendance: number;
  fluigPaused: number;
  googlePendingReplies: number;
}

interface StationSpec {
  subZone: OfficeSubZone;
  wireZone: OfficeZone;
  label: string;
  center: THREE.Vector3;
  size: [number, number];
  accentHex: number;
  rugHex: number;
  slots: Array<{ pos: [number, number, number]; rotY: number }>;
}

interface CorporateRigParts {
  bodyGroup: THREE.Group;
  headPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  coffeeProp: THREE.Group;
  tabletProp: THREE.Group;
  torsoMat: THREE.MeshStandardMaterial;
  badgeMat: THREE.MeshStandardMaterial;
}

interface ConfiguredHero3dSpec {
  heroClass: AdventureHeroClass;
  weaponStyle: AdventureWeaponStyle;
  offhandStyle: AdventureOffhandStyle;
  showHeadgear: boolean;
  showCape: boolean;
  armorTint: string;
  auraColor: string;
  companionName: string;
}

interface LiveAvatarEntity {
  memberId: string;
  heroSpec: ConfiguredHero3dSpec;
  specSignature: string;
  heroClass: AdventureHeroClass;
  colorHex: string;
  style: OfficeAvatarStyle;
  root: THREE.Group;
  auraGroup: THREE.Group;
  corporateGroup: THREE.Group;
  corporateRig: CorporateRigParts;
  glbModel: THREE.Group | null;
  mixer: THREE.AnimationMixer | null;
  clips: Map<string, THREE.AnimationClip>;
  currentAction: THREE.AnimationAction | null;
  currentClipName: string;
  targetPos: THREE.Vector3;
  targetRotY: number;
  isWalking: boolean;
  walkPhase: number;
  idleSeed: number;
  activeEmote: string | null;
  emoteUntil: number;
  nextEmoteAt: number;
  mood: string;
  subZone: OfficeSubZone;
  labelEl: HTMLDivElement;
  member: OfficeMemberDto;
}

const HERO_FILES: Record<AdventureHeroClass, string> = {
  knight: 'Knight.glb',
  mage: 'Mage.glb',
  rogue: 'Rogue_Hooded.glb',
  barbarian: 'Barbarian.glb',
  guardian_tech: 'RobotExpressive.glb'
};

const ROLE_LABELS: Record<OfficeRole, string> = {
  gerente: 'GERENTE TI',
  infra: 'INFRA',
  suporte: 'SUPORTE',
  estagiario: 'ESTAGIÁRIO'
};

const ROLE_FALLBACK_COLORS: Record<OfficeRole, string> = {
  gerente: '#f59e0b',
  infra: '#0ea5e9',
  suporte: '#10b981',
  estagiario: '#a855f7'
};

const SKIN_TONES = [0xf6d0b1, 0xe8b896, 0xd49b72, 0xfbe0c8, 0xc6865c];
const HAIR_TONES = [0x1e293b, 0x451a03, 0x78350f, 0x334155, 0x92400e, 0x0f172a];

const officeBinaryCache = new Map<string, ArrayBuffer>();

async function loadCachedGlb(
  fileName: string,
  loadBinary: (name: string) => Promise<Uint8Array>
): Promise<ArrayBuffer> {
  const hit = officeBinaryCache.get(fileName);
  if (hit) return hit.slice(0);
  const u8 = await loadBinary(fileName);
  const buf = new ArrayBuffer(u8.byteLength);
  new Uint8Array(buf).set(u8);
  officeBinaryCache.set(fileName, buf);
  return buf.slice(0);
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function extractMemberAccounts(m: OfficeMemberDto): ParsedMemberAccounts {
  const rawAcc = (m.mascot?.accounts ?? {}) as Record<string, unknown>;
  const fluigObj = (rawAcc.fluig ?? {}) as Record<string, unknown>;
  const googleObj = (rawAcc.google ?? {}) as Record<string, unknown>;
  const crmObj = (m.mascot?.crmSummary ?? {}) as Record<string, unknown>;

  const fluigUser = typeof fluigObj.user === 'string' ? fluigObj.user.trim() : '';
  const googleEmail = typeof googleObj.email === 'string' ? googleObj.email.trim() : '';

  return {
    fluigAuth: Boolean(fluigObj.authenticated && fluigUser),
    fluigUser,
    googleAuth: Boolean(googleObj.authenticated && googleEmail),
    googleEmail,
    fluigToClassify: Number(crmObj.fluigToClassify ?? 0),
    fluigInAttendance: Number(crmObj.fluigInAttendance ?? 0),
    fluigPaused: Number(crmObj.fluigPaused ?? 0),
    googlePendingReplies: Number(crmObj.googlePendingReplies ?? 0)
  };
}

/**
 * 8 Specialized Corporate 2.5D Environments inside the Expanded Diefra TI Infra Shared Office!
 * Includes Exclusive Sala Fluig CRM (75" Kanban TV + Chairs) & Exclusive Sala Google (75" Google TV + Chairs).
 */
export const OFFICE_STATIONS: Record<OfficeSubZone, StationSpec> = {
  fluig: {
    subZone: 'fluig',
    wireZone: 'desk',
    label: 'Sala Fluig CRM',
    center: new THREE.Vector3(-6.45, 0, -2.85),
    size: [4.3, 4.2],
    accentHex: 0x06b6d4,
    rugHex: 0x164e63,
    slots: [
      { pos: [-7.35, 0, -2.28], rotY: Math.PI },
      { pos: [-5.45, 0, -2.28], rotY: Math.PI },
      { pos: [-6.4, 0, -1.25], rotY: Math.PI }
    ]
  },
  google: {
    subZone: 'google',
    wireZone: 'desk',
    label: 'Sala Google',
    center: new THREE.Vector3(-6.45, 0, 2.55),
    size: [4.3, 4.5],
    accentHex: 0x4285f4,
    rugHex: 0x1e3a8a,
    slots: [
      { pos: [-6.23, 0, 1.65], rotY: -Math.PI * 0.5 },
      { pos: [-6.23, 0, 3.45], rotY: -Math.PI * 0.5 },
      { pos: [-5.15, 0, 2.55], rotY: -Math.PI * 0.5 }
    ]
  },
  bancada: {
    subZone: 'bancada',
    wireZone: 'desk',
    label: 'Bancadas TI',
    center: new THREE.Vector3(-1.75, 0, 2.55),
    size: [4.2, 4.5],
    accentHex: 0xf59e0b,
    rugHex: 0x2b5868,
    slots: [
      { pos: [-2.75, 0, 1.87], rotY: Math.PI },
      { pos: [-0.75, 0, 1.87], rotY: Math.PI },
      { pos: [-2.75, 0, 3.87], rotY: Math.PI },
      { pos: [-0.75, 0, 3.87], rotY: Math.PI }
    ]
  },
  warroom: {
    subZone: 'warroom',
    wireZone: 'warroom',
    label: 'War Room (Vidro)',
    center: new THREE.Vector3(-1.85, 0, -2.85),
    size: [3.9, 4.2],
    accentHex: 0xef4444,
    rugHex: 0x3b4259,
    slots: [
      { pos: [-2.5, 0, -1.92], rotY: Math.PI },
      { pos: [-1.2, 0, -1.92], rotY: Math.PI },
      { pos: [-2.5, 0, -3.78], rotY: 0 },
      { pos: [-1.2, 0, -3.78], rotY: 0 }
    ]
  },
  noc: {
    subZone: 'noc',
    wireZone: 'desk',
    label: 'Central NOC',
    center: new THREE.Vector3(2.15, 0, -2.95),
    size: [3.4, 4.0],
    accentHex: 0x38bdf8,
    rugHex: 0x1e3a5f,
    slots: [
      { pos: [1.5, 0, -2.35], rotY: Math.PI },
      { pos: [2.8, 0, -2.35], rotY: Math.PI },
      { pos: [2.15, 0, -1.45], rotY: Math.PI }
    ]
  },
  proxmox: {
    subZone: 'proxmox',
    wireZone: 'rack',
    label: 'Data Center Proxmox',
    center: new THREE.Vector3(6.4, 0, -2.85),
    size: [4.2, 4.2],
    accentHex: 0x14b8a6,
    rugHex: 0x0f172a,
    slots: [
      { pos: [5.3, 0, -2.35], rotY: Math.PI * 0.85 },
      { pos: [6.4, 0, -2.15], rotY: Math.PI },
      { pos: [7.5, 0, -2.35], rotY: -Math.PI * 0.85 }
    ]
  },
  lab: {
    subZone: 'lab',
    wireZone: 'rack',
    label: 'Lab Hardware',
    center: new THREE.Vector3(6.4, 0, 2.55),
    size: [4.2, 4.5],
    accentHex: 0xa855f7,
    rugHex: 0x2e2a4a,
    slots: [
      { pos: [5.45, 0, 1.9], rotY: Math.PI * 0.5 },
      { pos: [5.45, 0, 3.2], rotY: Math.PI * 0.5 },
      { pos: [6.4, 0, 1.05], rotY: 0 }
    ]
  },
  lounge: {
    subZone: 'lounge',
    wireZone: 'lounge',
    label: 'Café & Convivência',
    center: new THREE.Vector3(2.2, 0, 2.45),
    size: [3.3, 4.6],
    accentHex: 0x10b981,
    rugHex: 0x7c583c,
    slots: [
      { pos: [1.38, 0, 1.28], rotY: Math.PI * 0.5 },
      { pos: [3.02, 0, 1.28], rotY: -Math.PI * 0.5 },
      { pos: [1.38, 0, 2.22], rotY: Math.PI * 0.5 },
      { pos: [3.02, 0, 2.22], rotY: -Math.PI * 0.5 }
    ]
  }
};

export function resolveMemberSubZone(m: OfficeMemberDto): OfficeSubZone {
  const rawSub = m.mascot?.subZone;
  if (
    rawSub === 'bancada' ||
    rawSub === 'fluig' ||
    rawSub === 'google' ||
    rawSub === 'noc' ||
    rawSub === 'warroom' ||
    rawSub === 'proxmox' ||
    rawSub === 'lab' ||
    rawSub === 'lounge'
  ) {
    return rawSub;
  }
  // Automatic inference from colleague's activityText even if their client doesn't send subZone yet!
  const actLow = (m.activityText || '').toLowerCase();
  if (/\b(fluig|chamado|protocolo|classific)\b/.test(actLow)) {
    return 'fluig';
  }
  if (/\b(google|gmail|e-mail|email|drive|chat|agenda|planilha)\b/.test(actLow)) {
    return 'google';
  }
  switch (m.zone) {
    case 'warroom':
      return 'warroom';
    case 'rack':
      return 'proxmox';
    case 'lounge':
      return 'lounge';
    case 'desk':
    default:
      return 'bancada';
  }
}

export function resolveConfiguredHeroSpec(m: OfficeMemberDto): ConfiguredHero3dSpec {
  const mascot = (m.mascot ?? {}) as Record<string, unknown>;

  // 1. Resolve exact 3D Hero Class (DiefraHero heroClass OR colleague AGY Dot shape/preset!)
  let heroClass: AdventureHeroClass = 'knight';
  const rawHc = mascot.heroClass;
  const rawShape = String(mascot.shape ?? mascot.preset ?? '').toLowerCase();

  if (
    rawHc === 'knight' ||
    rawHc === 'mage' ||
    rawHc === 'rogue' ||
    rawHc === 'barbarian' ||
    rawHc === 'guardian_tech'
  ) {
    heroClass = rawHc;
  } else if (/alchemist|mage|wizard|sorcerer|witch|cleric|druid/.test(rawShape)) {
    heroClass = 'mage';
  } else if (/rogue|ranger|archer|assassin|ninja|scout|thief/.test(rawShape)) {
    heroClass = 'rogue';
  } else if (/barbarian|berserker|viking|brawler|orc|dwarf/.test(rawShape)) {
    heroClass = 'barbarian';
  } else if (/robot|bot|droid|mech|cyber|tech|orb/.test(rawShape)) {
    heroClass = 'guardian_tech';
  } else if (/knight|paladin|warrior|templar|guard\b/.test(rawShape)) {
    heroClass = 'knight';
  } else {
    switch (m.role) {
      case 'gerente':
        heroClass = 'mage';
        break;
      case 'suporte':
        heroClass = 'rogue';
        break;
      case 'estagiario':
        heroClass = 'barbarian';
        break;
      default:
        heroClass = 'knight';
    }
  }

  // 2. Resolve Weapon & Offhand Equipment
  const rawW = mascot.weaponStyle;
  let weaponStyle: AdventureWeaponStyle =
    rawW === 'signature' || rawW === 'heavy' || rawW === 'alt' || rawW === 'unarmed'
      ? rawW
      : /alchemist/.test(rawShape)
        ? 'alt' // Alchemist carries Wand + Open Spellbook!
        : 'signature';

  const rawAcc = String(mascot.accessory ?? '').toLowerCase();
  if (!rawW && rawAcc === 'unarmed') {
    weaponStyle = 'unarmed';
  }

  const rawO = mascot.offhandStyle;
  const offhandStyle: AdventureOffhandStyle =
    rawO === 'signature' || rawO === 'heavy' || rawO === 'none' ? rawO : 'signature';

  // 3. Resolve Helmet/Hat & Cape toggles
  const showHeadgear =
    typeof mascot.showHeadgear === 'boolean'
      ? mascot.showHeadgear
      : mascot.hat !== 'none';
  const showCape = typeof mascot.showCape === 'boolean' ? mascot.showCape : true;

  // 4. Resolve Exact Configured Armor/Robe/Robot Paint (armorTint first, then colleague color!)
  const rawArmorTint = typeof mascot.armorTint === 'string' ? mascot.armorTint.trim() : '';
  const rawMascotCol =
    (typeof mascot.color === 'string' && mascot.color) ||
    (typeof mascot.primaryColor === 'string' && mascot.primaryColor) ||
    '';

  let armorTint = 'original';
  if (rawArmorTint === 'original' || /^#[0-9a-f]{3,8}$/i.test(rawArmorTint)) {
    armorTint = rawArmorTint;
  } else if (/^#[0-9a-f]{3,8}$/i.test(rawMascotCol)) {
    armorTint = rawMascotCol;
  }

  // 5. Resolve Magical Rune Aura Color
  const rawAura = typeof mascot.auraColor === 'string' ? mascot.auraColor.trim() : '';
  let auraColor = '#38BDF8';
  if (rawAura === 'none' || /^#[0-9a-f]{3,8}$/i.test(rawAura)) {
    auraColor = rawAura;
  } else if (/^#[0-9a-f]{3,8}$/i.test(rawMascotCol)) {
    auraColor = rawMascotCol;
  } else {
    auraColor = ROLE_FALLBACK_COLORS[m.role] || '#38BDF8';
  }

  const companionName = String(mascot.agentName ?? mascot.name ?? '').trim();

  return {
    heroClass,
    weaponStyle,
    offhandStyle,
    showHeadgear,
    showCape,
    armorTint,
    auraColor,
    companionName
  };
}

function resolveMemberColor(m: OfficeMemberDto): string {
  const spec = resolveConfiguredHeroSpec(m);
  if (spec.armorTint !== 'original' && /^#[0-9a-f]{3,8}$/i.test(spec.armorTint)) {
    return spec.armorTint;
  }
  if (spec.auraColor !== 'none' && /^#[0-9a-f]{3,8}$/i.test(spec.auraColor)) {
    return spec.auraColor;
  }
  const c = m.mascot?.color || m.mascot?.primaryColor || m.mascot?.accentColor;
  if (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c)) {
    return c;
  }
  return ROLE_FALLBACK_COLORS[m.role] || '#0ea5e9';
}

export class IsometricOffice3dViewport {
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.OrthographicCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly gltfLoader = new GLTFLoader();
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorHitMeshes: Array<{ mesh: THREE.Mesh; subZone: OfficeSubZone }> = [];
  private readonly serverLeds: Array<{ mesh: THREE.Mesh; phase: number }> = [];
  private readonly avatars = new Map<string, LiveAvatarEntity>();
  private readonly hudLayer: HTMLDivElement;

  // Dynamic Live 75" Televisions in Sala Fluig CRM & Sala Google!
  private fluigTvCanvas!: HTMLCanvasElement;
  private fluigTvTex!: THREE.CanvasTexture;
  private googleTvCanvas!: HTMLCanvasElement;
  private googleTvTex!: THREE.CanvasTexture;
  private lastTvSignature = '';

  // Always render each agent's REAL configured 3D Hero model (Salão de Heróis / Mascot Config)!
  private avatarStyle: OfficeAvatarStyle = 'rpg';
  private width = 480;
  private height = 310;
  private zoomLevel = 1.02;
  private orbitAngle = Math.PI * 0.25;
  private orbitPitch = 0.6;
  private panOffset = new THREE.Vector3(-0.35, 0.45, 0.15);

  private isDragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;

  private myMemberId = 'analista.ti';
  private rafId = 0;
  private disposed = false;
  private readonly clock = new THREE.Clock();

  constructor(private readonly opts: IsometricOfficeOptions) {
    const rect = opts.container.getBoundingClientRect();
    this.width = Math.max(320, Math.round(rect.width || 480));
    this.height = Math.max(240, Math.round(rect.height || 310));

    const aspect = this.width / this.height;
    const frustum = 11.4;
    this.camera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.1,
      150
    );
    this.updateCameraTransform();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.width, this.height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x131b2e, 1);

    opts.container.innerHTML = '';
    opts.container.style.position = 'relative';
    opts.container.appendChild(this.renderer.domElement);

    this.hudLayer = document.createElement('div');
    this.hudLayer.className = 'iso-hud-layer';
    opts.container.appendChild(this.hudLayer);

    this.initLiveRoomTvTextures();
    this.setupCozyDioramaLighting();
    this.buildDioramaShellAndDecor();
    this.buildEightCorporateZones();
    this.bindInteractions();

    const ro = new ResizeObserver(() => this.handleResize());
    ro.observe(opts.container);

    this.animate();
  }

  private initLiveRoomTvTextures(): void {
    this.fluigTvCanvas = document.createElement('canvas');
    this.fluigTvCanvas.width = 640;
    this.fluigTvCanvas.height = 320;
    this.fluigTvTex = new THREE.CanvasTexture(this.fluigTvCanvas);
    this.fluigTvTex.colorSpace = THREE.SRGBColorSpace;

    this.googleTvCanvas = document.createElement('canvas');
    this.googleTvCanvas.width = 640;
    this.googleTvCanvas.height = 320;
    this.googleTvTex = new THREE.CanvasTexture(this.googleTvCanvas);
    this.googleTvTex.colorSpace = THREE.SRGBColorSpace;

    this.redrawLiveRoomTvs([]);
  }

  private redrawLiveRoomTvs(onlineMembers: OfficeMemberDto[]): void {
    let toClassify = 0;
    let inAttendance = 0;
    let paused = 0;
    let pendingReplies = 0;
    const fluigOps: string[] = [];
    const googleOps: string[] = [];

    for (const m of onlineMembers) {
      const acc = extractMemberAccounts(m);
      toClassify = Math.max(toClassify, acc.fluigToClassify);
      inAttendance = Math.max(inAttendance, acc.fluigInAttendance);
      paused = Math.max(paused, acc.fluigPaused);
      pendingReplies += acc.googlePendingReplies;

      const shortName = m.displayName.split(' ')[0] || m.id;
      if (acc.fluigAuth) {
        fluigOps.push(`${shortName}: ${acc.fluigUser} ✓`);
      } else {
        fluigOps.push(`${shortName}: pendente`);
      }

      if (acc.googleAuth) {
        const shortMail = acc.googleEmail.replace(/@diefra\.com\.br$/i, '@diefra');
        googleOps.push(`${shortName}: ${shortMail} ✓`);
      } else {
        googleOps.push(`${shortName}: pendente`);
      }
    }

    // 1. Paint Giant 75" FLUIG CRM TV (Kanban Board + Operator Transparency)
    {
      const ctx = this.fluigTvCanvas.getContext('2d')!;
      ctx.fillStyle = '#09101d';
      ctx.fillRect(0, 0, 640, 320);

      // Top Header Bar
      ctx.fillStyle = '#0e7490';
      ctx.fillRect(0, 0, 640, 48);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 22px "Segoe UI", sans-serif';
      ctx.fillText('FLUIG CRM · GESTÃO DE CHAMADOS', 18, 32);

      ctx.fillStyle = '#a5f3fc';
      ctx.font = '700 13px "Segoe UI", sans-serif';
      const opText = fluigOps.length > 0 ? fluigOps.join('  |  ') : 'Aguardando login Fluig';
      ctx.fillText(opText.slice(0, 58), 18, 68);

      // 3 Live Kanban Columns (Para Classificar / Em Atendimento / Pausados)
      const cols = [
        { title: 'PARA CLASSIFICAR', count: toClassify, x: 16, accent: '#f59e0b' },
        { title: 'EM ATENDIMENTO', count: inAttendance, x: 222, accent: '#38bdf8' },
        { title: 'PAUSADOS / FILA', count: paused, x: 428, accent: '#10b981' }
      ];
      for (const col of cols) {
        ctx.fillStyle = '#131f33';
        ctx.fillRect(col.x, 80, 194, 224);
        ctx.fillStyle = col.accent;
        ctx.fillRect(col.x, 80, 194, 7);

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '800 13px "Segoe UI", sans-serif';
        ctx.fillText(col.title, col.x + 10, 104);

        ctx.fillStyle = col.accent;
        ctx.font = '900 24px "Segoe UI", sans-serif';
        ctx.fillText(String(col.count), col.x + 158, 107);

        const cardsToDraw = Math.min(3, Math.max(1, col.count));
        for (let k = 0; k < cardsToDraw; k++) {
          ctx.fillStyle = col.count > 0 ? '#1e2f4d' : '#172338';
          ctx.fillRect(col.x + 10, 118 + k * 58, 174, 48);
          ctx.fillStyle = col.count > 0 ? col.accent : '#475569';
          ctx.fillRect(col.x + 10, 118 + k * 58, 4, 48);
          ctx.fillStyle = '#cbd5e1';
          ctx.fillRect(col.x + 22, 128 + k * 58, 110, 8);
          ctx.fillStyle = '#64748b';
          ctx.fillRect(col.x + 22, 144 + k * 58, 142, 7);
        }
      }
      this.fluigTvTex.needsUpdate = true;
    }

    // 2. Paint Giant 75" GOOGLE WORKSPACE TV (4-Color Bar + Gmail/Chat/Drive/Sheets + Accounts)
    {
      const ctx = this.googleTvCanvas.getContext('2d')!;
      ctx.fillStyle = '#0b1324';
      ctx.fillRect(0, 0, 640, 320);

      // Iconic 4-Color Google Stripe
      const gColors = ['#4285F4', '#EA4335', '#FBBC05', '#34A853'];
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = gColors[i];
        ctx.fillRect(i * 160, 0, 160, 10);
      }

      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 22px "Segoe UI", sans-serif';
      ctx.fillText('SALA GOOGLE WORKSPACE · CONTAS & ROTINAS', 18, 40);

      ctx.fillStyle = '#93c5fd';
      ctx.font = '700 13px "Segoe UI", sans-serif';
      const gText = googleOps.length > 0 ? googleOps.join('  |  ') : 'Aguardando conta Google';
      ctx.fillText(gText.slice(0, 58), 18, 66);

      const tiles = [
        {
          title: 'GMAIL & GOOGLE CHAT',
          sub: `${pendingReplies} pendência(s) / notificações`,
          x: 18,
          y: 82,
          c: '#EA4335'
        },
        {
          title: 'GOOGLE DRIVE (OBRAS)',
          sub: 'Liberação automática ACL',
          x: 326,
          y: 82,
          c: '#4285F4'
        },
        {
          title: 'SHEETS (NFs & LICENÇAS)',
          sub: 'Controle TI Infra ao vivo',
          x: 18,
          y: 198,
          c: '#34A853'
        },
        {
          title: 'ADMIN DIRECTORY',
          sub: 'Onboarding & Safety Gate',
          x: 326,
          y: 198,
          c: '#FBBC05'
        }
      ];

      for (const t of tiles) {
        ctx.fillStyle = '#152238';
        ctx.fillRect(t.x, t.y, 296, 102);
        ctx.fillStyle = t.c;
        ctx.fillRect(t.x, t.y, 8, 102);

        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 16px "Segoe UI", sans-serif';
        ctx.fillText(t.title, t.x + 20, t.y + 38);

        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 14px "Segoe UI", sans-serif';
        ctx.fillText(t.sub, t.x + 20, t.y + 68);
      }

      this.googleTvTex.needsUpdate = true;
    }
  }

  public getAvatarStyle(): OfficeAvatarStyle {
    return this.avatarStyle;
  }

  public setAvatarStyle(style: OfficeAvatarStyle): void {
    if (this.avatarStyle === style) return;
    this.avatarStyle = style;
    for (const ent of this.avatars.values()) {
      ent.style = style;
      this.applyEntityStyleVisibility(ent);
      if (style === 'rpg' && !ent.glbModel) {
        this.loadAvatarGlb(ent, ent.heroSpec);
      }
    }
  }

  private applyEntityStyleVisibility(ent: LiveAvatarEntity): void {
    if (ent.style === 'corporate') {
      ent.corporateGroup.visible = true;
      if (ent.glbModel) ent.glbModel.visible = false;
    } else {
      ent.corporateGroup.visible = !ent.glbModel;
      if (ent.glbModel) ent.glbModel.visible = true;
    }
  }

  private setupCozyDioramaLighting(): void {
    const hemi = new THREE.HemisphereLight(0xfff7ed, 0x334155, 1.2);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1d6, 1.95);
    sun.position.set(11, 18, 9.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 48;
    sun.shadow.camera.left = -13.5;
    sun.shadow.camera.right = 13.5;
    sun.shadow.camera.top = 12;
    sun.shadow.camera.bottom = -12;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x93c5fd, 0.6);
    fill.position.set(-13, 10, 10);
    this.scene.add(fill);

    const fluigGlow = new THREE.PointLight(0x22d3ee, 0.72, 8.5, 1.6);
    fluigGlow.position.set(-6.45, 2.7, -3.2);
    this.scene.add(fluigGlow);

    const googleGlow = new THREE.PointLight(0x60a5fa, 0.72, 8.5, 1.6);
    googleGlow.position.set(-6.45, 2.7, 2.55);
    this.scene.add(googleGlow);

    const datacenterGlow = new THREE.PointLight(0x22d3ee, 0.75, 8.0, 1.8);
    datacenterGlow.position.set(6.4, 2.3, -3.1);
    this.scene.add(datacenterGlow);
  }

  private enableShadows(obj: THREE.Object3D, cast = true, receive = true): void {
    obj.traverse((child) => {
      const m = child as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = cast;
        m.receiveShadow = receive;
      }
    });
  }

  private createWoodParquetTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#d8b48a';
    ctx.fillRect(0, 0, 512, 512);

    const plankTones = ['#dfb98f', '#d3ab7e', '#e5c39c', '#cca274', '#dab387'];
    const rows = 16;
    const cols = 4;
    const rh = 512 / rows;
    const cw = 512 / cols;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * cw + offset;
        const y = r * rh;
        ctx.fillStyle = plankTones[(r * 3 + c + 10) % plankTones.length];
        ctx.fillRect(x + 1, y + 1, cw - 2, rh - 2);
        ctx.strokeStyle = 'rgba(92, 58, 28, 0.2)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, rh - 1);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4.5, 3);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createTechTileTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 256, 256);

    const step = 64;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#1e293b' : '#243247';
        ctx.fillRect(x * step + 2, y * step + 2, step - 4, step - 4);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x * step + 1, y * step + 1, step - 2, step - 2);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2.5, 4.5);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createRoomBadgeSignTexture(
    title: string,
    subtitle: string,
    accentHexStr: string
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 112;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 512, 112);
    ctx.strokeStyle = accentHexStr;
    ctx.lineWidth = 5;
    ctx.strokeRect(6, 6, 500, 100);

    ctx.fillStyle = accentHexStr;
    ctx.fillRect(20, 22, 12, 68);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 32px "Segoe UI", sans-serif';
    ctx.fillText(title, 46, 56);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 18px "Segoe UI", sans-serif';
    ctx.fillText(subtitle, 46, 86);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createScreenUiTexture(kind: 'code' | 'fluig' | 'noc' | 'warroom'): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 144;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 256, 144);

    if (kind === 'code') {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, 44, 144);
      const colors = ['#38bdf8', '#f59e0b', '#34d399', '#a78bfa', '#e2e8f0'];
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle = colors[i % colors.length];
        ctx.fillRect(54 + (i % 3) * 12, 16 + i * 13, 60 + ((i * 29) % 100), 6);
      }
    } else if (kind === 'fluig') {
      const cols = [
        { x: 12, c: '#f59e0b' },
        { x: 92, c: '#38bdf8' },
        { x: 172, c: '#22c55e' }
      ];
      for (const col of cols) {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(col.x, 14, 70, 118);
        ctx.fillStyle = col.c;
        ctx.fillRect(col.x, 14, 70, 8);
        for (let k = 0; k < 3; k++) {
          ctx.fillStyle = '#334155';
          ctx.fillRect(col.x + 6, 30 + k * 30, 58, 22);
        }
      }
    } else if (kind === 'noc') {
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(14, 108);
      ctx.lineTo(58, 76);
      ctx.lineTo(102, 92);
      ctx.lineTo(152, 42);
      ctx.lineTo(198, 58);
      ctx.lineTo(242, 26);
      ctx.stroke();

      ctx.fillStyle = '#38bdf8';
      for (let b = 0; b < 7; b++) {
        const bh = 22 + ((b * 19) % 45);
        ctx.fillRect(18 + b * 32, 132 - bh, 20, bh);
      }
    } else {
      ctx.fillStyle = '#f97316';
      ctx.fillRect(16, 16, 224, 18);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(16, 46, 104, 78);
      ctx.fillStyle = '#10b981';
      ctx.fillRect(132, 46, 108, 36);
      ctx.fillStyle = '#eab308';
      ctx.fillRect(132, 90, 108, 34);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildDioramaShellAndDecor(): void {
    const arch = new THREE.Group();

    // 1. Expanded 2-Tier Sculpted Diorama Plinth (18.6m x 11.8m)
    const lowerPlinth = new THREE.Mesh(
      new RoundedBoxGeometry(18.6, 0.58, 11.8, 4, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82 })
    );
    lowerPlinth.position.set(0, -0.35, 0);
    lowerPlinth.receiveShadow = true;
    arch.add(lowerPlinth);

    const upperTrim = new THREE.Mesh(
      new RoundedBoxGeometry(18.2, 0.14, 11.4, 4, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xe7dccb, roughness: 0.65 })
    );
    upperTrim.position.set(0, -0.06, 0);
    upperTrim.receiveShadow = true;
    arch.add(upperTrim);

    // 2. Warm Honey-Oak Parquet Floor (Left Rooms + Center Open Office)
    const oakFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(13.1, 11.0),
      new THREE.MeshStandardMaterial({
        map: this.createWoodParquetTexture(),
        roughness: 0.62,
        metalness: 0.04
      })
    );
    oakFloor.rotation.x = -Math.PI / 2;
    oakFloor.position.set(-2.35, 0.012, 0.05);
    oakFloor.receiveShadow = true;
    arch.add(oakFloor);

    // 3. Raised Dark Tech Tile Floor (Proxmox & Hardware Lab Right Wing)
    const techFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(4.65, 11.0),
      new THREE.MeshStandardMaterial({
        map: this.createTechTileTexture(),
        roughness: 0.48,
        metalness: 0.18
      })
    );
    techFloor.rotation.x = -Math.PI / 2;
    techFloor.position.set(6.55, 0.015, 0.05);
    techFloor.receiveShadow = true;
    arch.add(techFloor);

    // 4. Cutaway Back-Left Wall (X = -8.9)
    const leftWall = new THREE.Mesh(
      new RoundedBoxGeometry(0.32, 3.85, 11.3, 3, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x245563, roughness: 0.74 })
    );
    leftWall.position.set(-8.9, 1.9, 0);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;
    arch.add(leftWall);

    // 5. Cutaway Back Wall (Z = -5.5) with Panoramic Windows over War Room & NOC
    const backWallLower = new THREE.Mesh(
      new RoundedBoxGeometry(18.0, 1.12, 0.32, 3, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xc66f4d, roughness: 0.74 })
    );
    backWallLower.position.set(0.05, 0.56, -5.5);
    backWallLower.castShadow = true;
    backWallLower.receiveShadow = true;
    arch.add(backWallLower);

    const backWallUpper = new THREE.Mesh(
      new RoundedBoxGeometry(18.0, 0.62, 0.32, 3, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xc66f4d, roughness: 0.74 })
    );
    backWallUpper.position.set(0.05, 3.52, -5.5);
    arch.add(backWallUpper);

    // Solid Dark Acoustic Wall behind Sala Fluig TV (Left Back) & Proxmox Racks (Right Back)
    const fluigBackWall = new THREE.Mesh(
      new RoundedBoxGeometry(4.65, 2.2, 0.28, 2, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x163c4b, roughness: 0.68 })
    );
    fluigBackWall.position.set(-6.5, 2.18, -5.5);
    arch.add(fluigBackWall);

    const dcBackWall = new THREE.Mesh(
      new RoundedBoxGeometry(4.6, 2.2, 0.28, 2, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65 })
    );
    dcBackWall.position.set(6.55, 2.18, -5.5);
    arch.add(dcBackWall);

    // Crittall Black-Mullion Panoramic Windows in Center Back (behind War Room & NOC)
    const mullionMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 });
    for (const wx of [-1.85, 2.15]) {
      const skyPane = new THREE.Mesh(
        new THREE.BoxGeometry(3.55, 2.05, 0.06),
        new THREE.MeshStandardMaterial({
          color: 0xe0f2fe,
          emissive: 0x7dd3fc,
          emissiveIntensity: 0.38,
          transparent: true,
          opacity: 0.72,
          roughness: 0.15
        })
      );
      skyPane.position.set(wx, 2.18, -5.5);
      arch.add(skyPane);

      for (const mx of [-0.9, 0, 0.9]) {
        const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.05, 0.1), mullionMat);
        vBar.position.set(wx + mx, 2.18, -5.5);
        arch.add(vBar);
      }
    }

    // DIEFRA Corporate Header Sign above Center Panoramic Windows
    const corpSign = new THREE.Mesh(
      new RoundedBoxGeometry(3.9, 0.56, 0.12, 2, 0.03),
      new THREE.MeshBasicMaterial({
        map: this.createRoomBadgeSignTexture(
          'DIEFRA · T.I INFRA',
          'ESCRITÓRIO COMPARTILHADO DE AGENTES',
          '#bad405'
        )
      })
    );
    corpSign.position.set(0.15, 3.52, -5.32);
    arch.add(corpSign);

    // Cozy Pendant Lamps & Potted Plants
    for (const [lx, lz] of [
      [-1.75, 2.55],
      [2.2, 1.95],
      [-6.45, -2.65],
      [-6.45, 2.55]
    ]) {
      arch.add(this.buildPendantLamp(lx, lz));
    }

    for (const [px, pz, scale] of [
      [-8.3, 4.95, 1.02],
      [-4.1, 4.95, 0.92],
      [0.35, 4.95, 0.98],
      [4.15, 4.95, 0.95],
      [8.3, 4.95, 0.95]
    ]) {
      arch.add(this.buildSculptedPlant(px, pz, scale));
    }

    this.scene.add(arch);
  }

  private buildPendantLamp(x: number, z: number): THREE.Group {
    const g = new THREE.Group();
    const cord = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.95, 8),
      new THREE.MeshStandardMaterial({ color: 0x1e293b })
    );
    cord.position.y = 3.55;
    g.add(cord);

    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.24, 20, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.4,
        side: THREE.DoubleSide
      })
    );
    shade.position.y = 3.02;
    g.add(shade);

    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    bulb.position.y = 2.94;
    g.add(bulb);

    g.position.set(x, 0, z);
    return g;
  }

  private buildSculptedPlant(x: number, z: number, scale = 1): THREE.Group {
    const g = new THREE.Group();
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.21, 0.42, 18),
      new THREE.MeshStandardMaterial({ color: 0xc26d4a, roughness: 0.72 })
    );
    pot.position.y = 0.21;
    pot.castShadow = true;
    pot.receiveShadow = true;
    g.add(pot);

    const leafColors = [0x15803d, 0x16a34a, 0x22c55e];
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2 + 0.3;
      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(0.2, 12, 10),
        new THREE.MeshStandardMaterial({
          color: leafColors[i % leafColors.length],
          roughness: 0.52
        })
      );
      leaf.scale.set(0.75, 1.85, 0.35);
      leaf.position.set(Math.cos(ang) * 0.16, 0.68 + (i % 2) * 0.14, Math.sin(ang) * 0.16);
      leaf.rotation.y = -ang;
      leaf.rotation.z = 0.38;
      leaf.castShadow = true;
      g.add(leaf);
    }

    g.position.set(x, 0, z);
    g.scale.setScalar(scale);
    return g;
  }

  private buildSwivelChair(
    x: number,
    z: number,
    rotY: number,
    fabricHex = 0x2563eb
  ): THREE.Group {
    const chair = new THREE.Group();
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.4
    });
    const fabricMat = new THREE.MeshStandardMaterial({ color: fabricHex, roughness: 0.68 });
    const creamTrim = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.55 });

    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const leg = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.04, 0.26, 2, 0.015), darkMetal);
      leg.position.set(Math.sin(a) * 0.12, 0.05, Math.cos(a) * 0.12);
      leg.rotation.y = a;
      chair.add(leg);
    }

    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.34, 10), darkMetal);
    piston.position.y = 0.22;
    chair.add(piston);

    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.09, 0.44, 3, 0.035), fabricMat);
    seat.position.y = 0.42;
    chair.add(seat);

    const backrest = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.46, 0.08, 3, 0.035), fabricMat);
    backrest.position.set(0, 0.68, 0.19);
    backrest.rotation.x = 0.08;
    chair.add(backrest);

    for (const side of [-0.24, 0.24]) {
      const arm = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.18, 0.28, 2, 0.02), creamTrim);
      arm.position.set(side, 0.54, 0.04);
      chair.add(arm);
    }

    this.enableShadows(chair, true, true);
    chair.position.set(x, 0, z);
    chair.rotation.y = rotY;
    return chair;
  }

  private buildModernWorkstation(
    x: number,
    z: number,
    uiKind: 'code' | 'fluig',
    chairHex: number,
    rotY = 0,
    topColorHex = 0xe2ab74
  ): THREE.Group {
    const g = new THREE.Group();
    const oakMat = new THREE.MeshStandardMaterial({ color: topColorHex, roughness: 0.55 });
    const cabinetMat = new THREE.MeshStandardMaterial({ color: 0xc98d55, roughness: 0.68 });
    const matteBlack = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42 });

    const top = new THREE.Mesh(new RoundedBoxGeometry(1.46, 0.08, 0.78, 3, 0.03), oakMat);
    top.position.y = 0.74;
    g.add(top);

    const pedestal = new THREE.Mesh(
      new RoundedBoxGeometry(0.38, 0.68, 0.7, 3, 0.03),
      cabinetMat
    );
    pedestal.position.set(0.48, 0.35, 0);
    g.add(pedestal);

    const leg = new THREE.Mesh(new RoundedBoxGeometry(0.07, 0.7, 0.7, 2, 0.02), matteBlack);
    leg.position.set(-0.62, 0.35, 0);
    g.add(leg);

    const kb = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.025, 0.13, 2, 0.01), matteBlack);
    kb.position.set(-0.12, 0.8, 0.14);
    g.add(kb);

    const screenTex = this.createScreenUiTexture(uiKind);
    for (const [mx, rot] of [
      [-0.31, 0.08],
      [0.23, -0.08]
    ] as const) {
      const monGroup = new THREE.Group();
      monGroup.position.set(mx, 1.02, -0.17);
      monGroup.rotation.y = rot;

      const bezel = new THREE.Mesh(
        new RoundedBoxGeometry(0.5, 0.32, 0.035, 2, 0.015),
        matteBlack
      );
      monGroup.add(bezel);

      const lcd = new THREE.Mesh(
        new THREE.PlaneGeometry(0.45, 0.27),
        new THREE.MeshBasicMaterial({ map: screenTex })
      );
      lcd.position.z = 0.02;
      monGroup.add(lcd);

      g.add(monGroup);
    }

    // Swivel chair aligned at local z = +0.62
    g.add(this.buildSwivelChair(0, 0.62, 0, chairHex));

    this.enableShadows(g, true, true);
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    return g;
  }

  private buildEightCorporateZones(): void {
    // 0. Clickable Plush Rugs for all 8 Zones
    for (const spec of Object.values(OFFICE_STATIONS)) {
      const rug = new THREE.Mesh(
        new RoundedBoxGeometry(spec.size[0], 0.03, spec.size[1], 3, 0.015),
        new THREE.MeshStandardMaterial({
          color: spec.rugHex,
          roughness: 0.92,
          metalness: 0.02
        })
      );
      rug.position.set(spec.center.x, 0.02, spec.center.z);
      rug.receiveShadow = true;
      this.scene.add(rug);
      this.floorHitMeshes.push({ mesh: rug, subZone: spec.subZone });

      const border = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.PlaneGeometry(spec.size[0] - 0.08, spec.size[1] - 0.08)),
        new THREE.LineBasicMaterial({ color: spec.accentHex, transparent: true, opacity: 0.55 })
      );
      border.rotation.x = -Math.PI / 2;
      border.position.set(spec.center.x, 0.04, spec.center.z);
      this.scene.add(border);
    }

    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.2,
      roughness: 0.1,
      metalness: 0.15
    });
    const darkFrameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 });

    // =========================================================================
    // 1. SALA EXCLUSIVA FLUIG CRM (Back-Left: Giant 75" Fluig Kanban TV + Chairs)
    // =========================================================================
    const fluigRoom = new THREE.Group();

    // Giant 75" Wall-Mounted Fluig CRM TV on Back Wall facing +Z!
    const fluigTvFrame = new THREE.Mesh(
      new RoundedBoxGeometry(3.35, 1.65, 0.1, 3, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.3 })
    );
    fluigTvFrame.position.set(-6.45, 2.02, -5.28);
    fluigRoom.add(fluigTvFrame);

    const fluigTvScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(3.18, 1.5),
      new THREE.MeshBasicMaterial({ map: this.fluigTvTex })
    );
    fluigTvScreen.position.set(-6.45, 2.02, -5.22);
    fluigRoom.add(fluigTvScreen);

    // 2 Dedicated Fluig CRM Desks + Teal Ergonomic Chairs facing the Fluig TV!
    fluigRoom.add(this.buildModernWorkstation(-7.35, -2.9, 'fluig', 0x0891b2, 0));
    fluigRoom.add(this.buildModernWorkstation(-5.45, -2.9, 'fluig', 0x06b6d4, 0));

    // Acoustic Glass Partition & Header Sign for Sala Fluig
    const fluigSideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.45, 4.2), glassMat);
    fluigSideGlass.position.set(-4.22, 1.23, -2.85);
    fluigRoom.add(fluigSideGlass);

    const fluigFrontGlass = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.45, 0.06), glassMat);
    fluigFrontGlass.position.set(-7.45, 1.23, -0.72);
    fluigRoom.add(fluigFrontGlass);

    const fluigBeam = new THREE.Mesh(
      new THREE.BoxGeometry(4.45, 0.09, 0.1),
      new THREE.MeshStandardMaterial({ color: 0x06b6d4 })
    );
    fluigBeam.position.set(-6.45, 2.48, -0.72);
    fluigRoom.add(fluigBeam);

    const fluigHeaderSign = new THREE.Mesh(
      new RoundedBoxGeometry(2.3, 0.44, 0.08, 2, 0.02),
      new THREE.MeshBasicMaterial({
        map: this.createRoomBadgeSignTexture('SALA FLUIG CRM', 'TRIAGEM & CHAMADOS', '#06b6d4')
      })
    );
    fluigHeaderSign.position.set(-6.45, 2.74, -0.72);
    fluigRoom.add(fluigHeaderSign);

    this.scene.add(fluigRoom);

    // =========================================================================
    // 2. SALA EXCLUSIVA GOOGLE WORKSPACE (Front-Left: 75" Google TV + 4-Color Bar + Chairs)
    // =========================================================================
    const googleRoom = new THREE.Group();

    // Giant 75" Wall-Mounted Google Workspace TV on Left Wall (X = -8.68) facing +X!
    const googleTvFrame = new THREE.Mesh(
      new RoundedBoxGeometry(0.1, 1.65, 3.35, 3, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.3 })
    );
    googleTvFrame.position.set(-8.68, 2.02, 2.55);
    googleRoom.add(googleTvFrame);

    const googleTvScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(3.18, 1.5),
      new THREE.MeshBasicMaterial({ map: this.googleTvTex })
    );
    googleTvScreen.rotation.y = Math.PI / 2;
    googleTvScreen.position.set(-8.62, 2.02, 2.55);
    googleRoom.add(googleTvScreen);

    // 2 Clean White-Top Google Workstations + Google-Blue Swivel Chairs facing the Google TV (-X)!
    // rotY = Math.PI / 2 puts monitors on -X side and swivel chair at x + 0.62 (-6.85 + 0.62 = -6.23, exact slot!)
    googleRoom.add(
      this.buildModernWorkstation(-6.85, 1.65, 'code', 0x4285f4, Math.PI * 0.5, 0xf8fafc)
    );
    googleRoom.add(
      this.buildModernWorkstation(-6.85, 3.45, 'code', 0x34a853, Math.PI * 0.5, 0xf8fafc)
    );

    // Glass Partition separating Sala Google from Bancadas TI + 4-Color Google Crown!
    const googleSideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.45, 3.3), glassMat);
    googleSideGlass.position.set(-4.22, 1.23, 3.15);
    googleRoom.add(googleSideGlass);

    const gCrownColors = [0x4285f4, 0xea4335, 0xfbbc05, 0x34a853];
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 1.1),
        new THREE.MeshBasicMaterial({ color: gCrownColors[i] })
      );
      seg.position.set(-4.22, 2.48, 0.95 + i * 1.1);
      googleRoom.add(seg);
    }

    const googleHeaderSign = new THREE.Mesh(
      new RoundedBoxGeometry(0.08, 0.44, 2.4, 2, 0.02),
      new THREE.MeshBasicMaterial({
        map: this.createRoomBadgeSignTexture(
          'SALA GOOGLE',
          'GMAIL · CHAT · DRIVES',
          '#4285f4'
        )
      })
    );
    googleHeaderSign.position.set(-4.22, 2.76, 2.55);
    googleRoom.add(googleHeaderSign);

    this.scene.add(googleRoom);

    // =========================================================================
    // 3. BANCADAS TI (Center-Front: 4 Open-Plan Tech Desks + Swivel Chairs)
    // =========================================================================
    this.scene.add(this.buildModernWorkstation(-2.75, 1.25, 'code', 0x2563eb));
    this.scene.add(this.buildModernWorkstation(-0.75, 1.25, 'fluig', 0x0ea5e9));
    this.scene.add(this.buildModernWorkstation(-2.75, 3.25, 'fluig', 0xf97316));
    this.scene.add(this.buildModernWorkstation(-0.75, 3.25, 'code', 0x10b981));

    // =========================================================================
    // 4. WAR ROOM DE VIDRO (Center-Back-Left: Conference Table + 4 Red Chairs)
    // =========================================================================
    const wrGlassSide = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.4, 4.1), glassMat);
    wrGlassSide.position.set(0.18, 1.2, -2.85);
    this.scene.add(wrGlassSide);

    const wrRail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 4.15), darkFrameMat);
    wrRail.position.set(0.18, 2.42, -2.85);
    this.scene.add(wrRail);

    const confGroup = new THREE.Group();
    const confTop = new THREE.Mesh(
      new RoundedBoxGeometry(2.05, 0.09, 1.15, 4, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x7c4a2d, roughness: 0.48 })
    );
    confTop.position.y = 0.74;
    confGroup.add(confTop);

    const confBase = new THREE.Mesh(
      new RoundedBoxGeometry(1.18, 0.68, 0.52, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
    );
    confBase.position.y = 0.35;
    confGroup.add(confBase);

    const confScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.46),
      new THREE.MeshBasicMaterial({ map: this.createScreenUiTexture('warroom') })
    );
    confScreen.rotation.x = -Math.PI / 2;
    confScreen.position.y = 0.79;
    confGroup.add(confScreen);

    this.enableShadows(confGroup, true, true);
    confGroup.position.set(-1.85, 0, -2.85);
    this.scene.add(confGroup);

    this.scene.add(this.buildSwivelChair(-2.5, -1.92, 0, 0xdc2626));
    this.scene.add(this.buildSwivelChair(-1.2, -1.92, 0, 0xdc2626));
    this.scene.add(this.buildSwivelChair(-2.5, -3.78, Math.PI, 0xdc2626));
    this.scene.add(this.buildSwivelChair(-1.2, -3.78, Math.PI, 0xdc2626));

    // =========================================================================
    // 5. CENTRAL NOC (Center-Back-Right: Command Desk + Triple NOC Monitors)
    // =========================================================================
    const nocGroup = new THREE.Group();
    const nocTop = new THREE.Mesh(
      new RoundedBoxGeometry(2.4, 0.09, 0.82, 3, 0.035),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45 })
    );
    nocTop.position.set(2.15, 0.75, -3.55);
    nocGroup.add(nocTop);

    const nocBase = new THREE.Mesh(
      new RoundedBoxGeometry(2.1, 0.7, 0.62, 3, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 })
    );
    nocBase.position.set(2.15, 0.35, -3.55);
    nocGroup.add(nocBase);

    const nocTex = this.createScreenUiTexture('noc');
    for (const nx of [1.25, 2.15, 3.05]) {
      const panel = new THREE.Mesh(
        new RoundedBoxGeometry(0.84, 0.54, 0.06, 2, 0.02),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35 })
      );
      panel.position.set(nx, 1.5, -5.22);
      nocGroup.add(panel);

      const scr = new THREE.Mesh(
        new THREE.PlaneGeometry(0.76, 0.46),
        new THREE.MeshBasicMaterial({ map: nocTex })
      );
      scr.position.set(nx, 1.5, -5.18);
      nocGroup.add(scr);
    }
    this.enableShadows(nocGroup, true, true);
    this.scene.add(nocGroup);

    // =========================================================================
    // 6. DATA CENTER PROXMOX (Right-Back: 3 Enterprise 42U Server Racks)
    // =========================================================================
    for (let r = 0; r < 3; r++) {
      const rx = 5.3 + r * 1.1;
      const rackGroup = new THREE.Group();

      const chassis = new THREE.Mesh(
        new RoundedBoxGeometry(0.86, 2.55, 0.9, 3, 0.04),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.38, metalness: 0.55 })
      );
      chassis.position.y = 1.275;
      chassis.castShadow = true;
      chassis.receiveShadow = true;
      rackGroup.add(chassis);

      for (let b = 0; b < 6; b++) {
        const by = 0.42 + b * 0.34;
        const led = new THREE.Mesh(
          new THREE.BoxGeometry(0.54, 0.055, 0.03),
          new THREE.MeshBasicMaterial({
            color: b % 3 === 0 ? 0x22c55e : b % 3 === 1 ? 0x38bdf8 : 0xf59e0b
          })
        );
        led.position.set(0, by, 0.46);
        rackGroup.add(led);
        this.serverLeds.push({ mesh: led, phase: r * 1.9 + b * 1.1 });
      }

      rackGroup.position.set(rx, 0, -4.25);
      this.scene.add(rackGroup);
    }

    // =========================================================================
    // 7. LAB HARDWARE (Right-Front: ESD Workbench + Open Notebooks + Parts Bins)
    // =========================================================================
    const labGroup = new THREE.Group();
    const benchTop = new THREE.Mesh(
      new RoundedBoxGeometry(1.12, 0.09, 2.8, 3, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xd9a066, roughness: 0.58 })
    );
    benchTop.position.set(6.75, 0.78, 2.55);
    labGroup.add(benchTop);

    const benchLegs = new THREE.Mesh(
      new RoundedBoxGeometry(0.96, 0.74, 2.6, 3, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
    );
    benchLegs.position.set(6.75, 0.37, 2.55);
    labGroup.add(benchLegs);

    const esdMat = new THREE.Mesh(
      new RoundedBoxGeometry(0.72, 0.02, 1.85, 2, 0.01),
      new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.75 })
    );
    esdMat.position.set(6.62, 0.83, 2.55);
    labGroup.add(esdMat);

    for (const lz of [1.95, 3.1]) {
      const nbBase = new THREE.Mesh(
        new RoundedBoxGeometry(0.38, 0.03, 0.48, 2, 0.01),
        new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.6, roughness: 0.35 })
      );
      nbBase.position.set(6.58, 0.855, lz);
      labGroup.add(nbBase);
    }

    const partsRack = new THREE.Mesh(
      new RoundedBoxGeometry(0.5, 1.85, 2.1, 2, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 })
    );
    partsRack.position.set(8.2, 0.925, 2.55);
    labGroup.add(partsRack);

    const binColors = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const bin = new THREE.Mesh(
          new RoundedBoxGeometry(0.36, 0.24, 0.45, 2, 0.02),
          new THREE.MeshStandardMaterial({ color: binColors[(row + col) % binColors.length] })
        );
        bin.position.set(8.08, 0.45 + row * 0.55, 1.95 + col * 0.6);
        labGroup.add(bin);
      }
    }

    this.enableShadows(labGroup, true, true);
    this.scene.add(labGroup);

    // =========================================================================
    // 8. CAFÉ & CONVIVÊNCIA (Center-Front-Right: Bistro Table + Stools + Espresso)
    // =========================================================================
    const loungeGroup = new THREE.Group();

    const bistroTop = new THREE.Mesh(
      new RoundedBoxGeometry(1.32, 0.08, 1.88, 4, 0.035),
      new THREE.MeshStandardMaterial({ color: 0xeab676, roughness: 0.55 })
    );
    bistroTop.position.set(2.2, 0.74, 1.75);
    loungeGroup.add(bistroTop);

    for (const [lx, lz] of [
      [1.65, 0.95],
      [2.75, 0.95],
      [1.65, 2.55],
      [2.75, 2.55]
    ]) {
      const leg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.035, 0.72, 10),
        new THREE.MeshStandardMaterial({ color: 0xc89664, roughness: 0.65 })
      );
      leg.position.set(lx, 0.36, lz);
      loungeGroup.add(leg);
    }

    const stoolDefs: Array<[number, number, number]> = [
      [1.38, 1.28, 0x0ea5e9],
      [1.38, 2.22, 0xf97316],
      [3.02, 1.28, 0x10b981],
      [3.02, 2.22, 0xfacc15]
    ];
    for (const [sx, sz, col] of stoolDefs) {
      const cushion = new THREE.Mesh(
        new THREE.CylinderGeometry(0.21, 0.21, 0.1, 18),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.65 })
      );
      cushion.position.set(sx, 0.44, sz);
      loungeGroup.add(cushion);

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.18, 0.4, 14),
        new THREE.MeshStandardMaterial({ color: 0xd9a066, roughness: 0.7 })
      );
      base.position.set(sx, 0.2, sz);
      loungeGroup.add(base);
    }

    const coffeeBar = new THREE.Mesh(
      new RoundedBoxGeometry(1.6, 0.86, 0.6, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 })
    );
    coffeeBar.position.set(2.2, 0.43, 4.25);
    loungeGroup.add(coffeeBar);

    const espresso = new THREE.Mesh(
      new RoundedBoxGeometry(0.46, 0.42, 0.36, 3, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.75, roughness: 0.25 })
    );
    espresso.position.set(1.95, 1.08, 4.25);
    loungeGroup.add(espresso);

    this.enableShadows(loungeGroup, true, true);
    this.scene.add(loungeGroup);
  }

  private buildCorporateAvatar3d(
    member: OfficeMemberDto,
    colorHex: string
  ): { group: THREE.Group; rig: CorporateRigParts } {
    const group = new THREE.Group();
    group.userData.memberId = member.id;

    const h = hashString(member.id || member.displayName);
    const skinHex = SKIN_TONES[h % SKIN_TONES.length];
    const hairHex = HAIR_TONES[(h >> 3) % HAIR_TONES.length];
    const hairStyle = h % 3;

    const skinMat = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.58 });
    const hairMat = new THREE.MeshStandardMaterial({ color: hairHex, roughness: 0.68 });
    const torsoMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: 0.52
    });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35 });
    const badgeMat = new THREE.MeshStandardMaterial({
      color: 0xbad405,
      emissive: 0xbad405,
      emissiveIntensity: 0.22,
      roughness: 0.4
    });

    const bodyGroup = new THREE.Group();
    group.add(bodyGroup);

    const makeLeg = (xOffset: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(xOffset, 0.46, 0);

      const leg = new THREE.Mesh(
        new RoundedBoxGeometry(0.17, 0.38, 0.19, 3, 0.045),
        pantsMat
      );
      leg.position.y = -0.17;
      pivot.add(leg);

      const sneaker = new THREE.Mesh(
        new RoundedBoxGeometry(0.18, 0.11, 0.26, 3, 0.035),
        shoeMat
      );
      sneaker.position.set(0, -0.39, 0.035);
      pivot.add(sneaker);

      return pivot;
    };

    const leftLegPivot = makeLeg(-0.12);
    const rightLegPivot = makeLeg(0.12);
    bodyGroup.add(leftLegPivot, rightLegPivot);

    const torso = new THREE.Mesh(
      new RoundedBoxGeometry(0.5, 0.52, 0.32, 4, 0.08),
      torsoMat
    );
    torso.position.y = 0.72;
    bodyGroup.add(torso);

    const collar = new THREE.Mesh(
      new RoundedBoxGeometry(0.22, 0.12, 0.33, 2, 0.02),
      shoeMat
    );
    collar.position.set(0, 0.93, 0.01);
    bodyGroup.add(collar);

    const lanyard = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.18, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x0f172a })
    );
    lanyard.position.set(0.06, 0.84, 0.165);
    bodyGroup.add(lanyard);

    const badge = new THREE.Mesh(
      new RoundedBoxGeometry(0.12, 0.15, 0.025, 2, 0.01),
      badgeMat
    );
    badge.position.set(0.06, 0.71, 0.172);
    bodyGroup.add(badge);

    const makeArm = (xOffset: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(xOffset, 0.9, 0);

      const sleeve = new THREE.Mesh(
        new RoundedBoxGeometry(0.15, 0.36, 0.16, 3, 0.045),
        torsoMat
      );
      sleeve.position.y = -0.15;
      pivot.add(sleeve);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), skinMat);
      hand.position.y = -0.35;
      pivot.add(hand);

      return pivot;
    };

    const leftArmPivot = makeArm(-0.33);
    const rightArmPivot = makeArm(0.33);
    bodyGroup.add(leftArmPivot, rightArmPivot);

    const coffeeProp = new THREE.Group();
    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.055, 0.13, 12),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.35 })
    );
    coffeeProp.add(cup);
    coffeeProp.position.set(0, -0.36, 0.1);
    coffeeProp.visible = false;
    rightArmPivot.add(coffeeProp);

    const tabletProp = new THREE.Group();
    const tabBody = new THREE.Mesh(
      new RoundedBoxGeometry(0.22, 0.03, 0.16, 2, 0.01),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.45
      })
    );
    tabletProp.add(tabBody);
    tabletProp.position.set(0.05, -0.35, 0.14);
    tabletProp.visible = false;
    leftArmPivot.add(tabletProp);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 1.02, 0);
    bodyGroup.add(headPivot);

    const head = new THREE.Mesh(
      new RoundedBoxGeometry(0.48, 0.44, 0.44, 5, 0.12),
      skinMat
    );
    head.position.y = 0.24;
    headPivot.add(head);

    for (const ex of [-0.25, 0.25]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), skinMat);
      ear.position.set(ex, 0.23, 0);
      headPivot.add(ear);
    }

    for (const ex of [-0.1, 0.1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), darkMat);
      eye.position.set(ex, 0.25, 0.215);
      headPivot.add(eye);

      const eyeSparkle = new THREE.Mesh(
        new THREE.SphereGeometry(0.013, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      eyeSparkle.position.set(ex + 0.012, 0.265, 0.245);
      headPivot.add(eyeSparkle);

      const brow = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.022, 0.02, 2, 0.008), hairMat);
      brow.position.set(ex, 0.32, 0.22);
      headPivot.add(brow);
    }

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), skinMat);
    nose.position.set(0, 0.21, 0.235);
    headPivot.add(nose);

    const hairTop = new THREE.Mesh(
      new RoundedBoxGeometry(0.52, 0.18, 0.48, 4, 0.07),
      hairMat
    );
    hairTop.position.set(0, 0.43, -0.01);
    headPivot.add(hairTop);

    const hairBack = new THREE.Mesh(
      new RoundedBoxGeometry(0.5, 0.34, 0.16, 4, 0.06),
      hairMat
    );
    hairBack.position.set(0, 0.28, -0.18);
    headPivot.add(hairBack);

    if (hairStyle === 0) {
      const fringe = new THREE.Mesh(
        new RoundedBoxGeometry(0.36, 0.11, 0.14, 3, 0.04),
        hairMat
      );
      fringe.position.set(0.06, 0.41, 0.2);
      fringe.rotation.z = -0.12;
      headPivot.add(fringe);
    } else if (hairStyle === 1) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), hairMat);
      puff.scale.set(1.3, 0.65, 1.0);
      puff.position.set(0, 0.5, 0.04);
      headPivot.add(puff);
    }

    if (member.role === 'infra' || member.role === 'suporte') {
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.265, 0.022, 8, 24, Math.PI),
        darkMat
      );
      band.position.set(0, 0.25, 0);
      headPivot.add(band);

      for (const cx of [-0.26, 0.26]) {
        const cupMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.07, 0.07, 0.05, 14),
          new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.3 })
        );
        cupMesh.rotation.z = Math.PI / 2;
        cupMesh.position.set(cx, 0.23, 0);
        headPivot.add(cupMesh);
      }

      const micBoom = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.18), darkMat);
      micBoom.position.set(-0.24, 0.17, 0.1);
      headPivot.add(micBoom);

      const micTip = new THREE.Mesh(
        new THREE.SphereGeometry(0.024, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0x22c55e })
      );
      micTip.position.set(-0.22, 0.17, 0.19);
      headPivot.add(micTip);
    }

    if (member.role === 'gerente' || h % 2 === 0) {
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25 });
      for (const gx of [-0.1, 0.1]) {
        const rim = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.08, 0.02, 2, 0.015), frameMat);
        rim.position.set(gx, 0.25, 0.232);
        headPivot.add(rim);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.018, 0.02), frameMat);
      bridge.position.set(0, 0.255, 0.235);
      headPivot.add(bridge);
    }

    group.traverse((child) => {
      child.userData.memberId = member.id;
      const m = child as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
      }
    });

    return {
      group,
      rig: {
        bodyGroup,
        headPivot,
        leftArmPivot,
        rightArmPivot,
        leftLegPivot,
        rightLegPivot,
        coffeeProp,
        tabletProp,
        torsoMat,
        badgeMat
      }
    };
  }

  private updateCameraTransform(): void {
    const dist = 28;
    const x = this.panOffset.x + Math.cos(this.orbitAngle) * Math.cos(this.orbitPitch) * dist;
    const y = this.panOffset.y + Math.sin(this.orbitPitch) * dist;
    const z = this.panOffset.z + Math.sin(this.orbitAngle) * Math.cos(this.orbitPitch) * dist;

    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.panOffset.x, 0.72, this.panOffset.z);
    this.camera.zoom = this.zoomLevel;
    this.camera.updateProjectionMatrix();
  }

  public resetCamera(): void {
    this.zoomLevel = 1.02;
    this.orbitAngle = Math.PI * 0.25;
    this.orbitPitch = 0.6;
    this.panOffset.set(-0.35, 0.45, 0.15);
    this.updateCameraTransform();
  }

  public handleResize(): void {
    if (this.disposed) return;
    const rect = this.opts.container.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width));
    const h = Math.max(220, Math.round(rect.height));
    if (w === this.width && h === this.height) return;

    this.width = w;
    this.height = h;
    const aspect = w / h;
    const frustum = 11.4;
    this.camera.left = (-frustum * aspect) / 2;
    this.camera.right = (frustum * aspect) / 2;
    this.camera.top = frustum / 2;
    this.camera.bottom = -frustum / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private bindInteractions(): void {
    const dom = this.renderer.domElement;
    dom.style.cursor = 'grab';

    dom.addEventListener('mousedown', (ev) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStartX = ev.clientX;
      this.dragStartY = ev.clientY;
      dom.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (ev) => {
      if (!this.isDragging) return;
      const dx = ev.clientX - this.dragStartX;
      const dy = ev.clientY - this.dragStartY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        this.dragMoved = true;
      }
      this.dragStartX = ev.clientX;
      this.dragStartY = ev.clientY;

      this.orbitAngle += dx * 0.0072;
      this.orbitPitch = Math.max(0.36, Math.min(1.02, this.orbitPitch + dy * 0.0052));
      this.updateCameraTransform();
    });

    window.addEventListener('mouseup', () => {
      if (this.isDragging) {
        this.isDragging = false;
        dom.style.cursor = 'grab';
      }
    });

    dom.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.1 : 0.91;
        this.zoomLevel = Math.max(0.66, Math.min(2.6, this.zoomLevel * factor));
        this.updateCameraTransform();
      },
      { passive: false }
    );

    dom.addEventListener('click', (ev) => {
      if (this.dragMoved) return;
      const rect = dom.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(ndc, this.camera);

      const avatarRoots = Array.from(this.avatars.values()).map((a) => a.root);
      const avatarHits = this.raycaster.intersectObjects(avatarRoots, true);
      if (avatarHits.length > 0) {
        let obj: THREE.Object3D | null = avatarHits[0].object;
        while (obj && !obj.userData?.memberId) {
          obj = obj.parent;
        }
        const hitId = obj?.userData?.memberId as string | undefined;
        if (hitId) {
          const ent = this.avatars.get(hitId);
          if (ent && this.opts.onClickMember) {
            this.opts.onClickMember(ent.member);
            return;
          }
        }
      }

      const hits = this.raycaster.intersectObjects(
        this.floorHitMeshes.map((f) => f.mesh),
        false
      );
      if (hits.length > 0) {
        const matched = this.floorHitMeshes.find((f) => f.mesh === hits[0].object);
        if (matched && this.opts.onSelectSubZone) {
          this.opts.onSelectSubZone(matched.subZone);
        }
      }
    });
  }

  public syncMembers(members: OfficeMemberDto[], myMemberId: string): void {
    this.myMemberId = myMemberId;
    const onlineMembers = members.filter((m) => m.online);
    const activeIds = new Set(onlineMembers.map((m) => m.id));

    for (const [id, ent] of this.avatars.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(ent.root);
        ent.labelEl.remove();
        this.avatars.delete(id);
      }
    }

    // Update the 75" Fluig CRM TV & Google Workspace TV whenever online accounts/counts change!
    const tvSig = JSON.stringify(
      onlineMembers.map((m) => ({
        id: m.id,
        acc: extractMemberAccounts(m)
      }))
    );
    if (tvSig !== this.lastTvSignature) {
      this.lastTvSignature = tvSig;
      this.redrawLiveRoomTvs(onlineMembers);
    }

    const slotCounters = new Map<OfficeSubZone, number>();

    for (const m of onlineMembers) {
      const subZone = resolveMemberSubZone(m);
      const slotIdx = slotCounters.get(subZone) ?? 0;
      slotCounters.set(subZone, slotIdx + 1);

      const station = OFFICE_STATIONS[subZone];
      const slot = station.slots[slotIdx % station.slots.length];

      let ent = this.avatars.get(m.id);
      const spec = resolveConfiguredHeroSpec(m);
      const specSignature = JSON.stringify(spec);
      const desiredColor = resolveMemberColor(m);

      if (!ent) {
        ent = this.spawnAvatarEntity(m, spec, specSignature, desiredColor, slot.pos, slot.rotY, subZone);
        this.avatars.set(m.id, ent);
      } else {
        ent.member = m;
        ent.subZone = subZone;
        ent.mood = m.mood || 'idle';
        ent.targetPos.set(slot.pos[0], slot.pos[1], slot.pos[2]);
        ent.targetRotY = slot.rotY;

        if (ent.specSignature !== specSignature) {
          const classChanged = ent.heroClass !== spec.heroClass;
          ent.heroSpec = spec;
          ent.specSignature = specSignature;
          ent.heroClass = spec.heroClass;
          ent.colorHex = desiredColor;
          ent.corporateRig.torsoMat.color.set(desiredColor);
          this.rebuildEntityRuneAura(ent.auraGroup, spec);

          if (classChanged || !ent.glbModel) {
            this.loadAvatarGlb(ent, spec);
          } else {
            this.applyConfiguredEquipmentAndTint(ent.glbModel, spec);
          }
        }
      }

      this.updateAvatarHudLabel(ent);
    }
  }

  private rebuildEntityRuneAura(auraGroup: THREE.Group, spec: ConfiguredHero3dSpec): void {
    while (auraGroup.children.length > 0) {
      auraGroup.remove(auraGroup.children[0]);
    }
    if (!spec.auraColor || spec.auraColor === 'none') return;

    const col = new THREE.Color(spec.auraColor);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.54, 32),
      new THREE.MeshBasicMaterial({
        color: col,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.045;
    auraGroup.add(ring);

    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 28),
      new THREE.MeshBasicMaterial({
        color: col,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.18
      })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.04;
    auraGroup.add(glow);

    // 4 Orbiting Arcane Motes matching Salão de Heróis 3D!
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const mote = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.055, 0),
        new THREE.MeshBasicMaterial({ color: col })
      );
      mote.position.set(Math.cos(ang) * 0.48, 0.22 + (i % 2) * 0.14, Math.sin(ang) * 0.48);
      auraGroup.add(mote);
    }
  }

  private applyConfiguredEquipmentAndTint(
    model: THREE.Group,
    spec: ConfiguredHero3dSpec
  ): void {
    const cls = spec.heroClass;
    const wStyle = spec.weaponStyle;
    const oStyle = spec.offhandStyle;

    const visibilityRules: Record<string, boolean> = {};
    if (cls === 'knight') {
      visibilityRules['Knight_Helmet'] = spec.showHeadgear;
      visibilityRules['Knight_Cape'] = spec.showCape;
      visibilityRules['1H_Sword'] = wStyle === 'signature' || wStyle === 'alt';
      visibilityRules['2H_Sword'] = wStyle === 'heavy';
      visibilityRules['1H_Sword_Offhand'] = wStyle === 'alt';
      visibilityRules['Badge_Shield'] = wStyle !== 'heavy' && wStyle !== 'alt' && oStyle === 'signature';
      visibilityRules['Rectangle_Shield'] = false;
      visibilityRules['Round_Shield'] = false;
      visibilityRules['Spike_Shield'] = wStyle !== 'heavy' && wStyle !== 'alt' && oStyle === 'heavy';
    } else if (cls === 'mage') {
      visibilityRules['Mage_Hat'] = spec.showHeadgear;
      visibilityRules['Mage_Cape'] = spec.showCape;
      visibilityRules['2H_Staff'] = wStyle === 'signature';
      visibilityRules['1H_Wand'] = wStyle === 'heavy' || wStyle === 'alt';
      visibilityRules['Spellbook_open'] = wStyle !== 'signature' && oStyle === 'signature';
      visibilityRules['Spellbook'] = wStyle !== 'signature' && oStyle === 'heavy';
    } else if (cls === 'rogue') {
      visibilityRules['Rogue_Cape'] = spec.showCape;
      visibilityRules['1H_Crossbow'] = wStyle === 'signature';
      visibilityRules['2H_Crossbow'] = wStyle === 'heavy';
      visibilityRules['Knife'] = wStyle === 'alt';
      visibilityRules['Throwable'] = false;
      visibilityRules['Knife_Offhand'] =
        wStyle !== 'heavy' && (wStyle === 'alt' || oStyle === 'signature' || oStyle === 'heavy');
    } else if (cls === 'barbarian') {
      visibilityRules['Barbarian_Hat'] = spec.showHeadgear;
      visibilityRules['Barbarian_Cape'] = spec.showCape;
      visibilityRules['1H_Axe'] = wStyle === 'signature';
      visibilityRules['2H_Axe'] = wStyle === 'heavy';
      visibilityRules['Mug'] = wStyle === 'alt';
      visibilityRules['Barbarian_Round_Shield'] = wStyle !== 'heavy' && oStyle === 'signature';
      visibilityRules['1H_Axe_Offhand'] = wStyle !== 'heavy' && oStyle === 'heavy';
    }

    model.traverse((obj) => {
      if (obj.name in visibilityRules) {
        obj.visible = visibilityRules[obj.name];
      }
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          if (!std.color) continue;
          const baseHex =
            typeof std.userData.baseColorHex === 'number'
              ? std.userData.baseColorHex
              : 0xffffff;

          if (!spec.armorTint || spec.armorTint === 'original') {
            std.color.setHex(baseHex);
          } else if (cls === 'guardian_tech') {
            if (std.name === 'Main') {
              std.color.set(spec.armorTint);
            } else {
              std.color.setHex(baseHex);
            }
          } else {
            const baseCol = new THREE.Color(baseHex);
            const dyeCol = new THREE.Color(spec.armorTint);
            std.color.copy(baseCol).lerp(dyeCol, 0.42);
          }
        }
      }
    });
  }

  private spawnAvatarEntity(
    member: OfficeMemberDto,
    spec: ConfiguredHero3dSpec,
    specSignature: string,
    colorHex: string,
    initialPos: [number, number, number],
    rotY: number,
    subZone: OfficeSubZone
  ): LiveAvatarEntity {
    const root = new THREE.Group();
    root.userData.memberId = member.id;
    root.position.set(initialPos[0], initialPos[1], initialPos[2]);
    root.rotation.y = rotY;

    const auraGroup = new THREE.Group();
    this.rebuildEntityRuneAura(auraGroup, spec);
    root.add(auraGroup);

    const built = this.buildCorporateAvatar3d(member, colorHex);
    root.add(built.group);

    this.scene.add(root);

    const labelEl = document.createElement('div');
    labelEl.className = 'iso-avatar-pin';
    labelEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.opts.onClickMember?.(ent.member);
    });
    this.hudLayer.appendChild(labelEl);

    const ent: LiveAvatarEntity = {
      memberId: member.id,
      heroSpec: spec,
      specSignature,
      heroClass: spec.heroClass,
      colorHex,
      style: this.avatarStyle,
      root,
      auraGroup,
      corporateGroup: built.group,
      corporateRig: built.rig,
      glbModel: null,
      mixer: null,
      clips: new Map(),
      currentAction: null,
      currentClipName: '',
      targetPos: new THREE.Vector3(initialPos[0], initialPos[1], initialPos[2]),
      targetRotY: rotY,
      isWalking: false,
      walkPhase: 0,
      idleSeed: (hashString(member.id) % 100) * 0.1,
      activeEmote: null,
      emoteUntil: 0,
      nextEmoteAt: this.clock.getElapsedTime() + 4 + (hashString(member.id) % 9),
      mood: member.mood || 'idle',
      subZone,
      labelEl,
      member
    };

    this.applyEntityStyleVisibility(ent);
    this.loadAvatarGlb(ent, spec);

    return ent;
  }

  private async loadAvatarGlb(
    ent: LiveAvatarEntity,
    spec: ConfiguredHero3dSpec
  ): Promise<void> {
    const heroClass = spec.heroClass;
    const fileName = HERO_FILES[heroClass] || 'Knight.glb';
    try {
      const buf = await loadCachedGlb(fileName, this.opts.loadBinary);
      if (this.disposed || ent.heroClass !== heroClass) return;

      this.gltfLoader.parse(buf, '', (gltf) => {
        if (this.disposed || ent.heroClass !== heroClass) return;

        if (ent.glbModel) {
          ent.root.remove(ent.glbModel);
        }
        if (ent.mixer) {
          ent.mixer.stopAllAction();
        }

        const model = gltf.scene;
        // Authentic RPG Hero scale aligned cleanly with 0.74m desks & 0.42m chairs!
        const s = heroClass === 'guardian_tech' ? 0.39 : 0.72;
        model.scale.setScalar(s);

        model.traverse((obj) => {
          obj.userData.memberId = ent.memberId;
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh && mesh.material) {
            const wasArray = Array.isArray(mesh.material);
            const mats: THREE.Material[] = wasArray
              ? (mesh.material as THREE.Material[])
              : [mesh.material as THREE.Material];
            const clonedMats = mats.map((m) => {
              const cloned = m.clone() as THREE.MeshStandardMaterial;
              if (cloned.color) {
                cloned.userData.baseColorHex = cloned.color.getHex();
              }
              return cloned;
            });
            mesh.material = wasArray ? clonedMats : clonedMats[0];
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;
          }
        });

        this.applyConfiguredEquipmentAndTint(model, ent.heroSpec);

        ent.glbModel = model;
        ent.root.add(model);
        this.applyEntityStyleVisibility(ent);

        ent.clips.clear();
        for (const c of gltf.animations) {
          ent.clips.set(c.name, c);
        }
        ent.mixer = new THREE.AnimationMixer(model);
        ent.currentAction = null;
        ent.currentClipName = '';
        this.syncAvatarClip(ent);
      });
    } catch (err) {
      console.error('[IsometricOffice3d] Erro ao carregar avatar RPG 3D:', err);
    }
  }

  private playEntityClip(
    ent: LiveAvatarEntity,
    candidates: string[],
    loopOnce = false
  ): void {
    if (!ent.mixer) return;
    let chosen = '';
    for (const c of candidates) {
      if (ent.clips.has(c)) {
        chosen = c;
        break;
      }
    }
    if (!chosen) {
      const first = ent.clips.keys().next();
      if (!first.done) chosen = first.value;
    }
    const clipKey = `${chosen}:${loopOnce ? 'once' : 'loop'}`;
    if (!chosen || clipKey === ent.currentClipName) return;

    const clip = ent.clips.get(chosen)!;
    const action = ent.mixer.clipAction(clip);
    action.reset();
    if (loopOnce) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    }
    if (ent.currentAction && ent.currentAction !== action) {
      action.crossFadeFrom(ent.currentAction, 0.22, true);
    }
    action.play();
    ent.currentAction = action;
    ent.currentClipName = clipKey;
  }

  private pickSporadicEmoteForZone(subZone: OfficeSubZone): {
    name: string;
    duration: number;
  } {
    const pools: Record<OfficeSubZone, Array<{ name: string; duration: number }>> = {
      fluig: [
        { name: 'point_wall', duration: 2.7 },
        { name: 'celebrate', duration: 2.5 },
        { name: 'stretch', duration: 2.6 }
      ],
      google: [
        { name: 'point_wall', duration: 2.7 },
        { name: 'sip_coffee', duration: 2.8 },
        { name: 'celebrate', duration: 2.4 }
      ],
      bancada: [
        { name: 'stretch', duration: 2.6 },
        { name: 'sip_coffee', duration: 2.8 },
        { name: 'celebrate', duration: 2.4 }
      ],
      warroom: [
        { name: 'present', duration: 3.0 },
        { name: 'nod_agree', duration: 2.3 },
        { name: 'check_tablet', duration: 2.8 }
      ],
      noc: [
        { name: 'point_wall', duration: 2.7 },
        { name: 'rapid_ops', duration: 2.5 },
        { name: 'celebrate', duration: 2.4 }
      ],
      proxmox: [
        { name: 'reach_rack', duration: 2.8 },
        { name: 'crouch_rack', duration: 2.9 },
        { name: 'check_tablet', duration: 2.6 }
      ],
      lab: [
        { name: 'screwdriver', duration: 2.7 },
        { name: 'lift_part', duration: 2.6 },
        { name: 'stretch', duration: 2.5 }
      ],
      lounge: [
        { name: 'sip_coffee', duration: 3.0 },
        { name: 'wave_friend', duration: 2.5 },
        { name: 'happy_groove', duration: 2.8 }
      ]
    };
    const list = pools[subZone] || pools.bancada;
    return list[Math.floor(Math.random() * list.length)];
  }

  private syncAvatarClip(ent: LiveAvatarEntity): void {
    if (!ent.mixer) return;
    if (ent.isWalking) {
      this.playEntityClip(ent, ['Running_A', 'Walking_A', 'Walking', 'Running'], false);
      return;
    }
    if (ent.mood === 'alert') {
      this.playEntityClip(ent, ['Blocking', 'Wave', 'Idle'], false);
      return;
    }

    if (ent.activeEmote) {
      switch (ent.activeEmote) {
        case 'stretch':
        case 'celebrate':
          this.playEntityClip(ent, ['Cheer', 'ThumbsUp', 'Wave'], true);
          return;
        case 'sip_coffee':
        case 'lift_part':
        case 'check_tablet':
          this.playEntityClip(ent, ['Use_Item', 'ThumbsUp', 'Yes'], true);
          return;
        case 'present':
        case 'point_wall':
        case 'wave_friend':
          this.playEntityClip(ent, ['Spellcast_Raise', 'Wave', 'Yes'], true);
          return;
        case 'reach_rack':
        case 'crouch_rack':
          this.playEntityClip(ent, ['PickUp', 'Interact', 'Yes'], true);
          return;
        case 'screwdriver':
        case 'rapid_ops':
          this.playEntityClip(ent, ['1H_Melee_Attack_Chop', 'Interact', 'Punch'], true);
          return;
        case 'happy_groove':
          if (ent.clips.has('Dance')) {
            this.playEntityClip(ent, ['Dance'], false);
          } else {
            this.playEntityClip(ent, ['Jump_Full_Short', 'Cheer'], true);
          }
          return;
        default:
          this.playEntityClip(ent, ['Interact', 'Yes'], true);
          return;
      }
    }

    const isChairRoom =
      ent.subZone === 'bancada' ||
      ent.subZone === 'fluig' ||
      ent.subZone === 'google' ||
      ent.subZone === 'warroom' ||
      ent.subZone === 'lounge';

    if (isChairRoom) {
      if (ent.clips.has('Sit_Chair_Idle')) {
        this.playEntityClip(ent, ['Sit_Chair_Idle'], false);
      } else if (ent.clips.has('Sitting')) {
        this.playEntityClip(ent, ['Sitting'], true);
      } else {
        this.playEntityClip(ent, ['Interact', 'Idle'], false);
      }
      return;
    }

    if (ent.mood === 'working' || ent.mood === 'thinking') {
      this.playEntityClip(ent, ['Interact', 'Spellcasting', 'Yes', 'Idle'], false);
      return;
    }

    this.playEntityClip(ent, ['Idle'], false);
  }

  private animateCorporateRig(ent: LiveAvatarEntity, dt: number, elapsed: number): void {
    const rig = ent.corporateRig;
    const t = elapsed + ent.idleSeed;

    if (ent.isWalking) {
      ent.walkPhase += dt * 11.5;
      const swing = Math.sin(ent.walkPhase) * 0.65;
      rig.leftLegPivot.rotation.x = swing;
      rig.rightLegPivot.rotation.x = -swing;
      rig.leftArmPivot.rotation.x = -swing * 0.85;
      rig.rightArmPivot.rotation.x = swing * 0.85;
      rig.leftArmPivot.rotation.z = 0;
      rig.rightArmPivot.rotation.z = 0;
      rig.bodyGroup.position.y = Math.abs(Math.cos(ent.walkPhase)) * 0.07;
      rig.headPivot.rotation.y = 0;
      rig.headPivot.rotation.x = 0;
      rig.coffeeProp.visible = false;
      rig.tabletProp.visible = false;
      return;
    }

    if (ent.mood === 'alert') {
      rig.leftLegPivot.rotation.x *= 0.82;
      rig.rightLegPivot.rotation.x *= 0.82;
      rig.bodyGroup.position.y = Math.abs(Math.sin(t * 5)) * 0.04;
      rig.rightArmPivot.rotation.x = -2.45;
      rig.rightArmPivot.rotation.z = Math.sin(t * 9) * 0.28 - 0.15;
      rig.leftArmPivot.rotation.x = -0.35;
      rig.leftArmPivot.rotation.z = 0;
      rig.headPivot.rotation.y = Math.sin(t * 4) * 0.18;
      rig.headPivot.rotation.x = 0;
      rig.coffeeProp.visible = false;
      rig.tabletProp.visible = false;
      return;
    }

    const isSeatedZone =
      ent.subZone === 'bancada' ||
      ent.subZone === 'fluig' ||
      ent.subZone === 'google' ||
      (ent.subZone === 'warroom' && ent.activeEmote !== 'present') ||
      (ent.subZone === 'lounge' && ent.activeEmote !== 'happy_groove');

    if (isSeatedZone) {
      rig.bodyGroup.position.y = -0.15 + Math.sin(t * 2.2) * 0.012;
      rig.leftLegPivot.rotation.x = -1.38;
      rig.rightLegPivot.rotation.x = -1.38;
    } else {
      rig.bodyGroup.position.y = Math.sin(t * 2.4) * 0.02;
      rig.leftLegPivot.rotation.x *= 0.82;
      rig.rightLegPivot.rotation.x *= 0.82;
    }

    rig.leftArmPivot.rotation.z = 0;
    rig.rightArmPivot.rotation.z = 0;

    if (ent.activeEmote) {
      switch (ent.activeEmote) {
        case 'stretch':
          rig.leftArmPivot.rotation.x = -2.6 + Math.sin(t * 4) * 0.12;
          rig.rightArmPivot.rotation.x = -2.6 + Math.sin(t * 4) * 0.12;
          rig.leftArmPivot.rotation.z = 0.22;
          rig.rightArmPivot.rotation.z = -0.22;
          rig.headPivot.rotation.x = -0.22;
          rig.headPivot.rotation.y = Math.sin(t * 2) * 0.15;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = false;
          return;
        case 'celebrate':
          rig.leftArmPivot.rotation.x = -2.35 + Math.sin(t * 11) * 0.25;
          rig.rightArmPivot.rotation.x = -2.35 - Math.sin(t * 11) * 0.25;
          rig.headPivot.rotation.x = -0.1;
          rig.headPivot.rotation.y = Math.sin(t * 6) * 0.18;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = false;
          return;
        case 'sip_coffee':
          rig.rightArmPivot.rotation.x = -1.78 + Math.sin(t * 3) * 0.08;
          rig.leftArmPivot.rotation.x = isSeatedZone ? -0.65 : -0.15;
          rig.headPivot.rotation.x = -0.16;
          rig.headPivot.rotation.y = 0;
          rig.coffeeProp.visible = true;
          rig.tabletProp.visible = false;
          return;
        case 'present':
          rig.bodyGroup.position.y = Math.abs(Math.sin(t * 4)) * 0.03;
          rig.leftArmPivot.rotation.x = -1.15 + Math.sin(t * 6) * 0.3;
          rig.rightArmPivot.rotation.x = -1.35 + Math.cos(t * 6) * 0.35;
          rig.rightArmPivot.rotation.z = -0.25;
          rig.headPivot.rotation.y = Math.sin(t * 2.5) * 0.32;
          rig.headPivot.rotation.x = 0;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = true;
          return;
        case 'point_wall':
          rig.rightArmPivot.rotation.x = -1.95;
          rig.leftArmPivot.rotation.x = -0.65;
          rig.headPivot.rotation.x = -0.24;
          rig.headPivot.rotation.y = Math.sin(t * 2.2) * 0.22;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = false;
          return;
        case 'reach_rack':
          rig.rightArmPivot.rotation.x = -2.55 + Math.sin(t * 8) * 0.12;
          rig.leftArmPivot.rotation.x = -0.85;
          rig.headPivot.rotation.x = -0.28;
          rig.headPivot.rotation.y = 0;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = true;
          return;
        case 'crouch_rack':
          rig.bodyGroup.position.y = -0.24;
          rig.leftLegPivot.rotation.x = -0.85;
          rig.rightLegPivot.rotation.x = -0.85;
          rig.rightArmPivot.rotation.x = -1.05 + Math.sin(t * 9) * 0.14;
          rig.leftArmPivot.rotation.x = -0.9;
          rig.headPivot.rotation.x = 0.22;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = true;
          return;
        case 'screwdriver':
        case 'rapid_ops':
          rig.leftArmPivot.rotation.x = -1.05 + Math.sin(t * 18) * 0.18;
          rig.rightArmPivot.rotation.x = -1.05 + Math.cos(t * 18) * 0.18;
          rig.headPivot.rotation.x = 0.18;
          rig.headPivot.rotation.y = Math.sin(t * 4) * 0.1;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = false;
          return;
        case 'lift_part':
        case 'check_tablet':
          rig.leftArmPivot.rotation.x = -1.35;
          rig.rightArmPivot.rotation.x = -1.15 + Math.sin(t * 6) * 0.1;
          rig.headPivot.rotation.x = 0.14;
          rig.headPivot.rotation.y = 0;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = true;
          return;
        case 'wave_friend':
          rig.rightArmPivot.rotation.x = -2.35;
          rig.rightArmPivot.rotation.z = Math.sin(t * 8) * 0.3 - 0.15;
          rig.leftArmPivot.rotation.x = isSeatedZone ? -0.75 : -0.2;
          rig.headPivot.rotation.y = Math.sin(t * 3) * 0.25;
          rig.coffeeProp.visible = ent.subZone === 'lounge';
          rig.tabletProp.visible = false;
          return;
        case 'happy_groove':
          rig.bodyGroup.position.y = Math.abs(Math.sin(t * 7.5)) * 0.11;
          rig.leftArmPivot.rotation.x = -1.4 + Math.sin(t * 7.5) * 0.45;
          rig.rightArmPivot.rotation.x = -1.4 - Math.sin(t * 7.5) * 0.45;
          rig.headPivot.rotation.y = Math.sin(t * 7.5) * 0.22;
          rig.coffeeProp.visible = false;
          rig.tabletProp.visible = false;
          return;
        default:
          rig.headPivot.rotation.x = Math.sin(t * 9) * 0.16;
          return;
      }
    }

    const fastFactor = ent.mood === 'working' || ent.mood === 'thinking' ? 14 : 6.5;
    switch (ent.subZone) {
      case 'fluig':
      case 'google':
        // Seated in Sala Fluig / Sala Google typing & looking up at the 75" CRM Television!
        rig.leftArmPivot.rotation.x = -0.94 + Math.sin(t * fastFactor) * 0.11;
        rig.rightArmPivot.rotation.x = -0.94 + Math.cos(t * fastFactor) * 0.11;
        rig.headPivot.rotation.x = -0.14 + Math.sin(t * 1.6) * 0.08;
        rig.headPivot.rotation.y = Math.sin(t * 1.2) * 0.2;
        rig.coffeeProp.visible = false;
        rig.tabletProp.visible = false;
        break;

      case 'bancada':
        rig.leftArmPivot.rotation.x = -0.92 + Math.sin(t * fastFactor) * 0.1;
        rig.rightArmPivot.rotation.x = -0.92 + Math.cos(t * fastFactor) * 0.1;
        rig.headPivot.rotation.x = 0.08;
        rig.headPivot.rotation.y = Math.sin(t * 1.3) * 0.18;
        rig.coffeeProp.visible = false;
        rig.tabletProp.visible = false;
        break;

      case 'warroom':
        rig.leftArmPivot.rotation.x = -0.82 + Math.sin(t * 3.5) * 0.08;
        rig.rightArmPivot.rotation.x = -0.78 + Math.cos(t * 3.2) * 0.12;
        rig.headPivot.rotation.x = 0.05;
        rig.headPivot.rotation.y = Math.sin(t * 1.4) * 0.28;
        rig.coffeeProp.visible = false;
        rig.tabletProp.visible = ent.mood === 'working' || ent.mood === 'thinking';
        break;

      case 'noc':
        rig.leftArmPivot.rotation.x = -0.88 + Math.sin(t * fastFactor) * 0.09;
        rig.rightArmPivot.rotation.x = -0.88 + Math.cos(t * fastFactor) * 0.09;
        rig.headPivot.rotation.x = -0.1;
        rig.headPivot.rotation.y = Math.sin(t * 1.1) * 0.34;
        rig.coffeeProp.visible = false;
        rig.tabletProp.visible = false;
        break;

      case 'proxmox':
        rig.leftArmPivot.rotation.x = -1.05;
        rig.rightArmPivot.rotation.x = -0.65 + Math.sin(t * 4.5) * 0.12;
        rig.headPivot.rotation.x = -0.12 + Math.sin(t * 1.5) * 0.14;
        rig.headPivot.rotation.y = Math.sin(t * 0.9) * 0.2;
        rig.coffeeProp.visible = false;
        rig.tabletProp.visible = true;
        break;

      case 'lab':
        rig.leftArmPivot.rotation.x = -0.95 + Math.sin(t * fastFactor) * 0.11;
        rig.rightArmPivot.rotation.x = -0.95 + Math.cos(t * fastFactor) * 0.11;
        rig.headPivot.rotation.x = 0.16;
        rig.headPivot.rotation.y = Math.sin(t * 1.6) * 0.16;
        rig.coffeeProp.visible = false;
        rig.tabletProp.visible = false;
        break;

      case 'lounge':
      default:
        rig.rightArmPivot.rotation.x = -0.92 + Math.sin(t * 1.8) * 0.06;
        rig.leftArmPivot.rotation.x = -0.55 + Math.cos(t * 1.6) * 0.05;
        rig.headPivot.rotation.x = 0;
        rig.headPivot.rotation.y = Math.sin(t * 1.1) * 0.26;
        rig.coffeeProp.visible = true;
        rig.tabletProp.visible = false;
        break;
    }
  }

  private updateAvatarHudLabel(ent: LiveAvatarEntity): void {
    const m = ent.member;
    const isMe = m.id === this.myMemberId;
    const now = Date.now();
    const hasBubble = Boolean(m.bubbleText && m.bubbleAt && now - m.bubbleAt < 180_000);
    const moodCls =
      m.mood === 'alert'
        ? 'pin-alert'
        : m.mood === 'working' || m.mood === 'thinking'
          ? 'pin-working'
          : 'pin-idle';

    ent.labelEl.innerHTML = '';

    if (hasBubble) {
      const bub = document.createElement('div');
      bub.className = 'iso-pin-bubble';
      bub.textContent = `"${m.bubbleText}"`;
      ent.labelEl.appendChild(bub);
    }

    const nameRow = document.createElement('div');
    nameRow.className = `iso-pin-name ${isMe ? 'is-me' : ''}`.trim();
    const shortName =
      m.displayName.length > 20 ? `${m.displayName.slice(0, 18)}…` : m.displayName;
    const petName = ent.heroSpec.companionName;
    const showPetTag =
      petName &&
      petName.toLowerCase() !== 'diefrahero' &&
      !shortName.toLowerCase().includes(petName.toLowerCase());
    nameRow.textContent = `${shortName}${showPetTag ? ` (${petName})` : ''}${
      isMe ? ' · Você' : ''
    } · ${ROLE_LABELS[m.role] || m.role}`;
    ent.labelEl.appendChild(nameRow);

    // Contextual Account Transparency tag when inside Sala Fluig or Sala Google!
    const acc = extractMemberAccounts(m);
    if (ent.subZone === 'fluig') {
      const accBadge = document.createElement('div');
      accBadge.className = `iso-pin-acct ${acc.fluigAuth ? 'acct-ok' : 'acct-warn'}`;
      accBadge.textContent = acc.fluigAuth
        ? `Fluig: ${acc.fluigUser} ✓`
        : 'Fluig: autenticar conta';
      ent.labelEl.appendChild(accBadge);
    } else if (ent.subZone === 'google') {
      const accBadge = document.createElement('div');
      accBadge.className = `iso-pin-acct ${acc.googleAuth ? 'acct-ok' : 'acct-warn'}`;
      accBadge.textContent = acc.googleAuth
        ? `Google: ${acc.googleEmail.replace(/@diefra\.com\.br$/i, '@diefra')} ✓`
        : 'Google: autenticar conta';
      ent.labelEl.appendChild(accBadge);
    }

    const actRow = document.createElement('div');
    actRow.className = `iso-pin-activity ${moodCls}`;
    actRow.textContent = m.activityText || 'Disponível';
    ent.labelEl.appendChild(actRow);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const dt = Math.min(this.clock.getDelta(), 0.1);
    const elapsed = this.clock.getElapsedTime();

    for (const item of this.serverLeds) {
      item.mesh.visible = Math.sin(elapsed * 4.8 + item.phase) > -0.55;
    }

    const projVec = new THREE.Vector3();

    for (const ent of this.avatars.values()) {
      const dx = ent.targetPos.x - ent.root.position.x;
      const dz = ent.targetPos.z - ent.root.position.z;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.05) {
        ent.isWalking = true;
        ent.activeEmote = null;
        const step = Math.min(dist, 4.1 * dt);
        ent.root.position.x += (dx / dist) * step;
        ent.root.position.z += (dz / dist) * step;
        ent.root.rotation.y = Math.atan2(dx, dz);
      } else {
        if (ent.isWalking) {
          ent.root.position.copy(ent.targetPos);
          ent.isWalking = false;
          ent.nextEmoteAt = elapsed + 5 + Math.random() * 7;
        }
        let diff = ent.targetRotY - ent.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        ent.root.rotation.y += diff * Math.min(1, dt * 8.5);

        if (ent.activeEmote && elapsed >= ent.emoteUntil) {
          ent.activeEmote = null;
          ent.nextEmoteAt = elapsed + 8 + Math.random() * 10;
        } else if (!ent.activeEmote && ent.mood !== 'alert' && elapsed >= ent.nextEmoteAt) {
          const picked = this.pickSporadicEmoteForZone(ent.subZone);
          ent.activeEmote = picked.name;
          ent.emoteUntil = elapsed + picked.duration;
        }
      }

      // Rotate magical rune circle & orbiting arcane motes smoothly!
      ent.auraGroup.rotation.y = elapsed * 0.9 + ent.idleSeed;

      if (ent.corporateGroup.visible) {
        this.animateCorporateRig(ent, dt, elapsed);
      }
      if (ent.glbModel && ent.glbModel.visible) {
        this.syncAvatarClip(ent);
        ent.mixer?.update(dt);

        // Elevate Guardião Tech onto the chair cushion when seated in chair rooms!
        const inChairPose =
          !ent.isWalking &&
          !ent.activeEmote &&
          ent.mood !== 'alert' &&
          (ent.subZone === 'bancada' ||
            ent.subZone === 'fluig' ||
            ent.subZone === 'google' ||
            ent.subZone === 'warroom' ||
            ent.subZone === 'lounge');
        if (ent.heroClass === 'guardian_tech' && inChairPose) {
          ent.glbModel.position.y = 0.34 + Math.sin(elapsed * 2.1 + ent.idleSeed) * 0.012;
        } else {
          ent.glbModel.position.y = 0;
        }
      }

      projVec.set(ent.root.position.x, 1.92, ent.root.position.z);
      projVec.project(this.camera);

      const px = (projVec.x * 0.5 + 0.5) * this.width;
      const py = (-projVec.y * 0.5 + 0.5) * this.height;
      ent.labelEl.style.transform = `translate(-50%, -100%) translate(${Math.round(px)}px, ${Math.round(py)}px)`;
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.renderer.dispose();
  }
}
