import * as THREE from 'three';
import type { RobloxAvatarConfigDto } from '../shared/types';
import type { MascotReactionState } from './mascotSvg';

export type RobloxEmote = 'none' | 'wave' | 'jump' | 'dance';

export interface RobloxViewportOptions {
  container: HTMLElement;
  width: number;
  height: number;
  framing: 'full_pet' | 'bust_header' | 'wardrobe_turntable';
  interactiveRotate?: boolean;
}

function createRoundedBoxGeometry(
  w: number,
  h: number,
  d: number,
  bevel = 0.07
): THREE.BufferGeometry {
  // Extruded rounded rectangle gives authentic glossy beveled Roblox block limbs!
  const shape = new THREE.Shape();
  const hw = w / 2 - bevel;
  const hh = h / 2 - bevel;
  shape.moveTo(-hw, -hh - bevel);
  shape.lineTo(hw, -hh - bevel);
  shape.quadraticCurveTo(hw + bevel, -hh - bevel, hw + bevel, -hh);
  shape.lineTo(hw + bevel, hh);
  shape.quadraticCurveTo(hw + bevel, hh + bevel, hw, hh + bevel);
  shape.lineTo(-hw, hh + bevel);
  shape.quadraticCurveTo(-hw - bevel, hh + bevel, -hw - bevel, hh);
  shape.lineTo(-hw - bevel, -hh);
  shape.quadraticCurveTo(-hw - bevel, -hh - bevel, -hw, -hh - bevel);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: d - bevel * 2,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel
  });
  geom.center();
  return geom;
}

