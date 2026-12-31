import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Arena, clampArenaScale } from '../scene/Arena';
import { PlacementController } from '../scene/PlacementController';
import { VfxSystem } from '../scene/VfxSystem';
import { MonsterRig } from '../entities/MonsterMesh';
import { SpatialAudioEngine } from '../audio/SpatialAudioEngine';
import { AdaptiveMusicEngine } from '../audio/AdaptiveMusicEngine';
import { InputManager } from '../input/InputManager';
import { FloatingHud } from '../ui/FloatingHud';
import { MONSTER_LIST, MONSTER_ROSTER, getArcadeOpponents } from './roster';
import type { MonsterKey } from './roster';
import { Fighter } from './Fighter';
import { collectActiveDangerZones, stepCombat } from './CombatSystem';
import { AIOpponent } from './AIOpponent';
import {
  ARENA_DEFAULT_DISTANCE,
  ARENA_DEFAULT_HEIGHT,
  ROUNDS_TO_WIN,
  ROUND_DURATION,
  createEmptyInput,
  createEmptyPracticeChecklist,
} from './types';
import type {
  CombatEvent,
  DojoStats,
  GameMode,
  GamepadDiagnosticsSnapshot,
  MatchPhase,
  ParryTimingKind,
  PracticeChecklist,
  PracticeInputLogEntry,
  RoundBannerState,
  SpecialHazard,
  TrainingDummyBehavior,
} from './types';

export interface HudSnapshot {
  phase: MatchPhase;
  mode: GameMode;
  playerMonsterKey: MonsterKey;
  aiMonsterKey: MonsterKey;
  arcadeStage: number;
  roundNumber: number;
  playerRounds: number;
  aiRounds: number;
  playerHp: number;
  aiHp: number;
  playerStamina: number;
  playerSpecial: number;
  playerCombo: number;
  arenaScale: number;
  placementActive: boolean;
  placementHitLocked: boolean;
  xrActive: boolean;
  muted: boolean;
  musicMuted: boolean;
  gamepadConnected: boolean;
  gamepadLabel: string;
  controllerTesterOpen: boolean;
  hudInputTelemetryEnabled: boolean;
  deadzone: number;
  dojoDummyBehavior: TrainingDummyBehavior;
  practiceAutoMeter: boolean;
  practiceChecklist: PracticeChecklist;
  practiceRecentInputs: PracticeInputLogEntry[];
  practiceLastTiming: ParryTimingKind | null;
  parryStreak: number;
  maxCombo: number;
}

export interface GameEngineCallbacks {
  onStateChange?: (snapshot: HudSnapshot) => void;
  onXRSessionChange?: (active: boolean, hasDomOverlay: boolean) => void;
  onNotice?: (message: string) => void;
  onDiagnostics?: (diag: GamepadDiagnosticsSnapshot) => void;
}

