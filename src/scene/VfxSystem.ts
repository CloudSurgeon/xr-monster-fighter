import * as THREE from 'three';

function createRadialFlareTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.18, 'rgba(255, 255, 255, 0.92)');
    grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.32)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let dummySlashTex: THREE.DataTexture | null = null;
function getDummySlashTexture(): THREE.DataTexture {
  if (dummySlashTex) return dummySlashTex;
  dummySlashTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  dummySlashTex.needsUpdate = true;
  return dummySlashTex;
}

const SLASH_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SLASH_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform vec3 uColorPrimary;
  uniform vec3 uColorAccent;
  uniform sampler2D uSlashTex;
  uniform float uUseSlashTex;
  varying vec2 vUv;

  void main() {
    // Taper arc sharply along leading & trailing edges
    float along = clamp(vUv.x, 0.0, 1.0);
    float across = clamp(vUv.y, 0.0, 1.0);
    float head = smoothstep(0.0, 0.35, along - uProgress * 0.45);
    float tail = 1.0 - smoothstep(0.55, 1.0, along);
    float sweep = smoothstep(0.0, 0.14, uProgress) * (1.0 - smoothstep(0.32, 1.0, uProgress));
    float radialCore = smoothstep(0.18, 0.72, across) * (1.0 - smoothstep(0.86, 1.0, across));
    float noise = 0.72 + 0.28 * sin(along * 28.0 - uProgress * 22.0);
    float mask = max(0.0, head * tail * radialCore * noise * sweep);

    if (uUseSlashTex > 0.5) {
      vec3 tx = texture2D(uSlashTex, vUv).rgb;
      float txLum = max(max(tx.r, tx.g), tx.b);
      mask = mix(mask, txLum * sweep * 1.15, 0.65);
    }

    vec3 col = mix(uColorPrimary, uColorAccent, smoothstep(0.45, 0.92, across));
    col = mix(col, vec3(1.0), smoothstep(0.75, 0.98, across) * 0.55);
    gl_FragColor = vec4(col * mask * 1.65, clamp(mask * 1.25, 0.0, 1.0));
  }
