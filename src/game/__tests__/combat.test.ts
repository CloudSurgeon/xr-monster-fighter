import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import {
  InputManager,
  applyRadialDeadzone,
  isPhysicalXRController,
} from '../../input/InputManager';
import { clampArenaScale } from '../../scene/Arena';
import { Fighter } from '../Fighter';
import { collectActiveDangerZones, stepCombat } from '../CombatSystem';
import { AIOpponent, getAIRoundProfile } from '../AIOpponent';
import { ALL_MONSTER_LIST, MONSTER_LIST, MONSTER_ROSTER, getArcadeOpponents } from '../roster';
import { ARENA_THEME_LIST } from '../arenas';
import {
  getBossPhase2Quote,
  getFighterCodex,
  getPreFightQuote,
  getStageCodex,
  getVictoryQuote,
} from '../codex';
import {
  buildModifiersFromPerks,
  computeMatchGrade,
  createEmptyMatchStats,
  pickRandomPerks,
} from '../progression';
import {
  ARENA_MAX_SCALE,
  ARENA_MIN_SCALE,
  ARENA_RADIUS,
  ATTACK_SPECS,
  GAMEPAD_DEADZONE,
  MAX_HP,
  MAX_STAMINA,
  OVERDRIVE_DAMAGE_MULT,
  PARRY_WINDOW,
  createEmptyInput,
} from '../types';
import type { ArenaOrb, ClashState, SpecialHazard } from '../types';
import { AssetPipeline, normalizeManifest } from '../../assets/AssetPipeline';
import {
  EvdevGamepadTracker,
  parseGeteventCapabilities,
  parseGeteventLine,
  scoreEvdevGamepadDevice,
  selectGamepadDevices,
} from '../../../scripts/evdev-parser.mjs';
import {
  BRIDGE_STALE_TIMEOUT_MS,
  createEmptyBridgeButtons,
} from '../../input/RemoteGamepadBridge';
import {
  MAX_ARENA_RIPPLES,
  createInitialArenaRipples,
  pushArenaRipple,
} from '../../scene/ArenaFloorShader';
import {
  createBeveledPlateGeo,
  createCurvedBladeGeo,
  createEnergyConduitGeo,
  createHexArmorGeo,
  createSculptedTorsoGeo,
} from '../../entities/SculptedParts';
import { HolographicMenu3D } from '../../ui/HolographicMenu3D';
import { shouldAutoPauseOnXRVisibility } from '../GameEngine';
import { InputDebugger } from '../../debug/InputDebugger';
import {
  compileHidReportLayouts,
  decodeHidHatSwitch,
  parseHidInputReport,
} from '../../input/WebHidGamepad';
import type {
  WebHidCollectionInfo,
  WebHidDevice,
  WebHidInputReportEvent,
} from '../../input/WebHidGamepad';

describe('Gamepad radial deadzone', () => {
  it('zeroes inputs strictly below 0.15 deadzone', () => {
    expect(applyRadialDeadzone(0, 0)).toEqual({ x: 0, y: 0 });
    expect(applyRadialDeadzone(0.10, 0.08)).toEqual({ x: 0, y: 0 });
    expect(applyRadialDeadzone(0.149, 0)).toEqual({ x: 0, y: 0 });
  });

  it('rescales inputs smoothly from 0.15 to 1.0', () => {
    const mid = applyRadialDeadzone(0.575, 0, GAMEPAD_DEADZONE);
    expect(mid.x).toBeCloseTo(0.5, 3);
    expect(mid.y).toBeCloseTo(0, 3);

    const edge = applyRadialDeadzone(1, 0, GAMEPAD_DEADZONE);
    expect(edge.x).toBeCloseTo(1, 4);
    expect(edge.y).toBeCloseTo(0, 4);
  });

  it('clamps diagonal inputs to unit length', () => {
    const diag = applyRadialDeadzone(1, 1, GAMEPAD_DEADZONE);
    expect(Math.hypot(diag.x, diag.y)).toBeCloseTo(1, 4);
  });
});

describe('Roster & Arena Scale', () => {
  it('defines 5 distinct fighters including Adam-Mech and gives Aegis-Golem an extended parry window', () => {
    expect(MONSTER_LIST).toHaveLength(5);
    const golem = new Fighter('player', 'aegis-golem');
    expect(golem.getEffectiveParryWindow()).toBeCloseTo(PARRY_WINDOW + 0.07, 4);
    expect(golem.maxHp).toBe(MONSTER_ROSTER['aegis-golem'].maxHp);

    const adam = new Fighter('player', 'adam-mech');
    expect(adam.config.name).toBe('ADAM-MECH');
    expect(adam.config.specialName).toBe('METEOR ELBOW DROP');
    expect(adam.maxHp).toBe(110);
  });

  it('provides complete narrative codex entries for all 6 fighters and 4 arenas', () => {
    for (const m of ALL_MONSTER_LIST) {
      const c = getFighterCodex(m.key);
      expect(c.name).toBe(m.name);
      expect(c.signature_special).toBe(m.specialName);
      expect(c.codex_bio.length).toBeGreaterThan(40);
      expect(getVictoryQuote(m.key).length).toBeGreaterThan(10);
      expect(getPreFightQuote(m.key, 'adam-mech').length).toBeGreaterThan(10);
    }
    expect(getBossPhase2Quote('chrono-titan')).toBeTruthy();
    for (const arena of ARENA_THEME_LIST) {
      const s = getStageCodex(arena.key);
      expect(s.lore_blurb.length).toBeGreaterThan(20);
    }
  });

  it('leaps forward and emits a special_strike event for Adam-Mech Meteor Elbow Drop', () => {
    const adam = new Fighter('player', 'adam-mech');
    const opp = new Fighter('ai', 'magma-rex');
    adam.x = -0.45;
    opp.x = 0.25;
    adam.special = adam.maxSpecial;
    const startX = adam.x;

    const idle = createEmptyInput();
    stepCombat(adam, opp, { ...idle, specialPressed: true }, idle, 0.016);
    expect(adam.activeAttack).toBe('special');

    let sawSpecialStrike = false;
    for (let i = 0; i < 40; i += 1) {
      const res = stepCombat(adam, opp, idle, idle, 0.02);
      if (res.events.some((e) => e.type === 'special_strike' && e.monsterKey === 'adam-mech')) {
        sawSpecialStrike = true;
        break;
      }
    }
    expect(sawSpecialStrike).toBe(true);
    expect(adam.x).toBeGreaterThan(startX);
  });

  it('builds a 3-stage arcade ladder excluding the player fighter', () => {
    for (const m of MONSTER_LIST) {
      const ladder = getArcadeOpponents(m.key);
      expect(ladder).toHaveLength(3);
      expect(ladder).not.toContain(m.key);
    }
  });

  it('clamps arena scale between 0.70 and 2.50', () => {
    expect(clampArenaScale(0.2)).toBe(ARENA_MIN_SCALE);
    expect(clampArenaScale(1.25)).toBe(1.25);
    expect(clampArenaScale(5.0)).toBe(ARENA_MAX_SCALE);
  });
});

describe('Combat mechanics & 3-hit combo chain', () => {
  it('chains light1 -> light2 -> light3 and drains stamina', () => {
    const player = new Fighter('player');
    const ai = new Fighter('ai');
    player.x = -0.18;
    ai.x = 0.12;

    const idle = createEmptyInput();

    const tapLight = { ...idle, lightPressed: true };
    stepCombat(player, ai, tapLight, idle, 0.016);
    expect(player.activeAttack).toBe('light1');
    expect(player.comboStep).toBe(1);
    expect(player.stamina).toBeLessThan(MAX_STAMINA);

    for (let i = 0; i < 18; i += 1) {
      stepCombat(player, ai, tapLight, idle, 0.02);
      if (player.activeAttack === 'light2') break;
    }
    expect(player.activeAttack).toBe('light2');
    expect(player.comboStep).toBe(2);

    for (let i = 0; i < 20; i += 1) {
      stepCombat(player, ai, tapLight, idle, 0.02);
      if (player.activeAttack === 'light3') break;
    }
    expect(player.activeAttack).toBe('light3');
    expect(player.comboStep).toBe(3);
  });

  it('nullifies heavy attack on timed parry, staggers attacker, and grants +30 special', () => {
    const player = new Fighter('player');
    const ai = new Fighter('ai');
    player.x = -0.16;
    ai.x = 0.16;

    const idle = createEmptyInput();
    stepCombat(player, ai, idle, { ...idle, heavyPressed: true }, 0.016);
    expect(ai.activeAttack).toBe('heavy');

    for (let i = 0; i < 18; i += 1) {
      stepCombat(player, ai, idle, idle, 0.02);
    }
    expect(ai.isAttackActive()).toBe(false);

    const blockTap = { ...idle, blockHeld: true, blockJustPressed: true };
    const blockHold = { ...idle, blockHeld: true };
    let parried = false;
    for (let i = 0; i < 12; i += 1) {
      const res = stepCombat(player, ai, i === 0 ? blockTap : blockHold, idle, 0.02);
      if (res.events.some((e) => e.type === 'parry')) {
        parried = true;
        break;
      }
    }

    expect(parried).toBe(true);
    expect(player.hp).toBe(MAX_HP);
    expect(player.special).toBeGreaterThanOrEqual(30);
    expect(ai.state).toBe('staggered');
  });

  it('guard-breaks standard block when hit by a heavy attack', () => {
    const player = new Fighter('player');
    const ai = new Fighter('ai');
    player.x = -0.16;
    ai.x = 0.16;

    const idle = createEmptyInput();
    const blockHold = { ...idle, blockHeld: true };
    stepCombat(player, ai, { ...blockHold, blockJustPressed: true }, idle, 0.02);
    player.parryWindowTimer = 0;

    stepCombat(player, ai, blockHold, { ...idle, heavyPressed: true }, 0.02);

    let guardBroken = false;
    for (let i = 0; i < 32; i += 1) {
      const res = stepCombat(player, ai, blockHold, idle, 0.02);
      if (res.events.some((e) => e.type === 'guard_break')) {
        guardBroken = true;
        break;
      }
    }

    expect(guardBroken).toBe(true);
    expect(player.state).toBe('guard_broken');
    expect(player.stamina).toBe(0);
    expect(player.hp).toBe(MAX_HP - ATTACK_SPECS.heavy.chipDamage);
  });

  it('evades incoming attack cleanly during dash invulnerability frames', () => {
    const player = new Fighter('player');
    const ai = new Fighter('ai');
    player.x = -0.16;
    ai.x = 0.16;

    const idle = createEmptyInput();
    stepCombat(player, ai, idle, { ...idle, lightPressed: true }, 0.016);
    expect(ai.activeAttack).toBe('light1');

    stepCombat(player, ai, { ...idle, dashPressed: true, moveZ: 1 }, idle, 0.016);
    expect(player.state).toBe('dash');
    expect(player.dashInvulnTimer).toBeGreaterThan(0);

    for (let i = 0; i < 12; i += 1) {
      stepCombat(player, ai, idle, idle, 0.016);
    }

    expect(player.hp).toBe(MAX_HP);
  });

  it('clamps fighters strictly inside the circular holographic arena', () => {
    const player = new Fighter('player');
    const ai = new Fighter('ai');
    const idle = createEmptyInput();
    const pushRight = { ...idle, moveX: 1 };

    for (let i = 0; i < 120; i += 1) {
      stepCombat(player, ai, pushRight, idle, 0.02);
    }

    expect(Math.hypot(player.x, player.z)).toBeLessThanOrEqual(ARENA_RADIUS - player.radius + 1e-4);
  });
});

describe('Upgraded mechanics: Overdrive, Wall-Splat, Signature Specials & Dojo', () => {
  it('activates Overdrive at <= 25% HP and amplifies damage by 15%', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    player.x = -0.16;
    ai.x = 0.16;
    player.hp = 28; // one hit will push below 25%

    const idle = createEmptyInput();
    stepCombat(player, ai, idle, { ...idle, lightPressed: true }, 0.016);
    let overdriveSeen = false;
    for (let i = 0; i < 12; i += 1) {
      const res = stepCombat(player, ai, idle, idle, 0.016);
      if (res.events.some((e) => e.type === 'overdrive' && e.fighter === 'player')) {
        overdriveSeen = true;
        break;
      }
    }

    expect(overdriveSeen).toBe(true);
    expect(player.overdriveActive).toBe(true);

    // Next attack deals amplified Overdrive damage
    player.state = 'idle';
    ai.state = 'idle';
    ai.x = 0.14;
    player.x = -0.14;
    const hpBefore = ai.hp;
    stepCombat(player, ai, { ...idle, lightPressed: true }, idle, 0.016);
    for (let i = 0; i < 10; i += 1) {
      stepCombat(player, ai, idle, idle, 0.016);
    }
    const expected = Math.round(ATTACK_SPECS.light1.damage * player.config.damageMult * OVERDRIVE_DAMAGE_MULT);
    expect(hpBefore - ai.hp).toBe(expected);
  });

  it('triggers Wall-Splat once per combo when knocked hard into the barrier and grants +10 special', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    player.x = -0.2;
    ai.x = ARENA_RADIUS - ai.radius - 0.01;
    ai.applyHitstun(0.4, 2.2, 0, 'player');
    const specialBefore = player.special;

    const res = stepCombat(player, ai, createEmptyInput(), createEmptyInput(), 0.02);
    expect(res.events.some((e) => e.type === 'wall_splat')).toBe(true);
    expect(ai.state).toBe('wall_splat');
    expect(ai.wallSplatUsedInCombo).toBe(true);
    expect(player.special).toBe(specialBefore + 10);

    // Second hard barrier impact during same combo does NOT re-trigger wall_splat
    ai.x = ARENA_RADIUS - ai.radius - 0.005;
    ai.state = 'hitstun';
    ai.vx = 2.0;
    const res2 = stepCombat(player, ai, createEmptyInput(), createEmptyInput(), 0.02);
    expect(res2.events.some((e) => e.type === 'wall_splat')).toBe(false);
  });

  it('executes Aegis-Golem healing nova and Magma-Rex tracking geyser hazards', () => {
    const golem = new Fighter('player', 'aegis-golem');
    const target = new Fighter('ai', 'volt-lynx');
    golem.hp = 60;
    golem.special = 100;
    golem.x = -0.15;
    target.x = 0.15;

    const idle = createEmptyInput();
    stepCombat(golem, target, { ...idle, specialPressed: true }, idle, 0.02);
    for (let i = 0; i < 16; i += 1) {
      stepCombat(golem, target, idle, idle, 0.02);
    }
    expect(golem.hp).toBe(72);

    // Magma-Rex spawns tracking floor geysers that project danger zones and erupt
    const magma = new Fighter('ai', 'magma-rex');
    const player = new Fighter('player', 'volt-lynx');
    magma.special = 100;
    magma.x = 0.25;
    player.x = -0.25;
    const hazards: SpecialHazard[] = [];

    stepCombat(player, magma, idle, { ...idle, specialPressed: true }, 0.02, undefined, true, { hazards });
    for (let i = 0; i < 20; i += 1) {
      stepCombat(player, magma, idle, idle, 0.02, undefined, true, { hazards });
    }
    expect(hazards.length).toBeGreaterThanOrEqual(1);
    const zones = collectActiveDangerZones(player, magma, hazards);
    expect(zones.some((z) => z.isGeyser)).toBe(true);

    let erupted = false;
    for (let i = 0; i < 40; i += 1) {
      const r = stepCombat(player, magma, idle, idle, 0.02, undefined, true, { hazards });
      if (r.events.some((e) => e.type === 'hazard_erupt')) {
        erupted = true;
        break;
      }
    }
    expect(erupted).toBe(true);
  });

  it('executes multi-hit Volt-Lynx Blink Barrage and Zephyr-Mantis Cyclone Vortex', () => {
    const lynx = new Fighter('player', 'volt-lynx');
    const dummy = new Fighter('ai', 'aegis-golem');
    lynx.special = 100;
    lynx.x = -0.35;
    dummy.x = 0.25;

    const idle = createEmptyInput();
    let blinkSteps = 0;
    stepCombat(lynx, dummy, { ...idle, specialPressed: true }, idle, 0.02);
    for (let i = 0; i < 40; i += 1) {
      const r = stepCombat(lynx, dummy, idle, idle, 0.02);
      blinkSteps += r.events.filter((e) => e.type === 'special_strike' && e.monsterKey === 'volt-lynx').length;
    }
    expect(blinkSteps).toBe(3);

    const mantis = new Fighter('player', 'zephyr-mantis');
    mantis.special = 100;
    mantis.x = -0.18;
    dummy.resetForRound();
    dummy.x = 0.14;
    let vortexSteps = 0;
    stepCombat(mantis, dummy, { ...idle, specialPressed: true }, idle, 0.02);
    for (let i = 0; i < 36; i += 1) {
      const r = stepCombat(mantis, dummy, idle, idle, 0.02);
      vortexSteps += r.events.filter((e) => e.type === 'special_strike' && e.monsterKey === 'zephyr-mantis').length;
    }
    expect(vortexSteps).toBe(3);
  });

  it('emits Parry Dojo timing diagnostics and prevents KO in training mode', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    player.x = -0.15;
    ai.x = 0.15;
    player.hp = 5;

    const idle = createEmptyInput();
    stepCombat(player, ai, idle, { ...idle, lightPressed: true }, 0.02, undefined, true, { mode: 'training' });
    for (let i = 0; i < 12; i += 1) {
      stepCombat(player, ai, idle, idle, 0.02, undefined, true, { mode: 'training' });
    }
    expect(player.hp).toBe(1); // Non-lethal dojo floor

    // Pressing block right after getting hit reports 'late' timing
    const lateRes = stepCombat(
      player,
      ai,
      { ...idle, blockHeld: true, blockJustPressed: true },
      idle,
      0.02,
      undefined,
      true,
      { mode: 'training' },
    );
    expect(lateRes.events.some((e) => e.type === 'parry_timing' && e.timing === 'late')).toBe(true);
  });
});

