import { MONSTER_ROSTER } from './roster';
import type { MonsterConfig, MonsterKey } from './roster';
import {
  ARENA_RADIUS,
  ATTACK_SPECS,
  FIGHTER_BLOCK_MOVE_SPEED,
  FIGHTER_DASH_COOLDOWN,
  FIGHTER_DASH_COST,
  FIGHTER_DASH_DURATION,
  FIGHTER_DASH_INVULN,
  FIGHTER_DASH_SPEED,
  FIGHTER_MOVE_SPEED,
  FIGHTER_RADIUS,
  MAX_SPECIAL,
  MAX_STAMINA,
  OVERDRIVE_HP_THRESHOLD,
  OVERDRIVE_SPECIAL_MULT,
  PARRY_COOLDOWN,
  PARRY_WINDOW,
  STAMINA_BLOCK_REGEN_PER_SEC,
  STAMINA_REGEN_DELAY,
  STAMINA_REGEN_PER_SEC,
  WALL_SPLAT_STUN,
  WALL_SPLAT_VELOCITY,
} from './types';
import type {
  AttackKind,
  CombatEvent,
  FighterActionState,
  FighterId,
  FighterInput,
} from './types';

export class Fighter {
  public readonly id: FighterId;
  public readonly radius: number = FIGHTER_RADIUS;
  public monsterKey: MonsterKey;
  public config: MonsterConfig;

  public x = 0;
  public z = 0;
  public vx = 0;
  public vz = 0;
  public facingAngle = 0;

  public hp = 100;
  public maxHp = 100;
  public stamina = MAX_STAMINA;
  public maxStamina = MAX_STAMINA;
  public special = 0;
  public maxSpecial = MAX_SPECIAL;

  public state: FighterActionState = 'idle';
  public stateTimer = 0;
  public stateDuration = 0;

  public activeAttack: AttackKind | null = null;
  public attackElapsed = 0;
  public attackWindup = 0;
  public attackActive = 0;
  public attackRecovery = 0;
  public attackHasHit = false;
  public comboStep = 0;
  public comboChainQueued = false;

  public dashInvulnTimer = 0;
  public dashCooldown = 0;
  public parryWindowTimer = 0;
  public parryCooldown = 0;
  public hitFlashTimer = 0;
  public staminaRegenDelay = 0;

  public roundsWon = 0;
  public comboCount = 0;
  public comboResetTimer = 0;

  // Upgraded combat & feedback fields
  public overdriveActive = false;
  public overdriveTriggeredThisRound = false;
  public wallSplatUsedInCombo = false;
  public lastAttackerId: FighterId | null = null;
  public specialStepCount = 0;
  public blockHeldTime = 0;
  public lastHitTakenTimer = 0;
  public timeSinceDamaged = 0;
  public strideDistance = 0;

  constructor(id: FighterId, monsterKey?: MonsterKey) {
    this.id = id;
    const key = monsterKey ?? (id === 'player' ? 'volt-lynx' : 'magma-rex');
    this.monsterKey = key;
    this.config = MONSTER_ROSTER[key];
    this.maxHp = this.config.maxHp;
    this.resetForRound();
  }

  public setMonster(monsterKey: MonsterKey): void {
    this.monsterKey = monsterKey;
    this.config = MONSTER_ROSTER[monsterKey];
    this.maxHp = this.config.maxHp;
    this.resetForRound();
  }

  public getEffectiveParryWindow(): number {
    return PARRY_WINDOW + this.config.parryWindowBonus;
  }