`;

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

interface ShatterShard {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  life: number;
  maxLife: number;
}

interface SlashArcEntry {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  life: number;
  maxLife: number;
  startYaw: number;
  sweepDir: number;
}

interface ImpactLightEntry {
  light: THREE.PointLight;
  life: number;
  maxLife: number;
  peakIntensity: number;
}

interface BloomFlareEntry {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
}

export type DamageNumberStyle = 'normal' | 'heavy' | 'enemy' | 'heal';

export class VfxSystem {
  public readonly group = new THREE.Group();
  private readonly sparks: SparkEntry[] = [];
  private readonly shockwaves: ShockwaveEntry[] = [];
  private readonly pillars: PillarEntry[] = [];
  private readonly callouts: CalloutEntry[] = [];
  private readonly shards: ShatterShard[] = [];
  private readonly slashArcs: SlashArcEntry[] = [];
  private readonly impactLights: ImpactLightEntry[] = [];
  private readonly bloomFlares: BloomFlareEntry[] = [];
  private readonly calloutTextures = new Map<string, THREE.CanvasTexture>();

  private readonly clashGroup = new THREE.Group();
  private readonly clashBeam: THREE.Mesh;
  private readonly clashBeamMat: THREE.MeshBasicMaterial;
  private readonly clashOrb: THREE.Mesh;
  private readonly clashOrbMat: THREE.MeshBasicMaterial;

  private readonly spotlight: THREE.Mesh;
  private readonly spotlightMat: THREE.MeshBasicMaterial;
  private spotlightActive = false;

  private sparkCursor = 0;
  private shockwaveCursor = 0;
  private pillarCursor = 0;
  private calloutCursor = 0;
  private shardCursor = 0;
  private slashCursor = 0;
  private lightCursor = 0;
  private flareCursor = 0;
  private elapsed = 0;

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

    // 5. Hologram Shatter KO prism shard pool (32 tumbling shards)
    const shardGeo = new THREE.TetrahedronGeometry(0.032, 0);
    for (let i = 0; i < 32; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(shardGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.shards.push({
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        life: 0,
        maxLife: 1.4,
      });
    }

    // 6. Spark Clash beam & pulsing intersection orb
    this.clashGroup.visible = false;
    this.clashBeamMat = new THREE.MeshBasicMaterial({
      color: 0xffe44d,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beamGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 10, 1, true);
    beamGeo.rotateZ(Math.PI / 2);
    this.clashBeam = new THREE.Mesh(beamGeo, this.clashBeamMat);

    this.clashOrbMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.clashOrb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.085, 1), this.clashOrbMat);
    this.clashGroup.add(this.clashBeam, this.clashOrb);
    this.group.add(this.clashGroup);

    // 7. Victory spotlight beam cone
    const spotGeo = new THREE.CylinderGeometry(0.11, 0.24, 0.92, 24, 1, true);
    spotGeo.translate(0, 0.46, 0);
    this.spotlightMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.spotlight = new THREE.Mesh(spotGeo, this.spotlightMat);
    this.spotlight.visible = false;
    this.group.add(this.spotlight);

    // 8. Pooled 3D shader slash crescents (anime plasma arcs on every combo swing)
    const slashGeo = new THREE.RingGeometry(0.14, 0.34, 24, 1, -Math.PI * 0.48, Math.PI * 0.96);
    slashGeo.rotateX(-Math.PI / 2);
    const dummySlash = getDummySlashTexture();
    for (let i = 0; i < 10; i += 1) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SLASH_VERT,
        fragmentShader: SLASH_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uProgress: { value: 0 },
          uColorPrimary: { value: new THREE.Color(0x00f5ff) },
          uColorAccent: { value: new THREE.Color(0xffffff) },
          uSlashTex: { value: dummySlash },
          uUseSlashTex: { value: 0 },
        },
      });
      const mesh = new THREE.Mesh(slashGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.slashArcs.push({
        mesh,
        mat,
        life: 0,
        maxLife: 0.22,
        startYaw: 0,
        sweepDir: 1,
      });
    }

    // 9. Pooled dynamic hit PointLights illuminating monster armor on clashes, parries & crits
    for (let i = 0; i < 2; i += 1) {
      const light = new THREE.PointLight(0xffffff, 0, 1.4, 2);
      light.visible = false;
      this.group.add(light);
      this.impactLights.push({ light, life: 0, maxLife: 0.24, peakIntensity: 4.5 });
    }

    // 10. Pooled additive optical bloom-flare sprites (stereo XR safe)
    const flareTex = createRadialFlareTexture();
    for (let i = 0; i < 12; i += 1) {
      const mat = new THREE.SpriteMaterial({
        map: flareTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.group.add(sprite);
      this.bloomFlares.push({ sprite, mat, life: 0, maxLife: 0.26, maxScale: 0.46 });
    }
  }

  public setCustomSlashTexture(tex: THREE.Texture | null): void {
    const fallback = getDummySlashTexture();
    for (const s of this.slashArcs) {
      s.mat.uniforms.uSlashTex.value = tex ?? fallback;
      s.mat.uniforms.uUseSlashTex.value = tex ? 1 : 0;
    }
  }

  public spawnSlashArc(
    x: number,
    y: number,
    z: number,
    yaw: number,
    tiltZ: number,
    scale: number,
    colorHex: number,
    accentHex: number,
    duration: number = 0.22,
    sweepDir: number = 1,
  ): void {
    const entry = this.slashArcs[this.slashCursor];
    this.slashCursor = (this.slashCursor + 1) % this.slashArcs.length;
    entry.mesh.position.set(x, y, z);
    entry.startYaw = yaw - sweepDir * 0.42;
    entry.sweepDir = sweepDir;
    entry.mesh.rotation.set(0, entry.startYaw, tiltZ);
    entry.mesh.scale.setScalar(scale);
    entry.mat.uniforms.uProgress.value = 0;
    entry.mat.uniforms.uColorPrimary.value.setHex(colorHex);
    entry.mat.uniforms.uColorAccent.value.setHex(accentHex);
    entry.maxLife = duration;
    entry.life = duration;
    entry.mesh.visible = true;
  }

  public flashImpactLight(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    intensity: number = 4.5,
    duration: number = 0.24,
  ): void {
    const entry = this.impactLights[this.lightCursor];
    this.lightCursor = (this.lightCursor + 1) % this.impactLights.length;
    entry.light.position.set(x, y, z);
    entry.light.color.setHex(colorHex);
    entry.light.intensity = intensity;
    entry.peakIntensity = intensity;
    entry.maxLife = duration;
    entry.life = duration;
    entry.light.visible = true;
  }

  public spawnBloomFlare(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    maxScale: number = 0.46,
    duration: number = 0.26,
  ): void {
    const entry = this.bloomFlares[this.flareCursor];
    this.flareCursor = (this.flareCursor + 1) % this.bloomFlares.length;
    entry.sprite.position.set(x, y, z);
    entry.mat.color.setHex(colorHex);
    entry.mat.opacity = 0.95;
    entry.maxScale = maxScale;
    entry.sprite.scale.setScalar(maxScale * 0.25);
    entry.maxLife = duration;
    entry.life = duration;
    entry.sprite.visible = true;
  }

  public setClashBeam(
    active: boolean,
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    balance: number,
  ): void {
    this.clashGroup.visible = active;
    if (!active) return;

    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.max(0.12, Math.hypot(dx, dz));
    const midX = (x1 + x2) * 0.5;
    const midZ = (z1 + z2) * 0.5;

    this.clashBeam.position.set(midX, 0.19, midZ);
    this.clashBeam.rotation.y = -Math.atan2(dz, dx);
    this.clashBeam.scale.set(len, 1 + Math.sin(this.elapsed * 42) * 0.25, 1 + Math.cos(this.elapsed * 42) * 0.25);

    const t = 0.5 - Math.max(-0.9, Math.min(0.9, balance)) * 0.35;
    this.clashOrb.position.set(x1 + dx * t, 0.19, z1 + dz * t);
    const orbScale = 0.9 + Math.sin(this.elapsed * 38) * 0.28;
    this.clashOrb.scale.setScalar(orbScale);
    this.clashOrb.rotation.y = this.elapsed * 6.5;
    this.clashOrb.rotation.x = this.elapsed * 4.2;
    this.clashBeamMat.color.setHex(balance > 0.2 ? 0x00f5ff : balance < -0.2 ? 0xff4b66 : 0xffe44d);
  }

  public spawnHoloShatter(x: number, z: number, primaryHex: number, trimHex: number): void {
    for (let i = 0; i < 32; i += 1) {
      const shard = this.shards[this.shardCursor];
      this.shardCursor = (this.shardCursor + 1) % this.shards.length;

      const angle = (i / 32) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const speed = 0.55 + Math.random() * 1.35;
      shard.vx = Math.cos(angle) * speed;
      shard.vy = 0.8 + Math.random() * 1.55;
      shard.vz = Math.sin(angle) * speed;
      shard.rx = (Math.random() - 0.5) * 14;
      shard.ry = (Math.random() - 0.5) * 14;
      shard.maxLife = 1.15 + Math.random() * 0.55;
      shard.life = shard.maxLife;
      shard.mat.color.setHex(i % 3 === 0 ? 0xffffff : i % 2 === 0 ? primaryHex : trimHex);
      shard.mat.opacity = 1;
      shard.mesh.position.set(
        x + (Math.random() - 0.5) * 0.12,
        0.1 + Math.random() * 0.22,
        z + (Math.random() - 0.5) * 0.12,
      );
      shard.mesh.scale.setScalar(0.65 + Math.random() * 0.9);
      shard.mesh.visible = true;
    }
  }

  public setVictorySpotlight(active: boolean, x: number, z: number, colorHex: number): void {
    this.spotlightActive = active;
    this.spotlight.visible = active;
    if (active) {
      this.spotlight.position.set(x, 0.01, z);
      this.spotlightMat.color.setHex(colorHex);
      this.spotlightMat.opacity = 0.34;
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
    this.elapsed += dt;

    if (this.spotlightActive) {
      this.spotlightMat.opacity = 0.26 + Math.sin(this.elapsed * 3.8) * 0.09;
    }

    for (const sh of this.shards) {
      if (sh.life <= 0) continue;
      sh.life -= dt;
      if (sh.life <= 0) {
        sh.mesh.visible = false;
        continue;
      }
      sh.vy -= 3.2 * dt;
      sh.mesh.position.x += sh.vx * dt;
      sh.mesh.position.y += sh.vy * dt;
      sh.mesh.position.z += sh.vz * dt;
      if (sh.mesh.position.y < 0.02) {
        sh.mesh.position.y = 0.02;
        sh.vy = Math.abs(sh.vy) * 0.42;
        sh.vx *= 0.72;
        sh.vz *= 0.72;
      }
      sh.mesh.rotation.x += sh.rx * dt;
      sh.mesh.rotation.y += sh.ry * dt;
      sh.mat.opacity = Math.min(1, sh.life / (sh.maxLife * 0.5));
    }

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

    for (const s of this.slashArcs) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      const progress = 1 - s.life / s.maxLife;
      s.mat.uniforms.uProgress.value = progress;
      s.mesh.rotation.y = s.startYaw + s.sweepDir * progress * 1.15;
    }

    for (const entry of this.impactLights) {
      if (entry.life <= 0) continue;
      entry.life -= dt;
      if (entry.life <= 0) {
        entry.light.intensity = 0;
        entry.light.visible = false;
        continue;
      }
      const t = entry.life / entry.maxLife;
      entry.light.intensity = entry.peakIntensity * t * t;
    }

    for (const fl of this.bloomFlares) {
      if (fl.life <= 0) continue;
      fl.life -= dt;
      if (fl.life <= 0) {
        fl.sprite.visible = false;
        continue;
      }
      const progress = 1 - fl.life / fl.maxLife;
      const scale = fl.maxScale * (0.28 + Math.pow(progress, 0.45) * 0.92);
      fl.sprite.scale.setScalar(scale);
      fl.mat.opacity = Math.max(0, (1 - progress) * (1 - progress) * 0.92);
    }
  }
}
