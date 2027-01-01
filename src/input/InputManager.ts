import * as THREE from 'three';
import {
  DEFAULT_GAMEPAD_BINDINGS,
  GAMEPAD_DEADZONE,
  INPUT_BUFFER_TIME,
  createEmptyInput,
} from '../game/types';
import type {
  FighterInput,
  GamepadBindings,
  GamepadButtonReading,
  GamepadDeviceInfo,
  GamepadDiagnosticsSnapshot,
  HudInputTelemetry,
  RawKeyEventInfo,
  RemappableAction,
  XRInputSourceInfo,
} from '../game/types';
import { WebHidGamepadManager } from './WebHidGamepad';
import type { WebHidDebugState, WebHidStatus } from './WebHidGamepad';
import { RemoteGamepadBridgeClient } from './RemoteGamepadBridge';
import type {
  RemoteBridgeDebugState,
  RemoteBridgeState,
} from './RemoteGamepadBridge';

interface LegacyNavigator extends Navigator {
  webkitGetGamepads?: () => ArrayLike<Gamepad | null>;
}

interface GamepadCandidate {
  key: string;
  source: 'gamepad' | 'xr';
  index: number;
  id: string;
  gamepad: Gamepad;
}

interface CollectedInputs {
  candidates: GamepadCandidate[];
  xrInputSources: XRInputSourceInfo[];
  isSecureContext: boolean;
  gamepadApiAvailable: boolean;
  rawSlotCount: number;
}

export interface InputCandidateDebugInfo {
  key: string;
  source: 'gamepad' | 'xr';
  index: number;
  id: string;
  mapping: string;
  connected: boolean;
  timestamp: number;
  axes: number[];
  pressedButtons: number[];
  nonZeroButtons: Array<{ index: number; value: number }>;
  score: number;
  isSuspect: boolean;
  restAxes: number[];
  verifiedRestButtonsCount: number;
  active: boolean;
}

export interface InputRawXrSourceDebugInfo {
  index: number;
  handedness: string;
  targetRayMode: string;
  profiles: string[];
  hasHand: boolean;
  hasGamepad: boolean;
  acceptedByFilter: boolean;
  mapping: string;
  id: string;
  timestamp: number;
  axes: number[];
  pressedButtons: number[];
}

export interface InputKeyEventDebugInfo {
  type: 'keydown' | 'keyup';
  key: string;
  code: string;
  keyCode: number;
  repeat: boolean;
  isTrusted: boolean;
  normalizedCode: string;
  androidAction: string | null;
}

export interface InputDebugSnapshot {
  rawSlotCount: number;
  candidates: InputCandidateDebugInfo[];
  rawXrSources: InputRawXrSourceDebugInfo[];
  activeKey: string | null;
  activeSource: 'none' | 'gamepad' | 'xr';
  pinnedDeviceKey: string | null;
  decodedDpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  leftStickRaw: DeadzoneVec2;
  leftStickOut: DeadzoneVec2;
  compactDebugLine: string;
  webHid: WebHidDebugState;
  remoteBridge: RemoteBridgeDebugState;
}

export interface InputDebugObserver {
  onKeyEvent?: (ev: InputKeyEventDebugInfo) => void;
  onGamepadEvent?: (type: 'gamepadconnected' | 'gamepaddisconnected', gp: Gamepad) => void;
  onWindowBlur?: () => void;
  onHidEvent?: (event: string, detail?: unknown) => void;
  onBridgeEvent?: (event: string, detail?: unknown) => void;
}

type AndroidGamepadKeyAction = 'light' | 'dash' | 'heavy' | 'special' | 'block' | 'start' | 'recenter';

const KNOWN_GAMEPAD_ID_RE =
  /xbox|dualsense|dualshock|playstation|wireless controller|game\s*controller|vendor:\s*3537|8bitdo|pro controller|gamepad|joystick|backbone|razer|kishi|gamesir|stadia|luna|nintendo|switch|joy-con|ipega|mocute|steelseries|logitech/i;

const STRICT_SENSOR_ID_RE =
  /\b(gpio|gpio-keys|accelerometer|gyro|gyroscope|magnetometer|imu|compass|hid-sensor|light\s*sensor|proximity|ambient|power\s*button|volume\s*key)\b/i;

const SUSPECT_COMPOSITE_ID_RE =
  /\b(xreal|nreal|rokid|viture|rayneo|uinput|virtual|keyboard|mouse|trackpad|touchpad|consumer\s*control|system\s*control|media\s*control|headset|audio)\b/i;

const HMD_HOST_ID_RE = /\b(xreal|nreal|rokid|viture|rayneo|headset)\b/i;

const NON_CONTROLLER_XR_PROFILE_RE =
  /\bhand\b|pinch|grasp|transient|touchscreen|viewer|head|fixed-point/i;
const GAMEPAD_XR_PROFILE_RE =
  /gamepad|xbox|dualsense|dualshock|playstation|8bitdo|joystick|pro-controller|joy-con/i;
const TRACKED_CONTROLLER_XR_PROFILE_RE =
  /thumbstick|touchpad|gamepad|xbox|dualsense|dualshock|playstation|8bitdo|joystick|controller/i;

const AXIS_DELTA_ACTIVITY_THRESHOLD = 0.14;
const BINDINGS_STORAGE_KEY = 'aura-arena-bindings-v1';

export function isPhysicalXRController(src: XRInputSource): boolean {
  const gp = src?.gamepad;
  if (!gp) return false;
  if (src.targetRayMode === 'transient-pointer') return false;
  if ('hand' in src && Boolean((src as { hand?: unknown }).hand)) return false;

  const profiles = src.profiles ?? [];
  if (profiles.some((p) => NON_CONTROLLER_XR_PROFILE_RE.test(p))) return false;
  if (gp.axes.length < 2 || gp.buttons.length < 4) return false;

  if (src.targetRayMode === 'tracked-pointer') {
    if (profiles.length === 0) {
      return gp.axes.length >= 4 && gp.buttons.length >= 4;
    }
    return profiles.some((p) => TRACKED_CONTROLLER_XR_PROFILE_RE.test(p));
  }

  return (
    profiles.some((p) => GAMEPAD_XR_PROFILE_RE.test(p)) ||
    (gp.axes.length >= 2 && gp.buttons.length >= 8)
  );
}

function loadStoredBindings(): GamepadBindings {
  const base: GamepadBindings = { ...DEFAULT_GAMEPAD_BINDINGS };
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(BINDINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<RemappableAction, unknown>>;
        for (const k of Object.keys(DEFAULT_GAMEPAD_BINDINGS) as RemappableAction[]) {
          const val = parsed[k];
          if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 31) {
            base[k] = val;
          }
        }
      }
    }
  } catch {
    // Ignore storage access errors in private/headless contexts
  }
  return base;
}

function saveStoredBindings(bindings: GamepadBindings): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BINDINGS_STORAGE_KEY, JSON.stringify(bindings));
    }
  } catch {
    // Ignore storage errors
  }
}

export interface DeadzoneVec2 {
  x: number;
  y: number;
}

export function applyRadialDeadzone(
  x: number,
  y: number,
  deadzone: number = GAMEPAD_DEADZONE,
): DeadzoneVec2 {
  const mag = Math.hypot(x, y);
  if (mag < deadzone || mag === 0) {
    return { x: 0, y: 0 };
  }
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const nx = x / mag;
  const ny = y / mag;
  return { x: nx * scaled, y: ny * scaled };
}

export interface TriggeredInputItem {
  label: string;
  source: 'gamepad' | 'keyboard';
  accent: string;
}

export interface InputPollResult {
  fighterInput: FighterInput;
  player2Input: FighterInput;
  player2GamepadConnected: boolean;
  player2GamepadLabel: string;
  recenterRequested: boolean;
  restartRequested: boolean;
  startTapped: boolean;
  pausePressed: boolean;
  navUp: boolean;
  navDown: boolean;
  navLeft: boolean;
  navRight: boolean;
  navConfirm: boolean;
  navBack: boolean;
  clashTapP1: boolean;
  clashTapP2: boolean;
  muteToggled: boolean;
  musicMuteToggled: boolean;
  placeModeToggled: boolean;
  dummyCyclePressed: boolean;
  opponentCyclePressed: boolean;
  autoMeterTogglePressed: boolean;
  practiceResetPosPressed: boolean;
  testerTogglePressed: boolean;
  scaleDelta: number;
  yawDelta: number;
  confirmPressed: boolean;
  cancelPressed: boolean;
  triggeredInputs: TriggeredInputItem[];
  gamepadConnected: boolean;
  gamepadLabel: string;
}

interface GamepadButtonSnapshot {
  light: boolean;
  heavy: boolean;
  dash: boolean;
  block: boolean;
  specialR1: boolean;
  specialY: boolean;
  select: boolean;
  start: boolean;
  l3: boolean;
}

const DEADZONE_STORAGE_KEY = 'aura-arena-deadzone';
const MIN_DEADZONE = 0.05;
const MAX_DEADZONE = 0.35;

const TRACKED_KEY_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['KeyW', 'W'],
  ['KeyA', 'A'],
  ['KeyS', 'S'],
  ['KeyD', 'D'],
  ['ArrowUp', '↑'],
  ['ArrowDown', '↓'],
  ['ArrowLeft', '←'],
  ['ArrowRight', '→'],
  ['KeyJ', 'J'],
  ['KeyK', 'K'],
  ['KeyL', 'L'],
  ['Space', 'SPACE'],
  ['KeyU', 'U'],
  ['KeyP', 'P'],
  ['KeyR', 'R'],
  ['KeyN', 'N'],
  ['KeyM', 'M'],
  ['KeyC', 'C'],
  ['KeyO', 'O'],
  ['KeyI', 'I'],
  ['KeyT', 'T'],
  ['Backspace', 'BKSP'],
];

const GP_TELEMETRY_LABELS: ReadonlyArray<readonly [number, string]> = [
  [0, 'A:LIGHT'],
  [1, 'B:DASH'],
  [2, 'X:HEAVY'],
  [3, 'Y:SPEC'],
  [4, 'L1:BLK'],
  [5, 'R1:SPEC'],
  [6, 'L2'],
  [7, 'R2'],
  [8, 'SEL'],
  [9, 'START'],
  [10, 'L3'],
  [11, 'R3'],
  [12, '↑'],
  [13, '↓'],
  [14, '←'],
  [15, '→'],
];

function clampDeadzone(val: number): number {
  if (!Number.isFinite(val)) return GAMEPAD_DEADZONE;
  return Math.max(MIN_DEADZONE, Math.min(MAX_DEADZONE, Math.round(val * 100) / 100));
}

function loadStoredDeadzone(): number {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DEADZONE_STORAGE_KEY);
      if (raw !== null) {
        return clampDeadzone(Number(raw));
      }
    }
  } catch {
    // Ignore storage access errors in private/headless contexts
  }
  return GAMEPAD_DEADZONE;
}

export class InputManager {
  private readonly keysDown: Set<string> = new Set();
  private readonly prevButtons: GamepadButtonSnapshot = {
    light: false,
    heavy: false,
    dash: false,
    block: false,
    specialR1: false,
    specialY: false,
    select: false,
    start: false,
    l3: false,
  };

  private deadzone = loadStoredDeadzone();
  private bindings: GamepadBindings = loadStoredBindings();

  private readonly prevButtonsP2: GamepadButtonSnapshot = {
    light: false,
    heavy: false,
    dash: false,
    block: false,
    specialR1: false,
    specialY: false,
    select: false,
    start: false,
    l3: false,
  };

  private keyLightQueued = false;
  private keyHeavyQueued = false;
  private keyDashQueued = false;
  private keyBlockJustPressed = false;
  private keySpecialQueued = false;
  private keyRecenterQueued = false;
  private keyEnterQueued = false;
  private keyStartQueued = false;
  private keyEscapeQueued = false;
  private keyMuteQueued = false;
  private keyMusicMuteQueued = false;
  private keyPlaceQueued = false;
  private keyDummyCycleQueued = false;
  private keyOpponentCycleQueued = false;
  private keyAutoMeterToggleQueued = false;
  private keyPracticeResetPosQueued = false;
  private keyTesterToggleQueued = false;
  private keyScaleDownQueued = false;
  private keyScaleUpQueued = false;

  // Player 2 keyboard fallback queues (used only when enablePlayer2 === true)
  private p2KeyLightQueued = false;
  private p2KeyHeavyQueued = false;
  private p2KeyDashQueued = false;
  private p2KeyBlockJustPressed = false;
  private p2KeySpecialQueued = false;

  // Edge-triggered menu nav repeat tracker
  private prevNavX = 0;
  private prevNavY = 0;
  private navRepeatTimer = 0;

  private lightBufferTimer = 0;
  private heavyBufferTimer = 0;
  private dashBufferTimer = 0;
  private specialBufferTimer = 0;

  private p2LightBufferTimer = 0;
  private p2HeavyBufferTimer = 0;
  private p2DashBufferTimer = 0;
  private p2SpecialBufferTimer = 0;

  private startHoldTimer = 0;
  private startHoldTriggered = false;
  private selectHoldTimer = 0;
  private selectHoldTriggered = false;

  private activeGamepadIndex: number | null = null;
  private activeSource: 'none' | 'gamepad' | 'xr' = 'none';
  private preferredDeviceKey: string | null = null;
  private lastActiveDeviceKey: string | null = null;
  private lastActiveGamepad: Gamepad | null = null;
  private gamepadLabel = 'No Gamepad';
  private gamepadConnected = false;

  private p2GamepadConnected = false;
  private p2GamepadLabel = 'No P2 Pad';

  private connectedEventCount = 0;
  private lastDebugLine = 'SRC:none | AX:0.0,0.0 | DP:- | BTN:- | KEY:-';
  private currentXRSession: XRSession | null = null;
  private androidCancelQueued = false;
  private readonly eventGamepads = new Map<number, Gamepad>();
  private readonly prevAxesByKey = new Map<string, number[]>();
  private readonly restAxesByKey = new Map<string, number[]>();
  private readonly verifiedRestButtonsByKey = new Map<string, Set<number>>();
  private lastKeyEvent: RawKeyEventInfo | null = null;
  private androidBlockHeld = false;
  private readonly androidActionPulseTimers: Record<AndroidGamepadKeyAction, number> = {
    light: 0,
    dash: 0,
    heavy: 0,
    special: 0,
    block: 0,
    start: 0,
    recenter: 0,
  };
  private prevMoveActive = false;
  private readonly dpadUnpolledKeyDowns = new Set<'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'>();
  private readonly dpadKeyPulseTimers: Record<'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight', number> = {
    ArrowUp: 0,
    ArrowDown: 0,
    ArrowLeft: 0,
    ArrowRight: 0,
  };

  private lastDiagnostics: GamepadDiagnosticsSnapshot = this.buildEmptyDiagnostics();
  private debugObserver: InputDebugObserver | null = null;
  private readonly webHid: WebHidGamepadManager;
  private readonly remoteBridge: RemoteGamepadBridgeClient;

  private readonly camForward = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly arenaInvQuat = new THREE.Quaternion();
  private readonly localForward = new THREE.Vector3();
  private readonly localRight = new THREE.Vector3();

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onGamepadConnectedBound: (e: GamepadEvent) => void;
  private readonly onGamepadDisconnectedBound: (e: GamepadEvent) => void;

