import * as THREE from 'three';
import { MONSTER_ROSTER } from '../game/roster';
import type { MonsterKey } from '../game/roster';
import type { FighterId } from '../game/types';
import type { Fighter } from '../game/Fighter';
import { createFresnelArmorMaterial, updateFresnelUniforms } from '../scene/FresnelMaterial';
import { RibbonTrail } from '../scene/RibbonTrail';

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

interface AfterimageEntry {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
}

export class MonsterRig {
  public readonly id: FighterId;
  public readonly monsterKey: MonsterKey;
  public readonly root = new THREE.Group();
  public readonly audioAnchor = new THREE.Group();

  private readonly arenaContainer: THREE.Group;
  private readonly bodyPivot = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly jaw = new THREE.Group();
  private readonly leftArm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly leftForearm = new THREE.Group();
  private readonly rightForearm = new THREE.Group();
  private readonly leftLeg = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly leftShin = new THREE.Group();
  private readonly rightShin = new THREE.Group();
  private readonly tailOrSpines = new THREE.Group();
  private readonly orbitExtras = new THREE.Group();
  private readonly leftWing = new THREE.Group();
  private readonly rightWing = new THREE.Group();

  private readonly leftWeaponTip = new THREE.Object3D();
  private readonly leftWeaponBase = new THREE.Object3D();
  private readonly rightWeaponTip = new THREE.Object3D();
  private readonly rightWeaponBase = new THREE.Object3D();
  private readonly leftTrail: RibbonTrail;
  private readonly rightTrail: RibbonTrail;

  private readonly shieldMesh: THREE.Mesh;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  private readonly shieldCoreMat: THREE.MeshBasicMaterial;
  private readonly parryRing: THREE.Mesh;
  private readonly parryRingMat: THREE.MeshBasicMaterial;

  private readonly telegraphGroup = new THREE.Group();
  private readonly telegraphRingMat: THREE.MeshBasicMaterial;
  private readonly telegraphSprite: THREE.Sprite;
  private readonly telegraphSpriteMat: THREE.SpriteMaterial;

  private readonly specialAura: THREE.Mesh;
  private readonly specialAuraMat: THREE.MeshBasicMaterial;
  private readonly footRing: THREE.Mesh;
  private readonly footRingMat: THREE.MeshBasicMaterial;
  private readonly overdriveRing: THREE.Mesh;
  private readonly overdriveRingMat: THREE.MeshBasicMaterial;
  private readonly dizzyGroup = new THREE.Group();
  private readonly coreGlowSprite: THREE.Sprite;
  private readonly bossArmorRing: THREE.Mesh;
  private readonly bossArmorRingMat: THREE.MeshBasicMaterial;

  private readonly fresnelMaterials: THREE.ShaderMaterial[] = [];
  private readonly coreMaterial: THREE.MeshStandardMaterial;
  private readonly baseCoreIntensity = 1.65;
  private readonly baseCoreColor: THREE.Color;
  private readonly afterimages: AfterimageEntry[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private afterimageSpawnCooldown = 0;
  private afterimageCursor = 0;
  private wasAttacking = false;
  private tauntTimer = 0;
  private shattered = false;

  private readonly tmpTip = new THREE.Vector3();
  private readonly tmpBase = new THREE.Vector3();

  constructor(id: FighterId, monsterKey: MonsterKey, arenaContainer: THREE.Group) {
    this.id = id;
    this.monsterKey = monsterKey;
    this.arenaContainer = arenaContainer;

    const config = MONSTER_ROSTER[monsterKey];
    const p = config.palette;
    const isTall =
      monsterKey === 'magma-rex' || monsterKey === 'aegis-golem' || monsterKey === 'chrono-titan';

    this.audioAnchor.position.set(0, 0.16, 0);
    this.root.add(this.audioAnchor);
    this.root.add(this.bodyPivot);

    if (config.scale && config.scale !== 1) {
      this.bodyPivot.scale.setScalar(config.scale);
    }

    // Custom Micro-OLED Fresnel armor materials (high ambient floor + razor-sharp rim glow + battle-damage cracks)
    const armorMat = this.trackFresnel(
      createFresnelArmorMaterial({
        baseHex: p.armorHex,
        rimHex: p.rimHex,
        crackHex: p.crackHex,
        rimPower: 2.0,
        rimIntensity: 0.95,
        emissiveFloor: 0.62,
      }),
    );

    const accentMat = this.trackFresnel(
      createFresnelArmorMaterial({
        baseHex: p.accentHex,
        rimHex: 0xffffff,
        crackHex: p.crackHex,
        rimPower: 1.8,
        rimIntensity: 0.85,
        emissiveFloor: 0.72,
      }),
    );

    const trimMat = this.trackFresnel(
      createFresnelArmorMaterial({
        baseHex: p.trimHex,
        rimHex: p.rimHex,
        crackHex: p.coreHex,
        rimPower: 1.9,
        rimIntensity: 0.9,
        emissiveFloor: 0.76,
      }),
    );

    this.coreMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: p.coreHex,
      emissiveIntensity: this.baseCoreIntensity,
      roughness: 0.1,
      metalness: 0.05,
    });
    this.baseCoreColor = new THREE.Color(p.coreHex);
    this.disposables.push(this.coreMaterial);

    // Build distinct archetype silhouette with articulated elbow/knee pivots
    switch (monsterKey) {
      case 'volt-lynx':
        this.buildVoltLynx(armorMat, accentMat, this.coreMaterial, trimMat);
        break;
      case 'magma-rex':
        this.buildMagmaRex(armorMat, accentMat, this.coreMaterial, trimMat);
        break;
      case 'aegis-golem':
        this.buildAegisGolem(armorMat, accentMat, this.coreMaterial, trimMat);
        break;
      case 'zephyr-mantis':
        this.buildZephyrMantis(armorMat, accentMat, this.coreMaterial, trimMat);
        break;
      case 'chrono-titan':
        this.buildChronoTitan(armorMat, accentMat, this.coreMaterial, trimMat);
        break;
    }

