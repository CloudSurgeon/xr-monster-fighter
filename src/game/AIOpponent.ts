import { createEmptyInput } from './types';
import type { FighterInput, TrainingDummyBehavior } from './types';
import type { Fighter } from './Fighter';

type AIIntent =
  | 'circle'
  | 'approach'
  | 'retreat'
  | 'attack_light'
  | 'attack_heavy'
  | 'attack_special'
  | 'block_react'
  | 'punish';

export interface AIRoundProfile {
  readonly decisionMin: number;
  readonly decisionMax: number;
  readonly heavyWindup: number;
  readonly lightComboTarget: number;
  readonly blockChance: number;
  readonly dashChance: number;
  readonly heavyChance: number;
  readonly punishChance: number;
}

export function getAIRoundProfile(roundNumber: number): AIRoundProfile {
  if (roundNumber <= 1) {
    return {
      decisionMin: 0.72,
      decisionMax: 1.15,
      heavyWindup: 0.52,
      lightComboTarget: 2,
      blockChance: 0.22,
      dashChance: 0.14,
      heavyChance: 0.34,
      punishChance: 0.25,
    };
  }
  if (roundNumber === 2) {
    return {
      decisionMin: 0.44,
      decisionMax: 0.80,
      heavyWindup: 0.45,
      lightComboTarget: 3,
      blockChance: 0.38,
      dashChance: 0.28,
      heavyChance: 0.40,
      punishChance: 0.55,
    };
  }
  return {
    decisionMin: 0.24,
    decisionMax: 0.52,
    heavyWindup: 0.40,
    lightComboTarget: 3,
    blockChance: 0.50,
    dashChance: 0.42,
    heavyChance: 0.45,
    punishChance: 0.82,
  };
}

export class AIOpponent {
  private intent: AIIntent = 'circle';
  private intentTimer = 0.6;
  private strafeDir = 1;
  private lightHitsQueued = 0;
  private lightTapCooldown = 0;
  private dojoAttackTimer = 1.0;
  private clashTapTimer = 0.14;
  private reactedToAttack = false;
  private seed = 1337;

  private dojoComboRemaining = 0;

  public reset(): void {
    this.intent = 'circle';
    this.intentTimer = 0.55;
    this.strafeDir = 1;
    this.lightHitsQueued = 0;
    this.lightTapCooldown = 0;
    this.dojoAttackTimer = 0.9;
    this.dojoComboRemaining = 0;
    this.clashTapTimer = 0.14;
    this.reactedToAttack = false;
  }

  public getHeavyWindupForRound(roundNumber: number): number {
    return getAIRoundProfile(roundNumber).heavyWindup;
  }

  public thinkClashTap(dt: number, roundNumber: number): boolean {
    this.clashTapTimer -= dt;
    if (this.clashTapTimer <= 0) {
      const rate = roundNumber >= 3 ? 0.11 : roundNumber === 2 ? 0.14 : 0.175;
      this.clashTapTimer = rate * this.randRange(0.78, 1.24);
      return true;
    }
    return false;
  }

  private rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private randRange(min: number, max: number): number {
    return min + this.rand() * (max - min);
  }

  public thinkTraining(
    ai: Fighter,
    player: Fighter,
    behavior: TrainingDummyBehavior,
    dt: number,
  ): FighterInput {
    const input = createEmptyInput();
    if (behavior === 'passive') {
      return input;
    }
    if (behavior === 'sparring') {
      return this.think(ai, player, 1, dt, 0.9);
    }

    const dx = player.x - ai.x;
    const dz = player.z - ai.z;
    const dist = Math.hypot(dx, dz);
    const toPlayerX = dist > 1e-5 ? dx / dist : -1;
    const toPlayerZ = dist > 1e-5 ? dz / dist : 0;

    if (behavior === 'block') {
      if (dist > 0.34) {
        input.moveX = toPlayerX;
        input.moveZ = toPlayerZ;
      }
      // Continuous guard (parryWindowTimer expires cleanly so heavy attacks test Guard Break)
      input.blockHeld = true;
      return input;
    }

    if (behavior === 'light_combos') {
      if (dist > 0.34) {
        input.moveX = toPlayerX;
        input.moveZ = toPlayerZ;
        return input;
      }
      this.lightTapCooldown = Math.max(0, this.lightTapCooldown - dt);
      if (this.dojoComboRemaining > 0) {
        if (this.lightTapCooldown <= 0) {
          input.lightPressed = true;
          this.dojoComboRemaining -= 1;
          this.lightTapCooldown = 0.16;
        }
        return input;
      }
      this.dojoAttackTimer -= dt;
      if (this.dojoAttackTimer <= 0 && ai.canAct() && ai.stamina >= 22) {
        input.lightPressed = true;
        this.dojoComboRemaining = 1; // 2-hit light combo chain
        this.lightTapCooldown = 0.16;
        this.dojoAttackTimer = 1.35;
      }
      return input;
    }

    // 'heavy_telegraphs': approaches into range and fires telegraphed heavy slams every ~1.45s
    if (dist > 0.36) {
      input.moveX = toPlayerX;
      input.moveZ = toPlayerZ;
      return input;
    }

    this.dojoAttackTimer -= dt;
    if (this.dojoAttackTimer <= 0 && ai.canAct() && ai.stamina >= 24) {
      input.heavyPressed = true;
      this.dojoAttackTimer = 1.45;
    }
    return input;
  }