describe('AI Opponent aggression scaling', () => {
  it('scales decision speed, heavy windup, block chance, and combos across rounds 1 -> 3', () => {
    const r1 = getAIRoundProfile(1);
    const r2 = getAIRoundProfile(2);
    const r3 = getAIRoundProfile(3);

    expect(r1.heavyWindup).toBeGreaterThan(r2.heavyWindup);
    expect(r2.heavyWindup).toBeGreaterThan(r3.heavyWindup);
    expect(r1.decisionMax).toBeGreaterThan(r2.decisionMax);
    expect(r2.decisionMax).toBeGreaterThan(r3.decisionMax);
    expect(r1.blockChance).toBeLessThan(r2.blockChance);
    expect(r2.blockChance).toBeLessThan(r3.blockChance);
    expect(r1.punishChance).toBeLessThan(r3.punishChance);

    const brain = new AIOpponent();
    expect(brain.getHeavyWindupForRound(1)).toBe(0.52);
    expect(brain.getHeavyWindupForRound(2)).toBe(0.45);
    expect(brain.getHeavyWindupForRound(3)).toBe(0.40);
  });
});

describe('Practice Mode dummies & auto-meter', () => {
  it('holds continuous guard in block dummy mode and fires light combos in light_combos mode', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    const brain = new AIOpponent();
    player.x = -0.15;
    ai.x = 0.15;

    // 'block' dummy continuously holds guard so heavy attacks can drill Guard Break
    const blockInput = brain.thinkTraining(ai, player, 'block', 0.02);
    expect(blockInput.blockHeld).toBe(true);
    expect(blockInput.lightPressed).toBe(false);

    // Run until parry window expires then verify player heavy guard-breaks the blocking dummy
    const idle = createEmptyInput();
    stepCombat(player, ai, idle, blockInput, 0.02, undefined, true, { mode: 'training' });
    ai.parryWindowTimer = 0;
    stepCombat(player, ai, { ...idle, heavyPressed: true }, blockInput, 0.02, undefined, true, {
      mode: 'training',
    });
    let broke = false;
    for (let i = 0; i < 32; i += 1) {
      const res = stepCombat(player, ai, idle, blockInput, 0.02, undefined, true, { mode: 'training' });
      if (res.events.some((e) => e.type === 'guard_break' && e.defender === 'ai')) {
        broke = true;
        break;
      }
    }
    expect(broke).toBe(true);

    // 'light_combos' dummy initiates light attacks once timer elapses
    ai.resetForRound();
    ai.x = 0.15;
    brain.reset();
    let firedLight = false;
    for (let i = 0; i < 80; i += 1) {
      const inp = brain.thinkTraining(ai, player, 'light_combos', 0.02);
      if (inp.lightPressed) {
        firedLight = true;
        break;
      }
    }
    expect(firedLight).toBe(true);
  });

  it('automatically refills stamina and special meter when autoMeter is enabled', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    player.stamina = 10;
    player.special = 0;
    const idle = createEmptyInput();

    for (let i = 0; i < 80; i += 1) {
      stepCombat(player, ai, idle, idle, 0.02, undefined, true, {
        mode: 'training',
        autoMeter: true,
      });
    }

    expect(player.stamina).toBe(player.maxStamina);
    expect(player.special).toBe(player.maxSpecial);
  });
});

describe('InputManager configurable deadzone & gamepad diagnostics', () => {
  it('clamps deadzone to [0.05, 0.35], captures diagnostics, and suspends gameplay cleanly', () => {
    const manager = new InputManager();
    expect(manager.setDeadzone(0.01)).toBe(0.05);
    expect(manager.setDeadzone(0.9)).toBe(0.35);
    expect(manager.setDeadzone(0.22)).toBe(0.22);

    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    const fakePad = {
      index: 0,
      id: 'Xbox Wireless Controller (STANDARD GAMEPAD)',
      mapping: 'standard',
      connected: true,
      timestamp: 1234,
      axes: [0.18, 0, 0.65, -0.5],
      buttons: Array.from({ length: 16 }, (_, idx) => ({
        pressed: idx === 0 || idx === 6,
        touched: idx === 0 || idx === 6,
        value: idx === 0 ? 1 : idx === 6 ? 0.72 : 0,
      })),
      vibrationActuator: {
        type: 'dual-rumble',
        playEffect: () => Promise.resolve('complete'),
      },
    } as unknown as Gamepad;

    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [fakePad],
    });

    try {
      const identity = new Quaternion();
      // With deadzone 0.22, raw left stick X=0.18 filters to 0, while raw diagnostics retain 0.18
      const pollSuspended = manager.poll(0.016, identity, identity, false, true);
      expect(pollSuspended.fighterInput.lightPressed).toBe(false);
      expect(pollSuspended.fighterInput.moveX).toBe(0);
      expect(pollSuspended.gamepadConnected).toBe(true);

      const diag = manager.getDiagnostics();
      expect(diag.connected).toBe(true);
      expect(diag.deadzone).toBe(0.22);
      expect(diag.hasVibration).toBe(true);
      expect(diag.leftStickRaw.x).toBeCloseTo(0.18, 3);
      expect(diag.leftStickOut.x).toBe(0);
      expect(diag.rightStickOut.x).toBeGreaterThan(0.5);
      expect(diag.buttons[0].pressed).toBe(true);
      expect(diag.buttons[6].value).toBeCloseTo(0.72, 2);

      // Telemetry reflects active mapped buttons
      const tel = manager.getHudInputTelemetry(true);
      expect(tel.enabled).toBe(true);
      expect(tel.activeLabels).toContain('A:LIGHT');
      expect(tel.activeLabels).toContain('L2');

      // Test rumble helper invokes vibrationActuator cleanly
      expect(manager.testRumble('light')).toBe(true);
    } finally {
      if (origDescriptor) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origDescriptor);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
      manager.dispose();
    }
  });

  function makePad(overrides: Partial<Gamepad> & { index: number; id: string }): Gamepad {
    const base = {
      mapping: 'standard' as GamepadMappingType,
      connected: true,
      timestamp: 100,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      vibrationActuator: undefined,
    };
    return { ...base, ...overrides } as unknown as Gamepad;
  }

  function withMockGamepads(padsGetter: () => Array<Gamepad | null>, fn: () => void): void {
    const orig = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: padsGetter,
    });
    try {
      fn();
    } finally {
      if (orig) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', orig);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  }

  it('prefers real Bluetooth controller at slot 1 over phantom Android HID device at slot 0', () => {
    const manager = new InputManager();
    const phantom = makePad({
      index: 0,
      id: 'gpio-keys',
      mapping: '' as GamepadMappingType,
      axes: [0, 0],
      buttons: [{ pressed: false, touched: false, value: 0 }] as unknown as GamepadButton[],
    });
    const xbox = makePad({
      index: 1,
      id: 'Xbox Wireless Controller (STANDARD GAMEPAD)',
      mapping: 'standard',
    });

    try {
      withMockGamepads(() => [phantom, xbox], () => {
        const identity = new Quaternion();
        const res = manager.poll(0.016, identity, identity, false, false);
        const diag = manager.getDiagnostics();
        expect(res.gamepadConnected).toBe(true);
        expect(diag.activeIndex).toBe(1);
        expect(diag.activeKey).toBe('gp:1');
        expect(diag.activeSource).toBe('gamepad');
        expect(diag.devices.length).toBe(2);
      });
    } finally {
      manager.dispose();
    }
  });

  it('auto-switches on live activity without resting -1.0 trigger stealing focus, and supports manual pinning', () => {
    const manager = new InputManager();
    const identity = new Quaternion();
    let pad0 = makePad({
      index: 0,
      id: 'Controller Alpha',
      axes: [0, 0, 0, -1],
    });
    let pad1 = makePad({
      index: 1,
      id: 'Controller Beta',
      axes: [0, 0, 0, 0],
    });

    try {
      withMockGamepads(() => [pad0, pad1], () => {
        // Initial idle frame establishes baseline axes without resting -1 trigger firing activity
        manager.poll(0.016, identity, identity, false, false);
        expect(manager.getDiagnostics().activeKey).toBe('gp:0');

        // Live button press on slot 1 auto-switches active device to gp:1
        pad1 = makePad({
          index: 1,
          id: 'Controller Beta',
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: i === 0,
            touched: i === 0,
            value: i === 0 ? 1 : 0,
          })) as unknown as GamepadButton[],
        });
        const switched = manager.poll(0.016, identity, identity, false, false);
        expect(manager.getDiagnostics().activeKey).toBe('gp:1');
        expect(switched.fighterInput.lightPressed).toBe(true);

        // Manual pin forces gp:0 even while gp:1 stays pressed
        manager.setPreferredDeviceKey('gp:0');
        manager.poll(0.016, identity, identity, false, false);
        expect(manager.getDiagnostics().activeKey).toBe('gp:0');
        expect(manager.getDiagnostics().pinnedDeviceKey).toBe('gp:0');

        // Clearing pin returns to auto mode and picks active gp:1 again
        manager.setPreferredDeviceKey(null);
        manager.poll(0.016, identity, identity, false, false);
        expect(manager.getDiagnostics().activeKey).toBe('gp:1');
        expect(manager.getDiagnostics().pinnedDeviceKey).toBeNull();
      });
    } finally {
      manager.dispose();
    }
  });

  it('accepts relaxed non-standard controller with 2 buttons and Android hat-switch D-pad on axes[6]/axes[7]', () => {
    const manager = new InputManager();
    const identity = new Quaternion();
    const nonStd = makePad({
      index: 0,
      id: 'Bluetooth HID Mini Pad',
      mapping: '' as GamepadMappingType,
      axes: [0, 0, 0, 0, 0, 0, 1, 0],
      buttons: [
        { pressed: false, touched: false, value: 0 },
        { pressed: false, touched: false, value: 0 },
      ] as unknown as GamepadButton[],
    });

    try {
      withMockGamepads(() => [nonStd], () => {
        const res = manager.poll(0.016, identity, identity, false, false);
        const diag = manager.getDiagnostics();
        expect(diag.connected).toBe(true);
        expect(diag.activeSource).toBe('gamepad');
        expect(res.fighterInput.moveX).toBeGreaterThan(0.5);
      });
    } finally {
      manager.dispose();
    }
  });

  it('reads WebXR XRSession.inputSources gamepad thumbstick axes[2]/axes[3] and trigger button', () => {
    const manager = new InputManager();
    const identity = new Quaternion();
    const xrPad = makePad({
      index: 0,
      id: '',
      mapping: 'xr-standard' as GamepadMappingType,
      axes: [0, 0, 0.85, 0],
      buttons: Array.from({ length: 6 }, (_, i) => ({
        pressed: i === 0,
        touched: i === 0,
        value: i === 0 ? 1 : 0,
      })) as unknown as GamepadButton[],
    });
    const fakeXRSession = {
      inputSources: [
        {
          handedness: 'right',
          targetRayMode: 'tracked-pointer',
          profiles: ['generic-trigger-squeeze-thumbstick'],
          gamepad: xrPad,
        },
      ],
    } as unknown as XRSession;

    try {
      withMockGamepads(() => [], () => {
        const res = manager.poll(0.016, identity, identity, false, false, fakeXRSession);
        const diag = manager.getDiagnostics();
        expect(diag.connected).toBe(true);
        expect(diag.activeSource).toBe('xr');
        expect(diag.xrInputSources.length).toBe(1);
        expect(diag.leftStickRaw.x).toBeCloseTo(0.85, 2);
        expect(res.fighterInput.moveX).toBeGreaterThan(0.5);
        expect(res.fighterInput.lightPressed).toBe(true);
      });
    } finally {
      manager.dispose();
    }
  });

  it('maps Android Gamepad KeyboardEvent keyCode 96 to Light while ignoring desktop Numpad0', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const origWindow = (globalThis as { window?: unknown }).window;
    const mockWindow = {
      isSecureContext: true,
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };
    (globalThis as { window?: unknown }).window = mockWindow;

    const emitKeyDown = (ev: { key: string; code: string; keyCode: number }) => {
      for (const cb of listeners.get('keydown') ?? []) {
        cb({ ...ev, repeat: false, target: null, preventDefault: () => undefined });
      }
    };

    const manager = new InputManager();
    const identity = new Quaternion();

    try {
      withMockGamepads(() => [], () => {
        // Desktop Numpad0 must NOT trigger lightPressed
        emitKeyDown({ key: '0', code: 'Numpad0', keyCode: 96 });
        const numpadRes = manager.poll(0.016, identity, identity, false, false);
        expect(numpadRes.fighterInput.lightPressed).toBe(false);
        expect(manager.getDiagnostics().lastKeyEvent?.code).toBe('Numpad0');

        // Android Bluetooth HID/gamepad keyCode 96 with Unidentified code DOES trigger lightPressed
        emitKeyDown({ key: 'Unidentified', code: '', keyCode: 96 });
        const androidRes = manager.poll(0.016, identity, identity, false, false);
        expect(androidRes.fighterInput.lightPressed).toBe(true);
        expect(manager.getDiagnostics().lastKeyEvent?.keyCode).toBe(96);
        expect(manager.getDiagnostics().lastKeyEvent?.key).toBe('Unidentified');
      });
    } finally {
      manager.dispose();
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });
});

