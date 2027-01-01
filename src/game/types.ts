import type { MonsterKey } from './roster';

export const ARENA_RADIUS = 0.60;
export const ARENA_DEFAULT_DISTANCE = 1.50;
export const ARENA_DEFAULT_HEIGHT = 0.85;
export const ARENA_MIN_SCALE = 0.70;
export const ARENA_MAX_SCALE = 2.50;
export const GAMEPAD_DEADZONE = 0.15;
export const ROUND_DURATION = 60;
export const ROUNDS_TO_WIN = 2;
export const PARRY_WINDOW = 0.22;
export const PARRY_COOLDOWN = 0.30;

export const OVERDRIVE_HP_THRESHOLD = 0.25;
export const OVERDRIVE_DAMAGE_MULT = 1.15;
export const OVERDRIVE_SPECIAL_MULT = 1.25;
export const WALL_SPLAT_VELOCITY = 0.92;
export const WALL_SPLAT_STUN = 0.62;

export const FIGHTER_RADIUS = 0.115;
export const FIGHTER_MOVE_SPEED = 0.72;
export const FIGHTER_BLOCK_MOVE_SPEED = 0.22;
export const FIGHTER_DASH_SPEED = 1.85;
export const FIGHTER_DASH_DURATION = 0.18;
export const FIGHTER_DASH_INVULN = 0.20;
export const FIGHTER_DASH_COOLDOWN = 0.48;
export const FIGHTER_DASH_COST = 18;
export const MAX_HP = 100;
export const MAX_STAMINA = 100;
export const MAX_SPECIAL = 100;
export const STAMINA_REGEN_PER_SEC = 28;
export const STAMINA_BLOCK_REGEN_PER_SEC = 7;
export const STAMINA_REGEN_DELAY = 0.42;
export const COMBO_RESET_TIME = 1.65;
export const INPUT_BUFFER_TIME = 0.14;

export type FighterId = 'player' | 'ai';

export type GameMode =
  | 'duel'
  | 'arcade'
  | 'survival'
  | 'boss'
  | 'versus'
  | 'exhibition'
  | 'training';

export type TrainingDummyBehavior =
  | 'passive'
  | 'block'
  | 'heavy_telegraphs'
  | 'light_combos'
  | 'sparring';

export type ParryTimingKind = 'perfect' | 'early' | 'late';

export type FighterActionState =
  | 'idle'
  | 'move'
  | 'light_attack'
  | 'heavy_attack'
  | 'special_attack'
  | 'dash'
  | 'block'
  | 'clash'
  | 'hitstun'
  | 'guard_broken'
  | 'staggered'
  | 'wall_splat'
  | 'ko'
  | 'victory';

export type AttackKind = 'light1' | 'light2' | 'light3' | 'launcher' | 'heavy' | 'special';

export type MatchPhase = 'title' | 'round_intro' | 'fighting' | 'round_end' | 'match_end';

export interface AttackSpec {
  readonly kind: AttackKind;
  readonly staminaCost: number;
  readonly specialCost: number;
  readonly windup: number;
  readonly active: number;
  readonly recovery: number;
  readonly damage: number;
  readonly chipDamage: number;
  readonly range: number;
  readonly arcCos: number;
  readonly knockback: number;
  readonly hitStop: number;
  readonly guardBreak: boolean;
  readonly lungeSpeed: number;
  readonly specialGainHit: number;
  readonly specialGainHurt: number;
  readonly hitstunDuration: number;
}