const DUMMY_ORDER: TrainingDummyBehavior[] = [
  'passive',
  'block',
  'heavy_telegraphs',
  'light_combos',
  'sparring',
];

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: GameEngineCallbacks;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;

  private readonly arena: Arena;
  private readonly placement: PlacementController;
  private readonly vfx: VfxSystem;
  private readonly floatingHud: FloatingHud;
  private playerRig: MonsterRig;
  private aiRig: MonsterRig;
  private readonly audio: SpatialAudioEngine;
  private readonly music = new AdaptiveMusicEngine();
  private readonly inputManager = new InputManager();

  private playerMonsterKey: MonsterKey = 'volt-lynx';
  private aiMonsterKey: MonsterKey = 'magma-rex';
  private readonly player: Fighter;
  private readonly ai: Fighter;
  private readonly aiBrain = new AIOpponent();

  private mode: GameMode = 'duel';
  private arcadeStage = 1;
  private arcadeOpponents: MonsterKey[] = getArcadeOpponents('volt-lynx');
  private dojoStats: DojoStats = {
    parryStreak: 0,
    maxCombo: 0,
    lastTiming: null,
    dummyBehavior: 'passive',
    autoMeter: true,
    checklist: createEmptyPracticeChecklist(),
    recentInputs: [],
  };
  private nextInputLogId = 1;
  private controllerTesterOpen = false;
  private hudInputTelemetryEnabled = false;

  private readonly hazards: SpecialHazard[] = [];

  private phase: MatchPhase = 'title';
  private roundNumber = 1;
  private roundTimeLeft = ROUND_DURATION;
  private phaseTimer = 0;
  private hitStopTimer = 0;
  private koSlowMoTimer = 0;
  private elapsedTime = 0;
  private damageSparkTimer = 0;
  private lastPlayerStrideMark = 0;
  private lastAiStrideMark = 0;
  private banner: RoundBannerState | null = null;

  private xrSession: XRSession | null = null;
  private xrActive = false;
  private pendingXRRecenterFrames = 0;
  private hasDomOverlay = false;

  private lastTimestamp = 0;
  private uiNotifyTimer = 0;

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

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, ARENA_DEFAULT_HEIGHT + 0.09, -ARENA_DEFAULT_DISTANCE);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 0.72;
    this.controls.maxDistance = 4.6;
    this.controls.update();

    const hemiLight = new THREE.HemisphereLight(0xe6fbff, 0x8cb8e0, 1.55);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.65);
    keyLight.position.set(1.2, 3.2, 2.0);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc2ecff, 0.65);
    fillLight.position.set(-2.0, 1.8, 1.4);
    this.scene.add(fillLight);

    this.arena = new Arena();
    this.scene.add(this.arena.group);

    this.placement = new PlacementController(this.scene);

    this.vfx = new VfxSystem();
    this.arena.group.add(this.vfx.group);

    this.floatingHud = new FloatingHud();
    this.arena.group.add(this.floatingHud.mesh);

    this.player = new Fighter('player', this.playerMonsterKey);
    this.ai = new Fighter('ai', this.aiMonsterKey);

    this.playerRig = new MonsterRig('player', this.playerMonsterKey, this.arena.group);
    this.arena.group.add(this.playerRig.root);

    this.aiRig = new MonsterRig('ai', this.aiMonsterKey, this.arena.group);
    this.arena.group.add(this.aiRig.root);

    this.audio = new SpatialAudioEngine(
      this.camera,
      this.playerRig.audioAnchor,
      this.aiRig.audioAnchor,
      this.arena.group,
    );

    this.playerRig.syncFromFighter(this.player, 0, 0);
    this.aiRig.syncFromFighter(this.ai, 0, 0);
    this.updateTitleBanner();
    this.floatingHud.update(
      0.016,
      this.player,
      this.ai,
      1,
      ROUND_DURATION,
      this.phase,
      this.banner,
      this.getHudContext(),
    );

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
    this.music.dispose();
    this.playerRig.dispose();
    this.aiRig.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private ensureAudioUnlocked(): void {
    this.audio.unlock();
    const ctx = this.audio.getContext();
    if (ctx) {
      this.music.start(ctx);
    }
  }

  private getHudContext() {
    const status = this.placement.getStatus();
    return {
      playerConfig: MONSTER_ROSTER[this.playerMonsterKey],
      aiConfig: MONSTER_ROSTER[this.aiMonsterKey],
      mode: this.mode,
      arcadeStage: this.arcadeStage,
      dojoStats: this.dojoStats,
      placementActive: status.active,
      placementScale: status.scale,
      placementHitLocked: status.hasValidHit,
      hudInputTelemetry: this.inputManager.getHudInputTelemetry(this.hudInputTelemetryEnabled),
    };
  }

  private updateTitleBanner(): void {
    const pName = MONSTER_ROSTER[this.playerMonsterKey].name;
    const aName = MONSTER_ROSTER[this.aiMonsterKey].name;
    this.banner = {
      text: `${pName} vs ${aName}`,
      color: MONSTER_ROSTER[this.playerMonsterKey].palette.hudPrimaryCss,
      timer: 99,
    };
  }

  private swapMonsterRigs(): void {
    this.playerRig.dispose();
    this.aiRig.dispose();
    this.playerRig = new MonsterRig('player', this.playerMonsterKey, this.arena.group);
    this.arena.group.add(this.playerRig.root);
    this.aiRig = new MonsterRig('ai', this.aiMonsterKey, this.arena.group);
    this.arena.group.add(this.aiRig.root);
    this.audio.reattachEntityAnchors(this.playerRig.audioAnchor, this.aiRig.audioAnchor);
    this.playerRig.syncFromFighter(this.player, 0, this.elapsedTime);
    this.aiRig.syncFromFighter(this.ai, 0, this.elapsedTime);
  }

  public setPlayerMonster(key: MonsterKey): void {
    this.ensureAudioUnlocked();
    if (this.playerMonsterKey === key) return;
    this.playerMonsterKey = key;
    this.player.setMonster(key);

    this.arcadeOpponents = getArcadeOpponents(key);
    if (this.aiMonsterKey === key) {
      this.aiMonsterKey = this.arcadeOpponents[0];
      this.ai.setMonster(this.aiMonsterKey);
    }

    this.swapMonsterRigs();
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.updateTitleBanner();

    const heavy = MONSTER_ROSTER[key].heavyFootstep;
    this.audio.play(heavy ? 'roarAI' : 'roarPlayer', 'player', 0.58);
    this.vfx.spawnShockwave(this.player.x, 0.03, this.player.z, MONSTER_ROSTER[key].palette.rimHex, 0.3, 1.8, 0.34);
    this.emitSnapshot();
  }

  public setGameMode(mode: GameMode): void {
    this.mode = mode;
    if (mode === 'arcade') {
      this.arcadeStage = 1;
      this.arcadeOpponents = getArcadeOpponents(this.playerMonsterKey);
      this.aiMonsterKey = this.arcadeOpponents[0];
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    } else if (this.aiMonsterKey === this.playerMonsterKey) {
      this.aiMonsterKey = getArcadeOpponents(this.playerMonsterKey)[2];
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    }
    this.updateTitleBanner();
    this.emitSnapshot();
  }

  public cycleDojoDummy(): void {
    const idx = DUMMY_ORDER.indexOf(this.dojoStats.dummyBehavior);
    this.dojoStats.dummyBehavior = DUMMY_ORDER[(idx + 1) % DUMMY_ORDER.length];
    this.callbacks.onNotice?.(`Dummy: ${this.formatDummyLabel(this.dojoStats.dummyBehavior)}`);
    this.emitSnapshot();
  }

  public cyclePracticeOpponent(): void {
    if (this.mode !== 'training') return;
    this.ensureAudioUnlocked();
    const candidates = MONSTER_LIST.map((m) => m.key).filter((k) => k !== this.playerMonsterKey);
    const idx = candidates.indexOf(this.aiMonsterKey);
    this.aiMonsterKey = candidates[(idx + 1) % candidates.length];
    this.ai.setMonster(this.aiMonsterKey);
    this.swapMonsterRigs();
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.audio.play(MONSTER_ROSTER[this.aiMonsterKey].heavyFootstep ? 'roarAI' : 'roarPlayer', 'ai', 0.55);
    this.vfx.spawnShockwave(this.ai.x, 0.03, this.ai.z, MONSTER_ROSTER[this.aiMonsterKey].palette.rimHex, 0.3, 1.8, 0.34);
    this.callbacks.onNotice?.(`Opponent: ${MONSTER_ROSTER[this.aiMonsterKey].name}`);
    this.emitSnapshot();
  }

  public togglePracticeAutoMeter(): void {
    this.dojoStats.autoMeter = !this.dojoStats.autoMeter;
    this.callbacks.onNotice?.(`Practice Meter: ${this.dojoStats.autoMeter ? 'Auto-Refill' : 'Normal'}`);
    this.emitSnapshot();
  }

  public resetPracticePositions(): void {
    this.hazards.length = 0;
    this.arena.setDangerZones([]);
    this.player.resetForRound();
    this.ai.resetForRound();
    this.aiBrain.reset();
    if (this.dojoStats.autoMeter) {
      this.player.special = this.player.maxSpecial;
    }
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.vfx.spawnCallout('RESET', 0, 0.36, 0, '#84ffcf', 0.6);
    this.audio.play('recenter', 'arena', 0.52);
    this.emitSnapshot();
  }

  public resetPracticeChecklist(): void {
    this.dojoStats.checklist = createEmptyPracticeChecklist();
    this.dojoStats.parryStreak = 0;
    this.dojoStats.maxCombo = 0;
    this.dojoStats.lastTiming = null;
    this.dojoStats.recentInputs = [];
    this.emitSnapshot();
  }

  public fillDojoSpecial(): void {
    if (this.mode !== 'training') return;
    this.player.special = this.player.maxSpecial;
    this.audio.play('overdrive', 'player', 0.55);
    this.vfx.spawnShockwave(this.player.x, 0.03, this.player.z, 0xffe44d, 0.3, 1.8, 0.3);
    this.emitSnapshot();
  }

  public setControllerTesterOpen(open: boolean): void {
    this.controllerTesterOpen = open;
    if (open) {
      this.placement.cancelPlacement();
      this.inputManager.consumeBuffers();
      this.callbacks.onDiagnostics?.(this.inputManager.getDiagnostics());
    }
    this.emitSnapshot();
  }

  public toggleControllerTester(): boolean {
    this.setControllerTesterOpen(!this.controllerTesterOpen);
    return this.controllerTesterOpen;
  }

  public setDeadzone(value: number): number {
    const next = this.inputManager.setDeadzone(value);
    this.emitSnapshot();
    return next;
  }

  public getDeadzone(): number {
    return this.inputManager.getDeadzone();
  }

  public testRumble(pattern: 'light' | 'heavy' | 'sweep'): boolean {
    return this.inputManager.testRumble(pattern);
  }

  public setHudInputTelemetry(enabled: boolean): void {
    this.hudInputTelemetryEnabled = enabled;
    this.emitSnapshot();
  }

  public getGamepadDiagnostics(): GamepadDiagnosticsSnapshot {
    return this.inputManager.getDiagnostics();
  }

  public selectGamepadDevice(key: string | null): void {
    this.inputManager.setPreferredDeviceKey(key);
    const diag = this.inputManager.rescanGamepads(this.xrSession);
    this.callbacks.onDiagnostics?.(diag);
    this.emitSnapshot();
  }

  public rescanGamepads(): GamepadDiagnosticsSnapshot {
    const diag = this.inputManager.rescanGamepads(this.xrSession);
    this.callbacks.onDiagnostics?.(diag);
    this.emitSnapshot();
    return diag;
  }

  private formatDummyLabel(b: TrainingDummyBehavior): string {
    if (b === 'passive') return 'Stand';
    if (b === 'block') return 'Guard';
    if (b === 'heavy_telegraphs') return 'Heavy Slams';
    if (b === 'light_combos') return 'Light Combos';
    return 'Sparring AI';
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
    this.ensureAudioUnlocked();

    let session: XRSession | null = null;
    let overlaySupported = false;

    const tryRequest = async (withOverlay: boolean): Promise<XRSession | null> => {
      try {
        const init: XRSessionInit = {
          requiredFeatures: ['local-floor'],
          optionalFeatures: withOverlay ? ['hit-test', 'anchors', 'dom-overlay'] : ['hit-test', 'anchors'],
          ...(withOverlay && domOverlayRoot ? { domOverlay: { root: domOverlayRoot } } : {}),
        };
        return await navigator.xr!.requestSession('immersive-ar', init);
      } catch {
        return null;
      }
    };

    if (domOverlayRoot) {
      session = await tryRequest(true);
      if (session) overlaySupported = true;
    }
    if (!session) {
      session = await tryRequest(false);
    }
    if (!session) {
      // Bare minimum fallback if browser rejects optional hit-test/anchors
      session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['local-floor'],
      });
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
    session.addEventListener('selectstart', (ev) => {
      const gp = ev.inputSource?.gamepad;
      this.inputManager.notifyXRSelectStart(Boolean(gp && gp.buttons.length > 0));
    });
    session.addEventListener('squeezestart', (ev) => {
      const gp = ev.inputSource?.gamepad;
      this.inputManager.notifyXRSqueezeStart(Boolean(gp && gp.buttons.length >= 2));
    });
    session.addEventListener('inputsourceschange', () => {
      this.inputManager.rescanGamepads(this.xrSession);
      this.emitSnapshot();
    });

    await this.renderer.xr.setSession(session);
    void this.placement.onXRSessionStart(session);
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
    this.placement.onXRSessionEnd();
    this.xrSession = null;
    this.xrActive = false;
    this.hasDomOverlay = false;
    this.pendingXRRecenterFrames = 0;
    document.body.classList.remove('xr-active');

    this.arena.setScale(1.0);
    this.audio.setArenaScale(1.0);
    this.arena.setAnchorPose(
      new THREE.Vector3(0, ARENA_DEFAULT_HEIGHT, -ARENA_DEFAULT_DISTANCE),
      0,
    );
    this.camera.position.set(0, 1.56, 0.42);
    this.controls.target.set(0, ARENA_DEFAULT_HEIGHT + 0.09, -ARENA_DEFAULT_DISTANCE);
    this.controls.enabled = true;
    this.controls.update();

    this.callbacks.onXRSessionChange?.(false, false);
    this.emitSnapshot();
  }

  public startMatch(): void {
    this.ensureAudioUnlocked();
    this.hazards.length = 0;
    this.dojoStats.parryStreak = 0;
    this.dojoStats.maxCombo = 0;
    this.dojoStats.lastTiming = null;
    this.dojoStats.checklist = createEmptyPracticeChecklist();
    this.dojoStats.recentInputs = [];

    if (this.mode === 'arcade') {
      this.arcadeStage = 1;
      this.arcadeOpponents = getArcadeOpponents(this.playerMonsterKey);
      this.aiMonsterKey = this.arcadeOpponents[0];
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    }

    this.player.resetForMatch();
    this.ai.resetForMatch();
    this.aiBrain.reset();
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.roundNumber = 1;

    if (this.mode === 'training') {
      this.phase = 'fighting';
      this.roundTimeLeft = ROUND_DURATION;
      this.setBanner('PRACTICE MODE', '#28ff9c', 1.2);
      this.audio.play('roundBell', 'arena', 0.6);
      this.music.setIntensity(0);
    } else {
      this.beginRoundIntro();
    }
    this.emitSnapshot();
  }

  public restartMatch(): void {
    this.startMatch();
  }

  public returnToMenu(): void {
    this.placement.cancelPlacement();
    this.hazards.length = 0;
    this.arena.setDangerZones([]);
    this.phase = 'title';
    this.player.resetForMatch();
    this.ai.resetForMatch();
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.updateTitleBanner();
    this.music.setIntensity(0);
    this.emitSnapshot();
  }

  public togglePlacementMode(): void {
    this.ensureAudioUnlocked();
    if (this.placement.isActive()) {
      this.placement.cancelPlacement();
    } else {
      this.placement.enterPlacement(this.arena);
    }
    this.emitSnapshot();
  }

  public confirmPlacement(): void {
    if (!this.placement.isActive()) return;
    const lockedToSurface = this.placement.confirmPlacement(this.arena);
    this.audio.setArenaScale(this.arena.getScale());
    this.audio.play('placeLock', 'arena', 0.78);
    this.vfx.spawnCallout(
      lockedToSurface ? 'TABLE LOCKED!' : 'ARENA LOCKED',
      0,
      0.38,
      0,
      '#56ffc0',
      0.9,
    );
    this.inputManager.rumble(0.25, 0.45, 110);
    this.emitSnapshot();
  }

  public cancelPlacement(): void {
    this.placement.cancelPlacement();
    this.emitSnapshot();
  }

  public adjustScale(delta: number): void {
    if (this.placement.isActive()) {
      this.placement.adjustPreviewScale(delta);
    } else {
      const next = this.arena.setScale(this.arena.getScale() + delta);
      this.audio.setArenaScale(next);
    }
    this.emitSnapshot();
  }

  public setScalePreset(scale: number): void {
    const clamped = clampArenaScale(scale);
    if (this.placement.isActive()) {
      this.placement.setPreviewScale(clamped);
    } else {
      this.arena.setScale(clamped);
      this.audio.setArenaScale(clamped);
      this.arena.triggerCalibrationPulse();
    }
    this.emitSnapshot();
  }

  public rotateArenaYaw(deltaRad: number): void {
    if (this.placement.isActive()) {
      this.placement.rotatePreviewYaw(deltaRad);
    } else {
      this.arena.rotateYaw(deltaRad);
    }
  }

  public recenterArena(): void {
    this.ensureAudioUnlocked();
    this.placement.clearAnchor();
    this.placement.cancelPlacement();
    const activeCam = this.getActiveCamera();
    activeCam.updateMatrixWorld(true);
    activeCam.getWorldPosition(this.tmpCamPos);
    activeCam.getWorldDirection(this.tmpCamForward);

    this.arena.recenter(this.tmpCamPos, this.tmpCamForward, this.xrActive);
    this.vfx.spawnCallout('RECENTERED', 0, 0.36, 0, '#6efcff', 0.85);
    this.audio.play('recenter', 'arena', 0.72);
    this.inputManager.rumble(0.15, 0.3, 90);
    this.emitSnapshot();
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

  public toggleMusicMute(): boolean {
    this.ensureAudioUnlocked();
    const next = !this.music.isMuted();
    this.music.setMuted(next);
    this.emitSnapshot();
    return next;
  }

  public getSnapshot(): HudSnapshot {
    const gp = this.inputManager.getGamepadStatus();
    const pStatus = this.placement.getStatus();
    return {
      phase: this.phase,
      mode: this.mode,
      playerMonsterKey: this.playerMonsterKey,
      aiMonsterKey: this.aiMonsterKey,
      arcadeStage: this.arcadeStage,
      roundNumber: this.roundNumber,
      playerRounds: this.player.roundsWon,
      aiRounds: this.ai.roundsWon,
      playerHp: Math.ceil(this.player.hp),
      aiHp: Math.ceil(this.ai.hp),
      playerStamina: Math.round(this.player.stamina),
      playerSpecial: Math.round(this.player.special),
      playerCombo: this.player.comboCount,
      arenaScale: this.arena.getScale(),
      placementActive: pStatus.active,
      placementHitLocked: pStatus.hasValidHit,
      xrActive: this.xrActive,
      muted: this.audio.isMuted(),
      musicMuted: this.music.isMuted(),
      gamepadConnected: gp.connected,
      gamepadLabel: gp.label,
      controllerTesterOpen: this.controllerTesterOpen,
      hudInputTelemetryEnabled: this.hudInputTelemetryEnabled,
      deadzone: this.inputManager.getDeadzone(),
      dojoDummyBehavior: this.dojoStats.dummyBehavior,
      practiceAutoMeter: this.dojoStats.autoMeter,
      practiceChecklist: { ...this.dojoStats.checklist },
      practiceRecentInputs: this.dojoStats.recentInputs.slice(),
      practiceLastTiming: this.dojoStats.lastTiming,
      parryStreak: this.dojoStats.parryStreak,
      maxCombo: this.dojoStats.maxCombo,
    };
  }

  private beginRoundIntro(): void {
    this.hazards.length = 0;
    this.arena.setDangerZones([]);
    this.phase = 'round_intro';
    this.phaseTimer = 1.7;
    this.roundTimeLeft = ROUND_DURATION;
    this.hitStopTimer = 0;
    this.koSlowMoTimer = 0;
    this.lastPlayerStrideMark = 0;
    this.lastAiStrideMark = 0;
    this.player.resetForRound();
    this.ai.resetForRound();
    this.aiBrain.reset();
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.inputManager.consumeBuffers();

    const label =
      this.mode === 'arcade' && this.roundNumber === 1
        ? `STAGE ${this.arcadeStage} · ROUND 1`
        : `ROUND ${this.roundNumber}`;
    this.setBanner(label, this.roundNumber === 3 || this.arcadeStage === 3 ? '#ffd147' : '#00f5ff', 1.2);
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

  private tick(timestamp: number, xrFrame?: XRFrame): void {
    if (this.lastTimestamp === 0) {
      this.lastTimestamp = timestamp;
    }
    const rawDt = Math.min(0.05, Math.max(0.001, (timestamp - this.lastTimestamp) / 1000));
    this.lastTimestamp = timestamp;
    this.elapsedTime += rawDt;

    if (!this.xrActive) {
      this.controls.update();
    }

    if (this.xrActive && this.pendingXRRecenterFrames > 0) {
      this.pendingXRRecenterFrames -= 1;
      if (this.pendingXRRecenterFrames === 0) {
        this.recenterArena();
      }
    }

    const activeCam = this.getActiveCamera();
    activeCam.getWorldQuaternion(this.tmpCamQuat);
    this.arena.group.getWorldQuaternion(this.tmpArenaQuat);
    const pollResult = this.inputManager.poll(
      rawDt,
      this.tmpCamQuat,
      this.tmpArenaQuat,
      this.placement.isActive(),
      this.controllerTesterOpen,
      this.xrSession,
    );

    if (pollResult.muteToggled) this.toggleMute();
    if (pollResult.musicMuteToggled) this.toggleMusicMute();
    if (pollResult.testerTogglePressed) {
      this.toggleControllerTester();
    } else if (this.controllerTesterOpen && pollResult.cancelPressed) {
      this.setControllerTesterOpen(false);
    }

    if (this.controllerTesterOpen) {
      this.callbacks.onDiagnostics?.(this.inputManager.getDiagnostics());
    } else {
      if (pollResult.placeModeToggled) this.togglePlacementMode();
      if (this.mode === 'training' && this.phase === 'fighting') {
        if (pollResult.dummyCyclePressed) this.cycleDojoDummy();
        if (pollResult.opponentCyclePressed) this.cyclePracticeOpponent();
        if (pollResult.autoMeterTogglePressed) this.togglePracticeAutoMeter();
        if (pollResult.practiceResetPosPressed) this.resetPracticePositions();
      }

      if (pollResult.scaleDelta !== 0) {
        this.adjustScale(pollResult.scaleDelta);
      }
      if (pollResult.yawDelta !== 0) {
        this.rotateArenaYaw(pollResult.yawDelta);
      }

      if (this.placement.isActive()) {
        if (pollResult.confirmPressed) {
          this.confirmPlacement();
        } else if (pollResult.cancelPressed) {
          this.cancelPlacement();
        }
      } else {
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
      }
    }

    const xrRefSpace = this.xrActive ? (this.renderer.xr.getReferenceSpace() ?? null) : null;
    this.placement.update(xrFrame, xrRefSpace, activeCam, this.arena, this.xrActive, rawDt);

    if (this.banner) {
      this.banner.timer -= rawDt;
      if (this.banner.timer <= 0 && this.phase === 'fighting') {
        this.banner = null;
      }
    }

    // Update adaptive synth music intensity
    if (this.phase === 'title' || this.mode === 'training') {
      this.music.setIntensity(0);
    } else if (
      this.roundNumber >= 3 ||
      this.player.overdriveActive ||
      this.ai.overdriveActive ||
      (this.mode === 'arcade' && this.arcadeStage === 3)
    ) {
      this.music.setIntensity(2);
    } else {
      this.music.setIntensity(1);
    }

    // Hit-stop freeze frames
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
        this.getHudContext(),
      );
      this.renderer.render(this.scene, this.camera);
      return;
    }

    let simDt = rawDt;
    if (this.koSlowMoTimer > 0) {
      this.koSlowMoTimer = Math.max(0, this.koSlowMoTimer - rawDt);
      simDt *= 0.35;
    }

    // Freeze fighter actions while placing arena or inspecting controller diagnostics
    const pauseFight = this.placement.isActive() || this.controllerTesterOpen;

    if (this.phase === 'title') {
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);
      this.arena.setDangerZones([]);
    } else if (this.phase === 'round_intro') {
      if (!pauseFight) this.phaseTimer -= rawDt;
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);
      this.arena.setDangerZones([]);
      if (this.phaseTimer <= 0.45 && this.banner?.text !== 'FIGHT!') {
        this.setBanner('FIGHT!', '#ffe44d', 0.85);
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'fighting';
      }
    } else if (this.phase === 'fighting') {
      if (!pauseFight) {
        if (this.mode !== 'training') {
          this.roundTimeLeft = Math.max(0, this.roundTimeLeft - simDt);
        } else {
          // Record Practice Mode input tape & movement checklist
          if (pollResult.triggeredInputs.length > 0) {
            for (const item of pollResult.triggeredInputs) {
              this.dojoStats.recentInputs.unshift({
                id: this.nextInputLogId++,
                label: item.label,
                source: item.source,
                accent: item.accent,
              });
            }
            if (this.dojoStats.recentInputs.length > 6) {
              this.dojoStats.recentInputs.length = 6;
            }
          }
          if (Math.hypot(pollResult.fighterInput.moveX, pollResult.fighterInput.moveZ) > 0.25) {
            this.dojoStats.checklist.moved = true;
          }
        }

        const stageMult = this.mode === 'arcade' ? 0.90 + (this.arcadeStage - 1) * 0.14 : 1.0;
        const aiInput =
          this.mode === 'training'
            ? this.aiBrain.thinkTraining(this.ai, this.player, this.dojoStats.dummyBehavior, simDt)
            : this.aiBrain.think(this.ai, this.player, this.roundNumber, simDt, stageMult);

        const result = stepCombat(
          this.player,
          this.ai,
          pollResult.fighterInput,
          aiInput,
          simDt,
          this.mode === 'training' ? 0.56 : this.aiBrain.getHeavyWindupForRound(this.roundNumber),
          true,
          { mode: this.mode, hazards: this.hazards, autoMeter: this.dojoStats.autoMeter },
        );

        if (result.hitStop > 0) {
          this.hitStopTimer = result.hitStop;
        }
        this.handleCombatEvents(result.events);

        if (this.mode === 'training') {
          if (this.player.comboCount > this.dojoStats.maxCombo) {
            this.dojoStats.maxCombo = this.player.comboCount;
          }
          if (this.player.activeAttack === 'light3' || this.player.comboCount >= 3) {
            this.dojoStats.checklist.lightCombo3 = true;
          }
        }

        if (this.mode !== 'training' && this.phase === 'fighting' && this.roundTimeLeft <= 0) {
          if (this.player.hp >= this.ai.hp) {
            this.finishRound('player', 'TIME OVER');
          } else {
            this.finishRound('ai', 'TIME OVER');
          }
        }
      }

      // Projected floor danger-zone decals
      this.arena.setDangerZones(collectActiveDangerZones(this.player, this.ai, this.hazards));
    } else if (this.phase === 'round_end') {
      this.phaseTimer -= rawDt;
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);
      this.arena.setDangerZones([]);

      if (this.phaseTimer <= 0) {
        if (this.player.roundsWon >= ROUNDS_TO_WIN) {
          if (this.mode === 'arcade' && this.arcadeStage < 3) {
            // Advance Arcade Ladder stage!
            this.arcadeStage += 1;
            this.aiMonsterKey = this.arcadeOpponents[this.arcadeStage - 1];
            this.ai.setMonster(this.aiMonsterKey);
            this.player.resetForMatch();
            this.ai.resetForMatch();
            this.swapMonsterRigs();
            this.roundNumber = 1;
            this.beginRoundIntro();
          } else {
            this.phase = 'match_end';
            this.setBanner(
              this.mode === 'arcade' ? 'CHAMPION!' : 'VICTORY!',
              MONSTER_ROSTER[this.playerMonsterKey].palette.hudPrimaryCss,
              999,
            );
            this.audio.play('roarPlayer', 'player', 0.85);
            this.emitSnapshot();
          }
        } else if (this.ai.roundsWon >= ROUNDS_TO_WIN) {
          this.phase = 'match_end';
          this.setBanner('DEFEAT!', MONSTER_ROSTER[this.aiMonsterKey].palette.hudPrimaryCss, 999);
          this.audio.play('roarAI', 'ai', 0.85);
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
      this.arena.setDangerZones([]);
    }

    // Spatialized footsteps synchronized with fighter stride distance
    this.tickFootsteps();

    // Subtle rising overheat sparks below 40% HP
    this.damageSparkTimer -= rawDt;
    if (this.damageSparkTimer <= 0 && this.phase === 'fighting') {
      this.damageSparkTimer = 0.20;
      for (const f of [this.player, this.ai]) {
        if (f.hp > 0 && f.hp / f.maxHp < 0.4) {
          this.vfx.spawnBattleDamageSpark(
            f.x,
            0.14,
            f.z,
            f.overdriveActive ? 0xffe44d : f.config.palette.crackHex,
          );
        }
      }
    }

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
      this.getHudContext(),
    );

    this.uiNotifyTimer -= rawDt;
    if (this.uiNotifyTimer <= 0) {
      this.uiNotifyTimer = 0.12;
      this.emitSnapshot();
    }

    this.renderer.render(this.scene, this.camera);
  }

  private tickFootsteps(): void {
    const stepLen = 0.24;
    if (this.player.strideDistance - this.lastPlayerStrideMark >= stepLen) {
      this.lastPlayerStrideMark = this.player.strideDistance;
      this.audio.play(
        this.player.config.heavyFootstep ? 'footstepHeavy' : 'footstepLight',
        'player',
        0.38,
      );
    }
    if (this.ai.strideDistance - this.lastAiStrideMark >= stepLen) {
      this.lastAiStrideMark = this.ai.strideDistance;
      this.audio.play(
        this.ai.config.heavyFootstep ? 'footstepHeavy' : 'footstepLight',
        'ai',
        0.42,
      );
    }
  }

  private handleCombatEvents(events: CombatEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'attack_start': {
          const slot = ev.attacker === 'player' ? 'player' : 'ai';
          if (ev.kind === 'heavy') {
            this.audio.play('heavyWindup', slot, 0.72);
          } else if (ev.kind === 'special') {
            this.audio.play(
              MONSTER_ROSTER[slot === 'player' ? this.playerMonsterKey : this.aiMonsterKey].heavyFootstep
                ? 'roarAI'
                : 'roarPlayer',
              slot,
              0.82,
            );
          } else {
            this.audio.play('lightSwing', slot, 0.55);
          }
          break;
        }
        case 'special_unleash': {
          if (ev.attacker === 'player') this.dojoStats.checklist.special = true;
          const config = MONSTER_ROSTER[ev.monsterKey];
          const color = config.palette.rimHex;
          this.vfx.spawnShockwave(ev.x, 0.04, ev.z, color, 0.45, 4.4, 0.55);
          this.vfx.spawnShockwave(ev.x, 0.18, ev.z, 0xffffff, 0.35, 3.6, 0.42, Math.PI * 0.25);
          this.vfx.spawnSparks(ev.x, 0.2, ev.z, color, 20, 2.3);
          this.vfx.spawnCallout(config.specialName, ev.x, 0.40, ev.z, config.palette.hudPrimaryCss, 0.95);

          if (ev.monsterKey === 'aegis-golem') {
            this.vfx.spawnEnergyPillar(ev.x, ev.z, 0x28ff9c, 0.28, 0.55);
            this.vfx.spawnDamageNumber(12, ev.x, 0.30, ev.z, 'heal');
            this.audio.play('prismNova', ev.attacker, 0.92);
          } else {
            this.audio.play('special', ev.attacker, 0.88);
          }
          this.inputManager.rumble(0.9, 0.6, 220);
          break;
        }
        case 'special_strike': {
          if (ev.monsterKey === 'volt-lynx') {
            this.vfx.spawnSparks(ev.x, 0.18, ev.z, 0x00f5ff, 12, 1.9);
            this.audio.play('blinkSlash', ev.attacker, 0.82);
          } else if (ev.monsterKey === 'zephyr-mantis') {
            this.vfx.spawnShockwave(ev.x, 0.14, ev.z, 0xa8ff2e, 0.35, 2.2, 0.28);
            this.audio.play('scytheVortex', ev.attacker, 0.78);
          }
          break;
        }
        case 'hazard_erupt': {
          this.vfx.spawnEnergyPillar(ev.x, ev.z, 0xff5a24, ev.radius * 0.85, 0.52);
          this.vfx.spawnShockwave(ev.x, 0.03, ev.z, 0xff9b28, 0.25, ev.radius * 8.5, 0.40);
          this.vfx.spawnSparks(ev.x, 0.18, ev.z, 0xff7b00, 16, 2.2);
          this.audio.play('magmaErupt', ev.owner, 0.88);
          this.inputManager.rumble(0.6, 0.45, 110);
          break;
        }
        case 'dash': {
          if (ev.fighter === 'player') this.dojoStats.checklist.dash = true;
          this.audio.play('dash', ev.fighter, 0.55);
          const dColor = (ev.fighter === 'player' ? this.player : this.ai).config.palette.coreHex;
          this.vfx.spawnShockwave(ev.x, 0.03, ev.z, dColor, 0.3, 1.3, 0.25);
          break;
        }
        case 'hit': {
          if (ev.attacker === 'player' && ev.kind === 'heavy') {
            this.dojoStats.checklist.heavyHit = true;
          }
          const attackerColor = (ev.attacker === 'player' ? this.player : this.ai).config.palette.rimHex;
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, attackerColor, ev.heavy ? 18 : 10, ev.heavy ? 2.1 : 1.45);
          this.vfx.spawnShockwave(
            ev.x,
            ev.y,
            ev.z,
            ev.heavy ? 0xffffff : attackerColor,
            0.25,
            ev.heavy ? 2.3 : 1.35,
            ev.heavy ? 0.34 : 0.22,
            Math.PI * 0.42,
          );
          this.vfx.spawnDamageNumber(
            ev.damage,
            ev.x,
            ev.y,
            ev.z,
            ev.defender === 'player' ? 'enemy' : ev.heavy ? 'heavy' : 'normal',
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
          const shieldColor = (ev.defender === 'player' ? this.player : this.ai).config.palette.rimHex;
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, shieldColor, 8, 1.15);
          this.audio.play('block', ev.defender, 0.72);
          this.inputManager.rumble(0.28, 0.2, 55);
          break;
        }
        case 'parry': {
          if (ev.defender === 'player') {
            this.dojoStats.parryStreak += 1;
            this.dojoStats.checklist.parry = true;
          }
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 0xffe84d, 22, 2.25);
          this.vfx.spawnShockwave(ev.x, ev.y, ev.z, 0xfff59d, 0.35, 3.0, 0.40, Math.PI * 0.45);
          this.vfx.spawnCallout('PERFECT PARRY!', ev.x, 0.40, ev.z, '#ffe84d', 1.0);
          this.setBanner('PERFECT PARRY!', '#ffe84d', 0.95);
          this.audio.play('parry', ev.defender, 0.94);
          this.inputManager.rumble(0.7, 0.95, 160);
          break;
        }
        case 'parry_timing': {
          if (ev.fighter === 'player' && this.mode === 'training') {
            this.dojoStats.lastTiming = ev.timing;
            if (ev.timing !== 'perfect') {
              this.dojoStats.parryStreak = 0;
              this.vfx.spawnCallout(
                ev.timing === 'early' ? 'EARLY!' : 'LATE!',
                ev.x,
                0.38,
                ev.z,
                ev.timing === 'early' ? '#ffb84d' : '#ff6b80',
                0.7,
              );
            }
          }
          break;
        }
        case 'guard_break': {
          if (ev.attacker === 'player') this.dojoStats.checklist.guardBreak = true;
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
        case 'wall_splat': {
          if (ev.attacker === 'player') this.dojoStats.checklist.wallSplat = true;
          this.arena.triggerWallSplatArc(ev.angle);
          this.vfx.spawnSparks(ev.x, 0.16, ev.z, 0xffe44d, 18, 2.2);
          this.vfx.spawnShockwave(ev.x, 0.16, ev.z, 0xffe44d, 0.28, 2.2, 0.32, Math.PI * 0.5);
          this.vfx.spawnCallout('WALL SPLAT!', ev.x * 0.72, 0.42, ev.z * 0.72, '#ffe44d', 0.9);
          this.audio.play('wallSplat', ev.defender, 0.90);
          this.inputManager.rumble(0.8, 0.65, 160);
          break;
        }
        case 'overdrive': {
          const fColor = (ev.fighter === 'player' ? this.player : this.ai).config.palette.hudPrimaryCss;
          this.vfx.spawnEnergyPillar(ev.x, ev.z, 0xffe44d, 0.22, 0.56);
          this.vfx.spawnCallout('OVERDRIVE!', ev.x, 0.44, ev.z, '#ffe44d', 1.15);
          this.setBanner('OVERDRIVE!', fColor, 1.0);
          this.audio.play('overdrive', ev.fighter, 0.90);
          this.inputManager.rumble(0.7, 0.85, 180);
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
      this.setBanner(
        `${label} · ${this.player.config.name} WINS`,
        this.player.config.palette.hudPrimaryCss,
        2.4,
      );
    } else {
      this.ai.roundsWon += 1;
      this.ai.state = 'victory';
      this.player.state = this.player.hp <= 0 ? 'ko' : 'idle';
      this.setBanner(
        `${label} · ${this.ai.config.name} WINS`,
        this.ai.config.palette.hudPrimaryCss,
        2.4,
      );
    }
    this.emitSnapshot();
  }

  private emitSnapshot(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  public getHasDomOverlay(): boolean {
    return this.hasDomOverlay;
  }
}