  public think(
    ai: Fighter,
    player: Fighter,
    roundNumber: number,
    dt: number,
    stageMultiplier: number = 1.0,
  ): FighterInput {
    const input = createEmptyInput();
    const baseProfile = getAIRoundProfile(roundNumber);
    const bossBoost = ai.isBoss && ai.bossPhase === 2 ? 1.25 : 1.0;
    const paceScale = Math.max(0.75, Math.min(1.25, stageMultiplier * bossBoost));
    const profile: AIRoundProfile = {
      decisionMin: baseProfile.decisionMin / paceScale,
      decisionMax: baseProfile.decisionMax / paceScale,
      heavyWindup: baseProfile.heavyWindup,
      lightComboTarget: baseProfile.lightComboTarget,
      blockChance: Math.min(0.65, baseProfile.blockChance * paceScale),
      dashChance: Math.min(0.6, baseProfile.dashChance * paceScale),
      heavyChance: baseProfile.heavyChance,
      punishChance: Math.min(0.92, baseProfile.punishChance * paceScale),
    };

    this.intentTimer -= dt;
    this.lightTapCooldown = Math.max(0, this.lightTapCooldown - dt);

    const dx = player.x - ai.x;
    const dz = player.z - ai.z;
    const dist = Math.hypot(dx, dz);
    const toPlayerX = dist > 1e-5 ? dx / dist : -1;
    const toPlayerZ = dist > 1e-5 ? dz / dist : 0;
    const tangentX = -toPlayerZ * this.strafeDir;
    const tangentZ = toPlayerX * this.strafeDir;

    if (!player.isAttackState()) {
      this.reactedToAttack = false;
    }

    if (
      ai.canAct() &&
      dist < 0.56 &&
      (player.state === 'guard_broken' ||
        player.state === 'staggered' ||
        player.state === 'wall_splat' ||
        (player.state === 'heavy_attack' && player.isAttackInRecovery())) &&
      this.intent !== 'punish' &&
      this.rand() < profile.punishChance
    ) {
      this.intent = 'punish';
      this.intentTimer = 0.55;
      this.lightHitsQueued = profile.lightComboTarget;
    }

    if (
      ai.canAct() &&
      !this.reactedToAttack &&
      player.isAttackState() &&
      !player.isAttackInRecovery() &&
      dist < 0.48
    ) {
      this.reactedToAttack = true;
      if (this.rand() < profile.blockChance) {
        this.intent = 'block_react';
        this.intentTimer = this.randRange(0.28, 0.52);
        input.blockJustPressed = true;
        input.blockHeld = true;
        return input;
      }
    }

    if (
      ai.canAct() &&
      ai.special >= ai.maxSpecial &&
      dist < 0.62 &&
      this.intent !== 'attack_special' &&
      (roundNumber >= 2 || (ai.isBoss && ai.bossPhase === 2) || this.rand() < 0.55)
    ) {
      this.intent = 'attack_special';
      this.intentTimer = 0.4;
      input.specialPressed = true;
      return input;
    }

    if (this.intentTimer <= 0) {
      this.pickNextIntent(ai, player, profile, dist);
    }

    switch (this.intent) {
      case 'block_react': {
        input.blockHeld = true;
        input.moveX = tangentX * 0.35;
        input.moveZ = tangentZ * 0.35;
        break;
      }
      case 'circle': {
        const radial = dist > 0.50 ? 0.55 : dist < 0.30 ? -0.45 : 0;
        input.moveX = tangentX * 0.8 + toPlayerX * radial;
        input.moveZ = tangentZ * 0.8 + toPlayerZ * radial;
        if (dist > 0.58 && ai.stamina > 50 && this.rand() < profile.dashChance * dt * 2.4) {
          input.dashPressed = true;
          input.moveX = toPlayerX;
          input.moveZ = toPlayerZ;
        }
        break;
      }
      case 'approach': {
        input.moveX = toPlayerX + tangentX * 0.25;
        input.moveZ = toPlayerZ + tangentZ * 0.25;
        if (dist < 0.34) {
          if (this.rand() < profile.heavyChance && ai.stamina >= 30) {
            this.intent = 'attack_heavy';
            this.intentTimer = 0.5;
          } else {
            this.intent = 'attack_light';
            this.lightHitsQueued = Math.max(1, profile.lightComboTarget);
            this.intentTimer = 0.65;
          }
        }
        break;
      }
      case 'retreat': {
        input.moveX = -toPlayerX + tangentX * 0.45;
        input.moveZ = -toPlayerZ + tangentZ * 0.45;
        if (dist < 0.28 && ai.stamina > 45 && this.rand() < profile.dashChance * dt * 2.0) {
          input.dashPressed = true;
          input.moveX = -toPlayerX;
          input.moveZ = -toPlayerZ;
        }
        break;
      }
      case 'attack_light': {
        if (dist > 0.34) {
          input.moveX = toPlayerX;
          input.moveZ = toPlayerZ;
        } else if (this.lightHitsQueued > 0 && this.lightTapCooldown <= 0) {
          input.lightPressed = true;
          this.lightHitsQueued -= 1;
          this.lightTapCooldown = 0.14;
        } else if (this.lightHitsQueued === 0 && ai.canAct()) {
          this.intent = 'circle';
          this.intentTimer = this.randRange(profile.decisionMin, profile.decisionMax);
        }
        break;
      }
      case 'attack_heavy': {
        if (dist > 0.42) {
          input.moveX = toPlayerX;
          input.moveZ = toPlayerZ;
        } else if (ai.canAct()) {
          input.heavyPressed = true;
          this.intent = 'circle';
          this.intentTimer = this.randRange(profile.decisionMin, profile.decisionMax) + 0.35;
        }
        break;
      }
      case 'attack_special': {
        if (ai.special >= ai.maxSpecial && ai.canAct()) {
          input.specialPressed = true;
        }
        this.intent = 'circle';
        this.intentTimer = this.randRange(profile.decisionMin, profile.decisionMax);
        break;
      }
      case 'punish': {
        if (dist > 0.38) {
          input.moveX = toPlayerX;
          input.moveZ = toPlayerZ;
          if (dist > 0.46 && ai.stamina > 40) {
            input.dashPressed = true;
          }
        } else if (ai.canAct() && ai.stamina >= 28 && this.rand() < 0.55) {
          input.heavyPressed = true;
          this.intent = 'circle';
          this.intentTimer = this.randRange(profile.decisionMin, profile.decisionMax);
        } else if (this.lightHitsQueued > 0 && this.lightTapCooldown <= 0) {
          input.lightPressed = true;
          this.lightHitsQueued -= 1;
          this.lightTapCooldown = 0.13;
        } else {
          this.intent = 'circle';
          this.intentTimer = this.randRange(profile.decisionMin, profile.decisionMax);
        }
        break;
      }
    }

    const mLen = Math.hypot(input.moveX, input.moveZ);
    if (mLen > 1) {
      input.moveX /= mLen;
      input.moveZ /= mLen;
    }

    return input;
  }

