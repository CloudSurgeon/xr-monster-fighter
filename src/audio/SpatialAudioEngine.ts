import * as THREE from 'three';
import type { AnnouncerCueKey } from '../assets/AssetPipeline';

export type SoundId =
  | 'lightSwing'
  | 'lightHit'
  | 'heavyWindup'
  | 'heavySlam'
  | 'block'
  | 'parry'
  | 'guardBreak'
  | 'dash'
  | 'roarPlayer'
  | 'roarAI'
  | 'special'
  | 'ko'
  | 'roundBell'
  | 'recenter'
  | 'footstepLight'
  | 'footstepHeavy'
  | 'wallSplat'
  | 'overdrive'
  | 'blinkSlash'
  | 'magmaErupt'
  | 'prismNova'
  | 'scytheVortex'
  | 'placeLock'
  | 'clashLock'
  | 'clashWin'
  | 'counterHit'
  | 'orbPickup'
  | 'shockStun'
  | 'bossPhase'
  | 'uiMove'
  | 'uiConfirm'
  | 'shatterKO';

export type AudioSourceSlot = 'player' | 'ai' | 'arena';

interface VoicePool {
  voices: THREE.PositionalAudio[];
  cursor: number;
}

export class SpatialAudioEngine {
  private readonly listener = new THREE.AudioListener();
  private readonly buffers = new Map<SoundId, AudioBuffer>();
  private readonly announcerBuffers = new Map<AnnouncerCueKey, AudioBuffer>();
  private pendingAnnouncerUrls: Partial<Record<AnnouncerCueKey, string>> = {};
  private readonly pools: Record<AudioSourceSlot, VoicePool>;
  private muted = false;
  private initialized = false;

  constructor(
    camera: THREE.Camera,
    playerAnchor: THREE.Object3D,
    aiAnchor: THREE.Object3D,
    arenaAnchor: THREE.Object3D,
  ) {
    camera.add(this.listener);

    this.pools = {
      player: this.createPool(playerAnchor, 3),
      ai: this.createPool(aiAnchor, 3),
      arena: this.createPool(arenaAnchor, 2),
    };
  }

  private createPool(anchor: THREE.Object3D, count: number): VoicePool {
    const voices: THREE.PositionalAudio[] = [];
    for (let i = 0; i < count; i += 1) {
      const voice = new THREE.PositionalAudio(this.listener);
      voice.setRefDistance(0.9);
      voice.setRolloffFactor(1.2);
      voice.setDistanceModel('inverse');
      try {
        voice.panner.panningModel = 'HRTF';
      } catch {
        // Fallback to equalpower if HRTF unavailable
      }
      anchor.add(voice);
      voices.push(voice);
    }
    return { voices, cursor: 0 };
  }

  public getContext(): AudioContext | null {
    return this.listener.context ?? null;
  }

  public reattachEntityAnchors(playerAnchor: THREE.Object3D, aiAnchor: THREE.Object3D): void {
    for (const voice of this.pools.player.voices) {
      if (voice.isPlaying) {
        try {
          voice.stop();
        } catch {
          // Safe cleanup
        }
      }
      playerAnchor.add(voice);
    }
    for (const voice of this.pools.ai.voices) {
      if (voice.isPlaying) {
        try {
          voice.stop();
        } catch {
          // Safe cleanup
        }
      }
      aiAnchor.add(voice);
    }
  }

  public setArenaScale(scale: number): void {
    const refDist = Math.max(0.55, 0.9 * scale);
    for (const slot of ['player', 'ai', 'arena'] as const) {
      for (const voice of this.pools[slot].voices) {
        voice.setRefDistance(refDist);
      }
    }
  }