describe('6-pillar upgrade mechanics', () => {
  it('chains Light → Light → Heavy into launcher target combo and supports recovery dash-cancel', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    player.x = -0.14;
    ai.x = 0.14;
    const idle = createEmptyInput();

    let sawLauncher = false;
    let sawDashCancel = false;

    // Frame 1: start light1
    const lightPress = { ...idle, lightPressed: true };
    stepCombat(player, ai, lightPress, idle, 0.02);
    // Advance past 0.04s and queue light2
    for (let i = 0; i < 4; i += 1) {
      stepCombat(player, ai, i === 2 ? lightPress : idle, idle, 0.02);
    }
    // Advance through light1 into light2 and queue launcher via heavyPressed
    const heavyPress = { ...idle, heavyPressed: true };
    for (let i = 0; i < 30; i += 1) {
      const inp = player.comboStep === 2 && player.attackElapsed > 0.05 ? heavyPress : idle;
      stepCombat(player, ai, inp, idle, 0.02);
      if (player.activeAttack === 'launcher') {
        sawLauncher = true;
        break;
      }
    }
    expect(sawLauncher).toBe(true);

    // Advance into launcher recovery and dash-cancel
    for (let i = 0; i < 35; i += 1) {
      const inRec = player.activeAttack === 'launcher' && player.isAttackInRecovery();
      const inp = inRec ? { ...idle, dashPressed: true, moveX: -1 } : idle;
      const res = stepCombat(player, ai, inp, idle, 0.02);
      if (res.events.some((e) => e.type === 'dash_cancel')) {
        sawDashCancel = true;
        break;
      }
    }
    expect(sawDashCancel).toBe(true);
  });

  it('awards counter-hit bonus damage when striking an opponent during attack windup', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    player.x = -0.12;
    ai.x = 0.12;
    const idle = createEmptyInput();

    // Baseline light1 damage
    const baseRes = stepCombat(
      player,
      ai,
      { ...idle, lightPressed: true },
      idle,
      0.02,
    );
    let baseDmg = 0;
    for (let i = 0; i < 12; i += 1) {
      const r = i === 0 ? baseRes : stepCombat(player, ai, idle, idle, 0.02);
      const hit = r.events.find((e) => e.type === 'hit' && e.attacker === 'player');
      if (hit && hit.type === 'hit') {
        baseDmg = hit.damage;
        break;
      }
    }

    // Counter-hit against AI winding up a heavy attack
    player.resetForRound();
    ai.resetForRound();
    player.x = -0.12;
    ai.x = 0.12;
    let counterDmg = 0;
    let gotCounterFlag = false;
    stepCombat(
      player,
      ai,
      { ...idle, lightPressed: true },
      { ...idle, heavyPressed: true },
      0.02,
      0.6,
    );
    for (let i = 0; i < 12; i += 1) {
      const r = stepCombat(player, ai, idle, idle, 0.02, 0.6);
      const hit = r.events.find((e) => e.type === 'hit' && e.attacker === 'player');
      if (hit && hit.type === 'hit') {
        counterDmg = hit.damage;
        gotCounterFlag = Boolean(hit.counter);
        break;
      }
    }
    expect(gotCounterFlag).toBe(true);
    expect(counterDmg).toBeGreaterThan(baseDmg);
  });

  it('triggers Spark Clash on simultaneous heavy trade and resolves tug-of-war to winner', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    player.x = -0.12;
    ai.x = 0.12;
    const idle = createEmptyInput();
    const clash: ClashState = {
      active: false,
      timer: 0,
      duration: 1.15,
      balance: 0,
      x: 0,
      z: 0,
    };

    let sawClashStart = false;
    let clashWinner: string | null = null;
    const heavy = { ...idle, heavyPressed: true };

    // Both initiate heavy simultaneously with matching windup so both hit active phase together
    for (let i = 0; i < 35; i += 1) {
      const res = stepCombat(
        player,
        ai,
        i === 0 ? heavy : idle,
        i === 0 ? heavy : idle,
        0.02,
        ATTACK_SPECS.heavy.windup,
        true,
        { clash },
      );
      if (res.events.some((e) => e.type === 'clash_start')) {
        sawClashStart = true;
        break;
      }
    }
    expect(sawClashStart).toBe(true);
    expect(clash.active).toBe(true);

    // Player mashes clash taps to win tug-of-war
    for (let i = 0; i < 20; i += 1) {
      const res = stepCombat(player, ai, idle, idle, 0.02, undefined, true, {
        clash,
        playerClashTap: true,
        aiClashTap: false,
      });
      const resolved = res.events.find((e) => e.type === 'clash_resolve');
      if (resolved && resolved.type === 'clash_resolve') {
        clashWinner = resolved.winner;
        break;
      }
    }
    expect(clashWinner).toBe('player');
    expect(clash.active).toBe(false);
  });

  it('handles Storm Deck shock pylons, Prism Nexus orb pickups, and shrinking Sudden Death radius', () => {
    const player = new Fighter('player', 'volt-lynx');
    const ai = new Fighter('ai', 'magma-rex');
    const idle = createEmptyInput();

    // 1. Charged pylon shocks fighter knocked into effective boundary at angle 0 (+X)
    player.x = 0.36;
    player.z = 0;
    player.applyHitstun(0.4, 1.4, 0, 'ai');
    const hpBefore = player.hp;
    const shockRes = stepCombat(player, ai, idle, idle, 0.05, undefined, true, {
      effectiveRadius: 0.50,
      chargedPylonAngles: [0],
    });
    expect(shockRes.events.some((e) => e.type === 'shock_pylon' && e.fighter === 'player')).toBe(true);
    expect(player.hp).toBeLessThan(hpBefore);

    // 2. Sudden Death clamping keeps fighters inside shrunk effectiveRadius
    player.resetForRound();
    ai.resetForRound();
    player.x = 0.55;
    ai.x = -0.55;
    stepCombat(player, ai, idle, idle, 0.02, undefined, true, {
      effectiveRadius: 0.38,
    });
    expect(Math.hypot(player.x, player.z)).toBeLessThanOrEqual(0.38 - player.radius + 0.01);
    expect(Math.hypot(ai.x, ai.z)).toBeLessThanOrEqual(0.38 - ai.radius + 0.01);

    // 3. Prism Nexus orb pickup grants +35 special and +8 HP for shield orb
    player.resetForRound();
    player.x = 0;
    player.z = 0;
    player.hp = 60;
    player.special = 10;
    const orbs: ArenaOrb[] = [
      { id: 1, x: 0.05, z: 0, kind: 'shield', age: 0, ttl: 10 },
    ];
    const orbRes = stepCombat(player, ai, idle, idle, 0.02, undefined, true, {
      arenaOrbs: orbs,
    });
    expect(orbRes.events.some((e) => e.type === 'orb_pickup' && e.kind === 'shield')).toBe(true);
    expect(player.special).toBe(45);
    expect(player.hp).toBe(68);
    expect(orbs.length).toBe(0);
  });

  it('supports Chrono-Titan 2-phase boss armor mitigation, armor break, and Phase 2 enrage', () => {
    const player = new Fighter('player', 'volt-lynx');
    const boss = new Fighter('ai', 'chrono-titan');
    expect(boss.isBoss).toBe(true);
    expect(boss.bossArmor).toBe(40);
    expect(boss.bossPhase).toBe(1);

    player.x = -0.12;
    boss.x = 0.12;
    const idle = createEmptyInput();
    let sawArmorBreak = false;
    let sawPhase2 = false;

    // Repeated heavy strikes shatter core armor
    for (let i = 0; i < 8; i += 1) {
      player.state = 'idle';
      player.activeAttack = null;
      player.stamina = MAX_STAMINA;
      boss.state = 'idle';
      boss.x = 0.12;
      player.x = -0.12;
      stepCombat(player, boss, { ...idle, heavyPressed: true }, idle, 0.02);
      for (let t = 0; t < 35; t += 1) {
        const res = stepCombat(player, boss, idle, idle, 0.02);
        if (res.events.some((e) => e.type === 'boss_armor_break')) sawArmorBreak = true;
        if (res.events.some((e) => e.type === 'boss_phase2')) sawPhase2 = true;
      }
      if (sawArmorBreak) break;
    }
    expect(sawArmorBreak).toBe(true);
    expect(boss.bossArmor).toBe(0);

    // Push boss below 50% HP to trigger Phase 2 Enrage + armor recharge
    boss.hp = boss.maxHp * 0.5 + 5;
    player.state = 'idle';
    player.activeAttack = null;
    player.stamina = MAX_STAMINA;
    boss.state = 'idle';
    boss.x = 0.12;
    player.x = -0.12;
    stepCombat(player, boss, { ...idle, heavyPressed: true }, idle, 0.02);
    for (let t = 0; t < 35; t += 1) {
      const res = stepCombat(player, boss, idle, idle, 0.02);
      if (res.events.some((e) => e.type === 'boss_phase2')) sawPhase2 = true;
    }
    expect(sawPhase2).toBe(true);
    expect(boss.bossPhase).toBe(2);
    expect(boss.bossArmor).toBeGreaterThan(0);
    expect(boss.overdriveActive).toBe(true);
  });

  it('builds Survival perk modifiers, picks unique perks, and computes MatchGrade S/A/B/C', () => {
    const picked = pickRandomPerks(['chain-lightning'], 3, 42);
    expect(picked.length).toBe(3);
    expect(picked.every((p) => p.key !== 'chain-lightning')).toBe(true);

    const mods = buildModifiersFromPerks(['wide-parry', 'titan-plating', 'glass-cannon', 'double-dash']);
    expect(mods.parryWindowBonus).toBeCloseTo(0.1, 3);
    expect(mods.maxHpBonus).toBe(25);
    expect(mods.damageMult).toBeCloseTo(1.3, 3);
    expect(mods.dashCooldownMult).toBeCloseTo(0.55, 3);

    const sStats = createEmptyMatchStats('duel');
    sStats.won = true;
    sStats.damageDealt = 200;
    sStats.damageTaken = 30;
    sStats.maxCombo = 5;
    sStats.parries = 2;
    sStats.counterHits = 2;
    expect(computeMatchGrade(sStats)).toBe('S');

    const cStats = createEmptyMatchStats('duel');
    cStats.won = false;
    cStats.damageDealt = 20;
    cStats.damageTaken = 180;
    expect(computeMatchGrade(cStats)).toBe('C');
  });

  it('supports custom gamepad button remapping and dual-gamepad P2 polling', () => {
    const manager = new InputManager();
    const identity = new Quaternion();

    const makeDualPad = (index: number, id: string, pressedBtns: number[], axisX = 0): Gamepad =>
      ({
        index,
        id,
        mapping: 'standard',
        connected: true,
        timestamp: 200,
        axes: [axisX, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, i) => ({
          pressed: pressedBtns.includes(i),
          touched: pressedBtns.includes(i),
          value: pressedBtns.includes(i) ? 1 : 0,
        })),
        vibrationActuator: undefined,
      }) as unknown as Gamepad;

    const orig = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    try {
      // Rebind Light Attack from B0 to B2
      manager.setBinding('light', 2);
      expect(manager.getBindings().light).toBe(2);

      pads = [makeDualPad(0, 'P1 Pad', [2], 0.8), makeDualPad(1, 'P2 Pad', [0], -0.9)];
      const res = manager.poll(0.016, identity, identity, false, false, null, true);
      expect(res.fighterInput.lightPressed).toBe(true);
      expect(res.player2GamepadConnected).toBe(true);
      expect(res.player2Input.lightPressed).toBe(true);
      expect(res.player2Input.moveX).toBeLessThan(-0.5);

      // Reset restores B0 as Light
      const defaults = manager.resetBindings();
      expect(defaults.light).toBe(0);
    } finally {
      if (orig) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', orig);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
      manager.dispose();
    }
  });
});

