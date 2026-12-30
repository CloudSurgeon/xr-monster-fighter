import * as THREE from 'three';

interface SparkEntry {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface ShockwaveEntry {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
}

interface PillarEntry {
  group: THREE.Group;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  baseRadius: number;
}

interface CalloutEntry {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  baseW: number;
  baseH: number;
}

export type DamageNumberStyle = 'normal' | 'heavy' | 'enemy' | 'heal';

export class VfxSystem {
  public readonly group = new THREE.Group();
  private readonly sparks: SparkEntry[] = [];
  private readonly shockwaves: ShockwaveEntry[] = [];
  private readonly pillars: PillarEntry[] = [];
  private readonly callouts: CalloutEntry[] = [];
  private readonly calloutTextures = new Map<string, THREE.CanvasTexture>();

  private sparkCursor = 0;
  private shockwaveCursor = 0;
  private pillarCursor = 0;
  private calloutCursor = 0;

  constructor() {
    // 1. Pooled emissive spark shards
    const sparkGeo = new THREE.BoxGeometry(0.012, 0.012, 0.044);
    for (let i = 0; i < 84; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.sparks.push({ mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.35 });
    }

    // 2. Pooled expanding holographic shockwave rings
    const ringGeo = new THREE.RingGeometry(0.11, 0.145, 42);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 16; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.shockwaves.push({
        mesh,
        mat,
        life: 0,
        maxLife: 0.4,
        startScale: 0.4,
        endScale: 3.0,
      });
    }

