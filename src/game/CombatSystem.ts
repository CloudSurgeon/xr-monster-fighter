import {
  ARENA_RADIUS,
  ATTACK_SPECS,
  COMBO_RESET_TIME,
  OVERDRIVE_DAMAGE_MULT,
} from './types';
import type {
  ArenaOrb,
  ClashState,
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
  effectiveRadius?: number;
  chargedPylonAngles?: readonly number[];
  arenaOrbs?: ArenaOrb[];
  clash?: ClashState;
  playerClashTap?: boolean;
  aiClashTap?: boolean;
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
  const effectiveRadius = options?.effectiveRadius ?? ARENA_RADIUS;
  const chargedPylons = options?.chargedPylonAngles;
  const clash = options?.clash;

  const events: CombatEvent[] = [];
  let maxHitStop = 0;

  // Handle active Spark Clash tug-of-war before normal fighter movement/attacks
  if (activeCombat && clash && clash.active) {
    clash.timer -= dt;
    if (options?.playerClashTap) {
      clash.balance = Math.min(1, clash.balance + 0.16);
    }
    if (options?.aiClashTap) {
      clash.balance = Math.max(-1, clash.balance - 0.16);
    }
    player.state = 'clash';
    ai.state = 'clash';
    player.vx = 0;
    player.vz = 0;
    ai.vx = 0;
    ai.vz = 0;
    player.faceTowards(ai.x, ai.z, 1);
    ai.faceTowards(player.x, player.z, 1);

    if (clash.timer <= 0 || Math.abs(clash.balance) >= 1) {
      clash.active = false;
      const winner = clash.balance >= 0 ? player : ai;
      const loser = clash.balance >= 0 ? ai : player;
      const dx = loser.x - winner.x;
      const dz = loser.z - winner.z;
      const dist = Math.hypot(dx, dz);
      const nx = dist > 1e-4 ? dx / dist : winner.getForwardX();
      const nz = dist > 1e-4 ? dz / dist : winner.getForwardZ();

      const minHp = mode === 'training' ? 1 : 0;
      loser.hp = Math.max(minHp, loser.hp - 16);
      winner.state = 'idle';
      winner.stateTimer = 0;
      winner.addSpecial(25);
      winner.hitFlashTimer = 0.08;

      if (loser.hp <= 0 && mode !== 'training') {
        loser.applyKO(nx * 2.5, nz * 2.5);
        events.push({
          type: 'clash_resolve',
          winner: winner.id,
          loser: loser.id,
          x: clash.x,
          z: clash.z,
        });
        events.push({
          type: 'ko',
          winner: winner.id,
          loser: loser.id,
          x: loser.x,
          z: loser.z,
        });
      } else {
        loser.applyHitstun(0.46, nx * 2.35, nz * 2.35, winner.id);
        if (mode !== 'training') {
          loser.checkOverdrive(events);
        }
        events.push({
          type: 'clash_resolve',
          winner: winner.id,
          loser: loser.id,
          x: clash.x,
          z: clash.z,
        });
      }
      return { events, hitStop: 0.12 };
    }

    return { events, hitStop: 0 };
  }

  player.update(
    dt,
    playerInput,
    ai.x,
    ai.z,
    events,
    undefined,
    activeCombat,
    effectiveRadius,
    chargedPylons,
  );
  ai.update(
    dt,
    aiInput,
    player.x,
    player.z,
    events,
    effectiveWindup,
    activeCombat,
    effectiveRadius,
    chargedPylons,
  );

  // Process wall_splat, shock_pylon, and multi-hazard special_strike events emitted during update
  for (const ev of events) {
    if (ev.type === 'wall_splat') {
      const attacker = ev.attacker === 'player' ? player : ai;
      attacker.addSpecial(10);
      maxHitStop = Math.max(maxHitStop, 0.065);
    } else if (ev.type === 'shock_pylon') {
      const victim = ev.fighter === 'player' ? player : ai;
      const other = ev.fighter === 'player' ? ai : player;
      const minHp = mode === 'training' ? 1 : 0;
      victim.hp = Math.max(minHp, victim.hp - 10);
      other.addSpecial(8);
      maxHitStop = Math.max(maxHitStop, 0.075);
      if (victim.hp <= 0 && mode !== 'training') {
        victim.applyKO(victim.vx * 1.4, victim.vz * 1.4);
        events.push({
          type: 'ko',
          winner: other.id,
          loser: victim.id,
          x: victim.x,
          z: victim.z,
        });
      } else if (mode !== 'training') {
        victim.checkOverdrive(events);
      }
    } else if (ev.type === 'special_strike' && ev.monsterKey === 'magma-rex' && hazards) {
      const defender = ev.attacker === 'player' ? ai : player;
      const dist = Math.hypot(ev.x, ev.z);
      const maxR = Math.max(0.2, effectiveRadius - 0.11);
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
    } else if (ev.type === 'special_strike' && ev.monsterKey === 'chrono-titan' && hazards) {
      const dist = Math.hypot(ev.x, ev.z);
      const maxR = Math.max(0.22, effectiveRadius - 0.12);
      const hx = dist > maxR && dist > 1e-5 ? (ev.x / dist) * maxR : ev.x;
      const hz = dist > maxR && dist > 1e-5 ? (ev.z / dist) * maxR : ev.z;
      const windup = 0.52;
      hazards.push({
        id: nextHazardId++,
        owner: ev.attacker,
        x: hx,
        z: hz,
        radius: 0.30,
        timer: windup,
        windup,
        erupted: false,
        damage: Math.round(16 * (ev.attacker === 'player' ? player : ai).config.damageMult),
        knockback: 1.9,
      });
    }
  }

  // Enforce non-overlapping circle separation inside current effective radius
  separateFighters(player, ai, effectiveRadius);

  if (activeCombat && player.state !== 'ko' && ai.state !== 'ko') {
    // Spark Clash detection when both fighters trade heavy/launcher/special strikes simultaneously
    if (
      clash &&
      !clash.active &&
      player.activeAttack &&
      ai.activeAttack &&
      player.isAttackActive() &&
      ai.isAttackActive() &&
      !player.attackHasHit &&
      !ai.attackHasHit
    ) {
      const pHeavy =
        player.activeAttack === 'heavy' ||
        player.activeAttack === 'launcher' ||
        player.activeAttack === 'special';
      const aHeavy =
        ai.activeAttack === 'heavy' ||
        ai.activeAttack === 'launcher' ||
        ai.activeAttack === 'special';
      const dist = Math.hypot(ai.x - player.x, ai.z - player.z);
      if ((pHeavy || aHeavy) && dist <= 0.48) {
        const cx = (player.x + ai.x) * 0.5;
        const cz = (player.z + ai.z) * 0.5;
        clash.active = true;
        clash.duration = 1.15;
        clash.timer = 1.15;
        clash.balance = 0;
        clash.x = cx;
        clash.z = cz;
        player.state = 'clash';
        ai.state = 'clash';
        player.activeAttack = null;
        ai.activeAttack = null;
        player.vx = 0;
        player.vz = 0;
        ai.vx = 0;
        ai.vz = 0;
        events.push({ type: 'clash_start', x: cx, z: cz });
        return { events, hitStop: 0.08 };
      }
    }

    const hs1 = resolveAttack(player, ai, events, mode);
    const hs2 = resolveAttack(ai, player, events, mode);
    maxHitStop = Math.max(maxHitStop, hs1, hs2);

    if (hazards && hazards.length > 0) {
      const hsHaz = stepHazards(hazards, player, ai, dt, events, mode);
      maxHitStop = Math.max(maxHitStop, hsHaz);
    }

    if (options?.arenaOrbs && options.arenaOrbs.length > 0) {
      stepArenaOrbs(options.arenaOrbs, player, ai, dt, events);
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

function stepArenaOrbs(
  orbs: ArenaOrb[],
  player: Fighter,
  ai: Fighter,
  dt: number,
  events: CombatEvent[],
): void {
  for (let i = orbs.length - 1; i >= 0; i -= 1) {
    const orb = orbs[i];
    orb.age += dt;
    if (orb.age >= orb.ttl) {
      orbs.splice(i, 1);
      continue;
    }

    for (const f of [player, ai]) {
      if (f.state === 'ko') continue;
      if (Math.hypot(f.x - orb.x, f.z - orb.z) <= 0.17) {
        f.addSpecial(35);
        f.addStamina(15);
        if (orb.kind === 'shield') {
          f.hp = Math.min(f.maxHp, f.hp + 8);
        }
        events.push({
          type: 'orb_pickup',
          fighter: f.id,
          kind: orb.kind,
          x: orb.x,
          z: orb.z,
        });
        orbs.splice(i, 1);
        break;
      }
    }
  }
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

      const targets: Array<{ attacker: Fighter; defender: Fighter }> =
        h.owner === 'arena'
          ? [
              { attacker: ai, defender: player },
              { attacker: player, defender: ai },
            ]
          : [
              h.owner === 'player'
                ? { attacker: player, defender: ai }
                : { attacker: ai, defender: player },
            ];

      for (const { attacker, defender } of targets) {
        const dx = defender.x - h.x;
        const dz = defender.z - h.z;
        const dist = Math.hypot(dx, dz);

        if (
          dist <= h.radius + defender.radius * 0.4 &&
          defender.dashInvulnTimer <= 0 &&
          defender.state !== 'ko'
        ) {
          const nx = dist > 1e-5 ? dx / dist : attacker.getForwardX();
          const nz = dist > 1e-5 ? dz / dist : attacker.getForwardZ();

          if (defender.state === 'block' && defender.parryWindowTimer > 0) {
            defender.addSpecial(22 + defender.modifiers.parrySpecialBonus);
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
            const odMult = h.owner !== 'arena' && attacker.overdriveActive ? OVERDRIVE_DAMAGE_MULT : 1;
            const dmg = Math.max(1, Math.round(h.damage * odMult * defender.modifiers.damageTakenMult));
            const minHp = mode === 'training' ? 1 : 0;
            defender.hp = Math.max(minHp, defender.hp - dmg);
            if (h.owner !== 'arena') {
              attacker.comboCount += 1;
              attacker.comboResetTimer = COMBO_RESET_TIME;
            }
            defender.addSpecial(8);

            events.push({
              type: 'hit',
              attacker: attacker.id,
              defender: defender.id,
              kind: 'special',
              damage: dmg,
              comboCount: h.owner === 'arena' ? 0 : attacker.comboCount,
              x: defender.x,
              y: 0.22,
              z: defender.z,
              heavy: true,
            });

            if (mode !== 'training') {
              defender.checkOverdrive(events);
              if (defender.isBoss && defender.bossPhase === 1 && defender.hp > 0 && defender.hp <= defender.maxHp * 0.5) {
                defender.bossPhase = 2;
                defender.bossArmor = Math.round(defender.bossMaxArmor * 0.55);
                defender.overdriveActive = true;
                events.push({
                  type: 'boss_phase2',
                  fighter: defender.id,
                  x: defender.x,
                  z: defender.z,
                });
              }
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
              defender.applyHitstun(
                0.38,
                nx * h.knockback,
                nz * h.knockback,
                h.owner === 'arena' ? undefined : attacker.id,
              );
              maxHitStop = Math.max(maxHitStop, 0.065);
            }
          }
        }
      }

      hazards.splice(i, 1);
    }
  }

  return maxHitStop;
}

function separateFighters(a: Fighter, b: Fighter, effectiveRadius: number = ARENA_RADIUS): void {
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
      const maxD = Math.max(0.18, effectiveRadius - f.radius);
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
  // Magma-Rex & Chrono-Titan specials deal their damage through tracking floor hazards
  if (
    attacker.activeAttack === 'special' &&
    (attacker.monsterKey === 'magma-rex' || attacker.monsterKey === 'chrono-titan')
  ) {
    return 0;
  }

  const spec = ATTACK_SPECS[attacker.activeAttack];
  const isMultiHitSpecial =
    spec.kind === 'special' &&
    (attacker.monsterKey === 'volt-lynx' || attacker.monsterKey === 'zephyr-mantis');

  const effectiveRange =
    (spec.kind === 'special'
      ? attacker.monsterKey === 'aegis-golem'
        ? 0.66
        : attacker.monsterKey === 'adam-mech'
          ? 0.62
          : spec.range
      : spec.range) * attacker.config.reachMult;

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
  const impactY =
    spec.kind === 'special' ? 0.22 : spec.kind === 'heavy' || spec.kind === 'launcher' ? 0.20 : 0.16;
  const impactZ = (attacker.z + defender.z) * 0.5;

  // 1. Timed Parry check (nullifies attack including heavy/launcher, staggers attacker, +30 special!)
  if (defender.state === 'block' && defender.parryWindowTimer > 0) {
    defender.addSpecial(30 + defender.modifiers.parrySpecialBonus);
    defender.addStamina(25);
    defender.parryWindowTimer = 0;
    if (attacker.isBoss && attacker.bossArmor > 0) {
      attacker.bossArmor = Math.max(0, attacker.bossArmor - 16);
      if (attacker.bossArmor === 0) {
        events.push({
          type: 'boss_armor_break',
          fighter: attacker.id,
          x: attacker.x,
          z: attacker.z,
        });
      }
    }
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

  // 2. Heavy / Launcher Guard Break vs standard block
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
    defender.applyGuardBreak(
      0.80,
      nx * 1.45 * attacker.config.knockbackMult,
      nz * 1.45 * attacker.config.knockbackMult,
    );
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
    defender.stamina = Math.max(
      0,
      defender.stamina - Math.round(spec.damage * (isMultiHitSpecial ? 0.2 : 0.45)),
    );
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

  // 4. Clean Hit! (check Counter-Hit, Boss Core Armor, Chain Lightning perk)
  const isCounter = defender.isAttackState() && defender.attackElapsed < defender.attackWindup;
  const baseDamage = isMultiHitSpecial ? 12 : spec.damage;
  const odMult = attacker.overdriveActive ? OVERDRIVE_DAMAGE_MULT : 1;
  const counterMult = isCounter ? 1.25 : 1;
  let finalDamage = Math.max(
    1,
    Math.round(
      baseDamage *
        attacker.config.damageMult *
        attacker.modifiers.damageMult *
        defender.modifiers.damageTakenMult *
        odMult *
        counterMult,
    ),
  );

  // Chain Lightning perk bonus on combo finisher & launcher
  let bonusLightning = false;
  if (
    attacker.modifiers.chainLightningFinisher &&
    (spec.kind === 'light3' || spec.kind === 'launcher')
  ) {
    finalDamage += 7;
    bonusLightning = true;
  }

  // Boss Core Armor mitigation & break check
  let armorJustBroke = false;
  if (defender.isBoss && defender.bossArmor > 0) {
    const isHeavyOrBreak =
      spec.kind === 'heavy' || spec.kind === 'launcher' || spec.kind === 'special' || isCounter;
    const armorDmg = isHeavyOrBreak ? (spec.kind === 'special' ? 24 : 18) : 6;
    if (!isHeavyOrBreak) {
      finalDamage = Math.max(1, Math.round(finalDamage * 0.65));
    }
    defender.bossArmor = Math.max(0, defender.bossArmor - armorDmg);
    if (defender.bossArmor === 0) {
      armorJustBroke = true;
    }
  }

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
    heavy:
      spec.kind === 'heavy' ||
      spec.kind === 'special' ||
      spec.kind === 'light3' ||
      spec.kind === 'launcher',
    ...(isCounter ? { counter: true } : {}),
  });

  if (bonusLightning) {
    events.push({
      type: 'chain_lightning',
      attacker: attacker.id,
      defender: defender.id,
      x: defender.x,
      z: defender.z,
    });
  }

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

  // Boss Phase 2 Enrage transition at <= 50% HP
  if (
    mode !== 'training' &&
    defender.isBoss &&
    defender.bossPhase === 1 &&
    defender.hp <= defender.maxHp * 0.5
  ) {
    defender.bossPhase = 2;
    defender.bossArmor = Math.round(defender.bossMaxArmor * 0.55);
    defender.overdriveActive = true;
    events.push({
      type: 'boss_phase2',
      fighter: defender.id,
      x: defender.x,
      z: defender.z,
    });
  }

  if (armorJustBroke) {
    defender.applyStagger(1.3, nx * 1.1, nz * 1.1);
    events.push({
      type: 'boss_armor_break',
      fighter: defender.id,
      x: defender.x,
      z: defender.z,
    });
    return spec.hitStop + 0.10;
  }

  defender.applyHitstun(
    (isMultiHitSpecial ? 0.28 : spec.hitstunDuration) + (isCounter ? 0.10 : 0),
    nx * kbMag,
    nz * kbMag,
    attacker.id,
  );
  return (isMultiHitSpecial ? 0.045 : spec.hitStop) + (isCounter ? 0.045 : 0);
}

