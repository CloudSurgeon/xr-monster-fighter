import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AssetPipeline } from '../assets/AssetPipeline';
import { Arena, clampArenaScale } from '../scene/Arena';
import { PlacementController } from '../scene/PlacementController';
import { VfxSystem } from '../scene/VfxSystem';
import { MonsterRig } from '../entities/MonsterMesh';
import { SpatialAudioEngine } from '../audio/SpatialAudioEngine';
import { AdaptiveMusicEngine } from '../audio/AdaptiveMusicEngine';
import { InputManager, isPhysicalXRController } from '../input/InputManager';
import type { InputPollResult } from '../input/InputManager';
import type { WebHidStatus } from '../input/WebHidGamepad';
import { InputDebugger } from '../debug/InputDebugger';
import type { AuraEngineDebugState } from '../debug/InputDebugger';
import { FloatingHud } from '../ui/FloatingHud';
import { HolographicMenu3D } from '../ui/HolographicMenu3D';
import type { PauseMenu3DItem } from '../ui/HolographicMenu3D';
import { ARENA_THEMES, ARENA_THEME_LIST } from './arenas';
import type { ArenaThemeKey } from './arenas';
import {
  applyMatchToRecords,
  buildModifiersFromPerks,
  computeMatchGrade,
  createDefaultModifiers,
  createEmptyMatchStats,
  loadPlayerRecords,
  pickRandomPerks,
  savePlayerRecords,
} from './progression';
import type {
  MatchGrade,
  MatchStats,
  PlayerRecords,
  SurvivalPerkDef,
  SurvivalPerkKey,
} from './progression';
import { MONSTER_LIST, MONSTER_ROSTER, getArcadeOpponents } from './roster';
import type { MonsterKey } from './roster';
import { getBossPhase2Quote } from './codex';
import { Fighter } from './Fighter';
import { collectActiveDangerZones, stepCombat } from './CombatSystem';
import { AIOpponent } from './AIOpponent';
import {
  ARENA_DEFAULT_DISTANCE,
  ARENA_DEFAULT_HEIGHT,
  ARENA_RADIUS,
  ROUNDS_TO_WIN,
  ROUND_DURATION,
  createEmptyInput,
  createEmptyPracticeChecklist,
} from './types';
import type {
  ArenaOrb,
  ClashState,
  CombatEvent,
  DojoStats,
  GameMode,
  GamepadBindings,
  GamepadDiagnosticsSnapshot,
  MatchPhase,
  ParryTimingKind,
  PracticeChecklist,
  PracticeInputLogEntry,
  RemappableAction,
  RoundBannerState,
  SpecialHazard,
  TrainingDummyBehavior,
} from './types';

export interface HudSnapshot {
  phase: MatchPhase;
  mode: GameMode;
  arenaTheme: ArenaThemeKey;
  playerMonsterKey: MonsterKey;
  aiMonsterKey: MonsterKey;
  p2MonsterKey: MonsterKey;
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
  arSupported: boolean;
  muted: boolean;
  musicMuted: boolean;
  gamepadConnected: boolean;
  gamepadLabel: string;
  webHidSupported: boolean;
  webHidConnected: boolean;
  webHidLabel: string;
  webHidReportCount: number;
  bridgeStreamConnected: boolean;
  bridgeActive: boolean;
  bridgeSource: 'none' | 'adb-evdev' | 'web-relay';
  bridgeDeviceName: string;
  bridgePacketCount: number;
  p2GamepadConnected: boolean;
  p2GamepadLabel: string;
  controllerTesterOpen: boolean;
  hudInputTelemetryEnabled: boolean;
  deadzone: number;
  bindings: GamepadBindings;
  pauseMenuOpen: boolean;
  pauseMenuIndex: number;
  perkDraftActive: boolean;
  perkDraftChoices: SurvivalPerkDef[];
  perkDraftIndex: number;
  survivalWave: number;
  ownedPerks: SurvivalPerkKey[];
  bossPhase: 1 | 2;
  bossArmor: number;
  lastMatchGrade: MatchGrade | null;
  matchStats: MatchStats;
  newRecordBadges: string[];
  records: PlayerRecords;
  dojoDummyBehavior: TrainingDummyBehavior;
  practiceAutoMeter: boolean;
  practiceChecklist: PracticeChecklist;
  practiceRecentInputs: PracticeInputLogEntry[];
  practiceLastTiming: ParryTimingKind | null;
  parryStreak: number;
  maxCombo: number;
  inputDebugLine: string;
}

export interface XRVisibilityPauseInput {
  visibilityState: XRVisibilityState;
  arSeenVisible: boolean;
  arEntryGraceTimer: number;
  phase: MatchPhase;
  pauseMenuOpen: boolean;
  perkDraftActive: boolean;
}

export function shouldAutoPauseOnXRVisibility(input: XRVisibilityPauseInput): {
  pause: boolean;
  nextSeenVisible: boolean;
} {
  const nextSeenVisible = input.arSeenVisible || input.visibilityState === 'visible';
  const isBlurred =
    input.visibilityState === 'visible-blurred' || input.visibilityState === 'hidden';
  const pause =
    isBlurred &&
    input.arSeenVisible &&
    input.arEntryGraceTimer <= 0 &&
    (input.phase === 'fighting' || input.phase === 'round_intro') &&
    !input.pauseMenuOpen &&
    !input.perkDraftActive;
  return { pause, nextSeenVisible };
}

export interface GameEngineCallbacks {
  onStateChange?: (snapshot: HudSnapshot) => void;
  onXRSessionChange?: (active: boolean, hasDomOverlay: boolean) => void;
  onRequestEnterAR?: () => void;
  onNotice?: (message: string) => void;
  onDiagnostics?: (diag: GamepadDiagnosticsSnapshot) => void;
  onMenuNav?: (nav: Pick<InputPollResult, 'navUp' | 'navDown' | 'navLeft' | 'navRight' | 'navConfirm' | 'navBack'>) => void;
  onAssetsChange?: () => void;
}

const DUMMY_ORDER: TrainingDummyBehavior[] = [
  'passive',
  'block',
  'heavy_telegraphs',
  'light_combos',
  'sparring',
];

export class GameEngine {
  public readonly assets = new AssetPipeline();
  private readonly container: HTMLElement;
  private readonly callbacks: GameEngineCallbacks;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly envRT: THREE.WebGLRenderTarget;
  private unsubscribeAssets: (() => void) | null = null;

  private readonly arena: Arena;
  private readonly placement: PlacementController;
  private readonly vfx: VfxSystem;
  private readonly floatingHud: FloatingHud;
  private readonly holoMenu = new HolographicMenu3D();
  private playerRig: MonsterRig;
  private aiRig: MonsterRig;
  private readonly audio: SpatialAudioEngine;
  private readonly music = new AdaptiveMusicEngine();
  private readonly inputManager = new InputManager();
  public readonly inputDebugger: InputDebugger;

  private playerMonsterKey: MonsterKey = 'volt-lynx';
  private aiMonsterKey: MonsterKey = 'magma-rex';
  private p2MonsterKey: MonsterKey = 'magma-rex';
  private arenaTheme: ArenaThemeKey = 'cyber-deck';
  private readonly player: Fighter;
  private readonly ai: Fighter;
  private readonly aiBrain = new AIOpponent();
  private readonly aiBrainP1 = new AIOpponent();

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

  // Survival, Boss, Pause & Perk Draft state
  private pauseMenuOpen = false;
  private pauseMenuIndex = 0;
  private survivalWave = 1;
  private ownedPerks: SurvivalPerkKey[] = [];
  private perkDraftActive = false;
  private perkDraftChoices: SurvivalPerkDef[] = [];
  private perkDraftIndex = 0;

  // Stage hazards, orbs, shrinking ring & clash state
  private readonly hazards: SpecialHazard[] = [];
  private arenaOrbs: ArenaOrb[] = [];
  private nextArenaHazardId = 10000;
  private nextOrbId = 1;
  private arenaHazardTimer = 4.5;
  private chargedPylons: number[] = [];
  private effectiveArenaRadius = ARENA_RADIUS;
  private clashState: ClashState = {
    active: false,
    timer: 0,
    duration: 1.15,
    balance: 0,
    x: 0,
    z: 0,
  };

  // Match stats, grade & persistent records
  private matchStats: MatchStats = createEmptyMatchStats('duel');
  private lastMatchGrade: MatchGrade | null = null;
  private newRecordBadges: string[] = [];
  private records: PlayerRecords = loadPlayerRecords();

  private p2GamepadConnected = false;
  private p2GamepadLabel = 'No P2 Pad';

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
  private arSupported = false;
  private pendingXRRecenterFrames = 0;
  private hasDomOverlay = false;
  private domOverlayRoot: HTMLElement | null = null;
  private arEntryGraceTimer = 0;
  private arSeenVisible = false;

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
    this.renderer.domElement.tabIndex = -1;

    container.appendChild(this.renderer.domElement);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    // Keep scene.background null so Micro-OLED optical see-through lenses stay fully transparent
    this.scene.background = null;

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
    this.floatingHud.setPortraitResolver((key) => this.assets.getPortraitSource(key));
    this.holoMenu.setPerkIconResolver((key) => this.assets.getPerkIconSource(key));
    this.arena.group.add(this.floatingHud.mesh);
    this.arena.group.add(this.holoMenu.mesh);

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

    this.unsubscribeAssets = this.assets.onChange(() => {
      this.applyLoadedAssets();
      this.callbacks.onAssetsChange?.();
    });
    void this.assets.loadManifest();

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

