import * as THREE from 'three';
import { GAMEPAD_DEADZONE, INPUT_BUFFER_TIME, createEmptyInput } from '../game/types';
import type { FighterInput } from '../game/types';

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

export interface InputPollResult {
  fighterInput: FighterInput;
  recenterRequested: boolean;
  restartRequested: boolean;
  startTapped: boolean;
  muteToggled: boolean;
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
  };

  private keyLightQueued = false;
  private keyHeavyQueued = false;
  private keyDashQueued = false;
  private keyBlockJustPressed = false;
  private keySpecialQueued = false;
  private keyRecenterQueued = false;
  private keyRestartQueued = false;
  private keyMuteQueued = false;

  private lightBufferTimer = 0;
  private heavyBufferTimer = 0;
  private dashBufferTimer = 0;
  private specialBufferTimer = 0;

  private startHoldTimer = 0;
  private startHoldTriggered = false;
  private activeGamepadIndex: number | null = null;
  private gamepadLabel = 'No Gamepad';
  private gamepadConnected = false;

  // Scratch vectors to avoid per-frame allocations in XR loop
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

    window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
  }

  public getGamepadStatus(): { connected: boolean; label: string } {
    return {
      connected: this.gamepadConnected,
      label: this.gamepadLabel,
    };
  }

  public rumble(strong: number, weak: number, durationMs: number): void {
    if (this.activeGamepadIndex === null || typeof navigator.getGamepads !== 'function') {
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
  ): InputPollResult {
    const gp = this.selectGamepad();
    this.gamepadConnected = gp !== null;
    this.activeGamepadIndex = gp ? gp.index : null;
    this.gamepadLabel = gp ? this.formatGamepadLabel(gp.id) : 'No Gamepad';

    let rawX = 0;
    let rawZ = 0;

    let gpLightPressed = false;
    let gpHeavyPressed = false;
    let gpDashPressed = false;
    let gpBlockHeld = false;
    let gpBlockJustPressed = false;
    let gpSpecialPressed = false;
    let gpRecenter = false;
    let gpRestart = false;
    let gpStartTapped = false;

    if (gp) {
      const stick = applyRadialDeadzone(gp.axes[0] ?? 0, gp.axes[1] ?? 0, GAMEPAD_DEADZONE);
      rawX += stick.x;
      rawZ += stick.y;

      // D-pad movement fallback (buttons 12..15)
      if (this.isPressed(gp, 12)) rawZ -= 1;
      if (this.isPressed(gp, 13)) rawZ += 1;
      if (this.isPressed(gp, 14)) rawX -= 1;
      if (this.isPressed(gp, 15)) rawX += 1;

      const light = this.isPressed(gp, 0); // A / South
      const dash = this.isPressed(gp, 1); // B / East
      const heavy = this.isPressed(gp, 2); // X / West
      const specialY = this.isPressed(gp, 3); // Y / North
      const block = this.isPressed(gp, 4); // L1 / LB
      const specialR1 = this.isPressed(gp, 5); // R1 / RB
      const select = this.isPressed(gp, 8); // Select / Back
      const start = this.isPressed(gp, 9); // Start / Menu

      gpLightPressed = light && !this.prevButtons.light;
      gpHeavyPressed = heavy && !this.prevButtons.heavy;
      gpDashPressed = dash && !this.prevButtons.dash;
      gpBlockHeld = block;
      gpBlockJustPressed = block && !this.prevButtons.block;
      gpSpecialPressed =
        (specialR1 && !this.prevButtons.specialR1) || (specialY && !this.prevButtons.specialY);
      gpRecenter = select && !this.prevButtons.select;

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

      this.prevButtons.light = light;
      this.prevButtons.heavy = heavy;
      this.prevButtons.dash = dash;
      this.prevButtons.block = block;
      this.prevButtons.specialR1 = specialR1;
      this.prevButtons.specialY = specialY;
      this.prevButtons.select = select;
      this.prevButtons.start = start;
    } else {
      this.prevButtons.light = false;
      this.prevButtons.heavy = false;
      this.prevButtons.dash = false;
      this.prevButtons.block = false;
      this.prevButtons.specialR1 = false;
      this.prevButtons.specialY = false;
      this.prevButtons.select = false;
      this.prevButtons.start = false;
      this.startHoldTimer = 0;
      this.startHoldTriggered = false;
    }

    // Keyboard movement combined with stick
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

    // Project camera-space horizontal movement into arena local XZ plane
    const { moveX, moveZ } = this.projectMovementToArena(
      rawX,
      rawZ,
      cameraWorldQuat,
      arenaWorldQuat,
    );

    // Update short input buffers so slightly early button taps feel responsive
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

    const fighterInput = createEmptyInput();
    fighterInput.moveX = moveX;
    fighterInput.moveZ = moveZ;
    fighterInput.lightPressed = this.lightBufferTimer > 0;
    fighterInput.heavyPressed = this.heavyBufferTimer > 0;
    fighterInput.dashPressed = this.dashBufferTimer > 0;
    fighterInput.blockHeld = gpBlockHeld || this.keysDown.has('KeyL');
    fighterInput.blockJustPressed = gpBlockJustPressed || this.keyBlockJustPressed;
    fighterInput.specialPressed = this.specialBufferTimer > 0;

    // Clear one-shot queued edges (buffered attack flags stay live for INPUT_BUFFER_TIME)
    const recenterRequested = gpRecenter || this.keyRecenterQueued;
    const restartRequested = gpRestart || this.keyRestartQueued;
    const muteToggled = this.keyMuteQueued;

    this.keyLightQueued = false;
    this.keyHeavyQueued = false;
    this.keyDashQueued = false;
    this.keyBlockJustPressed = false;
    this.keySpecialQueued = false;
    this.keyRecenterQueued = false;
    this.keyRestartQueued = false;
    this.keyMuteQueued = false;

    return {
      fighterInput,
      recenterRequested,
      restartRequested,
      startTapped: gpStartTapped,
      muteToggled,
      gamepadConnected: this.gamepadConnected,
      gamepadLabel: this.gamepadLabel,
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

    // World-space horizontal basis from viewer camera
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

    // Transform basis into arena local space
    this.arenaInvQuat.copy(arenaWorldQuat).invert();
    this.localForward.copy(this.camForward).applyQuaternion(this.arenaInvQuat);
    this.localRight.copy(this.camRight).applyQuaternion(this.arenaInvQuat);

    this.localForward.y = 0;
    this.localRight.y = 0;
    if (this.localForward.lengthSq() > 1e-4) this.localForward.normalize();
    if (this.localRight.lengthSq() > 1e-4) this.localRight.normalize();

    // Forward stick is negative Y/Z (-inputZ)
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
    if (typeof navigator.getGamepads !== 'function') {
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
    return clean.length > 26 ? `${clean.slice(0, 25)}…` : clean;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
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
          this.keyRestartQueued = true;
          break;
        case 'KeyM':
          this.keyMuteQueued = true;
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