    // 3. Pooled vertical energy eruption pillars (Magma geysers, Prism nova, Overdrive)
    const outerGeo = new THREE.CylinderGeometry(0.75, 1.0, 0.52, 16, 1, true);
    outerGeo.translate(0, 0.26, 0);
    const coreGeo = new THREE.CylinderGeometry(0.28, 0.48, 0.62, 12, 1, true);
    coreGeo.translate(0, 0.31, 0);
    for (let i = 0; i < 8; i += 1) {
      const group = new THREE.Group();
      group.visible = false;
      const outerMat = new THREE.MeshBasicMaterial({
        color: 0xff6a24,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      group.add(new THREE.Mesh(outerGeo, outerMat), new THREE.Mesh(coreGeo, coreMat));
      this.group.add(group);
      this.pillars.push({
        group,
        outerMat,
        coreMat,
        life: 0,
        maxLife: 0.45,
        baseRadius: 0.14,
      });
    }

    // 4. Pooled floating 3D holographic callout & damage number sprites
    for (let i = 0; i < 16; i += 1) {
      const mat = new THREE.SpriteMaterial({
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.group.add(sprite);
      this.callouts.push({
        sprite,
        mat,
        life: 0,
        maxLife: 0.9,
        vx: 0,
        vy: 0.18,
        baseW: 0.46,
        baseH: 0.115,
      });
    }
  }

  public spawnSparks(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number,
    speed: number = 1.6,
  ): void {
    for (let i = 0; i < count; i += 1) {
      const spark = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.sparks.length;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.72 - 0.18;
      const mag = speed * (0.45 + Math.random() * 0.85);

      spark.vx = Math.cos(theta) * Math.cos(phi) * mag;
      spark.vy = Math.sin(phi) * mag + 0.55;
      spark.vz = Math.sin(theta) * Math.cos(phi) * mag;
      spark.maxLife = 0.24 + Math.random() * 0.22;
      spark.life = spark.maxLife;

      spark.mat.color.setHex(i % 3 === 0 ? 0xffffff : colorHex);
      spark.mat.opacity = 1;
      spark.mesh.position.set(x, y, z);
      spark.mesh.scale.setScalar(0.8 + Math.random() * 0.75);
      spark.mesh.visible = true;
    }
  }

  public spawnBattleDamageSpark(x: number, y: number, z: number, colorHex: number): void {
    const spark = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % this.sparks.length;

    const theta = Math.random() * Math.PI * 2;
    spark.vx = Math.cos(theta) * 0.18;
    spark.vy = 0.55 + Math.random() * 0.45;
    spark.vz = Math.sin(theta) * 0.18;
    spark.maxLife = 0.42;
    spark.life = spark.maxLife;

    spark.mat.color.setHex(colorHex);
    spark.mat.opacity = 0.88;
    spark.mesh.position.set(x + (Math.random() - 0.5) * 0.1, y, z + (Math.random() - 0.5) * 0.1);
    spark.mesh.scale.set(0.55, 0.55, 0.9);
    spark.mesh.visible = true;
  }

  public spawnShockwave(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    startScale: number = 0.35,
    endScale: number = 2.6,
    duration: number = 0.38,
    tiltX: number = 0,
  ): void {
    const sw = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % this.shockwaves.length;

    sw.mesh.position.set(x, y, z);
    sw.mesh.rotation.set(tiltX, Math.random() * Math.PI, 0);
    sw.startScale = startScale;
    sw.endScale = endScale;
    sw.maxLife = duration;
    sw.life = duration;
    sw.mat.color.setHex(colorHex);
    sw.mat.opacity = 0.95;
    sw.mesh.scale.setScalar(startScale);
    sw.mesh.visible = true;
  }

  public spawnEnergyPillar(
    x: number,
    z: number,
    colorHex: number,
    radius: number = 0.14,
    duration: number = 0.46,
  ): void {
    const pillar = this.pillars[this.pillarCursor];
    this.pillarCursor = (this.pillarCursor + 1) % this.pillars.length;

    pillar.baseRadius = radius;
    pillar.maxLife = duration;
    pillar.life = duration;
    pillar.outerMat.color.setHex(colorHex);
    pillar.outerMat.opacity = 0.88;
    pillar.coreMat.color.setHex(0xffffff);
    pillar.coreMat.opacity = 0.92;
    pillar.group.position.set(x, 0.01, z);
    pillar.group.scale.set(radius, 0.15, radius);
    pillar.group.visible = true;
  }

  public spawnCallout(
    text: string,
    x: number,
    y: number,
    z: number,
    colorCss: string = '#ffffff',
    duration: number = 0.95,
  ): void {
    const key = `C|${text}|${colorCss}`;
    let tex = this.calloutTextures.get(key);
    if (!tex) {
      tex = this.createTextTexture(text, colorCss, 512, 128, 50);
      this.calloutTextures.set(key, tex);
    }

    const entry = this.callouts[this.calloutCursor];
    this.calloutCursor = (this.calloutCursor + 1) % this.callouts.length;

    entry.mat.map = tex;
    entry.mat.needsUpdate = true;
    entry.mat.opacity = 1;
    entry.sprite.position.set(x, y, z);
    entry.baseW = 0.46;
    entry.baseH = 0.115;
    entry.sprite.scale.set(entry.baseW, entry.baseH, 1);
    entry.maxLife = duration;
    entry.life = duration;
    entry.vx = 0;
    entry.vy = 0.16;
    entry.sprite.visible = true;
  }

  public spawnDamageNumber(
    amount: number,
    x: number,
    y: number,
    z: number,
    style: DamageNumberStyle = 'normal',
  ): void {
    const prefix = style === 'heal' ? '+' : '';
    const text = `${prefix}${Math.round(amount)}`;
    const colorCss =
      style === 'heavy'
        ? '#ffe44d'
        : style === 'enemy'
          ? '#ff5f73'
          : style === 'heal'
            ? '#4dffb2'
            : '#8ffaff';
    const key = `N|${text}|${colorCss}`;
    let tex = this.calloutTextures.get(key);
    if (!tex) {
      tex = this.createTextTexture(text, colorCss, 256, 128, style === 'heavy' ? 76 : 64);
      this.calloutTextures.set(key, tex);
    }

    const entry = this.callouts[this.calloutCursor];
    this.calloutCursor = (this.calloutCursor + 1) % this.callouts.length;

    entry.mat.map = tex;
    entry.mat.needsUpdate = true;
    entry.mat.opacity = 1;
    const jitter = (Math.random() - 0.5) * 0.08;
    entry.sprite.position.set(x + jitter, y + 0.12, z);
    entry.baseW = style === 'heavy' ? 0.24 : 0.19;
    entry.baseH = style === 'heavy' ? 0.12 : 0.095;
    entry.sprite.scale.set(entry.baseW, entry.baseH, 1);
    entry.maxLife = 0.68;
    entry.life = entry.maxLife;
    entry.vx = jitter * 1.4;
    entry.vy = 0.28;
    entry.sprite.visible = true;
  }

  private createTextTexture(
    text: string,
    colorCss: string,
    width: number,
    height: number,
    fontSize: number,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, width, height);
      ctx.font = `900 ${fontSize}px "Orbitron", "Rajdhani", "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.shadowColor = colorCss;
      ctx.shadowBlur = 22;
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.strokeText(text, width / 2, height / 2);

      ctx.fillStyle = colorCss;
      ctx.fillText(text, width / 2, height / 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public update(dt: number): void {
    for (const s of this.sparks) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      s.vy -= 3.8 * dt;
      const drag = Math.max(0, 1 - dt * 3.2);
      s.vx *= drag;
      s.vz *= drag;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y = Math.max(0.01, s.mesh.position.y + s.vy * dt);
      s.mesh.position.z += s.vz * dt;
      s.mesh.lookAt(
        s.mesh.position.x + s.vx,
        s.mesh.position.y + s.vy,
        s.mesh.position.z + s.vz,
      );
      const t = s.life / s.maxLife;
      s.mat.opacity = t;
      s.mesh.scale.set(0.6 + t * 0.5, 0.6 + t * 0.5, 0.9 + t * 1.4);
    }

    for (const sw of this.shockwaves) {
      if (sw.life <= 0) continue;
      sw.life -= dt;
      if (sw.life <= 0) {
        sw.mesh.visible = false;
        continue;
      }
      const p = 1 - sw.life / sw.maxLife;
      const eased = 1 - (1 - p) * (1 - p);
      sw.mesh.scale.setScalar(sw.startScale + (sw.endScale - sw.startScale) * eased);
      sw.mat.opacity = (1 - p) * 0.92;
    }

    for (const p of this.pillars) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.group.visible = false;
        continue;
      }
      const progress = 1 - p.life / p.maxLife;
      const heightScale = progress < 0.2 ? 0.35 + (progress / 0.2) * 1.15 : 1.5 * (1 - progress * 0.35);
      const widthScale = p.baseRadius * (progress < 0.25 ? 0.8 + progress * 1.5 : 1.15 - progress * 0.45);
      p.group.scale.set(Math.max(0.02, widthScale), Math.max(0.05, heightScale), Math.max(0.02, widthScale));
      const fade = Math.max(0, 1 - progress);
      p.outerMat.opacity = fade * 0.82;
      p.coreMat.opacity = fade * fade * 0.95;
    }

    for (const c of this.callouts) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.sprite.visible = false;
        continue;
      }
      c.sprite.position.x += c.vx * dt;
      c.sprite.position.y += c.vy * dt;
      const t = c.life / c.maxLife;
      c.mat.opacity = t > 0.72 ? (1 - t) / 0.28 : t / 0.72;
      const pop = 1 + Math.max(0, t - 0.8) * 0.95;
      c.sprite.scale.set(c.baseW * pop, c.baseH * pop, 1);
    }
  }
}
