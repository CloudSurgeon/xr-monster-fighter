import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ALL_MONSTER_LIST, MONSTER_ROSTER } from '../game/roster';
import type { MonsterKey } from '../game/roster';
import type { ArenaThemeKey } from '../game/arenas';
import type { SurvivalPerkKey } from '../game/progression';

export type AnnouncerCueKey =
  | 'round1'
  | 'round2'
  | 'finalRound'
  | 'fight'
  | 'parry'
  | 'guardBreak'
  | 'clash'
  | 'overdrive'
  | 'ko'
  | 'victory'
  | 'bossIntro';

export type CustomTextureKey =
  | 'arenaHex'
  | 'arenaStorm'
  | 'arenaMagma'
  | 'arenaPrism'
  | 'slashArc'
  | 'impactCrack';

export interface AssetManifest {
  portraits: Partial<Record<MonsterKey, string>>;
  models: Partial<Record<MonsterKey, string>>;
  textures: Partial<Record<CustomTextureKey, string>>;
  arenas: Partial<Record<ArenaThemeKey, string>>;
  perks: Partial<Record<SurvivalPerkKey, string>>;
  audio: Partial<Record<AnnouncerCueKey, string>>;
}

export interface LoadedModelAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

const MONSTER_KEYS: readonly MonsterKey[] = [
  'volt-lynx',
  'magma-rex',
  'aegis-golem',
  'zephyr-mantis',
  'adam-mech',
  'chrono-titan',
];

const TEXTURE_KEYS: readonly CustomTextureKey[] = [
  'arenaHex',
  'arenaStorm',
  'arenaMagma',
  'arenaPrism',
  'slashArc',
  'impactCrack',
];

const ARENA_KEYS: readonly ArenaThemeKey[] = [
  'cyber-deck',
  'storm-deck',
  'magma-caldera',
  'prism-nexus',
];

const PERK_KEYS: readonly SurvivalPerkKey[] = [
  'chain-lightning',
  'wide-parry',
  'vampiric-special',
  'double-dash',
  'glass-cannon',
  'titan-plating',
];

const AUDIO_KEYS: readonly AnnouncerCueKey[] = [
  'round1',
  'round2',
  'finalRound',
  'fight',
  'parry',
  'guardBreak',
  'clash',
  'overdrive',
  'ko',
  'victory',
  'bossIntro',
];

export function normalizeManifest(raw: unknown): AssetManifest {
  const result: AssetManifest = {
    portraits: {},
    models: {},
    textures: {},
    arenas: {},
    perks: {},
    audio: {},
  };

  if (!raw || typeof raw !== 'object') return result;
  const obj = raw as Record<string, unknown>;

  const copySection = <K extends string>(
    source: unknown,
    allowed: readonly K[],
    target: Partial<Record<K, string>>,
  ): void => {
    if (!source || typeof source !== 'object') return;
    const rec = source as Record<string, unknown>;
    for (const key of allowed) {
      const val = rec[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        target[key] = val.trim();
      }
    }
  };

  copySection(obj.portraits, MONSTER_KEYS, result.portraits);
  copySection(obj.models, MONSTER_KEYS, result.models);
  copySection(obj.textures, TEXTURE_KEYS, result.textures);
  copySection(obj.arenas, ARENA_KEYS, result.arenas);
  copySection(obj.perks, PERK_KEYS, result.perks);
  copySection(obj.audio, AUDIO_KEYS, result.audio);
  return result;
}

