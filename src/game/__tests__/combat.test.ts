import { describe, expect, it } from 'vitest';
import { Quaternion } from 'three';
import { InputManager, applyRadialDeadzone } from '../../input/InputManager';
import { clampArenaScale } from '../../scene/Arena';
import { Fighter } from '../Fighter';
import { collectActiveDangerZones, stepCombat } from '../CombatSystem';
import { AIOpponent, getAIRoundProfile } from '../AIOpponent';
import { MONSTER_LIST, MONSTER_ROSTER, getArcadeOpponents } from '../roster';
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
import type { SpecialHazard } from '../types';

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
  it('defines 4 distinct fighters and gives Aegis-Golem an extended parry window', () => {
    expect(MONSTER_LIST).toHaveLength(4);
    const golem = new Fighter('player', 'aegis-golem');
    expect(golem.getEffectiveParryWindow()).toBeCloseTo(PARRY_WINDOW + 0.07, 4);
    expect(golem.maxHp).toBe(MONSTER_ROSTER['aegis-golem'].maxHp);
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
