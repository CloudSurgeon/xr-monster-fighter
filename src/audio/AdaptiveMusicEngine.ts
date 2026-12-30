export type MusicIntensity = 0 | 1 | 2;

/**
 * Lightweight 128 BPM procedural Web Audio synth soundtrack.
 * Connected directly to AudioContext.destination via a non-spatial stereo GainNode
 * so the score stays grounded when turning your head in XR.
 */
export class AdaptiveMusicEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private intensity: MusicIntensity = 0;
  private muted = false;
  private running = false;
  private stepIndex = 0;
  private nextNoteTime = 0;
  private timerId: number | null = null;

  private readonly bpm = 128;
  private readonly lookaheadMs = 60;
  private readonly scheduleAheadSec = 0.14;

  // Driving minor pentatonic / cyber-arena bass & arp sequences (Hz)
  private readonly bassLine = [
    73.42, 73.42, 0, 73.42, 87.31, 0, 98.0, 0,
    65.41, 65.41, 0, 65.41, 82.41, 0, 73.42, 0,
  ];
  private readonly chillArp = [
    293.66, 0, 440.0, 0, 349.23, 0, 523.25, 0,
    261.63, 0, 392.0, 0, 329.63, 0, 440.0, 0,
  ];
  private readonly climaxLead = [
    587.33, 523.25, 440.0, 587.33, 698.46, 587.33, 523.25, 440.0,
    523.25, 440.0, 392.0, 523.25, 659.25, 587.33, 523.25, 440.0,
  ];

  private readonly onVisibilityBound: () => void;

  constructor() {
    this.onVisibilityBound = () => {
      if (!this.masterGain || !this.ctx) return;
      const target = document.hidden || this.muted ? 0 : this.getTargetGain();
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityBound);
    }
  }

  public start(ctx: AudioContext): void {
    if (this.running && this.ctx === ctx) {
      return;
    }
    this.ctx = ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.getTargetGain();
    this.masterGain.connect(ctx.destination);

    // Pre-generate 0.2s white noise buffer for hats/snares
    const len = Math.floor(ctx.sampleRate * 0.2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;

    this.stepIndex = 0;
    this.nextNoteTime = ctx.currentTime + 0.05;
    this.running = true;

    this.timerId = window.setInterval(() => this.scheduler(), this.lookaheadMs);
  }

  public setIntensity(intensity: MusicIntensity): void {
    if (this.intensity === intensity) return;
    this.intensity = intensity;
    if (this.masterGain && this.ctx && !this.muted && !document.hidden) {
      this.masterGain.gain.setTargetAtTime(this.getTargetGain(), this.ctx.currentTime, 0.16);
    }
  }

  public getIntensity(): MusicIntensity {
    return this.intensity;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted || document.hidden ? 0 : this.getTargetGain(),
        this.ctx.currentTime,
        0.06,
      );
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public dispose(): void {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityBound);
    }
    this.masterGain?.disconnect();
    this.masterGain = null;
  }

  private getTargetGain(): number {
    return this.intensity === 0 ? 0.14 : this.intensity === 1 ? 0.20 : 0.25;
  }

  private scheduler(): void {
    if (!this.running || !this.ctx || !this.masterGain) return;
    if (this.ctx.state !== 'running' || document.hidden) return;

    const stepSec = 60 / this.bpm / 4; // 16th notes
    // Guard against huge catch-up bursts after tab suspension
    if (this.nextNoteTime < this.ctx.currentTime - 0.25) {
      this.nextNoteTime = this.ctx.currentTime + 0.02;
    }

    while (this.nextNoteTime < this.ctx.currentTime + this.scheduleAheadSec) {
      this.scheduleStep(this.stepIndex, this.nextNoteTime, stepSec);
      this.nextNoteTime += stepSec;
      this.stepIndex = (this.stepIndex + 1) % 16;
    }
  }

  private scheduleStep(step: number, time: number, stepSec: number): void {
    if (!this.ctx || !this.masterGain) return;

    // Tier 0+: ambient cyber arpeggio
    const arpFreq = this.chillArp[step];
    if (arpFreq > 0) {
      this.playTone(
        arpFreq,
        'triangle',
        time,
        stepSec * 1.4,
        this.intensity === 0 ? 0.22 : 0.14,
        this.intensity === 2 ? 2200 : 1200,
      );
    }

    // Tier 1+: punchy bassline, four-on-the-floor kick, offbeat hats
    if (this.intensity >= 1) {
      const bassFreq = this.bassLine[step];
      if (bassFreq > 0) {
        this.playTone(bassFreq, 'sawtooth', time, stepSec * 0.85, 0.28, 360);
      }
      if (step % 4 === 0) {
        this.playKick(time);
      }
      if (step % 2 === 1) {
        this.playHat(time, 0.09);
      }
    }

    // Tier 2: climax Round 3 / Overdrive / Boss snare & resonant lead synth
    if (this.intensity >= 2) {
      if (step === 4 || step === 12) {
        this.playSnare(time);
      }
      const leadFreq = this.climaxLead[step];
      if (leadFreq > 0 && step % 2 === 0) {
        this.playTone(leadFreq, 'sawtooth', time, stepSec * 1.1, 0.16, 2600);
      }
    }
  }

  private playTone(
    freq: number,
    type: OscillatorType,
    time: number,
    duration: number,
    volume: number,
    cutoff: number,
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, time);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(volume, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(time);
    osc.stop(time + duration + 0.02);
  }

  private playKick(time: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);

    gain.gain.setValueAtTime(0.45, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start(time);
    osc.stop(time + 0.15);
  }

  private playHat(time: number, volume: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(6200, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(time);
    src.stop(time + 0.05);
  }

  private playSnare(time: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1850, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.13);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(time);
    src.stop(time + 0.14);
  }
}
