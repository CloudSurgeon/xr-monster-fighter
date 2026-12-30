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

interface CalloutEntry {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  life: number;
  maxLife: number;
  vy: number;
}

export class VfxSystem {
  public readonly group = new THREE.Group();
  private readonly sparks: SparkEntry[] = [];
  private readonly shockwaves: ShockwaveEntry[] = [];
  private readonly callouts: CalloutEntry[] = [];
  private readonly calloutTextures = new Map<string, THREE.CanvasTexture>();

  private sparkCursor = 0;
  private shockwaveCursor = 0;
  private calloutCursor = 0;

  constructor() {
    // 1. Pooled emissive spark shards
    const sparkGeo = new THREE.BoxGeometry(0.012, 0.012, 0.044);
    for (let i = 0; i < 64; i += 1) {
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
    for (let i = 0; i < 14; i += 1) {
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

    // 3. Pooled floating 3D holographic callout sprites
    for (let i = 0; i < 6; i += 1) {
      const mat = new THREE.SpriteMaterial({
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.group.add(sprite);
      this.callouts.push({ sprite, mat, life: 0, maxLife: 0.9, vy: 0.18 });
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

  public spawnCallout(
    text: string,
    x: number,
    y: number,
    z: number,
    colorCss: string = '#ffffff',
    duration: number = 0.95,
  ): void {
    const key = `${text}|${colorCss}`;
    let tex = this.calloutTextures.get(key);
    if (!tex) {
      tex = this.createCalloutTexture(text, colorCss);
      this.calloutTextures.set(key, tex);
    }

    const entry = this.callouts[this.calloutCursor];
    this.calloutCursor = (this.calloutCursor + 1) % this.callouts.length;

    entry.mat.map = tex;
    entry.mat.needsUpdate = true;
    entry.mat.opacity = 1;
    entry.sprite.position.set(x, y, z);
    entry.sprite.scale.set(0.46, 0.115, 1);
    entry.maxLife = duration;
    entry.life = duration;
    entry.vy = 0.16;
    entry.sprite.visible = true;
  }

  private createCalloutTexture(text: string, colorCss: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = '800 50px "Orbitron", "Rajdhani", "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.shadowColor = colorCss;
      ctx.shadowBlur = 22;
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.strokeText(text, canvas.width / 2, canvas.height / 2);

      ctx.fillStyle = colorCss;
      ctx.fillText(text, canvas.width / 2, canvas.height / 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public update(dt: number): void {
    // Update sparks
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

    // Update shockwaves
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

    // Update callouts
    for (const c of this.callouts) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.sprite.visible = false;
        continue;
      }
      c.sprite.position.y += c.vy * dt;
      const t = c.life / c.maxLife;
      c.mat.opacity = t > 0.72 ? (1 - t) / 0.28 : t / 0.72;
      const pop = 1 + Math.max(0, t - 0.8) * 0.85;
      c.sprite.scale.set(0.46 * pop, 0.115 * pop, 1);
    }
  }
}