  public resetForRound(): void {
    this.x = this.id === 'player' ? -0.32 : 0.32;
    this.z = 0;
    this.vx = 0;
    this.vz = 0;
    this.facingAngle = this.id === 'player' ? Math.PI / 2 : -Math.PI / 2;
    this.maxHp = this.config.maxHp;
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    this.state = 'idle';
    this.stateTimer = 0;
    this.stateDuration = 0;
    this.activeAttack = null;
    this.attackElapsed = 0;
    this.attackWindup = 0;
    this.attackActive = 0;
    this.attackRecovery = 0;
    this.attackHasHit = false;
    this.comboStep = 0;
    this.comboChainQueued = false;
    this.dashInvulnTimer = 0;
    this.dashCooldown = 0;
    this.parryWindowTimer = 0;
    this.parryCooldown = 0;
    this.hitFlashTimer = 0;
    this.staminaRegenDelay = 0;
    this.comboCount = 0;
    this.comboResetTimer = 0;
    this.overdriveActive = false;
    this.overdriveTriggeredThisRound = false;
    this.wallSplatUsedInCombo = false;
    this.lastAttackerId = null;
    this.specialStepCount = 0;
    this.blockHeldTime = 0;
    this.lastHitTakenTimer = 0;
    this.timeSinceDamaged = 0;
    this.strideDistance = 0;
  }

  public resetForMatch(): void {
    this.roundsWon = 0;
    this.special = 0;
    this.resetForRound();
  }

  public getForwardX(): number {
    return Math.sin(this.facingAngle);
  }

  public getForwardZ(): number {
    return Math.cos(this.facingAngle);
  }

  public isAttackState(): boolean {
    return (
      this.state === 'light_attack' ||
      this.state === 'heavy_attack' ||
      this.state === 'special_attack'
    );
  }

  public isAttackActive(): boolean {
    if (!this.activeAttack || !this.isAttackState()) return false;
    return (
      this.attackElapsed >= this.attackWindup &&
      this.attackElapsed <= this.attackWindup + this.attackActive
    );
  }

  public isAttackInRecovery(): boolean {
    if (!this.activeAttack || !this.isAttackState()) return false;
    return this.attackElapsed > this.attackWindup + this.attackActive;
  }

  public canAct(): boolean {
    return this.state === 'idle' || this.state === 'move' || this.state === 'block';
  }

  public addSpecial(amount: number): void {
    const mult = this.overdriveActive && amount > 0 ? OVERDRIVE_SPECIAL_MULT : 1;
    this.special = Math.max(0, Math.min(this.maxSpecial, this.special + amount * mult));
  }

  public addStamina(amount: number): void {
    this.stamina = Math.max(0, Math.min(this.maxStamina, this.stamina + amount));
  }

  public checkOverdrive(events: CombatEvent[]): boolean {
    if (
      !this.overdriveTriggeredThisRound &&
      this.hp > 0 &&
      this.hp <= this.maxHp * OVERDRIVE_HP_THRESHOLD
    ) {
      this.overdriveActive = true;
      this.overdriveTriggeredThisRound = true;
      events.push({
        type: 'overdrive',
        fighter: this.id,
        x: this.x,
        z: this.z,
      });
      return true;
    }
    return false;
  }

  public startAttack(kind: AttackKind, windupOverride?: number): boolean {
    const spec = ATTACK_SPECS[kind];
    if (this.special < spec.specialCost) return false;
    if (this.stamina < spec.staminaCost) return false;

    this.stamina = Math.max(0, this.stamina - spec.staminaCost);
    this.special = Math.max(0, this.special - spec.specialCost);
    this.staminaRegenDelay = spec.staminaCost > 0 ? STAMINA_REGEN_DELAY : this.staminaRegenDelay;

    this.activeAttack = kind;
    this.attackElapsed = 0;
    this.attackWindup = windupOverride ?? spec.windup;
    this.attackActive = spec.active;
    this.attackRecovery = spec.recovery;
    this.attackHasHit = false;
    this.comboChainQueued = false;
    this.specialStepCount = 0;

    if (kind === 'light1') {
      this.state = 'light_attack';
      this.comboStep = 1;
    } else if (kind === 'light2') {
      this.state = 'light_attack';
      this.comboStep = 2;
    } else if (kind === 'light3') {
      this.state = 'light_attack';
      this.comboStep = 3;
    } else if (kind === 'heavy') {
      this.state = 'heavy_attack';
      this.comboStep = 0;
    } else {
      this.state = 'special_attack';
      this.comboStep = 0;
    }

    this.stateTimer = 0;
    this.stateDuration = this.attackWindup + this.attackActive + this.attackRecovery;

    this.vx = this.getForwardX() * spec.lungeSpeed;
    this.vz = this.getForwardZ() * spec.lungeSpeed;
    return true;
  }