  public unlock(): void {
    const ctx = this.listener.context;
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Safe to ignore autoplay rejection before gesture
      });
    }
    if (!this.initialized && ctx) {
      this.synthesizeAll(ctx);
      this.initialized = true;
      if (Object.keys(this.pendingAnnouncerUrls).length > 0) {
        void this.loadAnnouncerClips(this.pendingAnnouncerUrls);
      }
    }
  }

  public async loadAnnouncerClips(
    urls: Partial<Record<AnnouncerCueKey, string>>,
  ): Promise<void> {
    this.pendingAnnouncerUrls = { ...this.pendingAnnouncerUrls, ...urls };
    const ctx = this.listener.context;
    if (!ctx || typeof fetch === 'undefined') return;

    const entries = Object.entries(urls) as Array<[AnnouncerCueKey, string]>;
    await Promise.all(
      entries.map(async ([cue, url]) => {
        if (!url || this.announcerBuffers.has(cue)) return;
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const raw = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(raw);
          this.announcerBuffers.set(cue, decoded);
        } catch {
          // Graceful fallback if clip fails to decode or fetch
        }
      }),
    );
  }

  public playAnnouncer(cue: AnnouncerCueKey, volume: number = 0.92): void {
    if (this.muted) return;
    if (!this.initialized) {
      this.unlock();
    }
    const ctx = this.listener.context;
    if (!ctx || ctx.state !== 'running') return;
    const buffer = this.announcerBuffers.get(cue);
    if (!buffer) return;

    const pool = this.pools.arena;
    const voice = pool.voices[pool.cursor];
    pool.cursor = (pool.cursor + 1) % pool.voices.length;
    try {
      if (voice.isPlaying) {
        voice.stop();
      }
      voice.setBuffer(buffer);
      voice.setVolume(Math.max(0, Math.min(1, volume)));
      voice.setPlaybackRate(1.0);
      voice.play();
    } catch {
      // Ignore transient playback error
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.listener.setMasterVolume(muted ? 0 : 0.85);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public play(soundId: SoundId, slot: AudioSourceSlot, volume: number = 0.85): void {
    if (this.muted) return;
    if (!this.initialized) {
      this.unlock();
    }
    const ctx = this.listener.context;
    if (!ctx || ctx.state !== 'running') return;

    const buffer = this.buffers.get(soundId);
    if (!buffer) return;

    const pool = this.pools[slot];
    const voice = pool.voices[pool.cursor];
    pool.cursor = (pool.cursor + 1) % pool.voices.length;

    try {
      if (voice.isPlaying) {
        voice.stop();
      }
      voice.setBuffer(buffer);
      voice.setVolume(Math.max(0, Math.min(1, volume)));
      if (
        soundId === 'lightHit' ||
        soundId === 'lightSwing' ||
        soundId === 'block' ||
        soundId === 'footstepLight' ||
        soundId === 'footstepHeavy' ||
        soundId === 'blinkSlash'
      ) {
        voice.setPlaybackRate(0.92 + Math.random() * 0.16);
      } else {
        voice.setPlaybackRate(1.0);
      }
      voice.play();
    } catch {
      // Ignore transient Web Audio errors across devices
    }
  }

  private synthesizeAll(ctx: AudioContext): void {
    const sr = ctx.sampleRate;

    const makeBuffer = (durationSec: number, fill: (i: number, t: number, sr: number) => number): AudioBuffer => {
      const length = Math.max(1, Math.floor(sr * durationSec));
      const buf = ctx.createBuffer(1, length, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < length; i += 1) {
        const s = fill(i, i / sr, sr);
        data[i] = Math.max(-1, Math.min(1, s));
      }
      return buf;
    };

    const noise = (i: number): number => {
      const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      return (x - Math.floor(x)) * 2 - 1;
    };

    // Light swing whoosh
    this.buffers.set(
      'lightSwing',
      makeBuffer(0.14, (i, t) => {
        const env = Math.sin((t / 0.14) * Math.PI) * Math.exp(-t * 10);
        return (noise(i) * 0.55 + Math.sin(2 * Math.PI * (520 - t * 2200) * t) * 0.25) * env * 0.5;
      }),
    );

    // Punchy light hit
    this.buffers.set(
      'lightHit',
      makeBuffer(0.16, (i, t) => {
        const env = Math.exp(-t * 24);
        const body = Math.sin(2 * Math.PI * (190 * Math.exp(-t * 18) + 65) * t);
        const snap = noise(i) * Math.exp(-t * 48) * 0.65;
        return (body * 0.85 + snap) * env * 0.85;
      }),
    );

    // Heavy windup rising energy charge
    this.buffers.set(
      'heavyWindup',
      makeBuffer(0.38, (_i, t) => {
        const p = t / 0.38;
        const env = Math.sin(p * Math.PI * 0.85) * 0.55;
        const f = 140 + p * p * 540;
        const tone = Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 1.5 * t);
        return tone * env * 0.5;
      }),
    );

    // Heavy slam impact
    this.buffers.set(
      'heavySlam',
      makeBuffer(0.34, (i, t) => {
        const env = Math.exp(-t * 11);
        const sub = Math.sin(2 * Math.PI * (120 * Math.exp(-t * 9) + 38) * t);
        const crunch = noise(i) * Math.exp(-t * 20) * 0.7;
        return (sub * 0.95 + crunch) * env * 0.95;
      }),
    );

    // Energy shield block clang
    this.buffers.set(
      'block',
      makeBuffer(0.18, (_i, t) => {
        const env = Math.exp(-t * 20);
        const tone =
          Math.sin(2 * Math.PI * 680 * t) * 0.5 +
          Math.sin(2 * Math.PI * 1020 * t) * 0.35 +
          Math.sin(2 * Math.PI * 1540 * t) * 0.15;
        return tone * env * 0.68;
      }),
    );

    // Timed perfect parry chime
    this.buffers.set(
      'parry',
      makeBuffer(0.45, (_i, t) => {
        const env = Math.exp(-t * 7.5);
        const ring =
          Math.sin(2 * Math.PI * 880 * t) * 0.45 +
          Math.sin(2 * Math.PI * 1320 * t) * 0.35 +
          Math.sin(2 * Math.PI * 1760 * t) * 0.3;
        const sparkle = Math.sin(2 * Math.PI * 2640 * t) * Math.exp(-t * 16) * 0.25;
        return (ring + sparkle) * env * 0.85;
      }),
    );

    // Guard break shatter
    this.buffers.set(
      'guardBreak',
      makeBuffer(0.42, (i, t) => {
        const env = Math.exp(-t * 8.5);
        const glass =
          noise(i) * 0.55 +
          Math.sin(2 * Math.PI * (900 - t * 1400) * t) * 0.35 +
          Math.sin(2 * Math.PI * 140 * t) * 0.4;
        return glass * env * 0.85;
      }),
    );

    // Quick dash burst
    this.buffers.set(
      'dash',
      makeBuffer(0.18, (i, t) => {
        const env = Math.sin((t / 0.18) * Math.PI) * Math.exp(-t * 6);
        const swoosh = noise(i) * 0.6 + Math.sin(2 * Math.PI * (320 + t * 1600) * t) * 0.25;
        return swoosh * env * 0.55;
      }),
    );

    // Player agile cyber-beast roar
    this.buffers.set(
      'roarPlayer',
      makeBuffer(0.48, (i, t) => {
        const env = Math.sin((t / 0.48) * Math.PI) * Math.exp(-t * 1.8);
        const pitch = 290 + Math.sin(t * 28) * 32 - t * 190;
        const raw =
          Math.sin(2 * Math.PI * pitch * t) * 0.5 +
          Math.sin(2 * Math.PI * pitch * 2.02 * t) * 0.3 +
          noise(i) * 0.18;
        return raw * env * 0.68;
      }),
    );

    // AI armored brute deep roar
    this.buffers.set(
      'roarAI',
      makeBuffer(0.62, (i, t) => {
        const env = Math.sin((t / 0.62) * Math.PI) * Math.exp(-t * 1.4);
        const pitch = 138 + Math.sin(t * 22) * 18 - t * 55;
        const raw =
          Math.sin(2 * Math.PI * pitch * t) * 0.55 +
          Math.sin(2 * Math.PI * pitch * 1.5 * t) * 0.28 +
          noise(i) * 0.28;
        return Math.tanh(raw * 1.6) * env * 0.72;
      }),
    );

    // Special energy nova unleash
    this.buffers.set(
      'special',
      makeBuffer(0.75, (i, t) => {
        const env = Math.exp(-t * 3.8);
        const sweep = Math.sin(2 * Math.PI * (520 * Math.exp(-t * 2.4) + 75) * t);
        const chord =
          Math.sin(2 * Math.PI * 440 * t) * 0.2 +
          Math.sin(2 * Math.PI * 660 * t) * 0.2 +
          Math.sin(2 * Math.PI * 880 * t) * 0.18;
        const boom = noise(i) * Math.exp(-t * 8) * 0.45;
        return (sweep * 0.6 + chord + boom) * env * 0.9;
      }),
    );

    // Dramatic KO boom + descending tone
    this.buffers.set(
      'ko',
      makeBuffer(1.05, (i, t) => {
        const env = Math.exp(-t * 2.9);
        const sub = Math.sin(2 * Math.PI * (150 * Math.exp(-t * 3.2) + 32) * t);
        const clang = Math.sin(2 * Math.PI * (340 - t * 180) * t) * 0.35;
        const burst = noise(i) * Math.exp(-t * 7) * 0.4;
        return (sub * 0.75 + clang + burst) * env * 0.92;
      }),
    );

    // Round start bell chime
    this.buffers.set(
      'roundBell',
      makeBuffer(0.65, (_i, t) => {
        const env = Math.exp(-t * 4.5);
        const bell =
          Math.sin(2 * Math.PI * 784 * t) * 0.45 +
          Math.sin(2 * Math.PI * 1175 * t) * 0.32 +
          Math.sin(2 * Math.PI * 1568 * t) * 0.22;
        return bell * env * 0.7;
      }),
    );

    // Crisp AR recenter chirp
    this.buffers.set(
      'recenter',
      makeBuffer(0.20, (_i, t) => {
        const env = Math.sin((t / 0.20) * Math.PI) * Math.exp(-t * 8);
        const f = 620 + t * 2400;
        return Math.sin(2 * Math.PI * f * t) * env * 0.4;
      }),
    );

    // Light agile footstep tap
    this.buffers.set(
      'footstepLight',
      makeBuffer(0.08, (i, t) => {
        const env = Math.exp(-t * 42);
        return (Math.sin(2 * Math.PI * 240 * t) * 0.45 + noise(i) * 0.55) * env * 0.28;
      }),
    );

    // Heavy armored stomp
    this.buffers.set(
      'footstepHeavy',
      makeBuffer(0.14, (i, t) => {
        const env = Math.exp(-t * 22);
        const thud = Math.sin(2 * Math.PI * (96 * Math.exp(-t * 14) + 36) * t);
        return (thud * 0.85 + noise(i) * Math.exp(-t * 38) * 0.35) * env * 0.42;
      }),
    );

    // Electric wall-splat barrier impact
    this.buffers.set(
      'wallSplat',
      makeBuffer(0.32, (i, t) => {
        const env = Math.exp(-t * 9.5);
        const zap =
          Math.sin(2 * Math.PI * (420 + Math.sin(t * 95) * 220) * t) * 0.45 +
          Math.sin(2 * Math.PI * 110 * t) * 0.4 +
          noise(i) * Math.exp(-t * 18) * 0.5;
        return zap * env * 0.85;
      }),
    );

    // Overdrive comeback power-up chord
    this.buffers.set(
      'overdrive',
      makeBuffer(0.60, (_i, t) => {
        const p = t / 0.60;
        const env = Math.sin(Math.min(1, p * 4) * Math.PI * 0.5) * Math.exp(-t * 2.8);
        const f = 220 + p * 340;
        const chord =
          Math.sin(2 * Math.PI * f * t) * 0.4 +
          Math.sin(2 * Math.PI * f * 1.5 * t) * 0.32 +
          Math.sin(2 * Math.PI * f * 2.0 * t) * 0.24;
        return chord * env * 0.72;
      }),
    );

    // Volt-Lynx plasma blink slash
    this.buffers.set(
      'blinkSlash',
      makeBuffer(0.18, (i, t) => {
        const env = Math.exp(-t * 18);
        const zip = Math.sin(2 * Math.PI * (1280 * Math.exp(-t * 12) + 240) * t) * 0.55;
        return (zip + noise(i) * Math.exp(-t * 28) * 0.45) * env * 0.72;
      }),
    );

    // Magma-Rex geyser eruption
    this.buffers.set(
      'magmaErupt',
      makeBuffer(0.42, (i, t) => {
        const env = Math.exp(-t * 6.5);
        const rumble = Math.sin(2 * Math.PI * (110 * Math.exp(-t * 4) + 36) * t) * 0.7;
        const roar = noise(i) * Math.exp(-t * 8) * 0.6;
        return Math.tanh((rumble + roar) * 1.4) * env * 0.85;
      }),
    );

    // Aegis-Golem prism citadel harmonic nova
    this.buffers.set(
      'prismNova',
      makeBuffer(0.65, (_i, t) => {
        const env = Math.exp(-t * 4.2);
        const chime =
          Math.sin(2 * Math.PI * 523.25 * t) * 0.35 +
          Math.sin(2 * Math.PI * 659.25 * t) * 0.3 +
          Math.sin(2 * Math.PI * 783.99 * t) * 0.28 +
          Math.sin(2 * Math.PI * 1046.5 * t) * 0.22;
        return chime * env * 0.78;
      }),
    );

    // Zephyr-Mantis cyclone vortex whoosh
    this.buffers.set(
      'scytheVortex',
      makeBuffer(0.24, (i, t) => {
        const env = Math.sin((t / 0.24) * Math.PI);
        const mod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 26 * t);
        const wind = noise(i) * 0.55 + Math.sin(2 * Math.PI * (380 + t * 900) * t) * 0.3;
        return wind * env * mod * 0.65;
      }),
    );

    // Tabletop placement lock confirmation chirp
    this.buffers.set(
      'placeLock',
      makeBuffer(0.24, (_i, t) => {
        const note = t < 0.1 ? 660 : 990;
        const env = Math.exp(-((t % 0.12) * 26));
        return Math.sin(2 * Math.PI * note * t) * env * 0.5;
      }),
    );

    // Spark Clash lock metallic ring + electric buzz
    this.buffers.set(
      'clashLock',
      makeBuffer(0.38, (i, t) => {
        const env = Math.exp(-t * 6.5);
        const clang =
          Math.sin(2 * Math.PI * 1120 * t) * 0.4 +
          Math.sin(2 * Math.PI * 1680 * t) * 0.35 +
          noise(i) * 0.35 * Math.exp(-t * 14);
        return Math.tanh(clang * 1.5) * env * 0.8;
      }),
    );

    // Spark Clash winner burst
    this.buffers.set(
      'clashWin',
      makeBuffer(0.45, (i, t) => {
        const env = Math.exp(-t * 4.5);
        const boom = Math.sin(2 * Math.PI * (180 - t * 220) * t) * 0.55;
        const shimmer = Math.sin(2 * Math.PI * (640 + t * 900) * t) * 0.35 + noise(i) * 0.25 * Math.exp(-t * 10);
        return Math.tanh((boom + shimmer) * 1.4) * env * 0.85;
      }),
    );

    // Counter-Hit crisp high snap
    this.buffers.set(
      'counterHit',
      makeBuffer(0.22, (i, t) => {
        const env = Math.exp(-t * 14);
        const snap = Math.sin(2 * Math.PI * (920 - t * 1800) * t) * 0.55 + noise(i) * 0.5;
        return Math.tanh(snap * 1.6) * env * 0.85;
      }),
    );

    // Energy Orb pickup chime
    this.buffers.set(
      'orbPickup',
      makeBuffer(0.32, (_i, t) => {
        const f = t < 0.08 ? 659 : t < 0.16 ? 880 : 1318;
        const env = Math.exp(-t * 9.5);
        return Math.sin(2 * Math.PI * f * t) * env * 0.55;
      }),
    );

    // Storm Deck shock pylon zap
    this.buffers.set(
      'shockStun',
      makeBuffer(0.36, (i, t) => {
        const env = Math.exp(-t * 7);
        const zap = Math.sign(Math.sin(2 * Math.PI * (140 + Math.sin(t * 90) * 60) * t)) * 0.3 + noise(i) * 0.55;
        return zap * env * 0.72;
      }),
    );

    // Boss Phase 2 enrage chord + drop
    this.buffers.set(
      'bossPhase',
      makeBuffer(0.75, (i, t) => {
        const env = Math.exp(-t * 2.8);
        const sub = Math.sin(2 * Math.PI * (92 - t * 38) * t) * 0.65;
        const horn = Math.sin(2 * Math.PI * 220 * t) * 0.25 + Math.sin(2 * Math.PI * 330 * t) * 0.2;
        return Math.tanh((sub + horn + noise(i) * 0.2 * Math.exp(-t * 6)) * 1.4) * env * 0.9;
      }),
    );

    // Controller UI move tick
    this.buffers.set(
      'uiMove',
      makeBuffer(0.06, (_i, t) => {
        return Math.sin(2 * Math.PI * 840 * t) * Math.exp(-t * 55) * 0.32;
      }),
    );

    // Controller UI confirm blip
    this.buffers.set(
      'uiConfirm',
      makeBuffer(0.14, (_i, t) => {
        const f = t < 0.055 ? 587 : 988;
        return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 24) * 0.42;
      }),
    );

    // Final-round Hologram Shatter KO crystalline burst
    this.buffers.set(
      'shatterKO',
      makeBuffer(0.78, (i, t) => {
        const env = Math.exp(-t * 3.2);
        const glass =
          noise(i) * 0.55 * Math.exp(-t * 7) +
          Math.sin(2 * Math.PI * (1480 - t * 900) * t) * 0.3 +
          Math.sin(2 * Math.PI * (2240 + Math.sin(t * 48) * 180) * t) * 0.22;
        const sub = Math.sin(2 * Math.PI * (110 - t * 55) * t) * 0.55 * Math.exp(-t * 5);
        return Math.tanh((glass + sub) * 1.35) * env * 0.92;
      }),
    );
  }
}