    // Boss Core Armor shell ring (visible while fighter.bossArmor > 0)
    const bossRingGeo = new THREE.IcosahedronGeometry(0.24, 1);
    this.bossArmorRingMat = new THREE.MeshBasicMaterial({
      color: 0xffe44d,
      wireframe: true,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bossArmorRing = new THREE.Mesh(bossRingGeo, this.bossArmorRingMat);
    this.bossArmorRing.position.set(0, 0.18, 0);
    this.bossArmorRing.visible = false;
    this.bodyPivot.add(this.bossArmorRing);
    this.disposables.push(bossRingGeo, this.bossArmorRingMat);

    // Ribbon plasma weapon trails attached in arena local space
    this.leftTrail = new RibbonTrail(p.trailHex, arenaContainer);
    this.rightTrail = new RibbonTrail(p.trailHex, arenaContainer);

    // Core additive chest aura sprite for optical see-through lens punch
    const glowTex = createGlowTexture();
    const coreSpriteMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: p.coreHex,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposables.push(coreSpriteMat);
    this.coreGlowSprite = new THREE.Sprite(coreSpriteMat);
    this.coreGlowSprite.position.set(0, 0.02, 0.062);
    this.coreGlowSprite.scale.set(isTall ? 0.19 : 0.16, isTall ? 0.19 : 0.16, 1);
    this.torso.add(this.coreGlowSprite);

    // Foot ownership ring on arena floor
    const footRingGeo = new THREE.RingGeometry(0.095, 0.128, 36);
    footRingGeo.rotateX(-Math.PI / 2);
    this.footRingMat = new THREE.MeshBasicMaterial({
      color: p.coreHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(footRingGeo, this.footRingMat);
    this.footRing = new THREE.Mesh(footRingGeo, this.footRingMat);
    this.footRing.position.y = 0.008;
    this.root.add(this.footRing);

    // Overdrive comeback surge ring around feet
    const odGeo = new THREE.TorusGeometry(0.145, 0.008, 8, 36);
    odGeo.rotateX(Math.PI / 2);
    this.overdriveRingMat = new THREE.MeshBasicMaterial({
      color: 0xffe44d,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposables.push(odGeo, this.overdriveRingMat);
    this.overdriveRing = new THREE.Mesh(odGeo, this.overdriveRingMat);
    this.overdriveRing.position.y = 0.02;
    this.overdriveRing.visible = false;
    this.root.add(this.overdriveRing);

    // Energy block shield dome (hex wireframe + translucent inner shell)
    const shieldGeo = new THREE.IcosahedronGeometry(isTall ? 0.195 : 0.17, 1);
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: p.rimHex,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shieldMesh = new THREE.Mesh(shieldGeo, this.shieldMat);
    this.shieldMesh.position.set(0, 0.16, 0.095);
    this.shieldMesh.scale.set(0.95, 1.0, 0.55);
    this.shieldMesh.visible = false;

    const shieldInnerGeo = new THREE.SphereGeometry(isTall ? 0.175 : 0.15, 14, 12);
    this.shieldCoreMat = new THREE.MeshBasicMaterial({
      color: p.coreHex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(shieldGeo, this.shieldMat, shieldInnerGeo, this.shieldCoreMat);
    this.shieldMesh.add(new THREE.Mesh(shieldInnerGeo, this.shieldCoreMat));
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
    this.disposables.push(parryGeo, this.parryRingMat);
    this.parryRing = new THREE.Mesh(parryGeo, this.parryRingMat);
    this.parryRing.position.set(0, 0.16, 0.135);
    this.parryRing.visible = false;
    this.bodyPivot.add(this.parryRing);

    // Heavy attack wind-up telegraph ring & bright beacon above head
    this.telegraphGroup.position.set(0, isTall ? 0.42 : 0.37, 0.02);
    this.telegraphRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd026,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const tRingGeo = new THREE.RingGeometry(0.055, 0.092, 32);
    const tRing = new THREE.Mesh(tRingGeo, this.telegraphRingMat);
    tRing.rotation.x = Math.PI / 2;
    this.telegraphGroup.add(tRing);

    const tHaloGeo = new THREE.TorusGeometry(0.115, 0.008, 8, 32);
    const tHalo = new THREE.Mesh(tHaloGeo, this.telegraphRingMat);
    tHalo.rotation.x = Math.PI / 2;
    this.telegraphGroup.add(tHalo);

    this.telegraphSpriteMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: p.coreHex === 0x00f5ff ? 0xffe44d : 0xff6229,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposables.push(tRingGeo, tHaloGeo, this.telegraphRingMat, this.telegraphSpriteMat);
    this.telegraphSprite = new THREE.Sprite(this.telegraphSpriteMat);
    this.telegraphSprite.scale.set(0.24, 0.24, 1);
    this.telegraphGroup.add(this.telegraphSprite);
    this.telegraphGroup.visible = false;
    this.bodyPivot.add(this.telegraphGroup);

    // Special nova shell
    const auraGeo = new THREE.IcosahedronGeometry(0.22, 1);
    this.specialAuraMat = new THREE.MeshBasicMaterial({
      color: p.rimHex,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposables.push(auraGeo, this.specialAuraMat);
    this.specialAura = new THREE.Mesh(auraGeo, this.specialAuraMat);
    this.specialAura.position.y = 0.16;
    this.specialAura.visible = false;
    this.bodyPivot.add(this.specialAura);

    // Spinning dizzy stars for guard_broken / staggered / wall_splat
    this.dizzyGroup.position.set(0, isTall ? 0.41 : 0.36, 0);
    const starGeo = new THREE.OctahedronGeometry(0.016, 0);
    const starMat = new THREE.MeshBasicMaterial({
      color: 0xffe44d,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
    });
    this.disposables.push(starGeo, starMat);
    for (let i = 0; i < 4; i += 1) {
      const ang = (i / 4) * Math.PI * 2;
      const star = new THREE.Mesh(starGeo, starMat);
      star.position.set(Math.cos(ang) * 0.088, 0, Math.sin(ang) * 0.088);
      this.dizzyGroup.add(star);
    }
    this.dizzyGroup.visible = false;
    this.bodyPivot.add(this.dizzyGroup);

    // Pooled additive dash / blink afterimage silhouettes
    const ghostGeo = isTall
      ? new THREE.CylinderGeometry(0.075, 0.065, 0.19, 8)
      : new THREE.CapsuleGeometry(0.055, 0.11, 4, 8);
    this.disposables.push(ghostGeo);
    for (let i = 0; i < 3; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: p.coreHex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.disposables.push(mat);
      const mesh = new THREE.Mesh(ghostGeo, mat);
      mesh.visible = false;
      arenaContainer.add(mesh);
      this.afterimages.push({ mesh, mat, life: 0 });
    }
  }

  private trackFresnel(mat: THREE.ShaderMaterial): THREE.ShaderMaterial {
    this.fresnelMaterials.push(mat);
    this.disposables.push(mat);
    return mat;
  }

  private buildVoltLynx(
    armorMat: THREE.Material,
    accentMat: THREE.Material,
    coreMat: THREE.Material,
    trimMat: THREE.Material,
  ): void {
    this.torso.position.set(0, 0.165, 0);
    this.bodyPivot.add(this.torso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.105, 0.092), armorMat);
    chest.position.set(0, 0.015, 0.008);
    chest.rotation.x = 0.14;
    this.torso.add(chest);

    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.055, 8), accentMat);
    waist.position.set(0, -0.055, -0.005);
    this.torso.add(waist);

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.028, 0), coreMat);
    core.position.set(0, 0.018, 0.056);
    core.scale.set(1.0, 1.2, 0.55);
    this.torso.add(core);

    for (let i = 0; i < 3; i += 1) {
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.058 - i * 0.008, 4), trimMat);
      fin.position.set(0, 0.045 - i * 0.032, -0.058 - i * 0.008);
      fin.rotation.x = -Math.PI * 0.68;
      this.torso.add(fin);
    }

    this.headGroup.position.set(0, 0.098, 0.028);
    this.headGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.068, 0.088), armorMat));

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.019, 0.022), coreMat);
    visor.position.set(0, 0.008, 0.044);
    this.headGroup.add(visor);

    this.jaw.position.set(0, -0.022, 0.018);
    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.022, 0.048), trimMat);
    muzzle.position.set(0, -0.004, 0.022);
    this.jaw.add(muzzle);
    this.headGroup.add(this.jaw);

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

    // Articulated upper arms -> elbow forearm pivots -> plasma claws
    this.leftArm.position.set(-0.082, 0.035, 0.01);
    this.rightArm.position.set(0.082, 0.035, 0.01);
    this.leftForearm.position.set(-0.01, -0.052, 0.012);
    this.rightForearm.position.set(0.01, -0.052, 0.012);

    for (const [arm, forearm, side, baseNode, tipNode] of [
      [this.leftArm, this.leftForearm, -1, this.leftWeaponBase, this.leftWeaponTip],
      [this.rightArm, this.rightForearm, 1, this.rightWeaponBase, this.rightWeaponTip],
    ] as const) {
      const shoulder = new THREE.Mesh(new THREE.OctahedronGeometry(0.032, 0), accentMat);
      shoulder.scale.set(1.25, 0.9, 1.0);
      arm.add(shoulder);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.062, 6), armorMat);
      upper.position.set(side * 0.006, -0.03, 0.008);
      upper.rotation.x = 0.2;
      arm.add(upper);

      const gauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.068, 0.042), accentMat);
      gauntlet.position.set(side * 0.006, -0.018, 0.036);
      gauntlet.rotation.x = 1.08;
      forearm.add(gauntlet);

      for (const offset of [-0.012, 0.012]) {
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.086, 4), coreMat);
        blade.position.set(side * 0.006 + offset, -0.032, 0.095);
        blade.rotation.x = Math.PI * 0.46;
        forearm.add(blade);
      }

      baseNode.position.set(side * 0.006, -0.025, 0.045);
      tipNode.position.set(side * 0.006, -0.035, 0.145);
      forearm.add(baseNode, tipNode);
      arm.add(forearm);
      this.torso.add(arm);
    }

    // Articulated legs with knee pivots
    this.buildArticulatedLegs(armorMat, accentMat, trimMat, -0.042, 0.095, 0.032, 0.026, 0.058);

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
    armorMat: THREE.Material,
    accentMat: THREE.Material,
    coreMat: THREE.Material,
    trimMat: THREE.Material,
  ): void {
    this.torso.position.set(0, 0.185, 0);
    this.bodyPivot.add(this.torso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.132, 0.115), armorMat);
    chest.position.set(0, 0.018, 0.008);
    chest.rotation.x = 0.08;
    this.torso.add(chest);

    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.068, 0.085), accentMat);
    belly.position.set(0, -0.058, 0.0);
    this.torso.add(belly);

    for (const row of [0.026, -0.008]) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.016, 0.018), coreMat);
      vent.position.set(0, row, 0.064);
      this.torso.add(vent);
    }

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

    this.headGroup.position.set(0, 0.112, 0.022);
    this.headGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.078, 0.095), armorMat));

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

    this.leftArm.position.set(-0.118, 0.042, 0.008);
    this.rightArm.position.set(0.118, 0.042, 0.008);
    this.leftForearm.position.set(-0.012, -0.058, 0.014);
    this.rightForearm.position.set(0.012, -0.058, 0.014);

    for (const [arm, forearm, side, baseNode, tipNode] of [
      [this.leftArm, this.leftForearm, -1, this.leftWeaponBase, this.leftWeaponTip],
      [this.rightArm, this.rightForearm, 1, this.rightWeaponBase, this.rightWeaponTip],
    ] as const) {
      const pauldron = new THREE.Mesh(new THREE.DodecahedronGeometry(0.048, 0), accentMat);
      pauldron.position.set(side * 0.01, 0.016, 0);
      arm.add(pauldron);

      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.055, 4), trimMat);
      spike.position.set(side * 0.036, 0.056, 0);
      spike.rotation.z = -side * 0.52;
      arm.add(spike);

      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.066, 0.048), armorMat);
      upper.position.set(side * 0.012, -0.032, 0.01);
      upper.rotation.x = 0.2;
      arm.add(upper);

      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.068, 0.076), accentMat);
      fist.position.set(side * 0.006, -0.025, 0.036);
      forearm.add(fist);

      const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.028, 0.024), coreMat);
      knuckle.position.set(side * 0.006, -0.025, 0.074);
      forearm.add(knuckle);

      baseNode.position.set(side * 0.006, -0.025, 0.025);
      tipNode.position.set(side * 0.006, -0.025, 0.115);
      forearm.add(baseNode, tipNode);
      arm.add(forearm);
      this.torso.add(arm);
    }

    this.buildArticulatedLegs(armorMat, accentMat, trimMat, -0.056, 0.105, 0.048, 0.046, 0.072);
  }

  private buildAegisGolem(
    armorMat: THREE.Material,
    accentMat: THREE.Material,
    coreMat: THREE.Material,
    trimMat: THREE.Material,
  ): void {
    // Emerald Crystal Titan (~0.33m tall) with floating hex pauldrons, prism shields & orbiting crystal halo
    this.torso.position.set(0, 0.19, 0);
    this.bodyPivot.add(this.torso);

    const chest = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), armorMat);
    chest.scale.set(1.15, 0.96, 0.78);
    chest.position.set(0, 0.02, 0.0);
    this.torso.add(chest);

    const sternum = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.038, 0.068, 6), accentMat);
    sternum.position.set(0, -0.052, 0);
    this.torso.add(sternum);

    // Golden prism core diamond
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.038, 0), coreMat);
    core.position.set(0, 0.022, 0.062);
    core.scale.set(0.95, 1.35, 0.55);
    this.torso.add(core);

    // Orbiting crystal halo ring behind torso
    this.orbitExtras.position.set(0, 0.055, -0.078);
    for (let i = 0; i < 6; i += 1) {
      const ang = (i / 6) * Math.PI * 2;
      const shard = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.020, 0),
        i % 2 === 0 ? coreMat : trimMat,
      );
      shard.scale.set(0.7, 1.65, 0.7);
      shard.position.set(Math.cos(ang) * 0.115, Math.sin(ang) * 0.115, 0);
      shard.rotation.z = ang - Math.PI / 2;
      this.orbitExtras.add(shard);
    }
    this.torso.add(this.orbitExtras);

    // Sentinel crystal head with crown crest
    this.headGroup.position.set(0, 0.112, 0.015);
    const helm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, 0.072, 6), armorMat);
    this.headGroup.add(helm);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.016, 0.024), trimMat);
    visor.position.set(0, 0.008, 0.042);
    this.headGroup.add(visor);

    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.068, 4), trimMat);
    crown.position.set(0, 0.062, -0.004);
    this.headGroup.add(crown);

    this.jaw.position.set(0, -0.022, 0.018);
    const chin = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.02, 0.036), accentMat);
    chin.position.set(0, -0.004, 0.016);
    this.jaw.add(chin);
    this.headGroup.add(this.jaw);
    this.torso.add(this.headGroup);

    // Arms with floating hex pauldrons & twin crystal tower-shields
    this.leftArm.position.set(-0.118, 0.042, 0.006);
    this.rightArm.position.set(0.118, 0.042, 0.006);
    this.leftForearm.position.set(-0.014, -0.055, 0.012);
    this.rightForearm.position.set(0.014, -0.055, 0.012);

    for (const [arm, forearm, side, baseNode, tipNode] of [
      [this.leftArm, this.leftForearm, -1, this.leftWeaponBase, this.leftWeaponTip],
      [this.rightArm, this.rightForearm, 1, this.rightWeaponBase, this.rightWeaponTip],
    ] as const) {
      const floatPauldron = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.036, 0.048, 6), trimMat);
      floatPauldron.position.set(side * 0.018, 0.034, 0);
      floatPauldron.rotation.z = side * 0.25;
      arm.add(floatPauldron);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.064, 6), armorMat);
      upper.position.set(side * 0.012, -0.028, 0.008);
      arm.add(upper);

      const shieldPlate = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.112, 0.072), accentMat);
      shieldPlate.position.set(side * 0.022, -0.028, 0.036);
      forearm.add(shieldPlate);

      const edgeBlade = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.125, 0.018), coreMat);
      edgeBlade.position.set(side * 0.022, -0.028, 0.078);
      forearm.add(edgeBlade);

      baseNode.position.set(side * 0.022, 0.018, 0.075);
      tipNode.position.set(side * 0.022, -0.078, 0.088);
      forearm.add(baseNode, tipNode);
      arm.add(forearm);
      this.torso.add(arm);
    }

    this.buildArticulatedLegs(armorMat, accentMat, trimMat, -0.056, 0.105, 0.046, 0.044, 0.068);
  }

  private buildZephyrMantis(
    armorMat: THREE.Material,
    accentMat: THREE.Material,
    coreMat: THREE.Material,
    trimMat: THREE.Material,
  ): void {
    // Sleek neon-lime cyber-mantis (~0.30m tall) with twin plasma scythes, antennae & fluttering wing-fins
    this.torso.position.set(0, 0.175, 0);
    this.bodyPivot.add(this.torso);

    const thorax = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.028, 0.122, 6), armorMat);
    thorax.position.set(0, 0.015, 0.01);
    thorax.rotation.x = 0.22;
    this.torso.add(thorax);

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.025, 0), coreMat);
    core.position.set(0, 0.024, 0.054);
    this.torso.add(core);

    // Swept insectoid abdomen tail
    this.tailOrSpines.position.set(0, -0.045, -0.025);
    const abdomen = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.135, 6), accentMat);
    abdomen.position.set(0, -0.02, -0.055);
    abdomen.rotation.x = -Math.PI * 0.62;
    this.tailOrSpines.add(abdomen);
    this.torso.add(this.tailOrSpines);

    // Fluttering translucent dorsal wing-fins
    const wingGeo = new THREE.PlaneGeometry(0.115, 0.058);
    const wingMat = new THREE.MeshBasicMaterial({
      color: 0xc2ff54,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(wingGeo, wingMat);

    this.leftWing.position.set(-0.025, 0.045, -0.035);
    this.rightWing.position.set(0.025, 0.045, -0.035);
    const lwMesh = new THREE.Mesh(wingGeo, wingMat);
    lwMesh.position.set(-0.058, 0.015, -0.02);
    lwMesh.rotation.y = 0.45;
    this.leftWing.add(lwMesh);
    const rwMesh = new THREE.Mesh(wingGeo, wingMat);
    rwMesh.position.set(0.058, 0.015, -0.02);
    rwMesh.rotation.y = -0.45;
    this.rightWing.add(rwMesh);
    this.torso.add(this.leftWing, this.rightWing);

    // Triangular mantis head with compound glowing visor eyes & swept antennae
    this.headGroup.position.set(0, 0.098, 0.032);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.072, 3), armorMat);
    head.rotation.x = Math.PI;
    head.rotation.y = Math.PI;
    head.scale.set(1.15, 0.9, 0.95);
    this.headGroup.add(head);

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), coreMat);
      eye.position.set(side * 0.034, 0.012, 0.024);
      this.headGroup.add(eye);

      const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.005, 0.115, 5), trimMat);
      antenna.position.set(side * 0.028, 0.068, -0.018);
      antenna.rotation.x = -0.68;
      antenna.rotation.z = -side * 0.34;
      this.headGroup.add(antenna);
    }

    this.jaw.position.set(0, -0.024, 0.024);
    const mandible = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.014, 0.028), trimMat);
    this.jaw.add(mandible);
    this.headGroup.add(this.jaw);
    this.torso.add(this.headGroup);

    // Long agile arms -> giant curved plasma scythe blades
    this.leftArm.position.set(-0.074, 0.042, 0.018);
    this.rightArm.position.set(0.074, 0.042, 0.018);
    this.leftForearm.position.set(-0.012, -0.056, 0.024);
    this.rightForearm.position.set(0.012, -0.056, 0.024);

    for (const [arm, forearm, side, baseNode, tipNode] of [
      [this.leftArm, this.leftForearm, -1, this.leftWeaponBase, this.leftWeaponTip],
      [this.rightArm, this.rightForearm, 1, this.rightWeaponBase, this.rightWeaponTip],
    ] as const) {
      const shoulder = new THREE.Mesh(new THREE.OctahedronGeometry(0.024, 0), accentMat);
      arm.add(shoulder);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.068, 6), armorMat);
      upper.position.set(side * 0.008, -0.032, 0.012);
      upper.rotation.x = 0.35;
      arm.add(upper);

      const scytheStem = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.088, 0.022), accentMat);
      scytheStem.position.set(side * 0.006, -0.012, 0.034);
      scytheStem.rotation.x = 1.1;
      forearm.add(scytheStem);

      // Curved glowing mantis scythe blade
      const bladeSeg1 = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.026, 0.118), coreMat);
      bladeSeg1.position.set(side * 0.006, -0.028, 0.105);
      bladeSeg1.rotation.x = 0.15;
      forearm.add(bladeSeg1);

      const bladeTip = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.088, 4), trimMat);
      bladeTip.position.set(side * 0.006, -0.056, 0.168);
      bladeTip.rotation.x = Math.PI * 0.65;
      forearm.add(bladeTip);

      baseNode.position.set(side * 0.006, -0.025, 0.048);
      tipNode.position.set(side * 0.006, -0.072, 0.205);
      forearm.add(baseNode, tipNode);
      arm.add(forearm);
      this.torso.add(arm);
    }

    this.buildArticulatedLegs(armorMat, accentMat, trimMat, -0.038, 0.098, 0.022, 0.018, 0.052);
  }

  private buildChronoTitan(
    armorMat: THREE.Material,
    accentMat: THREE.Material,
    coreMat: THREE.Material,
    trimMat: THREE.Material,
  ): void {
    // Towering Kaiju Apex Boss silhouette (scaled by config.scale ~1.36x)
    this.torso.position.set(0, 0.215, 0);
    this.bodyPivot.add(this.torso);

    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.068, 0.145, 8), armorMat);
    chest.position.set(0, 0.015, 0);
    this.torso.add(chest);

    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.088, 0.095), accentMat);
    plate.position.set(0, 0.042, 0.024);
    this.torso.add(plate);

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.042, 1), coreMat);
    core.position.set(0, 0.032, 0.072);
    this.torso.add(core);

    // Twin rotating golden-violet chrono halo rings behind back
    this.orbitExtras.position.set(0, 0.06, -0.092);
    const halo1 = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.008, 8, 32), trimMat);
    this.orbitExtras.add(halo1);
    const halo2 = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.007, 8, 24), coreMat);
    halo2.rotation.y = Math.PI * 0.35;
    this.orbitExtras.add(halo2);
    for (let i = 0; i < 6; i += 1) {
      const ang = (i / 6) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.055, 4), accentMat);
      spoke.position.set(Math.cos(ang) * 0.155, Math.sin(ang) * 0.155, 0);
      spoke.rotation.z = ang - Math.PI / 2;
      this.orbitExtras.add(spoke);
    }
    this.torso.add(this.orbitExtras);

    // Horned crystal crown head
    this.headGroup.position.set(0, 0.125, 0.015);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.064, 0.076), armorMat);
    this.headGroup.add(skull);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.018, 0.022), coreMat);
    visor.position.set(0, 0.008, 0.038);
    this.headGroup.add(visor);

    for (const side of [-1, 1] as const) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.082, 5), trimMat);
      horn.position.set(side * 0.044, 0.056, -0.008);
      horn.rotation.z = -side * 0.38;
      this.headGroup.add(horn);
    }

    this.jaw.position.set(0, -0.024, 0.02);
    const jawMesh = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.022, 0.044), accentMat);
    jawMesh.position.set(0, -0.005, 0.016);
    this.jaw.add(jawMesh);
    this.headGroup.add(this.jaw);
    this.torso.add(this.headGroup);

    // Broad shoulder plasma pylons & oversized gauntlets
    this.leftArm.position.set(-0.128, 0.052, 0.008);
    this.rightArm.position.set(0.128, 0.052, 0.008);
    this.leftForearm.position.set(-0.012, -0.062, 0.01);
    this.rightForearm.position.set(0.012, -0.062, 0.01);

    for (const [arm, forearm, side, baseNode, tipNode] of [
      [this.leftArm, this.leftForearm, -1, this.leftWeaponBase, this.leftWeaponTip],
      [this.rightArm, this.rightForearm, 1, this.rightWeaponBase, this.rightWeaponTip],
    ] as const) {
      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.068, 0.078), trimMat);
      shoulder.position.set(side * 0.018, 0.028, 0);
      arm.add(shoulder);

      const pylon = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.068, 4), coreMat);
      pylon.position.set(side * 0.032, 0.078, -0.01);
      pylon.rotation.z = -side * 0.25;
      arm.add(pylon);

      const bicep = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.068, 6), armorMat);
      bicep.position.set(side * 0.01, -0.032, 0.006);
      arm.add(bicep);

      const gauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.088, 0.074), accentMat);
      gauntlet.position.set(side * 0.018, -0.024, 0.026);
      forearm.add(gauntlet);

      const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.028, 0.034), coreMat);
      knuckle.position.set(side * 0.018, -0.048, 0.062);
      forearm.add(knuckle);

      baseNode.position.set(side * 0.018, 0.012, 0.055);
      tipNode.position.set(side * 0.018, -0.068, 0.082);
      forearm.add(baseNode, tipNode);
      arm.add(forearm);
      this.torso.add(arm);
    }

    this.buildArticulatedLegs(armorMat, accentMat, trimMat, -0.058, 0.115, 0.052, 0.046, 0.076);
  }

  public triggerTaunt(duration: number = 0.65): void {
    this.tauntTimer = duration;
  }

  public setShattered(shattered: boolean): void {
    this.shattered = shattered;
    this.bodyPivot.visible = !shattered;
    if (shattered) {
      this.leftTrail.clear();
      this.rightTrail.clear();
    }
  }

  private buildArticulatedLegs(
    armorMat: THREE.Material,
    accentMat: THREE.Material,
    trimMat: THREE.Material,
    hipX: number,
    hipY: number,
    thighW: number,
    shinW: number,
    footL: number,
  ): void {
    this.leftLeg.position.set(hipX, hipY, 0);
    this.rightLeg.position.set(-hipX, hipY, 0);
    this.leftShin.position.set(0, -0.046, -0.004);
    this.rightShin.position.set(0, -0.046, -0.004);

    for (const [leg, shin] of [
      [this.leftLeg, this.leftShin],
      [this.rightLeg, this.rightShin],
    ] as const) {
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(thighW, 0.054, thighW * 1.1), armorMat);
      thigh.position.set(0, -0.024, 0.004);
      thigh.rotation.x = -0.14;
      leg.add(thigh);

      const lower = new THREE.Mesh(new THREE.BoxGeometry(shinW, 0.052, shinW * 1.1), accentMat);
      lower.position.set(0, -0.024, 0.002);
      shin.add(lower);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(shinW * 1.25, 0.018, footL), trimMat);
      foot.position.set(0, -0.046, footL * 0.26);
      shin.add(foot);

      leg.add(shin);
      this.bodyPivot.add(leg);
    }
  }

  public syncFromFighter(fighter: Fighter, dt: number, time: number): void {
    this.root.position.set(fighter.x, 0, fighter.z);
    this.root.rotation.y = fighter.facingAngle;

    if (this.shattered) {
      this.bodyPivot.visible = false;
      this.leftTrail.update(dt, false);
      this.rightTrail.update(dt, false);
      return;
    }
    this.bodyPivot.visible = true;

    if (this.tauntTimer > 0) {
      this.tauntTimer = Math.max(0, this.tauntTimer - dt);
    }

    // Reset baseline transforms before applying state animation
    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torso.rotation.set(0, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);
    this.jaw.rotation.set(0, 0, 0);
    this.leftArm.rotation.set(0, 0, 0);
    this.rightArm.rotation.set(0, 0, 0);
    this.leftForearm.rotation.set(0, 0, 0);
    this.rightForearm.rotation.set(0, 0, 0);
    this.leftLeg.rotation.set(0, 0, 0);
    this.rightLeg.rotation.set(0, 0, 0);
    this.leftShin.rotation.set(0, 0, 0);
    this.rightShin.rotation.set(0, 0, 0);
    this.tailOrSpines.rotation.set(0, 0, 0);

    // Passive archetype idle accents
    this.orbitExtras.rotation.z = time * (this.monsterKey === 'chrono-titan' ? 0.9 : 1.25);
    if (this.monsterKey === 'zephyr-mantis') {
      const flutter = Math.sin(time * 24) * 0.28;
      this.leftWing.rotation.y = 0.25 + flutter;
      this.rightWing.rotation.y = -0.25 - flutter;
    }

    const isHeavyArchetype =
      this.monsterKey === 'magma-rex' ||
      this.monsterKey === 'aegis-golem' ||
      this.monsterKey === 'chrono-titan';
    const breathe = Math.sin(time * (isHeavyArchetype ? 3.2 : 4.5));
    const speed = Math.hypot(fighter.vx, fighter.vz);

    let showShield = false;
    let showParry = false;
    let showTelegraph = false;
    let telegraphProgress = 0;
    let showSpecialAura = false;
    let specialAuraScale = 1;
    let showDizzy = false;
    let emissiveBoost = 0;
    let trailActive = false;

    if (this.tauntTimer > 0 && (fighter.state === 'idle' || fighter.state === 'move')) {
      const lift = Math.sin((this.tauntTimer / 0.65) * Math.PI);
      this.bodyPivot.position.y = lift * 0.032;
      this.torso.rotation.x = -0.24 * lift;
      this.leftArm.rotation.x = -1.75 * lift;
      this.rightArm.rotation.x = -1.75 * lift;
      this.jaw.rotation.x = 0.55 * lift;
      emissiveBoost = 0.72 * lift;
    }

    switch (fighter.state) {
      case 'idle': {
        this.bodyPivot.position.y = Math.abs(breathe) * 0.009;
        this.torso.rotation.x = 0.08 + breathe * 0.04;
        this.leftArm.rotation.x = -0.35 + breathe * 0.08;
        this.rightArm.rotation.x = -0.45 - breathe * 0.08;
        this.leftForearm.rotation.x = -0.25;
        this.rightForearm.rotation.x = -0.35;
        this.leftArm.rotation.z = 0.16;
        this.rightArm.rotation.z = -0.16;
        this.tailOrSpines.rotation.y = Math.sin(time * 3.8) * 0.25;
        break;
      }
      case 'move': {
        const stride = Math.sin(time * 15);
        this.bodyPivot.position.y = Math.abs(stride) * 0.016;
        this.torso.rotation.x = 0.16 + Math.min(0.2, speed * 0.24);
        this.leftLeg.rotation.x = stride * 0.52;
        this.rightLeg.rotation.x = -stride * 0.52;
        this.leftShin.rotation.x = Math.max(0, -stride) * 0.52;
        this.rightShin.rotation.x = Math.max(0, stride) * 0.52;
        this.leftArm.rotation.x = -0.35 - stride * 0.36;
        this.rightArm.rotation.x = -0.35 + stride * 0.36;
        this.leftForearm.rotation.x = -0.35;
        this.rightForearm.rotation.x = -0.35;
        this.tailOrSpines.rotation.y = -stride * 0.28;
        break;
      }
      case 'light_attack': {
        const total = fighter.attackWindup + fighter.attackActive + fighter.attackRecovery;
        const p = total > 0 ? Math.min(1, fighter.attackElapsed / total) : 0;
        const inWindup = fighter.attackElapsed < fighter.attackWindup;
        const inActive = !inWindup && fighter.attackElapsed < fighter.attackWindup + fighter.attackActive;
        trailActive = !inWindup;

        if (fighter.activeAttack === 'light1') {
          this.torso.rotation.y = inWindup ? -0.58 : inActive ? 0.68 : 0.32 * (1 - p);
          this.rightArm.rotation.x = inWindup ? -1.55 : inActive ? -0.32 : -0.5;
          this.rightArm.rotation.z = inActive ? -0.95 : -0.25;
          this.rightForearm.rotation.x = inWindup ? -0.65 : 0.15;
          this.leftArm.rotation.x = -0.35;
          this.bodyPivot.position.z = inActive ? 0.065 : 0;
        } else if (fighter.activeAttack === 'light2') {
          this.torso.rotation.y = inWindup ? 0.60 : inActive ? -0.72 : -0.3 * (1 - p);
          this.leftArm.rotation.x = inWindup ? -1.55 : inActive ? -0.35 : -0.5;
          this.leftArm.rotation.z = inActive ? 0.95 : 0.25;
          this.leftForearm.rotation.x = inWindup ? -0.65 : 0.15;
          this.rightArm.rotation.x = -0.35;
          this.bodyPivot.position.z = inActive ? 0.072 : 0;
        } else {
          // light3: 360-degree spinning finisher
          this.bodyPivot.rotation.y = fighter.attackElapsed * 19.0;
          this.bodyPivot.position.y = Math.sin(Math.min(1, p * 1.2) * Math.PI) * 0.06;
          this.leftArm.rotation.z = 1.2;
          this.rightArm.rotation.z = -1.2;
          this.leftArm.rotation.x = -0.55;
          this.rightArm.rotation.x = -0.55;
          this.leftForearm.rotation.x = 0.25;
          this.rightForearm.rotation.x = 0.25;
        }
        break;
      }
      case 'heavy_attack': {
        const inWindup = fighter.attackElapsed < fighter.attackWindup;
        const inActive = !inWindup && fighter.attackElapsed < fighter.attackWindup + fighter.attackActive;
        if (inWindup) {
          telegraphProgress = fighter.attackElapsed / Math.max(0.01, fighter.attackWindup);
          showTelegraph = true;
          emissiveBoost = 0.55 + Math.sin(time * 36) * 0.35 + telegraphProgress * 0.85;
          this.bodyPivot.position.y = telegraphProgress * 0.052;
          this.torso.rotation.x = -0.34 * telegraphProgress;
          this.headGroup.rotation.x = -0.25 * telegraphProgress;
          this.jaw.rotation.x = 0.55 * telegraphProgress;
          this.leftArm.rotation.x = -2.45 * telegraphProgress - 0.25;
          this.rightArm.rotation.x = -2.45 * telegraphProgress - 0.25;
          this.leftForearm.rotation.x = -0.35 * telegraphProgress;
          this.rightForearm.rotation.x = -0.35 * telegraphProgress;
        } else if (inActive) {
          trailActive = true;
          this.torso.rotation.x = 0.68;
          this.bodyPivot.position.z = 0.08;
          this.leftArm.rotation.x = -0.28;
          this.rightArm.rotation.x = -0.28;
          this.leftForearm.rotation.x = 0.35;
          this.rightForearm.rotation.x = 0.35;
          this.jaw.rotation.x = 0.35;
          emissiveBoost = 0.95;
        } else {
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
        trailActive = inActive;

        if (inWindup) {
          const wt = fighter.attackElapsed / Math.max(0.01, fighter.attackWindup);
          this.bodyPivot.position.y = 0.02 + wt * 0.095;
          this.leftArm.rotation.x = -1.3;
          this.rightArm.rotation.x = -1.3;
          this.leftArm.rotation.z = 0.95 * (1 - wt);
          this.rightArm.rotation.z = -0.95 * (1 - wt);
          this.jaw.rotation.x = 0.55;
          specialAuraScale = 0.72 + wt * 0.95;
          emissiveBoost = 1.3;
        } else if (inActive) {
          const at =
            (fighter.attackElapsed - fighter.attackWindup) / Math.max(0.01, fighter.attackActive);
          if (this.monsterKey === 'zephyr-mantis') {
            // Cyclone vortex tornado spin
            this.bodyPivot.rotation.y = fighter.attackElapsed * 28.0;
            this.bodyPivot.position.y = 0.055;
            this.leftArm.rotation.z = 1.35;
            this.rightArm.rotation.z = -1.35;
            this.leftForearm.rotation.x = 0.2;
            this.rightForearm.rotation.x = 0.2;
            specialAuraScale = 1.45 + Math.sin(time * 32) * 0.25;
          } else if (this.monsterKey === 'volt-lynx') {
            // Rapid blink-barrage lunging slashes
            this.bodyPivot.rotation.y = Math.sin(at * Math.PI * 6) * 1.4;
            this.bodyPivot.position.z = 0.06;
            this.leftArm.rotation.x = -0.8 + Math.sin(at * Math.PI * 6) * 0.8;
            this.rightArm.rotation.x = -0.8 - Math.sin(at * Math.PI * 6) * 0.8;
            specialAuraScale = 1.15 + at * 0.8;
            this.spawnAfterimage(fighter, dt);
          } else if (this.monsterKey === 'magma-rex') {
            // Double-fist magma eruption ground slam
            this.torso.rotation.x = 0.72;
            this.leftArm.rotation.x = -0.15;
            this.rightArm.rotation.x = -0.15;
            this.bodyPivot.position.y = Math.max(0, 0.04 * (1 - at * 3));
            specialAuraScale = 1.35 + at * 1.5;
          } else {
            // Aegis-Golem levitating prism citadel nova
            this.bodyPivot.position.y = 0.08 * (1 - at * 0.6);
            this.leftArm.rotation.z = 1.5;
            this.rightArm.rotation.z = -1.5;
            this.orbitExtras.rotation.z = time * 8.0;
            specialAuraScale = 1.55 + at * 2.1;
          }
          emissiveBoost = 1.5;
        } else {
          specialAuraScale = 1.05;
          emissiveBoost = 0.35;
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
        this.rightShin.rotation.x = 0.4;
        emissiveBoost = 0.65;
        this.spawnAfterimage(fighter, dt);
        break;
      }
      case 'block': {
        showShield = true;
        showParry = fighter.parryWindowTimer > 0;
        this.bodyPivot.position.y = -0.018;
        this.torso.rotation.x = 0.22;
        this.leftArm.rotation.x = -1.15;
        this.rightArm.rotation.x = -1.15;
        this.leftForearm.rotation.x = -0.55;
        this.rightForearm.rotation.x = -0.55;
        this.leftArm.rotation.z = -0.45;
        this.rightArm.rotation.z = 0.45;
        break;
      }
      case 'clash': {
        this.bodyPivot.position.y = -0.022;
        this.bodyPivot.position.z = Math.sin(time * 38) * 0.012;
        this.torso.rotation.x = 0.42;
        this.leftArm.rotation.x = -1.65;
        this.rightArm.rotation.x = -1.65;
        this.leftForearm.rotation.x = -0.35;
        this.rightForearm.rotation.x = -0.35;
        this.jaw.rotation.x = 0.45;
        emissiveBoost = 0.9 + Math.sin(time * 32) * 0.3;
        trailActive = true;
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
      case 'wall_splat': {
        showDizzy = true;
        this.torso.rotation.x = -0.55;
        this.torso.rotation.z = Math.sin(time * 24) * 0.14;
        this.leftArm.rotation.z = 1.25;
        this.rightArm.rotation.z = -1.25;
        this.bodyPivot.position.y = 0.025;
        this.dizzyGroup.rotation.y = time * 7.0;
        emissiveBoost = 0.7;
        break;
      }
      case 'guard_broken':
      case 'staggered': {
        showDizzy = true;
        this.torso.rotation.x = -0.26;
        this.torso.rotation.z = Math.sin(time * 16) * 0.24;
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
        emissiveBoost = Math.sin(time * 22) > 0 ? 0.18 : -0.1;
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

    // Update Fresnel armor shaders (battle damage cracks below 40% HP + Overdrive + hit flash)
    const hpRatio = fighter.maxHp > 0 ? fighter.hp / fighter.maxHp : 1;
    const damageLevel = hpRatio < 0.4 ? Math.min(1, (0.4 - hpRatio) / 0.4) : 0;
    const hitFlash = fighter.hitFlashTimer > 0 ? 1 : 0;
    const overdrive = fighter.overdriveActive ? 1 : 0;

    updateFresnelUniforms(this.fresnelMaterials, {
      time,
      hitFlash,
      damageLevel,
      overdrive,
      boost: Math.max(0, emissiveBoost),
    });

    if (hitFlash > 0) {
      this.coreMaterial.emissive.setHex(0xffffff);
      this.coreMaterial.emissiveIntensity = 2.6;
    } else {
      this.coreMaterial.emissive.copy(this.baseCoreColor);
      this.coreMaterial.emissiveIntensity =
        this.baseCoreIntensity + Math.max(0, emissiveBoost) + overdrive * 0.5;
    }

    // Ribbon weapon trail tracking (in arenaContainer local space)
    if (trailActive) {
      if (!this.wasAttacking) {
        this.leftTrail.clear();
        this.rightTrail.clear();
      }
      this.root.updateMatrixWorld(true);
      this.leftWeaponTip.getWorldPosition(this.tmpTip);
      this.leftWeaponBase.getWorldPosition(this.tmpBase);
      this.arenaContainer.worldToLocal(this.tmpTip);
      this.arenaContainer.worldToLocal(this.tmpBase);
      this.leftTrail.pushSegment(this.tmpTip, this.tmpBase);

      this.rightWeaponTip.getWorldPosition(this.tmpTip);
      this.rightWeaponBase.getWorldPosition(this.tmpBase);
      this.arenaContainer.worldToLocal(this.tmpTip);
      this.arenaContainer.worldToLocal(this.tmpBase);
      this.rightTrail.pushSegment(this.tmpTip, this.tmpBase);
    }
    this.wasAttacking = trailActive;
    this.leftTrail.update(dt, trailActive);
    this.rightTrail.update(dt, trailActive);

    // Toggle & animate FX attachments
    this.shieldMesh.visible = showShield;
    if (showShield) {
      this.shieldMat.opacity = showParry ? 0.94 : 0.64;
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

    this.specialAura.visible = showSpecialAura;
    if (showSpecialAura) {
      this.specialAura.scale.setScalar(specialAuraScale);
      this.specialAura.rotation.y = time * 4.5;
      this.specialAura.rotation.x = time * 2.8;
      this.specialAuraMat.opacity = Math.max(0.25, 0.92 - (specialAuraScale - 1) * 0.25);
    }

    this.overdriveRing.visible = fighter.overdriveActive && fighter.state !== 'ko';
    if (this.overdriveRing.visible) {
      const odScale = 0.92 + Math.sin(time * 12) * 0.14;
      this.overdriveRing.scale.setScalar(odScale);
      this.overdriveRingMat.opacity = 0.62 + Math.sin(time * 18) * 0.28;
    }

    this.bossArmorRing.visible = fighter.isBoss && fighter.bossArmor > 0 && fighter.state !== 'ko';
    if (this.bossArmorRing.visible) {
      const ratio = fighter.bossMaxArmor > 0 ? fighter.bossArmor / fighter.bossMaxArmor : 1;
      this.bossArmorRing.rotation.y = time * 1.1;
      this.bossArmorRing.rotation.x = Math.sin(time * 0.9) * 0.25;
      this.bossArmorRingMat.color.setHex(fighter.bossPhase === 2 ? 0xff5ce6 : 0xffe44d);
      this.bossArmorRingMat.opacity = 0.18 + ratio * 0.34;
    }

    this.dizzyGroup.visible = showDizzy;

    const palette = MONSTER_ROSTER[this.monsterKey].palette;
    const specialReady = fighter.special >= fighter.maxSpecial;
    this.footRingMat.opacity = specialReady ? 0.95 : 0.62;
    this.footRingMat.color.setHex(
      specialReady
        ? Math.sin(time * 12) > 0
          ? 0xffffff
          : palette.coreHex
        : palette.coreHex,
    );

    const coreScale =
      (isHeavyArchetype ? 0.18 : 0.15) *
      (1 + (specialReady || fighter.overdriveActive ? 0.28 + Math.sin(time * 10) * 0.1 : 0));
    this.coreGlowSprite.scale.set(coreScale, coreScale, 1);

    // Update dash / blink afterimages
    for (const ghost of this.afterimages) {
      if (ghost.life > 0) {
        ghost.life = Math.max(0, ghost.life - dt);
        ghost.mat.opacity = (ghost.life / 0.22) * 0.48;
        if (ghost.life === 0) {
          ghost.mesh.visible = false;
        }
      }
    }
  }

  private spawnAfterimage(fighter: Fighter, dt: number): void {
    this.afterimageSpawnCooldown -= dt;
    if (this.afterimageSpawnCooldown <= 0) {
      this.afterimageSpawnCooldown = 0.05;
      const ghost = this.afterimages[this.afterimageCursor];
      this.afterimageCursor = (this.afterimageCursor + 1) % this.afterimages.length;
      ghost.mesh.position.set(fighter.x, 0.16, fighter.z);
      ghost.mesh.rotation.y = fighter.facingAngle;
      ghost.mesh.visible = true;
      ghost.life = 0.22;
    }
  }

  public dispose(): void {
    this.root.removeFromParent();
    this.leftTrail.dispose();
    this.rightTrail.dispose();
    for (const ghost of this.afterimages) {
      ghost.mesh.removeFromParent();
    }
    for (const item of this.disposables) {
      item.dispose();
    }
  }
}
