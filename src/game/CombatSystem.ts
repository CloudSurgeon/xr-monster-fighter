import {
  ARENA_RADIUS,
  ATTACK_SPECS,
  COMBO_RESET_TIME,
  OVERDRIVE_DAMAGE_MULT,
} from './types';
import type {
  CombatEvent,
  FighterInput,
  FloorDangerZone,
  GameMode,
  SpecialHazard,
} from './types';
import type { Fighter } from './Fighter';

export interface CombatStepOptions {
  mode?: GameMode;
  hazards?: SpecialHazard[];
  aiHeavyWindupOverride?: number;
  combatEnabled?: boolean;
  autoMeter?: boolean;
}

export interface CombatStepResult {
  events: CombatEvent[];
  hitStop: number;
}

let nextHazardId = 1;

export function stepCombat(
  player: Fighter,
  ai: Fighter,
  playerInput: FighterInput,
  aiInput: FighterInput,
  dt: number,
  aiHeavyWindupOverride?: number,
  combatEnabled: boolean = true,
  options?: CombatStepOptions,
): CombatStepResult {
  const mode: GameMode = options?.mode ?? 'duel';
  const hazards = options?.hazards;
  const effectiveWindup = options?.aiHeavyWindupOverride ?? aiHeavyWindupOverride;
  const activeCombat = options?.combatEnabled ?? combatEnabled;

  const events: CombatEvent[] = [];
  let maxHitStop = 0;

  player.update(dt, playerInput, ai.x, ai.z, events, undefined, activeCombat);
  ai.update(dt, aiInput, player.x, player.z, events, effectiveWindup, activeCombat);

  // Process wall_splat events emitted inside integrateVelocity (grant +10 special & hit-stop)
  for (const ev of events) {
    if (ev.type === 'wall_splat') {
      const attacker = ev.attacker === 'player' ? player : ai;
      attacker.addSpecial(10);
      maxHitStop = Math.max(maxHitStop, 0.065);
    } else if (ev.type === 'special_strike' && ev.monsterKey === 'magma-rex' && hazards) {
      // Spawn sequential tracking magma geyser slightly ahead of opponent
      const defender = ev.attacker === 'player' ? ai : player;
      const dist = Math.hypot(ev.x, ev.z);
      const maxR = ARENA_RADIUS - 0.11;
      const hx = dist > maxR && dist > 1e-5 ? (ev.x / dist) * maxR : ev.x;
      const hz = dist > maxR && dist > 1e-5 ? (ev.z / dist) * maxR : ev.z;
      const windup = 0.56;
      hazards.push({
        id: nextHazardId++,
        owner: ev.attacker,
        x: hx,
        z: hz,
        radius: 0.21,
        timer: windup,
        windup,
        erupted: false,
        damage: Math.round(13 * (ev.attacker === 'player' ? player : ai).config.damageMult),
        knockback: 1.55,
      });
      // Slight lead nudge keeps tracking fair yet threatening
      if (defender.state === 'move') {
        const last = hazards[hazards.length - 1];
        const lx = last.x + defender.vx * 0.14;
        const lz = last.z + defender.vz * 0.14;
        const ld = Math.hypot(lx, lz);
        if (ld <= maxR) {
          last.x = lx;
          last.z = lz;
        }
      }
    }
  }

  // Enforce non-overlapping circle separation between fighters
  separateFighters(player, ai);

  if (activeCombat && player.state !== 'ko' && ai.state !== 'ko') {
    const hs1 = resolveAttack(player, ai, events, mode);
    const hs2 = resolveAttack(ai, player, events, mode);
    maxHitStop = Math.max(maxHitStop, hs1, hs2);

    if (hazards && hazards.length > 0) {
      const hsHaz = stepHazards(hazards, player, ai, dt, events, mode);
      maxHitStop = Math.max(maxHitStop, hsHaz);
    }

    // Training / Practice Mode: auto-recover HP after 2.4s, optional rapid stamina & special refill
    if (mode === 'training') {
      for (const f of [player, ai]) {
        if (f.timeSinceDamaged > 2.4 && f.hp < f.maxHp) {
          f.hp = Math.min(f.maxHp, f.hp + 26 * dt);
        }
      }
      if (options?.autoMeter) {
        if (player.staminaRegenDelay <= 0.18 && player.state !== 'guard_broken') {
          player.stamina = Math.min(player.maxStamina, player.stamina + 65 * dt);
        }
        if (player.state !== 'special_attack') {
          player.special = Math.min(player.maxSpecial, player.special + 80 * dt);
        }
      }
    }
  }

  return { events, hitStop: maxHitStop };
}