export const ATTACK_SPECS: Record<AttackKind, AttackSpec> = {
  light1: {
    kind: 'light1',
    staminaCost: 10,
    specialCost: 0,
    windup: 0.08,
    active: 0.10,
    recovery: 0.18,
    damage: 8,
    chipDamage: 2,
    range: 0.35,
    arcCos: 0.35,
    knockback: 0.55,
    hitStop: 0.04,
    guardBreak: false,
    lungeSpeed: 0.55,
    specialGainHit: 10,
    specialGainHurt: 6,
    hitstunDuration: 0.24,
  },
  light2: {
    kind: 'light2',
    staminaCost: 10,
    specialCost: 0,
    windup: 0.09,
    active: 0.11,
    recovery: 0.20,
    damage: 10,
    chipDamage: 2,
    range: 0.37,
    arcCos: 0.30,
    knockback: 0.72,
    hitStop: 0.045,
    guardBreak: false,
    lungeSpeed: 0.65,
    specialGainHit: 12,
    specialGainHurt: 7,
    hitstunDuration: 0.26,
  },
  light3: {
    kind: 'light3',
    staminaCost: 14,
    specialCost: 0,
    windup: 0.12,
    active: 0.13,
    recovery: 0.28,
    damage: 15,
    chipDamage: 3,
    range: 0.42,
    arcCos: 0.0,
    knockback: 1.45,
    hitStop: 0.075,
    guardBreak: false,
    lungeSpeed: 0.85,
    specialGainHit: 16,
    specialGainHurt: 9,
    hitstunDuration: 0.36,
  },
  launcher: {
    kind: 'launcher',
    staminaCost: 18,
    specialCost: 0,
    windup: 0.16,
    active: 0.13,
    recovery: 0.34,
    damage: 18,
    chipDamage: 9,
    range: 0.44,
    arcCos: 0.25,
    knockback: 2.15,
    hitStop: 0.085,
    guardBreak: true,
    lungeSpeed: 0.95,
    specialGainHit: 18,
    specialGainHurt: 11,
    hitstunDuration: 0.42,
  },
  heavy: {
    kind: 'heavy',
    staminaCost: 24,
    specialCost: 0,
    windup: 0.42,
    active: 0.14,
    recovery: 0.40,
    damage: 22,
    chipDamage: 14,
    range: 0.45,
    arcCos: 0.25,
    knockback: 1.85,
    hitStop: 0.095,
    guardBreak: true,
    lungeSpeed: 1.05,
    specialGainHit: 22,
    specialGainHurt: 12,
    hitstunDuration: 0.42,
  },
  special: {
    kind: 'special',
    staminaCost: 0,
    specialCost: MAX_SPECIAL,
    windup: 0.24,
    active: 0.48,
    recovery: 0.36,
    damage: 32,
    chipDamage: 14,
    range: 0.62,
    arcCos: -1.0,
    knockback: 2.40,
    hitStop: 0.13,
    guardBreak: false,
    lungeSpeed: 0.45,
    specialGainHit: 0,
    specialGainHurt: 16,
    hitstunDuration: 0.52,
  },
};

export type RemappableAction =
  | 'light'
  | 'dash'
  | 'heavy'
  | 'specialAlt'
  | 'block'
  | 'special'
  | 'select'
  | 'start'
  | 'place'
  | 'dpadUp'
  | 'dpadDown'
  | 'dpadLeft'
  | 'dpadRight';

export type GamepadBindings = Record<RemappableAction, number>;

export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindings = {
  light: 0,
  dash: 1,
  heavy: 2,
  specialAlt: 3,
  block: 4,
  special: 5,
  select: 8,
  start: 9,
  place: 10,
  dpadUp: 12,
  dpadDown: 13,
  dpadLeft: 14,
  dpadRight: 15,
};

export interface FloorDangerZone {
  id: string;
  x: number;
  z: number;
  radius: number;
  progress: number;
  colorHex: number;
  angle: number;
  coneCos: number;
  isGeyser: boolean;
}

export interface SpecialHazard {
  id: number;
  owner: FighterId | 'arena';
  x: number;
  z: number;
  radius: number;
  timer: number;
  windup: number;
  erupted: boolean;
  damage: number;
  knockback: number;
}

export interface ArenaOrb {
  id: number;
  x: number;
  z: number;
  kind: 'special' | 'shield';
  age: number;
  ttl: number;
}

export interface ClashState {
  active: boolean;
  timer: number;
  duration: number;
  balance: number;
  x: number;
  z: number;
}

export interface FighterInput {
  moveX: number;
  moveZ: number;
  lightPressed: boolean;
  heavyPressed: boolean;
  dashPressed: boolean;
  blockHeld: boolean;
  blockJustPressed: boolean;
  specialPressed: boolean;
}

export function createEmptyInput(): FighterInput {
  return {
    moveX: 0,
    moveZ: 0,
    lightPressed: false,
    heavyPressed: false,
    dashPressed: false,
    blockHeld: false,
    blockJustPressed: false,
    specialPressed: false,
  };
}

