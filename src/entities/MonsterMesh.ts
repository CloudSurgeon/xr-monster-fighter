import * as THREE from 'three';
import type { FighterId } from '../game/types';
import type { Fighter } from '../game/Fighter';

let sharedGlowTexture: THREE.CanvasTexture | null = null;

export function createGlowTexture(): THREE.CanvasTexture {
  if (sharedGlowTexture) return sharedGlowTexture;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.02,
      size / 2,
      size / 2,
      size * 0.5,
    );
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.82)');
    grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.25)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  sharedGlowTexture = new THREE.CanvasTexture(canvas);
  sharedGlowTexture.colorSpace = THREE.SRGBColorSpace;
  return sharedGlowTexture;
}

interface MaterialCacheEntry {
  mat: THREE.MeshStandardMaterial;
  baseEmissive: THREE.Color;
  baseEmissiveIntensity: number;
  baseColor: THREE.Color;
}

interface AfterimageEntry {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
}

export class MonsterRig {
  public readonly id: FighterId;
  public readonly root = new THREE.Group();
  public readonly audioAnchor = new THREE.Group();

  private readonly bodyPivot = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly jaw = new THREE.Group();
  private readonly leftArm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly leftLeg = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly tailOrSpines = new THREE.Group();

  private readonly shieldMesh: THREE.Mesh;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  private readonly shieldCoreMat: THREE.MeshBasicMaterial;
  private readonly parryRing: THREE.Mesh;
  private readonly parryRingMat: THREE.MeshBasicMaterial;

  private readonly telegraphGroup = new THREE.Group();
  private readonly telegraphRingMat: THREE.MeshBasicMaterial;
  private readonly telegraphSprite: THREE.Sprite;
  private readonly telegraphSpriteMat: THREE.SpriteMaterial;

  private readonly slashArc: THREE.Mesh;
  private readonly slashArcMat: THREE.MeshBasicMaterial;
  private readonly specialAura: THREE.Mesh;
  private readonly specialAuraMat: THREE.MeshBasicMaterial;
  private readonly footRing: THREE.Mesh;
  private readonly footRingMat: THREE.MeshBasicMaterial;
  private readonly dizzyGroup = new THREE.Group();
  private readonly coreGlowSprite: THREE.Sprite;

  private readonly matCache: MaterialCacheEntry[] = [];
  private readonly afterimages: AfterimageEntry[] = [];
  private afterimageSpawnCooldown = 0;
  private afterimageCursor = 0;