describe('Graphics overhaul & AssetPipeline', () => {
  it('validates and normalizes AssetManifest entries while ignoring invalid keys and values', () => {
    const empty = normalizeManifest(null);
    expect(empty).toEqual({
      portraits: {},
      models: {},
      textures: {},
      arenas: {},
      perks: {},
      audio: {},
    });

    const parsed = normalizeManifest({
      portraits: {
        'volt-lynx': ' /assets/portraits/volt.png ',
        'chrono-titan': '',
        unknownFighter: '/assets/portraits/bad.png',
      },
      models: {
        'magma-rex': '/assets/models/magma.glb',
        'zephyr-mantis': 123,
      },
      textures: {
        arenaHex: '/assets/textures/hex.png',
        arenaStorm: '/assets/textures/storm.jpeg',
        arenaMagma: '   ',
        arenaPrism: '/assets/textures/prism.jpeg',
        bogusTex: '/assets/textures/x.png',
      },
      arenas: {
        'cyber-deck': '/assets/arenas/cyber-deck.jpeg',
        'prism-nexus': ' /assets/arenas/prism-nexus.jpeg ',
        badArena: '/assets/arenas/bad.jpeg',
      },
      perks: {
        'chain-lightning': '/assets/perks/chain-lightning.jpeg',
        'titan-plating': '',
        badPerk: '/assets/perks/bad.jpeg',
      },
      audio: {
        fight: '/assets/audio/fight.mp3',
        bossIntro: '/assets/audio/boss.wav',
        invalidCue: '/assets/audio/nope.mp3',
      },
    });

    expect(parsed.portraits).toEqual({ 'volt-lynx': '/assets/portraits/volt.png' });
    expect(parsed.models).toEqual({ 'magma-rex': '/assets/models/magma.glb' });
    expect(parsed.textures).toEqual({
      arenaHex: '/assets/textures/hex.png',
      arenaStorm: '/assets/textures/storm.jpeg',
      arenaPrism: '/assets/textures/prism.jpeg',
    });
    expect(parsed.arenas).toEqual({
      'cyber-deck': '/assets/arenas/cyber-deck.jpeg',
      'prism-nexus': '/assets/arenas/prism-nexus.jpeg',
    });
    expect(parsed.perks).toEqual({
      'chain-lightning': '/assets/perks/chain-lightning.jpeg',
    });
    expect(parsed.audio).toEqual({
      fight: '/assets/audio/fight.mp3',
      bossIntro: '/assets/audio/boss.wav',
    });
  });

  it('caps arena floor shader impact ripples at MAX_ARENA_RIPPLES and wraps cursor cleanly', () => {
    const ripples = createInitialArenaRipples();
    expect(ripples.length).toBe(MAX_ARENA_RIPPLES);
    let cursor = 0;

    for (let i = 0; i < MAX_ARENA_RIPPLES + 2; i += 1) {
      cursor = pushArenaRipple(ripples, cursor, i * 0.1, -i * 0.05, 0x00f5ff + i, 0.5 + i * 0.05);
    }

    expect(cursor).toBe(2);
    expect(ripples[0].x).toBeCloseTo(0.4, 4);
    expect(ripples[0].age).toBe(0);
    expect(ripples[0].active).toBe(true);
    expect(ripples[1].x).toBeCloseTo(0.5, 4);
    expect(ripples[2].x).toBeCloseTo(0.2, 4);
    expect(ripples[3].x).toBeCloseTo(0.3, 4);
  });

  it('generates valid non-empty position and normal attributes for all SculptedParts geometries', () => {
    const geos = [
      createBeveledPlateGeo(0.1, 0.08, 0.02, 0.004),
      createHexArmorGeo(0.06, 0.02, 0.003),
      createCurvedBladeGeo(0.14, 0.03, 0.006, 0.025),
      createSculptedTorsoGeo(0.08, 0.07, 0.11, 0.06, 0.16),
      createEnergyConduitGeo(
        [new Vector3(0, 0, 0), new Vector3(0.02, 0.04, 0.01), new Vector3(0.04, 0.07, 0.03)],
        0.006,
      ),
    ];

    try {
      for (const geo of geos) {
        const pos = geo.getAttribute('position');
        const norm = geo.getAttribute('normal');
        expect(pos).toBeDefined();
        expect(norm).toBeDefined();
        expect(pos.count).toBeGreaterThan(0);
        expect(norm.count).toBe(pos.count);
      }
    } finally {
      for (const geo of geos) geo.dispose();
    }
  });

  it('safely instantiates and disposes AssetPipeline in headless Node without throwing', () => {
    const pipeline = new AssetPipeline();
    expect(pipeline.hasCustomAssets()).toBe(false);
    expect(pipeline.getModel('volt-lynx')).toBeNull();
    expect(pipeline.getTexture('arenaHex')).toBeNull();
    expect(pipeline.getArenaThumbUrl('cyber-deck')).toBeNull();
    expect(pipeline.getPerkIconUrl('chain-lightning')).toBeNull();
    expect(pipeline.getAudioUrls()).toEqual({});
    pipeline.dispose();
  });
});

describe('AR pause & resume flow', () => {
  it('maps Android HID GamepadStart (keyCode 108) to pausePressed & startTapped without restarting', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const origWindow = (globalThis as { window?: unknown }).window;
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    (globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });

    const manager = new InputManager();
    const identity = new Quaternion();

    try {
      for (const cb of listeners.get('keydown') ?? []) {
        cb({
          key: 'Unidentified',
          code: '',
          keyCode: 108,
          repeat: false,
          target: null,
          preventDefault: () => undefined,
        });
      }
      const res = manager.poll(0.016, identity, identity, false, false);
      expect(res.pausePressed).toBe(true);
      expect(res.startTapped).toBe(true);
      expect(res.restartRequested).toBe(false);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });

  it('toggles pausePressed & startTapped on standard gamepad Start tap and clears buffered attacks on consumeBuffers()', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let startDown = false;
    let lightDown = false;
    let dashDown = false;
    const makePad = (): Gamepad =>
      ({
        index: 0,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        connected: true,
        timestamp: 300,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, i) => {
          const pressed = (i === 0 && lightDown) || (i === 1 && dashDown) || (i === 9 && startDown);
          return { pressed, touched: pressed, value: pressed ? 1 : 0 };
        }),
        vibrationActuator: undefined,
      }) as unknown as Gamepad;

    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [makePad()],
    });

    const manager = new InputManager();
    const identity = new Quaternion();

    try {
      // Press & release Start (button 9)
      startDown = true;
      manager.poll(0.016, identity, identity, false, false);
      startDown = false;
      const tapRes = manager.poll(0.016, identity, identity, false, false);
      expect(tapRes.startTapped).toBe(true);
      expect(tapRes.pausePressed).toBe(true);
      expect(tapRes.restartRequested).toBe(false);

      // Buffer light & dash, then consumeBuffers() (called on pause/unpause)
      lightDown = true;
      dashDown = true;
      const buffered = manager.poll(0.016, identity, identity, false, false);
      expect(buffered.fighterInput.lightPressed).toBe(true);
      expect(buffered.fighterInput.dashPressed).toBe(true);

      lightDown = false;
      dashDown = false;
      manager.consumeBuffers();
      const afterResume = manager.poll(0.016, identity, identity, false, false);
      expect(afterResume.fighterInput.lightPressed).toBe(false);
      expect(afterResume.fighterInput.dashPressed).toBe(false);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('renders HolographicMenu3D pause menu cleanly with both 6 and 7 items', () => {
    const origDoc = (globalThis as { document?: unknown }).document;
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect: () => undefined,
        fillRect: () => undefined,
        beginPath: () => undefined,
        moveTo: () => undefined,
        lineTo: () => undefined,
        quadraticCurveTo: () => undefined,
        closePath: () => undefined,
        fill: () => undefined,
        stroke: () => undefined,
        fillText: () => undefined,
      }),
    };
    (globalThis as { document?: unknown }).document = {
      createElement: () => fakeCanvas,
    };

    try {
      const menu = new HolographicMenu3D();
      menu.showPause(
        [
          { id: 'resume', label: 'RESUME' },
          { id: 'rematch', label: 'RESTART MATCH' },
          { id: 'arena', label: 'ARENA', value: 'AURA DECK' },
          { id: 'place', label: 'PLACE & SCALE' },
          { id: 'inputs', label: 'HUD INPUTS', value: 'ON' },
          { id: 'menu', label: 'MAIN MENU' },
        ],
        0,
      );
      expect(menu.mesh.visible).toBe(true);

      menu.showPause(
        [
          { id: 'resume-ar', label: 'RESUME IN AR' },
          { id: 'resume', label: 'RESUME (2D)' },
          { id: 'rematch', label: 'RESTART MATCH' },
          { id: 'arena', label: 'ARENA', value: 'AURA DECK' },
          { id: 'place', label: 'PLACE & SCALE' },
          { id: 'tester', label: 'CONTROLLER TEST' },
          { id: 'menu', label: 'MAIN MENU' },
        ],
        0,
        'AR SESSION PAUSED',
      );
      expect(menu.mesh.visible).toBe(true);
      menu.hide();
      expect(menu.mesh.visible).toBe(false);
      menu.dispose();
    } finally {
      if (origDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = origDoc;
      }
    }
  });
});