function stepHazards(
  hazards: SpecialHazard[],
  player: Fighter,
  ai: Fighter,
  dt: number,
  events: CombatEvent[],
  mode: GameMode,
): number {
  let maxHitStop = 0;

  for (let i = hazards.length - 1; i >= 0; i -= 1) {
    const h = hazards[i];
    h.timer -= dt;
    if (h.timer <= 0 && !h.erupted) {
      h.erupted = true;
      events.push({
        type: 'hazard_erupt',
        owner: h.owner,
        x: h.x,
        z: h.z,
        radius: h.radius,
      });

      const attacker = h.owner === 'player' ? player : ai;
      const defender = h.owner === 'player' ? ai : player;
      const dx = defender.x - h.x;
      const dz = defender.z - h.z;
      const dist = Math.hypot(dx, dz);

      if (dist <= h.radius + defender.radius * 0.4 && defender.dashInvulnTimer <= 0 && defender.state !== 'ko') {
        const nx = dist > 1e-5 ? dx / dist : attacker.getForwardX();
        const nz = dist > 1e-5 ? dz / dist : attacker.getForwardZ();

        if (defender.state === 'block' && defender.parryWindowTimer > 0) {
          defender.addSpecial(22);
          defender.addStamina(18);
          defender.parryWindowTimer = 0;
          events.push({
            type: 'parry',
            attacker: attacker.id,
            defender: defender.id,
            x: defender.x,
            y: 0.18,
            z: defender.z,
          });
          events.push({
            type: 'parry_timing',
            fighter: defender.id,
            timing: 'perfect',
            x: defender.x,
            z: defender.z,
          });
          maxHitStop = Math.max(maxHitStop, 0.08);
        } else if (defender.state === 'block') {
          const chip = Math.max(2, Math.round(h.damage * 0.35));
          defender.hp = Math.max(1, defender.hp - chip);
          defender.hitFlashTimer = 0.06;
          events.push({
            type: 'blocked',
            attacker: attacker.id,
            defender: defender.id,
            kind: 'special',
            chipDamage: chip,
            x: defender.x,
            y: 0.18,
            z: defender.z,
          });
          maxHitStop = Math.max(maxHitStop, 0.03);
        } else {
          const odMult = attacker.overdriveActive ? OVERDRIVE_DAMAGE_MULT : 1;
          const dmg = Math.round(h.damage * odMult);
          const minHp = mode === 'training' ? 1 : 0;
          defender.hp = Math.max(minHp, defender.hp - dmg);
          attacker.comboCount += 1;
          attacker.comboResetTimer = COMBO_RESET_TIME;
          defender.addSpecial(8);

          events.push({
            type: 'hit',
            attacker: attacker.id,
            defender: defender.id,
            kind: 'special',
            damage: dmg,
            comboCount: attacker.comboCount,
            x: defender.x,
            y: 0.22,
            z: defender.z,
            heavy: true,
          });

          if (mode !== 'training') {
            defender.checkOverdrive(events);
          }

          if (defender.hp <= 0 && mode !== 'training') {
            defender.applyKO(nx * 2.1, nz * 2.1);
            events.push({
              type: 'ko',
              winner: attacker.id,
              loser: defender.id,
              x: defender.x,
              z: defender.z,
            });
            maxHitStop = Math.max(maxHitStop, 0.14);
          } else {
            defender.applyHitstun(0.38, nx * h.knockback, nz * h.knockback, attacker.id);
            maxHitStop = Math.max(maxHitStop, 0.065);
          }
        }
      }

      hazards.splice(i, 1);
    }
  }

  return maxHitStop;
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

function resolveAttack(
  attacker: Fighter,
  defender: Fighter,
  events: CombatEvent[],
  mode: GameMode,
): number {
  if (!attacker.activeAttack || !attacker.isAttackActive() || attacker.attackHasHit) {
    return 0;
  }
  if (defender.state === 'ko' || attacker.state === 'ko') {
    return 0;
  }
  // Magma-Rex special deals its damage through tracking floor geyser hazards
  if (attacker.activeAttack === 'special' && attacker.monsterKey === 'magma-rex') {
    return 0;
  }

  const spec = ATTACK_SPECS[attacker.activeAttack];
  const isMultiHitSpecial =
    spec.kind === 'special' &&
    (attacker.monsterKey === 'volt-lynx' || attacker.monsterKey === 'zephyr-mantis');

  const effectiveRange =
    (spec.kind === 'special' && attacker.monsterKey === 'aegis-golem' ? 0.66 : spec.range) *
    attacker.config.reachMult;

  const dx = defender.x - attacker.x;
  const dz = defender.z - attacker.z;
  const dist = Math.hypot(dx, dz);

  if (dist > effectiveRange) {
    return 0;
  }

  const nx = dist > 1e-5 ? dx / dist : attacker.getForwardX();
  const nz = dist > 1e-5 ? dz / dist : attacker.getForwardZ();
  const dot = attacker.getForwardX() * nx + attacker.getForwardZ() * nz;
  if (dot < spec.arcCos) {
    return 0;
  }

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
    events.push({
      type: 'parry_timing',
      fighter: defender.id,
      timing: 'perfect',
      x: defender.x,
      z: defender.z,
    });
    return 0.11;
  }

  // 2. Heavy Guard Break vs standard block
  if (defender.state === 'block' && spec.guardBreak) {
    if (defender.blockHeldTime > defender.getEffectiveParryWindow()) {
      events.push({
        type: 'parry_timing',
        fighter: defender.id,
        timing: 'early',
        x: defender.x,
        z: defender.z,
      });
    }
    defender.hp = Math.max(1, defender.hp - spec.chipDamage);
    defender.applyGuardBreak(0.80, nx * 1.45 * attacker.config.knockbackMult, nz * 1.45 * attacker.config.knockbackMult);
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
    if (defender.blockHeldTime > defender.getEffectiveParryWindow()) {
      events.push({
        type: 'parry_timing',
        fighter: defender.id,
        timing: 'early',
        x: defender.x,
        z: defender.z,
      });
    }
    const chip = isMultiHitSpecial ? Math.max(2, Math.round(spec.chipDamage * 0.4)) : spec.chipDamage;
    defender.hp = Math.max(1, defender.hp - chip);
    defender.stamina = Math.max(0, defender.stamina - Math.round(spec.damage * (isMultiHitSpecial ? 0.2 : 0.45)));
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
  const baseDamage = isMultiHitSpecial ? 12 : spec.damage;
  const odMult = attacker.overdriveActive ? OVERDRIVE_DAMAGE_MULT : 1;
  const finalDamage = Math.max(1, Math.round(baseDamage * attacker.config.damageMult * odMult));
  const kbMag =
    (isMultiHitSpecial ? 1.15 : spec.knockback) * attacker.config.knockbackMult;

  const minHp = mode === 'training' ? 1 : 0;
  defender.hp = Math.max(minHp, defender.hp - finalDamage);
  attacker.comboCount += 1;
  attacker.comboResetTimer = COMBO_RESET_TIME;
  attacker.addSpecial(spec.specialGainHit);
  defender.addSpecial(spec.specialGainHurt);

  events.push({
    type: 'hit',
    attacker: attacker.id,
    defender: defender.id,
    kind: spec.kind,
    damage: finalDamage,
    comboCount: attacker.comboCount,
    x: impactX,
    y: impactY,
    z: impactZ,
    heavy: spec.kind === 'heavy' || spec.kind === 'special' || spec.kind === 'light3',
  });

  if (mode !== 'training') {
    defender.checkOverdrive(events);
  }

  if (defender.hp <= 0 && mode !== 'training') {
    defender.applyKO(nx * (kbMag + 0.65), nz * (kbMag + 0.65));
    events.push({
      type: 'ko',
      winner: attacker.id,
      loser: defender.id,
      x: defender.x,
      z: defender.z,
    });
    return 0.16;
  }

  defender.applyHitstun(
    isMultiHitSpecial ? 0.28 : spec.hitstunDuration,
    nx * kbMag,
    nz * kbMag,
    attacker.id,
  );
  return isMultiHitSpecial ? 0.045 : spec.hitStop;
}

/**
 * Computes live floor danger-zone telegraph decals for heavy windups,
 * radial specials, and pending tracking magma geysers.
 */
export function collectActiveDangerZones(
  player: Fighter,
  ai: Fighter,
  hazards: readonly SpecialHazard[],
): FloorDangerZone[] {
  const zones: FloorDangerZone[] = [];

  for (const f of [ai, player]) {
    if (f.state === 'heavy_attack' && f.attackElapsed < f.attackWindup) {
      const progress = Math.min(1, f.attackElapsed / Math.max(0.01, f.attackWindup));
      zones.push({
        id: `heavy-${f.id}`,
        x: f.x,
        z: f.z,
        radius: ATTACK_SPECS.heavy.range * f.config.reachMult,
        progress,
        colorHex: f.id === 'ai' ? 0xff3b52 : 0xffd026,
        angle: f.facingAngle,
        coneCos: ATTACK_SPECS.heavy.arcCos,
        isGeyser: false,
      });
    } else if (f.state === 'special_attack' && f.attackElapsed < f.attackWindup) {
      const progress = Math.min(1, f.attackElapsed / Math.max(0.01, f.attackWindup));
      zones.push({
        id: `special-${f.id}`,
        x: f.x,
        z: f.z,
        radius: (f.monsterKey === 'aegis-golem' ? 0.64 : ATTACK_SPECS.special.range) * f.config.reachMult,
        progress,
        colorHex: f.config.palette.rimHex,
        angle: f.facingAngle,
        coneCos: -1.0,
        isGeyser: true,
      });
    }
  }

  for (const h of hazards) {
    if (!h.erupted) {
      zones.push({
        id: `geyser-${h.id}`,
        x: h.x,
        z: h.z,
        radius: h.radius,
        progress: Math.max(0, Math.min(1, 1 - h.timer / Math.max(0.01, h.windup))),
        colorHex: 0xff5a24,
        angle: 0,
        coneCos: -1.0,
        isGeyser: true,
      });
    }
  }

  return zones;
}
