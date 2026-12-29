import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  AdventureHeroClass,
  AdventureHeroConfigDto,
  OfficeSubZone
} from '../shared/types';
import type { MascotReactionState } from './mascotSvg';

export type HeroActionTrigger = 'cheer' | 'attack' | 'jump' | 'run' | 'sit';

export interface AdventureViewportOptions {
  container: HTMLElement;
  width: number;
  height: number;
  framing: 'full_pet' | 'bust_header' | 'wardrobe_turntable';
  interactiveRotate?: boolean;
  onSittingChange?: (sitting: boolean) => void;
  loadBinary: (fileName: string) => Promise<Uint8Array>;
}

const HERO_FILE_MAP: Record<AdventureHeroClass, string> = {
  knight: 'Knight.glb',
  mage: 'Mage.glb',
  rogue: 'Rogue_Hooded.glb',
  barbarian: 'Barbarian.glb',
  guardian_tech: 'RobotExpressive.glb'
};

/** Environment-specific sporadic animations for GLB heroes (KayKit + RobotExpressive fallbacks) */
const ZONE_SPORADIC_CLIPS: Record<OfficeSubZone, string[][]> = {
  bancada: [
    ['Interact', 'Yes'],
    ['Use_Item', 'ThumbsUp'],
    ['Cheer', 'ThumbsUp']
  ],
  fluig: [
    ['Interact', 'Yes'],
    ['Spellcast_Raise', 'ThumbsUp'],
    ['Cheer', 'Wave']
  ],
  google: [
    ['Use_Item', 'ThumbsUp'],
    ['Interact', 'Yes'],
    ['Wave', 'Cheer']
  ],
  noc: [
    ['Interact', 'Yes'],
    ['Spellcast_Raise', 'Wave'],
    ['Cheer', 'ThumbsUp']
  ],
  warroom: [
    ['Spellcast_Long', 'Wave'],
    ['Cheer', 'Yes'],
    ['Interact', 'ThumbsUp']
  ],
  proxmox: [
    ['PickUp', 'Interact', 'Yes'],
    ['Use_Item', 'ThumbsUp'],
    ['Spellcast_Raise', 'Wave']
  ],
  lab: [
    ['Interact', 'Punch'],
    ['PickUp', 'ThumbsUp'],
    ['Use_Item', 'Yes']
  ],
  lounge: [
    ['Use_Item', 'ThumbsUp'],
    ['Cheer', 'Wave'],
    ['Jump_Full_Short', 'Dance']
  ]
};

/** Global in-memory binary cache so switching views/heroes never re-reads disk */
const binaryModelCache = new Map<string, ArrayBuffer>();

async function getCachedModelBuffer(
  fileName: string,
  loaderFn: (name: string) => Promise<Uint8Array>
): Promise<ArrayBuffer> {
  const existing = binaryModelCache.get(fileName);
  if (existing) {
    return existing.slice(0);
  }
  const u8 = await loaderFn(fileName);
  const copy = new ArrayBuffer(u8.byteLength);
  new Uint8Array(copy).set(u8);
  binaryModelCache.set(fileName, copy);
  return copy.slice(0);
}

/**
 * Real GLTF/GLB 3D Adventure RPG Hero Engine (Three.js + GLTFLoader + AnimationMixer).
 * Supports persistent Sitting state (Down -> Sit_Idle / Clamped Sitting -> StandUp),
 * environment-dependent base poses, and sporadic autonomous micro-animations!
 */
export class AdventureHeroViewport {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly gltfLoader = new GLTFLoader();

  private readonly stageGroup = new THREE.Group();
  private heroRoot: THREE.Group | null = null;
  private auraGroup = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private clips = new Map<string, THREE.AnimationClip>();
  private currentAction: THREE.AnimationAction | null = null;
  private currentClipName = '';

  private config: AdventureHeroConfigDto;
  private loadedClass: AdventureHeroClass | null = null;
  private loadSeq = 0;

  private reactionState: MascotReactionState = 'idle';
  private activeSubZone: OfficeSubZone = 'bancada';
  private isSitting = false;
  private temporaryOverrideUntil = 0;
  private nextSporadicAt = 9 + Math.random() * 7;