export type CombatEvent =
  | {
      type: 'attack_start';
      attacker: FighterId;
      kind: AttackKind;
      x: number;
      z: number;
    }
  | {
      type: 'hit';
      attacker: FighterId;
      defender: FighterId;
      kind: AttackKind;
      damage: number;
      comboCount: number;
      x: number;
      y: number;
      z: number;
      heavy: boolean;
      counter?: boolean;
    }
  | {
      type: 'blocked';
      attacker: FighterId;
      defender: FighterId;
      kind: AttackKind;
      chipDamage: number;
      x: number;
      y: number;
      z: number;
    }
  | {
      type: 'parry';
      attacker: FighterId;
      defender: FighterId;
      x: number;
      y: number;
      z: number;
    }
  | {
      type: 'parry_timing';
      fighter: FighterId;
      timing: ParryTimingKind;
      x: number;
      z: number;
    }
  | {
      type: 'guard_break';
      attacker: FighterId;
      defender: FighterId;
      x: number;
      y: number;
      z: number;
    }
  | {
      type: 'dash';
      fighter: FighterId;
      x: number;
      z: number;
    }
  | {
      type: 'dash_cancel';
      fighter: FighterId;
      x: number;
      z: number;
    }
  | {
      type: 'clash_start';
      x: number;
      z: number;
    }
  | {
      type: 'clash_resolve';
      winner: FighterId;
      loser: FighterId;
      x: number;
      z: number;
    }
  | {
      type: 'special_unleash';
      attacker: FighterId;
      monsterKey: MonsterKey;
      x: number;
      z: number;
    }
  | {
      type: 'special_strike';
      attacker: FighterId;
      monsterKey: MonsterKey;
      step: number;
      x: number;
      z: number;
    }
  | {
      type: 'hazard_erupt';
      owner: FighterId | 'arena';
      x: number;
      z: number;
      radius: number;
    }
  | {
      type: 'wall_bounce';
      fighter: FighterId;
      angle: number;
      x: number;
      z: number;
    }
  | {
      type: 'wall_splat';
      attacker: FighterId;
      defender: FighterId;
      angle: number;
      x: number;
      z: number;
    }
  | {
      type: 'shock_pylon';
      fighter: FighterId;
      angle: number;
      x: number;
      z: number;
    }
  | {
      type: 'orb_pickup';
      fighter: FighterId;
      kind: 'special' | 'shield';
      x: number;
      z: number;
    }
  | {
      type: 'chain_lightning';
      attacker: FighterId;
      defender: FighterId;
      x: number;
      z: number;
    }
  | {
      type: 'boss_armor_break';
      fighter: FighterId;
      x: number;
      z: number;
    }
  | {
      type: 'boss_phase2';
      fighter: FighterId;
      x: number;
      z: number;
    }
  | {
      type: 'overdrive';
      fighter: FighterId;
      x: number;
      z: number;
    }
  | {
      type: 'ko';
      winner: FighterId;
      loser: FighterId;
      x: number;
      z: number;
    };

export interface RoundBannerState {
  text: string;
  color: string;
  timer: number;
}

export interface PracticeChecklist {
  moved: boolean;
  lightCombo3: boolean;
  heavyHit: boolean;
  guardBreak: boolean;
  dash: boolean;
  parry: boolean;
  special: boolean;
  wallSplat: boolean;
}

export function createEmptyPracticeChecklist(): PracticeChecklist {
  return {
    moved: false,
    lightCombo3: false,
    heavyHit: false,
    guardBreak: false,
    dash: false,
    parry: false,
    special: false,
    wallSplat: false,
  };
}

export interface PracticeInputLogEntry {
  id: number;
  label: string;
  source: 'gamepad' | 'keyboard';
  accent: string;
}

export interface DojoStats {
  parryStreak: number;
  maxCombo: number;
  lastTiming: ParryTimingKind | null;
  dummyBehavior: TrainingDummyBehavior;
  autoMeter: boolean;
  checklist: PracticeChecklist;
  recentInputs: PracticeInputLogEntry[];
}

export interface GamepadButtonReading {
  index: number;
  pressed: boolean;
  value: number;
}

export interface GamepadDeviceInfo {
  key: string;
  source: 'gamepad' | 'xr';
  index: number;
  id: string;
  mapping: string;
  axesCount: number;
  buttonsCount: number;
  active: boolean;
  pinned: boolean;
  hasVibration: boolean;
  timestamp: number;
}

export interface XRInputSourceInfo {
  index: number;
  handedness: string;
  targetRayMode: string;
  profiles: string[];
  hasGamepad: boolean;
  axesCount: number;
  buttonsCount: number;
}

export interface RawKeyEventInfo {
  key: string;
  code: string;
  keyCode: number;
  timestamp: number;
}

export interface GamepadDiagnosticsSnapshot {
  connected: boolean;
  activeIndex: number | null;
  activeKey: string | null;
  activeSource: 'none' | 'gamepad' | 'xr';
  pinnedDeviceKey: string | null;
  activeId: string;
  mapping: string;
  hasVibration: boolean;
  deadzone: number;
  isSecureContext: boolean;
  gamepadApiAvailable: boolean;
  rawSlotCount: number;
  connectedEventCount: number;
  xrInputSources: XRInputSourceInfo[];
  lastKeyEvent: RawKeyEventInfo | null;
  devices: GamepadDeviceInfo[];
  leftStickRaw: { x: number; y: number };
  leftStickOut: { x: number; y: number };
  rightStickRaw: { x: number; y: number };
  rightStickOut: { x: number; y: number };
  axes: number[];
  buttons: GamepadButtonReading[];
  decodedDpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  activeKeys: string[];
  activeAndroidActions?: string[];
  webHidSupported?: boolean;
  webHidConnected?: boolean;
  webHidDeviceName?: string;
  webHidReportCount?: number;
  bridgeStreamConnected?: boolean;
  bridgeActive?: boolean;
  bridgeSource?: 'none' | 'adb-evdev' | 'web-relay';
  bridgeDeviceName?: string;
  bridgePacketCount?: number;
}

export interface HudInputTelemetry {
  enabled: boolean;
  connected: boolean;
  stickX: number;
  stickY: number;
  activeLabels: string[];
  debugLine?: string;
}
