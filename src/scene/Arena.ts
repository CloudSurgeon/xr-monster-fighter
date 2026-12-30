import * as THREE from 'three';
import {
  ARENA_DEFAULT_DISTANCE,
  ARENA_DEFAULT_HEIGHT,
  ARENA_MAX_SCALE,
  ARENA_MIN_SCALE,
  ARENA_RADIUS,
} from '../game/types';
import type { FloorDangerZone } from '../game/types';

function createArenaFloorTexture(): THREE.CanvasTexture {
  const size = 1024;
  const cx = size / 2;
  const cy = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Subtle luminous base wash (no dark fill — keeps Micro-OLED transparent outside glow)
    const baseGrad = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.49);
    baseGrad.addColorStop(0, 'rgba(130, 245, 255, 0.24)');
    baseGrad.addColorStop(0.55, 'rgba(40, 200, 255, 0.14)');
    baseGrad.addColorStop(0.88, 'rgba(0, 245, 255, 0.26)');
    baseGrad.addColorStop(1, 'rgba(0, 245, 255, 0.0)');
    ctx.fillStyle = baseGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
    ctx.fill();

    // Subtle hex lattice inside the ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = 'rgba(120, 245, 255, 0.20)';
    ctx.lineWidth = 2;
    const hexR = 46;
    const hexH = Math.sqrt(3) * hexR;
    for (let row = -10; row <= 10; row += 1) {
      for (let col = -10; col <= 10; col += 1) {
        const hx = cx + col * hexR * 1.5;
        const hy = cy + row * hexH + (Math.abs(col) % 2 === 1 ? hexH * 0.5 : 0);
        ctx.beginPath();
        for (let k = 0; k < 6; k += 1) {
          const ang = (k * Math.PI) / 3;
          const px = hx + Math.cos(ang) * (hexR - 2);
          const py = hy + Math.sin(ang) * (hexR - 2);
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();

    // Concentric range rings
    const ringRadii = [0.16, 0.30, 0.415, 0.468];
    const ringColors = [
      'rgba(255, 255, 255, 0.55)',
      'rgba(76, 250, 255, 0.52)',
      'rgba(100, 220, 255, 0.45)',
      'rgba(130, 255, 255, 0.88)',
    ];
    ringRadii.forEach((r, idx) => {
      ctx.strokeStyle = ringColors[idx] ?? 'rgba(100,245,255,0.5)';
      ctx.lineWidth = idx === ringRadii.length - 1 ? 8 : 3.5;
      ctx.beginPath();
      ctx.arc(cx, cy, size * r, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Side duel tint arcs: left cyan (Player), right coral-crimson (AI)
    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(0, 245, 255, 0.72)';
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.445, Math.PI * 0.58, Math.PI * 1.42);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 85, 100, 0.72)';
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.445, -Math.PI * 0.42, Math.PI * 0.42);
    ctx.stroke();

    // Radial alignment ticks around outer ring
    for (let i = 0; i < 48; i += 1) {
      const ang = (i / 48) * Math.PI * 2;
      const major = i % 6 === 0;
      const inner = size * (major ? 0.39 : 0.432);
      const outer = size * 0.464;
      ctx.strokeStyle = major ? 'rgba(255, 255, 255, 0.85)' : 'rgba(110, 245, 255, 0.55)';
      ctx.lineWidth = major ? 5 : 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
      ctx.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer);
      ctx.stroke();
    }

    // Center duel split line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.lineWidth = 4;
    ctx.setLineDash([18, 16]);
    ctx.beginPath();
    ctx.moveTo(cx, cy - size * 0.39);
    ctx.lineTo(cx, cy + size * 0.39);
    ctx.stroke();
    ctx.setLineDash([]);

    // Center octagon duel crest
    ctx.strokeStyle = 'rgba(220, 255, 255, 0.90)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const px = cx + Math.cos(ang) * size * 0.085;
      const py = cy + Math.sin(ang) * size * 0.085;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();

    // Inner bright core
    ctx.fillStyle = 'rgba(180, 255, 255, 0.32)';
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.042, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

interface PylonEntry {
  angle: number;
  bladeMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshStandardMaterial;
  flash: number;
  splat: number;
}

interface DangerZoneDecal {
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  fill: THREE.Mesh;
  fillMat: THREE.MeshBasicMaterial;
  cone: THREE.Mesh;
  coneMat: THREE.MeshBasicMaterial;
}

export function clampArenaScale(scale: number): number {
  return Math.max(ARENA_MIN_SCALE, Math.min(ARENA_MAX_SCALE, scale));
}

export class Arena {
  public readonly group = new THREE.Group();
  private readonly outerHalo = new THREE.Group();
  private readonly subRing: THREE.Mesh;
  private readonly calibrationRing: THREE.Mesh;
  private readonly calibrationMat: THREE.MeshBasicMaterial;
  private readonly floorDiscMat: THREE.MeshBasicMaterial;
  private readonly mainRailMat: THREE.MeshStandardMaterial;
  private readonly pylons: PylonEntry[] = [];
  private readonly dangerDecals: DangerZoneDecal[] = [];
  private calibrationTimer = 0;
  private elapsed = 0;
  private arenaScale = 1.0;
  private baseYaw = 0;
  private userYawOffset = 0;

  private readonly tmpForward = new THREE.Vector3();

  constructor() {
    this.group.position.set(0, ARENA_DEFAULT_HEIGHT, -ARENA_DEFAULT_DISTANCE);

    // 1. Translucent holographic floor disc
    const floorTex = createArenaFloorTexture();
    const floorGeo = new THREE.CircleGeometry(ARENA_RADIUS, 72);
    floorGeo.rotateX(-Math.PI / 2);
    this.floorDiscMat = new THREE.MeshBasicMaterial({
      map: floorTex,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const floorDisc = new THREE.Mesh(floorGeo, this.floorDiscMat);
    floorDisc.position.y = 0.002;
    this.group.add(floorDisc);

    // Solid-feeling translucent rim apron so tabletop edge is readable against bright rooms
    const apronGeo = new THREE.RingGeometry(ARENA_RADIUS - 0.045, ARENA_RADIUS + 0.005, 72);
    apronGeo.rotateX(-Math.PI / 2);
    const apronMat = new THREE.MeshBasicMaterial({
      color: 0x50f6ff,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.position.y = 0.004;
    this.group.add(apron);

    // 2. Main outer glowing boundary torus ring (1.20m diameter)
    const mainRailGeo = new THREE.TorusGeometry(ARENA_RADIUS, 0.013, 16, 96);
    mainRailGeo.rotateX(Math.PI / 2);
    this.mainRailMat = new THREE.MeshStandardMaterial({
      color: 0xb8fcff,
      emissive: 0x00efff,
      emissiveIntensity: 1.45,
      roughness: 0.18,
      metalness: 0.35,
    });
    const mainRail = new THREE.Mesh(mainRailGeo, this.mainRailMat);
    mainRail.position.y = 0.01;
    this.group.add(mainRail);

    // 3. Slow-rotating segmented outer halo ring (0.635m)
    const haloRadius = ARENA_RADIUS + 0.036;
    const arcCount = 6;
    const arcLength = (Math.PI * 2) / arcCount;
    for (let i = 0; i < arcCount; i += 1) {
      const arcGeo = new THREE.TorusGeometry(haloRadius, 0.0055, 8, 22, arcLength * 0.62);
      arcGeo.rotateX(Math.PI / 2);
      const isLeft = i === 2 || i === 3;
      const isRight = i === 0 || i === 5;
      const arcColor = isLeft ? 0x2df6ff : isRight ? 0xff5a6e : 0x72c8ff;
      const arcMat = new THREE.MeshBasicMaterial({
        color: arcColor,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const arcMesh = new THREE.Mesh(arcGeo, arcMat);
      arcMesh.rotation.y = i * arcLength + arcLength * 0.19;
      arcMesh.position.y = 0.012;
      this.outerHalo.add(arcMesh);
    }
    this.group.add(this.outerHalo);

    // 4. Floating holographic emitter sub-ring & 4 diagonal energy struts
    const subRingGeo = new THREE.TorusGeometry(0.40, 0.009, 12, 64);
    subRingGeo.rotateX(Math.PI / 2);
    const subRingMat = new THREE.MeshStandardMaterial({
      color: 0xa2e8ff,
      emissive: 0x00b8ff,
      emissiveIntensity: 1.15,
      roughness: 0.25,
      metalness: 0.4,
    });
    this.subRing = new THREE.Mesh(subRingGeo, subRingMat);
    this.subRing.position.y = -0.058;
    this.group.add(this.subRing);

    const innerGlowDisc = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.39, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x35d8ff,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    innerGlowDisc.position.y = -0.058;
    this.group.add(innerGlowDisc);

    const strutMat = new THREE.MeshStandardMaterial({
      color: 0xbaf6ff,
      emissive: 0x00d9ff,
      emissiveIntensity: 0.95,
      roughness: 0.25,
      metalness: 0.45,
    });
    for (let i = 0; i < 4; i += 1) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const start = new THREE.Vector3(Math.cos(ang) * 0.40, -0.058, Math.sin(ang) * 0.40);
      const end = new THREE.Vector3(
        Math.cos(ang) * ARENA_RADIUS,
        0.008,
        Math.sin(ang) * ARENA_RADIUS,
      );
      const dir = new THREE.Vector3().subVectors(end, start);
      const len = dir.length();
      const strutGeo = new THREE.CylinderGeometry(0.006, 0.008, len, 8);
      const strut = new THREE.Mesh(strutGeo, strutMat);
      strut.position.copy(start).addScaledVector(dir, 0.5);
      strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      this.group.add(strut);
    }

    // 5. Eight perimeter holo-pylons with vertical translucent light barrier blades
    const pylonRadius = ARENA_RADIUS + 0.015;
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2;
      const pylonGroup = new THREE.Group();
      pylonGroup.position.set(Math.cos(angle) * pylonRadius, 0.01, Math.sin(angle) * pylonRadius);
      pylonGroup.rotation.y = -angle;

      const baseMat = new THREE.MeshStandardMaterial({
        color: 0xd0f9ff,
        emissive: 0x00bfff,
        emissiveIntensity: 0.75,
        roughness: 0.2,
        metalness: 0.5,
      });
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.02, 0.075, 6), baseMat);
      base.position.y = 0.036;
      pylonGroup.add(base);

      const coreColor = Math.cos(angle) < -0.2 ? 0x00f5ff : Math.cos(angle) > 0.2 ? 0xff4b66 : 0x70d8ff;
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: coreColor,
        emissiveIntensity: 1.5,
        roughness: 0.1,
      });
      const tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.014, 0), coreMat);
      tip.position.y = 0.095;
      pylonGroup.add(tip);

      // Vertical translucent barrier blade between neighboring pylons
      const bladeMat = new THREE.MeshBasicMaterial({
        color: 0x45f2ff,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.11), bladeMat);
      blade.position.set(-0.015, 0.068, 0.12);
      blade.rotation.y = Math.PI * 0.5 + 0.34;
      pylonGroup.add(blade);

      this.group.add(pylonGroup);
      this.pylons.push({
        angle,
        bladeMat,
        coreMat,
        flash: 0,
        splat: 0,
      });
    }

    // 5b. Pooled Projected Floor Danger-Zone Decals (for heavy slams, specials, and geysers)
    const dzRingGeo = new THREE.RingGeometry(0.86, 1.0, 36);
    dzRingGeo.rotateX(-Math.PI / 2);
    const dzFillGeo = new THREE.CircleGeometry(0.95, 36);
    dzFillGeo.rotateX(-Math.PI / 2);
    const dzConeGeo = new THREE.CircleGeometry(1.0, 24, -Math.PI * 0.42, Math.PI * 0.84);
    dzConeGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i += 1) {
      const group = new THREE.Group();
      group.position.y = 0.015;
      group.visible = false;

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xff3b52,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(dzRingGeo, ringMat);

      const fillMat = new THREE.MeshBasicMaterial({
        color: 0xff5a24,
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const fill = new THREE.Mesh(dzFillGeo, fillMat);
      fill.position.y = -0.001;

      const coneMat = new THREE.MeshBasicMaterial({
        color: 0xff3848,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(dzConeGeo, coneMat);
      cone.position.y = -0.001;

      group.add(ring, fill, cone);
      this.group.add(group);
      this.dangerDecals.push({ group, ring, ringMat, fill, fillMat, cone, coneMat });
    }

    // 6. Calibration pulse ring played on recenter()
    const calGeo = new THREE.RingGeometry(0.45, 0.54, 64);
    calGeo.rotateX(-Math.PI / 2);
    this.calibrationMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.calibrationRing = new THREE.Mesh(calGeo, this.calibrationMat);
    this.calibrationRing.position.y = 0.018;
    this.calibrationRing.visible = false;
    this.group.add(this.calibrationRing);

    // 7. Colored rim point lights mounted to the arena so monsters catch bright edge highlights
    const cyanRim = new THREE.PointLight(0x28f4ff, 2.2, 2.2, 1.4);
    cyanRim.position.set(-0.68, 0.34, 0.30);
    this.group.add(cyanRim);

    const crimsonRim = new THREE.PointLight(0xff5240, 2.2, 2.2, 1.4);
    crimsonRim.position.set(0.68, 0.34, 0.25);
    this.group.add(crimsonRim);
  }

  public getScale(): number {
    return this.arenaScale;
  }

  public setScale(scale: number): number {
    this.arenaScale = clampArenaScale(scale);
    this.group.scale.setScalar(this.arenaScale);
    this.group.updateMatrixWorld(true);
    return this.arenaScale;
  }

  public rotateYaw(deltaRad: number): void {
    this.userYawOffset += deltaRad;
    this.group.rotation.y = this.baseYaw + this.userYawOffset;
    this.group.updateMatrixWorld(true);
  }

  public getUserYawOffset(): number {
    return this.userYawOffset;
  }

  public getTotalYaw(): number {
    return this.baseYaw + this.userYawOffset;
  }

  public setAnchorPose(worldPos: THREE.Vector3, yawRad?: number): void {
    this.group.position.copy(worldPos);
    if (yawRad !== undefined) {
      this.baseYaw = yawRad;
      this.userYawOffset = 0;
      this.group.rotation.y = yawRad;
    }
    this.group.updateMatrixWorld(true);
  }

  public triggerCalibrationPulse(): void {
    this.calibrationTimer = 0.58;
    this.calibrationRing.visible = true;
    this.calibrationRing.scale.setScalar(0.25);
  }

  public setDangerZones(zones: readonly FloorDangerZone[]): void {
    for (let i = 0; i < this.dangerDecals.length; i += 1) {
      const decal = this.dangerDecals[i];
      const zone = zones[i];
      if (!zone) {
        decal.group.visible = false;
        continue;
      }

      decal.group.visible = true;
      decal.group.position.set(zone.x, 0.015, zone.z);
      decal.group.scale.setScalar(zone.radius);
      const pulse = 0.72 + Math.sin(this.elapsed * 26) * 0.25;
      const p = Math.max(0.06, Math.min(1, zone.progress));

      if (zone.isGeyser || zone.coneCos <= -0.5) {
        decal.ring.visible = true;
        decal.fill.visible = true;
        decal.cone.visible = false;
        decal.ringMat.color.setHex(p > 0.72 ? 0xffffff : zone.colorHex);
        decal.ringMat.opacity = 0.85 * pulse;
        decal.fillMat.color.setHex(zone.colorHex);
        decal.fillMat.opacity = 0.24 + p * 0.42;
        decal.fill.scale.setScalar(0.1 + p * 0.9);
      } else {
        // Directional heavy slam wedge facing attacker's forward angle
        decal.ring.visible = true;
        decal.fill.visible = true;
        decal.cone.visible = true;
        decal.group.rotation.y = zone.angle - Math.PI * 0.5;
        decal.ringMat.color.setHex(p > 0.7 ? 0xffffff : zone.colorHex);
        decal.ringMat.opacity = 0.65 * pulse;
        decal.fillMat.color.setHex(zone.colorHex);
        decal.fillMat.opacity = 0.16 + p * 0.26;
        decal.fill.scale.setScalar(0.12 + p * 0.88);
        decal.coneMat.color.setHex(p > 0.72 ? 0xffe44d : zone.colorHex);
        decal.coneMat.opacity = 0.22 + p * 0.34;
        decal.cone.scale.setScalar(0.35 + p * 0.65);
      }
    }
  }

  public recenter(
    viewerWorldPos: THREE.Vector3,
    viewerForward: THREE.Vector3,
    isXR: boolean,
  ): void {
    this.tmpForward.set(viewerForward.x, 0, viewerForward.z);
    if (this.tmpForward.lengthSq() < 1e-4) {
      this.tmpForward.set(0, 0, -1);
    } else {
      this.tmpForward.normalize();
    }

    const targetY = isXR
      ? Math.max(0.55, Math.min(1.25, viewerWorldPos.y - 0.52))
      : ARENA_DEFAULT_HEIGHT;

    this.group.position.set(
      viewerWorldPos.x + this.tmpForward.x * ARENA_DEFAULT_DISTANCE,
      targetY,
      viewerWorldPos.z + this.tmpForward.z * ARENA_DEFAULT_DISTANCE,
    );

    // Local +Z faces viewer so back-edge HUD at local -Z always squares to the user
    this.baseYaw = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
    this.userYawOffset = 0;
    this.group.rotation.y = this.baseYaw;
    this.group.updateMatrixWorld(true);

    this.triggerCalibrationPulse();
  }

  public triggerBoundaryFlash(angle: number): void {
    for (const p of this.pylons) {
      let diff = Math.abs(angle - p.angle);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < 1.15) {
        const strength = 1 - diff / 1.15;
        p.flash = Math.max(p.flash, 0.65 + 0.35 * strength);
      }
    }
  }

  public triggerWallSplatArc(angle: number): void {
    for (const p of this.pylons) {
      let diff = Math.abs(angle - p.angle);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < 1.5) {
        p.splat = 1.0;
        p.flash = 1.0;
      }
    }
  }

  public update(dt: number): void {
    this.elapsed += dt;

    this.outerHalo.rotation.y += dt * 0.24;
    this.subRing.rotation.z = Math.sin(this.elapsed * 0.8) * 0.02;
    this.mainRailMat.emissiveIntensity = 1.32 + Math.sin(this.elapsed * 3.1) * 0.22;
    this.floorDiscMat.opacity = 0.56 + Math.sin(this.elapsed * 2.0) * 0.05;

    for (let i = 0; i < this.pylons.length; i += 1) {
      const p = this.pylons[i];
      if (p.splat > 0) {
        p.splat = Math.max(0, p.splat - dt * 1.9);
      }
      if (p.flash > 0) {
        p.flash = Math.max(0, p.flash - dt * 2.6);
        p.bladeMat.color.setHex(p.splat > 0.2 ? 0xffe44d : 0xff8c38);
        p.bladeMat.opacity = 0.16 + Math.max(p.flash, p.splat) * 0.78;
        p.coreMat.emissive.setHex(p.splat > 0.2 ? 0xffffff : 0xffb830);
        p.coreMat.emissiveIntensity = 1.8 + Math.max(p.flash, p.splat) * 1.6;
      } else {
        const defaultBlade = Math.cos(p.angle) < -0.2 ? 0x3bf6ff : Math.cos(p.angle) > 0.2 ? 0xff5a6e : 0x58e2ff;
        p.bladeMat.color.setHex(defaultBlade);
        p.bladeMat.opacity = 0.11 + Math.sin(this.elapsed * 3.2 + i * 0.7) * 0.03;
        const defaultCore = Math.cos(p.angle) < -0.2 ? 0x00f5ff : Math.cos(p.angle) > 0.2 ? 0xff4b66 : 0x70d8ff;
        p.coreMat.emissive.setHex(defaultCore);
        p.coreMat.emissiveIntensity = 1.4 + Math.sin(this.elapsed * 4.0 + i) * 0.2;
      }
    }

    if (this.calibrationTimer > 0) {
      this.calibrationTimer = Math.max(0, this.calibrationTimer - dt);
      const t = 1 - this.calibrationTimer / 0.58;
      this.calibrationRing.scale.setScalar(0.22 + t * 1.15);
      this.calibrationMat.opacity = (1 - t) * 0.85;
      if (this.calibrationTimer === 0) {
        this.calibrationRing.visible = false;
      }
    }
  }
}