  public startDash(dirX: number, dirZ: number): boolean {
    if (this.dashCooldown > 0 || this.stamina < FIGHTER_DASH_COST) return false;

    let nx = dirX;
    let nz = dirZ;
    const len = Math.hypot(nx, nz);
    if (len < 0.1) {
      nx = this.getForwardX();
      nz = this.getForwardZ();
    } else {
      nx /= len;
      nz /= len;
    }

    this.stamina = Math.max(0, this.stamina - FIGHTER_DASH_COST);
    this.staminaRegenDelay = STAMINA_REGEN_DELAY;
    this.state = 'dash';
    this.stateTimer = 0;
    this.stateDuration = FIGHTER_DASH_DURATION;
    this.activeAttack = null;
    this.dashInvulnTimer = FIGHTER_DASH_INVULN;
    this.dashCooldown = FIGHTER_DASH_COOLDOWN;
    const dashSpeed = FIGHTER_DASH_SPEED * this.config.dashSpeedMult;
    this.vx = nx * dashSpeed;
    this.vz = nz * dashSpeed;
    return true;
  }

  public applyHitstun(duration: number, kbX: number, kbZ: number, attackerId?: FighterId): void {
    this.state = 'hitstun';
    this.stateTimer = 0;
    this.stateDuration = duration;
    this.activeAttack = null;
    this.comboChainQueued = false;
    this.comboStep = 0;
    this.vx = kbX;
    this.vz = kbZ;
    this.hitFlashTimer = 0.12;
    this.lastHitTakenTimer = 0.24;
    this.timeSinceDamaged = 0;
    if (attackerId) {
      this.lastAttackerId = attackerId;
    }
  }

  public applyWallSplat(kbX: number, kbZ: number): void {
    this.state = 'wall_splat';
    this.stateTimer = 0;
    this.stateDuration = WALL_SPLAT_STUN;
    this.activeAttack = null;
    this.comboChainQueued = false;
    this.comboStep = 0;
    this.wallSplatUsedInCombo = true;
    this.vx = kbX;
    this.vz = kbZ;
    this.hitFlashTimer = 0.16;
    this.timeSinceDamaged = 0;
  }

  public applyGuardBreak(duration: number = 0.80, kbX: number = 0, kbZ: number = 0): void {
    this.state = 'guard_broken';
    this.stateTimer = 0;
    this.stateDuration = duration;
    this.activeAttack = null;
    this.comboChainQueued = false;
    this.comboStep = 0;
    this.stamina = 0;
    this.staminaRegenDelay = 0.85;
    this.vx = kbX;
    this.vz = kbZ;
    this.hitFlashTimer = 0.16;
    this.timeSinceDamaged = 0;
  }

  public applyStagger(duration: number = 0.90, kbX: number = 0, kbZ: number = 0): void {
    this.state = 'staggered';
    this.stateTimer = 0;
    this.stateDuration = duration;
    this.activeAttack = null;
    this.comboChainQueued = false;
    this.comboStep = 0;
    this.vx = kbX;
    this.vz = kbZ;
    this.hitFlashTimer = 0.14;
  }

  public applyKO(kbX: number, kbZ: number): void {
    this.hp = 0;
    this.state = 'ko';
    this.stateTimer = 0;
    this.stateDuration = 999;
    this.activeAttack = null;
    this.comboChainQueued = false;
    this.vx = kbX;
    this.vz = kbZ;
    this.hitFlashTimer = 0.24;
  }

  public faceTowards(targetX: number, targetZ: number, lerpFactor: number): void {
    const dx = targetX - this.x;
    const dz = targetZ - this.z;
    if (dx * dx + dz * dz < 1e-6) return;
    const targetAngle = Math.atan2(dx, dz);
    let diff = targetAngle - this.facingAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.facingAngle += diff * Math.min(1, lerpFactor);
  }