describe('D-pad gameplay & AR arbitration', () => {
  const makeTestPad = (overrides: Partial<Record<string, unknown>> = {}): Gamepad => {
    const base = {
      index: 0,
      id: 'Bluetooth Gamepad',
      mapping: 'standard',
      connected: true,
      timestamp: 400,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      vibrationActuator: undefined,
    };
    return { ...base, ...overrides } as unknown as Gamepad;
  };

  it('keeps Bluetooth gamepad D-pad buttons 12–15 moving fighter even when an XR input source is active', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    const xrPad = makeTestPad({
      index: 0,
      id: '',
      mapping: 'xr-standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 6 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const fakeXRSession = {
      inputSources: [
        {
          handedness: 'right',
          targetRayMode: 'tracked-pointer',
          profiles: ['generic-trigger-squeeze-thumbstick'],
          gamepad: xrPad,
        },
      ],
    } as unknown as XRSession;

    let btPad = makeTestPad({
      index: 0,
      id: 'Xbox Wireless Controller',
      mapping: 'standard',
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
    });

    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [btPad],
    });

    const manager = new InputManager();
    const identity = new Quaternion();

    try {
      // Frame 1: idle baseline
      manager.poll(0.016, identity, identity, false, false, fakeXRSession);

      // Frame 2: hold D-pad Right (button 15) on BT gamepad while XR source stays connected
      btPad = makeTestPad({
        index: 0,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        buttons: Array.from({ length: 16 }, (_, i) => ({
          pressed: i === 15,
          touched: i === 15,
          value: i === 15 ? 1 : 0,
        })),
      });
      const res = manager.poll(0.016, identity, identity, false, false, fakeXRSession);
      expect(res.fighterInput.moveX).toBeGreaterThan(0.8);
      expect(manager.getDiagnostics().activeSource).toBe('gamepad');

      // Frame 3: sustained hold keeps activeSource as BT gamepad & continues moving
      const resHold = manager.poll(0.016, identity, identity, false, false, fakeXRSession);
      expect(resHold.fighterInput.moveX).toBeGreaterThan(0.8);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('decodes 6-axis non-standard and 8-axis standard hat D-pads while ignoring -1.0 resting triggers', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const identity = new Quaternion();

    try {
      // Case A: 6-axis non-standard pad with hat D-pad on axes[4]/axes[5] resting at 0
      const mgrA = new InputManager();
      pads = [makeTestPad({ mapping: '', axes: [0, 0, 0, 0, 0, 0], buttons: [{ pressed: false, touched: false, value: 0 }, { pressed: false, touched: false, value: 0 }] })];
      mgrA.poll(0.016, identity, identity, false, false);
      pads = [makeTestPad({ mapping: '', axes: [0, 0, 0, 0, 0, -1], buttons: [{ pressed: false, touched: false, value: 0 }, { pressed: false, touched: false, value: 0 }] })];
      const resA = mgrA.poll(0.016, identity, identity, false, false);
      expect(resA.fighterInput.moveZ).toBeLessThan(-0.8);
      mgrA.dispose();

      // Case B: 8-axis pad reporting mapping='standard' with hat D-pad on axes[6]/axes[7]
      const mgrB = new InputManager();
      pads = [makeTestPad({ mapping: 'standard', axes: [0, 0, 0, 0, 0, 0, 0, 0] })];
      mgrB.poll(0.016, identity, identity, false, false);
      pads = [makeTestPad({ mapping: 'standard', axes: [0, 0, 0, 0, 0, 0, -1, 0] })];
      const resB = mgrB.poll(0.016, identity, identity, false, false);
      expect(resB.fighterInput.moveX).toBeLessThan(-0.8);
      mgrB.dispose();

      // Case C: 6-axis non-standard pad with analog triggers resting at -1.0 on axes[4]/axes[5] must NOT trigger D-pad
      const mgrC = new InputManager();
      pads = [makeTestPad({ mapping: '', axes: [0, 0, 0, 0, -1, -1], buttons: [{ pressed: false, touched: false, value: 0 }, { pressed: false, touched: false, value: 0 }] })];
      const resC = mgrC.poll(0.016, identity, identity, false, false);
      expect(Math.hypot(resC.fighterInput.moveX, resC.fighterInput.moveZ)).toBeCloseTo(0, 3);
      mgrC.dispose();
    } finally {
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('normalizes Android D-pad KeyboardEvents with empty code into directional movement and clears on keyup', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const origWindow = (globalThis as { window?: unknown }).window;
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    (globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });

    const emit = (type: string, ev: { key: string; code: string; keyCode: number }) => {
      for (const cb of listeners.get(type) ?? []) {
        cb({ ...ev, repeat: false, target: null, preventDefault: () => undefined });
      }
    };

    const manager = new InputManager();
    const identity = new Quaternion();

    try {
      emit('keydown', { key: 'ArrowRight', code: '', keyCode: 22 });
      const downRes = manager.poll(0.016, identity, identity, false, false);
      expect(downRes.fighterInput.moveX).toBeGreaterThan(0.8);

      emit('keyup', { key: 'ArrowRight', code: '', keyCode: 22 });
      const upRes = manager.poll(0.016, identity, identity, false, false);
      expect(Math.hypot(upRes.fighterInput.moveX, upRes.fighterInput.moveZ)).toBeCloseTo(0, 3);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });

  it('resetMenuEdges prevents held or queued Start/Escape from triggering pausePressed right after entering AR', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let btPad = makeTestPad({
      index: 0,
      id: 'Xbox Wireless Controller',
      mapping: 'standard',
      buttons: Array.from({ length: 16 }, (_, i) => ({
        pressed: i === 9,
        touched: i === 9,
        value: i === 9 ? 1 : 0,
      })),
    });

    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [btPad],
    });

    const manager = new InputManager();
    const identity = new Quaternion();

    try {
      // Frame 1: Start held on title screen
      manager.poll(0.016, identity, identity, false, false);
      // Enter AR / start match while Start is still held
      manager.resetMenuEdges();
      // Frame 2: Start released right after entering AR -> must NOT fire pausePressed
      btPad = makeTestPad({
        index: 0,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      });
      const afterRelease = manager.poll(0.016, identity, identity, false, false);
      expect(afterRelease.pausePressed).toBe(false);
      expect(afterRelease.startTapped).toBe(false);

      // Next intentional press + release DOES fire pausePressed
      btPad = makeTestPad({
        index: 0,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        buttons: Array.from({ length: 16 }, (_, i) => ({
          pressed: i === 9,
          touched: i === 9,
          value: i === 9 ? 1 : 0,
        })),
      });
      manager.poll(0.016, identity, identity, false, false);
      btPad = makeTestPad({
        index: 0,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      });
      const nextTap = manager.poll(0.016, identity, identity, false, false);
      expect(nextTap.pausePressed).toBe(true);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('merges D-pad from a Bluetooth controller whose ID contains virtual/keyboard when XR input is active and reports debug line', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    const xrPad = makeTestPad({
      index: 0,
      id: '',
      mapping: 'xr-standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 6 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const fakeXRSession = {
      inputSources: [
        {
          handedness: 'right',
          targetRayMode: 'tracked-pointer',
          profiles: ['generic-trigger-squeeze-thumbstick'],
          gamepad: xrPad,
        },
      ],
    } as unknown as XRSession;

    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const manager = new InputManager();
    const identity = new Quaternion();

    try {
      // Frame 1: transient empty navigator.getGamepads() forces sticky xr:0
      manager.poll(0.016, identity, identity, false, false, fakeXRSession);
      expect(manager.getDiagnostics().activeSource).toBe('xr');

      // Pin xr:0 explicitly to verify merging still reads BT D-pad even when XR source is pinned
      manager.setPreferredDeviceKey('xr:0');
      pads = [
        makeTestPad({
          index: 0,
          id: 'Virtual Keyboard Gamepad',
          mapping: '',
          axes: [0, 0, 0, 0, 0, 0, 0, 0],
          buttons: Array.from({ length: 14 }, (_, i) => ({
            pressed: i === 13,
            touched: i === 13,
            value: i === 13 ? 1 : 0,
          })),
        }),
      ];

      const merged = manager.poll(0.016, identity, identity, false, false, fakeXRSession);
      expect(merged.navDown).toBe(true);
      expect(merged.fighterInput.moveZ).toBeGreaterThan(0.8);
      expect(manager.getCompactDebugLine()).toContain('SRC:xr:0');
      expect(manager.getCompactDebugLine()).toContain('DP:D');

      // In Auto mode, sticky xr:0 switches back cleanly to the usable BT gamepad
      manager.setPreferredDeviceKey(null);
      manager.poll(0.016, identity, identity, false, false, fakeXRSession);
      expect(manager.getDiagnostics().activeSource).toBe('gamepad');
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('guards AR visibilitychange auto-pause until visible was reached and entry grace timer elapsed', () => {
    // Transient blur before session ever reached visible -> do NOT pause
    expect(
      shouldAutoPauseOnXRVisibility({
        visibilityState: 'visible-blurred',
        arSeenVisible: false,
        arEntryGraceTimer: 0,
        phase: 'round_intro',
        pauseMenuOpen: false,
        perkDraftActive: false,
      }),
    ).toEqual({ pause: false, nextSeenVisible: false });

    // First visible transition records seenVisible = true
    expect(
      shouldAutoPauseOnXRVisibility({
        visibilityState: 'visible',
        arSeenVisible: false,
        arEntryGraceTimer: 1.8,
        phase: 'round_intro',
        pauseMenuOpen: false,
        perkDraftActive: false,
      }),
    ).toEqual({ pause: false, nextSeenVisible: true });

    // Blur during startup grace window -> still do NOT pause
    expect(
      shouldAutoPauseOnXRVisibility({
        visibilityState: 'visible-blurred',
        arSeenVisible: true,
        arEntryGraceTimer: 0.7,
        phase: 'fighting',
        pauseMenuOpen: false,
        perkDraftActive: false,
      }),
    ).toEqual({ pause: false, nextSeenVisible: true });

    // Real blur after visible + grace window expired -> DOES pause
    expect(
      shouldAutoPauseOnXRVisibility({
        visibilityState: 'hidden',
        arSeenVisible: true,
        arEntryGraceTimer: 0,
        phase: 'fighting',
        pauseMenuOpen: false,
        perkDraftActive: false,
      }),
    ).toEqual({ pause: true, nextSeenVisible: true });
  });

  it('rejects optical hand-tracking, gaze, and transient XR pointers and ignores XR select/squeeze attacks', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    const handSource = {
      handedness: 'right',
      targetRayMode: 'tracked-pointer',
      profiles: ['generic-hand-select-grasp'],
      hand: {},
      gamepad: makeTestPad({
        index: 0,
        id: '',
        mapping: 'xr-standard',
        axes: [0, 0, 0, 0],
        buttons: [
          { pressed: true, touched: true, value: 1 },
          { pressed: true, touched: true, value: 1 },
        ],
      }),
    } as unknown as XRInputSource;
    const gazeSource = {
      handedness: 'none',
      targetRayMode: 'gaze',
      profiles: ['generic-trigger'],
      gamepad: makeTestPad({
        index: 1,
        id: '',
        mapping: 'xr-standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 4 }, (_, i) => ({
          pressed: i === 0,
          touched: i === 0,
          value: i === 0 ? 1 : 0,
        })),
      }),
    } as unknown as XRInputSource;
    const transientSource = {
      handedness: 'none',
      targetRayMode: 'transient-pointer',
      profiles: ['generic-touchscreen'],
      gamepad: makeTestPad({
        index: 2,
        id: '',
        mapping: 'xr-standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 4 }, (_, i) => ({
          pressed: i === 0,
          touched: i === 0,
          value: i === 0 ? 1 : 0,
        })),
      }),
    } as unknown as XRInputSource;
    const physicalController = {
      handedness: 'right',
      targetRayMode: 'tracked-pointer',
      profiles: ['generic-trigger-squeeze-thumbstick'],
      gamepad: makeTestPad({
        index: 0,
        id: '',
        mapping: 'xr-standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 6 }, () => ({ pressed: false, touched: false, value: 0 })),
      }),
    } as unknown as XRInputSource;

    expect(isPhysicalXRController(handSource)).toBe(false);
    expect(isPhysicalXRController(gazeSource)).toBe(false);
    expect(isPhysicalXRController(transientSource)).toBe(false);
    expect(isPhysicalXRController(physicalController)).toBe(true);

    const fakeXRSession = {
      inputSources: [handSource, gazeSource, transientSource],
    } as unknown as XRSession;
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });

    const manager = new InputManager();
    const identity = new Quaternion();
    try {
      manager.notifyXRSelectStart(false);
      manager.notifyXRSqueezeStart(false);
      const res = manager.poll(0.016, identity, identity, false, false, fakeXRSession);
      expect(res.gamepadConnected).toBe(false);
      expect(res.fighterInput.lightPressed).toBe(false);
      expect(res.fighterInput.heavyPressed).toBe(false);
      expect(res.fighterInput.dashPressed).toBe(false);
      expect(res.fighterInput.blockHeld).toBe(false);
      expect(res.fighterInput.specialPressed).toBe(false);
      expect(manager.getDiagnostics().xrInputSources).toHaveLength(3);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('rejects phantom XREAL IMU/HID nodes and 0.50 analog chatter when BT controller is turned off', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    const xrealSensorNode = makeTestPad({
      index: 0,
      id: 'XREAL Aura IMU Sensor',
      mapping: '',
      axes: [0.35, -0.42, 0.12],
      buttons: Array.from({ length: 8 }, () => ({ pressed: false, touched: false, value: 0.52 })),
    });
    const xboxPad = makeTestPad({
      index: 1,
      id: 'Xbox Wireless Controller',
      mapping: 'standard',
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
    });

    let pads: Array<Gamepad | null> = [xrealSensorNode, xboxPad];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const manager = new InputManager();
    const identity = new Quaternion();
    try {
      const withPad = manager.poll(0.016, identity, identity, false, false);
      expect(withPad.gamepadConnected).toBe(true);
      expect(manager.getDiagnostics().activeIndex).toBe(1);

      // Turn off Bluetooth controller: only noisy XREAL sensor node remains
      pads = [
        makeTestPad({
          index: 0,
          id: 'XREAL Aura IMU Sensor',
          mapping: '',
          axes: [0.68, -0.55, 0.25],
          buttons: Array.from({ length: 8 }, () => ({ pressed: false, touched: false, value: 0.52 })),
        }),
      ];
      const offRes = manager.poll(0.016, identity, identity, false, false);
      expect(offRes.gamepadConnected).toBe(false);
      expect(offRes.fighterInput.lightPressed).toBe(false);
      expect(offRes.fighterInput.heavyPressed).toBe(false);
      expect(offRes.fighterInput.dashPressed).toBe(false);
      expect(offRes.fighterInput.blockHeld).toBe(false);
      expect(offRes.fighterInput.specialPressed).toBe(false);
      expect(manager.getDiagnostics().devices).toHaveLength(1);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('prunes stale eventGamepads when navigator.getGamepads() reports null after disconnect', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const origWindow = (globalThis as { window?: unknown }).window;
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    (globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };

    const cachedPad = makeTestPad({
      index: 0,
      id: 'Xbox Wireless Controller',
      mapping: 'standard',
      buttons: Array.from({ length: 16 }, (_, i) => ({
        pressed: i === 0,
        touched: i === 0,
        value: i === 0 ? 1 : 0,
      })),
    });
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const manager = new InputManager();
    const identity = new Quaternion();
    try {
      for (const cb of listeners.get('gamepadconnected') ?? []) {
        cb({ gamepad: cachedPad });
      }
      // Empty array fallback accepts event-cached pad
      const wakeRes = manager.poll(0.016, identity, identity, false, false);
      expect(wakeRes.gamepadConnected).toBe(true);

      // Live array reports [null] -> prune cached pad so button 0 does NOT stay stuck firing
      pads = [null];
      const prunedRes = manager.poll(0.016, identity, identity, false, false);
      expect(prunedRes.gamepadConnected).toBe(false);
      expect(prunedRes.fighterInput.lightPressed).toBe(false);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });

  it('decodes self-healing 8-axis hat D-pads, locks -1.0 trigger pairs, and merges split-node 1P gamepads', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const identity = new Quaternion();
    try {
      // 1) 8-axis controller with D-pad on axes[4]/axes[5] (standard & non-standard)
      for (const mapping of ['standard', ''] as const) {
        const mgr = new InputManager();
        pads = [makeTestPad({ index: 0, id: 'Android BT Pad', mapping, axes: [0, 0, 0, 0, 0, 0, 0, 0] })];
        mgr.poll(0.016, identity, identity, false, false);
        pads = [makeTestPad({ index: 0, id: 'Android BT Pad', mapping, axes: [0, 0, 0, 0, 1, 0, 0, 0] })];
        const res = mgr.poll(0.016, identity, identity, false, false);
        expect(res.fighterInput.moveX).toBeGreaterThan(0.8);
        expect(mgr.getDiagnostics().decodedDpad.right).toBe(true);
        mgr.dispose();
      }

      // 2) Frame-1 wake with D-pad Down held on axes[5]=1 self-heals on release and decodes Left
      const mgrHeal = new InputManager();
      pads = [makeTestPad({ index: 0, id: 'Android BT Pad', mapping: '', axes: [0, 0, 0, 0, 0, 1] })];
      const wakeDown = mgrHeal.poll(0.016, identity, identity, false, false);
      expect(wakeDown.fighterInput.moveZ).toBeGreaterThan(0.8);
      pads = [makeTestPad({ index: 0, id: 'Android BT Pad', mapping: '', axes: [0, 0, 0, 0, 0, 0] })];
      mgrHeal.poll(0.016, identity, identity, false, false);
      pads = [makeTestPad({ index: 0, id: 'Android BT Pad', mapping: '', axes: [0, 0, 0, 0, -1, 0] })];
      const healedLeft = mgrHeal.poll(0.016, identity, identity, false, false);
      expect(healedLeft.fighterInput.moveX).toBeLessThan(-0.8);
      mgrHeal.dispose();

      // 3) Dual -1.0/-1.0 resting triggers swept through 0.0 to +1.0 stay locked and never fire hat D-pad
      const mgrTrig = new InputManager();
      pads = [makeTestPad({ index: 0, id: 'Trigger Pad', mapping: '', axes: [0, 0, 0, 0, -1, -1] })];
      mgrTrig.poll(0.016, identity, identity, false, false);
      pads = [makeTestPad({ index: 0, id: 'Trigger Pad', mapping: '', axes: [0, 0, 0, 0, 0, 0] })];
      mgrTrig.poll(0.016, identity, identity, false, false);
      pads = [makeTestPad({ index: 0, id: 'Trigger Pad', mapping: '', axes: [0, 0, 0, 0, 1, 1] })];
      const trigPull = mgrTrig.poll(0.016, identity, identity, false, false);
      expect(Math.hypot(trigPull.fighterInput.moveX, trigPull.fighterInput.moveZ)).toBeCloseTo(0, 3);
      mgrTrig.dispose();

      // 4) Split-node BT controller merges D-pad in 1P mode, keeps P1/P2 separate in 2P Versus
      const mgrSplit = new InputManager();
      pads = [
        makeTestPad({
          index: 0,
          id: 'Gamepad Node A',
          mapping: 'standard',
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: i === 0,
            touched: i === 0,
            value: i === 0 ? 1 : 0,
          })),
        }),
        makeTestPad({
          index: 1,
          id: 'Gamepad Node B',
          mapping: '',
          axes: [0, 0, 0, 0, 0, 0, -1, 0],
          buttons: Array.from({ length: 4 }, () => ({ pressed: false, touched: false, value: 0 })),
        }),
      ];
      const res1P = mgrSplit.poll(0.016, identity, identity, false, false, null, false);
      expect(res1P.fighterInput.lightPressed).toBe(true);
      expect(res1P.fighterInput.moveX).toBeLessThan(-0.8);

      const res2P = mgrSplit.poll(0.016, identity, identity, false, false, null, true);
      expect(res2P.fighterInput.moveX).toBeCloseTo(0, 3);
      expect(res2P.player2Input.moveX).toBeLessThan(-0.8);
      mgrSplit.dispose();
    } finally {
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('holds sub-frame DPadRight keydown+keyup pulse for 55ms and ignores empty-code Numpad key 0 (#96)', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const origWindow = (globalThis as { window?: unknown }).window;
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    (globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });

    const emit = (type: string, ev: { key: string; code: string; keyCode: number }) => {
      for (const cb of listeners.get(type) ?? []) {
        cb({ ...ev, repeat: false, target: null, preventDefault: () => undefined });
      }
    };

    const manager = new InputManager();
    const identity = new Quaternion();
    try {
      // Sub-frame DPadRight keydown + keyup before poll() still delivers rightward movement
      emit('keydown', { key: 'DPadRight', code: 'DPadRight', keyCode: 22 });
      emit('keyup', { key: 'DPadRight', code: 'DPadRight', keyCode: 22 });
      const pulseRes = manager.poll(0.016, identity, identity, false, false);
      expect(pulseRes.fighterInput.moveX).toBeGreaterThan(0.8);

      // Once 55ms pulse expires, movement clears
      const clearedRes = manager.poll(0.06, identity, identity, false, false);
      expect(Math.hypot(clearedRes.fighterInput.moveX, clearedRes.fighterInput.moveZ)).toBeCloseTo(0, 3);

      // Empty code with key='0' and keyCode=96 (Android soft keyboard Numpad 0) must NOT fire lightPressed
      emit('keydown', { key: '0', code: '', keyCode: 96 });
      const numpadRes = manager.poll(0.016, identity, identity, false, false);
      expect(numpadRes.fighterInput.lightPressed).toBe(false);
    } finally {
      manager.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });

  it('connects and merges XREAL XREAL AURA (Slot 0) with non-standard BT pad, Mouse pad, or 2-axis 0-button D-pad node (Slot 1)', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });
    const identity = new Quaternion();

    try {
      const xrealIdle = () =>
        makeTestPad({
          index: 0,
          id: 'XREAL XREAL AURA',
          mapping: '',
          axes: [0, 0, 0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
        });
      const slot1Pad = (id: string, btn0: boolean, hatX: number) =>
        makeTestPad({
          index: 1,
          id,
          mapping: '',
          axes: [0, 0, 0, 0, 0, 0, hatX, 0],
          buttons: Array.from({ length: 8 }, (_, i) => ({
            pressed: i === 0 && btn0,
            touched: i === 0 && btn0,
            value: i === 0 && btn0 ? 1 : 0,
          })),
        });

      // Case A: Slot 0 = XREAL XREAL AURA (non-standard), Slot 1 = non-standard BT controller
      const mgrA = new InputManager();
      pads = [xrealIdle(), slot1Pad('BT Mini Controller', false, 0)];
      const wakeA = mgrA.poll(0.016, identity, identity, false, false);
      expect(wakeA.gamepadConnected).toBe(true);
      expect(mgrA.getDiagnostics().connected).toBe(true);
      expect(mgrA.getDiagnostics().activeIndex).toBe(1);

      // Slot 0 fires verified-rest Heavy (B2) while Slot 1 fires Light (B0) and Hat Right (axis 6 = +1)
      pads = [
        makeTestPad({
          index: 0,
          id: 'XREAL XREAL AURA',
          mapping: '',
          axes: [0, 0, 0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: i === 2,
            touched: i === 2,
            value: i === 2 ? 1 : 0,
          })),
        }),
        slot1Pad('BT Mini Controller', true, 1),
      ];
      const mergedA = mgrA.poll(0.016, identity, identity, false, false, null, false);
      expect(mergedA.fighterInput.lightPressed).toBe(true);
      expect(mergedA.fighterInput.heavyPressed).toBe(true);
      expect(mergedA.fighterInput.moveX).toBeGreaterThan(0.8);
      expect(mgrA.getDiagnostics().buttons[0]?.pressed).toBe(true);
      expect(mgrA.getDiagnostics().buttons[2]?.pressed).toBe(true);
      expect(mgrA.getDiagnostics().decodedDpad.right).toBe(true);

      // In 2P Versus mode, Slot 0 and Slot 1 remain isolated
      const vsA = mgrA.poll(0.016, identity, identity, false, false, null, true);
      expect(vsA.player2Input.moveX).toBeCloseTo(0, 3);
      expect(vsA.fighterInput.moveX).toBeGreaterThan(0.8);
      mgrA.dispose();

      // Case B: Slot 0 = XREAL XREAL AURA, Slot 1 = 'Bluetooth Mouse' composite HID pad
      const mgrMouse = new InputManager();
      pads = [xrealIdle(), slot1Pad('Bluetooth Mouse', false, 0)];
      const wakeMouse = mgrMouse.poll(0.016, identity, identity, false, false);
      expect(wakeMouse.gamepadConnected).toBe(true);
      expect(mgrMouse.getDiagnostics().connected).toBe(true);
      expect(mgrMouse.getDiagnostics().activeIndex).toBe(1);

      pads = [xrealIdle(), slot1Pad('Bluetooth Mouse', true, 1)];
      const mergedMouse = mgrMouse.poll(0.016, identity, identity, false, false, null, false);
      expect(mergedMouse.fighterInput.lightPressed).toBe(true);
      expect(mergedMouse.fighterInput.moveX).toBeGreaterThan(0.8);
      expect(mgrMouse.getDiagnostics().buttons[0]?.pressed).toBe(true);
      expect(mgrMouse.getDiagnostics().decodedDpad.right).toBe(true);
      mgrMouse.dispose();

      // Case C: Slot 0 = XREAL XREAL AURA, Slot 1 = split 2-axis 0-button D-pad node
      const mgrB = new InputManager();
      pads = [
        xrealIdle(),
        makeTestPad({ index: 1, id: 'HID DPad Node', mapping: '', axes: [0, 0], buttons: [] }),
      ];
      const wakeB = mgrB.poll(0.016, identity, identity, false, false);
      expect(wakeB.gamepadConnected).toBe(true);
      expect(mgrB.getDiagnostics().activeIndex).toBe(1);

      pads = [
        xrealIdle(),
        makeTestPad({ index: 1, id: 'HID DPad Node', mapping: '', axes: [0, -1], buttons: [] }),
      ];
      const dpadUpB = mgrB.poll(0.016, identity, identity, false, false);
      expect(dpadUpB.fighterInput.moveZ).toBeLessThan(-0.8);
      expect(mgrB.getDiagnostics().decodedDpad.up).toBe(true);
      mgrB.dispose();
    } finally {
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('connects sole XREAL XREAL AURA for inspection while blocking stuck-high buttons, 0.52-0.80 chatter, and drifting axes', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });
    const identity = new Quaternion();
    const mgr = new InputManager();

    try {
      // Frame 1: stuck-high B0, 0.52-0.80 chatter on B1..B5, clean rest on B2, drifting IMU/trackpad axes
      pads = [
        makeTestPad({
          index: 0,
          id: 'XREAL XREAL AURA',
          mapping: '',
          axes: [0.45, -0.38, 0.68, -0.55, 0.72, -0.61],
          buttons: Array.from({ length: 12 }, (_, i) => {
            if (i === 0) return { pressed: true, touched: true, value: 1 };
            if (i === 1) return { pressed: false, touched: false, value: 0.8 };
            if (i === 2) return { pressed: false, touched: false, value: 0 };
            if (i <= 5) return { pressed: false, touched: false, value: 0.52 };
            return { pressed: false, touched: false, value: 0 };
          }),
        }),
      ];
      const f1 = mgr.poll(0.016, identity, identity, false, false);
      expect(f1.gamepadConnected).toBe(true);
      expect(mgr.getDiagnostics().connected).toBe(true);
      expect(f1.fighterInput.lightPressed).toBe(false);
      expect(f1.fighterInput.heavyPressed).toBe(false);
      expect(f1.fighterInput.dashPressed).toBe(false);
      expect(f1.fighterInput.blockHeld).toBe(false);
      expect(f1.fighterInput.specialPressed).toBe(false);
      expect(Math.hypot(f1.fighterInput.moveX, f1.fighterInput.moveZ)).toBeCloseTo(0, 3);

      // Frame 2: clean verified-rest press on B2 (Heavy) + quantized hat D-pad Right (axes[4] = +1, axes[5] = 0)
      pads = [
        makeTestPad({
          index: 0,
          id: 'XREAL XREAL AURA',
          mapping: '',
          axes: [0.51, -0.44, 0.72, -0.49, 1, 0],
          buttons: Array.from({ length: 12 }, (_, i) => {
            if (i === 0) return { pressed: true, touched: true, value: 1 };
            if (i === 1) return { pressed: false, touched: false, value: 0.8 };
            if (i === 2) return { pressed: true, touched: true, value: 1 };
            if (i <= 5) return { pressed: false, touched: false, value: 0.52 };
            return { pressed: false, touched: false, value: 0 };
          }),
        }),
      ];
      const f2 = mgr.poll(0.016, identity, identity, false, false);
      expect(f2.fighterInput.lightPressed).toBe(false);
      expect(f2.fighterInput.dashPressed).toBe(false);
      expect(f2.fighterInput.heavyPressed).toBe(true);
      expect(f2.fighterInput.moveX).toBeGreaterThan(0.8);
      expect(mgr.getDiagnostics().decodedDpad.right).toBe(true);
    } finally {
      mgr.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('accepts OpenXR-bridged Bluetooth gamepads, merges frozen gp axes with live XR axes/D-pad, and includes XR telemetry', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });
    const identity = new Quaternion();
    const mgr = new InputManager();

    const makeButtons = (count: number, pressedIndices: number[] = []) =>
      Array.from({ length: count }, (_, i) => {
        const pressed = pressedIndices.includes(i);
        return { pressed, touched: pressed, value: pressed ? 1 : 0 };
      });

    const handSource = {
      handedness: 'right',
      targetRayMode: 'tracked-pointer',
      profiles: ['generic-hand-select-grasp'],
      hand: {},
      gamepad: makeTestPad({ index: 0, id: '', mapping: 'xr-standard', axes: [0, 0, 0, 0], buttons: makeButtons(2, [0]) }),
    } as unknown as XRInputSource;
    const gazeTrigger = {
      handedness: 'none',
      targetRayMode: 'gaze',
      profiles: ['generic-trigger'],
      gamepad: makeTestPad({ index: 1, id: '', mapping: 'xr-standard', axes: [0, 0, 0, 0], buttons: makeButtons(4, [0]) }),
    } as unknown as XRInputSource;
    const transientSource = {
      handedness: 'none',
      targetRayMode: 'transient-pointer',
      profiles: ['generic-touchscreen'],
      gamepad: makeTestPad({ index: 2, id: '', mapping: 'xr-standard', axes: [0, 0, 0, 0], buttons: makeButtons(4, [0]) }),
    } as unknown as XRInputSource;
    const makeOpenXrPad = (axes: number[], pressedButtons: number[] = []) =>
      ({
        handedness: 'none',
        targetRayMode: 'gaze',
        profiles: ['microsoft-xbox-controller'],
        gamepad: makeTestPad({
          index: 3,
          id: 'Xbox Wireless Controller',
          mapping: 'standard',
          axes,
          buttons: makeButtons(16, pressedButtons),
        }),
      }) as unknown as XRInputSource;

    const restXrPad = makeOpenXrPad([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(isPhysicalXRController(handSource)).toBe(false);
    expect(isPhysicalXRController(gazeTrigger)).toBe(false);
    expect(isPhysicalXRController(transientSource)).toBe(false);
    expect(isPhysicalXRController(restXrPad)).toBe(true);

    try {
      const xrealIdle = makeTestPad({
        index: 0,
        id: 'XREAL XREAL AURA',
        mapping: '',
        axes: [0, 0, 0, 0, 0, 0],
        buttons: makeButtons(16),
      });
      const btIdle = makeTestPad({
        index: 1,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        axes: [0, 0, 0, 0, 0, 0, 0, 0],
        buttons: makeButtons(16),
      });

      // Wake gp:1 on 2D screen before entering AR
      pads = [xrealIdle, btIdle];
      const preAr = mgr.poll(0.016, identity, identity, false, false, null);
      expect(preAr.gamepadConnected).toBe(true);
      expect(mgr.getDiagnostics().activeKey).toBe('gp:1');

      // Enter AR with rest XR pad: zero phantom attacks or movement
      const idleXR = { inputSources: [handSource, gazeTrigger, transientSource, restXrPad] } as unknown as XRSession;
      const arRest = mgr.poll(0.016, identity, identity, false, false, idleXR);
      expect(arRest.fighterInput.lightPressed).toBe(false);
      expect(arRest.fighterInput.heavyPressed).toBe(false);
      expect(arRest.fighterInput.dashPressed).toBe(false);
      expect(arRest.fighterInput.blockHeld).toBe(false);
      expect(arRest.fighterInput.specialPressed).toBe(false);
      expect(Math.hypot(arRest.fighterInput.moveX, arRest.fighterInput.moveZ)).toBeCloseTo(0, 3);
      expect(mgr.getCompactDebugLine()).toContain('XR:');

      // Hold A (button 0) on gp:1 so gp:1 stays active with frozen axes while XR pad sends stick right (axes[0] = 1)
      const btHoldA = makeTestPad({
        index: 1,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        axes: [0, 0, 0, 0, 0, 0, 0, 0],
        buttons: makeButtons(16, [0]),
      });
      pads = [xrealIdle, btHoldA];
      const stickXR = {
        inputSources: [handSource, gazeTrigger, transientSource, makeOpenXrPad([1, 0, 0, 0, 0, 0, 0, 0])],
      } as unknown as XRSession;
      const arStick = mgr.poll(0.016, identity, identity, false, false, stickXR);
      expect(mgr.getDiagnostics().activeKey).toBe('gp:1');
      expect(arStick.fighterInput.moveX).toBeGreaterThan(0.8);
      expect(arStick.navRight).toBe(true);
      expect(mgr.getCompactDebugLine()).toContain('xr:3:0:1.0');

      // XR pad hat D-pad Up (axes[7] = -1) while gp:1 stays active with frozen axes
      const hatXR = {
        inputSources: [handSource, gazeTrigger, transientSource, makeOpenXrPad([0, 0, 0, 0, 0, 0, 0, -1])],
      } as unknown as XRSession;
      const arHat = mgr.poll(0.016, identity, identity, false, false, hatXR);
      expect(mgr.getDiagnostics().activeKey).toBe('gp:1');
      expect(arHat.fighterInput.moveZ).toBeLessThan(-0.8);
      expect(arHat.navUp).toBe(true);
      expect(mgr.getDiagnostics().decodedDpad.up).toBe(true);

      // XR pad D-pad Down button (buttons[13]) while gp:1 stays active with frozen axes
      const dpadBtnXR = {
        inputSources: [handSource, gazeTrigger, transientSource, makeOpenXrPad([0, 0, 0, 0, 0, 0, 0, 0], [13])],
      } as unknown as XRSession;
      const arBtn = mgr.poll(0.016, identity, identity, false, false, dpadBtnXR);
      expect(mgr.getDiagnostics().activeKey).toBe('gp:1');
      expect(arBtn.fighterInput.moveZ).toBeGreaterThan(0.8);
      expect(arBtn.navDown).toBe(true);
      expect(mgr.getDiagnostics().decodedDpad.down).toBe(true);
    } finally {
      mgr.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('routes Android GamepadB keyCode 97 to navBack and placement cancelPressed while Space does not trigger navBack', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const origWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };
    const emit = (type: string, ev: { key: string; code: string; keyCode: number }) => {
      for (const cb of listeners.get(type) ?? []) {
        cb({ ...ev, repeat: false, target: null, preventDefault: () => undefined });
      }
    };

    const mgr = new InputManager();
    const identity = new Quaternion();
    try {
      emit('keydown', { key: ' ', code: 'Space', keyCode: 32 });
      const spaceRes = mgr.poll(0.016, identity, identity, false, false);
      expect(spaceRes.navBack).toBe(false);
      expect(spaceRes.fighterInput.dashPressed).toBe(true);
      emit('keyup', { key: ' ', code: 'Space', keyCode: 32 });

      emit('keydown', { key: 'Unidentified', code: 'ButtonB', keyCode: 97 });
      const bNav = mgr.poll(0.016, identity, identity, false, false);
      expect(bNav.navBack).toBe(true);

      emit('keydown', { key: 'Unidentified', code: 'ButtonB', keyCode: 97 });
      const bPlace = mgr.poll(0.016, identity, identity, true, false);
      expect(bPlace.cancelPressed).toBe(true);
    } finally {
      mgr.dispose();
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });

  it('renders HolographicMenu3D with 7 AR pause items and live debugLine telemetry pill', () => {
    const origDoc = (globalThis as { document?: unknown }).document;
    const drawnTexts: string[] = [];
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect: () => undefined,
        fillRect: () => undefined,
        beginPath: () => undefined,
        moveTo: () => undefined,
        lineTo: () => undefined,
        quadraticCurveTo: () => undefined,
        closePath: () => undefined,
        fill: () => undefined,
        stroke: () => undefined,
        fillText: (text: string) => {
          drawnTexts.push(text);
        },
      }),
    };
    (globalThis as { document?: unknown }).document = {
      createElement: () => fakeCanvas,
    };

    try {
      const menu = new HolographicMenu3D();
      const debugLine = 'SRC:gp:1(standard)[2] | AX:0.0,0.0 | DP:- | BTN:- | KEY:- | XR:gaze:8a/16b';
      menu.setDebugLine(debugLine);
      menu.showPause(
        [
          { id: 'resume', label: 'RESUME' },
          { id: 'rematch', label: 'RESTART MATCH' },
          { id: 'arena', label: 'ARENA', value: 'AURA DECK' },
          { id: 'place', label: 'PLACE & SCALE' },
          { id: 'inputs', label: 'HUD INPUTS', value: 'ON' },
          { id: 'exit-ar', label: 'EXIT AR (2D)' },
          { id: 'menu', label: 'MAIN MENU' },
        ],
        5,
      );
      expect(menu.mesh.visible).toBe(true);
      expect(drawnTexts).toContain('▸ EXIT AR (2D)');
      expect(drawnTexts.some((t) => t.startsWith('SRC:gp:1') && t.includes('XR:gaze:8a/16b'))).toBe(true);
      menu.dispose();
    } finally {
      if (origDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = origDoc;
      }
    }
  });

  it('classifies XREAL Game Controller (Vendor: 3537) as trusted while keeping XREAL XREAL AURA suspect and exposes getDebugSnapshot', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });
    const identity = new Quaternion();
    const mgr = new InputManager();
    const makeButtons = (count: number, pressedIndices: number[] = []) =>
      Array.from({ length: count }, (_, i) => {
        const pressed = pressedIndices.includes(i);
        return { pressed, touched: pressed, value: pressed ? 1 : 0 };
      });

    const auraDrifting = () =>
      makeTestPad({
        index: 0,
        id: 'XREAL XREAL AURA',
        mapping: '',
        axes: [0.45, -0.35, 0.3, -0.25],
        buttons: makeButtons(16, [0]),
        timestamp: 10,
      });

    const handSource = {
      handedness: 'right',
      targetRayMode: 'tracked-pointer',
      profiles: ['generic-hand-select-grasp'],
      hand: {},
      gamepad: makeTestPad({ index: 0, id: '', mapping: 'xr-standard', axes: [0, 0, 0, 0], buttons: makeButtons(2) }),
    } as unknown as XRInputSource;
    const xrPad = {
      handedness: 'none',
      targetRayMode: 'gaze',
      profiles: ['microsoft-xbox-controller'],
      gamepad: makeTestPad({
        index: 1,
        id: 'Xbox Wireless Controller',
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: makeButtons(16),
      }),
    } as unknown as XRInputSource;
    const fakeXR = { inputSources: [handSource, xrPad] } as unknown as XRSession;

    try {
      // Frame 1: Slot 0 drifting & stuck B0; Slot 1 real XREAL Game Controller idle
      pads = [
        auraDrifting(),
        makeTestPad({
          index: 1,
          id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
          mapping: '',
          axes: [0, 0, 0, 0, 0, 0],
          buttons: makeButtons(17),
          timestamp: 100,
        }),
      ];
      const f1 = mgr.poll(0.016, identity, identity, false, false, null);
      expect(f1.gamepadConnected).toBe(true);
      expect(f1.fighterInput.lightPressed).toBe(false);
      expect(f1.fighterInput.heavyPressed).toBe(false);
      expect(f1.fighterInput.dashPressed).toBe(false);
      expect(f1.fighterInput.blockHeld).toBe(false);
      expect(f1.fighterInput.specialPressed).toBe(false);
      expect(Math.hypot(f1.fighterInput.moveX, f1.fighterInput.moveZ)).toBeCloseTo(0, 3);

      const snap = mgr.getDebugSnapshot(fakeXR);
      const slot0 = snap.candidates.find((c) => c.key === 'gp:0');
      const slot1 = snap.candidates.find((c) => c.key === 'gp:1');
      expect(slot0).toBeDefined();
      expect(slot1).toBeDefined();
      expect(slot0?.isSuspect).toBe(true);
      expect(slot0?.score ?? 0).toBeLessThan(0);
      expect(slot1?.isSuspect).toBe(false);
      expect(slot1?.score ?? 0).toBeGreaterThan(100);
      expect(slot1?.score ?? 0).toBeGreaterThan(slot0?.score ?? 0);
      expect(snap.activeKey).toBe('gp:1');
      expect(snap.rawXrSources).toHaveLength(2);
      expect(snap.rawXrSources[0]?.acceptedByFilter).toBe(false);
      expect(snap.rawXrSources[1]?.acceptedByFilter).toBe(true);

      // Frame 2: Left stick right (axes[0] = 0.9) and A button (B0) work immediately on Slot 1
      pads = [
        auraDrifting(),
        makeTestPad({
          index: 1,
          id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
          mapping: '',
          axes: [0.9, 0, 0, 0, 0, 0],
          buttons: makeButtons(17, [0]),
          timestamp: 120,
        }),
      ];
      const f2 = mgr.poll(0.016, identity, identity, false, false, null);
      expect(f2.fighterInput.moveX).toBeGreaterThan(0.7);
      expect(f2.fighterInput.lightPressed).toBe(true);

      // Frame 3: Hat D-pad Up (axes[5] = -1), D-pad Left (B14), and Right Stick (axes[2] = 0.8)
      pads = [
        auraDrifting(),
        makeTestPad({
          index: 1,
          id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
          mapping: '',
          axes: [0, 0, 0.8, 0, 0, -1],
          buttons: makeButtons(17, [14]),
          timestamp: 140,
        }),
      ];
      const f3 = mgr.poll(0.016, identity, identity, false, false, null);
      expect(f3.fighterInput.moveZ).toBeLessThan(-0.7);
      expect(f3.fighterInput.moveX).toBeLessThan(-0.7);
      const diag3 = mgr.getDiagnostics();
      expect(diag3.decodedDpad.up).toBe(true);
      expect(diag3.decodedDpad.left).toBe(true);
      expect(diag3.rightStickRaw.x).toBeCloseTo(0.8, 2);
    } finally {
      mgr.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('InputDebugger records AR session lifecycle, timestamp liveness, key/poll deltas, and exports valid JSON and report', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [
      makeTestPad({
        index: 1,
        id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
        mapping: '',
        axes: [0, 0, 0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
        timestamp: 100,
      }),
    ];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const mgr = new InputManager();
    const identity = new Quaternion();
    let xrActive = false;
    const dbg = new InputDebugger({
      consoleEnabled: false,
      getEngineState: () => ({
        phase: 'fighting',
        mode: 'duel',
        xrActive,
        hasDomOverlay: false,
        pauseMenuOpen: false,
        pauseMenuIndex: 0,
        placementActive: false,
        controllerTesterOpen: false,
        xrVisibilityState: xrActive ? 'visible' : null,
        cameraQuat: [0, 0, 0, 1],
        arenaQuat: [0, 0, 0, 1],
      }),
      getInputSnapshot: () => mgr.getDebugSnapshot(null),
    });

    try {
      const fakeSession = {
        visibilityState: 'visible',
        environmentBlendMode: 'additive',
        interactionMode: 'world-space',
        inputSources: [],
      } as unknown as XRSession;

      xrActive = true;
      dbg.logXRSessionStart({
        requestedFeatures: { requiredFeatures: ['local-floor'], optionalFeatures: ['hit-test', 'anchors'] },
        useDomOverlay: false,
        session: fakeSession,
        overlaySupported: false,
      });

      const poll1 = mgr.poll(0.016, identity, identity, false, false, fakeSession);
      dbg.onPollFrame(0.016, dbg.getSummaryData().engineState as ReturnType<typeof dbg['getSummaryData']>['engineState'] & {
        phase: string; mode: string; xrActive: boolean; hasDomOverlay: boolean; pauseMenuOpen: boolean; pauseMenuIndex: number;
        placementActive: boolean; controllerTesterOpen: boolean; xrVisibilityState: string | null;
        cameraQuat: [number, number, number, number]; arenaQuat: [number, number, number, number];
      }, poll1, fakeSession);

      // Advance timestamp and deflect stick on gp:1
      pads = [
        makeTestPad({
          index: 1,
          id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
          mapping: '',
          axes: [0.95, 0, 0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, (_, i) => ({
            pressed: i === 0,
            touched: i === 0,
            value: i === 0 ? 1 : 0,
          })),
          timestamp: 250,
        }),
      ];
      const poll2 = mgr.poll(0.016, identity, identity, false, false, fakeSession);
      dbg.onPollFrame(0.016, {
        phase: 'fighting',
        mode: 'duel',
        xrActive: true,
        hasDomOverlay: false,
        pauseMenuOpen: false,
        pauseMenuIndex: 0,
        placementActive: false,
        controllerTesterOpen: false,
        xrVisibilityState: 'visible',
        cameraQuat: [0, 0, 0, 1],
        arenaQuat: [0, 0, 0, 1],
      }, poll2, fakeSession);

      dbg.logKeyEvent({
        type: 'keydown',
        key: 'Unidentified',
        code: 'ButtonA',
        keyCode: 96,
        repeat: false,
        isTrusted: true,
        normalizedCode: 'ButtonA',
        androidAction: 'light',
      });
      dbg.logXRSessionEnd();
      xrActive = false;

      const parsed = JSON.parse(dbg.dumpJson()) as {
        environment: Record<string, unknown>;
        engineState: Record<string, unknown>;
        inputSnapshot: Record<string, unknown>;
        arStats: { keyEvents: number; timestampsAdvanced: Record<string, boolean> };
        events: Array<{ category: string }>;
      };
      const categories = parsed.events.map((e) => e.category);
      expect(categories).toContain('xr:session_start');
      expect(categories).toContain('xr:gp_timestamp_live');
      expect(categories).toContain('poll:delta');
      expect(categories).toContain('key:keydown');
      expect(categories).toContain('xr:session_end');
      expect(parsed.arStats.timestampsAdvanced['1']).toBe(true);
      expect(parsed.arStats.keyEvents).toBe(1);
      expect(parsed.environment).toBeDefined();
      expect(parsed.engineState).toBeDefined();
      expect(parsed.inputSnapshot).toBeDefined();

      const report = dbg.buildReport();
      expect(report).toContain('AURA Arena DevTools Report');
      expect(report).toContain('arTsLive=true');
      expect(report).toContain('gp:1');

      const summary = dbg.printSummary() as { eventCount: number };
      expect(summary.eventCount).toBeGreaterThanOrEqual(5);

      dbg.clear();
      expect(JSON.parse(dbg.dumpJson()).events).toHaveLength(0);
    } finally {
      dbg.dispose();
      mgr.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('compiles and parses WebHID gamepad descriptors including unsigned sticks, 8-way hats, and 16 buttons', () => {
    const collections: WebHidCollectionInfo[] = [
      {
        usagePage: 0x01,
        usage: 0x05,
        inputReports: [
          {
            reportId: 1,
            items: [
              {
                usages: [0x010030, 0x010031, 0x010032, 0x010035],
                reportSize: 8,
                reportCount: 4,
                logicalMinimum: 0,
                logicalMaximum: 255,
              },
              {
                usages: [0x010039],
                reportSize: 4,
                reportCount: 1,
                logicalMinimum: 0,
                logicalMaximum: 7,
              },
              {
                isConstant: true,
                reportSize: 4,
                reportCount: 1,
              },
              {
                isRange: true,
                usageMinimum: 0x090001,
                usageMaximum: 0x090010,
                reportSize: 1,
                reportCount: 16,
                logicalMinimum: 0,
                logicalMaximum: 1,
              },
            ],
          },
        ],
      },
    ];

    const layouts = compileHidReportLayouts(collections);
    const layout = layouts.get(1);
    expect(layout).toBeDefined();

    // Center sticks, neutral hat (8), no buttons
    const center = parseHidInputReport(layout!, new DataView(new Uint8Array([128, 128, 128, 128, 0x08, 0, 0]).buffer));
    expect(Math.abs(center.axes.x ?? 1)).toBeLessThan(0.02);
    expect(Math.abs(center.axes.y ?? 1)).toBeLessThan(0.02);
    expect(center.hat).toEqual({ up: false, down: false, left: false, right: false });
    expect(center.buttons.some(Boolean)).toBe(false);

    // Full right (255, 128), right stick up (128, 0), hat NE (1), buttons B0 + B9
    const active = parseHidInputReport(
      layout!,
      new DataView(new Uint8Array([255, 128, 128, 0, 0x01, 0x01, 0x02]).buffer),
    );
    expect(active.axes.x).toBeCloseTo(1, 3);
    expect(active.axes.y).toBeLessThan(0.02);
    expect(active.axes.rz).toBeCloseTo(-1, 3);
    expect(active.hat).toEqual({ up: true, right: true, down: false, left: false });
    expect(active.buttons[0]).toBe(true);
    expect(active.buttons[9]).toBe(true);
    expect(active.buttons[1]).toBe(false);

    // Full up (128, 0) & neutral hat (15)
    const upNeutral = parseHidInputReport(
      layout!,
      new DataView(new Uint8Array([128, 0, 128, 128, 0x0f, 0, 0]).buffer),
    );
    expect(upNeutral.axes.y).toBeCloseTo(-1, 3);
    expect(upNeutral.hat).toEqual({ up: false, down: false, left: false, right: false });

    // All 8 directions for 0..7 hat switch
    const expectedDirs = [
      { up: true, right: false, down: false, left: false },
      { up: true, right: true, down: false, left: false },
      { up: false, right: true, down: false, left: false },
      { up: false, right: true, down: true, left: false },
      { up: false, right: false, down: true, left: false },
      { up: false, right: false, down: true, left: true },
      { up: false, right: false, down: false, left: true },
      { up: true, right: false, down: false, left: true },
    ];
    for (let dir = 0; dir < 8; dir += 1) {
      expect(decodeHidHatSwitch(dir, 0, 7)).toEqual(expectedDirs[dir]);
      // 1..8 hat variant
      expect(decodeHidHatSwitch(dir + 1, 1, 8)).toEqual(expectedDirs[dir]);
    }
    expect(decodeHidHatSwitch(0, 1, 8)).toEqual({ up: false, down: false, left: false, right: false });
    expect(decodeHidHatSwitch(8, 0, 7)).toEqual({ up: false, down: false, left: false, right: false });
    expect(decodeHidHatSwitch(15, 0, 7)).toEqual({ up: false, down: false, left: false, right: false });
  });

  it('merges live WebHID stick and hat D-pad into frozen AR gp:1 using dominant-vector selection without double-scaling or phantom button merges', async () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    const origNavHid = Object.getOwnPropertyDescriptor(globalThis.navigator, 'hid');

    const reportListeners = new Set<(ev: WebHidInputReportEvent) => void>();
    const fakeDevice: WebHidDevice = {
      opened: false,
      vendorId: 0x3537,
      productId: 0x0932,
      productName: 'XREAL Game Controller',
      collections: [
        {
          usagePage: 0x01,
          usage: 0x05,
          inputReports: [
            {
              reportId: 1,
              items: [
                {
                  usages: [0x010030, 0x010031, 0x010032, 0x010035],
                  reportSize: 8,
                  reportCount: 4,
                  logicalMinimum: 0,
                  logicalMaximum: 255,
                },
                { usages: [0x010039], reportSize: 4, reportCount: 1, logicalMinimum: 0, logicalMaximum: 7 },
                { isConstant: true, reportSize: 4, reportCount: 1 },
                {
                  isRange: true,
                  usageMinimum: 0x090001,
                  usageMaximum: 0x090010,
                  reportSize: 1,
                  reportCount: 16,
                  logicalMinimum: 0,
                  logicalMaximum: 1,
                },
              ],
            },
          ],
        },
      ],
      open: async () => {
        fakeDevice.opened = true;
      },
      close: async () => {
        fakeDevice.opened = false;
      },
      addEventListener: (_type, cb) => {
        reportListeners.add(cb);
      },
      removeEventListener: (_type, cb) => {
        reportListeners.delete(cb);
      },
    };

    const emitHid = (bytes: number[]) => {
      const ev: WebHidInputReportEvent = {
        device: fakeDevice,
        reportId: 1,
        data: new DataView(new Uint8Array(bytes).buffer),
      };
      for (const cb of reportListeners) cb(ev);
    };

    Object.defineProperty(globalThis.navigator, 'hid', {
      configurable: true,
      value: {
        getDevices: async () => [fakeDevice],
        requestDevice: async () => [fakeDevice],
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });

    let pads: Array<Gamepad | null> = [
      makeTestPad({
        index: 1,
        id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
        mapping: '',
        axes: [0, 0, 0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, (_, i) => ({
          pressed: i === 0,
          touched: i === 0,
          value: i === 0 ? 1 : 0,
        })),
        timestamp: 200,
      }),
    ];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const mgr = new InputManager();
    const identity = new Quaternion();
    try {
      const reconnected = await mgr.reconnectWebHid();
      expect(reconnected).toBe(1);

      // AR scenario: gp:1 axes frozen at 0, A (B0) pressed; WebHID reports Left Stick Right, Hat Up, and raw HID bit 3 (should NOT trigger Heavy!)
      emitHid([255, 128, 128, 128, 0x00, 0x08, 0x00]);
      const arRes = mgr.poll(0.016, identity, identity, false, false, null);
      expect(arRes.fighterInput.moveX).toBeGreaterThan(0.65);
      expect(arRes.fighterInput.moveZ).toBeLessThan(-0.65);
      expect(arRes.navRight).toBe(true);
      expect(arRes.navUp).toBe(true);
      expect(arRes.fighterInput.lightPressed).toBe(true);
      expect(arRes.fighterInput.heavyPressed).toBe(false);
      expect(mgr.getCompactDebugLine()).toContain('HID:');

      const snap = mgr.getDebugSnapshot(null);
      expect(snap.webHid.connected).toBe(true);
      expect(snap.webHid.reportCount).toBe(1);
      expect(snap.webHid.devices[0]?.axisKeys).toEqual(['x', 'y', 'z', 'rz']);
      expect(snap.webHid.devices[0]?.hasHat).toBe(true);

      // 2D scenario: both gp:1 and WebHID report ~0.35 on Left Stick X — dominant-vector must NOT double to ~0.70
      const partialRaw = 0.35;
      const expectedSingle = applyRadialDeadzone(partialRaw, 0, GAMEPAD_DEADZONE).x;
      pads = [
        makeTestPad({
          index: 1,
          id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
          mapping: '',
          axes: [partialRaw, 0, 0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
          timestamp: 250,
        }),
      ];
      // Byte 172 maps to ((172 / 255) * 2 - 1) ≈ 0.3490
      emitHid([172, 128, 128, 128, 0x08, 0, 0]);
      const res2d = mgr.poll(0.016, identity, identity, false, false, null);
      expect(res2d.fighterInput.moveX).toBeCloseTo(expectedSingle, 2);
      expect(res2d.fighterInput.moveX).toBeLessThan(expectedSingle + 0.05);
    } finally {
      mgr.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
      if (origNavHid) {
        Object.defineProperty(globalThis.navigator, 'hid', origNavHid);
      } else {
        delete (globalThis.navigator as { hid?: unknown }).hid;
      }
    }
  });

  it('parses getevent -p capabilities, filters XREAL AURA IMU, decodes signed hex lines, and batches on SYN_REPORT', () => {
    const sampleCaps = [
      'add device 1: /dev/input/event3',
      '  name:     "XREAL XREAL AURA"',
      '  events:',
      '    KEY (0001): 0130  0131',
      '    ABS (0003): 0000  : value 0, min -32768, max 32767, fuzz 0, flat 0, resolution 0',
      '                0001  : value 0, min -32768, max 32767, fuzz 0, flat 0, resolution 0',
      'add device 2: /dev/input/event5',
      '  name:     "XREAL Game Controller Consumer Control"',
      '  events:',
      '    KEY (0001): 009e  0130* 0131  0133  0134  0136  0137',
      '                013a  013b  013d',
      '    ABS (0003): 0000  : value 128, min 0, max 255, fuzz 0, flat 0, resolution 0',
      '                0001  : value 128, min 0, max 255, fuzz 0, flat 0, resolution 0',
      '                0002  : value 0, min 0, max 255, fuzz 0, flat 0, resolution 0',
      '                0003  : value 128, min 0, max 255, fuzz 0, flat 0, resolution 0',
      '                0004  : value 128, min 0, max 255, fuzz 0, flat 0, resolution 0',
      '                0010  : value 0, min -1, max 1, fuzz 0, flat 0, resolution 0',
      '                0011  : value 0, min -1, max 1, fuzz 0, flat 0, resolution 0',
      'add device 3: /dev/input/event7',
      '  name:     "fts_ts touchscreen"',
      '  events:',
      '    ABS (0003): 0035  : value 0, min 0, max 1080, fuzz 0, flat 0, resolution 0',
    ].join('\n');

    const devices = parseGeteventCapabilities(sampleCaps);
    expect(devices).toHaveLength(3);
    expect(scoreEvdevGamepadDevice(devices[0])).toBe(-1000);
    expect(scoreEvdevGamepadDevice(devices[2])).toBe(-1000);
    expect(scoreEvdevGamepadDevice(devices[1])).toBeGreaterThanOrEqual(200);

    const selected = selectGamepadDevices(devices);
    expect(selected.map((d) => d.path)).toEqual(['/dev/input/event5']);

    const tracker = new EvdevGamepadTracker({
      deviceName: selected[0].name,
      absAxes: selected[0].absAxes,
    });
    // ABS_Z rests at 0 (normalized -1.0 trigger) so right stick auto-selects (ABS_RX, ABS_RY)
    expect(tracker.rightAxisX).toBe(0x03);
    expect(tracker.rightAxisY).toBe(0x04);

    // Non-prefixed single-device lines + prefixed multi-device line with signed -1 (ffffffff)
    expect(tracker.applyEvent(parseGeteventLine('0003 0000 000000ff', '/dev/input/event5'))).toBeNull();
    expect(
      tracker.applyEvent(parseGeteventLine('/dev/input/event5: 0003 0011 ffffffff')),
    ).toBeNull();
    expect(tracker.applyEvent(parseGeteventLine('0001 0130 00000001', '/dev/input/event5'))).toBeNull();
    expect(tracker.applyEvent(parseGeteventLine('0001 0133 00000001', '/dev/input/event5'))).toBeNull();

    const snap = tracker.applyEvent(parseGeteventLine('0000 0000 00000000', '/dev/input/event5'));
    expect(snap).not.toBeNull();
    expect(snap!.source).toBe('adb-evdev');
    expect(snap!.leftStick.x).toBeCloseTo(1, 3);
    expect(snap!.leftStick.y).toBe(0);
    expect(snap!.dpad).toEqual({ up: true, down: false, left: false, right: false });
    expect(snap!.buttons.light).toBe(true);
    expect(snap!.buttons.heavy).toBe(true);
    expect(snap!.rawButtons[0]).toBe(true);
    expect(snap!.rawButtons[2]).toBe(true);
    expect(snap!.rawButtons[12]).toBe(true);

    // Second SYN_REPORT with no new events returns null
    expect(tracker.applyEvent(parseGeteventLine('0000 0000 00000000', '/dev/input/event5'))).toBeNull();
  });

  it('merges adb-evdev bridge sticks and hat D-pad into frozen AR gp:1 without double-scaling or button merge, and expires after stale timeout', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    const origDateNow = Date.now;
    let fakeNow = 100000;
    Date.now = () => fakeNow;

    let pads: Array<Gamepad | null> = [
      makeTestPad({
        index: 1,
        id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
        mapping: '',
        axes: [0, 0, 0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, (_, i) => ({
          pressed: i === 0,
          touched: i === 0,
          value: i === 0 ? 1 : 0,
        })),
        timestamp: 200,
      }),
    ];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const mgr = new InputManager();
    const identity = new Quaternion();
    try {
      const injected = mgr.injectRemoteBridgePayload(
        {
          source: 'adb-evdev',
          deviceName: 'XREAL Game Controller Consumer Control',
          timestamp: fakeNow,
          leftStick: { x: 1, y: 0 },
          rightStick: { x: 0, y: 0 },
          dpad: { up: true, down: false, left: false, right: false },
          buttons: { ...createEmptyBridgeButtons(), heavy: true },
        },
        fakeNow,
      );
      expect(injected).toBe(true);

      const arRes = mgr.poll(0.016, identity, identity, false, false, null);
      expect(arRes.fighterInput.moveX).toBeGreaterThan(0.65);
      expect(arRes.fighterInput.moveZ).toBeLessThan(-0.65);
      expect(arRes.navRight).toBe(true);
      expect(arRes.navUp).toBe(true);
      expect(arRes.fighterInput.lightPressed).toBe(true);
      // Must NOT merge adb-evdev buttons onto live gp:1
      expect(arRes.fighterInput.heavyPressed).toBe(false);
      expect(mgr.getCompactDebugLine()).toContain('BRG:adb:');

      // Dominant-vector check at 0.35 (must NOT double-scale to ~0.70)
      const partialRaw = 0.35;
      const expectedSingle = applyRadialDeadzone(partialRaw, 0, GAMEPAD_DEADZONE).x;
      pads = [
        makeTestPad({
          index: 1,
          id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
          mapping: '',
          axes: [partialRaw, 0, 0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
          timestamp: 250,
        }),
      ];
      mgr.injectRemoteBridgePayload(
        {
          source: 'adb-evdev',
          deviceName: 'XREAL Game Controller Consumer Control',
          timestamp: fakeNow,
          leftStick: { x: partialRaw, y: 0 },
          rightStick: { x: 0, y: 0 },
          dpad: { up: false, down: false, left: false, right: false },
          buttons: createEmptyBridgeButtons(),
        },
        fakeNow,
      );
      const res2d = mgr.poll(0.016, identity, identity, false, false, null);
      expect(res2d.fighterInput.moveX).toBeCloseTo(expectedSingle, 2);
      expect(res2d.fighterInput.moveX).toBeLessThan(expectedSingle + 0.05);

      // Advance past BRIDGE_STALE_TIMEOUT_MS -> bridge zeroes out cleanly
      fakeNow += BRIDGE_STALE_TIMEOUT_MS + 50;
      pads = [
        makeTestPad({
          index: 1,
          id: 'XREAL Game Controller Consumer Control (Vendor: 3537 Product: 0932)',
          mapping: '',
          axes: [0, 0, 0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
          timestamp: 250,
        }),
      ];
      const staleRes = mgr.poll(0.016, identity, identity, false, false, null);
      expect(staleRes.fighterInput.moveX).toBe(0);
      expect(staleRes.fighterInput.moveZ).toBe(0);
      expect(mgr.getRemoteBridgeState(fakeNow).active).toBe(false);
    } finally {
      mgr.dispose();
      Date.now = origDateNow;
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });

  it('supports web-relay standalone operation with 0 browser gamepads and merges buttons onto active gp:0', () => {
    const origNavGet = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads: Array<Gamepad | null> = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });

    const mgr = new InputManager();
    const identity = new Quaternion();
    try {
      const now = Date.now();
      mgr.injectRemoteBridgePayload(
        {
          source: 'web-relay',
          deviceName: 'Phone Relay Pad',
          timestamp: now,
          leftStick: { x: 0.9, y: 0 },
          rightStick: { x: 0, y: -0.8 },
          dpad: { up: false, down: true, left: false, right: false },
          buttons: {
            ...createEmptyBridgeButtons(),
            light: true,
            heavy: true,
          },
        },
        now,
      );

      const standalone = mgr.poll(0.016, identity, identity, false, false, null);
      expect(standalone.gamepadConnected).toBe(true);
      expect(standalone.fighterInput.moveX).toBeGreaterThan(0.6);
      expect(standalone.fighterInput.moveZ).toBeGreaterThan(0.6);
      expect(standalone.fighterInput.lightPressed).toBe(true);
      expect(standalone.fighterInput.heavyPressed).toBe(true);
      expect(standalone.navDown).toBe(true);

      const diag = mgr.getDiagnostics();
      expect(diag.connected).toBe(true);
      expect(diag.bridgeActive).toBe(true);
      expect(diag.bridgeSource).toBe('web-relay');
      expect(diag.mapping).toBe('web-relay');
      expect(mgr.getCompactDebugLine()).toContain('BRG:web:');

      // Release standalone buttons, then attach gp:0 and verify web-relay merges buttons cleanly
      mgr.injectRemoteBridgePayload(
        {
          source: 'web-relay',
          deviceName: 'Phone Relay Pad',
          timestamp: now,
          leftStick: { x: 0, y: 0 },
          rightStick: { x: 0, y: 0 },
          dpad: { up: false, down: false, left: false, right: false },
          buttons: createEmptyBridgeButtons(),
        },
        now,
      );
      mgr.poll(0.016, identity, identity, false, false, null);
      mgr.consumeBuffers();

      pads = [
        makeTestPad({
          index: 0,
          id: 'Xbox Wireless Controller (STANDARD GAMEPAD)',
          mapping: 'standard',
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
          timestamp: 400,
        }),
      ];
      mgr.injectRemoteBridgePayload(
        {
          source: 'web-relay',
          deviceName: 'Phone Relay Pad',
          timestamp: now,
          leftStick: { x: 0, y: 0 },
          rightStick: { x: 0, y: 0 },
          dpad: { up: false, down: false, left: false, right: true },
          buttons: {
            ...createEmptyBridgeButtons(),
            heavy: true,
          },
        },
        now,
      );
      const merged = mgr.poll(0.016, identity, identity, false, false, null);
      expect(merged.fighterInput.heavyPressed).toBe(true);
      expect(merged.navRight).toBe(true);
    } finally {
      mgr.dispose();
      if (origNavGet) {
        Object.defineProperty(globalThis.navigator, 'getGamepads', origNavGet);
      } else {
        delete (globalThis.navigator as { getGamepads?: unknown }).getGamepads;
      }
    }
  });
});