  private pointerX = 0;
  private manualYaw = 0.28;
  private isDragging = false;
  private dragLastX = 0;

  private rafId = 0;
  private readonly clock = new THREE.Clock();

  constructor(
    private readonly opts: AdventureViewportOptions,
    initialConfig: AdventureHeroConfigDto
  ) {
    this.config = { ...initialConfig };

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      34,
      opts.width / opts.height,
      0.1,
      60
    );
    this.updateCameraFraming();

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'low-power'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(opts.width, opts.height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setClearColor(0x000000, 0);

    opts.container.innerHTML = '';
    opts.container.appendChild(this.renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xfff7ed, 0x1e293b, 1.55);
    this.scene.add(hemi);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.85);
    sunLight.position.set(4, 7, 5);
    this.scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.85);
    rimLight.position.set(-4, 4, -4);
    this.scene.add(rimLight);

    this.scene.add(this.stageGroup);
    this.stageGroup.add(this.auraGroup);

    this.bindPointerEvents();
    this.loadHeroModel(this.config.heroClass);
    this.rebuildAuraRing();
    this.animate();
  }

  public getIsSitting(): boolean {
    return this.isSitting;
  }

  public setEnvironmentZone(subZone: OfficeSubZone): void {
    if (this.activeSubZone === subZone) return;
    this.activeSubZone = subZone;
    // Trigger an immediate subtle contextual gesture when switching rooms (if idle & standing)
    if (this.reactionState === 'idle' && !this.isSitting && this.opts.framing !== 'bust_header') {
      this.triggerSporadicZoneGesture();
    }
  }

  private setSittingInternal(val: boolean): void {
    if (this.isSitting === val) return;
    this.isSitting = val;
    this.opts.onSittingChange?.(val);
  }

  private updateCameraFraming(): void {
    const isRobot = this.config.heroClass === 'guardian_tech';
    if (this.opts.framing === 'bust_header') {
      if (isRobot) {
        this.camera.position.set(0, 2.7, 4.9);
        this.camera.lookAt(0, 2.1, 0);
      } else {
        this.camera.position.set(0, 1.55, 2.85);
        this.camera.lookAt(0, 1.25, 0);
      }
    } else if (this.opts.framing === 'wardrobe_turntable') {
      if (isRobot) {
        this.camera.position.set(0, 2.1, 8.6);
        this.camera.lookAt(0, 1.75, 0);
      } else {
        this.camera.position.set(0, 1.18, 4.75);
        this.camera.lookAt(0, 0.98, 0);
      }
    } else {
      if (isRobot) {
        this.camera.position.set(0, 2.1, 8.5);
        this.camera.lookAt(0, 1.75, 0);
      } else {
        this.camera.position.set(0, 1.18, 4.65);
        this.camera.lookAt(0, 0.98, 0);
      }
    }
  }

  private bindPointerEvents(): void {
    window.addEventListener('mousemove', (ev) => {
      if (this.isDragging) {
        const dx = ev.clientX - this.dragLastX;
        this.dragLastX = ev.clientX;
        this.manualYaw += dx * 0.016;
        return;
      }
      this.pointerX = (ev.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    });

    if (this.opts.interactiveRotate) {
      const dom = this.renderer.domElement;
      dom.style.cursor = 'grab';
      dom.addEventListener('mousedown', (ev) => {
        this.isDragging = true;
        this.dragLastX = ev.clientX;
        dom.style.cursor = 'grabbing';
      });
      window.addEventListener('mouseup', () => {
        if (this.isDragging) {
          this.isDragging = false;
          dom.style.cursor = 'grab';
        }
      });
    }
  }

  private async loadHeroModel(heroClass: AdventureHeroClass): Promise<void> {
    const seq = ++this.loadSeq;
    const fileName = HERO_FILE_MAP[heroClass] || 'Knight.glb';

    try {
      const buffer = await getCachedModelBuffer(fileName, this.opts.loadBinary);
      if (seq !== this.loadSeq) return;

      this.gltfLoader.parse(
        buffer,
        '',
        (gltf) => {
          if (seq !== this.loadSeq) return;

          if (this.heroRoot) {
            this.stageGroup.remove(this.heroRoot);
            this.heroRoot = null;
          }
          if (this.mixer) {
            this.mixer.stopAllAction();
            this.mixer = null;
          }

          this.loadedClass = heroClass;
          this.heroRoot = gltf.scene;
          this.stageGroup.add(this.heroRoot);

          this.heroRoot.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh && mesh.material) {
              const wasArray = Array.isArray(mesh.material);
              const mats: THREE.Material[] = wasArray
                ? (mesh.material as THREE.Material[])
                : [mesh.material as THREE.Material];
              const clonedMats = mats.map((m) => {
                const c = m.clone() as THREE.MeshStandardMaterial;
                if (c.color) {
                  c.userData.baseColorHex = c.color.getHex();
                }
                return c;
              });
              mesh.material = wasArray ? clonedMats : clonedMats[0];
              mesh.frustumCulled = false;
            }
          });

          this.clips.clear();
          for (const clip of gltf.animations) {
            this.clips.set(clip.name, clip);
          }

          const mixer = new THREE.AnimationMixer(this.heroRoot);
          mixer.addEventListener('finished', (ev: { action: THREE.AnimationAction }) => {
            this.handleActionFinished(ev.action);
          });
          this.mixer = mixer;
          this.currentAction = null;
          this.currentClipName = '';

          this.updateCameraFraming();
          this.applyEquipmentAndTint();

          if (this.isSitting) {
            this.enterSittingAnimation(true);
          } else {
            this.syncStateAnimation(true);
          }
        },
        (err) => {
          console.error('Erro ao parsear GLB do herói:', err);
        }
      );
    } catch (err) {
      console.error('Erro ao carregar binário GLB:', err);
    }
  }

  private handleActionFinished(finishedAction: THREE.AnimationAction): void {
    if (finishedAction !== this.currentAction) return;
    const finishedName = finishedAction.getClip().name;

    if (this.isSitting) {
      // KayKit: Sit_Floor_Down / Sit_Chair_Down transitions smoothly into looping Sit_Floor_Idle / Sit_Chair_Idle!
      if (finishedName === 'Sit_Floor_Down' && this.clips.has('Sit_Floor_Idle')) {
        this.playClip(['Sit_Floor_Idle'], false, 0);
        return;
      }
      if (finishedName === 'Sit_Chair_Down' && this.clips.has('Sit_Chair_Idle')) {
        this.playClip(['Sit_Chair_Idle'], false, 0);
        return;
      }
      // RobotExpressive: 'Sitting' ends in the seated pose with clampWhenFinished = true -> stay seated!
      if (finishedName === 'Sitting') {
        return;
      }
    }

    // Any other one-shot clip (StandUp, Jump, Attack, Cheer, Sporadic Emote) returns smoothly to state animation!
    this.temporaryOverrideUntil = 0;
    this.syncStateAnimation(true);
  }

  private enterSittingAnimation(immediate = false): void {
    this.temporaryOverrideUntil = 0;
    if (!immediate && this.clips.has('Sit_Floor_Down')) {
      this.playClip(['Sit_Floor_Down'], true, 0);
    } else if (this.clips.has('Sit_Floor_Idle')) {
      this.playClip(['Sit_Floor_Idle'], false, 0);
    } else if (this.clips.has('Sitting')) {
      // RobotExpressive 'Sitting' is a 1-shot transition into seated pose: clamp at final frame!
      this.playClip(['Sitting'], true, 0);
    }
  }

  private exitSittingAnimation(): void {
    this.setSittingInternal(false);
    this.temporaryOverrideUntil = 0;
    if (this.clips.has('Sit_Floor_StandUp')) {
      this.playClip(['Sit_Floor_StandUp'], true, 0);
    } else if (this.clips.has('Standing')) {
      this.playClip(['Standing'], true, 0);
    } else {
      this.syncStateAnimation(true);
    }
  }

  private applyEquipmentAndTint(): void {
    if (!this.heroRoot) return;
    const cls = this.config.heroClass;
    const wStyle = this.config.weaponStyle;
    const oStyle = this.config.offhandStyle;

    const visibilityRules: Record<string, boolean> = {};

    if (cls === 'knight') {
      visibilityRules['Knight_Helmet'] = this.config.showHeadgear;
      visibilityRules['Knight_Cape'] = this.config.showCape;
      visibilityRules['1H_Sword'] = wStyle === 'signature' || wStyle === 'alt';
      visibilityRules['2H_Sword'] = wStyle === 'heavy';
      visibilityRules['1H_Sword_Offhand'] = wStyle === 'alt';
      visibilityRules['Badge_Shield'] = wStyle !== 'heavy' && wStyle !== 'alt' && oStyle === 'signature';
      visibilityRules['Rectangle_Shield'] = false;
      visibilityRules['Round_Shield'] = false;
      visibilityRules['Spike_Shield'] = wStyle !== 'heavy' && wStyle !== 'alt' && oStyle === 'heavy';
    } else if (cls === 'mage') {
      visibilityRules['Mage_Hat'] = this.config.showHeadgear;
      visibilityRules['Mage_Cape'] = this.config.showCape;
      visibilityRules['2H_Staff'] = wStyle === 'signature';
      visibilityRules['1H_Wand'] = wStyle === 'heavy' || wStyle === 'alt';
      visibilityRules['Spellbook_open'] = wStyle !== 'signature' && oStyle === 'signature';
      visibilityRules['Spellbook'] = wStyle !== 'signature' && oStyle === 'heavy';
    } else if (cls === 'rogue') {
      visibilityRules['Rogue_Cape'] = this.config.showCape;
      visibilityRules['1H_Crossbow'] = wStyle === 'signature';
      visibilityRules['2H_Crossbow'] = wStyle === 'heavy';
      visibilityRules['Knife'] = wStyle === 'alt';
      visibilityRules['Throwable'] = false;
      visibilityRules['Knife_Offhand'] =
        wStyle !== 'heavy' && (wStyle === 'alt' || oStyle === 'signature' || oStyle === 'heavy');
    } else if (cls === 'barbarian') {
      visibilityRules['Barbarian_Hat'] = this.config.showHeadgear;
      visibilityRules['Barbarian_Cape'] = this.config.showCape;
      visibilityRules['1H_Axe'] = wStyle === 'signature';
      visibilityRules['2H_Axe'] = wStyle === 'heavy';
      visibilityRules['Mug'] = wStyle === 'alt';
      visibilityRules['Barbarian_Round_Shield'] = wStyle !== 'heavy' && oStyle === 'signature';
      visibilityRules['1H_Axe_Offhand'] = wStyle !== 'heavy' && oStyle === 'heavy';
    }

    this.heroRoot.traverse((obj) => {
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

          if (!this.config.armorTint || this.config.armorTint === 'original') {
            std.color.setHex(baseHex);
          } else {
            if (cls === 'guardian_tech') {
              if (std.name === 'Main') {
                std.color.set(this.config.armorTint);
              } else {
                std.color.setHex(baseHex);
              }
            } else {
              const baseCol = new THREE.Color(baseHex);
              const dyeCol = new THREE.Color(this.config.armorTint);
              std.color.copy(baseCol).lerp(dyeCol, 0.42);
            }
          }
        }
      }
    });
  }

  private rebuildAuraRing(): void {
    while (this.auraGroup.children.length > 0) {
      this.auraGroup.remove(this.auraGroup.children[0]);
    }
    if (this.opts.framing === 'bust_header') return;

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d')!;
    const grad = sctx.createRadialGradient(64, 64, 6, 64, 64, 58);
    grad.addColorStop(0, 'rgba(0,0,0,0.52)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 128, 128);

    const scale = this.config.heroClass === 'guardian_tech' ? 3.2 : 1.85;
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(scale, scale),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(shadowCanvas),
        transparent: true,
        depthWrite: false
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.01;
    this.auraGroup.add(shadow);

    if (this.config.auraColor && this.config.auraColor !== 'none') {
      const col = new THREE.Color(this.config.auraColor);
      const rScale = this.config.heroClass === 'guardian_tech' ? 1.55 : 0.92;

      const outerRing = new THREE.Mesh(
        new THREE.RingGeometry(rScale * 0.86, rScale, 36),
        new THREE.MeshBasicMaterial({
          color: col,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.65
        })
      );
      outerRing.rotation.x = -Math.PI / 2;
      outerRing.position.y = 0.03;
      this.auraGroup.add(outerRing);

      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2;
        const mote = new THREE.Mesh(
          new THREE.OctahedronGeometry(rScale * 0.09, 0),
          new THREE.MeshBasicMaterial({ color: col })
        );
        mote.position.set(
          Math.cos(ang) * rScale * 0.92,
          0.35 + (i % 2) * 0.22,
          Math.sin(ang) * rScale * 0.92
        );
        this.auraGroup.add(mote);
      }
    }
  }

  private resolveClipNameForKey(desired: string[]): string | null {
    for (const name of desired) {
      if (this.clips.has(name)) return name;
    }
    const first = this.clips.keys().next();
    return first.done ? null : first.value;
  }

  private playClip(
    candidates: string[],
    loopOnce = false,
    returnToIdleAfterSec = 0
  ): void {
    if (!this.mixer) return;
    const chosen = this.resolveClipNameForKey(candidates);
    if (!chosen) return;
    if (!loopOnce && chosen === this.currentClipName && this.currentAction) return;

    const clip = this.clips.get(chosen)!;
    const nextAction = this.mixer.clipAction(clip);
    nextAction.reset();
    if (loopOnce) {
      nextAction.setLoop(THREE.LoopOnce, 1);
      nextAction.clampWhenFinished = true;
    } else {
      nextAction.setLoop(THREE.LoopRepeat, Infinity);
      nextAction.clampWhenFinished = false;
    }

    if (this.currentAction && this.currentAction !== nextAction) {
      nextAction.crossFadeFrom(this.currentAction, 0.24, true);
    }
    nextAction.play();

    this.currentAction = nextAction;
    this.currentClipName = chosen;

    if (returnToIdleAfterSec > 0) {
      this.temporaryOverrideUntil = this.clock.getElapsedTime() + returnToIdleAfterSec;
    }
  }

  private syncStateAnimation(force = false): void {
    if (force) {
      this.temporaryOverrideUntil = 0;
    }
    if (this.isSitting && this.reactionState === 'idle') {
      this.enterSittingAnimation(true);
      return;
    }

    const is2H =
      this.config.weaponStyle === 'heavy' &&
      (this.config.heroClass === 'knight' || this.config.heroClass === 'barbarian');

    switch (this.reactionState) {
      case 'listening':
        this.setSittingInternal(false);
        this.playClip(['Wave', 'Spellcast_Raise', 'Interact', 'Idle']);
        break;
      case 'thinking':
        this.setSittingInternal(false);
        this.playClip(['Spellcasting', 'Interact', 'Yes', 'Idle']);
        break;
      case 'working':
        this.setSittingInternal(false);
        this.playClip(['Running_A', 'Running', 'Walking_A', 'Idle']);
        break;
      case 'alert':
        this.setSittingInternal(false);
        this.playClip(['Blocking', 'No', 'Block', 'Idle']);
        break;
      default:
        // Environment-flavored idle stance when in Café vs Workstations
        if (this.activeSubZone === 'lounge' && this.opts.framing === 'full_pet') {
          this.playClip(['Unarmed_Idle', 'Idle']);
        } else {
          this.playClip(is2H ? ['2H_Melee_Idle', 'Idle'] : ['Idle']);
        }
        break;
    }
  }

  private triggerSporadicZoneGesture(): void {
    if (!this.mixer || this.isSitting || this.reactionState !== 'idle') return;
    const pool = ZONE_SPORADIC_CLIPS[this.activeSubZone] || ZONE_SPORADIC_CLIPS.bancada;
    const choice = pool[Math.floor(Math.random() * pool.length)];
    const resolved = this.resolveClipNameForKey(choice);
    if (!resolved) return;

    // 'Dance' in RobotExpressive is a looping clip, so cap it at 2.4s; one-shot clips finish cleanly via 'finished'
    if (resolved === 'Dance') {
      this.playClip(['Dance'], false, 2.4);
    } else {
      this.playClip([resolved], true, 3.5);
    }
  }

  public triggerHeroAction(action: HeroActionTrigger): void {
    if (action === 'sit') {
      if (this.isSitting) {
        this.exitSittingAnimation();
      } else {
        this.setSittingInternal(true);
        this.enterSittingAnimation(false);
      }
      return;
    }

    // Any active action stands the hero up first
    if (this.isSitting) {
      this.setSittingInternal(false);
    }

    if (action === 'cheer') {
      this.playClip(['Cheer', 'ThumbsUp', 'Wave'], true, 2.8);
    } else if (action === 'jump') {
      this.playClip(['Jump_Full_Short', 'Jump', 'WalkJump'], true, 1.8);
    } else if (action === 'run') {
      this.playClip(['Running_A', 'Running'], false, 2.6);
    } else if (action === 'attack') {
      const cls = this.config.heroClass;
      if (cls === 'mage') {
        this.playClip(['Spellcast_Shoot', 'Spellcast_Long', 'Cheer'], true, 2.2);
      } else if (cls === 'rogue' && this.config.weaponStyle !== 'alt') {
        this.playClip(
          ['1H_Ranged_Shoot', '2H_Ranged_Shoot', '1H_Melee_Attack_Slice_Diagonal'],
          true,
          2.0
        );
      } else if (this.config.weaponStyle === 'heavy') {
        this.playClip(['2H_Melee_Attack_Spin', '2H_Melee_Attack_Slice', 'Punch'], true, 2.2);
      } else {
        this.playClip(
          ['1H_Melee_Attack_Slice_Diagonal', '1H_Melee_Attack_Chop', 'Punch'],
          true,
          2.0
        );
      }
    }
  }

  public updateConfig(nextConfig: AdventureHeroConfigDto): void {
    const classChanged = nextConfig.heroClass !== this.loadedClass;
    const auraChanged =
      nextConfig.auraColor !== this.config.auraColor || classChanged;
    this.config = { ...nextConfig };

    if (auraChanged) {
      this.rebuildAuraRing();
    }
    if (classChanged) {
      this.loadHeroModel(this.config.heroClass);
    } else {
      this.applyEquipmentAndTint();
      if (!this.isSitting) {
        this.syncStateAnimation(true);
      }
    }
  }

  public setReactionState(state: MascotReactionState): void {
    if (this.reactionState === state) return;
    this.reactionState = state;
    if (state !== 'idle') {
      this.setSittingInternal(false);
    }
    this.syncStateAnimation(true);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    if (this.opts.container.offsetParent === null) {
      return;
    }

    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.getElapsedTime();

    if (!this.isSitting && this.temporaryOverrideUntil > 0 && elapsed >= this.temporaryOverrideUntil) {
      this.temporaryOverrideUntil = 0;
      this.syncStateAnimation(true);
    }

    // Autonomous sporadic environment-aware animations while idle & standing!
    if (
      !this.isSitting &&
      this.reactionState === 'idle' &&
      this.temporaryOverrideUntil === 0 &&
      elapsed >= this.nextSporadicAt
    ) {
      this.nextSporadicAt = elapsed + 10 + Math.random() * 11;
      if (this.opts.framing !== 'bust_header') {
        this.triggerSporadicZoneGesture();
      }
    }

    if (this.mixer) {
      this.mixer.update(dt);
    }

    // Gentle seated breathing bob for RobotExpressive while clamped in 'Sitting' pose
    if (this.heroRoot) {
      if (this.isSitting && this.loadedClass === 'guardian_tech') {
        this.heroRoot.position.y = Math.sin(elapsed * 2.1) * 0.025;
      } else {
        this.heroRoot.position.y = 0;
      }
    }

    this.auraGroup.rotation.y = elapsed * 0.9;

    if (this.opts.interactiveRotate) {
      this.stageGroup.rotation.y = this.manualYaw;
    } else {
      this.stageGroup.rotation.y = this.pointerX * 0.28;
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.renderer.dispose();
  }
}
