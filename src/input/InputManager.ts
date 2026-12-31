import * as THREE from 'three';
import { GAMEPAD_DEADZONE, INPUT_BUFFER_TIME, createEmptyInput } from '../game/types';
import type {
  FighterInput,
  GamepadButtonReading,
  GamepadDeviceInfo,
  GamepadDiagnosticsSnapshot,
  HudInputTelemetry,
} from '../game/types';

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
  recenterRequested: boolean;
  restartRequested: boolean;
  startTapped: boolean;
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

  private keyLightQueued = false;
  private keyHeavyQueued = false;
  private keyDashQueued = false;
  private keyBlockJustPressed = false;
  private keySpecialQueued = false;
  private keyRecenterQueued = false;
  private keyEnterQueued = false;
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

  private lightBufferTimer = 0;
  private heavyBufferTimer = 0;
  private dashBufferTimer = 0;
  private specialBufferTimer = 0;

  private startHoldTimer = 0;
  private startHoldTriggered = false;
  private selectHoldTimer = 0;
  private selectHoldTriggered = false;

  private activeGamepadIndex: number | null = null;
  private gamepadLabel = 'No Gamepad';
  private gamepadConnected = false;

  private lastDiagnostics: GamepadDiagnosticsSnapshot = this.buildEmptyDiagnostics();

  private readonly camForward = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly arenaInvQuat = new THREE.Quaternion();
  private readonly localForward = new THREE.Vector3();
  private readonly localRight = new THREE.Vector3();

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;

  constructor() {
    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onKeyUpBound = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.onBlurBound = () => this.clearKeyboardState();

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('blur', this.onBlurBound);
    }
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('blur', this.onBlurBound);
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

  public getGamepadStatus(): { connected: boolean; label: string } {
    return {
      connected: this.gamepadConnected,
      label: this.gamepadLabel,
    };
  }

  public getDiagnostics(): GamepadDiagnosticsSnapshot {
    return this.lastDiagnostics;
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
    };
  }

  public rumble(strong: number, weak: number, durationMs: number): void {
    if (this.activeGamepadIndex === null || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }
    try {
      const gp = navigator.getGamepads()[this.activeGamepadIndex];
      const actuator = gp?.vibrationActuator;
      if (actuator && typeof actuator.playEffect === 'function') {
        void actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: Math.max(15, Math.min(600, Math.round(durationMs))),
          strongMagnitude: Math.max(0, Math.min(1, strong)),
          weakMagnitude: Math.max(0, Math.min(1, weak)),
        });
      }
    } catch {
      // Haptics are optional across Bluetooth controllers and browsers.
    }
  }

  public testRumble(pattern: 'light' | 'heavy' | 'sweep'): boolean {
    if (this.activeGamepadIndex === null || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return false;
    }
    try {
      const gp = navigator.getGamepads()[this.activeGamepadIndex];
      const actuator = gp?.vibrationActuator;
      if (!actuator || typeof actuator.playEffect !== 'function') {
        return false;
      }
      if (pattern === 'light') {
        void actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: 140,
          strongMagnitude: 0.18,
          weakMagnitude: 0.65,
        });
      } else if (pattern === 'heavy') {
        void actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: 280,
          strongMagnitude: 1.0,
          weakMagnitude: 0.55,
        });
      } else {
        void actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: 180,
          strongMagnitude: 0.35,
          weakMagnitude: 0.9,
        });
        setTimeout(() => {
          void actuator.playEffect('dual-rumble', {
            startDelay: 0,
            duration: 220,
            strongMagnitude: 0.95,
            weakMagnitude: 0.35,
          });
        }, 200);
      }
      return true;
    } catch {
      return false;
    }
  }

  public consumeBuffers(): void {
    this.lightBufferTimer = 0;
    this.heavyBufferTimer = 0;
    this.dashBufferTimer = 0;
    this.specialBufferTimer = 0;
  }

  public poll(
    dt: number,
    cameraWorldQuat: THREE.Quaternion,
    arenaWorldQuat: THREE.Quaternion,
    placementActive: boolean = false,
    suspendGameplay: boolean = false,
  ): InputPollResult {
    const gp = this.selectGamepad();
    this.gamepadConnected = gp !== null;
    this.activeGamepadIndex = gp ? gp.index : null;
    this.gamepadLabel = gp ? this.formatGamepadLabel(gp.id) : 'No Gamepad';

    // Always update live diagnostics snapshot (even while tester modal is open)
    this.lastDiagnostics = this.captureDiagnostics(gp);

    const triggeredInputs: TriggeredInputItem[] = [];
    let rawX = 0;
    let rawZ = 0;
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

    if (gp) {
      const stick = applyRadialDeadzone(gp.axes[0] ?? 0, gp.axes[1] ?? 0, this.deadzone);
      rawX += stick.x;
      rawZ += stick.y;

      const rightStick = applyRadialDeadzone(gp.axes[2] ?? 0, gp.axes[3] ?? 0, this.deadzone);

      const light = this.isPressed(gp, 0); // A / South
      const dash = this.isPressed(gp, 1); // B / East
      const heavy = this.isPressed(gp, 2); // X / West
      const specialY = this.isPressed(gp, 3); // Y / North
      const block = this.isPressed(gp, 4); // L1 / LB
      const specialR1 = this.isPressed(gp, 5); // R1 / RB
      const select = this.isPressed(gp, 8); // Select / Back
      const start = this.isPressed(gp, 9); // Start / Menu
      const l3 = this.isPressed(gp, 10); // L3 stick click

      if (!suspendGameplay) {
        if (!placementActive) {
          if (this.isPressed(gp, 12)) rawZ -= 1;
          if (this.isPressed(gp, 13)) rawZ += 1;
          if (this.isPressed(gp, 14)) rawX -= 1;
          if (this.isPressed(gp, 15)) rawX += 1;
        } else {
          if (this.isPressed(gp, 12)) scaleDelta += dt * 0.8;
          if (this.isPressed(gp, 13)) scaleDelta -= dt * 0.8;
          if (this.isPressed(gp, 14)) yawDelta += dt * 1.4;
          if (this.isPressed(gp, 15)) yawDelta -= dt * 1.4;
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
        cancelPressed = gpDashPressed || this.keyEscapeQueued;
        this.consumeBuffers();
      } else {
        let keyX = 0;
        let keyZ = 0;
        if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) keyX -= 1;
        if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) keyX += 1;
        if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) keyZ -= 1;
        if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) keyZ += 1;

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
        fighterInput.blockHeld = gpBlockHeld || this.keysDown.has('KeyL');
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

    return {
      fighterInput,
      recenterRequested,
      restartRequested,
      startTapped: suspendGameplay ? false : gpStartTapped,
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

  private buildEmptyDiagnostics(): GamepadDiagnosticsSnapshot {
    return {
      connected: false,
      activeIndex: null,
      activeId: '',
      mapping: 'none',
      hasVibration: false,
      deadzone: this.deadzone,
      devices: [],
      leftStickRaw: { x: 0, y: 0 },
      leftStickOut: { x: 0, y: 0 },
      rightStickRaw: { x: 0, y: 0 },
      rightStickOut: { x: 0, y: 0 },
      axes: [],
      buttons: [],
      activeKeys: [],
    };
  }

  private captureDiagnostics(activeGp: Gamepad | null): GamepadDiagnosticsSnapshot {
    const devices: GamepadDeviceInfo[] = [];
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i += 1) {
        const p = pads[i];
        if (!p || !p.connected) continue;
        devices.push({
          index: p.index,
          id: p.id || `Gamepad #${p.index}`,
          mapping: p.mapping || 'non-standard',
          axesCount: p.axes.length,
          buttonsCount: p.buttons.length,
          active: activeGp !== null && p.index === activeGp.index,
          hasVibration: Boolean(p.vibrationActuator && typeof p.vibrationActuator.playEffect === 'function'),
        });
      }
    }

    const activeKeys: string[] = [];
    for (const [code, label] of TRACKED_KEY_LABELS) {
      if (this.keysDown.has(code)) {
        activeKeys.push(label);
      }
    }

    if (!activeGp) {
      return {
        ...this.buildEmptyDiagnostics(),
        devices,
        activeKeys,
      };
    }

    const lx = activeGp.axes[0] ?? 0;
    const ly = activeGp.axes[1] ?? 0;
    const rx = activeGp.axes[2] ?? 0;
    const ry = activeGp.axes[3] ?? 0;

    const buttons: GamepadButtonReading[] = [];
    for (let i = 0; i < activeGp.buttons.length; i += 1) {
      const b = activeGp.buttons[i];
      buttons.push({
        index: i,
        pressed: Boolean(b?.pressed),
        value: typeof b?.value === 'number' ? b.value : 0,
      });
    }

    return {
      connected: true,
      activeIndex: activeGp.index,
      activeId: activeGp.id || `Gamepad #${activeGp.index}`,
      mapping: activeGp.mapping || 'non-standard',
      hasVibration: Boolean(
        activeGp.vibrationActuator && typeof activeGp.vibrationActuator.playEffect === 'function',
      ),
      deadzone: this.deadzone,
      devices,
      leftStickRaw: { x: lx, y: ly },
      leftStickOut: applyRadialDeadzone(lx, ly, this.deadzone),
      rightStickRaw: { x: rx, y: ry },
      rightStickOut: applyRadialDeadzone(rx, ry, this.deadzone),
      axes: Array.from(activeGp.axes),
      buttons,
      activeKeys,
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

  private selectGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    let fallback: Gamepad | null = null;
    for (let i = 0; i < pads.length; i += 1) {
      const gp = pads[i];
      if (!gp || !gp.connected) continue;
      if (gp.mapping === 'standard') {
        return gp;
      }
      if (!fallback && gp.axes.length >= 2 && gp.buttons.length >= 4) {
        fallback = gp;
      }
    }
    return fallback;
  }

  private isPressed(gp: Gamepad, index: number): boolean {
    const btn = gp.buttons[index];
    if (!btn) return false;
    return btn.pressed || btn.value > 0.5;
  }

  private formatGamepadLabel(id: string): string {
    const clean = id.replace(/\(.*\)/g, '').trim();
    if (!clean) return 'Gamepad Connected';
    return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean;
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

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Backspace'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      switch (e.code) {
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
        default:
          break;
      }
    }

    this.keysDown.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  private clearKeyboardState(): void {
    this.keysDown.clear();
  }
}