/**
 * Computes live floor danger-zone telegraph decals for heavy/launcher windups,
 * radial specials, magma geysers, and Chrono-Titan pulses.
 */
export function collectActiveDangerZones(
  player: Fighter,
  ai: Fighter,
  hazards: readonly SpecialHazard[],
): FloorDangerZone[] {
  const zones: FloorDangerZone[] = [];

  for (const f of [ai, player]) {
    if (
      (f.state === 'heavy_attack' || f.activeAttack === 'launcher') &&
      f.attackElapsed < f.attackWindup
    ) {
      const progress = Math.min(1, f.attackElapsed / Math.max(0.01, f.attackWindup));
      const spec = f.activeAttack === 'launcher' ? ATTACK_SPECS.launcher : ATTACK_SPECS.heavy;
      zones.push({
        id: `heavy-${f.id}`,
        x: f.x,
        z: f.z,
        radius: spec.range * f.config.reachMult,
        progress,
        colorHex: f.id === 'ai' ? 0xff3b52 : 0xffd026,
        angle: f.facingAngle,
        coneCos: spec.arcCos,
        isGeyser: false,
      });
    } else if (f.state === 'special_attack' && f.attackElapsed < f.attackWindup) {
      const progress = Math.min(1, f.attackElapsed / Math.max(0.01, f.attackWindup));
      zones.push({
        id: `special-${f.id}`,
        x: f.x,
        z: f.z,
        radius:
          (f.monsterKey === 'aegis-golem'
            ? 0.64
            : f.monsterKey === 'adam-mech'
              ? 0.62
              : ATTACK_SPECS.special.range) * f.config.reachMult,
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
        colorHex: h.owner === 'arena' ? 0xff7b28 : h.owner === 'ai' ? 0xff45c8 : 0xff5a24,
        angle: 0,
        coneCos: -1.0,
        isGeyser: true,
      });
    }
  }

  return zones;
}