  constructor() {
    this.webHid = new WebHidGamepadManager((event, detail) => {
      this.debugObserver?.onHidEvent?.(event, detail);
    });
    this.remoteBridge = new RemoteGamepadBridgeClient((event, detail) => {
      this.debugObserver?.onBridgeEvent?.(event, detail);
    });
    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onKeyUpBound = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.onBlurBound = () => {
      this.clearKeyboardState();
      this.debugObserver?.onWindowBlur?.();
    };
    this.onGamepadConnectedBound = (e: GamepadEvent) => {
      if (!e.gamepad) return;
      this.connectedEventCount += 1;
      this.eventGamepads.set(e.gamepad.index, e.gamepad);
      if (this.preferredDeviceKey === null) {
        this.lastActiveDeviceKey = `gp:${e.gamepad.index}`;
      }
      this.debugObserver?.onGamepadEvent?.('gamepadconnected', e.gamepad);
    };
    this.onGamepadDisconnectedBound = (e: GamepadEvent) => {
      if (!e.gamepad) return;
      const key = `gp:${e.gamepad.index}`;
      this.eventGamepads.delete(e.gamepad.index);
      this.prevAxesByKey.delete(key);
      this.restAxesByKey.delete(key);
      this.verifiedRestButtonsByKey.delete(key);
      if (this.preferredDeviceKey === key) {
        this.preferredDeviceKey = null;
      }
      if (this.lastActiveDeviceKey === key) {
        this.lastActiveDeviceKey = null;
      }
      this.debugObserver?.onGamepadEvent?.('gamepaddisconnected', e.gamepad);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound, { capture: true, passive: false });
      window.addEventListener('keyup', this.onKeyUpBound, { capture: true });
      window.addEventListener('blur', this.onBlurBound);
      window.addEventListener('gamepadconnected', this.onGamepadConnectedBound);
      window.addEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    }
    if (typeof navigator !== 'undefined') {
      void this.webHid.tryAutoReconnect();
    }
  }

  public setDebugObserver(observer: InputDebugObserver | null): void {
    this.debugObserver = observer;
  }

  public requestWebHidDevice(): Promise<WebHidStatus> {
    return this.webHid.requestDevice();
  }

  public getWebHidStatus(): WebHidStatus {
    return this.webHid.getStatus();
  }

  public reconnectWebHid(): Promise<number> {
    return this.webHid.tryAutoReconnect();
  }

  public getRemoteBridgeState(nowMs?: number): RemoteBridgeState {
    return this.remoteBridge.getState(nowMs);
  }

  public injectRemoteBridgePayload(payload: unknown, nowMs?: number): boolean {
    return this.remoteBridge.injectPayload(payload, nowMs);
  }

  public dispose(): void {
    this.webHid.dispose();
    this.remoteBridge.dispose();
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound, true);
      window.removeEventListener('keyup', this.onKeyUpBound, true);
      window.removeEventListener('blur', this.onBlurBound);
      window.removeEventListener('gamepadconnected', this.onGamepadConnectedBound);
      window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    }
  }

  public getDeadzone(): number {
    return this.deadzone;
  }

  public setDeadzone(value: number): number {
    this.deadzone = clampDeadzone(value);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(DEADZONE_STORAGE_KEY, String(this.deadzone));
      }
    } catch {
      // Ignore storage failures
    }
    this.lastDiagnostics.deadzone = this.deadzone;
    return this.deadzone;
  }

  public getBindings(): GamepadBindings {
    return { ...this.bindings };
  }

  public setBinding(action: RemappableAction, buttonIndex: number): GamepadBindings {
    if (Number.isInteger(buttonIndex) && buttonIndex >= 0 && buttonIndex <= 31) {
      this.bindings[action] = buttonIndex;
      saveStoredBindings(this.bindings);
    }
    return { ...this.bindings };
  }

  public resetBindings(): GamepadBindings {
    this.bindings = { ...DEFAULT_GAMEPAD_BINDINGS };
    saveStoredBindings(this.bindings);
    return { ...this.bindings };
  }

  public setPreferredDeviceKey(key: string | null): void {
    this.preferredDeviceKey = key;
    if (key !== null) {
      this.lastActiveDeviceKey = key;
    }
  }

  public getPreferredDeviceKey(): string | null {
    return this.preferredDeviceKey;
  }

  public notifyXRSelectStart(_hasGamepadButtons: boolean): void {
    // Intentionally ignored for combat: optical hand-tracking pinches and gaze
    // select events fire spuriously while using a keyboard or Bluetooth controller.
  }

  public notifyXRSqueezeStart(_hasGamepadButtons: boolean): void {
    // Intentionally ignored for combat: optical hand grasps fire spuriously in AR.
  }

  public rescanGamepads(xrSession: XRSession | null = null): GamepadDiagnosticsSnapshot {
    this.currentXRSession = xrSession;
    const collected = this.collectInputs(xrSession);
    const active = this.selectCandidate(collected.candidates);
    this.applyActiveCandidate(active);
    this.lastDiagnostics = this.captureDiagnostics(collected, active);
    return this.lastDiagnostics;
  }

  public getGamepadStatus(): { connected: boolean; label: string } {
    return {
      connected: this.gamepadConnected,
      label: this.gamepadLabel,
    };
  }

  public getDiagnostics(): GamepadDiagnosticsSnapshot {
    return this.lastDiagnostics;
  }

  public getDebugSnapshot(
    xrSession: XRSession | null = this.currentXRSession,
  ): InputDebugSnapshot {
    const collected = this.collectInputs(xrSession);
    const round2 = (n: number) => Math.round(n * 100) / 100;

    const candidates: InputCandidateDebugInfo[] = collected.candidates.map((c) => {
      const gp = c.gamepad;
      const pressedButtons: number[] = [];
      const nonZeroButtons: Array<{ index: number; value: number }> = [];
      for (let i = 0; i < gp.buttons.length; i += 1) {
        const b = gp.buttons[i];
        if (!b) continue;
        if (b.pressed) pressedButtons.push(i);
        if (b.value > 0.05) nonZeroButtons.push({ index: i, value: round2(b.value) });
      }
      return {
        key: c.key,
        source: c.source,
        index: c.index,
        id: c.id,
        mapping: gp.mapping || 'non-standard',
        connected: gp.connected !== false,
        timestamp: gp.timestamp || 0,
        axes: Array.from(gp.axes, round2),
        pressedButtons,
        nonZeroButtons,
        score: this.scoreCandidate(c),
        isSuspect: this.isSuspectComposite(c),
        restAxes: (this.restAxesByKey.get(c.key) ?? []).map(round2),
        verifiedRestButtonsCount: this.verifiedRestButtonsByKey.get(c.key)?.size ?? 0,
        active: this.lastDiagnostics.activeKey === c.key,
      };
    });

    const rawXrSources: InputRawXrSourceDebugInfo[] = [];
    if (xrSession && xrSession.inputSources) {
      for (let i = 0; i < xrSession.inputSources.length; i += 1) {
        const src = xrSession.inputSources[i];
        if (!src) continue;
        const gp = src.gamepad;
        const pressedButtons: number[] = [];
        if (gp) {
          for (let b = 0; b < gp.buttons.length; b += 1) {
            if (gp.buttons[b]?.pressed) pressedButtons.push(b);
          }
        }
        rawXrSources.push({
          index: i,
          handedness: src.handedness || 'none',
          targetRayMode: src.targetRayMode || 'unknown',
          profiles: src.profiles ? Array.from(src.profiles) : [],
          hasHand: 'hand' in src && Boolean((src as { hand?: unknown }).hand),
          hasGamepad: Boolean(gp),
          acceptedByFilter: isPhysicalXRController(src),
          mapping: gp ? gp.mapping || 'non-standard' : 'none',
          id: gp ? gp.id || '' : '',
          timestamp: gp ? gp.timestamp || 0 : 0,
          axes: gp ? Array.from(gp.axes, round2) : [],
          pressedButtons,
        });
      }
    }

    return {
      rawSlotCount: collected.rawSlotCount,
      candidates,
      rawXrSources,
      activeKey: this.lastDiagnostics.activeKey,
      activeSource: this.lastDiagnostics.activeSource,
      pinnedDeviceKey: this.preferredDeviceKey,
      decodedDpad: { ...this.lastDiagnostics.decodedDpad },
      leftStickRaw: { ...this.lastDiagnostics.leftStickRaw },
      leftStickOut: { ...this.lastDiagnostics.leftStickOut },
      compactDebugLine: this.lastDebugLine,
      webHid: this.webHid.getDebugState(),
      remoteBridge: this.remoteBridge.getDebugState(),
    };
  }

  public getHudInputTelemetry(enabled: boolean): HudInputTelemetry {
    if (!enabled) {
      return {
        enabled: false,
        connected: this.gamepadConnected,
        stickX: 0,
        stickY: 0,
        activeLabels: [],
      };
    }

    const diag = this.lastDiagnostics;
    const labels: string[] = [];
    for (const [idx, label] of GP_TELEMETRY_LABELS) {
      const btn = diag.buttons[idx];
      if (btn && (btn.pressed || btn.value > 0.35)) {
        labels.push(label);
      }
    }
    if (diag.decodedDpad.up && !labels.includes('↑')) labels.push('↑');
    if (diag.decodedDpad.down && !labels.includes('↓')) labels.push('↓');
    if (diag.decodedDpad.left && !labels.includes('←')) labels.push('←');
    if (diag.decodedDpad.right && !labels.includes('→')) labels.push('→');
    if (!this.gamepadConnected || labels.length === 0) {
      for (const k of diag.activeKeys) {
        if (labels.length >= 6) break;
        labels.push(k);
      }
    }

    return {
      enabled: true,
      connected: this.gamepadConnected,
      stickX: diag.leftStickOut.x,
      stickY: diag.leftStickOut.y,
      activeLabels: labels.slice(0, 6),
      debugLine: this.lastDebugLine,
    };
  }

  public getCompactDebugLine(): string {
    return this.lastDebugLine;
  }

  private getFreshActiveGamepad(): Gamepad | null {
    if (this.activeSource === 'gamepad' && this.activeGamepadIndex !== null) {
      const fn = this.getGamepadsFn();
      if (fn) {
        const gp = fn()[this.activeGamepadIndex];
        if (gp && gp.connected !== false) {
          return gp;
        }
      }
    }
    return this.lastActiveGamepad;
  }

  private triggerHapticPulse(gp: Gamepad, strong: number, weak: number, durationMs: number): boolean {
    const safeDur = Math.max(15, Math.min(600, Math.round(durationMs)));
    const safeStrong = Math.max(0, Math.min(1, strong));
    const safeWeak = Math.max(0, Math.min(1, weak));
    const actuator = gp.vibrationActuator;
    if (actuator && typeof actuator.playEffect === 'function') {
      void actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: safeDur,
        strongMagnitude: safeStrong,
        weakMagnitude: safeWeak,
      });
      return true;
    }
    const xrActuator = gp.hapticActuators?.[0];
    if (xrActuator && typeof xrActuator.pulse === 'function') {
      void xrActuator.pulse(Math.max(safeStrong, safeWeak), safeDur);
      return true;
    }
    return false;
  }

  public rumble(strong: number, weak: number, durationMs: number): void {
    const gp = this.getFreshActiveGamepad();
    if (!gp) return;
    try {
      this.triggerHapticPulse(gp, strong, weak, durationMs);
    } catch {
      // Haptics are optional across Bluetooth controllers and browsers.
    }
  }

  public testRumble(pattern: 'light' | 'heavy' | 'sweep'): boolean {
    const gp = this.getFreshActiveGamepad();
    if (!gp) return false;
    try {
      if (pattern === 'light') {
        return this.triggerHapticPulse(gp, 0.18, 0.65, 140);
      }
      if (pattern === 'heavy') {
        return this.triggerHapticPulse(gp, 1.0, 0.55, 280);
      }
      const started = this.triggerHapticPulse(gp, 0.35, 0.9, 180);
      if (started) {
        setTimeout(() => {
          try {
            const nextGp = this.getFreshActiveGamepad();
            if (nextGp) this.triggerHapticPulse(nextGp, 0.95, 0.35, 220);
          } catch {
            // Ignore late haptic failures
          }
        }, 200);
      }
      return started;
    } catch {
      return false;
    }
  }

  public consumeBuffers(): void {
    this.lightBufferTimer = 0;
    this.heavyBufferTimer = 0;
    this.dashBufferTimer = 0;
    this.specialBufferTimer = 0;
    this.p2LightBufferTimer = 0;
    this.p2HeavyBufferTimer = 0;
    this.p2DashBufferTimer = 0;
    this.p2SpecialBufferTimer = 0;
  }

  public resetMenuEdges(): void {
    this.keyLightQueued = false;
    this.keyHeavyQueued = false;
    this.keyDashQueued = false;
    this.keyBlockJustPressed = false;
    this.keySpecialQueued = false;
    this.keyRecenterQueued = false;
    this.keyEnterQueued = false;
    this.keyStartQueued = false;
    this.keyEscapeQueued = false;
    this.p2KeyLightQueued = false;
    this.p2KeyHeavyQueued = false;
    this.p2KeyDashQueued = false;
    this.p2KeyBlockJustPressed = false;
    this.p2KeySpecialQueued = false;
    this.prevNavX = 0;
    this.prevNavY = 0;
    this.navRepeatTimer = 0;
    this.startHoldTimer = 0;
    this.selectHoldTimer = 0;
    this.startHoldTriggered = false;
    this.selectHoldTriggered = false;
    this.androidCancelQueued = false;

    const collected = this.collectInputs(this.currentXRSession);
    const usablePads = collected.candidates.filter((c) => this.isUsableBtGamepad(c));
    const xrPads = collected.candidates.filter((c) => c.source === 'xr');
    if (usablePads.length > 0 || xrPads.length > 0) {
      let startNow = false;
      let selectNow = false;
      let lightNow = false;
      let dashNow = false;
      for (const c of usablePads) {
        startNow = startNow || this.isCandidateButtonPressed(c, this.bindings.start);
        selectNow = selectNow || this.isCandidateButtonPressed(c, this.bindings.select);
        lightNow = lightNow || this.isCandidateButtonPressed(c, this.bindings.light);
        dashNow = dashNow || this.isCandidateButtonPressed(c, this.bindings.dash);
      }
      for (const xr of xrPads) {
        const xrState = this.readXrCandidateInputs(xr);
        startNow = startNow || xrState.start;
        selectNow = selectNow || xrState.select;
        lightNow = lightNow || xrState.light;
        dashNow = dashNow || xrState.dash;
      }
      this.prevButtons.light = lightNow;
      this.prevButtons.dash = dashNow;
      this.prevButtons.start = startNow;
      this.prevButtons.select = selectNow;
      if (startNow) this.startHoldTriggered = true;
      if (selectNow) this.selectHoldTriggered = true;
    } else {
      const livePad = this.getFreshActiveGamepad();
      if (livePad) {
        const startNow = this.isPressed(livePad, this.bindings.start);
        const selectNow = this.isPressed(livePad, this.bindings.select);
        this.prevButtons.light = this.isPressed(livePad, this.bindings.light);
        this.prevButtons.dash = this.isPressed(livePad, this.bindings.dash);
        this.prevButtons.start = startNow;
        this.prevButtons.select = selectNow;
        if (startNow) this.startHoldTriggered = true;
        if (selectNow) this.selectHoldTriggered = true;
      } else if (this.prevButtons.start) {
        this.startHoldTriggered = true;
      }
    }
  }

  public poll(
    dt: number,
    cameraWorldQuat: THREE.Quaternion,
    arenaWorldQuat: THREE.Quaternion,
    placementActive: boolean = false,
    suspendGameplay: boolean = false,
    xrSession: XRSession | null = null,
    enablePlayer2: boolean = false,
  ): InputPollResult {
    this.currentXRSession = xrSession;
    this.dpadKeyPulseTimers.ArrowUp = Math.max(0, this.dpadKeyPulseTimers.ArrowUp - dt);
    this.dpadKeyPulseTimers.ArrowDown = Math.max(0, this.dpadKeyPulseTimers.ArrowDown - dt);
    this.dpadKeyPulseTimers.ArrowLeft = Math.max(0, this.dpadKeyPulseTimers.ArrowLeft - dt);
    this.dpadKeyPulseTimers.ArrowRight = Math.max(0, this.dpadKeyPulseTimers.ArrowRight - dt);
    for (const key of Object.keys(this.androidActionPulseTimers) as AndroidGamepadKeyAction[]) {
      this.androidActionPulseTimers[key] = Math.max(0, this.androidActionPulseTimers[key] - dt);
    }

    const collected = this.collectInputs(xrSession);
    const active = this.selectCandidate(collected.candidates);
    const hidState = this.webHid.getState();
    const hidLive =
      !enablePlayer2 &&
      this.preferredDeviceKey === null &&
      hidState.connected &&
      hidState.reportCount > 0;
    const bridgeState = this.remoteBridge.getState();
    const bridgeLive =
      !enablePlayer2 &&
      this.preferredDeviceKey === null &&
      bridgeState.active;
    const bridgeMergeButtons = bridgeLive && bridgeState.source === 'web-relay';
    const hadGamepad = this.gamepadConnected;
    if (active) {
      this.applyActiveCandidate(active);
    } else if (hidLive) {
      this.gamepadConnected = true;
      this.activeGamepadIndex = null;
      this.activeSource = 'none';
      this.lastActiveGamepad = null;
      this.gamepadLabel = this.formatGamepadLabel(hidState.deviceName || 'Direct HID');
    } else if (bridgeLive) {
      this.gamepadConnected = true;
      this.activeGamepadIndex = null;
      this.activeSource = 'none';
      this.lastActiveGamepad = null;
      this.gamepadLabel = this.formatGamepadLabel(
        bridgeState.deviceName ||
          (bridgeState.source === 'adb-evdev' ? 'AR Bridge (ADB)' : 'AR Relay'),
      );
    } else {
      this.applyActiveCandidate(null);
    }
    if (hadGamepad && !this.gamepadConnected) {
      this.consumeBuffers();
    }

    // Always update live diagnostics snapshot (even while tester modal is open)
    this.lastDiagnostics = this.captureDiagnostics(collected, active);

    const triggeredInputs: TriggeredInputItem[] = [];
    let rawX = 0;
    let rawZ = 0;
    let stickNavX = 0;
    let stickNavY = 0;
    let scaleDelta = 0;
    let yawDelta = 0;

    let gpLightPressed = false;
    let gpHeavyPressed = false;
    let gpDashPressed = false;
    let gpBlockHeld = false;
    let gpBlockJustPressed = false;
    let gpSpecialPressed = false;
    let gpRecenter = false;
    let gpRestart = false;
    let gpStartTapped = false;
    let gpPlaceToggle = false;

    if (active || hidLive || bridgeLive) {
      let light = false;
      let dash = false;
      let heavy = false;
      let specialY = false;
      let block = false;
      let specialR1 = false;
      let select = false;
      let start = false;
      let l3 = false;
      let dpadUp = false;
      let dpadDown = false;
      let dpadLeft = false;
      let dpadRight = false;
      let rightStick: DeadzoneVec2 = { x: 0, y: 0 };

      if (!active && !hidLive && bridgeLive) {
        const bStick = applyRadialDeadzone(
          bridgeState.leftStick.x,
          bridgeState.leftStick.y,
          this.deadzone,
        );
        rightStick = applyRadialDeadzone(
          bridgeState.rightStick.x,
          bridgeState.rightStick.y,
          this.deadzone,
        );
        rawX += bStick.x;
        rawZ += bStick.y;
        stickNavX = bStick.x;
        stickNavY = bStick.y;
        dpadUp = bridgeState.dpad.up;
        dpadDown = bridgeState.dpad.down;
        dpadLeft = bridgeState.dpad.left;
        dpadRight = bridgeState.dpad.right;
        light = bridgeState.buttons.light;
        dash = bridgeState.buttons.dash;
        heavy = bridgeState.buttons.heavy;
        specialY = bridgeState.buttons.specialAlt;
        block = bridgeState.buttons.block;
        specialR1 = bridgeState.buttons.special;
        select = bridgeState.buttons.select;
        start = bridgeState.buttons.start;
        l3 = bridgeState.buttons.place;
      } else if (!active && hidLive) {
        const hidStick = applyRadialDeadzone(
          hidState.leftStick.x,
          hidState.leftStick.y,
          this.deadzone,
        );
        rightStick = applyRadialDeadzone(
          hidState.rightStick.x,
          hidState.rightStick.y,
          this.deadzone,
        );
        rawX += hidStick.x;
        rawZ += hidStick.y;
        stickNavX = hidStick.x;
        stickNavY = hidStick.y;
        dpadUp = hidState.dpad.up;
        dpadDown = hidState.dpad.down;
        dpadLeft = hidState.dpad.left;
        dpadRight = hidState.dpad.right;
        light = hidState.mappedButtons.light;
        dash = hidState.mappedButtons.dash;
        heavy = hidState.mappedButtons.heavy;
        specialY = hidState.mappedButtons.specialAlt;
        block = hidState.mappedButtons.block;
        specialR1 = hidState.mappedButtons.special;
        select = hidState.mappedButtons.select;
        start = hidState.mappedButtons.start;
        l3 = hidState.mappedButtons.place;
      } else if (active) {
        const gp = active.gamepad;
        const isXRMode = active.source === 'xr' || gp.mapping === 'xr-standard';

        if (isXRMode) {
          const xrCandidates =
            active.source === 'xr'
              ? collected.candidates.filter((c) => c.source === 'xr')
              : [active];
          let xrStickX = 0;
          let xrStickY = 0;
          for (const c of xrCandidates) {
            const xrState = this.readXrCandidateInputs(c);
            const stick = applyRadialDeadzone(xrState.stickRaw.x, xrState.stickRaw.y, this.deadzone);
            xrStickX += stick.x;
            xrStickY += stick.y;
            if (Math.hypot(rightStick.x, rightStick.y) < 0.01) {
              rightStick = applyRadialDeadzone(xrState.rightRaw.x, xrState.rightRaw.y, this.deadzone);
            }

            light = light || xrState.light;
            dash = dash || xrState.dash;
            heavy = heavy || xrState.heavy;
            specialY = specialY || xrState.specialY;
            block = block || xrState.block;
            specialR1 = specialR1 || xrState.specialR1;
            select = select || xrState.select;
            start = start || xrState.start;
            l3 = l3 || xrState.l3;

            dpadUp = dpadUp || xrState.dpad.up;
            dpadDown = dpadDown || xrState.dpad.down;
            dpadLeft = dpadLeft || xrState.dpad.left;
            dpadRight = dpadRight || xrState.dpad.right;
          }

          // Still honor paired Bluetooth gamepad buttons, D-pad & stick while an XR input source is active
          if (!enablePlayer2 && active.source === 'xr' && !(this.preferredDeviceKey?.startsWith('gp:'))) {
            const btPads = collected.candidates
              .filter((c) => this.isUsableBtGamepad(c))
              .sort((a, b) => this.scoreCandidate(b) - this.scoreCandidate(a));
            const hasNonSuspectBtPad = btPads.some((c) => !this.isSuspectComposite(c));
            const b = this.bindings;
            for (const btPad of btPads) {
              if (this.canReadCandidateLeftStick(btPad, hasNonSuspectBtPad)) {
                const btStick = applyRadialDeadzone(
                  btPad.gamepad.axes[0] ?? 0,
                  btPad.gamepad.axes[1] ?? 0,
                  this.deadzone,
                );
                xrStickX += btStick.x;
                xrStickY += btStick.y;
              }
              light = light || this.isCandidateButtonPressed(btPad, b.light);
              dash = dash || this.isCandidateButtonPressed(btPad, b.dash);
              heavy = heavy || this.isCandidateButtonPressed(btPad, b.heavy);
              specialY = specialY || this.isCandidateButtonPressed(btPad, b.specialAlt);
              block = block || this.isCandidateButtonPressed(btPad, b.block);
              specialR1 = specialR1 || this.isCandidateButtonPressed(btPad, b.special);
              select = select || this.isCandidateButtonPressed(btPad, b.select);
              start = start || this.isCandidateButtonPressed(btPad, b.start);
              l3 = l3 || this.isCandidateButtonPressed(btPad, b.place);
              const btDpad = this.readCandidateDpad(btPad);
              dpadUp = dpadUp || btDpad.up;
              dpadDown = dpadDown || btDpad.down;
              dpadLeft = dpadLeft || btDpad.left;
              dpadRight = dpadRight || btDpad.right;
            }
          }

          if (hidLive) {
            const hidStick = applyRadialDeadzone(
              hidState.leftStick.x,
              hidState.leftStick.y,
              this.deadzone,
            );
            if (Math.hypot(hidStick.x, hidStick.y) > Math.hypot(xrStickX, xrStickY)) {
              xrStickX = hidStick.x;
              xrStickY = hidStick.y;
            }
            const hidRight = applyRadialDeadzone(
              hidState.rightStick.x,
              hidState.rightStick.y,
              this.deadzone,
            );
            if (Math.hypot(hidRight.x, hidRight.y) > Math.hypot(rightStick.x, rightStick.y)) {
              rightStick = hidRight;
            }
            dpadUp = dpadUp || hidState.dpad.up;
            dpadDown = dpadDown || hidState.dpad.down;
            dpadLeft = dpadLeft || hidState.dpad.left;
            dpadRight = dpadRight || hidState.dpad.right;
          }

          if (bridgeLive) {
            const bStick = applyRadialDeadzone(
              bridgeState.leftStick.x,
              bridgeState.leftStick.y,
              this.deadzone,
            );
            if (Math.hypot(bStick.x, bStick.y) > Math.hypot(xrStickX, xrStickY)) {
              xrStickX = bStick.x;
              xrStickY = bStick.y;
            }
            const bRight = applyRadialDeadzone(
              bridgeState.rightStick.x,
              bridgeState.rightStick.y,
              this.deadzone,
            );
            if (Math.hypot(bRight.x, bRight.y) > Math.hypot(rightStick.x, rightStick.y)) {
              rightStick = bRight;
            }
            dpadUp = dpadUp || bridgeState.dpad.up;
            dpadDown = dpadDown || bridgeState.dpad.down;
            dpadLeft = dpadLeft || bridgeState.dpad.left;
            dpadRight = dpadRight || bridgeState.dpad.right;
            if (bridgeMergeButtons || active.source === 'xr') {
              light = light || bridgeState.buttons.light;
              dash = dash || bridgeState.buttons.dash;
              heavy = heavy || bridgeState.buttons.heavy;
              specialY = specialY || bridgeState.buttons.specialAlt;
              block = block || bridgeState.buttons.block;
              specialR1 = specialR1 || bridgeState.buttons.special;
              select = select || bridgeState.buttons.select;
              start = start || bridgeState.buttons.start;
              l3 = l3 || bridgeState.buttons.place;
            }
          }

          const xrMag = Math.hypot(xrStickX, xrStickY);
          if (xrMag > 1) {
            xrStickX /= xrMag;
            xrStickY /= xrMag;
          }
          rawX += xrStickX;
          rawZ += xrStickY;
          stickNavX = xrStickX;
          stickNavY = xrStickY;
          if (Math.hypot(rightStick.x, rightStick.y) < 0.01) {
            rightStick = { x: xrStickX, y: xrStickY };
          }
        } else {
          const usableBtPads = collected.candidates.filter((c) => this.isUsableBtGamepad(c));
          const hasNonSuspectBtPad = usableBtPads.some((c) => !this.isSuspectComposite(c));
          const allowActiveStick =
            this.preferredDeviceKey !== null ||
            this.canReadCandidateLeftStick(active, hasNonSuspectBtPad);
          const stick = allowActiveStick
            ? applyRadialDeadzone(gp.axes[0] ?? 0, gp.axes[1] ?? 0, this.deadzone)
            : { x: 0, y: 0 };
          let mergedStickX = stick.x;
          let mergedStickY = stick.y;

          rightStick = allowActiveStick
            ? applyRadialDeadzone(gp.axes[2] ?? 0, gp.axes[3] ?? 0, this.deadzone)
            : { x: 0, y: 0 };

          const b = this.bindings;
          light = this.isCandidateButtonPressed(active, b.light);
          dash = this.isCandidateButtonPressed(active, b.dash);
          heavy = this.isCandidateButtonPressed(active, b.heavy);
          specialY = this.isCandidateButtonPressed(active, b.specialAlt);
          block = this.isCandidateButtonPressed(active, b.block);
          specialR1 = this.isCandidateButtonPressed(active, b.special);
          select = this.isCandidateButtonPressed(active, b.select);
          start = this.isCandidateButtonPressed(active, b.start);
          l3 = this.isCandidateButtonPressed(active, b.place);

          const dpad = this.readCandidateDpad(active);
          dpadUp = dpad.up;
          dpadDown = dpad.down;
          dpadLeft = dpad.left;
          dpadRight = dpad.right;

          // Multi-slot 1P merging: honor split-node Bluetooth controllers (buttons on one slot, hat/D-pad on another)
          if (!enablePlayer2 && this.preferredDeviceKey === null) {
            for (const other of usableBtPads) {
              if (other.key === active.key) continue;
              if (this.canReadCandidateLeftStick(other, hasNonSuspectBtPad)) {
                const otherStick = applyRadialDeadzone(
                  other.gamepad.axes[0] ?? 0,
                  other.gamepad.axes[1] ?? 0,
                  this.deadzone,
                );
                mergedStickX += otherStick.x;
                mergedStickY += otherStick.y;
              }
              light = light || this.isCandidateButtonPressed(other, b.light);
              dash = dash || this.isCandidateButtonPressed(other, b.dash);
              heavy = heavy || this.isCandidateButtonPressed(other, b.heavy);
              specialY = specialY || this.isCandidateButtonPressed(other, b.specialAlt);
              block = block || this.isCandidateButtonPressed(other, b.block);
              specialR1 = specialR1 || this.isCandidateButtonPressed(other, b.special);
              select = select || this.isCandidateButtonPressed(other, b.select);
              start = start || this.isCandidateButtonPressed(other, b.start);
              l3 = l3 || this.isCandidateButtonPressed(other, b.place);
              const otherDpad = this.readCandidateDpad(other);
              dpadUp = dpadUp || otherDpad.up;
              dpadDown = dpadDown || otherDpad.down;
              dpadLeft = dpadLeft || otherDpad.left;
              dpadRight = dpadRight || otherDpad.right;
            }

            // Bidirectional merge: honor OpenXR-bridged XRInputSource gamepads even when gp:* stays active
            const xrCandidates = collected.candidates.filter(
              (c) => c.source === 'xr' && c.key !== active.key,
            );
            for (const xrCand of xrCandidates) {
              const xrState = this.readXrCandidateInputs(xrCand);
              const xrStick = applyRadialDeadzone(xrState.stickRaw.x, xrState.stickRaw.y, this.deadzone);
              mergedStickX += xrStick.x;
              mergedStickY += xrStick.y;
              if (Math.hypot(rightStick.x, rightStick.y) < 0.01) {
                rightStick = applyRadialDeadzone(xrState.rightRaw.x, xrState.rightRaw.y, this.deadzone);
              }
              light = light || xrState.light;
              dash = dash || xrState.dash;
              heavy = heavy || xrState.heavy;
              specialY = specialY || xrState.specialY;
              block = block || xrState.block;
              specialR1 = specialR1 || xrState.specialR1;
              select = select || xrState.select;
              start = start || xrState.start;
              l3 = l3 || xrState.l3;
              dpadUp = dpadUp || xrState.dpad.up;
              dpadDown = dpadDown || xrState.dpad.down;
              dpadLeft = dpadLeft || xrState.dpad.left;
              dpadRight = dpadRight || xrState.dpad.right;
            }

            // Direct WebHID dominant-vector stick + D-pad merge (bypasses Android XR Full Space MotionEvent drop)
            if (hidLive) {
              const hidStick = applyRadialDeadzone(
                hidState.leftStick.x,
                hidState.leftStick.y,
                this.deadzone,
              );
              if (Math.hypot(hidStick.x, hidStick.y) > Math.hypot(mergedStickX, mergedStickY)) {
                mergedStickX = hidStick.x;
                mergedStickY = hidStick.y;
              }
              const hidRight = applyRadialDeadzone(
                hidState.rightStick.x,
                hidState.rightStick.y,
                this.deadzone,
              );
              if (Math.hypot(hidRight.x, hidRight.y) > Math.hypot(rightStick.x, rightStick.y)) {
                rightStick = hidRight;
              }
              dpadUp = dpadUp || hidState.dpad.up;
              dpadDown = dpadDown || hidState.dpad.down;
              dpadLeft = dpadLeft || hidState.dpad.left;
              dpadRight = dpadRight || hidState.dpad.right;
            }

            // AR Bridge (ADB evdev or /controller.html relay) dominant-vector merge
            if (bridgeLive) {
              const bStick = applyRadialDeadzone(
                bridgeState.leftStick.x,
                bridgeState.leftStick.y,
                this.deadzone,
              );
              if (Math.hypot(bStick.x, bStick.y) > Math.hypot(mergedStickX, mergedStickY)) {
                mergedStickX = bStick.x;
                mergedStickY = bStick.y;
              }
              const bRight = applyRadialDeadzone(
                bridgeState.rightStick.x,
                bridgeState.rightStick.y,
                this.deadzone,
              );
              if (Math.hypot(bRight.x, bRight.y) > Math.hypot(rightStick.x, rightStick.y)) {
                rightStick = bRight;
              }
              dpadUp = dpadUp || bridgeState.dpad.up;
              dpadDown = dpadDown || bridgeState.dpad.down;
              dpadLeft = dpadLeft || bridgeState.dpad.left;
              dpadRight = dpadRight || bridgeState.dpad.right;
              if (bridgeMergeButtons) {
                light = light || bridgeState.buttons.light;
                dash = dash || bridgeState.buttons.dash;
                heavy = heavy || bridgeState.buttons.heavy;
                specialY = specialY || bridgeState.buttons.specialAlt;
                block = block || bridgeState.buttons.block;
                specialR1 = specialR1 || bridgeState.buttons.special;
                select = select || bridgeState.buttons.select;
                start = start || bridgeState.buttons.start;
                l3 = l3 || bridgeState.buttons.place;
              }
            }
          }

          const mag = Math.hypot(mergedStickX, mergedStickY);
          if (mag > 1) {
            mergedStickX /= mag;
            mergedStickY /= mag;
          }
          rawX += mergedStickX;
          rawZ += mergedStickY;
          stickNavX = mergedStickX;
          stickNavY = mergedStickY;
        }
      }

      if (dpadUp) stickNavY = -1;
      if (dpadDown) stickNavY = 1;
      if (dpadLeft) stickNavX = -1;
      if (dpadRight) stickNavX = 1;

      if (!suspendGameplay) {
        if (!placementActive) {
          if (dpadUp) rawZ -= 1;
          if (dpadDown) rawZ += 1;
          if (dpadLeft) rawX -= 1;
          if (dpadRight) rawX += 1;
        } else {
          if (dpadUp) scaleDelta += dt * 0.8;
          if (dpadDown) scaleDelta -= dt * 0.8;
          if (dpadLeft) yawDelta += dt * 1.4;
          if (dpadRight) yawDelta -= dt * 1.4;
          if (Math.abs(rightStick.y) > 0.01) scaleDelta += -rightStick.y * dt * 1.05;
          if (Math.abs(rightStick.x) > 0.01) yawDelta += -rightStick.x * dt * 1.6;
        }

        gpLightPressed = light && !this.prevButtons.light;
        gpHeavyPressed = heavy && !this.prevButtons.heavy;
        gpDashPressed = dash && !this.prevButtons.dash;
        gpBlockHeld = block;
        gpBlockJustPressed = block && !this.prevButtons.block;
        gpSpecialPressed =
          (specialR1 && !this.prevButtons.specialR1) || (specialY && !this.prevButtons.specialY);
        if (l3 && !this.prevButtons.l3) {
          gpPlaceToggle = true;
        }

        if (select) {
          if (!this.prevButtons.select) {
            this.selectHoldTimer = 0;
            this.selectHoldTriggered = false;
          }
          this.selectHoldTimer += dt;
          if (this.selectHoldTimer >= 0.45 && !this.selectHoldTriggered) {
            gpPlaceToggle = true;
            this.selectHoldTriggered = true;
          }
        } else if (this.prevButtons.select && !this.selectHoldTriggered) {
          gpRecenter = true;
        }

        if (start) {
          if (!this.prevButtons.start) {
            this.startHoldTimer = 0;
            this.startHoldTriggered = false;
          }
          this.startHoldTimer += dt;
          if (this.startHoldTimer >= 0.7 && !this.startHoldTriggered) {
            gpRestart = true;
            this.startHoldTriggered = true;
          }
        } else if (this.prevButtons.start && !this.startHoldTriggered) {
          gpStartTapped = true;
        }
      }

      this.prevButtons.light = light;
      this.prevButtons.heavy = heavy;
      this.prevButtons.dash = dash;
      this.prevButtons.block = block;
      this.prevButtons.specialR1 = specialR1;
      this.prevButtons.specialY = specialY;
      this.prevButtons.select = select;
      this.prevButtons.start = start;
      this.prevButtons.l3 = l3;
    } else {
      this.prevButtons.light = false;
      this.prevButtons.heavy = false;
      this.prevButtons.dash = false;
      this.prevButtons.block = false;
      this.prevButtons.specialR1 = false;
      this.prevButtons.specialY = false;
      this.prevButtons.select = false;
      this.prevButtons.start = false;
      this.prevButtons.l3 = false;
      this.startHoldTimer = 0;
      this.startHoldTriggered = false;
      this.selectHoldTimer = 0;
      this.selectHoldTriggered = false;
    }

    // Dual-Gamepad / Keyboard Player 2 input (only active in Versus mode)
    let player2Input = createEmptyInput();
    let clashTapP2 = false;
    if (enablePlayer2) {
      const p2Cand =
        collected.candidates.find((c) => c.key !== (active?.key ?? '')) ?? null;
      this.p2GamepadConnected = p2Cand !== null;
      this.p2GamepadLabel = p2Cand ? this.formatGamepadLabel(p2Cand.id) : 'No P2 Pad';

      let p2RawX = 0;
      let p2RawZ = 0;
      let p2Light = false;
      let p2Heavy = false;
      let p2Dash = false;
      let p2BlockHeld = false;
      let p2BlockJust = false;
      let p2Special = false;

      if (p2Cand && !suspendGameplay) {
        const p2Gp = p2Cand.gamepad;
        const p2Stick = applyRadialDeadzone(p2Gp.axes[0] ?? 0, p2Gp.axes[1] ?? 0, this.deadzone);
        p2RawX += p2Stick.x;
        p2RawZ += p2Stick.y;
        const p2Dpad = this.readGamepadDpad(p2Gp, this.restAxesByKey.get(p2Cand.key));
        if (p2Dpad.up) p2RawZ -= 1;
        if (p2Dpad.down) p2RawZ += 1;
        if (p2Dpad.left) p2RawX -= 1;
        if (p2Dpad.right) p2RawX += 1;

        const l = this.isPressed(p2Gp, DEFAULT_GAMEPAD_BINDINGS.light);
        const d = this.isPressed(p2Gp, DEFAULT_GAMEPAD_BINDINGS.dash);
        const h = this.isPressed(p2Gp, DEFAULT_GAMEPAD_BINDINGS.heavy);
        const sy = this.isPressed(p2Gp, DEFAULT_GAMEPAD_BINDINGS.specialAlt);
        const bk = this.isPressed(p2Gp, DEFAULT_GAMEPAD_BINDINGS.block);
        const sr = this.isPressed(p2Gp, DEFAULT_GAMEPAD_BINDINGS.special);

        p2Light = l && !this.prevButtonsP2.light;
        p2Dash = d && !this.prevButtonsP2.dash;
        p2Heavy = h && !this.prevButtonsP2.heavy;
        p2BlockHeld = bk;
        p2BlockJust = bk && !this.prevButtonsP2.block;
        p2Special =
          (sr && !this.prevButtonsP2.specialR1) || (sy && !this.prevButtonsP2.specialY);

        this.prevButtonsP2.light = l;
        this.prevButtonsP2.dash = d;
        this.prevButtonsP2.heavy = h;
        this.prevButtonsP2.block = bk;
        this.prevButtonsP2.specialR1 = sr;
        this.prevButtonsP2.specialY = sy;
      } else {
        this.prevButtonsP2.light = false;
        this.prevButtonsP2.dash = false;
        this.prevButtonsP2.heavy = false;
        this.prevButtonsP2.block = false;
        this.prevButtonsP2.specialR1 = false;
        this.prevButtonsP2.specialY = false;
      }

      if (!suspendGameplay && !placementActive) {
        if (this.isArrowDown('ArrowLeft')) p2RawX -= 1;
        if (this.isArrowDown('ArrowRight')) p2RawX += 1;
        if (this.isArrowDown('ArrowUp')) p2RawZ -= 1;
        if (this.isArrowDown('ArrowDown')) p2RawZ += 1;

        p2Light = p2Light || this.p2KeyLightQueued;
        p2Heavy = p2Heavy || this.p2KeyHeavyQueued;
        p2Dash = p2Dash || this.p2KeyDashQueued;
        p2BlockJust = p2BlockJust || this.p2KeyBlockJustPressed;
        p2BlockHeld = p2BlockHeld || this.keysDown.has('Numpad0') || this.keysDown.has('Semicolon');
        p2Special = p2Special || this.p2KeySpecialQueued;

        clashTapP2 = p2Light || p2Heavy || p2Dash || p2BlockJust || p2Special;

        if (p2Light) this.p2LightBufferTimer = INPUT_BUFFER_TIME;
        else this.p2LightBufferTimer = Math.max(0, this.p2LightBufferTimer - dt);
        if (p2Heavy) this.p2HeavyBufferTimer = INPUT_BUFFER_TIME;
        else this.p2HeavyBufferTimer = Math.max(0, this.p2HeavyBufferTimer - dt);
        if (p2Dash) this.p2DashBufferTimer = INPUT_BUFFER_TIME;
        else this.p2DashBufferTimer = Math.max(0, this.p2DashBufferTimer - dt);
        if (p2Special) this.p2SpecialBufferTimer = INPUT_BUFFER_TIME;
        else this.p2SpecialBufferTimer = Math.max(0, this.p2SpecialBufferTimer - dt);

        const p2Mag = Math.hypot(p2RawX, p2RawZ);
        if (p2Mag > 1) {
          p2RawX /= p2Mag;
          p2RawZ /= p2Mag;
        }
        const p2Proj = this.projectMovementToArena(p2RawX, p2RawZ, cameraWorldQuat, arenaWorldQuat);
        player2Input = createEmptyInput();
        player2Input.moveX = p2Proj.moveX;
        player2Input.moveZ = p2Proj.moveZ;
        player2Input.lightPressed = this.p2LightBufferTimer > 0;
        player2Input.heavyPressed = this.p2HeavyBufferTimer > 0;
        player2Input.dashPressed = this.p2DashBufferTimer > 0;
        player2Input.blockHeld = p2BlockHeld;
        player2Input.blockJustPressed = p2BlockJust;
        player2Input.specialPressed = this.p2SpecialBufferTimer > 0;
      }
    } else {
      this.p2GamepadConnected = false;
      this.p2GamepadLabel = 'No P2 Pad';
    }

    // Menu navigation edge + hold-repeat tracking (works on both Gamepad & Keyboard)
    let kbNavX = 0;
    let kbNavY = 0;
    if (this.keysDown.has('KeyA') || this.isArrowDown('ArrowLeft')) kbNavX -= 1;
    if (this.keysDown.has('KeyD') || this.isArrowDown('ArrowRight')) kbNavX += 1;
    if (this.keysDown.has('KeyW') || this.isArrowDown('ArrowUp')) kbNavY -= 1;
    if (this.keysDown.has('KeyS') || this.isArrowDown('ArrowDown')) kbNavY += 1;
    const rawNavX = Math.abs(kbNavX) > 0 ? kbNavX : stickNavX;
    const rawNavY = Math.abs(kbNavY) > 0 ? kbNavY : stickNavY;
    const curNavX = rawNavX > 0.55 ? 1 : rawNavX < -0.55 ? -1 : 0;
    const curNavY = rawNavY > 0.55 ? 1 : rawNavY < -0.55 ? -1 : 0;

    let navLeft = false;
    let navRight = false;
    let navUp = false;
    let navDown = false;
    if (curNavX === 0 && curNavY === 0) {
      this.navRepeatTimer = 0;
    } else if (curNavX !== this.prevNavX || curNavY !== this.prevNavY) {
      navLeft = curNavX < 0;
      navRight = curNavX > 0;
      navUp = curNavY < 0;
      navDown = curNavY > 0;
      this.navRepeatTimer = 0.28;
    } else {
      this.navRepeatTimer -= dt;
      if (this.navRepeatTimer <= 0) {
        navLeft = curNavX < 0;
        navRight = curNavX > 0;
        navUp = curNavY < 0;
        navDown = curNavY > 0;
        this.navRepeatTimer = 0.16;
      }
    }
    this.prevNavX = curNavX;
    this.prevNavY = curNavY;
    this.lastDebugLine = this.buildCompactDebugLine(collected, active, curNavX, curNavY);

    const navConfirm = !suspendGameplay && (gpLightPressed || this.keyEnterQueued || this.keyLightQueued);
    const navBack = !suspendGameplay && (gpDashPressed || this.keyEscapeQueued || this.androidCancelQueued);
    const startTapped = !suspendGameplay && (gpStartTapped || this.keyStartQueued);
    const pausePressed = !suspendGameplay && !placementActive && (startTapped || this.keyEscapeQueued);

    let fighterInput = createEmptyInput();
    let confirmPressed = false;
    let cancelPressed = false;
    let recenterRequested = false;
    let restartRequested = false;
    let placeModeToggled = false;
    let dummyCyclePressed = false;
    let opponentCyclePressed = false;
    let autoMeterTogglePressed = false;
    let practiceResetPosPressed = false;
    let clashTapP1 = false;

    const testerTogglePressed = this.keyTesterToggleQueued;
    const muteToggled = this.keyMuteQueued;
    const musicMuteToggled = this.keyMusicMuteQueued;

    if (suspendGameplay) {
      cancelPressed = this.keyEscapeQueued;
      this.consumeBuffers();
    } else {
      if (this.keyScaleDownQueued) scaleDelta -= 0.15;
      if (this.keyScaleUpQueued) scaleDelta += 0.15;
      if (this.keysDown.has('KeyQ')) yawDelta += dt * 1.45;
      if (this.keysDown.has('KeyE')) yawDelta -= dt * 1.45;

      if (placementActive) {
        confirmPressed = gpLightPressed || this.keyEnterQueued;
        cancelPressed = gpDashPressed || this.keyEscapeQueued || this.androidCancelQueued;
        this.consumeBuffers();
      } else {
        let keyX = 0;
        let keyZ = 0;
        if (this.keysDown.has('KeyA') || (!enablePlayer2 && this.isArrowDown('ArrowLeft'))) keyX -= 1;
        if (this.keysDown.has('KeyD') || (!enablePlayer2 && this.isArrowDown('ArrowRight'))) keyX += 1;
        if (this.keysDown.has('KeyW') || (!enablePlayer2 && this.isArrowDown('ArrowUp'))) keyZ -= 1;
        if (this.keysDown.has('KeyS') || (!enablePlayer2 && this.isArrowDown('ArrowDown'))) keyZ += 1;

        rawX += keyX;
        rawZ += keyZ;
        const rawMag = Math.hypot(rawX, rawZ);
        if (rawMag > 1) {
          rawX /= rawMag;
          rawZ /= rawMag;
        }

        const { moveX, moveZ } = this.projectMovementToArena(
          rawX,
          rawZ,
          cameraWorldQuat,
          arenaWorldQuat,
        );

        const moveMag = Math.hypot(rawX, rawZ);
        const moveActive = moveMag > 0.5;
        if (moveActive && !this.prevMoveActive) {
          const fromKey = Math.hypot(keyX, keyZ) > 0;
          triggeredInputs.push({
            label: fromKey ? 'Keys · Move' : 'D-Pad / Stick Move',
            source: fromKey ? 'keyboard' : 'gamepad',
            accent: '#84ffcf',
          });
        }
        this.prevMoveActive = moveActive;

        if (gpLightPressed) triggeredInputs.push({ label: 'A · Light', source: 'gamepad', accent: '#00f5ff' });
        else if (this.keyLightQueued) triggeredInputs.push({ label: 'J · Light', source: 'keyboard', accent: '#00f5ff' });

        if (gpHeavyPressed) triggeredInputs.push({ label: 'X · Heavy', source: 'gamepad', accent: '#ff9b28' });
        else if (this.keyHeavyQueued) triggeredInputs.push({ label: 'K · Heavy', source: 'keyboard', accent: '#ff9b28' });

        if (gpDashPressed) triggeredInputs.push({ label: 'B · Dash', source: 'gamepad', accent: '#56ffc0' });
        else if (this.keyDashQueued) triggeredInputs.push({ label: 'Space · Dash', source: 'keyboard', accent: '#56ffc0' });

        if (gpBlockJustPressed) triggeredInputs.push({ label: 'L1 · Block', source: 'gamepad', accent: '#75e8ff' });
        else if (this.keyBlockJustPressed) triggeredInputs.push({ label: 'L · Block', source: 'keyboard', accent: '#75e8ff' });

        if (gpSpecialPressed) triggeredInputs.push({ label: 'R1/Y · Special', source: 'gamepad', accent: '#ffe44d' });
        else if (this.keySpecialQueued) triggeredInputs.push({ label: 'U · Special', source: 'keyboard', accent: '#ffe44d' });

        if (gpRecenter) triggeredInputs.push({ label: 'Select · Recenter', source: 'gamepad', accent: '#d8f6ff' });
        else if (this.keyRecenterQueued) triggeredInputs.push({ label: 'R · Recenter', source: 'keyboard', accent: '#d8f6ff' });

        clashTapP1 =
          gpLightPressed ||
          gpHeavyPressed ||
          gpDashPressed ||
          gpBlockJustPressed ||
          gpSpecialPressed ||
          this.keyLightQueued ||
          this.keyHeavyQueued ||
          this.keyDashQueued ||
          this.keyBlockJustPressed ||
          this.keySpecialQueued;

        if (gpLightPressed || this.keyLightQueued) {
          this.lightBufferTimer = INPUT_BUFFER_TIME;
        } else {
          this.lightBufferTimer = Math.max(0, this.lightBufferTimer - dt);
        }

        if (gpHeavyPressed || this.keyHeavyQueued) {
          this.heavyBufferTimer = INPUT_BUFFER_TIME;
        } else {
          this.heavyBufferTimer = Math.max(0, this.heavyBufferTimer - dt);
        }

        if (gpDashPressed || this.keyDashQueued) {
          this.dashBufferTimer = INPUT_BUFFER_TIME;
        } else {
          this.dashBufferTimer = Math.max(0, this.dashBufferTimer - dt);
        }

        if (gpSpecialPressed || this.keySpecialQueued) {
          this.specialBufferTimer = INPUT_BUFFER_TIME;
        } else {
          this.specialBufferTimer = Math.max(0, this.specialBufferTimer - dt);
        }

        fighterInput = createEmptyInput();
        fighterInput.moveX = moveX;
        fighterInput.moveZ = moveZ;
        fighterInput.lightPressed = this.lightBufferTimer > 0;
        fighterInput.heavyPressed = this.heavyBufferTimer > 0;
        fighterInput.dashPressed = this.dashBufferTimer > 0;
        fighterInput.blockHeld = gpBlockHeld || this.keysDown.has('KeyL') || this.androidBlockHeld;
        fighterInput.blockJustPressed = gpBlockJustPressed || this.keyBlockJustPressed;
        fighterInput.specialPressed = this.specialBufferTimer > 0;
      }

      recenterRequested = gpRecenter || this.keyRecenterQueued;
      restartRequested = gpRestart || (!placementActive && this.keyEnterQueued);
      placeModeToggled = gpPlaceToggle || this.keyPlaceQueued;
      dummyCyclePressed = this.keyDummyCycleQueued;
      opponentCyclePressed = this.keyOpponentCycleQueued;
      autoMeterTogglePressed = this.keyAutoMeterToggleQueued;
      practiceResetPosPressed = this.keyPracticeResetPosQueued;
    }

    this.keyLightQueued = false;
    this.keyHeavyQueued = false;
    this.keyDashQueued = false;
    this.keyBlockJustPressed = false;
    this.keySpecialQueued = false;
    this.keyRecenterQueued = false;
    this.keyEnterQueued = false;
    this.keyStartQueued = false;
    this.keyEscapeQueued = false;
    this.keyMuteQueued = false;
    this.keyMusicMuteQueued = false;
    this.keyPlaceQueued = false;
    this.keyDummyCycleQueued = false;
    this.keyOpponentCycleQueued = false;
    this.keyAutoMeterToggleQueued = false;
    this.keyPracticeResetPosQueued = false;
    this.keyTesterToggleQueued = false;
    this.keyScaleDownQueued = false;
    this.keyScaleUpQueued = false;
    this.p2KeyLightQueued = false;
    this.p2KeyHeavyQueued = false;
    this.p2KeyDashQueued = false;
    this.p2KeyBlockJustPressed = false;
    this.p2KeySpecialQueued = false;
    this.androidCancelQueued = false;
    this.dpadUnpolledKeyDowns.clear();

    return {
      fighterInput,
      player2Input,
      player2GamepadConnected: this.p2GamepadConnected,
      player2GamepadLabel: this.p2GamepadLabel,
      recenterRequested,
      restartRequested,
      startTapped,
      pausePressed,
      navUp,
      navDown,
      navLeft,
      navRight,
      navConfirm,
      navBack,
      clashTapP1,
      clashTapP2,
      muteToggled,
      musicMuteToggled,
      placeModeToggled,
      dummyCyclePressed,
      opponentCyclePressed,
      autoMeterTogglePressed,
      practiceResetPosPressed,
      testerTogglePressed,
      scaleDelta,
      yawDelta,
      confirmPressed,
      cancelPressed,
      triggeredInputs,
      gamepadConnected: this.gamepadConnected,
      gamepadLabel: this.gamepadLabel,
    };
  }

  private getGamepadsFn(): (() => ArrayLike<Gamepad | null>) | null {
    if (typeof navigator === 'undefined') return null;
    if (typeof navigator.getGamepads === 'function') {
      return () => navigator.getGamepads();
    }
    const legacy = navigator as LegacyNavigator;
    if (typeof legacy.webkitGetGamepads === 'function') {
      return () => legacy.webkitGetGamepads!();
    }
    return null;
  }

  private hasHaptics(gp: Gamepad): boolean {
    const hasVibrationActuator = Boolean(
      gp.vibrationActuator && typeof gp.vibrationActuator.playEffect === 'function',
    );
    const xrActuator = gp.hapticActuators?.[0];
    const hasXrHaptics = Boolean(xrActuator && typeof xrActuator.pulse === 'function');
    return hasVibrationActuator || hasXrHaptics;
  }

  private formatXRSourceId(src: XRInputSource, index: number): string {
    const hand = src.handedness && src.handedness !== 'none' ? ` ${src.handedness}` : '';
    const profile = src.profiles?.[0] ?? src.targetRayMode ?? 'controller';
    return `XR${hand} (${profile}) #${index}`;
  }

  private extractXRStick(gp: Gamepad, restAxes?: readonly number[]): DeadzoneVec2 {
    const padX = gp.axes[0] ?? 0;
    const padY = gp.axes[1] ?? 0;
    if (gp.axes.length >= 4) {
      if ((restAxes?.[2] ?? 0) < -0.85 && (restAxes?.[3] ?? 0) < -0.85) {
        return { x: padX, y: padY };
      }
      const thumbX = gp.axes[2] ?? 0;
      const thumbY = gp.axes[3] ?? 0;
      if (gp.mapping === 'standard' || gp.buttons.length >= 10) {
        if (Math.hypot(padX, padY) >= this.deadzone || gp.mapping !== 'xr-standard') {
          return { x: padX, y: padY };
        }
      }
      if (Math.hypot(thumbX, thumbY) >= Math.hypot(padX, padY)) {
        return { x: thumbX, y: thumbY };
      }
    }
    return { x: padX, y: padY };
  }

  private readXrCandidateInputs(c: GamepadCandidate): {
    stickRaw: DeadzoneVec2;
    rightRaw: DeadzoneVec2;
    dpad: { up: boolean; down: boolean; left: boolean; right: boolean };
    light: boolean;
    dash: boolean;
    heavy: boolean;
    specialY: boolean;
    block: boolean;
    specialR1: boolean;
    select: boolean;
    start: boolean;
    l3: boolean;
  } {
    const pad = c.gamepad;
    const rest = this.restAxesByKey.get(c.key);
    const stickRaw = this.extractXRStick(pad, rest);
    const dpad = this.readGamepadDpad(pad, rest);

    if (pad.mapping === 'standard' || pad.buttons.length >= 10) {
      const b = this.bindings;
      const pair23Trigger = (rest?.[2] ?? 0) < -0.85 && (rest?.[3] ?? 0) < -0.85;
      const rightRaw = pair23Trigger
        ? { x: 0, y: 0 }
        : { x: pad.axes[2] ?? 0, y: pad.axes[3] ?? 0 };
      return {
        stickRaw,
        rightRaw,
        dpad,
        light: this.isPressed(pad, b.light),
        dash: this.isPressed(pad, b.dash),
        heavy: this.isPressed(pad, b.heavy),
        specialY: this.isPressed(pad, b.specialAlt),
        block: this.isPressed(pad, b.block),
        specialR1: this.isPressed(pad, b.special),
        select: this.isPressed(pad, b.select),
        start: this.isPressed(pad, b.start),
        l3: this.isPressed(pad, b.place),
      };
    }

    return {
      stickRaw,
      rightRaw: stickRaw,
      dpad,
      light: this.isPressed(pad, 0),
      block: this.isPressed(pad, 1),
      select: pad.buttons.length > 4 && this.isPressed(pad, 2),
      specialR1: this.isPressed(pad, 3),
      heavy: this.isPressed(pad, 4),
      dash: this.isPressed(pad, 5),
      specialY: false,
      start: false,
      l3: false,
    };
  }

  private applyActiveCandidate(active: GamepadCandidate | null): void {
    this.gamepadConnected = active !== null;
    this.activeGamepadIndex = active ? active.index : null;
    this.activeSource = active ? active.source : 'none';
    this.lastActiveGamepad = active ? active.gamepad : null;
    this.gamepadLabel = active ? this.formatGamepadLabel(active.id) : 'No Gamepad';
  }

  private isArrowDown(code: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'): boolean {
    return this.keysDown.has(code) || this.dpadKeyPulseTimers[code] > 0;
  }

  private collectInputs(xrSession: XRSession | null): CollectedInputs {
    const isSecureContext =
      typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;
    const fn = this.getGamepadsFn();
    const gamepadApiAvailable = fn !== null;
    let rawSlotCount = 0;

    const candidates: GamepadCandidate[] = [];
    const seenIndices = new Set<number>();

    if (fn) {
      const pads = fn();
      rawSlotCount = pads.length;
      if (pads.length > 0) {
        // Prune stale event-cached gamepads whenever the live array reports null/disconnected
        for (let i = 0; i < pads.length; i += 1) {
          const gp = pads[i];
          if (!gp || gp.connected === false) {
            this.eventGamepads.delete(i);
            continue;
          }
          seenIndices.add(gp.index);
          if (gp.axes.length > 0 || gp.buttons.length > 0) {
            candidates.push({
              key: `gp:${gp.index}`,
              source: 'gamepad',
              index: gp.index,
              id: gp.id || `Gamepad #${gp.index}`,
              gamepad: gp,
            });
          }
        }
      } else {
        // Fallback only when getGamepads() returns an empty list (rare Android wake race)
        for (const [idx, gp] of this.eventGamepads.entries()) {
          if (seenIndices.has(idx)) continue;
          if (gp.connected !== false && (gp.axes.length > 0 || gp.buttons.length > 0)) {
            candidates.push({
              key: `gp:${gp.index}`,
              source: 'gamepad',
              index: gp.index,
              id: gp.id || `Gamepad #${gp.index}`,
              gamepad: gp,
            });
          }
        }
      }
    } else {
      for (const [idx, gp] of this.eventGamepads.entries()) {
        if (seenIndices.has(idx)) continue;
        if (gp.connected !== false && (gp.axes.length > 0 || gp.buttons.length > 0)) {
          candidates.push({
            key: `gp:${gp.index}`,
            source: 'gamepad',
            index: gp.index,
            id: gp.id || `Gamepad #${gp.index}`,
            gamepad: gp,
          });
        }
      }
    }

    const xrInputSources: XRInputSourceInfo[] = [];
    if (xrSession && xrSession.inputSources) {
      for (let i = 0; i < xrSession.inputSources.length; i += 1) {
        const src = xrSession.inputSources[i];
        if (!src) continue;
        const gp = src.gamepad;
        xrInputSources.push({
          index: i,
          handedness: src.handedness || 'none',
          targetRayMode: src.targetRayMode || 'unknown',
          profiles: src.profiles ? Array.from(src.profiles) : [],
          hasGamepad: Boolean(gp),
          axesCount: gp ? gp.axes.length : 0,
          buttonsCount: gp ? gp.buttons.length : 0,
        });
        if (
          gp &&
          gp.connected !== false &&
          isPhysicalXRController(src) &&
          (gp.axes.length > 0 || gp.buttons.length > 0)
        ) {
          candidates.push({
            key: `xr:${i}`,
            source: 'xr',
            index: i,
            id: this.formatXRSourceId(src, i),
            gamepad: gp,
          });
        }
      }
    }

    return {
      candidates,
      xrInputSources,
      isSecureContext,
      gamepadApiAvailable,
      rawSlotCount,
    };
  }

  private updateAxisBaseline(key: string, axes: readonly number[]): number[] {
    let rest = this.restAxesByKey.get(key);
    if (!rest || rest.length !== axes.length) {
      rest = Array.from(axes);
      this.restAxesByKey.set(key, rest);
      return rest;
    }
    const lockedTrigger23 = (rest[2] ?? 0) < -0.85 && (rest[3] ?? 0) < -0.85;
    const lockedTrigger45 = (rest[4] ?? 0) < -0.85 && (rest[5] ?? 0) < -0.85;
    const lockedTrigger67 = (rest[6] ?? 0) < -0.85 && (rest[7] ?? 0) < -0.85;
    // Self-heal resting baseline if controller woke up while a D-pad/stick/hat was held
    for (let i = 0; i < axes.length; i += 1) {
      const v = axes[i] ?? 0;
      const inLockedTriggerPair =
        (lockedTrigger23 && (i === 2 || i === 3)) ||
        (lockedTrigger45 && (i === 4 || i === 5)) ||
        (lockedTrigger67 && (i === 6 || i === 7));
      if (!inLockedTriggerPair && Math.abs(v) < 0.15) {
        rest[i] = 0;
      } else if (i >= 8 && v > 1.1) {
        rest[i] = v;
      }
    }
    return rest;
  }

  private isQuantizedHatValue(v: number): boolean {
    return Math.abs(v) < 0.06 || Math.abs(Math.abs(v) - 1) < 0.06;
  }

  private readHatDpad(
    gp: Gamepad,
    restAxes?: readonly number[],
    requireQuantized: boolean = false,
  ): { up: boolean; down: boolean; left: boolean; right: boolean } {
    let up = false;
    let down = false;
    let left = false;
    let right = false;

    const restNearZero = (idx: number): boolean => Math.abs(restAxes?.[idx] ?? 0) < 0.25;
    const isRestingTriggerPair = (ix: number, iy: number): boolean =>
      (restAxes?.[ix] ?? 0) < -0.85 && (restAxes?.[iy] ?? 0) < -0.85;
    const pairQuantized = (ix: number, iy: number): boolean =>
      !requireQuantized ||
      (this.isQuantizedHatValue(gp.axes[ix] ?? 0) && this.isQuantizedHatValue(gp.axes[iy] ?? 0));

    // Pair 6/7: Android ABS_HAT0X/Y on 8+ axis pads regardless of mapping
    if (gp.axes.length >= 8 && !isRestingTriggerPair(6, 7) && pairQuantized(6, 7)) {
      const hatX = gp.axes[6] ?? 0;
      const hatY = gp.axes[7] ?? 0;
      if (hatX < -0.5 && hatX >= -1.05) left = true;
      if (hatX > 0.5 && hatX <= 1.05) right = true;
      if (hatY < -0.5 && hatY >= -1.05) up = true;
      if (hatY > 0.5 && hatY <= 1.05) down = true;
    }

    // Pair 4/5: 6+ axis pads (OR-merged with Pair 6/7) — safe against resting -1.0/-1.0 triggers
    // and recovers cleanly even if Frame 1 woke with a cardinal hat direction held at ±1.0
    if (gp.axes.length >= 6 && !isRestingTriggerPair(4, 5) && pairQuantized(4, 5)) {
      const pair45LooksLikeHat =
        (restNearZero(4) && restNearZero(5)) ||
        (restNearZero(4) && Math.abs(Math.abs(gp.axes[5] ?? 0) - 1) < 0.06) ||
        (restNearZero(5) && Math.abs(Math.abs(gp.axes[4] ?? 0) - 1) < 0.06);
      if (pair45LooksLikeHat) {
        const hatX = gp.axes[4] ?? 0;
        const hatY = gp.axes[5] ?? 0;
        if (hatX < -0.5 && hatX >= -1.05) left = true;
        if (hatX > 0.5 && hatX <= 1.05) right = true;
        if (hatY < -0.5 && hatY >= -1.05) up = true;
        if (hatY > 0.5 && hatY <= 1.05) down = true;
      }
    }

    // Pair 2/3: 4-axis non-standard mini / D-pad-only controllers (or quantized cardinal hat when B12..15 absent/unpressed)
    const dpadButtonsActive =
      this.isPressed(gp, 12) ||
      this.isPressed(gp, 13) ||
      this.isPressed(gp, 14) ||
      this.isPressed(gp, 15);
    const pair23Eligible =
      gp.buttons.length < 12 ||
      (!dpadButtonsActive &&
        this.isQuantizedHatValue(gp.axes[2] ?? 0) &&
        this.isQuantizedHatValue(gp.axes[3] ?? 0));
    if (
      gp.axes.length === 4 &&
      gp.mapping !== 'standard' &&
      pair23Eligible &&
      !isRestingTriggerPair(2, 3) &&
      restNearZero(2) &&
      restNearZero(3) &&
      pairQuantized(2, 3)
    ) {
      const hatX = gp.axes[2] ?? 0;
      const hatY = gp.axes[3] ?? 0;
      if (hatX < -0.65 && hatX >= -1.05) left = true;
      if (hatX > 0.65 && hatX <= 1.05) right = true;
      if (hatY < -0.65 && hatY >= -1.05) up = true;
      if (hatY > 0.65 && hatY <= 1.05) down = true;
    }

    // Pair 0/1: Split 2-axis D-pad-only HID node (digital -1/0/+1 only)
    if (
      gp.axes.length === 2 &&
      gp.buttons.length < 4 &&
      gp.mapping !== 'standard' &&
      !isRestingTriggerPair(0, 1) &&
      this.isQuantizedHatValue(gp.axes[0] ?? 0) &&
      this.isQuantizedHatValue(gp.axes[1] ?? 0) &&
      (restNearZero(0) || restNearZero(1))
    ) {
      const hatX = gp.axes[0] ?? 0;
      const hatY = gp.axes[1] ?? 0;
      if (hatX < -0.65 && hatX >= -1.05) left = true;
      if (hatX > 0.65 && hatX <= 1.05) right = true;
      if (hatY < -0.65 && hatY >= -1.05) up = true;
      if (hatY > 0.65 && hatY <= 1.05) down = true;
    }

    // Single-axis 8-way POV hat on axes[9] (10+ axes) or axes[8] (9 axes), neutral > 1.1 (~3.2857)
    const povIdx = gp.axes.length >= 10 ? 9 : gp.axes.length === 9 ? 8 : -1;
    if (povIdx >= 0 && (restAxes?.[povIdx] ?? 0) > 1.1) {
      const v = gp.axes[povIdx] ?? 3.2857;
      if (v >= -1.05 && v <= 1.05) {
        if (v <= -0.75 || v >= 0.85) up = true;
        if (v >= -0.80 && v <= -0.05) right = true;
        if (v >= -0.20 && v <= 0.50) down = true;
        if (v >= 0.35 && v <= 1.05) left = true;
      }
    }

    return { up, down, left, right };
  }

  private readGamepadDpad(
    gp: Gamepad,
    restAxes?: readonly number[],
  ): { up: boolean; down: boolean; left: boolean; right: boolean } {
    const hat = this.readHatDpad(gp, restAxes);
    const b = this.bindings;
    return {
      up: this.isPressed(gp, b.dpadUp) || hat.up,
      down: this.isPressed(gp, b.dpadDown) || hat.down,
      left: this.isPressed(gp, b.dpadLeft) || hat.left,
      right: this.isPressed(gp, b.dpadRight) || hat.right,
    };
  }

  private readCandidateDpad(
    c: GamepadCandidate,
  ): { up: boolean; down: boolean; left: boolean; right: boolean } {
    const hat = this.readHatDpad(
      c.gamepad,
      this.restAxesByKey.get(c.key),
      this.isSuspectComposite(c),
    );
    const b = this.bindings;
    return {
      up: this.isCandidateButtonPressed(c, b.dpadUp) || hat.up,
      down: this.isCandidateButtonPressed(c, b.dpadDown) || hat.down,
      left: this.isCandidateButtonPressed(c, b.dpadLeft) || hat.left,
      right: this.isCandidateButtonPressed(c, b.dpadRight) || hat.right,
    };
  }

  private isSuspectComposite(c: GamepadCandidate): boolean {
    return (
      c.source === 'gamepad' &&
      c.gamepad.mapping !== 'standard' &&
      !KNOWN_GAMEPAD_ID_RE.test(c.id) &&
      SUSPECT_COMPOSITE_ID_RE.test(c.id)
    );
  }

  private updateButtonBaseline(c: GamepadCandidate): void {
    let restSet = this.verifiedRestButtonsByKey.get(c.key);
    if (!restSet) {
      restSet = new Set<number>();
      this.verifiedRestButtonsByKey.set(c.key, restSet);
    }
    const buttons = c.gamepad.buttons;
    for (let i = 0; i < buttons.length; i += 1) {
      const b = buttons[i];
      if (b && !b.pressed && b.value < 0.15) {
        restSet.add(i);
      }
    }
  }

  private isCandidateButtonPressed(c: GamepadCandidate, index: number): boolean {
    if (!this.isSuspectComposite(c)) {
      return this.isPressed(c.gamepad, index);
    }
    const btn = c.gamepad.buttons[index];
    if (!btn) return false;
    const verified = this.verifiedRestButtonsByKey.get(c.key)?.has(index) === true;
    if (!verified) return false;
    return Boolean(btn.pressed) || btn.value > 0.88;
  }

  private canReadCandidateLeftStick(
    c: GamepadCandidate,
    hasNonSuspectBtPad: boolean,
  ): boolean {
    if (!this.isSuspectComposite(c)) return true;
    if (hasNonSuspectBtPad) return false;
    const rest = this.restAxesByKey.get(c.key);
    return (
      c.gamepad.buttons.length >= 10 &&
      c.gamepad.axes.length >= 4 &&
      Math.abs(rest?.[0] ?? 1) < 0.12 &&
      Math.abs(rest?.[1] ?? 1) < 0.12
    );
  }

  private scoreCandidate(c: GamepadCandidate): number {
    const gp = c.gamepad;
    const isStrictSensor = STRICT_SENSOR_ID_RE.test(c.id);
    const isSuspect = this.isSuspectComposite(c);
    let score = 0;
    if (gp.mapping === 'standard') score += 60;
    else if (gp.mapping === 'xr-standard') score += 55;
    if (!isStrictSensor && !isSuspect && gp.buttons.length >= 12 && gp.axes.length >= 4) {
      score += 40;
    }
    score += Math.min(gp.buttons.length, 20) * 1.5 + Math.min(gp.axes.length, 8) * 1.5;
    if (c.source === 'xr' && gp.buttons.length >= 10) score += 15;
    if (c.source === 'gamepad' && !isStrictSensor && !isSuspect && gp.buttons.length >= 10) {
      score += 25;
    }
    if (gp.timestamp > 0) score += 4;
    if (KNOWN_GAMEPAD_ID_RE.test(c.id)) score += 45;
    if (isStrictSensor) score -= 120;
    if (isSuspect) score -= HMD_HOST_ID_RE.test(c.id) ? 95 : 50;
    return score;
  }

  private detectCandidateActivity(c: GamepadCandidate): boolean {
    const gp = c.gamepad;
    const isSuspect = this.isSuspectComposite(c);
    const rest = this.updateAxisBaseline(c.key, gp.axes);
    this.updateButtonBaseline(c);

    let active = false;
    for (let i = 0; i < gp.buttons.length; i += 1) {
      if (this.isCandidateButtonPressed(c, i)) {
        active = true;
        break;
      }
    }

    if (!active) {
      const hat = this.readHatDpad(gp, rest, isSuspect);
      if (hat.up || hat.down || hat.left || hat.right) {
        active = true;
      }
    }

    if (!active && !isSuspect) {
      const stickThreshold = Math.max(this.deadzone, 0.25);
      if (Math.abs(rest[0] ?? 0) < 0.25 && Math.abs(rest[1] ?? 0) < 0.25) {
        const mag01 = Math.hypot(gp.axes[0] ?? 0, gp.axes[1] ?? 0);
        if (mag01 > stickThreshold && mag01 <= 1.45) {
          active = true;
        }
      }
      if (
        !active &&
        (c.source === 'xr' || gp.mapping === 'xr-standard') &&
        gp.axes.length >= 4 &&
        Math.abs(rest[2] ?? 0) < 0.25 &&
        Math.abs(rest[3] ?? 0) < 0.25
      ) {
        const mag23 = Math.hypot(gp.axes[2] ?? 0, gp.axes[3] ?? 0);
        if (mag23 > stickThreshold && mag23 <= 1.45) {
          active = true;
        }
      }
    }

    const prev = this.prevAxesByKey.get(c.key);
    if (!active && !isSuspect) {
      if (prev && prev.length === gp.axes.length) {
        for (let i = 0; i < gp.axes.length; i += 1) {
          if (Math.abs((gp.axes[i] ?? 0) - (prev[i] ?? 0)) > AXIS_DELTA_ACTIVITY_THRESHOLD) {
            active = true;
            break;
          }
        }
      }
    }

    this.prevAxesByKey.set(c.key, Array.from(gp.axes));
    return active;
  }

  private selectCandidate(candidates: GamepadCandidate[]): GamepadCandidate | null {
    const liveKeys = new Set(candidates.map((c) => c.key));
    for (const key of Array.from(this.prevAxesByKey.keys())) {
      if (!liveKeys.has(key)) {
        this.prevAxesByKey.delete(key);
        this.restAxesByKey.delete(key);
        this.verifiedRestButtonsByKey.delete(key);
      }
    }
    for (const key of Array.from(this.restAxesByKey.keys())) {
      if (!liveKeys.has(key)) {
        this.restAxesByKey.delete(key);
      }
    }
    for (const key of Array.from(this.verifiedRestButtonsByKey.keys())) {
      if (!liveKeys.has(key)) {
        this.verifiedRestButtonsByKey.delete(key);
      }
    }

    if (candidates.length === 0) {
      return null;
    }

    const activeSet = new Set<string>();
    for (const c of candidates) {
      if (this.detectCandidateActivity(c)) {
        activeSet.add(c.key);
      }
    }

    // 1. Manual pin override (allows inspecting any raw device inside Controller Tester)
    if (this.preferredDeviceKey !== null) {
      const pinned = candidates.find((c) => c.key === this.preferredDeviceKey);
      if (pinned) {
        return pinned;
      }
      this.preferredDeviceKey = null;
    }

    // Reject strict kernel sensor nodes when auto-selecting
    const selectable = candidates.filter((c) => this.isAutoSelectableCandidate(c));
    if (selectable.length === 0) {
      return null;
    }

    // 2. Auto-switch on live button/axis/D-pad activity (prefer highest-scoring usable BT gamepad over XR pointer)
    if (activeSet.size > 0) {
      const activeBtPads = selectable
        .filter((c) => activeSet.has(c.key) && this.isUsableBtGamepad(c))
        .sort((a, b) => this.scoreCandidate(b) - this.scoreCandidate(a));
      if (activeBtPads.length > 0) {
        this.lastActiveDeviceKey = activeBtPads[0].key;
        return activeBtPads[0];
      }
      if (this.lastActiveDeviceKey && activeSet.has(this.lastActiveDeviceKey)) {
        const stickyActive = selectable.find((c) => c.key === this.lastActiveDeviceKey);
        if (stickyActive) return stickyActive;
      }
      const firstActive = selectable.find((c) => activeSet.has(c.key));
      if (firstActive) {
        this.lastActiveDeviceKey = firstActive.key;
        return firstActive;
      }
    }

    // 3. Keep sticky last-active slot unless shadowed by a real/non-suspect BT pad
    let best = selectable[0];
    let bestScore = this.scoreCandidate(best);
    for (let i = 1; i < selectable.length; i += 1) {
      const score = this.scoreCandidate(selectable[i]);
      if (score > bestScore) {
        best = selectable[i];
        bestScore = score;
      }
    }

    if (this.lastActiveDeviceKey) {
      const last = selectable.find((c) => c.key === this.lastActiveDeviceKey);
      if (last) {
        const lastScore = this.scoreCandidate(last);
        const shadowedByBt =
          (last.source === 'xr' && this.isUsableBtGamepad(best)) ||
          (this.isSuspectComposite(last) &&
            bestScore > lastScore &&
            this.isUsableBtGamepad(best));
        if (!shadowedByBt && (lastScore >= 0 || bestScore < 80)) {
          return last;
        }
      }
    }

    // 4. Highest-scoring auto-selectable candidate
    this.lastActiveDeviceKey = best.key;
    return best;
  }

  private isUsableBtGamepad(c: GamepadCandidate): boolean {
    if (c.source !== 'gamepad') return false;
    const gp = c.gamepad;
    if (STRICT_SENSOR_ID_RE.test(c.id)) {
      return KNOWN_GAMEPAD_ID_RE.test(c.id) && gp.buttons.length >= 12;
    }
    return gp.axes.length >= 1 || gp.buttons.length >= 1;
  }

  private isAutoSelectableCandidate(c: GamepadCandidate): boolean {
    return c.source === 'xr' ? true : this.isUsableBtGamepad(c);
  }

  private buildCompactDebugLine(
    collected: CollectedInputs,
    active: GamepadCandidate | null,
    navX: number,
    navY: number,
  ): string {
    const srcPart = active
      ? `${active.key}(${active.gamepad.mapping || 'raw'})[${collected.candidates.length}]`
      : `none[${collected.candidates.length}/${collected.xrInputSources.length}xr]`;

    const inspectPads: GamepadCandidate[] = active ? [active] : [];
    for (const c of collected.candidates) {
      if (c !== active && (this.isUsableBtGamepad(c) || c.source === 'xr')) {
        inspectPads.push(c);
      }
    }

    const axisItems: string[] = [];
    for (const c of inspectPads) {
      const prefix = c === active ? '' : `${c.key}:`;
      const axes = c.gamepad.axes;
      for (let i = 0; i < axes.length && axisItems.length < 4; i += 1) {
        const v = axes[i] ?? 0;
        if (Math.abs(v) > 0.25) {
          axisItems.push(`${prefix}${i}:${v.toFixed(1)}`);
        }
      }
    }
    if (axisItems.length === 0 && active && active.gamepad.axes.length > 0) {
      const a0 = (active.gamepad.axes[0] ?? 0).toFixed(1);
      const a1 = (active.gamepad.axes[1] ?? 0).toFixed(1);
      axisItems.push(`${a0},${a1}`);
    }
    const axPart = axisItems.length > 0 ? axisItems.join(',') : '-';

    const dpDirs = `${navY < 0 ? 'U' : ''}${navY > 0 ? 'D' : ''}${navX < 0 ? 'L' : ''}${navX > 0 ? 'R' : ''}` || '-';

    const btns: string[] = [];
    for (const c of inspectPads) {
      const prefix = c === active ? '' : `${c.key}:`;
      for (let i = 0; i < c.gamepad.buttons.length && btns.length < 5; i += 1) {
        if (this.isCandidateButtonPressed(c, i)) {
          btns.push(`${prefix}${i}`);
        }
      }
    }
    const btnPart = btns.length > 0 ? btns.join(',') : '-';

    const k = this.lastKeyEvent;
    const keyPart = k ? `${k.key}/${k.keyCode}` : '-';
    const xrPart =
      collected.xrInputSources.length > 0
        ? ` | XR:${collected.xrInputSources.map((s) => `${s.targetRayMode}:${s.axesCount}a/${s.buttonsCount}b`).join(',')}`
        : '';
    const hidState = this.webHid.getState();
    const hidPart = hidState.connected
      ? ` | HID:${hidState.reportCount}(${hidState.leftStick.x.toFixed(1)},${hidState.leftStick.y.toFixed(1)})`
      : '';
    const bridgeState = this.remoteBridge.getState();
    const bridgePart = bridgeState.active
      ? ` | BRG:${bridgeState.source === 'adb-evdev' ? 'adb' : 'web'}:${bridgeState.packetCount}(${bridgeState.leftStick.x.toFixed(1)},${bridgeState.leftStick.y.toFixed(1)})`
      : '';

    return `SRC:${srcPart} | AX:${axPart} | DP:${dpDirs} | BTN:${btnPart} | KEY:${keyPart}${xrPart}${hidPart}${bridgePart}`;
  }

  private getActiveAndroidActions(): string[] {
    const actions: string[] = [];
    for (const action of Object.keys(this.androidActionPulseTimers) as AndroidGamepadKeyAction[]) {
      if (this.androidActionPulseTimers[action] > 0 || (action === 'block' && this.androidBlockHeld)) {
        actions.push(action);
      }
    }
    return actions;
  }

  private buildEmptyDiagnostics(): GamepadDiagnosticsSnapshot {
    const isSecureContext =
      typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;
    const gamepadApiAvailable = this.getGamepadsFn() !== null;
    const bridgeState = this.remoteBridge?.getState();
    return {
      connected: false,
      activeIndex: null,
      activeKey: null,
      activeSource: 'none',
      pinnedDeviceKey: this.preferredDeviceKey,
      activeId: '',
      mapping: 'none',
      hasVibration: false,
      deadzone: this.deadzone,
      isSecureContext,
      gamepadApiAvailable,
      rawSlotCount: 0,
      connectedEventCount: this.connectedEventCount,
      xrInputSources: [],
      lastKeyEvent: this.lastKeyEvent,
      devices: [],
      leftStickRaw: { x: 0, y: 0 },
      leftStickOut: { x: 0, y: 0 },
      rightStickRaw: { x: 0, y: 0 },
      rightStickOut: { x: 0, y: 0 },
      axes: [],
      buttons: [],
      decodedDpad: { up: false, down: false, left: false, right: false },
      activeKeys: [],
      activeAndroidActions: [],
      webHidSupported: this.webHid?.isSupported() ?? false,
      webHidConnected: false,
      webHidDeviceName: '',
      webHidReportCount: 0,
      bridgeStreamConnected: bridgeState?.streamConnected ?? false,
      bridgeActive: false,
      bridgeSource: 'none',
      bridgeDeviceName: bridgeState?.deviceName ?? '',
      bridgePacketCount: bridgeState?.packetCount ?? 0,
    };
  }

  private captureDiagnostics(
    collected: CollectedInputs,
    active: GamepadCandidate | null,
  ): GamepadDiagnosticsSnapshot {
    const hidState = this.webHid.getState();
    const hidLive =
      this.preferredDeviceKey === null &&
      hidState.connected &&
      hidState.reportCount > 0;
    const hidMeta = {
      webHidSupported: hidState.supported,
      webHidConnected: hidState.connected,
      webHidDeviceName: hidState.deviceName,
      webHidReportCount: hidState.reportCount,
    };
    const bridgeState = this.remoteBridge.getState();
    const bridgeLive = this.preferredDeviceKey === null && bridgeState.active;
    const bridgeMeta = {
      bridgeStreamConnected: bridgeState.streamConnected,
      bridgeActive: bridgeState.active,
      bridgeSource: bridgeState.source,
      bridgeDeviceName: bridgeState.deviceName,
      bridgePacketCount: bridgeState.packetCount,
    };

    const devices: GamepadDeviceInfo[] = collected.candidates.map((c) => ({
      key: c.key,
      source: c.source,
      index: c.index,
      id: c.id,
      mapping: c.gamepad.mapping || 'non-standard',
      axesCount: c.gamepad.axes.length,
      buttonsCount: c.gamepad.buttons.length,
      active: active !== null && c.key === active.key,
      pinned: this.preferredDeviceKey !== null && c.key === this.preferredDeviceKey,
      hasVibration: this.hasHaptics(c.gamepad),
      timestamp: c.gamepad.timestamp || 0,
    }));

    const activeKeys: string[] = [];
    for (const [code, label] of TRACKED_KEY_LABELS) {
      const isDown =
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
          ? this.isArrowDown(code)
          : this.keysDown.has(code);
      if (isDown) {
        activeKeys.push(label);
      }
    }

    const activeAndroidActions = this.getActiveAndroidActions();

    const decodedDpad = {
      up: this.isArrowDown('ArrowUp'),
      down: this.isArrowDown('ArrowDown'),
      left: this.isArrowDown('ArrowLeft'),
      right: this.isArrowDown('ArrowRight'),
    };
    if (hidLive) {
      decodedDpad.up = decodedDpad.up || hidState.dpad.up;
      decodedDpad.down = decodedDpad.down || hidState.dpad.down;
      decodedDpad.left = decodedDpad.left || hidState.dpad.left;
      decodedDpad.right = decodedDpad.right || hidState.dpad.right;
    }
    if (bridgeLive) {
      decodedDpad.up = decodedDpad.up || bridgeState.dpad.up;
      decodedDpad.down = decodedDpad.down || bridgeState.dpad.down;
      decodedDpad.left = decodedDpad.left || bridgeState.dpad.left;
      decodedDpad.right = decodedDpad.right || bridgeState.dpad.right;
    }
    const usableBtPads = collected.candidates.filter((c) => this.isUsableBtGamepad(c));
    const xrCandidates = collected.candidates.filter((c) => c.source === 'xr');
    if (active) {
      const d = this.readCandidateDpad(active);
      decodedDpad.up = decodedDpad.up || d.up;
      decodedDpad.down = decodedDpad.down || d.down;
      decodedDpad.left = decodedDpad.left || d.left;
      decodedDpad.right = decodedDpad.right || d.right;
      if (this.preferredDeviceKey === null) {
        for (const other of usableBtPads) {
          if (other.key === active.key) continue;
          const od = this.readCandidateDpad(other);
          decodedDpad.up = decodedDpad.up || od.up;
          decodedDpad.down = decodedDpad.down || od.down;
          decodedDpad.left = decodedDpad.left || od.left;
          decodedDpad.right = decodedDpad.right || od.right;
        }
        for (const other of xrCandidates) {
          if (other.key === active.key) continue;
          const od = this.readGamepadDpad(other.gamepad, this.restAxesByKey.get(other.key));
          decodedDpad.up = decodedDpad.up || od.up;
          decodedDpad.down = decodedDpad.down || od.down;
          decodedDpad.left = decodedDpad.left || od.left;
          decodedDpad.right = decodedDpad.right || od.right;
        }
      }
    }

    if (!active) {
      if (hidLive) {
        return {
          ...this.buildEmptyDiagnostics(),
          ...hidMeta,
          ...bridgeMeta,
          connected: true,
          activeId: hidState.deviceName || 'Direct HID',
          mapping: 'webhid',
          isSecureContext: collected.isSecureContext,
          gamepadApiAvailable: collected.gamepadApiAvailable,
          rawSlotCount: collected.rawSlotCount,
          connectedEventCount: this.connectedEventCount,
          xrInputSources: collected.xrInputSources,
          lastKeyEvent: this.lastKeyEvent,
          devices,
          leftStickRaw: { ...hidState.leftStick },
          leftStickOut: applyRadialDeadzone(
            hidState.leftStick.x,
            hidState.leftStick.y,
            this.deadzone,
          ),
          rightStickRaw: { ...hidState.rightStick },
          rightStickOut: applyRadialDeadzone(
            hidState.rightStick.x,
            hidState.rightStick.y,
            this.deadzone,
          ),
          axes: [
            hidState.leftStick.x,
            hidState.leftStick.y,
            hidState.rightStick.x,
            hidState.rightStick.y,
          ],
          buttons: hidState.buttons.map((pressed, index) => ({
            index,
            pressed,
            value: pressed ? 1 : 0,
          })),
          decodedDpad,
          activeKeys,
          activeAndroidActions,
        };
      }
      if (bridgeLive) {
        const rawBtns =
          bridgeState.rawButtons.length > 0
            ? bridgeState.rawButtons
            : [
                bridgeState.buttons.light,
                bridgeState.buttons.dash,
                bridgeState.buttons.heavy,
                bridgeState.buttons.specialAlt,
                bridgeState.buttons.block,
                bridgeState.buttons.special,
                false,
                false,
                bridgeState.buttons.select,
                bridgeState.buttons.start,
                bridgeState.buttons.place,
                false,
                bridgeState.dpad.up,
                bridgeState.dpad.down,
                bridgeState.dpad.left,
                bridgeState.dpad.right,
              ];
        return {
          ...this.buildEmptyDiagnostics(),
          ...hidMeta,
          ...bridgeMeta,
          connected: true,
          activeId:
            bridgeState.deviceName ||
            (bridgeState.source === 'adb-evdev' ? 'AR Bridge (ADB)' : 'AR Relay'),
          mapping: bridgeState.source,
          isSecureContext: collected.isSecureContext,
          gamepadApiAvailable: collected.gamepadApiAvailable,
          rawSlotCount: collected.rawSlotCount,
          connectedEventCount: this.connectedEventCount,
          xrInputSources: collected.xrInputSources,
          lastKeyEvent: this.lastKeyEvent,
          devices,
          leftStickRaw: { ...bridgeState.leftStick },
          leftStickOut: applyRadialDeadzone(
            bridgeState.leftStick.x,
            bridgeState.leftStick.y,
            this.deadzone,
          ),
          rightStickRaw: { ...bridgeState.rightStick },
          rightStickOut: applyRadialDeadzone(
            bridgeState.rightStick.x,
            bridgeState.rightStick.y,
            this.deadzone,
          ),
          axes: [
            bridgeState.leftStick.x,
            bridgeState.leftStick.y,
            bridgeState.rightStick.x,
            bridgeState.rightStick.y,
          ],
          buttons: rawBtns.map((pressed, index) => ({
            index,
            pressed,
            value: pressed ? 1 : 0,
          })),
          decodedDpad,
          activeKeys,
          activeAndroidActions,
        };
      }
      return {
        ...this.buildEmptyDiagnostics(),
        ...hidMeta,
        ...bridgeMeta,
        isSecureContext: collected.isSecureContext,
        gamepadApiAvailable: collected.gamepadApiAvailable,
        rawSlotCount: collected.rawSlotCount,
        connectedEventCount: this.connectedEventCount,
        xrInputSources: collected.xrInputSources,
        lastKeyEvent: this.lastKeyEvent,
        devices,
        decodedDpad,
        activeKeys,
        activeAndroidActions,
      };
    }

    const activeGp = active.gamepad;
    const isXRStick = active.source === 'xr' || activeGp.mapping === 'xr-standard';
    const hasNonSuspectBtPad = usableBtPads.some((c) => !this.isSuspectComposite(c));
    let leftRaw = isXRStick
      ? this.extractXRStick(activeGp, this.restAxesByKey.get(active.key))
      : this.preferredDeviceKey !== null ||
          this.canReadCandidateLeftStick(active, hasNonSuspectBtPad)
        ? { x: activeGp.axes[0] ?? 0, y: activeGp.axes[1] ?? 0 }
        : { x: 0, y: 0 };
    if (this.preferredDeviceKey === null && Math.hypot(leftRaw.x, leftRaw.y) < this.deadzone) {
      let bestMag = Math.hypot(leftRaw.x, leftRaw.y);
      for (const other of usableBtPads) {
        if (other.key === active.key) continue;
        if (!this.canReadCandidateLeftStick(other, hasNonSuspectBtPad)) continue;
        const ox = other.gamepad.axes[0] ?? 0;
        const oy = other.gamepad.axes[1] ?? 0;
        const omag = Math.hypot(ox, oy);
        if (omag > bestMag) {
          bestMag = omag;
          leftRaw = { x: ox, y: oy };
        }
      }
      for (const other of xrCandidates) {
        if (other.key === active.key) continue;
        const oStick = this.extractXRStick(other.gamepad, this.restAxesByKey.get(other.key));
        const omag = Math.hypot(oStick.x, oStick.y);
        if (omag > bestMag) {
          bestMag = omag;
          leftRaw = oStick;
        }
      }
    }
    let rx = activeGp.axes[2] ?? 0;
    let ry = activeGp.axes[3] ?? 0;
    if (hidLive) {
      if (Math.hypot(hidState.leftStick.x, hidState.leftStick.y) > Math.hypot(leftRaw.x, leftRaw.y)) {
        leftRaw = { ...hidState.leftStick };
      }
      if (Math.hypot(hidState.rightStick.x, hidState.rightStick.y) > Math.hypot(rx, ry)) {
        rx = hidState.rightStick.x;
        ry = hidState.rightStick.y;
      }
    }
    if (bridgeLive) {
      if (
        Math.hypot(bridgeState.leftStick.x, bridgeState.leftStick.y) >
        Math.hypot(leftRaw.x, leftRaw.y)
      ) {
        leftRaw = { ...bridgeState.leftStick };
      }
      if (
        Math.hypot(bridgeState.rightStick.x, bridgeState.rightStick.y) > Math.hypot(rx, ry)
      ) {
        rx = bridgeState.rightStick.x;
        ry = bridgeState.rightStick.y;
      }
    }

    const buttons: GamepadButtonReading[] = [];
    if (this.preferredDeviceKey !== null) {
      for (let i = 0; i < activeGp.buttons.length; i += 1) {
        const b = activeGp.buttons[i];
        buttons.push({
          index: i,
          pressed: Boolean(b?.pressed),
          value: typeof b?.value === 'number' ? b.value : 0,
        });
      }
    } else {
      const mergePads: GamepadCandidate[] = [active];
      for (const other of usableBtPads) {
        if (other.key !== active.key) mergePads.push(other);
      }
      for (const other of xrCandidates) {
        if (other.key !== active.key) mergePads.push(other);
      }
      let maxButtons = 0;
      for (const cand of mergePads) {
        if (cand.gamepad.buttons.length > maxButtons) {
          maxButtons = cand.gamepad.buttons.length;
        }
      }
      for (let i = 0; i < maxButtons; i += 1) {
        let pressed = false;
        let maxVal = 0;
        for (const cand of mergePads) {
          const b = cand.gamepad.buttons[i];
          if (!b) continue;
          if (this.isSuspectComposite(cand)) {
            const verified = this.verifiedRestButtonsByKey.get(cand.key)?.has(i) === true;
            if (!verified) continue;
            const p = this.isCandidateButtonPressed(cand, i);
            const val = p && typeof b.value === 'number' ? b.value : 0;
            pressed = pressed || p;
            if (val > maxVal) maxVal = val;
          } else {
            const p = Boolean(b.pressed);
            const val = typeof b.value === 'number' ? b.value : 0;
            pressed = pressed || p;
            if (val > maxVal) maxVal = val;
          }
        }
        buttons.push({ index: i, pressed, value: maxVal });
      }
    }

    return {
      ...hidMeta,
      ...bridgeMeta,
      connected: true,
      activeIndex: active.index,
      activeKey: active.key,
      activeSource: active.source,
      pinnedDeviceKey: this.preferredDeviceKey,
      activeId: active.id,
      mapping: activeGp.mapping || 'non-standard',
      hasVibration: this.hasHaptics(activeGp),
      deadzone: this.deadzone,
      isSecureContext: collected.isSecureContext,
      gamepadApiAvailable: collected.gamepadApiAvailable,
      rawSlotCount: collected.rawSlotCount,
      connectedEventCount: this.connectedEventCount,
      xrInputSources: collected.xrInputSources,
      lastKeyEvent: this.lastKeyEvent,
      devices,
      leftStickRaw: leftRaw,
      leftStickOut: applyRadialDeadzone(leftRaw.x, leftRaw.y, this.deadzone),
      rightStickRaw: { x: rx, y: ry },
      rightStickOut: applyRadialDeadzone(rx, ry, this.deadzone),
      axes: Array.from(activeGp.axes),
      buttons,
      decodedDpad,
      activeKeys,
      activeAndroidActions,
    };
  }

  private projectMovementToArena(
    inputX: number,
    inputZ: number,
    cameraWorldQuat: THREE.Quaternion,
    arenaWorldQuat: THREE.Quaternion,
  ): { moveX: number; moveZ: number } {
    if (inputX === 0 && inputZ === 0) {
      return { moveX: 0, moveZ: 0 };
    }

    this.camForward.set(0, 0, -1).applyQuaternion(cameraWorldQuat);
    this.camForward.y = 0;
    if (this.camForward.lengthSq() < 1e-4) {
      this.camForward.set(0, 0, -1);
    } else {
      this.camForward.normalize();
    }

    this.camRight.set(1, 0, 0).applyQuaternion(cameraWorldQuat);
    this.camRight.y = 0;
    if (this.camRight.lengthSq() < 1e-4) {
      this.camRight.set(1, 0, 0);
    } else {
      this.camRight.normalize();
    }

    this.arenaInvQuat.copy(arenaWorldQuat).invert();
    this.localForward.copy(this.camForward).applyQuaternion(this.arenaInvQuat);
    this.localRight.copy(this.camRight).applyQuaternion(this.arenaInvQuat);

    this.localForward.y = 0;
    this.localRight.y = 0;
    if (this.localForward.lengthSq() > 1e-4) this.localForward.normalize();
    if (this.localRight.lengthSq() > 1e-4) this.localRight.normalize();

    const mx = this.localRight.x * inputX + this.localForward.x * -inputZ;
    const mz = this.localRight.z * inputX + this.localForward.z * -inputZ;
    const len = Math.hypot(mx, mz);
    const scale = Math.min(1, Math.hypot(inputX, inputZ));
    if (len < 1e-4) {
      return { moveX: 0, moveZ: 0 };
    }
    return {
      moveX: (mx / len) * scale,
      moveZ: (mz / len) * scale,
    };
  }

  private isPressed(gp: Gamepad, index: number): boolean {
    const btn = gp.buttons[index];
    if (!btn) return false;
    return Boolean(btn.pressed) || btn.value > 0.72;
  }

  private formatGamepadLabel(id: string): string {
    const clean = id.replace(/\(.*\)/g, '').trim();
    if (!clean) return 'Gamepad Connected';
    return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean;
  }

  private resolveAndroidGamepadKeyAction(e: KeyboardEvent): AndroidGamepadKeyAction | null {
    const key = e.key ?? '';
    const code = e.code ?? '';

    if (key.startsWith('Gamepad')) {
      switch (key) {
        case 'GamepadA':
        case 'GamepadButtonA':
          return 'light';
        case 'GamepadB':
        case 'GamepadButtonB':
          return 'dash';
        case 'GamepadX':
        case 'GamepadButtonX':
          return 'heavy';
        case 'GamepadY':
        case 'GamepadButtonY':
        case 'GamepadR1':
        case 'GamepadRB':
        case 'GamepadButtonR1':
          return 'special';
        case 'GamepadL1':
        case 'GamepadLB':
        case 'GamepadButtonL1':
          return 'block';
        case 'GamepadStart':
        case 'GamepadButtonStart':
          return 'start';
        case 'GamepadSelect':
        case 'GamepadButtonSelect':
          return 'recenter';
        default:
          return null;
      }
    }

    const keyUnidentified = key === '' || key === 'Unidentified';
    if (!keyUnidentified || code.startsWith('Key') || code.startsWith('Digit') || code.startsWith('Numpad')) {
      return null;
    }

    switch (e.keyCode) {
      case 96:
        return 'light';
      case 97:
        return 'dash';
      case 99:
        return 'heavy';
      case 100:
      case 103:
        return 'special';
      case 102:
        return 'block';
      case 108:
        return 'start';
      case 109:
        return 'recenter';
      default:
        return null;
    }
  }

  private normalizeKeyCode(e: KeyboardEvent): string {
    const rawCode = e.code ?? '';
    const key = e.key ?? '';

    // Normalize D-pad names BEFORE returning rawCode so e.code === 'DPadUp' / 'GamepadDPadUp' work
    for (const candidate of [rawCode, key]) {
      switch (candidate) {
        case 'ArrowUp':
        case 'DPadUp':
        case 'GamepadDPadUp':
        case 'Up':
          return 'ArrowUp';
        case 'ArrowDown':
        case 'DPadDown':
        case 'GamepadDPadDown':
        case 'Down':
          return 'ArrowDown';
        case 'ArrowLeft':
        case 'DPadLeft':
        case 'GamepadDPadLeft':
        case 'Left':
          return 'ArrowLeft';
        case 'ArrowRight':
        case 'DPadRight':
        case 'GamepadDPadRight':
        case 'Right':
          return 'ArrowRight';
        default:
          break;
      }
    }

    const isAlphaOrNumpad = rawCode.startsWith('Key') || rawCode.startsWith('Numpad');
    if (!isAlphaOrNumpad) {
      switch (e.keyCode) {
        case 19:
        case 38:
          return 'ArrowUp';
        case 20:
        case 40:
          return 'ArrowDown';
        case 21:
        case 37:
          return 'ArrowLeft';
        case 22:
        case 39:
          return 'ArrowRight';
        default:
          break;
      }
    }

    if (rawCode && rawCode !== 'Unidentified') {
      return rawCode;
    }
    return rawCode;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLInputElement | HTMLElement | null;
    if (
      target &&
      (target.tagName === 'TEXTAREA' ||
        target.isContentEditable ||
        (target.tagName === 'INPUT' &&
          (target as HTMLInputElement).type !== 'checkbox' &&
          (target as HTMLInputElement).type !== 'range'))
    ) {
      return;
    }

    const rawCode = e.code ?? '';
    const key = e.key ?? '';
    const code = this.normalizeKeyCode(e);
    this.lastKeyEvent = {
      key: key || '(empty)',
      code: rawCode || '(empty)',
      keyCode: e.keyCode || 0,
      timestamp: Date.now(),
    };
    this.lastDiagnostics.lastKeyEvent = this.lastKeyEvent;

    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Backspace'
    ) {
      e.preventDefault();
    }

    const androidAction = this.resolveAndroidGamepadKeyAction(e);
    this.debugObserver?.onKeyEvent?.({
      type: 'keydown',
      key: key || '(empty)',
      code: rawCode || '(empty)',
      keyCode: e.keyCode || 0,
      repeat: Boolean(e.repeat),
      isTrusted: Boolean(e.isTrusted),
      normalizedCode: code,
      androidAction,
    });
    if (androidAction) {
      this.androidActionPulseTimers[androidAction] = 0.14;
      if (androidAction === 'block') {
        this.androidBlockHeld = true;
      }
    }

    if (!e.repeat) {
      if (androidAction) {
        switch (androidAction) {
          case 'light':
            this.keyLightQueued = true;
            break;
          case 'heavy':
            this.keyHeavyQueued = true;
            break;
          case 'dash':
            this.keyDashQueued = true;
            this.androidCancelQueued = true;
            break;
          case 'block':
            this.keyBlockJustPressed = true;
            break;
          case 'special':
            this.keySpecialQueued = true;
            break;
          case 'start':
            this.keyStartQueued = true;
            break;
          case 'recenter':
            this.keyRecenterQueued = true;
            break;
        }
      }

      switch (code) {
        case 'KeyJ':
          this.keyLightQueued = true;
          break;
        case 'KeyK':
          this.keyHeavyQueued = true;
          break;
        case 'Space':
          this.keyDashQueued = true;
          break;
        case 'KeyL':
          this.keyBlockJustPressed = true;
          break;
        case 'KeyU':
          this.keySpecialQueued = true;
          break;
        case 'KeyR':
          this.keyRecenterQueued = true;
          break;
        case 'Enter':
          this.keyEnterQueued = true;
          break;
        case 'Escape':
          this.keyEscapeQueued = true;
          break;
        case 'KeyM':
          this.keyMuteQueued = true;
          break;
        case 'KeyN':
          this.keyMusicMuteQueued = true;
          break;
        case 'KeyP':
          this.keyPlaceQueued = true;
          break;
        case 'KeyC':
          this.keyDummyCycleQueued = true;
          break;
        case 'KeyO':
          this.keyOpponentCycleQueued = true;
          break;
        case 'KeyI':
          this.keyAutoMeterToggleQueued = true;
          break;
        case 'KeyT':
          this.keyTesterToggleQueued = true;
          break;
        case 'Backspace':
          this.keyPracticeResetPosQueued = true;
          break;
        case 'BracketLeft':
        case 'Minus':
          this.keyScaleDownQueued = true;
          break;
        case 'BracketRight':
        case 'Equal':
          this.keyScaleUpQueued = true;
          break;
        case 'Numpad1':
        case 'Period':
          this.p2KeyLightQueued = true;
          break;
        case 'Numpad2':
        case 'Slash':
          this.p2KeyHeavyQueued = true;
          break;
        case 'Numpad3':
        case 'ShiftRight':
          this.p2KeyDashQueued = true;
          break;
        case 'Numpad0':
        case 'Semicolon':
          this.p2KeyBlockJustPressed = true;
          break;
        case 'Numpad4':
        case 'Quote':
          this.p2KeySpecialQueued = true;
          break;
        default:
          break;
      }
    }

    if (code) {
      this.keysDown.add(code);
      if (
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        this.dpadUnpolledKeyDowns.add(code);
      }
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    const code = this.normalizeKeyCode(e);
    const androidAction = this.resolveAndroidGamepadKeyAction(e);
    this.debugObserver?.onKeyEvent?.({
      type: 'keyup',
      key: e.key || '(empty)',
      code: e.code || '(empty)',
      keyCode: e.keyCode || 0,
      repeat: Boolean(e.repeat),
      isTrusted: Boolean(e.isTrusted),
      normalizedCode: code,
      androidAction,
    });
    if (androidAction === 'block') {
      this.androidBlockHeld = false;
    }
    if (code) {
      this.keysDown.delete(code);
      if (
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        if (this.dpadUnpolledKeyDowns.delete(code)) {
          // Sub-frame synthetic keydown+keyup pulse arrived before poll() ran: hold 55ms
          this.dpadKeyPulseTimers[code] = 0.055;
        }
      }
    }
  }

  private clearKeyboardState(): void {
    this.keysDown.clear();
    this.dpadUnpolledKeyDowns.clear();
    this.dpadKeyPulseTimers.ArrowUp = 0;
    this.dpadKeyPulseTimers.ArrowDown = 0;
    this.dpadKeyPulseTimers.ArrowLeft = 0;
    this.dpadKeyPulseTimers.ArrowRight = 0;
    this.androidBlockHeld = false;
    for (const key of Object.keys(this.androidActionPulseTimers) as AndroidGamepadKeyAction[]) {
      this.androidActionPulseTimers[key] = 0;
    }
  }
}