function drawHexOutline(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3 - Math.PI / 6;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function createProceduralPortraitCanvas(
  key: MonsterKey,
  size: number = 192,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cfg = MONSTER_ROSTER[key];
  const primary = cfg.palette.hudPrimaryCss;
  const secondary = cfg.palette.hudSecondaryCss;
  const cx = size / 2;
  const cy = size / 2;

  // Crisp translucent sci-fi radial backdrop (bright enough for Micro-OLED see-through)
  const bg = ctx.createRadialGradient(cx, cy * 0.85, size * 0.05, cx, cy, size * 0.56);
  bg.addColorStop(0, `${primary}44`);
  bg.addColorStop(0.55, `${secondary}22`);
  bg.addColorStop(1, 'rgba(10, 32, 48, 0.78)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Subtle backdrop hex ring
  ctx.strokeStyle = `${primary}55`;
  ctx.lineWidth = Math.max(2, size * 0.015);
  drawHexOutline(ctx, cx, cy, size * 0.43);
  ctx.stroke();

  ctx.save();
  ctx.translate(cx, cy);
  const s = size / 192;
  ctx.scale(s, s);

  // Archetype bust silhouettes
  ctx.shadowColor = primary;
  ctx.shadowBlur = 14;

  if (key === 'volt-lynx') {
    // Swept lightning ears
    ctx.fillStyle = '#bff8ff';
    ctx.beginPath();
    ctx.moveTo(-48, -14);
    ctx.lineTo(-68, -74);
    ctx.lineTo(-18, -36);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(48, -14);
    ctx.lineTo(68, -74);
    ctx.lineTo(18, -36);
    ctx.closePath();
    ctx.fill();

    // Cyber-panther helm
    ctx.fillStyle = '#38b6ff';
    ctx.beginPath();
    ctx.moveTo(0, -48);
    ctx.lineTo(52, -20);
    ctx.lineTo(42, 46);
    ctx.lineTo(0, 66);
    ctx.lineTo(-42, 46);
    ctx.lineTo(-52, -20);
    ctx.closePath();
    ctx.fill();

    // Pearl cheek armor
    ctx.fillStyle = '#e8ffff';
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.lineTo(36, -12);
    ctx.lineTo(24, 34);
    ctx.lineTo(0, 48);
    ctx.lineTo(-24, 34);
    ctx.lineTo(-36, -12);
    ctx.closePath();
    ctx.fill();

    // Electric visor
    ctx.fillStyle = '#00f5ff';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.moveTo(-36, -6);
    ctx.lineTo(-4, 6);
    ctx.lineTo(4, 6);
    ctx.lineTo(36, -6);
    ctx.lineTo(28, 12);
    ctx.lineTo(0, 18);
    ctx.lineTo(-28, 12);
    ctx.closePath();
    ctx.fill();
  } else if (key === 'magma-rex') {
    // Curved volcanic horns
    ctx.fillStyle = '#ffda47';
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(dir * 34, -22);
      ctx.quadraticCurveTo(dir * 74, -46, dir * 56, -78);
      ctx.lineTo(dir * 20, -36);
      ctx.closePath();
      ctx.fill();
    }
    // Heavy tyrannosaur skull
    ctx.fillStyle = '#ff5a2b';
    ctx.beginPath();
    ctx.moveTo(-54, -28);
    ctx.lineTo(54, -28);
    ctx.lineTo(48, 36);
    ctx.lineTo(28, 64);
    ctx.lineTo(-28, 64);
    ctx.lineTo(-48, 36);
    ctx.closePath();
    ctx.fill();

    // Armor brow plate
    ctx.fillStyle = '#ffd7be';
    ctx.beginPath();
    ctx.moveTo(-42, -20);
    ctx.lineTo(42, -20);
    ctx.lineTo(34, 8);
    ctx.lineTo(0, 18);
    ctx.lineTo(-34, 8);
    ctx.closePath();
    ctx.fill();

    // Furnace eyes & jaw vent
    ctx.fillStyle = '#fff59d';
    ctx.fillRect(-34, -4, 24, 12);
    ctx.fillRect(10, -4, 24, 12);
    ctx.fillStyle = '#ff2a4b';
    ctx.fillRect(-26, 32, 52, 10);
    ctx.fillRect(-20, 48, 40, 7);
  } else if (key === 'aegis-golem') {
    // Floating prism halo
    ctx.strokeStyle = '#ffd94a';
    ctx.lineWidth = 6;
    drawHexOutline(ctx, 0, -6, 66);
    ctx.stroke();

    // Golden crown shard
    ctx.fillStyle = '#ffd94a';
    ctx.beginPath();
    ctx.moveTo(0, -78);
    ctx.lineTo(22, -40);
    ctx.lineTo(-22, -40);
    ctx.closePath();
    ctx.fill();

    // Hex crystal sentinel helm
    ctx.fillStyle = '#22d98e';
    drawHexOutline(ctx, 0, 8, 52);
    ctx.fill();

    ctx.fillStyle = '#c8ffe6';
    drawHexOutline(ctx, 0, 8, 34);
    ctx.fill();

    // Core diamond & visor
    ctx.fillStyle = '#ffe46b';
    ctx.fillRect(-30, -2, 60, 12);
    ctx.fillStyle = '#28ff9c';
    ctx.beginPath();
    ctx.moveTo(0, 22);
    ctx.lineTo(14, 38);
    ctx.lineTo(0, 56);
    ctx.lineTo(-14, 38);
    ctx.closePath();
    ctx.fill();
  } else if (key === 'zephyr-mantis') {
    // Swept scythe antennae
    ctx.strokeStyle = '#d4ff66';
    ctx.lineWidth = 6;
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(dir * 16, -34);
      ctx.quadraticCurveTo(dir * 46, -68, dir * 74, -52);
      ctx.stroke();
    }
    // Angular triangular mantis head
    ctx.fillStyle = '#6be828';
    ctx.beginPath();
    ctx.moveTo(-58, -22);
    ctx.lineTo(58, -22);
    ctx.lineTo(0, 68);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#e8ffc0';
    ctx.beginPath();
    ctx.moveTo(-36, -14);
    ctx.lineTo(36, -14);
    ctx.lineTo(0, 44);
    ctx.closePath();
    ctx.fill();

    // Glowing compound eyes
    ctx.fillStyle = '#48f5ff';
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(dir * 38, -6, 18, 24, dir * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (key === 'adam-mech') {
    // Fire-red and gold armored mech brawler crest
    ctx.fillStyle = '#ff3b2f';
    drawHexOutline(ctx, 0, 8, 56);
    ctx.fill();
    ctx.strokeStyle = '#ffd23f';
    ctx.lineWidth = 7;
    ctx.stroke();

    // Shoulder pauldrons
    ctx.fillStyle = '#ff6228';
    ctx.beginPath();
    ctx.moveTo(-70, 26);
    ctx.lineTo(-42, -16);
    ctx.lineTo(-22, 6);
    ctx.lineTo(-34, 42);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(70, 26);
    ctx.lineTo(42, -16);
    ctx.lineTo(22, 6);
    ctx.lineTo(34, 42);
    ctx.closePath();
    ctx.fill();

    // Golden hexagonal reactor core
    ctx.fillStyle = '#ffe066';
    drawHexOutline(ctx, 0, 22, 22);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    drawHexOutline(ctx, 0, 22, 11);
    ctx.fill();
  } else {
    // Chrono-Titan: astrolabe halo + crowned kaiju apex helm
    ctx.strokeStyle = '#ffd94a';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 72, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#e458ff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(0, 0, 78, 30, -0.35, 0, Math.PI * 2);
    ctx.stroke();

    // Crown horns
    ctx.fillStyle = '#ffd94a';
    for (const dir of [-1, 0, 1]) {
      ctx.beginPath();
      ctx.moveTo(dir * 26 - 10, -26);
      ctx.lineTo(dir * 32, dir === 0 ? -82 : -68);
      ctx.lineTo(dir * 26 + 10, -26);
      ctx.closePath();
      ctx.fill();
    }

    // Colossal armored visage
    ctx.fillStyle = '#c43cff';
    drawHexOutline(ctx, 0, 12, 48);
    ctx.fill();

    ctx.fillStyle = '#f8e6ff';
    ctx.beginPath();
    ctx.moveTo(-32, -8);
    ctx.lineTo(32, -8);
    ctx.lineTo(24, 38);
    ctx.lineTo(0, 50);
    ctx.lineTo(-24, 38);
    ctx.closePath();
    ctx.fill();

    // Radiant golden visor bar
    ctx.fillStyle = '#fff59d';
    ctx.fillRect(-32, 0, 64, 13);
  }

  ctx.restore();
  ctx.shadowBlur = 0;

  // Crisp glowing corner frame
  ctx.strokeStyle = primary;
  ctx.lineWidth = Math.max(3, size * 0.024);
  ctx.strokeRect(3, 3, size - 6, size - 6);

  return canvas;
}

export class AssetPipeline {
  private readonly portraits = new Map<MonsterKey, CanvasImageSource>();
  private readonly portraitUrls = new Map<MonsterKey, string>();
  private readonly models = new Map<MonsterKey, LoadedModelAsset>();
  private readonly textures = new Map<CustomTextureKey, THREE.Texture>();
  private readonly arenaThumbUrls = new Map<ArenaThemeKey, string>();
  private readonly perkIcons = new Map<SurvivalPerkKey, CanvasImageSource>();
  private readonly perkIconUrls = new Map<SurvivalPerkKey, string>();
  private audioUrls: Partial<Record<AnnouncerCueKey, string>> = {};
  private customCount = 0;
  private readonly listeners = new Set<() => void>();
  private readonly disposableTextures: THREE.Texture[] = [];

  constructor() {
    if (typeof document !== 'undefined') {
      for (const cfg of ALL_MONSTER_LIST) {
        const canvas = createProceduralPortraitCanvas(cfg.key, 192);
        this.portraits.set(cfg.key, canvas);
        try {
          this.portraitUrls.set(cfg.key, canvas.toDataURL('image/png'));
        } catch {
          // Ignore environments without canvas encoding
        }
      }
    }
  }

  public onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private notify(): void {
    for (const cb of this.listeners) {
      cb();
    }
  }

  public getPortraitSource(key: MonsterKey): CanvasImageSource | null {
    return this.portraits.get(key) ?? null;
  }

  public getPortraitUrl(key: MonsterKey): string | null {
    return this.portraitUrls.get(key) ?? null;
  }

  public getModel(key: MonsterKey): LoadedModelAsset | null {
    return this.models.get(key) ?? null;
  }

  public getTexture(key: CustomTextureKey): THREE.Texture | null {
    return this.textures.get(key) ?? null;
  }

  public getArenaThumbUrl(key: ArenaThemeKey): string | null {
    return this.arenaThumbUrls.get(key) ?? null;
  }

  public getPerkIconSource(key: SurvivalPerkKey): CanvasImageSource | null {
    return this.perkIcons.get(key) ?? null;
  }

  public getPerkIconUrl(key: SurvivalPerkKey): string | null {
    return this.perkIconUrls.get(key) ?? null;
  }

  public getAudioUrls(): Partial<Record<AnnouncerCueKey, string>> {
    return { ...this.audioUrls };
  }

  public hasCustomAssets(): boolean {
    return this.customCount > 0;
  }

  public async loadManifest(url: string = '/assets/manifest.json'): Promise<AssetManifest> {
    if (typeof fetch === 'undefined') {
      return normalizeManifest(null);
    }

    let manifest = normalizeManifest(null);
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return manifest;
      const raw: unknown = await res.json();
      manifest = normalizeManifest(raw);
    } catch {
      return manifest;
    }

    this.audioUrls = { ...manifest.audio };
    const audioKeys = Object.keys(manifest.audio);
    if (audioKeys.length > 0) {
      this.customCount += audioKeys.length;
      this.notify();
    }

    const tasks: Array<Promise<void>> = [];

    // Custom portraits
    for (const key of MONSTER_KEYS) {
      const src = manifest.portraits[key];
      if (!src || typeof Image === 'undefined') continue;
      tasks.push(
        new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            this.portraits.set(key, img);
            this.portraitUrls.set(key, src);
            this.customCount += 1;
            this.notify();
            resolve();
          };
          img.onerror = () => resolve();
          img.src = src;
        }),
      );
    }

    // Custom GLTF/GLB models
    const modelEntries = Object.entries(manifest.models) as Array<[MonsterKey, string]>;
    if (modelEntries.length > 0) {
      const gltfLoader = new GLTFLoader();
      for (const [key, modelUrl] of modelEntries) {
        if (!modelUrl) continue;
        tasks.push(
          gltfLoader
            .loadAsync(modelUrl)
            .then((gltf) => {
              this.models.set(key, {
                scene: gltf.scene,
                animations: gltf.animations,
              });
              this.customCount += 1;
              this.notify();
            })
            .catch(() => {
              // Keep procedural fallback rig cleanly
            }),
        );
      }
    }

    // Custom additive VFX / floor textures
    const texEntries = Object.entries(manifest.textures) as Array<[CustomTextureKey, string]>;
    if (texEntries.length > 0) {
      const texLoader = new THREE.TextureLoader();
      for (const [key, texUrl] of texEntries) {
        if (!texUrl) continue;
        tasks.push(
          texLoader
            .loadAsync(texUrl)
            .then((tex) => {
              tex.colorSpace = THREE.SRGBColorSpace;
              if (
                key === 'arenaHex' ||
                key === 'arenaStorm' ||
                key === 'arenaMagma' ||
                key === 'arenaPrism'
              ) {
                tex.wrapS = THREE.RepeatWrapping;
                tex.wrapT = THREE.RepeatWrapping;
              }
              this.disposableTextures.push(tex);
              this.textures.set(key, tex);
              this.customCount += 1;
              this.notify();
            })
            .catch(() => {
              // Keep procedural GLSL fallback cleanly
            }),
        );
      }
    }

    // Custom arena selector thumbnails
    for (const key of ARENA_KEYS) {
      const src = manifest.arenas[key];
      if (!src || typeof Image === 'undefined') continue;
      tasks.push(
        new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            this.arenaThumbUrls.set(key, src);
            this.customCount += 1;
            this.notify();
            resolve();
          };
          img.onerror = () => resolve();
          img.src = src;
        }),
      );
    }

    // Custom survival perk icons
    for (const key of PERK_KEYS) {
      const src = manifest.perks[key];
      if (!src || typeof Image === 'undefined') continue;
      tasks.push(
        new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            this.perkIcons.set(key, img);
            this.perkIconUrls.set(key, src);
            this.customCount += 1;
            this.notify();
            resolve();
          };
          img.onerror = () => resolve();
          img.src = src;
        }),
      );
    }

    await Promise.all(tasks);
    return manifest;
  }

  public dispose(): void {
    this.listeners.clear();
    for (const tex of this.disposableTextures) {
      tex.dispose();
    }
    this.disposableTextures.length = 0;
  }
}