  public update(
    dt: number,
    input: FighterInput,
    opponentX: number,
    opponentZ: number,
    events: CombatEvent[],
    heavyWindupOverride?: number,
    combatEnabled: boolean = true,
  ): void {
    this.dashInvulnTimer = Math.max(0, this.dashInvulnTimer - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.parryWindowTimer = Math.max(0, this.parryWindowTimer - dt);
    this.parryCooldown = Math.max(0, this.parryCooldown - dt);
    this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - dt);
    this.lastHitTakenTimer = Math.max(0, this.lastHitTakenTimer - dt);
    this.timeSinceDamaged += dt;

    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) {
        this.comboCount = 0;
      }
    }

    if (this.state === 'block') {
      this.blockHeldTime += dt;
    } else {
      this.blockHeldTime = 0;
    }

    // Regenerate stamina outside attack/dash/hitstun delay
    if (
      this.staminaRegenDelay <= 0 &&
      this.state !== 'ko' &&
      this.state !== 'guard_broken' &&
      this.state !== 'wall_splat'
    ) {
      const baseRate = this.state === 'block' ? STAMINA_BLOCK_REGEN_PER_SEC : STAMINA_REGEN_PER_SEC;
      this.stamina = Math.min(
        this.maxStamina,
        this.stamina + baseRate * this.config.staminaRegenMult * dt,
      );
    }

    this.stateTimer += dt;

    if (this.state === 'ko' || this.state === 'victory') {
      this.integrateVelocity(dt, 6.2, events);
      return;
    }

    // Progress non-cancelable states
    if (
      this.state === 'hitstun' ||
      this.state === 'guard_broken' ||
      this.state === 'staggered' ||
      this.state === 'wall_splat'
    ) {
      if (
        combatEnabled &&
        this.state === 'hitstun' &&
        input.blockJustPressed &&
        this.lastHitTakenTimer > 0
      ) {
        this.lastHitTakenTimer = 0;
        events.push({
          type: 'parry_timing',
          fighter: this.id,
          timing: 'late',
          x: this.x,
          z: this.z,
        });
      }
      this.integrateVelocity(dt, 5.8, events);
      if (this.stateTimer >= this.stateDuration) {
        this.state = 'idle';
        this.stateTimer = 0;
        this.wallSplatUsedInCombo = false;
      }
      return;
    }

    if (this.state === 'dash') {
      this.integrateVelocity(dt, 3.8, events);
      if (this.stateTimer >= this.stateDuration) {
        this.state = 'idle';
        this.stateTimer = 0;
        this.vx *= 0.3;
        this.vz *= 0.3;
      }
      return;
    }

    if (this.isAttackState()) {
      const prevElapsed = this.attackElapsed;
      this.attackElapsed += dt;

      if (
        combatEnabled &&
        this.state === 'light_attack' &&
        this.comboStep < 3 &&
        input.lightPressed &&
        this.attackElapsed > 0.04
      ) {
        this.comboChainQueued = true;
      }

      // Special unleash trigger right when windup finishes
      if (
        this.activeAttack === 'special' &&
        prevElapsed < this.attackWindup &&
        this.attackElapsed >= this.attackWindup
      ) {
        if (this.monsterKey === 'aegis-golem') {
          this.hp = Math.min(this.maxHp, this.hp + 12);
        }
        events.push({
          type: 'special_unleash',
          attacker: this.id,
          monsterKey: this.monsterKey,
          x: this.x,
          z: this.z,
        });
      }

      // Per-monster multi-step signature special logic
      if (this.activeAttack === 'special' && this.isAttackActive()) {
        this.stepSignatureSpecial(opponentX, opponentZ, events);
      }

      const inEarlyChainWindow =
        this.state === 'light_attack' &&
        this.comboChainQueued &&
        this.comboStep < 3 &&
        this.attackElapsed >= this.attackWindup + this.attackActive + this.attackRecovery * 0.45;

      if (inEarlyChainWindow) {
        this.faceTowards(opponentX, opponentZ, 0.72);
        const nextKind: AttackKind = this.comboStep === 1 ? 'light2' : 'light3';
        if (this.startAttack(nextKind)) {
          events.push({
            type: 'attack_start',
            attacker: this.id,
            kind: nextKind,
            x: this.x,
            z: this.z,
          });
          return;
        }
      }

      this.integrateVelocity(dt, 6.8, events);

      if (this.attackElapsed >= this.stateDuration) {
        this.activeAttack = null;
        this.comboChainQueued = false;
        this.comboStep = 0;
        this.state = 'idle';
        this.stateTimer = 0;
      }
      return;
    }

    // Neutral actionable states: idle / move / block
    if (combatEnabled) {
      if (input.specialPressed && this.special >= this.maxSpecial) {
        this.faceTowards(opponentX, opponentZ, 0.95);
        if (this.startAttack('special')) {
          events.push({
            type: 'attack_start',
            attacker: this.id,
            kind: 'special',
            x: this.x,
            z: this.z,
          });
          return;
        }
      }

      if (input.dashPressed && this.dashCooldown <= 0 && this.stamina >= FIGHTER_DASH_COST) {
        if (this.startDash(input.moveX, input.moveZ)) {
          events.push({
            type: 'dash',
            fighter: this.id,
            x: this.x,
            z: this.z,
          });
          return;
        }
      }

      if (input.heavyPressed && this.stamina >= ATTACK_SPECS.heavy.staminaCost) {
        this.faceTowards(opponentX, opponentZ, 0.9);
        if (this.startAttack('heavy', heavyWindupOverride)) {
          events.push({
            type: 'attack_start',
            attacker: this.id,
            kind: 'heavy',
            x: this.x,
            z: this.z,
          });
          return;
        }
      }

      if (input.lightPressed && this.stamina >= ATTACK_SPECS.light1.staminaCost) {
        this.faceTowards(opponentX, opponentZ, 0.9);
        if (this.startAttack('light1')) {
          events.push({
            type: 'attack_start',
            attacker: this.id,
            kind: 'light1',
            x: this.x,
            z: this.z,
          });
          return;
        }
      }

      if (input.blockHeld) {
        if (this.state !== 'block') {
          if (this.lastHitTakenTimer > 0) {
            this.lastHitTakenTimer = 0;
            events.push({
              type: 'parry_timing',
              fighter: this.id,
              timing: 'late',
              x: this.x,
              z: this.z,
            });
          }
          this.state = 'block';
          this.stateTimer = 0;
          this.blockHeldTime = 0;
          if (this.parryCooldown <= 0) {
            this.parryWindowTimer = this.getEffectiveParryWindow();
            this.parryCooldown = PARRY_COOLDOWN;
          }
        } else if (input.blockJustPressed && this.parryCooldown <= 0) {
          this.parryWindowTimer = this.getEffectiveParryWindow();
          this.parryCooldown = PARRY_COOLDOWN;
        }
      } else if (this.state === 'block') {
        this.state = 'idle';
        this.stateTimer = 0;
      }
    }

    // Horizontal movement
    const moveMag = Math.hypot(input.moveX, input.moveZ);
    const speed =
      (this.state === 'block' ? FIGHTER_BLOCK_MOVE_SPEED : FIGHTER_MOVE_SPEED) *
      this.config.moveSpeedMult;
    const targetVx = moveMag > 0.05 ? input.moveX * speed : 0;
    const targetVz = moveMag > 0.05 ? input.moveZ * speed : 0;
    const blend = Math.min(1, dt * 14);
    this.vx += (targetVx - this.vx) * blend;
    this.vz += (targetVz - this.vz) * blend;

    if (this.state !== 'block') {
      this.state = moveMag > 0.08 ? 'move' : 'idle';
      if (this.state === 'move') {
        this.strideDistance += Math.hypot(this.vx, this.vz) * dt;
      }
    }

    this.faceTowards(opponentX, opponentZ, dt * 10);
    this.integrateVelocity(dt, 0, events);
  }

  private stepSignatureSpecial(
    opponentX: number,
    opponentZ: number,
    events: CombatEvent[],
  ): void {
    const activeT = this.attackElapsed - this.attackWindup;

    if (this.monsterKey === 'volt-lynx') {
      // Plasma Blink Barrage: 3 rapid blink-slashes toward opponent
      const interval = 0.16;
      const expectedStep = Math.min(3, Math.floor(activeT / interval) + 1);
      if (expectedStep > this.specialStepCount) {
        this.specialStepCount = expectedStep;
        this.attackHasHit = false;
        const dx = opponentX - this.x;
        const dz = opponentZ - this.z;
        const dist = Math.hypot(dx, dz);
        const nx = dist > 1e-4 ? dx / dist : this.getForwardX();
        const nz = dist > 1e-4 ? dz / dist : this.getForwardZ();
        const blinkDist = Math.max(0.24, Math.min(dist - 0.18, 0.34));
        if (dist > 0.28) {
          this.x += nx * blinkDist;
          this.z += nz * blinkDist;
          const maxD = ARENA_RADIUS - this.radius;
          const cd = Math.hypot(this.x, this.z);
          if (cd > maxD && cd > 1e-6) {
            this.x = (this.x / cd) * maxD;
            this.z = (this.z / cd) * maxD;
          }
        }
        this.faceTowards(opponentX, opponentZ, 1);
        events.push({
          type: 'special_strike',
          attacker: this.id,
          monsterKey: 'volt-lynx',
          step: expectedStep,
          x: this.x,
          z: this.z,
        });
      }
    } else if (this.monsterKey === 'magma-rex') {
      // Magma Geyser Wave: spawn 3 sequential tracking eruptions toward opponent
      const interval = 0.16;
      const expectedStep = Math.min(3, Math.floor(activeT / interval) + 1);
      if (expectedStep > this.specialStepCount) {
        this.specialStepCount = expectedStep;
        events.push({
          type: 'special_strike',
          attacker: this.id,
          monsterKey: 'magma-rex',
          step: expectedStep,
          x: opponentX,
          z: opponentZ,
        });
      }
    } else if (this.monsterKey === 'zephyr-mantis') {
      // Cyclone Vortex: 3 rapid advancing multi-hit scythe spins
      const interval = 0.14;
      const expectedStep = Math.min(3, Math.floor(activeT / interval) + 1);
      if (expectedStep > this.specialStepCount) {
        this.specialStepCount = expectedStep;
        this.attackHasHit = false;
        this.faceTowards(opponentX, opponentZ, 0.85);
        this.vx = this.getForwardX() * 0.92;
        this.vz = this.getForwardZ() * 0.92;
        events.push({
          type: 'special_strike',
          attacker: this.id,
          monsterKey: 'zephyr-mantis',
          step: expectedStep,
          x: this.x,
          z: this.z,
        });
      }
    }
  }

  private integrateVelocity(dt: number, dragRate: number, events: CombatEvent[]): void {
    if (dragRate > 0) {
      const damping = Math.max(0, 1 - dragRate * dt);
      this.vx *= damping;
      this.vz *= damping;
    }

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Circular arena boundary clamping + Wall-Splat trigger on hard knockbacks
    const maxDist = ARENA_RADIUS - this.radius;
    const dist = Math.hypot(this.x, this.z);
    if (dist > maxDist && dist > 1e-6) {
      const nx = this.x / dist;
      const nz = this.z / dist;
      this.x = nx * maxDist;
      this.z = nz * maxDist;

      const outwardVel = this.vx * nx + this.vz * nz;
      if (outwardVel > 0) {
        const angle = Math.atan2(this.z, this.x);
        if (
          this.state === 'hitstun' &&
          !this.wallSplatUsedInCombo &&
          outwardVel >= WALL_SPLAT_VELOCITY
        ) {
          this.applyWallSplat(-nx * 0.62, -nz * 0.62);
          events.push({
            type: 'wall_splat',
            attacker: this.lastAttackerId ?? (this.id === 'player' ? 'ai' : 'player'),
            defender: this.id,
            angle,
            x: nx * ARENA_RADIUS,
            z: nz * ARENA_RADIUS,
          });
          return;
        }

        if (outwardVel > 0.65) {
          events.push({
            type: 'wall_bounce',
            fighter: this.id,
            angle,
            x: nx * ARENA_RADIUS,
            z: nz * ARENA_RADIUS,
          });
        }
        this.vx -= nx * outwardVel * 1.35;
        this.vz -= nz * outwardVel * 1.35;
      }
    }
  }
}
