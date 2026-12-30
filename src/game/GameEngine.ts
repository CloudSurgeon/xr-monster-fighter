import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Arena } from '../scene/Arena';
import { VfxSystem } from '../scene/VfxSystem';
import { MonsterRig } from '../entities/MonsterMesh';
import { SpatialAudioEngine } from '../audio/SpatialAudioEngine';
import { InputManager } from '../input/InputManager';
import { FloatingHud } from '../ui/FloatingHud';
import { Fighter } from './Fighter';
import { stepCombat } from './CombatSystem';
import { AIOpponent } from './AIOpponent';
import {
  ARENA_DEFAULT_DISTANCE,
  ARENA_DEFAULT_HEIGHT,
  ROUNDS_TO_WIN,
  ROUND_DURATION,
  createEmptyInput,
} from './types';
import type { CombatEvent, MatchPhase, RoundBannerState } from './types';

export interface HudSnapshot {
  phase: MatchPhase;
  roundNumber: number;
  playerRounds: number;
  aiRounds: number;
  playerHp: number;
  aiHp: number;
  playerStamina: number;
  playerSpecial: number;
  playerCombo: number;
  xrActive: boolean;
  muted: boolean;
  gamepadConnected: boolean;
  gamepadLabel: string;
}

export interface GameEngineCallbacks {
  onStateChange?: (snapshot: HudSnapshot) => void;
  onXRSessionChange?: (active: boolean, hasDomOverlay: boolean) => void;
}

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: GameEngineCallbacks;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;

  private readonly arena: Arena;
  private readonly vfx: VfxSystem;
  private readonly floatingHud: FloatingHud;
  private readonly playerRig: MonsterRig;
  private readonly aiRig: MonsterRig;
  private readonly audio: SpatialAudioEngine;
  private readonly inputManager = new InputManager();

  private readonly player = new Fighter('player');
  private readonly ai = new Fighter('ai');
  private readonly aiBrain = new AIOpponent();

  private phase: MatchPhase = 'title';
  private roundNumber = 1;
  private roundTimeLeft = ROUND_DURATION;
  private phaseTimer = 0;
  private hitStopTimer = 0;
  private koSlowMoTimer = 0;
  private elapsedTime = 0;
  private banner: RoundBannerState | null = null;

  private xrSession: XRSession | null = null;
  private xrActive = false;
  private pendingXRRecenterFrames = 0;
  private hasDomOverlay = false;

  private lastTimestamp = 0;
  private uiNotifyTimer = 0;

  // Scratch vectors/quaternions for XR animation loop
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpCamQuat = new THREE.Quaternion();
  private readonly tmpCamForward = new THREE.Vector3();
  private readonly tmpArenaQuat = new THREE.Quaternion();

  private readonly onResizeBound: () => void;

  constructor(container: HTMLElement, callbacks: GameEngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.05, 30);
    this.camera.position.set(0, 1.56, 0.42);

    // Pure transparent framebuffer for optical see-through Micro-OLED lenses
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');

    container.appendChild(this.renderer.domElement);

    // Desktop orbit-camera fallback
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, ARENA_DEFAULT_HEIGHT + 0.09, -ARENA_DEFAULT_DISTANCE);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 0.72;
    this.controls.maxDistance = 3.8;
    this.controls.update();

    // Bright studio lighting optimized for high-contrast emissive readability
    const hemiLight = new THREE.HemisphereLight(0xe6fbff, 0x8cb8e0, 1.55);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.65);
    keyLight.position.set(1.2, 3.2, 2.0);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc2ecff, 0.65);
    fillLight.position.set(-2.0, 1.8, 1.4);
    this.scene.add(fillLight);

    // Holographic Arena, Monsters, VFX, Floating Back-Edge HUD
    this.arena = new Arena();
    this.scene.add(this.arena.group);

    this.vfx = new VfxSystem();
    this.arena.group.add(this.vfx.group);

    this.floatingHud = new FloatingHud();
    this.arena.group.add(this.floatingHud.mesh);

    this.playerRig = new MonsterRig('player', this.arena.group);
    this.arena.group.add(this.playerRig.root);

    this.aiRig = new MonsterRig('ai', this.arena.group);
    this.arena.group.add(this.aiRig.root);

    // Spatial PositionalAudio bound to camera & both monster rigs
    this.audio = new SpatialAudioEngine(
      this.camera,
      this.playerRig.audioAnchor,
      this.aiRig.audioAnchor,
      this.arena.group,
    );

    // Sync initial visual poses
    this.playerRig.syncFromFighter(this.player, 0, 0);
    this.aiRig.syncFromFighter(this.ai, 0, 0);
    this.floatingHud.update(0.016, this.player, this.ai, 1, ROUND_DURATION, this.phase, {
      text: 'READY TO DUEL',
      color: '#00f5ff',
      timer: 99,
    });

    this.onResizeBound = () => this.handleResize();
    window.addEventListener('resize', this.onResizeBound);

    this.renderer.setAnimationLoop((timestamp, xrFrame) => {
      this.tick(timestamp, xrFrame);
    });
  }

  public dispose(): void {
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.onResizeBound);
    this.inputManager.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  public async checkXRSupport(): Promise<boolean> {
    if (!navigator.xr) return false;
    try {
      return await navigator.xr.isSessionSupported('immersive-ar');
    } catch {
      return false;
    }
  }

  public async enterAR(domOverlayRoot?: HTMLElement): Promise<boolean> {
    if (!navigator.xr) return false;
    this.audio.unlock();

    let session: XRSession | null = null;
    let overlaySupported = false;

    if (domOverlayRoot) {
      try {
        session = await navigator.xr.requestSession('immersive-ar', {
          requiredFeatures: ['local-floor'],
          optionalFeatures: ['dom-overlay'],
          domOverlay: { root: domOverlayRoot },
        });
        overlaySupported = true;
      } catch {
        // Retry cleanly without dom-overlay if browser rejects it
      }
    }

    if (!session) {
      session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['local-floor'],
      });
      overlaySupported = false;
    }

    this.xrSession = session;
    this.xrActive = true;
    this.hasDomOverlay = overlaySupported;
    this.controls.enabled = false;
    this.pendingXRRecenterFrames = 6;
    document.body.classList.add('xr-active');

    session.addEventListener('end', () => {
      this.handleXRSessionEnd();
    });

    await this.renderer.xr.setSession(session);
    this.callbacks.onXRSessionChange?.(true, overlaySupported);

    if (this.phase === 'title') {
      this.startMatch();
    }
    this.emitSnapshot();
    return true;
  }

  public async exitAR(): Promise<void> {
    if (this.xrSession) {
      await this.xrSession.end();
    }
  }

  private handleXRSessionEnd(): void {
    this.xrSession = null;
    this.xrActive = false;
    this.hasDomOverlay = false;
    this.pendingXRRecenterFrames = 0;
    document.body.classList.remove('xr-active');

    // Restore desktop camera & arena placement
    this.arena.group.position.set(0, ARENA_DEFAULT_HEIGHT, -ARENA_DEFAULT_DISTANCE);
    this.arena.group.rotation.set(0, 0, 0);
    this.camera.position.set(0, 1.56, 0.42);
    this.controls.target.set(0, ARENA_DEFAULT_HEIGHT + 0.09, -ARENA_DEFAULT_DISTANCE);
    this.controls.enabled = true;
    this.controls.update();

    this.callbacks.onXRSessionChange?.(false, false);
    this.emitSnapshot();
  }

  public startMatch(): void {
    this.audio.unlock();
    this.player.resetForMatch();
    this.ai.resetForMatch();
    this.aiBrain.reset();
    this.floatingHud.resetTrails();
    this.roundNumber = 1;
    this.beginRoundIntro();
    this.emitSnapshot();
  }

  public restartMatch(): void {
    this.startMatch();
  }

  public recenterArena(): void {
    this.audio.unlock();
    const activeCam = this.getActiveCamera();
    activeCam.updateMatrixWorld(true);
    activeCam.getWorldPosition(this.tmpCamPos);
    activeCam.getWorldDirection(this.tmpCamForward);

    this.arena.recenter(this.tmpCamPos, this.tmpCamForward, this.xrActive);
    this.vfx.spawnCallout('RECENTERED', 0, 0.36, 0, '#6efcff', 0.85);
    this.audio.play('recenter', 'arena', 0.72);
    this.inputManager.rumble(0.15, 0.3, 90);
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.emitSnapshot();
  }

  public toggleMute(): boolean {
    const next = !this.audio.isMuted();
    this.setMuted(next);
    return next;
  }

  public getSnapshot(): HudSnapshot {
    const gp = this.inputManager.getGamepadStatus();
    return {
      phase: this.phase,
      roundNumber: this.roundNumber,
      playerRounds: this.player.roundsWon,
      aiRounds: this.ai.roundsWon,
      playerHp: Math.ceil(this.player.hp),
      aiHp: Math.ceil(this.ai.hp),
      playerStamina: Math.round(this.player.stamina),
      playerSpecial: Math.round(this.player.special),
      playerCombo: this.player.comboCount,
      xrActive: this.xrActive,
      muted: this.audio.isMuted(),
      gamepadConnected: gp.connected,
      gamepadLabel: gp.label,
    };
  }

  private beginRoundIntro(): void {
    this.phase = 'round_intro';
    this.phaseTimer = 1.7;
    this.roundTimeLeft = ROUND_DURATION;
    this.hitStopTimer = 0;
    this.koSlowMoTimer = 0;
    this.player.resetForRound();
    this.ai.resetForRound();
    this.aiBrain.reset();
    this.floatingHud.resetTrails();
    this.inputManager.consumeBuffers();

    this.setBanner(`ROUND ${this.roundNumber}`, this.roundNumber === 3 ? '#ffd147' : '#00f5ff', 1.2);
    this.audio.play('roundBell', 'arena', 0.78);
    if (this.roundNumber === 1) {
      this.audio.play('roarPlayer', 'player', 0.55);
    } else {
      this.audio.play('roarAI', 'ai', 0.65);
    }
  }

  private setBanner(text: string, color: string, duration: number): void {
    this.banner = { text, color, timer: duration };
  }

  private getActiveCamera(): THREE.Camera {
    return this.xrActive ? this.renderer.xr.getCamera() : this.camera;
  }

  private handleResize(): void {
    if (this.xrActive) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private tick(timestamp: number, _xrFrame?: XRFrame): void {
    if (this.lastTimestamp === 0) {
      this.lastTimestamp = timestamp;
    }
    const rawDt = Math.min(0.05, Math.max(0.001, (timestamp - this.lastTimestamp) / 1000));
    this.lastTimestamp = timestamp;
    this.elapsedTime += rawDt;

    if (!this.xrActive) {
      this.controls.update();
    }

    // Auto-recenter arena cleanly once XR head pose stabilizes
    if (this.xrActive && this.pendingXRRecenterFrames > 0) {
      this.pendingXRRecenterFrames -= 1;
      if (this.pendingXRRecenterFrames === 0) {
        this.recenterArena();
      }
    }

    // Poll Gamepad API + Keyboard inside XR animation loop
    const activeCam = this.getActiveCamera();
    activeCam.getWorldQuaternion(this.tmpCamQuat);
    this.arena.group.getWorldQuaternion(this.tmpArenaQuat);
    const pollResult = this.inputManager.poll(rawDt, this.tmpCamQuat, this.tmpArenaQuat);

    if (pollResult.muteToggled) {
      this.toggleMute();
    }
    if (pollResult.recenterRequested) {
      this.recenterArena();
    }
    if (pollResult.restartRequested) {
      this.restartMatch();
    } else if (pollResult.startTapped) {
      if (this.phase === 'title' || this.phase === 'match_end') {
        this.restartMatch();
      } else {
        this.recenterArena();
      }
    }

    // Update banner countdown
    if (this.banner) {
      this.banner.timer -= rawDt;
      if (this.banner.timer <= 0 && this.phase === 'fighting') {
        this.banner = null;
      }
    }

    // Hit-stop freeze frames & KO slow-motion juice
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - rawDt);
      this.arena.update(rawDt);
      this.vfx.update(rawDt * 0.35);
      this.floatingHud.update(
        rawDt,
        this.player,
        this.ai,
        this.roundNumber,
        this.roundTimeLeft,
        this.phase,
        this.banner,
      );
      this.renderer.render(this.scene, this.camera);
      return;
    }

    let simDt = rawDt;
    if (this.koSlowMoTimer > 0) {
      this.koSlowMoTimer = Math.max(0, this.koSlowMoTimer - rawDt);
      simDt *= 0.35;
    }

    // Phase state machine
    if (this.phase === 'title') {
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);
      this.banner = { text: 'VOLT-LYNX vs MAGMA-REX', color: '#00f5ff', timer: 99 };
    } else if (this.phase === 'round_intro') {
      this.phaseTimer -= rawDt;
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);
      if (this.phaseTimer <= 0.45 && this.banner?.text !== 'FIGHT!') {
        this.setBanner('FIGHT!', '#ffe44d', 0.85);
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'fighting';
      }
    } else if (this.phase === 'fighting') {
      this.roundTimeLeft = Math.max(0, this.roundTimeLeft - simDt);

      const aiInput = this.aiBrain.think(this.ai, this.player, this.roundNumber, simDt);
      const result = stepCombat(
        this.player,
        this.ai,
        pollResult.fighterInput,
        aiInput,
        simDt,
        this.aiBrain.getHeavyWindupForRound(this.roundNumber),
        true,
      );

      if (result.hitStop > 0) {
        this.hitStopTimer = result.hitStop;
      }

      this.handleCombatEvents(result.events);

      // Timeout resolution
      if (this.phase === 'fighting' && this.roundTimeLeft <= 0) {
        if (this.player.hp >= this.ai.hp) {
          this.finishRound('player', 'TIME OVER');
        } else {
          this.finishRound('ai', 'TIME OVER');
        }
      }
    } else if (this.phase === 'round_end') {
      this.phaseTimer -= rawDt;
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);

      if (this.phaseTimer <= 0) {
        if (this.player.roundsWon >= ROUNDS_TO_WIN || this.ai.roundsWon >= ROUNDS_TO_WIN) {
          this.phase = 'match_end';
          const playerWon = this.player.roundsWon >= ROUNDS_TO_WIN;
          this.setBanner(
            playerWon ? 'VICTORY!' : 'DEFEAT!',
            playerWon ? '#00f5ff' : '#ff4d6a',
            999,
          );
          this.audio.play(playerWon ? 'roarPlayer' : 'roarAI', playerWon ? 'player' : 'ai', 0.85);
          this.emitSnapshot();
        } else {
          this.roundNumber += 1;
          this.beginRoundIntro();
        }
      }
    } else if (this.phase === 'match_end') {
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);
    }

    // Sync visuals
    this.playerRig.syncFromFighter(this.player, rawDt, this.elapsedTime);
    this.aiRig.syncFromFighter(this.ai, rawDt, this.elapsedTime);
    this.arena.update(rawDt);
    this.vfx.update(rawDt);
    this.floatingHud.update(
      rawDt,
      this.player,
      this.ai,
      this.roundNumber,
      this.roundTimeLeft,
      this.phase,
      this.banner,
    );

    // Throttled UI DOM snapshot update
    this.uiNotifyTimer -= rawDt;
    if (this.uiNotifyTimer <= 0) {
      this.uiNotifyTimer = 0.12;
      this.emitSnapshot();
    }

    this.renderer.render(this.scene, this.camera);
  }

  private handleCombatEvents(events: CombatEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'attack_start': {
          const slot = ev.attacker === 'player' ? 'player' : 'ai';
          if (ev.kind === 'heavy') {
            this.audio.play('heavyWindup', slot, 0.72);
          } else if (ev.kind === 'special') {
            this.audio.play(ev.attacker === 'player' ? 'roarPlayer' : 'roarAI', slot, 0.82);
          } else {
            this.audio.play('lightSwing', slot, 0.55);
          }
          break;
        }
        case 'special_unleash': {
          const color = ev.attacker === 'player' ? 0x00f5ff : 0xff4b2b;
          this.vfx.spawnShockwave(ev.x, 0.04, ev.z, color, 0.45, 4.4, 0.55);
          this.vfx.spawnShockwave(ev.x, 0.18, ev.z, 0xffffff, 0.35, 3.6, 0.42, Math.PI * 0.25);
          this.vfx.spawnSparks(ev.x, 0.2, ev.z, color, 20, 2.3);
          this.vfx.spawnCallout(
            'NOVA BURST!',
            ev.x,
            0.38,
            ev.z,
            ev.attacker === 'player' ? '#6efcff' : '#ff9944',
            0.9,
          );
          this.audio.play('special', ev.attacker, 0.92);
          this.inputManager.rumble(0.9, 0.6, 220);
          break;
        }
        case 'dash': {
          this.audio.play('dash', ev.fighter, 0.55);
          this.vfx.spawnShockwave(
            ev.x,
            0.03,
            ev.z,
            ev.fighter === 'player' ? 0x00f5ff : 0xff6633,
            0.3,
            1.3,
            0.25,
          );
          break;
        }
        case 'hit': {
          const color = ev.attacker === 'player' ? 0x3ef8ff : 0xff7838;
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, color, ev.heavy ? 18 : 10, ev.heavy ? 2.1 : 1.45);
          this.vfx.spawnShockwave(
            ev.x,
            ev.y,
            ev.z,
            ev.heavy ? 0xffffff : color,
            0.25,
            ev.heavy ? 2.3 : 1.35,
            ev.heavy ? 0.34 : 0.22,
            Math.PI * 0.42,
          );
          this.audio.play(ev.heavy ? 'heavySlam' : 'lightHit', ev.defender, ev.heavy ? 0.92 : 0.78);
          this.inputManager.rumble(
            ev.heavy ? 0.85 : 0.35,
            ev.heavy ? 0.55 : 0.28,
            ev.heavy ? 140 : 65,
          );
          break;
        }
        case 'blocked': {
          const shieldColor = ev.defender === 'player' ? 0x62f6ff : 0xffbe42;
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, shieldColor, 8, 1.15);
          this.audio.play('block', ev.defender, 0.72);
          this.inputManager.rumble(0.28, 0.2, 55);
          break;
        }
        case 'parry': {
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 0xffe84d, 22, 2.25);
          this.vfx.spawnShockwave(ev.x, ev.y, ev.z, 0xfff59d, 0.35, 3.0, 0.40, Math.PI * 0.45);
          this.vfx.spawnCallout('PERFECT PARRY!', ev.x, 0.40, ev.z, '#ffe84d', 1.0);
          this.setBanner('PERFECT PARRY!', '#ffe84d', 0.95);
          this.audio.play('parry', ev.defender, 0.94);
          this.inputManager.rumble(0.7, 0.95, 160);
          break;
        }
        case 'guard_break': {
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 0xff5a36, 20, 2.2);
          this.vfx.spawnShockwave(ev.x, ev.y, ev.z, 0xff7038, 0.35, 2.9, 0.38, Math.PI * 0.3);
          this.vfx.spawnCallout('GUARD BREAK!', ev.x, 0.40, ev.z, '#ff6a38', 1.05);
          this.setBanner('GUARD BREAK!', '#ff6a38', 0.95);
          this.audio.play('guardBreak', ev.defender, 0.92);
          this.inputManager.rumble(0.95, 0.7, 190);
          break;
        }
        case 'wall_bounce': {
          this.arena.triggerBoundaryFlash(ev.angle);
          this.vfx.spawnSparks(ev.x, 0.14, ev.z, 0xffae38, 8, 1.3);
          this.inputManager.rumble(0.35, 0.25, 70);
          break;
        }
        case 'ko': {
          this.koSlowMoTimer = 0.85;
          this.vfx.spawnSparks(ev.x, 0.2, ev.z, 0xffffff, 28, 2.6);
          this.vfx.spawnShockwave(ev.x, 0.04, ev.z, 0xffdf4d, 0.4, 4.6, 0.65);
          this.vfx.spawnCallout('K.O.!', ev.x, 0.44, ev.z, '#ffe44d', 1.4);
          this.audio.play('ko', ev.loser, 0.98);
          this.inputManager.rumble(1.0, 0.9, 360);
          this.finishRound(ev.winner, 'K.O.!');
          break;
        }
      }
    }
  }

  private finishRound(winner: 'player' | 'ai', label: string): void {
    if (this.phase === 'round_end' || this.phase === 'match_end') return;
    this.phase = 'round_end';
    this.phaseTimer = 2.4;

    if (winner === 'player') {
      this.player.roundsWon += 1;
      this.player.state = 'victory';
      this.ai.state = this.ai.hp <= 0 ? 'ko' : 'idle';
      this.setBanner(`${label} · VOLT-LYNX WINS`, '#00f5ff', 2.4);
    } else {
      this.ai.roundsWon += 1;
      this.ai.state = 'victory';
      this.player.state = this.player.hp <= 0 ? 'ko' : 'idle';
      this.setBanner(`${label} · MAGMA-REX WINS`, '#ff4d6a', 2.4);
    }
    this.emitSnapshot();
  }

  private emitSnapshot(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  // Useful accessor for debugging/automated test checks
  public getHasDomOverlay(): boolean {
    return this.hasDomOverlay;
  }
}