function drawRobloxFaceCanvas(
  canvas: HTMLCanvasElement,
  cfg: RobloxAvatarConfigDto,
  state: MascotReactionState,
  isBlinking: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;

  // Base skin wrap around the head cylinder
  ctx.fillStyle = cfg.skinColor || '#F5CD30';
  ctx.fillRect(0, 0, W, H);

  // Cylinder UV center front is at X = W * 0.5
  const cx = W * 0.5;
  const cy = H * 0.52;

  const isBotLed = cfg.faceStyle === 'bot_led';
  const ink = isBotLed ? cfg.hatColor || '#BAD405' : '#14181F';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (isBotLed) {
    // Dark visor screen panel on face
    ctx.fillStyle = '#0B131E';
    ctx.beginPath();
    ctx.roundRect(cx - 58, cy - 38, 116, 76, 18);
    ctx.fill();
  }

  // EYES
  const leftX = cx - 25;
  const rightX = cx + 25;
  const eyeY = cy - 10;

  if (isBlinking) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(leftX - 10, eyeY);
    ctx.lineTo(leftX + 10, eyeY);
    ctx.moveTo(rightX - 10, eyeY);
    ctx.lineTo(rightX + 10, eyeY);
    ctx.stroke();
  } else if (state === 'working') {
    // Focused > < Roblox action eyes
    ctx.strokeStyle = ink;
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(leftX - 9, eyeY - 8);
    ctx.lineTo(leftX + 7, eyeY);
    ctx.lineTo(leftX - 9, eyeY + 8);
    ctx.moveTo(rightX + 9, eyeY - 8);
    ctx.lineTo(rightX - 7, eyeY);
    ctx.lineTo(rightX + 9, eyeY + 8);
    ctx.stroke();
  } else if (state === 'alert') {
    // Raised eyebrows + wide alert eyes
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(leftX - 11, eyeY - 17);
    ctx.lineTo(leftX + 9, eyeY - 13);
    ctx.moveTo(rightX + 11, eyeY - 17);
    ctx.lineTo(rightX - 9, eyeY - 13);
    ctx.stroke();

    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.ellipse(leftX, eyeY, 8, 11, 0, 0, Math.PI * 2);
    ctx.ellipse(rightX, eyeY, 8, 11, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const offsetX = state === 'thinking' ? 4 : 0;
    const offsetY = state === 'thinking' ? -4 : 0;

    if (cfg.faceStyle === 'cool') {
      // Classic Roblox "Check It" eyebrows
      ctx.strokeStyle = ink;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(leftX - 11, eyeY - 13);
      ctx.lineTo(leftX + 10, eyeY - 15);
      ctx.moveTo(rightX - 9, eyeY - 16);
      ctx.lineTo(rightX + 11, eyeY - 11);
      ctx.stroke();
    }

    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.ellipse(leftX + offsetX, eyeY + offsetY, 7.5, 11.5, 0, 0, Math.PI * 2);
    ctx.ellipse(rightX + offsetX, eyeY + offsetY, 7.5, 11.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eye specular shine dot
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(leftX + offsetX - 2.5, eyeY + offsetY - 4, 2.8, 0, Math.PI * 2);
    ctx.arc(rightX + offsetX - 2.5, eyeY + offsetY - 4, 2.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // MOUTH
  const mouthY = cy + 20;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 5.5;

  if (state === 'listening') {
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + 2, 11, 9, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (state === 'alert') {
    ctx.beginPath();
    ctx.roundRect(cx - 13, mouthY - 4, 26, 12, 6);
    ctx.stroke();
  } else if (state === 'thinking') {
    ctx.beginPath();
    ctx.moveTo(cx - 15, mouthY + 2);
    ctx.quadraticCurveTo(cx - 4, mouthY - 4, cx + 14, mouthY + 3);
    ctx.stroke();
  } else if (cfg.faceStyle === 'happy') {
    // Big Roblox :D grin with white teeth bar
    ctx.fillStyle = '#14181F';
    ctx.beginPath();
    ctx.arc(cx, mouthY - 3, 21, 0, Math.PI, false);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx - 16, mouthY - 2, 32, 7);
  } else if (cfg.faceStyle === 'cool') {
    // Confident side smirk
    ctx.beginPath();
    ctx.moveTo(cx - 18, mouthY + 2);
    ctx.quadraticCurveTo(cx + 2, mouthY + 12, cx + 21, mouthY - 5);
    ctx.stroke();
  } else {
    // Classic Iconic Roblox Smile!
    ctx.beginPath();
    ctx.arc(cx, mouthY - 6, 20, 0.18 * Math.PI, 0.82 * Math.PI, false);
    ctx.stroke();
  }

  ctx.restore();
}

function drawShirtFrontTexture(cfg: RobloxAvatarConfigDto): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = cfg.shirtColor || '#0D69AC';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle collar V/crew shadow
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.arc(128, 0, 44, 0, Math.PI);
  ctx.fill();

  const accent = cfg.hatColor || '#BAD405';

  if (cfg.shirtBadge === 'diefra') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.roundRect(42, 68, 172, 64, 12);
    ctx.fill();

    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 26px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('DIEFRA', 128, 102);

    ctx.fillStyle = accent;
    ctx.font = 'bold 15px "Segoe UI", sans-serif';
    ctx.fillText('TI INFRA', 128, 122);
  } else if (cfg.shirtBadge === 'roblox_r') {
    // Classic tilted square Blox badge on left chest
    ctx.save();
    ctx.translate(82, 86);
    ctx.rotate(0.24);
    ctx.fillStyle = accent;
    ctx.fillRect(-24, -24, 48, 48);
    ctx.fillStyle = cfg.shirtColor || '#0D69AC';
    ctx.fillRect(-9, -9, 18, 18);
    ctx.restore();
  } else if (cfg.shirtBadge === 'terminal') {
    ctx.fillStyle = '#090D16';
    ctx.beginPath();
    ctx.roundRect(58, 66, 140, 74, 12);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.font = 'bold 38px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('>_', 128, 116);
  }

  // Bottom hem line
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 240, 256, 16);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class RobloxCharacterViewport {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly rootGroup = new THREE.Group();

  private headPivot = new THREE.Group();
  private torsoGroup = new THREE.Group();
  private leftArmPivot = new THREE.Group();
  private rightArmPivot = new THREE.Group();
  private leftLegPivot = new THREE.Group();
  private rightLegPivot = new THREE.Group();
  private accessoriesGroup = new THREE.Group();
  private backGroup = new THREE.Group();

  private faceCanvas: HTMLCanvasElement;
  private faceTexture: THREE.CanvasTexture;

  private config: RobloxAvatarConfigDto;
  private reactionState: MascotReactionState = 'idle';
  private activeEmote: RobloxEmote = 'none';
  private emoteStartSec = 0;

  private pointerTargetX = 0;
  private pointerTargetY = 0;
  private manualYaw = 0;
  private isDraggingTurntable = false;
  private dragLastX = 0;

  private lastBlinkSec = 0;
  private isBlinking = false;
  private rafId = 0;
  private readonly clock = new THREE.Clock();

  constructor(
    private readonly opts: RobloxViewportOptions,
    initialConfig: RobloxAvatarConfigDto
  ) {
    this.config = { ...initialConfig };

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      34,
      opts.width / opts.height,
      0.1,
      50
    );
    this.applyCameraFraming();

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'low-power'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(opts.width, opts.height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);

    opts.container.innerHTML = '';
    opts.container.appendChild(this.renderer.domElement);

    // Bright playful Roblox Studio lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x223344, 1.35);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(3.5, 6, 5);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x88ccff, 0.55);
    rimLight.position.set(-4, 3, -4);
    this.scene.add(rimLight);

    this.faceCanvas = document.createElement('canvas');
    this.faceCanvas.width = 512;
    this.faceCanvas.height = 256;
    this.faceTexture = new THREE.CanvasTexture(this.faceCanvas);
    this.faceTexture.colorSpace = THREE.SRGBColorSpace;

    this.scene.add(this.rootGroup);
    this.rebuildCharacterMeshes();
    this.bindInteractions();
    this.animate();
  }

  private applyCameraFraming(): void {
    if (this.opts.framing === 'bust_header') {
      this.camera.position.set(0, 1.05, 4.35);
      this.camera.lookAt(0, 0.85, 0);
    } else if (this.opts.framing === 'wardrobe_turntable') {
      this.camera.position.set(0, 0.15, 7.3);
      this.camera.lookAt(0, 0.05, 0);
    } else {
      // Full-body desktop floating pet!
      this.camera.position.set(0, 0.15, 7.15);
      this.camera.lookAt(0, 0.05, 0);
    }
  }

  private bindInteractions(): void {
    window.addEventListener('mousemove', (ev) => {
      if (this.isDraggingTurntable) {
        const dx = ev.clientX - this.dragLastX;
        this.dragLastX = ev.clientX;
        this.manualYaw += dx * 0.015;
        return;
      }
      this.pointerTargetX = (ev.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      this.pointerTargetY = (ev.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    });

    if (this.opts.interactiveRotate) {
      const dom = this.renderer.domElement;
      dom.style.cursor = 'grab';
      dom.addEventListener('mousedown', (ev) => {
        this.isDraggingTurntable = true;
        this.dragLastX = ev.clientX;
        dom.style.cursor = 'grabbing';
      });
      window.addEventListener('mouseup', () => {
        if (this.isDraggingTurntable) {
          this.isDraggingTurntable = false;
          dom.style.cursor = 'grab';
        }
      });
    }
  }

  private disposeGroupChildren(grp: THREE.Group): void {
    while (grp.children.length > 0) {
      const child = grp.children[0];
      grp.remove(child);
    }
  }

  private rebuildCharacterMeshes(): void {
    this.disposeGroupChildren(this.rootGroup);

    this.headPivot = new THREE.Group();
    this.torsoGroup = new THREE.Group();
    this.leftArmPivot = new THREE.Group();
    this.rightArmPivot = new THREE.Group();
    this.leftLegPivot = new THREE.Group();
    this.rightLegPivot = new THREE.Group();
    this.accessoriesGroup = new THREE.Group();
    this.backGroup = new THREE.Group();

    const skinMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.config.skinColor || '#F5CD30'),
      roughness: 0.3,
      metalness: 0.04
    });

    const shirtPlainMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.config.shirtColor || '#0D69AC'),
      roughness: 0.36,
      metalness: 0.05
    });

    const shirtFrontTex = drawShirtFrontTexture(this.config);
    const shirtFrontMat = new THREE.MeshStandardMaterial({
      map: shirtFrontTex,
      roughness: 0.36,
      metalness: 0.05
    });

    const pantsMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.config.pantsColor || '#4B974B'),
      roughness: 0.38,
      metalness: 0.04
    });

    const hatMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.config.hatColor || '#BAD405'),
      roughness: 0.25,
      metalness: 0.15
    });

    const darkTechMat = new THREE.MeshStandardMaterial({
      color: 0x151b26,
      roughness: 0.32,
      metalness: 0.25
    });

    // 1. TORSO (Classic Roblox 1.6 x 1.68 x 0.82)
    const torsoMesh = new THREE.Mesh(
      createRoundedBoxGeometry(1.6, 1.68, 0.82, 0.08),
      shirtPlainMat
    );
    this.torsoGroup.add(torsoMesh);

    // Front decal plate on torso for crisp Diefra / Roblox emblem
    const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 1.48), shirtFrontMat);
    frontPlate.position.set(0, 0, 0.415);
    this.torsoGroup.add(frontPlate);

    this.torsoGroup.position.set(0, 0.18, 0);
    this.rootGroup.add(this.torsoGroup);

    // 2. HEAD (Iconic Roblox beveled cylinder head!)
    drawRobloxFaceCanvas(this.faceCanvas, this.config, this.reactionState, this.isBlinking);
    this.faceTexture.needsUpdate = true;

    const headSideMat = new THREE.MeshStandardMaterial({
      map: this.faceTexture,
      roughness: 0.28,
      metalness: 0.04
    });

    const headCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.56, 0.56, 0.86, 36),
      [headSideMat, skinMat, skinMat]
    );
    // Align Cylinder UV center to face +Z camera!
    headCyl.rotation.y = -Math.PI / 2;
    headCyl.position.y = 0.56;
    this.headPivot.add(headCyl);

    // Rounded top & bottom bevel caps on Roblox head
    const topDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.555, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.38),
      skinMat
    );
    topDome.position.y = 0.86;
    topDome.scale.set(1, 0.32, 1);
    this.headPivot.add(topDome);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.2, 20), skinMat);
    neck.position.y = 0.08;
    this.headPivot.add(neck);

    this.buildHeadAccessories(skinMat, hatMat, darkTechMat);
    this.headPivot.add(this.accessoriesGroup);

    this.headPivot.position.set(0, 0.84, 0);
    this.torsoGroup.add(this.headPivot);

    // 3. ARMS (Short-sleeve Roblox style: upper sleeve in shirtColor, blocky hand in skinColor!)
    const buildArm = (): THREE.Group => {
      const g = new THREE.Group();
      const sleeve = new THREE.Mesh(
        createRoundedBoxGeometry(0.72, 0.72, 0.76, 0.07),
        shirtPlainMat
      );
      sleeve.position.y = -0.24;
      const forearm = new THREE.Mesh(
        createRoundedBoxGeometry(0.68, 0.98, 0.72, 0.07),
        skinMat
      );
      forearm.position.y = -0.98;
      g.add(sleeve, forearm);
      return g;
    };

    const leftArm = buildArm();
    this.leftArmPivot.add(leftArm);
    this.leftArmPivot.position.set(-1.19, 0.72, 0);
    this.torsoGroup.add(this.leftArmPivot);

    const rightArm = buildArm();
    this.rightArmPivot.add(rightArm);
    this.rightArmPivot.position.set(1.19, 0.72, 0);
    this.torsoGroup.add(this.rightArmPivot);

    // 4. LEGS
    const buildLeg = (): THREE.Group => {
      const g = new THREE.Group();
      const leg = new THREE.Mesh(
        createRoundedBoxGeometry(0.75, 1.56, 0.8, 0.07),
        pantsMat
      );
      leg.position.y = -0.78;
      const shoe = new THREE.Mesh(
        createRoundedBoxGeometry(0.77, 0.24, 0.88, 0.05),
        darkTechMat
      );
      shoe.position.set(0, -1.5, 0.04);
      g.add(leg, shoe);
      return g;
    };

    this.leftLegPivot.add(buildLeg());
    this.leftLegPivot.position.set(-0.41, -0.84, 0);
    this.torsoGroup.add(this.leftLegPivot);

    this.rightLegPivot.add(buildLeg());
    this.rightLegPivot.position.set(0.41, -0.84, 0);
    this.torsoGroup.add(this.rightLegPivot);

    // 5. BACK ITEMS (Backpack / Jetpack / Cape)
    this.buildBackItem(hatMat, darkTechMat);
    this.torsoGroup.add(this.backGroup);

    // Soft ground shadow disc under feet in full-body modes
    if (this.opts.framing !== 'bust_header') {
      const shadowCanvas = document.createElement('canvas');
      shadowCanvas.width = 128;
      shadowCanvas.height = 128;
      const sctx = shadowCanvas.getContext('2d')!;
      const grad = sctx.createRadialGradient(64, 64, 8, 64, 64, 60);
      grad.addColorStop(0, 'rgba(0,0,0,0.45)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, 128, 128);
      const shadowDisc = new THREE.Mesh(
        new THREE.PlaneGeometry(2.6, 1.8),
        new THREE.MeshBasicMaterial({
          map: new THREE.CanvasTexture(shadowCanvas),
          transparent: true,
          depthWrite: false
        })
      );
      shadowDisc.rotation.x = -Math.PI / 2;
      shadowDisc.position.set(0, -2.32, 0);
      this.rootGroup.add(shadowDisc);
    }
  }

  private buildHeadAccessories(
    skinMat: THREE.Material,
    hatMat: THREE.Material,
    darkMat: THREE.Material
  ): void {
    const hat = this.config.hatStyle;

    if (hat === 'none') {
      // Iconic Roblox Head Stud!
      const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.1, 20), skinMat);
      stud.position.y = 1.04;
      this.accessoriesGroup.add(stud);
    } else if (hat === 'headphones') {
      // Gamer / IT Infra Headset with glowing earcup rings + boom mic!
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.63, 0.065, 12, 32, Math.PI),
        darkMat
      );
      band.position.y = 0.62;
      this.accessoriesGroup.add(band);

      for (const side of [-1, 1]) {
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 24), darkMat);
        cup.rotation.z = Math.PI / 2;
        cup.position.set(side * 0.62, 0.56, 0);
        const glowRing = new THREE.Mesh(
          new THREE.CylinderGeometry(0.19, 0.19, 0.2, 24),
          hatMat
        );
        glowRing.rotation.z = Math.PI / 2;
        glowRing.position.set(side * 0.63, 0.56, 0);
        this.accessoriesGroup.add(cup, glowRing);
      }

      // Boom microphone on left side
      const micArm = new THREE.Mesh(
        createRoundedBoxGeometry(0.06, 0.06, 0.48, 0.02),
        darkMat
      );
      micArm.position.set(-0.56, 0.36, 0.26);
      micArm.rotation.y = 0.35;
      const micTip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 12), hatMat);
      micTip.position.set(-0.42, 0.34, 0.48);
      this.accessoriesGroup.add(micArm, micTip);
    } else if (hat === 'cap') {
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.6, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
        hatMat
      );
      dome.position.y = 0.8;
      const brim = new THREE.Mesh(
        createRoundedBoxGeometry(0.96, 0.09, 0.58, 0.03),
        hatMat
      );
      brim.position.set(0, 0.82, 0.45);
      brim.rotation.x = 0.12;
      this.accessoriesGroup.add(dome, brim);
    } else if (hat === 'hard_hat') {
      // Engineering Hard Hat (Capacete de Engenharia Diefra!)
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.63, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.5),
        hatMat
      );
      dome.position.y = 0.82;
      const ridge = new THREE.Mesh(
        createRoundedBoxGeometry(0.18, 0.16, 1.12, 0.04),
        hatMat
      );
      ridge.position.set(0, 1.32, 0);
      const brim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.72, 0.76, 0.08, 28),
        hatMat
      );
      brim.position.set(0, 0.82, 0.06);
      this.accessoriesGroup.add(dome, ridge, brim);
    } else if (hat === 'hair_spiky') {
      const hairBase = new THREE.Mesh(
        createRoundedBoxGeometry(1.18, 0.34, 1.18, 0.08),
        hatMat
      );
      hairBase.position.y = 0.98;
      this.accessoriesGroup.add(hairBase);
      const spikes = [
        [-0.32, 1.18, 0.22, -0.25, 0.2],
        [0, 1.24, 0.28, -0.3, 0],
        [0.32, 1.18, 0.22, -0.25, -0.2],
        [-0.25, 1.2, -0.2, 0.2, 0.15],
        [0.25, 1.2, -0.2, 0.2, -0.15]
      ];
      for (const [sx, sy, sz, rx, rz] of spikes) {
        const sp = new THREE.Mesh(createRoundedBoxGeometry(0.38, 0.34, 0.42, 0.06), hatMat);
        sp.position.set(sx, sy, sz);
        sp.rotation.set(rx, 0, rz);
        this.accessoriesGroup.add(sp);
      }
    } else if (hat === 'crown') {
      const goldMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        roughness: 0.2,
        metalness: 0.75
      });
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(0.58, 0.54, 0.28, 24),
        goldMat
      );
      ring.position.y = 1.06;
      this.accessoriesGroup.add(ring);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.3, 4), goldMat);
        tip.position.set(Math.sin(ang) * 0.48, 1.32, Math.cos(ang) * 0.48);
        this.accessoriesGroup.add(tip);
      }
    }

    // Face Accessories
    const faceAcc = this.config.faceAccessory;
    if (faceAcc === 'glasses') {
      const bridge = new THREE.Mesh(createRoundedBoxGeometry(0.24, 0.07, 0.08, 0.02), darkMat);
      bridge.position.set(0, 0.62, 0.58);
      this.accessoriesGroup.add(bridge);
      for (const side of [-1, 1]) {
        const rim = new THREE.Mesh(createRoundedBoxGeometry(0.4, 0.28, 0.09, 0.03), darkMat);
        rim.position.set(side * 0.27, 0.61, 0.57);
        const lens = new THREE.Mesh(
          new THREE.PlaneGeometry(0.3, 0.19),
          new THREE.MeshBasicMaterial({
            color: 0xa5f3fc,
            transparent: true,
            opacity: 0.32
          })
        );
        lens.position.set(side * 0.27, 0.61, 0.62);
        this.accessoriesGroup.add(rim, lens);
      }
    } else if (faceAcc === 'shades') {
      const bar = new THREE.Mesh(createRoundedBoxGeometry(1.08, 0.1, 0.14, 0.02), darkMat);
      bar.position.set(0, 0.69, 0.57);
      const leftShade = new THREE.Mesh(
        createRoundedBoxGeometry(0.44, 0.26, 0.14, 0.03),
        darkMat
      );
      leftShade.position.set(-0.27, 0.6, 0.58);
      const rightShade = new THREE.Mesh(
        createRoundedBoxGeometry(0.44, 0.26, 0.14, 0.03),
        darkMat
      );
      rightShade.position.set(0.27, 0.6, 0.58);
      this.accessoriesGroup.add(bar, leftShade, rightShade);
    } else if (faceAcc === 'visor') {
      const visorMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(this.config.hatColor || '#BAD405'),
        emissive: new THREE.Color(this.config.hatColor || '#BAD405'),
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.78,
        roughness: 0.12
      });
      const visor = new THREE.Mesh(
        new THREE.CylinderGeometry(0.61, 0.61, 0.32, 28, 1, false, -Math.PI * 0.36, Math.PI * 0.72),
        visorMat
      );
      visor.position.set(0, 0.61, 0.02);
      this.accessoriesGroup.add(visor);
    }
  }

  private buildBackItem(hatMat: THREE.Material, darkMat: THREE.Material): void {
    const item = this.config.backItem;
    if (item === 'backpack') {
      const pack = new THREE.Mesh(
        createRoundedBoxGeometry(1.18, 1.24, 0.48, 0.08),
        darkMat
      );
      pack.position.set(0, 0.08, -0.62);
      const pocket = new THREE.Mesh(
        createRoundedBoxGeometry(0.92, 0.56, 0.18, 0.05),
        hatMat
      );
      pocket.position.set(0, -0.16, -0.88);
      this.backGroup.add(pack, pocket);
    } else if (item === 'jetpack') {
      const silverMat = new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.25,
        metalness: 0.65
      });
      const flameMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const bridge = new THREE.Mesh(createRoundedBoxGeometry(0.9, 0.5, 0.26, 0.04), darkMat);
      bridge.position.set(0, 0.15, -0.52);
      this.backGroup.add(bridge);
      for (const side of [-1, 1]) {
        const tank = new THREE.Mesh(
          new THREE.CylinderGeometry(0.24, 0.24, 1.25, 20),
          silverMat
        );
        tank.position.set(side * 0.36, 0.1, -0.66);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.28, 20), hatMat);
        cap.position.set(side * 0.36, 0.86, -0.66);
        const flame = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.36, 14), flameMat);
        flame.rotation.x = Math.PI;
        flame.position.set(side * 0.36, -0.66, -0.66);
        this.backGroup.add(tank, cap, flame);
      }
    } else if (item === 'cape') {
      const cape = new THREE.Mesh(
        createRoundedBoxGeometry(1.48, 2.35, 0.08, 0.03),
        hatMat
      );
      cape.position.set(0, -0.45, -0.56);
      cape.rotation.x = 0.14;
      this.backGroup.add(cape);
    }
  }

  public updateConfig(nextConfig: RobloxAvatarConfigDto): void {
    this.config = { ...nextConfig };
    this.rebuildCharacterMeshes();
  }

  public setReactionState(nextState: MascotReactionState): void {
    if (this.reactionState === nextState) return;
    this.reactionState = nextState;
    drawRobloxFaceCanvas(this.faceCanvas, this.config, this.reactionState, this.isBlinking);
    this.faceTexture.needsUpdate = true;
  }

  public triggerEmote(emote: RobloxEmote): void {
    this.activeEmote = emote;
    this.emoteStartSec = this.clock.getElapsedTime();
  }

  public resize(width: number, height: number): void {
    this.opts.width = width;
    this.opts.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    if (this.opts.container.offsetParent === null) {
      return;
    }
    const t = this.clock.getElapsedTime();

    // Periodic natural eye blink
    if (!this.isBlinking && t - this.lastBlinkSec > 3.8) {
      this.isBlinking = true;
      this.lastBlinkSec = t;
      drawRobloxFaceCanvas(this.faceCanvas, this.config, this.reactionState, true);
      this.faceTexture.needsUpdate = true;
    } else if (this.isBlinking && t - this.lastBlinkSec > 0.14) {
      this.isBlinking = false;
      drawRobloxFaceCanvas(this.faceCanvas, this.config, this.reactionState, false);
      this.faceTexture.needsUpdate = true;
    }

    // Reset baseline transforms
    let rootY = 0;
    let torsoPitch = 0;
    let headYaw = this.pointerTargetX * 0.34;
    let headPitch = this.pointerTargetY * 0.18;
    let leftArmX = Math.sin(t * 2.1) * 0.08;
    let leftArmZ = 0.05;
    let rightArmX = -Math.sin(t * 2.1) * 0.08;
    let rightArmZ = -0.05;
    let leftLegX = 0;
    let rightLegX = 0;

    // Breathing bob
    rootY = Math.sin(t * 2.3) * 0.05;

    // Emotes (Wave / Jump / Dance)
    if (this.activeEmote !== 'none') {
      const dt = t - this.emoteStartSec;
      if (this.activeEmote === 'wave' && dt < 1.8) {
        rightArmX = -2.55;
        rightArmZ = -0.35 + Math.sin(dt * 14) * 0.28;
      } else if (this.activeEmote === 'jump' && dt < 0.85) {
        const jumpArc = Math.sin((dt / 0.85) * Math.PI);
        rootY += jumpArc * 0.85;
        leftArmX = -2.2 * jumpArc;
        rightArmX = -2.2 * jumpArc;
        leftLegX = 0.35 * jumpArc;
        rightLegX = -0.35 * jumpArc;
      } else if (this.activeEmote === 'dance' && dt < 3.0) {
        rootY = Math.abs(Math.sin(dt * 8)) * 0.25;
        this.torsoGroup.rotation.z = Math.sin(dt * 8) * 0.12;
        leftArmX = -1.9 + Math.sin(dt * 8) * 0.6;
        rightArmX = -1.9 - Math.sin(dt * 8) * 0.6;
        leftLegX = Math.sin(dt * 8) * 0.45;
        rightLegX = -Math.sin(dt * 8) * 0.45;
      } else {
        this.activeEmote = 'none';
        this.torsoGroup.rotation.z = 0;
      }
    }

    // Reactive operational states
    if (this.reactionState === 'listening') {
      torsoPitch = 0.08;
      rightArmX = -1.95;
      rightArmZ = 0.38; // Hand cupped near ear!
      headYaw = 0.16;
      headPitch = -0.06;
    } else if (this.reactionState === 'thinking') {
      rightArmX = -1.55;
      rightArmZ = 0.45; // Blocky hand resting on chin!
      headYaw = 0.22;
      headPitch = -0.18;
    } else if (this.reactionState === 'working') {
      // Rapid Roblox typing / building arms!
      leftArmX = -1.25 + Math.sin(t * 20) * 0.22;
      rightArmX = -1.25 + Math.cos(t * 20) * 0.22;
      leftLegX = Math.sin(t * 9) * 0.2;
      rightLegX = -Math.sin(t * 9) * 0.2;
      rootY = Math.abs(Math.sin(t * 9)) * 0.08;
    } else if (this.reactionState === 'alert') {
      rightArmX = -2.6;
      rightArmZ = -0.15;
      headYaw = Math.sin(t * 8) * 0.12;
    }

    this.rootGroup.position.y = rootY;
    if (this.opts.interactiveRotate) {
      this.rootGroup.rotation.y = this.manualYaw;
    } else {
      this.rootGroup.rotation.y = this.pointerTargetX * 0.18;
    }

    this.torsoGroup.rotation.x = torsoPitch;
    this.headPivot.rotation.y = headYaw;
    this.headPivot.rotation.x = headPitch;

    this.leftArmPivot.rotation.x = leftArmX;
    this.leftArmPivot.rotation.z = leftArmZ;
    this.rightArmPivot.rotation.x = rightArmX;
    this.rightArmPivot.rotation.z = rightArmZ;

    this.leftLegPivot.rotation.x = leftLegX;
    this.rightLegPivot.rotation.x = rightLegX;

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.renderer.dispose();
  }
}
