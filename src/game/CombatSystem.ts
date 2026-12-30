import { ARENA_RADIUS, ATTACK_SPECS, COMBO_RESET_TIME } from './types';
import type { CombatEvent, FighterInput } from './types';
import type { Fighter } from './Fighter';

export interface CombatStepResult {
  events: CombatEvent[];
  hitStop: number;
}

export function stepCombat(
  player: Fighter,
  ai: Fighter,
  playerInput: FighterInput,
  aiInput: FighterInput,
  dt: number,
  aiHeavyWindupOverride?: number,
  combatEnabled: boolean = true,
): CombatStepResult {
  const events: CombatEvent[] = [];
  let maxHitStop = 0;

  player.update(dt, playerInput, ai.x, ai.z, events, undefined, combatEnabled);
  ai.update(dt, aiInput, player.x, player.z, events, aiHeavyWindupOverride, combatEnabled);

  // Enforce non-overlapping circle separation between fighters
  separateFighters(player, ai);

  if (combatEnabled && player.state !== 'ko' && ai.state !== 'ko') {
    const hs1 = resolveAttack(player, ai, events);
    const hs2 = resolveAttack(ai, player, events);
    maxHitStop = Math.max(hs1, hs2);
  }

  return { events, hitStop: maxHitStop };
}

function separateFighters(a: Fighter, b: Fighter): void {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const minDist = a.radius + b.radius;
  const dist = Math.hypot(dx, dz);

  if (dist < minDist) {
    const nx = dist > 1e-5 ? dx / dist : 1;
    const nz = dist > 1e-5 ? dz / dist : 0;
    const overlap = (minDist - dist) * 0.5;

    a.x -= nx * overlap;
    a.z -= nz * overlap;
    b.x += nx * overlap;
    b.z += nz * overlap;

    // Re-clamp inside ring after separation
    for (const f of [a, b]) {
      const maxD = ARENA_RADIUS - f.radius;
      const fd = Math.hypot(f.x, f.z);
      if (fd > maxD && fd > 1e-6) {
        f.x = (f.x / fd) * maxD;
        f.z = (f.z / fd) * maxD;
      }
    }
  }
}

function resolveAttack(attacker: Fighter, defender: Fighter, events: CombatEvent[]): number {
  if (!attacker.activeAttack || !attacker.isAttackActive() || attacker.attackHasHit) {
    return 0;
  }
  if (defender.state === 'ko' || attacker.state === 'ko') {
    return 0;
  }

  const spec = ATTACK_SPECS[attacker.activeAttack];
  const dx = defender.x - attacker.x;
  const dz = defender.z - attacker.z;
  const dist = Math.hypot(dx, dz);

  if (dist > spec.range) {
    return 0;
  }

  // Directional cone check (special uses arcCos = -1.0 for 360-degree radial blast)
  const nx = dist > 1e-5 ? dx / dist : attacker.getForwardX();
  const nz = dist > 1e-5 ? dz / dist : attacker.getForwardZ();
  const dot = attacker.getForwardX() * nx + attacker.getForwardZ() * nz;
  if (dot < spec.arcCos) {
    return 0;
  }

  // Dash invulnerability frames cleanly evade incoming strike
  if (defender.dashInvulnTimer > 0) {
    return 0;
  }

  attacker.attackHasHit = true;

  const impactX = (attacker.x + defender.x) * 0.5;
  const impactY = spec.kind === 'special' ? 0.22 : spec.kind === 'heavy' ? 0.20 : 0.16;
  const impactZ = (attacker.z + defender.z) * 0.5;

  // 1. Timed Parry check (nullifies attack including heavy, staggers attacker, +30 special!)
  if (defender.state === 'block' && defender.parryWindowTimer > 0) {
    defender.addSpecial(30);
    defender.addStamina(25);
    defender.parryWindowTimer = 0;
    attacker.applyStagger(0.90, -nx * 1.15, -nz * 1.15);
    events.push({
      type: 'parry',
      attacker: attacker.id,
      defender: defender.id,
      x: impactX,
      y: impactY,
      z: impactZ,
    });
    return 0.11;
  }

  // 2. Heavy Guard Break vs standard block
  if (defender.state === 'block' && spec.guardBreak) {
    defender.hp = Math.max(1, defender.hp - spec.chipDamage);
    defender.applyGuardBreak(0.80, nx * 1.45, nz * 1.45);
    attacker.addSpecial(18);
    events.push({
      type: 'guard_break',
      attacker: attacker.id,
      defender: defender.id,
      x: impactX,
      y: impactY,
      z: impactZ,
    });
    return 0.10;
  }

  // 3. Standard block vs light or special
  if (defender.state === 'block') {
    const chip = spec.chipDamage;
    defender.hp = Math.max(1, defender.hp - chip);
    defender.stamina = Math.max(0, defender.stamina - Math.round(spec.damage * 0.45));
    defender.staminaRegenDelay = 0.4;
    defender.vx = nx * spec.knockback * 0.35;
    defender.vz = nz * spec.knockback * 0.35;
    defender.hitFlashTimer = 0.06;
    defender.addSpecial(6);
    attacker.addSpecial(Math.round(spec.specialGainHit * 0.4));
    events.push({
      type: 'blocked',
      attacker: attacker.id,
      defender: defender.id,
      kind: spec.kind,
      chipDamage: chip,
      x: impactX,
      y: impactY,
      z: impactZ,
    });
    return 0.035;
  }

  // 4. Clean Hit!
  defender.hp = Math.max(0, defender.hp - spec.damage);
  attacker.comboCount += 1;
  attacker.comboResetTimer = COMBO_RESET_TIME;
  attacker.addSpecial(spec.specialGainHit);
  defender.addSpecial(spec.specialGainHurt);

  events.push({
    type: 'hit',
    attacker: attacker.id,
    defender: defender.id,
    kind: spec.kind,
    damage: spec.damage,
    comboCount: attacker.comboCount,
    x: impactX,
    y: impactY,
    z: impactZ,
    heavy: spec.kind === 'heavy' || spec.kind === 'special' || spec.kind === 'light3',
  });

  if (defender.hp <= 0) {
    defender.applyKO(nx * (spec.knockback + 0.65), nz * (spec.knockback + 0.65));
    events.push({
      type: 'ko',
      winner: attacker.id,
      loser: defender.id,
      x: defender.x,
      z: defender.z,
    });
    return 0.16;
  }

  defender.applyHitstun(spec.hitstunDuration, nx * spec.knockback, nz * spec.knockback);
  return spec.hitStop;
}