    this.inputDebugger = new InputDebugger({
      getEngineState: () => this.getDebugEngineState(),
      getInputSnapshot: () => this.inputManager.getDebugSnapshot(this.xrSession),
    });
    this.inputManager.setDebugObserver({
      onKeyEvent: (ev) => this.inputDebugger.logKeyEvent(ev),
      onGamepadEvent: (type, gp) => this.inputDebugger.logGamepadConnection(type, gp),
      onWindowBlur: () =>
        this.inputDebugger.recordEvent('input:blur', 'InputManager cleared keyboard state'),
      onHidEvent: (event, detail) =>
        this.inputDebugger.recordEvent(event, event, detail),
      onBridgeEvent: (event, detail) => {
        this.inputDebugger.recordEvent(event, event, detail);
        this.emitSnapshot();
      },
    });
    this.inputDebugger.attachGlobal();

    this.onResizeBound = () => this.handleResize();
    window.addEventListener('resize', this.onResizeBound);

    this.renderer.setAnimationLoop((timestamp, xrFrame) => {
      this.tick(timestamp, xrFrame);
    });
  }

  private getDebugEngineState(): AuraEngineDebugState {
    const activeCam = this.getActiveCamera();
    activeCam.getWorldQuaternion(this.tmpCamQuat);
    this.arena.group.getWorldQuaternion(this.tmpArenaQuat);
    return {
      phase: this.phase,
      mode: this.mode,
      xrActive: this.xrActive,
      hasDomOverlay: this.hasDomOverlay,
      pauseMenuOpen: this.pauseMenuOpen,
      pauseMenuIndex: this.pauseMenuIndex,
      placementActive: this.placement.isActive(),
      controllerTesterOpen: this.controllerTesterOpen,
      xrVisibilityState: this.xrSession?.visibilityState ?? null,
      cameraQuat: [
        Math.round(this.tmpCamQuat.x * 1000) / 1000,
        Math.round(this.tmpCamQuat.y * 1000) / 1000,
        Math.round(this.tmpCamQuat.z * 1000) / 1000,
        Math.round(this.tmpCamQuat.w * 1000) / 1000,
      ],
      arenaQuat: [
        Math.round(this.tmpArenaQuat.x * 1000) / 1000,
        Math.round(this.tmpArenaQuat.y * 1000) / 1000,
        Math.round(this.tmpArenaQuat.z * 1000) / 1000,
        Math.round(this.tmpArenaQuat.w * 1000) / 1000,
      ],
    };
  }

  private getFloorTextureForTheme(key: ArenaThemeKey): THREE.Texture | null {
    switch (key) {
      case 'storm-deck':
        return this.assets.getTexture('arenaStorm') ?? this.assets.getTexture('arenaHex');
      case 'magma-caldera':
        return this.assets.getTexture('arenaMagma') ?? this.assets.getTexture('arenaHex');
      case 'prism-nexus':
        return this.assets.getTexture('arenaPrism') ?? this.assets.getTexture('arenaHex');
      default:
        return this.assets.getTexture('arenaHex');
    }
  }

  private applyLoadedAssets(): void {
    this.floatingHud.invalidate();
    this.holoMenu.invalidate();
    const pModel = this.assets.getModel(this.playerMonsterKey);
    if (pModel) this.playerRig.attachCustomModel(pModel);
    const aModel = this.assets.getModel(this.aiMonsterKey);
    if (aModel) this.aiRig.attachCustomModel(aModel);

    this.arena.setCustomFloorTexture(this.getFloorTextureForTheme(this.arenaTheme));
    this.arena.setCustomCrackTexture(this.assets.getTexture('impactCrack'));
    this.vfx.setCustomSlashTexture(this.assets.getTexture('slashArc'));

    const audioUrls = this.assets.getAudioUrls();
    if (Object.keys(audioUrls).length > 0) {
      void this.audio.loadAnnouncerClips(audioUrls);
    }
  }

  public dispose(): void {
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.onResizeBound);
    this.unsubscribeAssets?.();
    this.unsubscribeAssets = null;
    this.inputManager.setDebugObserver(null);
    this.inputDebugger.dispose();
    this.assets.dispose();
    this.inputManager.dispose();
    this.music.dispose();
    this.holoMenu.dispose();
    this.playerRig.dispose();
    this.aiRig.dispose();
    this.envRT.dispose();
    this.pmremGenerator.dispose();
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
      arenaThemeName: ARENA_THEMES[this.arenaTheme].name,
      survivalWave: this.survivalWave,
      activePerkCount: this.ownedPerks.length,
      clash: this.clashState,
      effectiveRadius: this.effectiveArenaRadius,
      isVersus: this.mode === 'versus',
      isExhibition: this.mode === 'exhibition',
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
    const pModel = this.assets.getModel(this.playerMonsterKey);
    if (pModel) this.playerRig.attachCustomModel(pModel);
    this.arena.group.add(this.playerRig.root);
    this.aiRig = new MonsterRig('ai', this.aiMonsterKey, this.arena.group);
    const aModel = this.assets.getModel(this.aiMonsterKey);
    if (aModel) this.aiRig.attachCustomModel(aModel);
    this.arena.group.add(this.aiRig.root);
    this.audio.reattachEntityAnchors(this.playerRig.audioAnchor, this.aiRig.audioAnchor);
    this.playerRig.syncFromFighter(this.player, 0, this.elapsedTime);
    this.aiRig.syncFromFighter(this.ai, 0, this.elapsedTime);
  }

  public setArenaTheme(key: ArenaThemeKey): void {
    this.ensureAudioUnlocked();
    this.arenaTheme = key;
    this.arena.setTheme(key);
    this.arena.setCustomFloorTexture(this.getFloorTextureForTheme(key));
    this.arena.triggerCalibrationPulse();
    this.audio.play('uiMove', 'arena', 0.55);
    this.emitSnapshot();
  }

  public cycleArenaTheme(): void {
    const idx = ARENA_THEME_LIST.findIndex((t) => t.key === this.arenaTheme);
    const next = ARENA_THEME_LIST[(idx + 1) % ARENA_THEME_LIST.length].key;
    this.setArenaTheme(next);
  }

  public setPlayer2Monster(key: MonsterKey): void {
    this.ensureAudioUnlocked();
    this.p2MonsterKey = key;
    if (this.mode === 'versus' || this.mode === 'exhibition') {
      this.aiMonsterKey = key;
      this.ai.setMonster(key);
      this.swapMonsterRigs();
      this.aiRig.triggerTaunt(0.65);
      this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
      this.updateTitleBanner();
      this.audio.play(MONSTER_ROSTER[key].heavyFootstep ? 'roarAI' : 'roarPlayer', 'ai', 0.55);
    }
    this.emitSnapshot();
  }

  public previewMonsterTaunt(): void {
    this.playerRig.triggerTaunt(0.65);
    this.audio.play(MONSTER_ROSTER[this.playerMonsterKey].heavyFootstep ? 'roarAI' : 'roarPlayer', 'player', 0.52);
  }

  public getPauseMenuItems(): PauseMenu3DItem[] {
    if (this.xrActive) {
      return [
        { id: 'resume', label: 'RESUME' },
        { id: 'rematch', label: 'RESTART MATCH' },
        { id: 'arena', label: 'ARENA', value: ARENA_THEMES[this.arenaTheme].shortName.toUpperCase() },
        { id: 'place', label: 'PLACE & SCALE' },
        { id: 'inputs', label: 'HUD INPUTS', value: this.hudInputTelemetryEnabled ? 'ON' : 'OFF' },
        { id: 'exit-ar', label: 'EXIT AR (2D)' },
        { id: 'menu', label: 'MAIN MENU' },
      ];
    }

    if (this.arSupported) {
      return [
        { id: 'resume-ar', label: 'RESUME IN AR' },
        { id: 'resume', label: 'RESUME (2D)' },
        { id: 'rematch', label: 'RESTART MATCH' },
        { id: 'arena', label: 'ARENA', value: ARENA_THEMES[this.arenaTheme].shortName.toUpperCase() },
        { id: 'place', label: 'PLACE & SCALE' },
        { id: 'tester', label: 'CONTROLLER TEST' },
        { id: 'menu', label: 'MAIN MENU' },
      ];
    }

    return [
      { id: 'resume', label: 'RESUME' },
      { id: 'rematch', label: 'RESTART MATCH' },
      { id: 'arena', label: 'ARENA', value: ARENA_THEMES[this.arenaTheme].shortName.toUpperCase() },
      { id: 'place', label: 'PLACE & SCALE' },
      { id: 'tester', label: 'CONTROLLER TEST' },
      { id: 'menu', label: 'MAIN MENU' },
    ];
  }

  private focusGameplayCanvas(): void {
    const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    if (
      activeEl &&
      activeEl.tagName === 'BUTTON' &&
      !activeEl.closest('#title-overlay, #pause-dock, #xr-pause-dock, #perk-draft-dock, #match-end-actions, #controller-tester-modal')
    ) {
      activeEl.blur();
    } else if (activeEl && activeEl.tagName === 'BUTTON' && !this.pauseMenuOpen && !this.controllerTesterOpen && this.phase !== 'title') {
      activeEl.blur();
    }
    const target =
      this.hasDomOverlay && this.xrActive && this.domOverlayRoot
        ? this.domOverlayRoot
        : this.renderer.domElement;
    target.focus?.({ preventScroll: true });
  }

  private syncHoloPauseMenu(title?: string): void {
    this.holoMenu.setDebugLine(this.xrActive ? this.inputManager.getCompactDebugLine() : '');
    this.holoMenu.showPause(this.getPauseMenuItems(), this.pauseMenuIndex, title);
  }

  public setPauseMenuOpen(open: boolean): void {
    if (open && (this.phase === 'title' || this.perkDraftActive)) return;
    this.pauseMenuOpen = open;
    this.pauseMenuIndex = 0;
    this.inputManager.consumeBuffers();
    if (open) {
      this.ensureAudioUnlocked();
      this.audio.play('uiConfirm', 'arena', 0.45);
      this.syncHoloPauseMenu();
    } else {
      this.holoMenu.setDebugLine('');
      this.holoMenu.hide();
      this.focusGameplayCanvas();
    }
    this.emitSnapshot();
  }

  public togglePauseMenu(): void {
    this.setPauseMenuOpen(!this.pauseMenuOpen);
  }

  public executePauseMenuAction(id: string): void {
    this.ensureAudioUnlocked();
    this.audio.play('uiConfirm', 'arena', 0.52);
    switch (id) {
      case 'resume-ar':
        this.callbacks.onRequestEnterAR?.();
        break;
      case 'resume':
        this.setPauseMenuOpen(false);
        break;
      case 'rematch':
        this.setPauseMenuOpen(false);
        this.restartMatch();
        break;
      case 'arena':
        this.cycleArenaTheme();
        this.syncHoloPauseMenu();
        break;
      case 'place':
        this.setPauseMenuOpen(false);
        this.togglePlacementMode();
        break;
      case 'inputs':
        this.setHudInputTelemetry(!this.hudInputTelemetryEnabled);
        this.syncHoloPauseMenu();
        break;
      case 'tester':
        if (this.xrActive) {
          this.setHudInputTelemetry(!this.hudInputTelemetryEnabled);
          this.syncHoloPauseMenu();
        } else {
          this.setPauseMenuOpen(false);
          this.setControllerTesterOpen(true);
        }
        break;
      case 'exit-ar':
        void this.exitAR();
        break;
      case 'menu':
        this.setPauseMenuOpen(false);
        this.returnToMenu();
        if (this.xrActive) {
          void this.exitAR();
        }
        break;
    }
  }

  public selectSurvivalPerk(index: number): void {
    if (!this.perkDraftActive) return;
    const perk = this.perkDraftChoices[index];
    if (!perk) return;
    this.ensureAudioUnlocked();
    this.audio.play('uiConfirm', 'arena', 0.72);
    this.ownedPerks.push(perk.key);
    this.player.setModifiers(buildModifiersFromPerks(this.ownedPerks));
    this.perkDraftActive = false;
    this.perkDraftChoices = [];
    this.holoMenu.hide();

    // Advance to next Survival wave! (Every 3rd wave spawns Chrono-Titan boss!)
    const prevHp = this.player.hp;
    this.survivalWave += 1;
    if (this.survivalWave % 3 === 0) {
      this.aiMonsterKey = 'chrono-titan';
    } else {
      const pool = MONSTER_LIST.map((m) => m.key).filter((k) => k !== this.playerMonsterKey);
      this.aiMonsterKey = pool[(this.survivalWave - 1) % pool.length];
    }
    this.ai.setMonster(this.aiMonsterKey);
    this.swapMonsterRigs();
    this.player.roundsWon = 0;
    this.ai.roundsWon = 0;
    this.roundNumber = 1;
    this.beginRoundIntro();
    // Preserve partial carry-over health + 25% heal between Survival waves
    this.player.hp = Math.min(
      this.player.maxHp,
      Math.max(Math.round(this.player.maxHp * 0.45), Math.round(prevHp + this.player.maxHp * 0.25)),
    );
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.setBanner(`WAVE ${this.survivalWave} · +${perk.name}`, perk.accentCss, 1.45);
    this.emitSnapshot();
  }

  public getGamepadBindings(): GamepadBindings {
    return this.inputManager.getBindings();
  }

  public setGamepadBinding(action: RemappableAction, buttonIndex: number): GamepadBindings {
    const next = this.inputManager.setBinding(action, buttonIndex);
    this.emitSnapshot();
    return next;
  }

  public resetGamepadBindings(): GamepadBindings {
    const next = this.inputManager.resetBindings();
    this.emitSnapshot();
    return next;
  }

  public getRecords(): PlayerRecords {
    return { ...this.records };
  }

  public setPlayerMonster(key: MonsterKey): void {
    this.ensureAudioUnlocked();
    if (this.playerMonsterKey === key) return;
    this.playerMonsterKey = key;
    this.player.setMonster(key);

    this.arcadeOpponents = getArcadeOpponents(key);
    if (this.mode === 'boss') {
      this.aiMonsterKey = 'chrono-titan';
      this.ai.setMonster('chrono-titan');
    } else if (this.aiMonsterKey === key) {
      this.aiMonsterKey = this.arcadeOpponents[0];
      this.ai.setMonster(this.aiMonsterKey);
    }

    this.swapMonsterRigs();
    this.playerRig.triggerTaunt(0.65);
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.updateTitleBanner();

    const heavy = MONSTER_ROSTER[key].heavyFootstep;
    this.audio.play(heavy ? 'roarAI' : 'roarPlayer', 'player', 0.58);
    this.vfx.spawnShockwave(this.player.x, 0.03, this.player.z, MONSTER_ROSTER[key].palette.rimHex, 0.3, 1.8, 0.34);
    this.emitSnapshot();
  }

  public setGameMode(mode: GameMode): void {
    this.mode = mode;
    if (mode === 'boss') {
      this.aiMonsterKey = 'chrono-titan';
      this.ai.setMonster('chrono-titan');
      this.swapMonsterRigs();
    } else if (mode === 'arcade') {
      this.arcadeStage = 1;
      this.arcadeOpponents = getArcadeOpponents(this.playerMonsterKey);
      this.aiMonsterKey = this.arcadeOpponents[0];
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    } else if (mode === 'versus' || mode === 'exhibition') {
      this.aiMonsterKey = this.p2MonsterKey === this.playerMonsterKey
        ? getArcadeOpponents(this.playerMonsterKey)[0]
        : this.p2MonsterKey;
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    } else if (this.aiMonsterKey === this.playerMonsterKey || this.aiMonsterKey === 'chrono-titan') {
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
    } else if (this.phase !== 'title') {
      this.focusGameplayCanvas();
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
    if (!navigator.xr) {
      if (this.arSupported) {
        this.arSupported = false;
        this.emitSnapshot();
      }
      return false;
    }
    try {
      const supported = await navigator.xr.isSessionSupported('immersive-ar');
      if (supported !== this.arSupported) {
        this.arSupported = supported;
        this.emitSnapshot();
      }
      return supported;
    } catch {
      if (this.arSupported) {
        this.arSupported = false;
        this.emitSnapshot();
      }
      return false;
    }
  }

  public async enterAR(domOverlayRoot?: HTMLElement, useDomOverlay: boolean = false): Promise<boolean> {
    if (!navigator.xr) return false;
    this.ensureAudioUnlocked();

    if (this.xrSession) {
      this.controllerTesterOpen = false;
      this.placement.cancelPlacement();
      if (this.pauseMenuOpen) {
        this.setPauseMenuOpen(false);
      } else {
        this.inputManager.consumeBuffers();
        this.emitSnapshot();
      }
      return true;
    }

    this.inputDebugger.recordEvent(
      'xr:enter_attempt',
      `requesting immersive-ar (useDomOverlay=${useDomOverlay})`,
      {
        useDomOverlay,
        hasDomOverlayRoot: Boolean(domOverlayRoot),
        inputSnapshot: this.inputManager.getDebugSnapshot(null),
      },
      false,
    );

    let session: XRSession | null = null;
    let overlaySupported = false;
    let requestedFeatures: { requiredFeatures: string[]; optionalFeatures?: string[] } = {
      requiredFeatures: ['local-floor'],
    };

    const tryRequest = async (withOverlay: boolean): Promise<XRSession | null> => {
      try {
        const optionalFeatures = withOverlay
          ? ['hit-test', 'anchors', 'dom-overlay']
          : ['hit-test', 'anchors'];
        requestedFeatures = { requiredFeatures: ['local-floor'], optionalFeatures };
        const init: XRSessionInit = {
          requiredFeatures: ['local-floor'],
          optionalFeatures,
          ...(withOverlay && domOverlayRoot ? { domOverlay: { root: domOverlayRoot } } : {}),
        };
        return await navigator.xr!.requestSession('immersive-ar', init);
      } catch {
        return null;
      }
    };

    try {
      if (useDomOverlay && domOverlayRoot) {
        session = await tryRequest(true);
        if (session) {
          overlaySupported = Boolean(
            (session as { domOverlayState?: { type?: string } | null }).domOverlayState,
          );
        }
      }
      if (!session) {
        session = await tryRequest(false);
      }
      if (!session) {
        // Bare minimum fallback if browser rejects optional hit-test/anchors
        requestedFeatures = { requiredFeatures: ['local-floor'] };
        session = await navigator.xr.requestSession('immersive-ar', {
          requiredFeatures: ['local-floor'],
        });
      }
    } catch (err) {
      this.inputDebugger.logXRSessionEvent('enterAR_error', {
        message: err instanceof Error ? err.message : String(err),
        requestedFeatures,
      });
      throw err;
    }

    this.xrSession = session;
    this.xrActive = true;
    this.hasDomOverlay = overlaySupported;
    this.domOverlayRoot = overlaySupported ? (domOverlayRoot ?? null) : null;
    this.arEntryGraceTimer = 2.0;
    this.arSeenVisible = session.visibilityState === 'visible';
    this.controls.enabled = false;
    this.pendingXRRecenterFrames = 6;
    document.body.classList.add('xr-active');

    const describeXrSource = (src: XRInputSource) => ({
      handedness: src.handedness || 'none',
      targetRayMode: src.targetRayMode || 'unknown',
      profiles: src.profiles ? Array.from(src.profiles) : [],
      hasHand: 'hand' in src && Boolean((src as { hand?: unknown }).hand),
      hasGamepad: Boolean(src.gamepad),
      axesCount: src.gamepad ? src.gamepad.axes.length : 0,
      buttonsCount: src.gamepad ? src.gamepad.buttons.length : 0,
      acceptedByFilter: isPhysicalXRController(src),
    });

    session.addEventListener('end', () => {
      this.handleXRSessionEnd();
    });
    session.addEventListener('visibilitychange', () => {
      const check = shouldAutoPauseOnXRVisibility({
        visibilityState: session.visibilityState,
        arSeenVisible: this.arSeenVisible,
        arEntryGraceTimer: this.arEntryGraceTimer,
        phase: this.phase,
        pauseMenuOpen: this.pauseMenuOpen,
        perkDraftActive: this.perkDraftActive,
      });
      this.arSeenVisible = check.nextSeenVisible;
      this.inputDebugger.logXRSessionEvent('visibilitychange', {
        visibilityState: session.visibilityState,
        pause: check.pause,
        arSeenVisible: this.arSeenVisible,
        arEntryGraceTimer: Math.round(this.arEntryGraceTimer * 100) / 100,
      });
      if (check.pause) {
        this.setPauseMenuOpen(true);
        this.inputManager.consumeBuffers();
        this.inputManager.resetMenuEdges();
      } else if (session.visibilityState === 'visible' && this.pauseMenuOpen) {
        this.syncHoloPauseMenu();
        this.emitSnapshot();
      }
    });
    session.addEventListener('inputsourceschange', (ev) => {
      const changeEv = ev as XRInputSourcesChangeEvent;
      this.inputDebugger.logXRSessionEvent('inputsourceschange', {
        added: changeEv.added ? Array.from(changeEv.added, describeXrSource) : [],
        removed: changeEv.removed ? Array.from(changeEv.removed, describeXrSource) : [],
        totalSources: session.inputSources ? session.inputSources.length : 0,
      });
      this.inputManager.rescanGamepads(this.xrSession);
      this.emitSnapshot();
    });

    for (const kind of ['selectstart', 'selectend', 'squeezestart', 'squeezeend'] as const) {
      session.addEventListener(kind, (ev) => {
        const inputEv = ev as XRInputSourceEvent;
        this.inputDebugger.logXRSessionEvent(
          kind,
          inputEv.inputSource ? describeXrSource(inputEv.inputSource) : null,
        );
      });
    }

    await this.renderer.xr.setSession(session);
    this.controllerTesterOpen = false;
    this.placement.cancelPlacement();
    void this.placement.onXRSessionStart(session);
    this.callbacks.onXRSessionChange?.(true, overlaySupported);

    if (this.phase === 'title') {
      this.startMatch();
    } else if (this.pauseMenuOpen) {
      this.setPauseMenuOpen(false);
    }
    if (typeof window !== 'undefined') {
      window.focus?.();
    }
    this.focusGameplayCanvas();
    this.inputManager.consumeBuffers();
    this.inputManager.resetMenuEdges();
    this.inputDebugger.logXRSessionStart({
      requestedFeatures,
      useDomOverlay,
      session,
      overlaySupported,
    });
    this.emitSnapshot();
    return true;
  }

  public async exitAR(): Promise<void> {
    if (this.xrSession) {
      await this.xrSession.end();
    }
  }

  private handleXRSessionEnd(): void {
    this.inputDebugger.logXRSessionEnd();
    this.placement.onXRSessionEnd();
    this.xrSession = null;
    this.xrActive = false;
    this.hasDomOverlay = false;
    this.domOverlayRoot = null;
    this.pendingXRRecenterFrames = 0;
    this.arEntryGraceTimer = 0;
    this.arSeenVisible = false;
    this.holoMenu.setDebugLine('');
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

    if (
      (this.phase === 'fighting' || this.phase === 'round_intro') &&
      !this.perkDraftActive
    ) {
      this.pauseMenuOpen = true;
      this.pauseMenuIndex = 0;
      this.inputManager.consumeBuffers();
      this.syncHoloPauseMenu('AR SESSION PAUSED');
    }

    this.callbacks.onXRSessionChange?.(false, false);
    this.emitSnapshot();
  }

  public startMatch(): void {
    this.ensureAudioUnlocked();
    this.focusGameplayCanvas();
    this.inputManager.consumeBuffers();
    this.inputManager.resetMenuEdges();
    this.hazards.length = 0;
    this.arenaOrbs = [];
    this.chargedPylons = [];
    this.effectiveArenaRadius = ARENA_RADIUS;
    this.arenaHazardTimer = 4.2;
    this.clashState.active = false;
    this.pauseMenuOpen = false;
    this.pauseMenuIndex = 0;
    this.perkDraftActive = false;
    this.perkDraftChoices = [];
    this.perkDraftIndex = 0;
    this.holoMenu.hide();
    this.arena.setEffectiveRadius(ARENA_RADIUS);
    this.arena.setChargedPylons([]);
    this.arena.setArenaOrbs([]);
    this.arena.setDangerZones([]);
    this.vfx.setClashBeam(false, 0, 0, 0, 0, 0);
    this.vfx.setVictorySpotlight(false, 0, 0, 0);
    this.playerRig.setShattered(false);
    this.aiRig.setShattered(false);

    this.dojoStats.parryStreak = 0;
    this.dojoStats.maxCombo = 0;
    this.dojoStats.lastTiming = null;
    this.dojoStats.checklist = createEmptyPracticeChecklist();
    this.dojoStats.recentInputs = [];

    this.matchStats = createEmptyMatchStats(this.mode);
    this.lastMatchGrade = null;
    this.newRecordBadges = [];
    this.player.setModifiers(createDefaultModifiers());

    if (this.mode === 'survival') {
      this.survivalWave = 1;
      this.ownedPerks = [];
      const candidates = MONSTER_LIST.map((m) => m.key).filter((k) => k !== this.playerMonsterKey);
      this.aiMonsterKey = candidates[0] ?? 'magma-rex';
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    } else if (this.mode === 'boss') {
      this.aiMonsterKey = 'chrono-titan';
      this.ai.setMonster('chrono-titan');
      this.swapMonsterRigs();
    } else if (this.mode === 'arcade') {
      this.arcadeStage = 1;
      this.arcadeOpponents = getArcadeOpponents(this.playerMonsterKey);
      this.aiMonsterKey = this.arcadeOpponents[0];
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    } else if (this.mode === 'versus' || this.mode === 'exhibition') {
      this.aiMonsterKey =
        this.p2MonsterKey !== this.playerMonsterKey
          ? this.p2MonsterKey
          : getArcadeOpponents(this.playerMonsterKey)[0];
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    } else if (this.aiMonsterKey === 'chrono-titan' || this.aiMonsterKey === this.playerMonsterKey) {
      this.aiMonsterKey = getArcadeOpponents(this.playerMonsterKey)[0];
      this.ai.setMonster(this.aiMonsterKey);
      this.swapMonsterRigs();
    }

    this.player.resetForMatch();
    this.ai.resetForMatch();
    this.aiBrain.reset();
    this.aiBrainP1.reset();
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
    this.pauseMenuOpen = false;
    this.pauseMenuIndex = 0;
    this.perkDraftActive = false;
    this.perkDraftChoices = [];
    this.perkDraftIndex = 0;
    this.holoMenu.hide();
    this.hazards.length = 0;
    this.arenaOrbs = [];
    this.chargedPylons = [];
    this.effectiveArenaRadius = ARENA_RADIUS;
    this.clashState.active = false;
    this.arena.setEffectiveRadius(ARENA_RADIUS);
    this.arena.setChargedPylons([]);
    this.arena.setArenaOrbs([]);
    this.arena.setDangerZones([]);
    this.vfx.setClashBeam(false, 0, 0, 0, 0, 0);
    this.vfx.setVictorySpotlight(false, 0, 0, 0);
    this.playerRig.setShattered(false);
    this.aiRig.setShattered(false);
    this.player.setModifiers(createDefaultModifiers());
    this.ownedPerks = [];
    this.phase = 'title';
    this.player.resetForMatch();
    this.ai.resetForMatch();
    this.aiBrain.reset();
    this.aiBrainP1.reset();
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
    this.focusGameplayCanvas();
    this.emitSnapshot();
  }

  public cancelPlacement(): void {
    this.placement.cancelPlacement();
    this.focusGameplayCanvas();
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

  public async requestWebHidController(): Promise<WebHidStatus> {
    this.ensureAudioUnlocked();
    const status = await this.inputManager.requestWebHidDevice();
    this.inputDebugger.recordEvent('hid:user_request', `connected=${status.connected} device="${status.deviceName}"`, status);
    this.emitSnapshot();
    return status;
  }

  public getSnapshot(): HudSnapshot {
    const gp = this.inputManager.getGamepadStatus();
    const hid = this.inputManager.getWebHidStatus();
    const bridge = this.inputManager.getRemoteBridgeState();
    const pStatus = this.placement.getStatus();
    return {
      phase: this.phase,
      mode: this.mode,
      arenaTheme: this.arenaTheme,
      playerMonsterKey: this.playerMonsterKey,
      aiMonsterKey: this.aiMonsterKey,
      p2MonsterKey: this.p2MonsterKey,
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
      arSupported: this.arSupported,
      muted: this.audio.isMuted(),
      musicMuted: this.music.isMuted(),
      gamepadConnected: gp.connected,
      gamepadLabel: gp.label,
      webHidSupported: hid.supported,
      webHidConnected: hid.connected,
      webHidLabel: hid.deviceName,
      webHidReportCount: hid.reportCount,
      bridgeStreamConnected: bridge.streamConnected,
      bridgeActive: bridge.active,
      bridgeSource: bridge.source,
      bridgeDeviceName: bridge.deviceName,
      bridgePacketCount: bridge.packetCount,
      p2GamepadConnected: this.p2GamepadConnected,
      p2GamepadLabel: this.p2GamepadLabel,
      controllerTesterOpen: this.controllerTesterOpen,
      hudInputTelemetryEnabled: this.hudInputTelemetryEnabled,
      deadzone: this.inputManager.getDeadzone(),
      bindings: this.inputManager.getBindings(),
      pauseMenuOpen: this.pauseMenuOpen,
      pauseMenuIndex: this.pauseMenuIndex,
      perkDraftActive: this.perkDraftActive,
      perkDraftChoices: this.perkDraftChoices.slice(),
      perkDraftIndex: this.perkDraftIndex,
      survivalWave: this.survivalWave,
      ownedPerks: this.ownedPerks.slice(),
      bossPhase: this.ai.bossPhase,
      bossArmor: Math.ceil(this.ai.bossArmor),
      lastMatchGrade: this.lastMatchGrade,
      matchStats: { ...this.matchStats },
      newRecordBadges: this.newRecordBadges.slice(),
      records: { ...this.records },
      dojoDummyBehavior: this.dojoStats.dummyBehavior,
      practiceAutoMeter: this.dojoStats.autoMeter,
      practiceChecklist: { ...this.dojoStats.checklist },
      practiceRecentInputs: this.dojoStats.recentInputs.slice(),
      practiceLastTiming: this.dojoStats.lastTiming,
      parryStreak: this.dojoStats.parryStreak,
      maxCombo: this.dojoStats.maxCombo,
      inputDebugLine:
        this.xrActive && (this.pauseMenuOpen || this.hudInputTelemetryEnabled)
          ? this.inputManager.getCompactDebugLine()
          : '',
    };
  }

  private beginRoundIntro(): void {
    this.hazards.length = 0;
    this.arenaOrbs = [];
    this.chargedPylons = [];
    this.effectiveArenaRadius = ARENA_RADIUS;
    this.arenaHazardTimer = 4.2;
    this.clashState.active = false;
    this.arena.setEffectiveRadius(ARENA_RADIUS);
    this.arena.setChargedPylons([]);
    this.arena.setArenaOrbs([]);
    this.arena.setDangerZones([]);
    this.vfx.setClashBeam(false, 0, 0, 0, 0, 0);
    this.vfx.setVictorySpotlight(false, 0, 0, 0);
    this.playerRig.setShattered(false);
    this.aiRig.setShattered(false);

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
    this.aiBrainP1.reset();
    this.floatingHud.resetTrails(this.player.maxHp, this.ai.maxHp);
    this.inputManager.consumeBuffers();

    let label: string;
    if (this.mode === 'survival') {
      label = `WAVE ${this.survivalWave}${this.ai.isBoss ? ' · TITAN BOSS' : ''}`;
    } else if (this.mode === 'boss') {
      label = 'APEX BOSS · CHRONO-TITAN';
    } else if (this.mode === 'arcade') {
      label =
        this.arcadeStage === 4
          ? 'FINAL BOSS · CHRONO-TITAN'
          : this.roundNumber === 1
            ? `STAGE ${this.arcadeStage} · ROUND 1`
            : `ROUND ${this.roundNumber}`;
    } else if (this.mode === 'versus') {
      label = `2P VERSUS · ROUND ${this.roundNumber}`;
    } else if (this.mode === 'exhibition') {
      label = `AI EXHIBITION · ROUND ${this.roundNumber}`;
    } else {
      label = `ROUND ${this.roundNumber}`;
    }

    const accent =
      this.ai.isBoss
        ? '#e458ff'
        : this.roundNumber === 3 || this.arcadeStage >= 3
          ? '#ffd147'
          : '#00f5ff';
    this.setBanner(label, accent, 1.2);
    this.audio.play('roundBell', 'arena', 0.78);
    if (this.ai.isBoss) {
      this.audio.play('bossPhase', 'ai', 0.72);
      this.audio.playAnnouncer('bossIntro', 0.92);
    } else if (this.roundNumber === 1) {
      this.audio.play('roarPlayer', 'player', 0.55);
      this.audio.playAnnouncer('round1', 0.92);
    } else if (this.roundNumber === 2) {
      this.audio.play('roarAI', 'ai', 0.65);
      this.audio.playAnnouncer('round2', 0.92);
    } else {
      this.audio.play('roarAI', 'ai', 0.65);
      this.audio.playAnnouncer('finalRound', 0.92);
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

  private stepStageMechanics(dt: number): void {
    if (this.mode !== 'training') {
      if (this.arenaTheme === 'storm-deck') {
        this.arenaHazardTimer -= dt;
        if (this.arenaHazardTimer <= 0) {
          this.arenaHazardTimer = 5.5;
          const pylonCount = Math.max(1, this.arena.getPylonCount());
          const idx = Math.floor(Math.random() * pylonCount);
          this.chargedPylons = [idx, (idx + Math.floor(pylonCount / 2)) % pylonCount];
          this.arena.setChargedPylons(this.chargedPylons);
          this.vfx.spawnCallout('PYLONS CHARGED', 0, 0.36, 0, '#48b8ff', 0.75);
          this.audio.play('shockStun', 'arena', 0.4);
        }
      } else if (this.arenaTheme === 'magma-caldera') {
        this.arenaHazardTimer -= dt;
        if (this.arenaHazardTimer <= 0) {
          this.arenaHazardTimer = 5.0;
          const maxR = Math.max(0.12, this.effectiveArenaRadius - 0.14);
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.sqrt(Math.random()) * maxR;
          this.hazards.push({
            id: this.nextArenaHazardId++,
            owner: 'arena',
            x: Math.cos(ang) * rad,
            z: Math.sin(ang) * rad,
            radius: 0.20,
            timer: 0,
            windup: 0.85,
            erupted: false,
            damage: 14,
            knockback: 1.5,
          });
        }
      } else if (this.arenaTheme === 'prism-nexus') {
        this.arenaHazardTimer -= dt;
        if (this.arenaHazardTimer <= 0) {
          this.arenaHazardTimer = 5.5;
          if (this.arenaOrbs.length < 2) {
            const maxR = Math.max(0.14, this.effectiveArenaRadius - 0.15);
            const ang = Math.random() * Math.PI * 2;
            const rad = 0.14 + Math.random() * Math.max(0.05, maxR - 0.14);
            const id = this.nextOrbId++;
            this.arenaOrbs.push({
              id,
              x: Math.cos(ang) * rad,
              z: Math.sin(ang) * rad,
              kind: id % 2 === 0 ? 'shield' : 'special',
              age: 0,
              ttl: 10,
            });
          }
        }
      }

      // Sudden Death shrinking laser ring
      const suddenDeath =
        this.roundNumber >= 3 ||
        this.roundTimeLeft <= 15 ||
        (this.ai.isBoss && this.ai.bossPhase === 2);
      if (suddenDeath) {
        this.effectiveArenaRadius = Math.max(0.38, this.effectiveArenaRadius - dt * 0.032);
        this.arena.setEffectiveRadius(this.effectiveArenaRadius);
      }
    }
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
    } else {
      if (this.arEntryGraceTimer > 0) {
        this.arEntryGraceTimer = Math.max(0, this.arEntryGraceTimer - rawDt);
      }
      if (!this.arSeenVisible && this.xrSession?.visibilityState === 'visible') {
        this.arSeenVisible = true;
      }
    }

    if (this.xrActive && this.pendingXRRecenterFrames > 0) {
      this.pendingXRRecenterFrames -= 1;
      if (this.pendingXRRecenterFrames === 0) {
        this.recenterArena();
        if (typeof window !== 'undefined') {
          window.focus?.();
        }
        this.focusGameplayCanvas();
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
      this.mode === 'versus',
    );
    this.inputDebugger.onPollFrame(
      rawDt,
      this.getDebugEngineState(),
      pollResult,
      this.xrSession,
    );
    this.p2GamepadConnected = pollResult.player2GamepadConnected;
    this.p2GamepadLabel = pollResult.player2GamepadLabel;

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
      if (pollResult.placeModeToggled && !this.pauseMenuOpen && !this.perkDraftActive) {
        this.togglePlacementMode();
      }
      if (this.mode === 'training' && this.phase === 'fighting' && !this.pauseMenuOpen) {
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
      } else if (this.phase === 'title') {
        this.callbacks.onMenuNav?.(pollResult);
        if (pollResult.startTapped) {
          this.startMatch();
        }
      } else if (this.perkDraftActive) {
        const count = Math.max(1, this.perkDraftChoices.length);
        if (pollResult.navLeft) {
          this.perkDraftIndex = (this.perkDraftIndex - 1 + count) % count;
          this.audio.play('uiMove', 'arena', 0.45);
          this.holoMenu.showPerkDraft(this.perkDraftChoices, this.perkDraftIndex, this.survivalWave);
          this.emitSnapshot();
        } else if (pollResult.navRight) {
          this.perkDraftIndex = (this.perkDraftIndex + 1) % count;
          this.audio.play('uiMove', 'arena', 0.45);
          this.holoMenu.showPerkDraft(this.perkDraftChoices, this.perkDraftIndex, this.survivalWave);
          this.emitSnapshot();
        } else if (pollResult.navConfirm) {
          this.selectSurvivalPerk(this.perkDraftIndex);
        }
      } else if (this.pauseMenuOpen) {
        const items = this.getPauseMenuItems();
        if (this.xrActive) {
          this.holoMenu.setDebugLine(this.inputManager.getCompactDebugLine());
        }
        if (pollResult.navUp) {
          this.pauseMenuIndex = (this.pauseMenuIndex - 1 + items.length) % items.length;
          this.audio.play('uiMove', 'arena', 0.45);
          this.syncHoloPauseMenu();
          this.emitSnapshot();
        } else if (pollResult.navDown) {
          this.pauseMenuIndex = (this.pauseMenuIndex + 1) % items.length;
          this.audio.play('uiMove', 'arena', 0.45);
          this.syncHoloPauseMenu();
          this.emitSnapshot();
        } else if (pollResult.navConfirm) {
          const item = items[this.pauseMenuIndex];
          if (item) this.executePauseMenuAction(item.id);
        } else if (pollResult.navBack || pollResult.pausePressed) {
          this.setPauseMenuOpen(false);
        }
      } else if (this.phase === 'match_end') {
        this.callbacks.onMenuNav?.(pollResult);
        if (pollResult.startTapped) {
          this.restartMatch();
        }
      } else {
        if (pollResult.pausePressed) {
          this.setPauseMenuOpen(true);
        } else {
          if (pollResult.recenterRequested) {
            this.recenterArena();
          }
          if (pollResult.restartRequested) {
            this.restartMatch();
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
      (this.mode === 'arcade' && this.arcadeStage >= 3) ||
      (this.ai.isBoss && this.ai.bossPhase === 2) ||
      this.effectiveArenaRadius < ARENA_RADIUS - 0.03 ||
      this.clashState.active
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
      this.holoMenu.update(rawDt);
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

    // Freeze fighter actions while placing arena, testing inputs, paused, or drafting perks
    const pauseFight =
      this.placement.isActive() ||
      this.controllerTesterOpen ||
      this.pauseMenuOpen ||
      this.perkDraftActive;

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
        this.audio.playAnnouncer('fight', 0.92);
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'fighting';
      }
    } else if (this.phase === 'fighting') {
      if (!pauseFight) {
        if (this.mode !== 'training') {
          this.roundTimeLeft = Math.max(0, this.roundTimeLeft - simDt);
          this.matchStats.elapsedSeconds += simDt;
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

        this.stepStageMechanics(simDt);

        const stageMult =
          this.mode === 'arcade'
            ? 0.90 + (this.arcadeStage - 1) * 0.14
            : this.mode === 'survival'
              ? 0.95 + Math.min(0.65, (this.survivalWave - 1) * 0.12)
              : this.mode === 'boss'
                ? 1.12
                : 1.0;

        const p1Input =
          this.mode === 'exhibition'
            ? this.aiBrainP1.think(this.player, this.ai, this.roundNumber, simDt, 1.0)
            : pollResult.fighterInput;

        const aiInput =
          this.mode === 'versus'
            ? pollResult.player2Input
            : this.mode === 'training'
              ? this.aiBrain.thinkTraining(this.ai, this.player, this.dojoStats.dummyBehavior, simDt)
              : this.aiBrain.think(this.ai, this.player, this.roundNumber, simDt, stageMult);

        const playerClashTap =
          this.mode === 'exhibition'
            ? this.aiBrainP1.thinkClashTap(simDt, this.roundNumber)
            : pollResult.clashTapP1;
        const aiClashTap =
          this.mode === 'versus'
            ? pollResult.clashTapP2
            : this.aiBrain.thinkClashTap(simDt, this.roundNumber);

        const result = stepCombat(
          this.player,
          this.ai,
          p1Input,
          aiInput,
          simDt,
          this.mode === 'training' ? 0.56 : this.aiBrain.getHeavyWindupForRound(this.roundNumber),
          true,
          {
            mode: this.mode,
            hazards: this.hazards,
            autoMeter: this.dojoStats.autoMeter,
            effectiveRadius: this.effectiveArenaRadius,
            chargedPylonAngles: this.chargedPylons.map((i) => this.arena.getPylonAngle(i)),
            arenaOrbs: this.arenaOrbs,
            clash: this.clashState,
            playerClashTap,
            aiClashTap,
          },
        );

        this.arena.setArenaOrbs(this.arenaOrbs);
        this.vfx.setClashBeam(
          this.clashState.active,
          this.player.x,
          this.player.z,
          this.ai.x,
          this.ai.z,
          this.clashState.balance,
        );

        if (result.hitStop > 0) {
          this.hitStopTimer = result.hitStop;
        }
        this.handleCombatEvents(result.events);

        if (this.player.comboCount > this.matchStats.maxCombo) {
          this.matchStats.maxCombo = this.player.comboCount;
        }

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
      if (!pauseFight) this.phaseTimer -= rawDt;
      const idleInput = createEmptyInput();
      const events: CombatEvent[] = [];
      this.player.update(simDt, idleInput, this.ai.x, this.ai.z, events, undefined, false);
      this.ai.update(simDt, idleInput, this.player.x, this.player.z, events, undefined, false);
      this.arena.setDangerZones([]);
      this.vfx.setClashBeam(false, 0, 0, 0, 0, 0);

      if (!pauseFight && this.phaseTimer <= 0) {
        if (this.mode === 'survival') {
          if (this.player.roundsWon >= 1) {
            this.player.roundsWon = 0;
            this.ai.roundsWon = 0;
            this.perkDraftActive = true;
            this.perkDraftChoices = pickRandomPerks(this.ownedPerks, 3);
            this.perkDraftIndex = 0;
            this.holoMenu.showPerkDraft(this.perkDraftChoices, 0, this.survivalWave);
            this.audio.play('uiConfirm', 'arena', 0.65);
            this.emitSnapshot();
          } else {
            this.phase = 'match_end';
            this.setBanner(`SURVIVAL OVER · WAVE ${this.survivalWave}`, '#ff5268', 999);
            this.audio.play('roarAI', 'ai', 0.85);
            this.finalizeMatch(false);
          }
        } else if (this.mode === 'boss') {
          const playerWon = this.player.roundsWon >= 1;
          this.phase = 'match_end';
          this.setBanner(
            playerWon ? 'APEX TITAN SLAIN!' : 'DEFEATED BY TITAN',
            playerWon ? MONSTER_ROSTER[this.playerMonsterKey].palette.hudPrimaryCss : '#e458ff',
            999,
          );
          this.audio.play(playerWon ? 'roarPlayer' : 'roarAI', playerWon ? 'player' : 'ai', 0.88);
          this.finalizeMatch(playerWon);
        } else if (this.mode === 'arcade') {
          const stageClearReq = this.arcadeStage === 4 ? 1 : ROUNDS_TO_WIN;
          if (this.player.roundsWon >= stageClearReq) {
            if (this.arcadeStage < 3) {
              this.arcadeStage += 1;
              this.aiMonsterKey = this.arcadeOpponents[this.arcadeStage - 1];
              this.ai.setMonster(this.aiMonsterKey);
              this.player.resetForMatch();
              this.ai.resetForMatch();
              this.swapMonsterRigs();
              this.roundNumber = 1;
              this.beginRoundIntro();
            } else if (this.arcadeStage === 3) {
              this.arcadeStage = 4;
              this.aiMonsterKey = 'chrono-titan';
              this.ai.setMonster('chrono-titan');
              this.player.resetForMatch();
              this.ai.resetForMatch();
              this.swapMonsterRigs();
              this.roundNumber = 1;
              this.beginRoundIntro();
            } else {
              this.phase = 'match_end';
              this.setBanner(
                'ARCADE CHAMPION!',
                MONSTER_ROSTER[this.playerMonsterKey].palette.hudPrimaryCss,
                999,
              );
              this.audio.play('roarPlayer', 'player', 0.9);
              this.finalizeMatch(true);
            }
          } else if (this.ai.roundsWon >= stageClearReq) {
            this.phase = 'match_end';
            this.setBanner('DEFEAT!', MONSTER_ROSTER[this.aiMonsterKey].palette.hudPrimaryCss, 999);
            this.audio.play('roarAI', 'ai', 0.85);
            this.finalizeMatch(false);
          } else {
            this.roundNumber += 1;
            this.beginRoundIntro();
          }
        } else if (this.player.roundsWon >= ROUNDS_TO_WIN) {
          this.phase = 'match_end';
          this.setBanner(
            'VICTORY!',
            MONSTER_ROSTER[this.playerMonsterKey].palette.hudPrimaryCss,
            999,
          );
          this.audio.play('roarPlayer', 'player', 0.85);
          this.finalizeMatch(true);
        } else if (this.ai.roundsWon >= ROUNDS_TO_WIN) {
          this.phase = 'match_end';
          this.setBanner('DEFEAT!', MONSTER_ROSTER[this.aiMonsterKey].palette.hudPrimaryCss, 999);
          this.audio.play('roarAI', 'ai', 0.85);
          this.finalizeMatch(false);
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
    this.arena.updateFighterPositions(
      this.player.x,
      this.player.z,
      this.player.config.palette.coreHex,
      this.ai.x,
      this.ai.z,
      this.ai.config.palette.coreHex,
    );
    this.arena.update(rawDt);
    this.vfx.update(rawDt);
    this.holoMenu.update(rawDt);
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
          const attacker = slot === 'player' ? this.player : this.ai;
          const palette = attacker.config.palette;
          const yaw = attacker.facingAngle - Math.PI / 2;
          const sx = attacker.x + attacker.getForwardX() * 0.08;
          const sz = attacker.z + attacker.getForwardZ() * 0.08;

          if (ev.kind === 'heavy') {
            this.audio.play('heavyWindup', slot, 0.72);
            this.vfx.spawnSlashArc(sx, 0.17, sz, yaw, -0.22, 1.32, palette.rimHex, palette.coreHex, 0.30, -1);
          } else if (ev.kind === 'launcher') {
            this.audio.play('heavyWindup', slot, 0.62);
            this.vfx.spawnSlashArc(sx, 0.18, sz, yaw, 1.15, 1.15, palette.rimHex, 0xffffff, 0.26, 1);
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
            if (ev.kind === 'light1') {
              this.vfx.spawnSlashArc(sx, 0.16, sz, yaw, 0.38, 0.95, palette.rimHex, palette.coreHex, 0.20, 1);
            } else if (ev.kind === 'light2') {
              this.vfx.spawnSlashArc(sx, 0.16, sz, yaw, -0.38, 1.0, palette.rimHex, palette.coreHex, 0.20, -1);
            } else {
              this.vfx.spawnSlashArc(sx, 0.17, sz, yaw, 0.08, 1.25, palette.rimHex, 0xffffff, 0.25, 1);
            }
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
          this.vfx.flashImpactLight(ev.x, 0.25, ev.z, color, 5.5, 0.34);
          this.vfx.spawnBloomFlare(ev.x, 0.22, ev.z, color, 0.65, 0.34);
          this.vfx.spawnCallout(config.specialName, ev.x, 0.40, ev.z, config.palette.hudPrimaryCss, 0.95);
          this.arena.triggerFloorRipple(ev.x, ev.z, color, 0.72);
          this.arena.spawnGroundCrack(ev.x, ev.z, color, 1.35);
          this.arena.triggerRecoil(ev.x, ev.z, 0.22);

          if (ev.monsterKey === 'aegis-golem') {
            this.vfx.spawnEnergyPillar(ev.x, ev.z, 0x28ff9c, 0.28, 0.55);
            this.vfx.spawnDamageNumber(12, ev.x, 0.30, ev.z, 'heal');
            this.audio.play('prismNova', ev.attacker, 0.92);
          } else if (ev.monsterKey === 'adam-mech') {
            this.vfx.spawnEnergyPillar(ev.x, ev.z, 0xffb824, 0.26, 0.58);
            this.vfx.spawnShockwave(ev.x, 0.04, ev.z, 0xff4838, 0.38, 3.8, 0.48);
            this.audio.play('special', ev.attacker, 0.88);
            this.audio.play('magmaErupt', ev.attacker, 0.72);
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
          } else if (ev.monsterKey === 'adam-mech') {
            this.vfx.spawnShockwave(ev.x, 0.04, ev.z, 0xffb824, 0.35, 3.2, 0.38);
            this.vfx.spawnSparks(ev.x, 0.2, ev.z, 0xff4838, 18, 2.2);
            this.arena.spawnGroundCrack(ev.x, ev.z, 0xffae24, 1.1);
          }
          break;
        }
        case 'hazard_erupt': {
          this.vfx.spawnEnergyPillar(ev.x, ev.z, 0xff5a24, ev.radius * 0.85, 0.52);
          this.vfx.spawnShockwave(ev.x, 0.03, ev.z, 0xff9b28, 0.25, ev.radius * 8.5, 0.40);
          this.vfx.spawnSparks(ev.x, 0.18, ev.z, 0xff7b00, 16, 2.2);
          this.vfx.flashImpactLight(ev.x, 0.2, ev.z, 0xff7b28, 4.8, 0.28);
          this.vfx.spawnBloomFlare(ev.x, 0.18, ev.z, 0xff9b28, 0.52, 0.28);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xff7b28, 0.56);
          this.arena.spawnGroundCrack(ev.x, ev.z, 0xff7b28, 0.95);
          this.arena.triggerRecoil(ev.x, ev.z, 0.16);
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
        case 'dash_cancel': {
          this.audio.play('dash', ev.fighter, 0.62);
          this.vfx.spawnShockwave(ev.x, 0.05, ev.z, 0x56ffc0, 0.28, 1.65, 0.24);
          this.vfx.spawnCallout('DASH CANCEL', ev.x, 0.36, ev.z, '#56ffc0', 0.55);
          break;
        }
        case 'clash_start': {
          this.vfx.spawnSparks(ev.x, 0.2, ev.z, 0xffe44d, 26, 2.5);
          this.vfx.spawnShockwave(ev.x, 0.18, ev.z, 0xffe44d, 0.3, 3.2, 0.42, Math.PI * 0.4);
          this.vfx.flashImpactLight(ev.x, 0.24, ev.z, 0xffe44d, 5.5, 0.32);
          this.vfx.spawnBloomFlare(ev.x, 0.22, ev.z, 0xffe44d, 0.62, 0.30);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xffe44d, 0.68);
          this.vfx.spawnCallout('CLASH!', ev.x, 0.44, ev.z, '#ffe44d', 0.95);
          this.setBanner('SPARK CLASH! MASH!', '#ffe44d', 1.15);
          this.audio.play('clashLock', 'arena', 0.95);
          this.audio.playAnnouncer('clash', 0.9);
          this.arena.triggerRecoil(0, 1, 0.22);
          this.inputManager.rumble(0.85, 0.85, 210);
          break;
        }
        case 'clash_resolve': {
          if (ev.winner === 'player') {
            this.matchStats.clashesWon += 1;
          }
          const wColor = (ev.winner === 'player' ? this.player : this.ai).config.palette.rimHex;
          this.vfx.setClashBeam(false, 0, 0, 0, 0, 0);
          this.vfx.spawnSparks(ev.x, 0.2, ev.z, wColor, 26, 2.6);
          this.vfx.spawnShockwave(ev.x, 0.08, ev.z, wColor, 0.35, 3.8, 0.48);
          this.vfx.flashImpactLight(ev.x, 0.24, ev.z, wColor, 6.0, 0.35);
          this.vfx.spawnBloomFlare(ev.x, 0.22, ev.z, 0xffffff, 0.68, 0.34);
          this.arena.triggerFloorRipple(ev.x, ev.z, wColor, 0.74);
          this.vfx.spawnCallout('CLASH WIN!', ev.x, 0.44, ev.z, '#ffffff', 0.95);
          this.arena.spawnGroundCrack(ev.x, ev.z, wColor, 1.2);
          this.arena.triggerRecoil(ev.winner === 'player' ? 1 : -1, 0, 0.26);
          this.audio.play('clashWin', ev.winner, 0.95);
          this.inputManager.rumble(0.95, 0.75, 220);
          break;
        }
        case 'shock_pylon': {
          this.vfx.spawnSparks(ev.x, 0.16, ev.z, 0x48b8ff, 18, 2.2);
          this.vfx.spawnShockwave(ev.x, 0.14, ev.z, 0xffe44d, 0.24, 1.9, 0.3, Math.PI * 0.4);
          this.vfx.spawnCallout('SHOCKED!', ev.x, 0.40, ev.z, '#48b8ff', 0.75);
          this.arena.triggerBoundaryFlash(ev.angle);
          this.audio.play('shockStun', ev.fighter, 0.9);
          this.inputManager.rumble(0.75, 0.55, 160);
          break;
        }
        case 'orb_pickup': {
          const orbColor = ev.kind === 'shield' ? 0x28ff9c : 0xe458ff;
          this.vfx.spawnShockwave(ev.x, 0.12, ev.z, orbColor, 0.25, 1.8, 0.32);
          this.vfx.spawnCallout(
            ev.kind === 'shield' ? '+SHIELD HP' : '+35 SPECIAL',
            ev.x,
            0.38,
            ev.z,
            ev.kind === 'shield' ? '#28ff9c' : '#e458ff',
            0.75,
          );
          this.audio.play('orbPickup', ev.fighter, 0.78);
          break;
        }
        case 'chain_lightning': {
          this.vfx.spawnSparks(ev.x, 0.2, ev.z, 0x00f5ff, 14, 2.2);
          this.vfx.spawnCallout('CHAIN +7', ev.x, 0.44, ev.z, '#00f5ff', 0.65);
          this.audio.play('shockStun', ev.defender, 0.65);
          break;
        }
        case 'boss_armor_break': {
          this.vfx.spawnSparks(ev.x, 0.24, ev.z, 0xffd94a, 28, 2.6);
          this.vfx.spawnShockwave(ev.x, 0.18, ev.z, 0xffd94a, 0.4, 3.6, 0.48);
          this.vfx.flashImpactLight(ev.x, 0.28, ev.z, 0xffd94a, 6.0, 0.36);
          this.vfx.spawnBloomFlare(ev.x, 0.26, ev.z, 0xffd94a, 0.70, 0.34);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xffd94a, 0.75);
          this.vfx.spawnCallout('ARMOR BREAK!', ev.x, 0.48, ev.z, '#ffd94a', 1.15);
          this.setBanner('CORE ARMOR SHATTERED!', '#ffd94a', 1.15);
          this.arena.triggerRecoil(ev.x, ev.z, 0.26);
          this.audio.play('guardBreak', ev.fighter, 0.96);
          this.inputManager.rumble(1.0, 0.85, 250);
          break;
        }
        case 'boss_phase2': {
          this.vfx.spawnEnergyPillar(ev.x, ev.z, 0xe458ff, 0.34, 0.68);
          this.vfx.spawnShockwave(ev.x, 0.05, ev.z, 0xffd94a, 0.4, 4.8, 0.62);
          this.vfx.flashImpactLight(ev.x, 0.32, ev.z, 0xe458ff, 6.5, 0.42);
          this.vfx.spawnBloomFlare(ev.x, 0.28, ev.z, 0xe458ff, 0.78, 0.38);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xe458ff, 0.85);
          this.vfx.spawnCallout('PHASE 2 ENRAGE!', ev.x, 0.50, ev.z, '#e458ff', 1.3);
          this.setBanner('TITAN PHASE 2 · RING SHRINKING!', '#e458ff', 1.6);
          const phase2Quote = getBossPhase2Quote(this.aiMonsterKey);
          if (phase2Quote) {
            this.callbacks.onNotice?.(`${MONSTER_ROSTER[this.aiMonsterKey].name}: "${phase2Quote}"`);
          }
          this.audio.play('bossPhase', ev.fighter, 0.98);
          this.audio.playAnnouncer('bossIntro', 0.92);
          this.inputManager.rumble(1.0, 0.9, 300);
          break;
        }
        case 'hit': {
          if (ev.attacker === 'player') {
            this.matchStats.damageDealt += ev.damage;
            this.matchStats.hitsLanded += 1;
            if (ev.counter) this.matchStats.counterHits += 1;
            if (ev.kind === 'heavy' || ev.kind === 'launcher') {
              this.dojoStats.checklist.heavyHit = true;
            }
          } else {
            this.matchStats.damageTaken += ev.damage;
          }

          const attackerColor = (ev.attacker === 'player' ? this.player : this.ai).config.palette.rimHex;
          const isBig = ev.heavy || ev.kind === 'launcher' || ev.kind === 'special';
          const fxColor = ev.counter ? 0xffe44d : attackerColor;
          this.vfx.spawnSparks(
            ev.x,
            ev.y,
            ev.z,
            fxColor,
            isBig ? 18 : 10,
            isBig ? 2.1 : 1.45,
          );
          this.vfx.spawnShockwave(
            ev.x,
            ev.y,
            ev.z,
            ev.counter ? 0xffe44d : isBig ? 0xffffff : attackerColor,
            0.25,
            isBig ? 2.3 : 1.35,
            isBig ? 0.34 : 0.22,
            Math.PI * 0.42,
          );
          this.vfx.flashImpactLight(ev.x, ev.y, ev.z, fxColor, isBig ? 4.8 : 2.6, isBig ? 0.24 : 0.14);
          this.vfx.spawnBloomFlare(ev.x, ev.y, ev.z, fxColor, isBig ? 0.50 : 0.28, isBig ? 0.24 : 0.15);
          if (isBig || ev.counter) {
            this.arena.triggerFloorRipple(ev.x, ev.z, fxColor, 0.56);
          }
          this.vfx.spawnDamageNumber(
            ev.damage,
            ev.x,
            ev.y,
            ev.z,
            ev.defender === 'player' ? 'enemy' : isBig || ev.counter ? 'heavy' : 'normal',
          );
          if (ev.counter) {
            this.vfx.spawnCallout('COUNTER!', ev.x, 0.42, ev.z, '#ffe44d', 0.72);
            this.audio.play('counterHit', ev.defender, 0.92);
            this.arena.triggerRecoil(ev.attacker === 'player' ? 1 : -1, 0, 0.16);
          } else {
            this.audio.play(isBig ? 'heavySlam' : 'lightHit', ev.defender, isBig ? 0.92 : 0.78);
          }
          if (isBig) {
            this.arena.spawnGroundCrack(ev.x, ev.z, attackerColor, ev.kind === 'special' ? 1.15 : 0.85);
            this.arena.triggerRecoil(ev.attacker === 'player' ? 1 : -1, ev.z * 0.3, 0.18);
          }
          this.inputManager.rumble(
            isBig ? 0.85 : 0.35,
            isBig ? 0.55 : 0.28,
            isBig ? 140 : 65,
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
            this.matchStats.parries += 1;
            this.dojoStats.parryStreak += 1;
            this.dojoStats.checklist.parry = true;
          }
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 0xffe84d, 22, 2.25);
          this.vfx.spawnShockwave(ev.x, ev.y, ev.z, 0xfff59d, 0.35, 3.0, 0.40, Math.PI * 0.45);
          this.vfx.flashImpactLight(ev.x, ev.y, ev.z, 0xffe84d, 5.2, 0.28);
          this.vfx.spawnBloomFlare(ev.x, ev.y, ev.z, 0xfff59d, 0.58, 0.28);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xffe84d, 0.58);
          this.vfx.spawnCallout('PERFECT PARRY!', ev.x, 0.40, ev.z, '#ffe84d', 1.0);
          this.setBanner('PERFECT PARRY!', '#ffe84d', 0.95);
          this.audio.play('parry', ev.defender, 0.94);
          this.audio.playAnnouncer('parry', 0.9);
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
          if (ev.attacker === 'player') {
            this.matchStats.guardBreaks += 1;
            this.dojoStats.checklist.guardBreak = true;
          }
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 0xff5a36, 20, 2.2);
          this.vfx.spawnShockwave(ev.x, ev.y, ev.z, 0xff7038, 0.35, 2.9, 0.38, Math.PI * 0.3);
          this.vfx.flashImpactLight(ev.x, ev.y, ev.z, 0xff5a36, 5.0, 0.28);
          this.vfx.spawnBloomFlare(ev.x, ev.y, ev.z, 0xff7038, 0.56, 0.28);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xff5a36, 0.62);
          this.vfx.spawnCallout('GUARD BREAK!', ev.x, 0.40, ev.z, '#ff6a38', 1.05);
          this.setBanner('GUARD BREAK!', '#ff6a38', 0.95);
          this.arena.triggerRecoil(ev.attacker === 'player' ? 1 : -1, 0, 0.2);
          this.audio.play('guardBreak', ev.defender, 0.92);
          this.audio.playAnnouncer('guardBreak', 0.9);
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
          if (ev.attacker === 'player') {
            this.matchStats.wallSplats += 1;
            this.dojoStats.checklist.wallSplat = true;
          }
          this.arena.triggerWallSplatArc(ev.angle);
          this.vfx.spawnSparks(ev.x, 0.16, ev.z, 0xffe44d, 18, 2.2);
          this.vfx.spawnShockwave(ev.x, 0.16, ev.z, 0xffe44d, 0.28, 2.2, 0.32, Math.PI * 0.5);
          this.vfx.spawnCallout('WALL SPLAT!', ev.x * 0.72, 0.42, ev.z * 0.72, '#ffe44d', 0.9);
          this.arena.triggerRecoil(ev.x, ev.z, 0.18);
          this.audio.play('wallSplat', ev.defender, 0.90);
          this.inputManager.rumble(0.8, 0.65, 160);
          break;
        }
        case 'overdrive': {
          const fColor = (ev.fighter === 'player' ? this.player : this.ai).config.palette.hudPrimaryCss;
          this.vfx.spawnEnergyPillar(ev.x, ev.z, 0xffe44d, 0.22, 0.56);
          this.vfx.flashImpactLight(ev.x, 0.24, ev.z, 0xffe44d, 5.2, 0.30);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xffe44d, 0.66);
          this.vfx.spawnCallout('OVERDRIVE!', ev.x, 0.44, ev.z, '#ffe44d', 1.15);
          this.setBanner('OVERDRIVE!', fColor, 1.0);
          this.audio.play('overdrive', ev.fighter, 0.90);
          this.audio.playAnnouncer('overdrive', 0.9);
          this.inputManager.rumble(0.7, 0.85, 180);
          break;
        }
        case 'ko': {
          this.koSlowMoTimer = 0.85;
          const isDecisiveKO =
            this.mode === 'boss' ||
            this.mode === 'survival' ||
            (this.mode === 'arcade' && this.arcadeStage === 4) ||
            (ev.winner === 'player'
              ? this.player.roundsWon + 1 >= ROUNDS_TO_WIN
              : this.ai.roundsWon + 1 >= ROUNDS_TO_WIN);

          const winner = ev.winner === 'player' ? this.player : this.ai;
          const loser = ev.loser === 'player' ? this.player : this.ai;
          const loserRig = ev.loser === 'player' ? this.playerRig : this.aiRig;

          this.vfx.spawnSparks(ev.x, 0.2, ev.z, 0xffffff, 28, 2.6);
          this.vfx.spawnShockwave(ev.x, 0.04, ev.z, 0xffdf4d, 0.4, 4.6, 0.65);
          this.vfx.flashImpactLight(ev.x, 0.28, ev.z, 0xffffff, 6.8, 0.44);
          this.vfx.spawnBloomFlare(ev.x, 0.26, ev.z, 0xffe44d, 0.85, 0.40);
          this.arena.triggerFloorRipple(ev.x, ev.z, 0xffdf4d, 0.90);
          this.vfx.spawnCallout('K.O.!', ev.x, 0.44, ev.z, '#ffe44d', 1.4);
          this.arena.spawnGroundCrack(ev.x, ev.z, loser.config.palette.rimHex, 1.4);
          this.arena.triggerRecoil(ev.x, ev.z, 0.28);

          if (isDecisiveKO) {
            this.vfx.spawnHoloShatter(
              loser.x,
              loser.z,
              loser.config.palette.coreHex,
              loser.config.palette.rimHex,
            );
            loserRig.setShattered(true);
            this.vfx.setVictorySpotlight(true, winner.x, winner.z, winner.config.palette.rimHex);
            this.audio.play('shatterKO', ev.loser, 0.92);
            this.audio.playAnnouncer('victory', 0.94);
          } else {
            this.audio.play('ko', ev.loser, 0.98);
            this.audio.playAnnouncer('ko', 0.94);
          }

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

  private finalizeMatch(playerWon: boolean): void {
    this.matchStats.won = playerWon;
    this.matchStats.waveReached = this.survivalWave;
    this.lastMatchGrade = computeMatchGrade(this.matchStats);
    const updated = applyMatchToRecords(this.records, this.matchStats, this.dojoStats.parryStreak);
    this.records = updated.records;
    this.newRecordBadges = updated.newRecords;
    savePlayerRecords(this.records);
    this.emitSnapshot();
  }

  private emitSnapshot(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  public getHasDomOverlay(): boolean {
    return this.hasDomOverlay;
  }
}
