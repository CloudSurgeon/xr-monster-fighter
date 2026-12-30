import { describe, expect, it } from 'vitest';
import { applyRadialDeadzone } from '../../input/InputManager';
import { Fighter } from '../Fighter';
import { stepCombat } from '../CombatSystem';
import { AIOpponent, getAIRoundProfile } from '../AIOpponent';
import {
  ARENA_RADIUS,
  ATTACK_SPECS,
  GAMEPAD_DEADZONE,
  MAX_HP,
  MAX_STAMINA,
  createEmptyInput,
} from '../types';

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

describe('Combat mechanics & 3-hit combo chain', () => {
  it('chains light1 -> light2 -> light3 and drains stamina', () => {
    const player = new Fighter('player');
    const ai = new Fighter('ai');
    player.x = -0.18;
    ai.x = 0.12;

    const idle = createEmptyInput();

    // Start light1
    const tapLight = { ...idle, lightPressed: true };
    stepCombat(player, ai, tapLight, idle, 0.016);
    expect(player.activeAttack).toBe('light1');
    expect(player.comboStep).toBe(1);
    expect(player.stamina).toBeLessThan(MAX_STAMINA);

    // Advance into active/recovery while holding/buffering lightPressed to queue light2
    for (let i = 0; i < 18; i += 1) {
      stepCombat(player, ai, tapLight, idle, 0.02);
      if (player.activeAttack === 'light2') break;
    }
    expect(player.activeAttack).toBe('light2');
    expect(player.comboStep).toBe(2);

    // Advance again with lightPressed queued to trigger light3 finisher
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
    // AI winds up a heavy attack
    stepCombat(player, ai, idle, { ...idle, heavyPressed: true }, 0.016);
    expect(ai.activeAttack).toBe('heavy');

    // Step through most of heavy windup before active frame opens
    for (let i = 0; i < 18; i += 1) {
      stepCombat(player, ai, idle, idle, 0.02);
    }
    expect(ai.isAttackActive()).toBe(false);

    // Player presses block right before impact -> timed parry window active!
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
    // Player holds block early so parry window expires before heavy hits
    const blockHold = { ...idle, blockHeld: true };
    stepCombat(player, ai, { ...blockHold, blockJustPressed: true }, idle, 0.02);
    player.parryWindowTimer = 0; // force standard non-parry block state

    // AI launches heavy attack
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

    // Player dashes sideways right before active window
    stepCombat(player, ai, { ...idle, dashPressed: true, moveZ: 1 }, idle, 0.016);
    expect(player.state).toBe('dash');
    expect(player.dashInvulnTimer).toBeGreaterThan(0);

    // Run through AI's light1 active frames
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