  private pickNextIntent(
    ai: Fighter,
    player: Fighter,
    profile: AIRoundProfile,
    dist: number,
  ): void {
    if (this.rand() < 0.45) {
      this.strafeDir *= -1;
    }

    if (ai.stamina < 24) {
      this.intent = 'retreat';
      this.intentTimer = this.randRange(0.45, 0.78);
      return;
    }

    if (dist > 0.48) {
      this.intent = 'approach';
      this.intentTimer = this.randRange(0.45, 0.85);
      return;
    }

    const roll = this.rand();
    if (player.state === 'block' && roll < 0.65 && ai.stamina >= 28) {
      this.intent = 'attack_heavy';
      this.intentTimer = 0.45;
      return;
    }

    if (roll < 0.34) {
      this.intent = 'circle';
      this.intentTimer = this.randRange(profile.decisionMin, profile.decisionMax);
    } else if (roll < 0.34 + profile.heavyChance) {
      this.intent = 'attack_heavy';
      this.intentTimer = 0.50;
    } else if (roll < 0.86) {
      this.intent = 'attack_light';
      this.lightHitsQueued = Math.max(1, 1 + Math.floor(this.rand() * profile.lightComboTarget));
      this.intentTimer = 0.65;
    } else {
      this.intent = 'retreat';
      this.intentTimer = this.randRange(0.32, 0.58);
    }
  }
}