  constructor(id: FighterId, arenaContainer: THREE.Group) {
    this.id = id;
    const isPlayer = id === 'player';

    this.audioAnchor.position.set(0, 0.16, 0);
    this.root.add(this.audioAnchor);
    this.root.add(this.bodyPivot);

    // High-contrast Micro-OLED-safe palettes (zero black or near-black surfaces)
    const armorColor = isPlayer ? 0xb4f7ff : 0xffd6bd;
    const armorEmissive = isPlayer ? 0x0088cc : 0xb32600;
    const accentColor = isPlayer ? 0x2aa8ff : 0xff7b00;
    const accentEmissive = isPlayer ? 0x0066ff : 0xff4500;
    const coreColor = isPlayer ? 0x00f5ff : 0xff2a4b;
    const brightTrim = isPlayer ? 0xe0ffff : 0xffda47;

    const armorMat = this.registerMaterial(
      new THREE.MeshStandardMaterial({
        color: armorColor,
        emissive: armorEmissive,
        emissiveIntensity: 0.48,
        roughness: 0.28,
        metalness: 0.42,
      }),
    );

    const accentMat = this.registerMaterial(
      new THREE.MeshStandardMaterial({
        color: accentColor,
        emissive: accentEmissive,
        emissiveIntensity: 0.85,
        roughness: 0.22,
        metalness: 0.48,
      }),
    );

    const coreMat = this.registerMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: coreColor,
        emissiveIntensity: 1.55,
        roughness: 0.12,
        metalness: 0.1,
      }),
    );

    const trimMat = this.registerMaterial(
      new THREE.MeshStandardMaterial({
        color: brightTrim,
        emissive: isPlayer ? 0x22e8ff : 0xff9b1f,
        emissiveIntensity: 1.0,
        roughness: 0.2,
        metalness: 0.35,
      }),
    );

    if (isPlayer) {
      this.buildVoltLynx(armorMat, accentMat, coreMat, trimMat);
    } else {
      this.buildMagmaRex(armorMat, accentMat, coreMat, trimMat);
    }

    // Core additive aura sprite embedded near chest for pop on optical see-through lenses
    const glowTex = createGlowTexture();
    const coreSpriteMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: coreColor,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.coreGlowSprite = new THREE.Sprite(coreSpriteMat);
    this.coreGlowSprite.position.set(0, 0.02, 0.058);
    this.coreGlowSprite.scale.set(isPlayer ? 0.15 : 0.18, isPlayer ? 0.15 : 0.18, 1);
    this.torso.add(this.coreGlowSprite);

    // Foot ownership ring on arena floor
    const footRingGeo = new THREE.RingGeometry(0.095, 0.125, 36);
    footRingGeo.rotateX(-Math.PI / 2);
    this.footRingMat = new THREE.MeshBasicMaterial({
      color: coreColor,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.footRing = new THREE.Mesh(footRingGeo, this.footRingMat);
    this.footRing.position.y = 0.008;
    this.root.add(this.footRing);

    // Energy block shield dome (hex wireframe + translucent inner shell)
    const shieldGeo = new THREE.IcosahedronGeometry(isPlayer ? 0.165 : 0.19, 1);
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: isPlayer ? 0x3ef8ff : 0xffaa30,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shieldMesh = new THREE.Mesh(shieldGeo, this.shieldMat);
    this.shieldMesh.position.set(0, 0.16, 0.09);
    this.shieldMesh.scale.set(0.95, 1.0, 0.55);
    this.shieldMesh.visible = false;

    this.shieldCoreMat = new THREE.MeshBasicMaterial({
      color: isPlayer ? 0x00e5ff : 0xff8022,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shieldInner = new THREE.Mesh(new THREE.SphereGeometry(isPlayer ? 0.15 : 0.175, 14, 12), this.shieldCoreMat);
    this.shieldMesh.add(shieldInner);
    this.bodyPivot.add(this.shieldMesh);

    // Timed parry ring flash (blazing white-gold)
    const parryGeo = new THREE.TorusGeometry(0.185, 0.012, 10, 40);
    this.parryRingMat = new THREE.MeshBasicMaterial({
      color: 0xfff59d,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.parryRing = new THREE.Mesh(parryGeo, this.parryRingMat);
    this.parryRing.position.set(0, 0.16, 0.135);
    this.parryRing.visible = false;
    this.bodyPivot.add(this.parryRing);

    // Heavy attack wind-up telegraph ring & bright beacon above head
    this.telegraphGroup.position.set(0, isPlayer ? 0.36 : 0.41, 0.02);
    this.telegraphRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd026,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const tRing = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.092, 32), this.telegraphRingMat);
    tRing.rotation.x = Math.PI / 2;
    this.telegraphGroup.add(tRing);

    const tHalo = new THREE.Mesh(
      new THREE.TorusGeometry(0.115, 0.008, 8, 32),
      this.telegraphRingMat,
    );
    tHalo.rotation.x = Math.PI / 2;
    this.telegraphGroup.add(tHalo);

    this.telegraphSpriteMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: isPlayer ? 0xffe44d : 0xff6229,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.telegraphSprite = new THREE.Sprite(this.telegraphSpriteMat);
    this.telegraphSprite.scale.set(0.24, 0.24, 1);
    this.telegraphGroup.add(this.telegraphSprite);
    this.telegraphGroup.visible = false;
    this.bodyPivot.add(this.telegraphGroup);

    // Sweeping slash arc for melee strikes
    const slashGeo = new THREE.RingGeometry(0.13, 0.255, 24, 1, -Math.PI * 0.45, Math.PI * 0.9);
    slashGeo.rotateX(-Math.PI / 2);
    this.slashArcMat = new THREE.MeshBasicMaterial({
      color: isPlayer ? 0x6efcff : 0xff9b38,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.slashArc = new THREE.Mesh(slashGeo, this.slashArcMat);
    this.slashArc.position.set(0, 0.16, 0.08);
    this.slashArc.visible = false;
    this.bodyPivot.add(this.slashArc);

    // Special nova shell
    this.specialAuraMat = new THREE.MeshBasicMaterial({
      color: isPlayer ? 0x3ef8ff : 0xff5a2b,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.specialAura = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), this.specialAuraMat);
    this.specialAura.position.y = 0.16;
    this.specialAura.visible = false;
    this.bodyPivot.add(this.specialAura);

    // Spinning dizzy stars for guard_broken / staggered states
    this.dizzyGroup.position.set(0, isPlayer ? 0.35 : 0.40, 0);
    const starMat = new THREE.MeshBasicMaterial({
      color: 0xffe44d,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
    });
    for (let i = 0; i < 4; i += 1) {
      const ang = (i / 4) * Math.PI * 2;
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.016, 0), starMat);
      star.position.set(Math.cos(ang) * 0.085, 0, Math.sin(ang) * 0.085);
      this.dizzyGroup.add(star);
    }
    this.dizzyGroup.visible = false;
    this.bodyPivot.add(this.dizzyGroup);

    // Two pooled additive dash afterimage silhouettes placed in arena container
    const ghostGeo = isPlayer
      ? new THREE.CapsuleGeometry(0.055, 0.11, 4, 8)
      : new THREE.CylinderGeometry(0.075, 0.065, 0.19, 8);
    for (let i = 0; i < 2; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: coreColor,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ghostGeo, mat);
      mesh.visible = false;
      arenaContainer.add(mesh);
      this.afterimages.push({ mesh, mat, life: 0 });
    }
  }

  private registerMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    this.matCache.push({
      mat,
      baseEmissive: mat.emissive.clone(),
      baseEmissiveIntensity: mat.emissiveIntensity,
      baseColor: mat.color.clone(),
    });
    return mat;
  }

  private buildVoltLynx(
    armorMat: THREE.MeshStandardMaterial,
    accentMat: THREE.MeshStandardMaterial,
    coreMat: THREE.MeshStandardMaterial,
    trimMat: THREE.MeshStandardMaterial,
  ): void {
    // Sleek agile cyber-beast (~0.29m tall)
    this.torso.position.set(0, 0.165, 0);
    this.bodyPivot.add(this.torso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.105, 0.092), armorMat);
    chest.position.set(0, 0.015, 0.008);
    chest.rotation.x = 0.14;
    this.torso.add(chest);

    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.055, 8), accentMat);
    waist.position.set(0, -0.055, -0.005);
    this.torso.add(waist);

    // Glowing cyan energy core crystal
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.028, 0), coreMat);
    core.position.set(0, 0.018, 0.056);
    core.scale.set(1.0, 1.2, 0.55);
    this.torso.add(core);

    // Swept dorsal spine fins
    for (let i = 0; i < 3; i += 1) {
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.058 - i * 0.008, 4), trimMat);
      fin.position.set(0, 0.045 - i * 0.032, -0.058 - i * 0.008);
      fin.rotation.x = -Math.PI * 0.68;
      this.torso.add(fin);
    }

    // Agile swept head + visor + cyber ear-crests
    this.headGroup.position.set(0, 0.098, 0.028);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.068, 0.088), armorMat);
    this.headGroup.add(skull);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.019, 0.022), coreMat);
    visor.position.set(0, 0.008, 0.044);
    this.headGroup.add(visor);

    this.jaw.position.set(0, -0.022, 0.018);
    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.022, 0.048), trimMat);
    muzzle.position.set(0, -0.004, 0.022);
    this.jaw.add(muzzle);
    this.headGroup.add(this.jaw);

    // Swept cyber ear-crests
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.078, 4), accentMat);
      ear.position.set(side * 0.034, 0.048, -0.018);
      ear.rotation.x = -0.58;
      ear.rotation.z = -side * 0.28;
      this.headGroup.add(ear);

      const earEdge = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.055, 0.01), coreMat);
      earEdge.position.set(side * 0.038, 0.048, -0.005);
      earEdge.rotation.x = -0.58;
      earEdge.rotation.z = -side * 0.28;
      this.headGroup.add(earEdge);
    }
    this.torso.add(this.headGroup);

    // Arms with plasma claw blades
    this.leftArm.position.set(-0.082, 0.035, 0.01);
    this.rightArm.position.set(0.082, 0.035, 0.01);
    for (const [arm, side] of [
      [this.leftArm, -1],
      [this.rightArm, 1],
    ] as const) {
      const shoulder = new THREE.Mesh(new THREE.OctahedronGeometry(0.032, 0), accentMat);
      shoulder.scale.set(1.25, 0.9, 1.0);
      arm.add(shoulder);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.068, 6), armorMat);
      upper.position.set(side * 0.008, -0.035, 0.01);
      upper.rotation.x = 0.25;
      arm.add(upper);

      const gauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.068, 0.042), accentMat);
      gauntlet.position.set(side * 0.012, -0.072, 0.045);
      gauntlet.rotation.x = 1.05;
      arm.add(gauntlet);

      // Dual plasma claws
      for (const offset of [-0.012, 0.012]) {
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.078, 4), coreMat);
        blade.position.set(side * 0.012 + offset, -0.088, 0.098);
        blade.rotation.x = Math.PI * 0.44;
        arm.add(blade);
      }
      this.torso.add(arm);
    }

    // Agile legs
    this.leftLeg.position.set(-0.042, 0.095, 0);
    this.rightLeg.position.set(0.042, 0.095, 0);
    for (const leg of [this.leftLeg, this.rightLeg]) {
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.062, 0.038), armorMat);
      thigh.position.set(0, -0.025, 0.005);
      thigh.rotation.x = -0.18;
      leg.add(thigh);

      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.062, 0.03), accentMat);
      shin.position.set(0, -0.068, -0.002);
      leg.add(shin);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.018, 0.058), trimMat);
      foot.position.set(0, -0.091, 0.016);
      leg.add(foot);
      this.bodyPivot.add(leg);
    }

    // Articulated glowing energy tail
    this.tailOrSpines.position.set(0, -0.04, -0.045);
    for (let i = 0; i < 4; i += 1) {
      const seg = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.022 - i * 0.003, 0),
        i % 2 === 0 ? accentMat : coreMat,
      );
      seg.position.set(0, -0.005 + i * 0.024, -0.032 - i * 0.032);
      seg.scale.set(0.75, 0.75, 1.55);
      this.tailOrSpines.add(seg);
    }
    this.torso.add(this.tailOrSpines);
  }

  private buildMagmaRex(
    armorMat: THREE.MeshStandardMaterial,
    accentMat: THREE.MeshStandardMaterial,
    coreMat: THREE.MeshStandardMaterial,
    trimMat: THREE.MeshStandardMaterial,
  ): void {
    // Heavy armored brute (~0.33m tall)
    this.torso.position.set(0, 0.185, 0);
    this.bodyPivot.add(this.torso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.132, 0.115), armorMat);
    chest.position.set(0, 0.018, 0.008);
    chest.rotation.x = 0.08;
    this.torso.add(chest);

    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.068, 0.085), accentMat);
    belly.position.set(0, -0.058, 0.0);
    this.torso.add(belly);

    // Furnace chest vents
    for (const row of [0.026, -0.008]) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.016, 0.018), coreMat);
      vent.position.set(0, row, 0.064);
      this.torso.add(vent);
    }

    // Back magma stacks
    this.tailOrSpines.position.set(0, 0.06, -0.055);
    for (const side of [-0.042, 0.042]) {
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.075, 6), accentMat);
      stack.position.set(side, 0.028, 0);
      stack.rotation.x = -0.25;
      this.tailOrSpines.add(stack);

      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.014, 6), coreMat);
      cap.position.set(side, 0.066, -0.01);
      cap.rotation.x = -0.25;
      this.tailOrSpines.add(cap);
    }
    this.torso.add(this.tailOrSpines);

    // Heavy armored crested head + golden-amber horns
    this.headGroup.position.set(0, 0.112, 0.022);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.078, 0.095), armorMat);
    this.headGroup.add(skull);

    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.034, 0.105), trimMat);
    crest.position.set(0, 0.042, 0);
    this.headGroup.add(crest);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.022, 0.022), coreMat);
    visor.position.set(0, 0.008, 0.046);
    this.headGroup.add(visor);

    this.jaw.position.set(0, -0.026, 0.02);
    const lowerJaw = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.026, 0.056), accentMat);
    lowerJaw.position.set(0, -0.006, 0.02);
    this.jaw.add(lowerJaw);
    this.headGroup.add(this.jaw);

    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.088, 5), trimMat);
      horn.position.set(side * 0.052, 0.048, 0.014);
      horn.rotation.z = -side * 0.58;
      horn.rotation.x = 0.42;
      this.headGroup.add(horn);
    }
    this.torso.add(this.headGroup);

    // Massive horned shoulder pauldrons & molten crusher gauntlets
    this.leftArm.position.set(-0.118, 0.042, 0.008);
    this.rightArm.position.set(0.118, 0.042, 0.008);
    for (const [arm, side] of [
      [this.leftArm, -1],
      [this.rightArm, 1],
    ] as const) {
      const pauldron = new THREE.Mesh(new THREE.DodecahedronGeometry(0.048, 0), accentMat);
      pauldron.position.set(side * 0.01, 0.016, 0);
      arm.add(pauldron);

      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.055, 4), trimMat);
      spike.position.set(side * 0.036, 0.056, 0);
      spike.rotation.z = -side * 0.52;
      arm.add(spike);

      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.068, 0.048), armorMat);
      upper.position.set(side * 0.014, -0.035, 0.012);
      upper.rotation.x = 0.25;
      arm.add(upper);

      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.068, 0.076), accentMat);
      fist.position.set(side * 0.016, -0.088, 0.046);
      arm.add(fist);

      const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.028, 0.024), coreMat);
      knuckle.position.set(side * 0.016, -0.088, 0.084);
      arm.add(knuckle);

      this.torso.add(arm);
    }

    // Thick armored legs
    this.leftLeg.position.set(-0.056, 0.105, 0);
    this.rightLeg.position.set(0.056, 0.105, 0);
    for (const leg of [this.leftLeg, this.rightLeg]) {
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.064, 0.052), armorMat);
      thigh.position.set(0, -0.024, 0);
      leg.add(thigh);

      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.066, 0.048), accentMat);
      shin.position.set(0, -0.072, 0.004);
      leg.add(shin);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.024, 0.072), trimMat);
      foot.position.set(0, -0.095, 0.018);
      leg.add(foot);
      this.bodyPivot.add(leg);
    }
  }

  public syncFromFighter(fighter: Fighter, dt: number, time: number): void {
    this.root.position.set(fighter.x, 0, fighter.z);
    this.root.rotation.y = fighter.facingAngle;

    // Reset baseline transforms before applying state animation
    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torso.rotation.set(0, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);
    this.jaw.rotation.set(0, 0, 0);
    this.leftArm.rotation.set(0, 0, 0);
    this.rightArm.rotation.set(0, 0, 0);
    this.leftLeg.rotation.set(0, 0, 0);
    this.rightLeg.rotation.set(0, 0, 0);
    this.tailOrSpines.rotation.set(0, 0, 0);

    const breathe = Math.sin(time * (this.id === 'player' ? 4.4 : 3.2));
    const speed = Math.hypot(fighter.vx, fighter.vz);

    let showShield = false;
    let showParry = false;
    let showTelegraph = false;
    let telegraphProgress = 0;
    let showSlash = false;
    let slashAngleY = 0;
    let slashScale = 1;
    let showSpecialAura = false;
    let specialAuraScale = 1;
    let showDizzy = false;
    let emissiveBoost = 0;

    switch (fighter.state) {
      case 'idle': {
        this.bodyPivot.position.y = Math.abs(breathe) * 0.009;
        this.torso.rotation.x = 0.08 + breathe * 0.04;
        this.leftArm.rotation.x = -0.35 + breathe * 0.08;
        this.rightArm.rotation.x = -0.45 - breathe * 0.08;
        this.leftArm.rotation.z = 0.16;
        this.rightArm.rotation.z = -0.16;
        this.tailOrSpines.rotation.y = Math.sin(time * 3.8) * 0.25;
        break;
      }
      case 'move': {
        const stride = Math.sin(time * 15);
        this.bodyPivot.position.y = Math.abs(stride) * 0.016;
        this.torso.rotation.x = 0.16 + Math.min(0.2, speed * 0.24);
        this.leftLeg.rotation.x = stride * 0.58;
        this.rightLeg.rotation.x = -stride * 0.58;
        this.leftArm.rotation.x = -0.35 - stride * 0.42;
        this.rightArm.rotation.x = -0.35 + stride * 0.42;
        this.tailOrSpines.rotation.y = -stride * 0.28;
        break;
      }
      case 'light_attack': {
        const total = fighter.attackWindup + fighter.attackActive + fighter.attackRecovery;
        const p = total > 0 ? Math.min(1, fighter.attackElapsed / total) : 0;
        const inWindup = fighter.attackElapsed < fighter.attackWindup;
        const inActive = !inWindup && fighter.attackElapsed < fighter.attackWindup + fighter.attackActive;
        const strikeT = inActive
          ? (fighter.attackElapsed - fighter.attackWindup) / Math.max(0.01, fighter.attackActive)
          : 0;

        if (fighter.activeAttack === 'light1') {
          this.torso.rotation.y = inWindup ? -0.55 : inActive ? 0.62 : 0.32 * (1 - p);
          this.rightArm.rotation.x = inWindup ? -1.45 : inActive ? -0.4 : -0.5;
          this.rightArm.rotation.z = inActive ? -0.95 : -0.25;
          this.leftArm.rotation.x = -0.3;
          this.bodyPivot.position.z = inActive ? 0.06 : 0;
          if (inActive) {
            showSlash = true;
            slashAngleY = -0.7 + strikeT * 1.3;
          }
        } else if (fighter.activeAttack === 'light2') {
          this.torso.rotation.y = inWindup ? 0.58 : inActive ? -0.68 : -0.3 * (1 - p);
          this.leftArm.rotation.x = inWindup ? -1.45 : inActive ? -0.45 : -0.5;
          this.leftArm.rotation.z = inActive ? 0.95 : 0.25;
          this.rightArm.rotation.x = -0.35;
          this.bodyPivot.position.z = inActive ? 0.07 : 0;
          if (inActive) {
            showSlash = true;
            slashAngleY = 0.7 - strikeT * 1.4;
          }
        } else {
          // light3: 360-degree spinning claw finisher
          this.bodyPivot.rotation.y = fighter.attackElapsed * 18.0;
          this.bodyPivot.position.y = Math.sin(Math.min(1, p * 1.2) * Math.PI) * 0.055;
          this.leftArm.rotation.z = 1.15;
          this.rightArm.rotation.z = -1.15;
          this.leftArm.rotation.x = -0.55;
          this.rightArm.rotation.x = -0.55;
          if (inActive) {
            showSlash = true;
            slashAngleY = time * 14;
            slashScale = 1.28;
          }
        }
        break;
      }
      case 'heavy_attack': {
        const inWindup = fighter.attackElapsed < fighter.attackWindup;
        const inActive = !inWindup && fighter.attackElapsed < fighter.attackWindup + fighter.attackActive;
        if (inWindup) {
          telegraphProgress = fighter.attackElapsed / Math.max(0.01, fighter.attackWindup);
          showTelegraph = true;
          emissiveBoost = 0.55 + Math.sin(time * 36) * 0.35 + telegraphProgress * 0.8;
          this.bodyPivot.position.y = telegraphProgress * 0.048;
          this.torso.rotation.x = -0.32 * telegraphProgress;
          this.headGroup.rotation.x = -0.25 * telegraphProgress;
          this.jaw.rotation.x = 0.55 * telegraphProgress;
          this.leftArm.rotation.x = -2.35 * telegraphProgress - 0.3;
          this.rightArm.rotation.x = -2.35 * telegraphProgress - 0.3;
        } else if (inActive) {
          this.torso.rotation.x = 0.65;
          this.bodyPivot.position.z = 0.075;
          this.leftArm.rotation.x = -0.35;
          this.rightArm.rotation.x = -0.35;
          this.jaw.rotation.x = 0.35;
          showSlash = true;
          slashScale = 1.38;
          emissiveBoost = 0.9;
        } else {
          // Vulnerable recovery hunch
          this.torso.rotation.x = 0.42;
          this.leftArm.rotation.x = -0.1;
          this.rightArm.rotation.x = -0.1;
        }
        break;
      }
      case 'special_attack': {
        const inWindup = fighter.attackElapsed < fighter.attackWindup;
        const inActive = !inWindup && fighter.attackElapsed < fighter.attackWindup + fighter.attackActive;
        showSpecialAura = true;
        if (inWindup) {
          const wt = fighter.attackElapsed / Math.max(0.01, fighter.attackWindup);
          this.bodyPivot.position.y = 0.02 + wt * 0.09;
          this.leftArm.rotation.x = -1.2;
          this.rightArm.rotation.x = -1.2;
          this.leftArm.rotation.z = 0.9 * (1 - wt);
          this.rightArm.rotation.z = -0.9 * (1 - wt);
          this.jaw.rotation.x = 0.5;
          specialAuraScale = 0.7 + wt * 0.95;
          emissiveBoost = 1.3;
        } else if (inActive) {
          const at = (fighter.attackElapsed - fighter.attackWindup) / Math.max(0.01, fighter.attackActive);
          this.bodyPivot.position.y = 0.06 * (1 - at);
          this.leftArm.rotation.z = 1.45;
          this.rightArm.rotation.z = -1.45;
          this.torso.rotation.x = -0.18;
          this.jaw.rotation.x = 0.65;
          specialAuraScale = 1.35 + at * 1.9;
          emissiveBoost = 1.6;
        } else {
          specialAuraScale = 1.1;
          emissiveBoost = 0.4;
        }
        break;
      }
      case 'dash': {
        this.torso.rotation.x = 0.52;
        this.bodyPivot.position.y = 0.032;
        this.leftArm.rotation.x = 0.65;
        this.rightArm.rotation.x = 0.65;
        this.leftLeg.rotation.x = -0.45;
        this.rightLeg.rotation.x = 0.55;
        emissiveBoost = 0.65;

        this.afterimageSpawnCooldown -= dt;
        if (this.afterimageSpawnCooldown <= 0) {
          this.afterimageSpawnCooldown = 0.055;
          const ghost = this.afterimages[this.afterimageCursor];
          this.afterimageCursor = (this.afterimageCursor + 1) % this.afterimages.length;
          ghost.mesh.position.set(fighter.x, 0.16, fighter.z);
          ghost.mesh.rotation.y = fighter.facingAngle;
          ghost.mesh.visible = true;
          ghost.life = 0.22;
        }
        break;
      }
      case 'block': {
        showShield = true;
        showParry = fighter.parryWindowTimer > 0;
        this.bodyPivot.position.y = -0.018;
        this.torso.rotation.x = 0.22;
        this.leftArm.rotation.x = -1.25;
        this.rightArm.rotation.x = -1.25;
        this.leftArm.rotation.z = -0.45;
        this.rightArm.rotation.z = 0.45;
        break;
      }
      case 'hitstun': {
        this.torso.rotation.x = -0.44;
        this.headGroup.rotation.x = -0.3;
        this.leftArm.rotation.z = 0.85;
        this.rightArm.rotation.z = -0.85;
        this.bodyPivot.position.z = -0.035;
        break;
      }
      case 'guard_broken':
      case 'staggered': {
        showDizzy = true;
        const wobble = Math.sin(time * 16) * 0.24;
        this.torso.rotation.x = -0.26;
        this.torso.rotation.z = wobble;
        this.leftArm.rotation.z = 1.05;
        this.rightArm.rotation.z = -1.05;
        this.dizzyGroup.rotation.y = time * 5.2;
        break;
      }
      case 'ko': {
        const drop = Math.min(1, fighter.stateTimer * 3.2);
        this.bodyPivot.rotation.x = -drop * (Math.PI * 0.46);
        this.bodyPivot.position.y = drop * 0.045;
        this.headGroup.rotation.z = 0.35 * drop;
        this.leftArm.rotation.z = 1.1;
        this.rightArm.rotation.z = -1.1;
        // Flicker emissive gently so downed monster stays readable on Micro-OLED
        emissiveBoost = Math.sin(time * 22) > 0 ? 0.15 : -0.15;
        break;
      }
      case 'victory': {
        this.bodyPivot.position.y = Math.abs(Math.sin(time * 6)) * 0.025;
        this.torso.rotation.x = -0.22;
        this.leftArm.rotation.x = -2.2 + Math.sin(time * 7) * 0.18;
        this.rightArm.rotation.x = -2.2 + Math.cos(time * 7) * 0.18;
        this.jaw.rotation.x = 0.55;
        emissiveBoost = 0.45 + Math.sin(time * 8) * 0.2;
        break;
      }
    }

    // Pure-white hit flash override vs normal emissive boost
    const hitFlash = fighter.hitFlashTimer > 0;
    for (const entry of this.matCache) {
      if (hitFlash) {
        entry.mat.emissive.setHex(0xffffff);
        entry.mat.emissiveIntensity = 2.6;
        entry.mat.color.setHex(0xffffff);
      } else {
        entry.mat.emissive.copy(entry.baseEmissive);
        entry.mat.emissiveIntensity = Math.max(0.22, entry.baseEmissiveIntensity + emissiveBoost);
        entry.mat.color.copy(entry.baseColor);
      }
    }

    // Toggle & animate FX attachments
    this.shieldMesh.visible = showShield;
    if (showShield) {
      this.shieldMat.opacity = showParry ? 0.92 : 0.62;
      this.shieldCoreMat.opacity = showParry ? 0.36 : 0.18;
      this.shieldMesh.rotation.y = time * 2.2;
    }

    this.parryRing.visible = showParry;
    if (showParry) {
      const pulse = 1.0 + Math.sin(time * 40) * 0.12;
      this.parryRing.scale.setScalar(pulse);
      this.parryRingMat.opacity = 0.95;
    }

    this.telegraphGroup.visible = showTelegraph;
    if (showTelegraph) {
      const pulse = 0.8 + telegraphProgress * 0.95 + Math.sin(time * 42) * 0.12;
      this.telegraphGroup.scale.setScalar(pulse);
      this.telegraphRingMat.color.setHex(telegraphProgress > 0.68 ? 0xffffff : 0xffbe24);
      this.telegraphRingMat.opacity = 0.65 + telegraphProgress * 0.35;
      this.telegraphSpriteMat.opacity = 0.5 + telegraphProgress * 0.45;
      this.telegraphSprite.scale.setScalar(0.18 + telegraphProgress * 0.16);
    }

    this.slashArc.visible = showSlash;
    if (showSlash) {
      this.slashArc.rotation.y = slashAngleY;
      this.slashArc.scale.setScalar(slashScale);
      this.slashArcMat.opacity = 0.82;
    }

    this.specialAura.visible = showSpecialAura;
    if (showSpecialAura) {
      this.specialAura.scale.setScalar(specialAuraScale);
      this.specialAura.rotation.y = time * 4.5;
      this.specialAura.rotation.x = time * 2.8;
      this.specialAuraMat.opacity = Math.max(0.25, 0.92 - (specialAuraScale - 1) * 0.25);
    }

    this.dizzyGroup.visible = showDizzy;

    // Pulse foot ring brighter when special is ready!
    const specialReady = fighter.special >= fighter.maxSpecial;
    this.footRingMat.opacity = specialReady ? 0.95 : 0.62;
    this.footRingMat.color.setHex(
      specialReady
        ? Math.sin(time * 12) > 0
          ? 0xffffff
          : this.id === 'player'
            ? 0x00f5ff
            : 0xffc838
        : this.id === 'player'
          ? 0x00f5ff
          : 0xff3b58,
    );

    const coreScale = (this.id === 'player' ? 0.15 : 0.18) * (1 + (specialReady ? 0.28 + Math.sin(time * 10) * 0.1 : 0));
    this.coreGlowSprite.scale.set(coreScale, coreScale, 1);

    // Update dash afterimages
    for (const ghost of this.afterimages) {
      if (ghost.life > 0) {
        ghost.life = Math.max(0, ghost.life - dt);
        ghost.mat.opacity = (ghost.life / 0.22) * 0.45;
        if (ghost.life === 0) {
          ghost.mesh.visible = false;
        }
      }
    }
  }
}
