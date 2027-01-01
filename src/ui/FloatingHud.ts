import * as THREE from 'three';
import { ARENA_RADIUS, ROUNDS_TO_WIN } from '../game/types';
import type {
  ClashState,
  DojoStats,
  GameMode,
  HudInputTelemetry,
  MatchPhase,
  RoundBannerState,
} from '../game/types';
import type { MonsterConfig, MonsterKey } from '../game/roster';
import type { Fighter } from '../game/Fighter';

export interface FloatingHudContext {
  playerConfig: MonsterConfig;
  aiConfig: MonsterConfig;
  mode: GameMode;
  arcadeStage: number;
  dojoStats: DojoStats;
  placementActive: boolean;
  placementScale: number;
  placementHitLocked: boolean;
  hudInputTelemetry?: HudInputTelemetry;
  arenaThemeName?: string;
  survivalWave?: number;
  activePerkCount?: number;
  clash?: ClashState;
  effectiveRadius?: number;
  isVersus?: boolean;
  isExhibition?: boolean;
}

export class FloatingHud {
  public readonly mesh: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture;
  private portraitResolver: ((key: MonsterKey) => CanvasImageSource | null) | null = null;

  private playerHpTrail = 100;
  private aiHpTrail = 100;
  private drawCooldown = 0;
  private elapsed = 0;
  private lastHash = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 256;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;

    const geo = new THREE.PlaneGeometry(1.12, 0.28);
    const mat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.set(0, 0.54, -0.68);
    this.mesh.rotation.x = 0.08;
  }

  public setPortraitResolver(resolver: (key: MonsterKey) => CanvasImageSource | null): void {
    this.portraitResolver = resolver;
    this.lastHash = '';
  }

  public invalidate(): void {
    this.lastHash = '';
  }

  public resetTrails(playerMaxHp: number = 100, aiMaxHp: number = 100): void {
    this.playerHpTrail = playerMaxHp;
    this.aiHpTrail = aiMaxHp;
    this.lastHash = '';
  }

  public update(
    dt: number,
    player: Fighter,
    ai: Fighter,
    roundNumber: number,
    roundTimeLeft: number,
    phase: MatchPhase,
    banner: RoundBannerState | null,
    context: FloatingHudContext,
  ): void {
    this.elapsed += dt;

    if (this.playerHpTrail > player.hp) {
      this.playerHpTrail = Math.max(player.hp, this.playerHpTrail - dt * 36);
    } else {
      this.playerHpTrail = player.hp;
    }

    if (this.aiHpTrail > ai.hp) {
      this.aiHpTrail = Math.max(ai.hp, this.aiHpTrail - dt * 36);
    } else {
      this.aiHpTrail = ai.hp;
    }

    this.drawCooldown -= dt;
    const pulseTick =
      player.special >= player.maxSpecial ||
      ai.special >= ai.maxSpecial ||
      player.overdriveActive ||
      ai.overdriveActive ||
      context.clash?.active
        ? Math.floor(this.elapsed * 8)
        : 0;

    const effR = context.effectiveRadius ?? ARENA_RADIUS;
    const suddenDeath = effR < ARENA_RADIUS - 0.02;

    const hash = [
      context.playerConfig.key,
      context.aiConfig.key,
      context.mode,
      context.arcadeStage,
      context.survivalWave ?? 1,
      context.activePerkCount ?? 0,
      context.arenaThemeName ?? '',
      context.isVersus ? 1 : 0,
      context.isExhibition ? 1 : 0,
      suddenDeath ? 1 : 0,
      context.clash?.active ? `C${context.clash.balance.toFixed(2)}` : '',
      context.placementActive ? 1 : 0,
      context.placementScale.toFixed(1),
      context.placementHitLocked ? 1 : 0,
      context.dojoStats.parryStreak,
      context.dojoStats.maxCombo,
      context.dojoStats.lastTiming ?? '',
      Math.round(player.hp),
      Math.round(this.playerHpTrail),
      Math.round(player.stamina),
      Math.round(player.special),
      player.roundsWon,
      player.comboCount,
      player.overdriveActive ? 1 : 0,
      Math.round(ai.hp),
      Math.round(this.aiHpTrail),
      Math.round(ai.stamina),
      Math.round(ai.special),
      ai.roundsWon,
      ai.comboCount,
      ai.overdriveActive ? 1 : 0,
      ai.isBoss ? `${Math.round(ai.bossArmor)}/${ai.bossPhase}` : '',
      roundNumber,
      Math.ceil(roundTimeLeft),
      phase,
      banner?.text ?? '',
      context.hudInputTelemetry?.enabled ? 1 : 0,
      context.hudInputTelemetry?.connected ? 1 : 0,
      context.hudInputTelemetry ? context.hudInputTelemetry.stickX.toFixed(1) : '',
      context.hudInputTelemetry ? context.hudInputTelemetry.stickY.toFixed(1) : '',
      context.hudInputTelemetry ? context.hudInputTelemetry.activeLabels.join(',') : '',
      pulseTick,
    ].join('|');

    if (hash === this.lastHash) {
      return;
    }

    if (
      this.drawCooldown > 0 &&
      phase === 'fighting' &&
      Math.abs(player.hp - this.playerHpTrail) > 0.5 &&
      !context.clash?.active
    ) {
      return;
    }

    this.lastHash = hash;
    this.drawCooldown = 0.032;
    this.render(player, ai, roundNumber, roundTimeLeft, phase, banner, context);
  }

  private render(
    player: Fighter,
    ai: Fighter,
    roundNumber: number,
    roundTimeLeft: number,
    phase: MatchPhase,
    banner: RoundBannerState | null,
    context: FloatingHudContext,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    const cx = w / 2;

    this.drawBracketFrame(ctx, 18, 22, 412, 118, context.playerConfig.palette.hudPrimaryCss, 'left');
    this.drawBracketFrame(ctx, w - 430, 22, 412, 118, context.aiConfig.palette.hudPrimaryCss, 'right');

    const effR = context.effectiveRadius ?? ARENA_RADIUS;
    const suddenDeath = effR < ARENA_RADIUS - 0.02 && phase === 'fighting';

    // Center mode / round / timer module
    ctx.fillStyle = suddenDeath ? 'rgba(120, 24, 38, 0.42)' : 'rgba(20, 68, 92, 0.34)';
    ctx.strokeStyle = suddenDeath ? '#ff5268' : 'rgba(200, 250, 255, 0.85)';
    ctx.lineWidth = suddenDeath ? 3.5 : 2.5;
    this.roundRect(ctx, cx - 76, 16, 152, 112, 18);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = suddenDeath ? '#ffb3bd' : '#d4faff';
    ctx.font = '700 15px "Orbitron", "Segoe UI", sans-serif';

    const headerLabel = suddenDeath
      ? 'SUDDEN DEATH'
      : context.mode === 'training'
        ? 'PRACTICE'
        : context.mode === 'survival'
          ? `SURV W${context.survivalWave ?? 1}`
          : context.mode === 'boss'
            ? `APEX BOSS`
            : context.mode === 'versus'
              ? `2P VS · R${Math.min(3, roundNumber)}`
              : context.mode === 'exhibition'
                ? 'AI VS AI'
                : context.mode === 'arcade'
                  ? context.arcadeStage >= 4
                    ? 'STG 4 · BOSS'
                    : `STG ${context.arcadeStage}/4 · R${Math.min(3, roundNumber)}`
                  : `ROUND ${Math.min(3, roundNumber)}/3`;
    ctx.fillText(headerLabel, cx, 40);

    if (context.mode === 'training') {
      ctx.fillStyle = '#84ffcf';
      ctx.shadowColor = '#28ff9c';
      ctx.shadowBlur = 14;
      ctx.font = '800 50px "Orbitron", "Segoe UI", sans-serif';
      ctx.fillText('∞', cx, 86);
    } else {
      const timeVal = Math.max(0, Math.ceil(roundTimeLeft));
      ctx.fillStyle = suddenDeath || (timeVal <= 10 && phase === 'fighting') ? '#ffd147' : '#ffffff';
      ctx.shadowColor = suddenDeath || timeVal <= 10 ? '#ff455c' : context.playerConfig.palette.hudPrimaryCss;
      ctx.shadowBlur = 14;
      ctx.font = '800 54px "Orbitron", "Segoe UI", sans-serif';
      ctx.fillText(String(timeVal).padStart(2, '0'), cx, 86);
    }
    ctx.shadowBlur = 0;

    const p1Name = context.isVersus
      ? `${context.playerConfig.name} (P1)`
      : context.isExhibition
        ? `${context.playerConfig.name} (AI)`
        : context.playerConfig.name;
    const p2Name = context.isVersus
      ? `${context.aiConfig.name} (P2)`
      : context.isExhibition
        ? `${context.aiConfig.name} (AI)`
        : context.aiConfig.name;

    // Left Fighter Panel (with 68x68 outer-left portrait)
    this.drawFighterPanel(
      ctx,
      110,
      30,
      context.playerConfig.key,
      player,
      this.playerHpTrail,
      p1Name,
      context.playerConfig.palette.hudPrimaryCss,
      context.playerConfig.palette.hudSecondaryCss,
      false,
      context.mode !== 'training' && context.mode !== 'survival' && context.mode !== 'boss',
    );

    // Right Fighter Panel (with 68x68 outer-right portrait)
    this.drawFighterPanel(
      ctx,
      610,
      w - 30 - 68,
      context.aiConfig.key,
      ai,
      this.aiHpTrail,
      p2Name,
      context.aiConfig.palette.hudPrimaryCss,
      context.aiConfig.palette.hudSecondaryCss,
      true,
      context.mode !== 'training' && context.mode !== 'survival' && context.mode !== 'boss',
    );

    // Boss Core Armor bar & Phase 2 badge right under AI panel
    if (ai.isBoss) {
      const ax = 610;
      const aw = 304;
      const barY = 148;
      if (ai.bossArmor > 0 && ai.bossMaxArmor > 0) {
        const pct = Math.max(0, Math.min(1, ai.bossArmor / ai.bossMaxArmor));
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        this.roundRect(ctx, ax, barY, aw, 12, 4);
        ctx.fill();
        ctx.fillStyle = '#ffe44d';
        this.roundRect(ctx, ax + aw * (1 - pct), barY, aw * pct, 12, 4);
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.fillStyle = '#fff5b5';
        ctx.font = '800 11px "Orbitron", "Segoe UI", sans-serif';
        ctx.fillText(`CORE ARMOR ${Math.round(ai.bossArmor)}`, ax + 6, barY + 6.5);
      } else if (ai.bossPhase === 2) {
        this.drawSmallTag(ctx, ax + aw / 2, 168, 'PHASE 2 ENRAGE', '#ff5ce6', 180);
      }
    }

    // Placement Mode overlay strip replaces lower banners when active
    if (context.placementActive) {
      const lockText = context.placementHitLocked ? 'SURFACE LOCKED' : 'FREE PLACE';
      const text = `PLACE · ${context.placementScale.toFixed(1)}× · ${lockText}`;
      this.drawCenterBanner(ctx, cx, 198, text, '#28ff9c');
      ctx.restore();
      this.texture.needsUpdate = true;
      return;
    }

    // Spark Clash Tug-of-War Meter
    if (context.clash?.active) {
      const barW = 540;
      const barH = 30;
      const bx = cx - barW / 2;
      const by = 186;
      ctx.fillStyle = 'rgba(18, 48, 72, 0.62)';
      ctx.strokeStyle = '#ffe44d';
      ctx.lineWidth = 3;
      this.roundRect(ctx, bx, by, barW, barH, 10);
      ctx.fill();
      ctx.stroke();

      const split = Math.max(0.08, Math.min(0.92, 0.5 + context.clash.balance * 0.45));
      const p1W = Math.round(barW * split);
      ctx.fillStyle = '#00f5ff';
      this.roundRect(ctx, bx + 3, by + 3, Math.max(8, p1W - 3), barH - 6, 7);
      ctx.fill();
      ctx.fillStyle = '#ff4b66';
      this.roundRect(ctx, bx + p1W, by + 3, Math.max(8, barW - p1W - 3), barH - 6, 7);
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.font = '900 18px "Orbitron", "Segoe UI", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#ffe44d';
      ctx.shadowBlur = 12;
      ctx.fillText('CLASH! TAP FAST!', cx, by + barH / 2 + 1);
      ctx.shadowBlur = 0;

      ctx.restore();
      this.texture.needsUpdate = true;
      return;
    }

    // Overdrive indicator pills under fighter panels
    const activeBannerText = banner?.text ?? '';
    const bannerWide = activeBannerText.length >= 10;

    if (!bannerWide) {
      if (player.comboCount >= 2) {
        this.drawComboBadge(ctx, 210, 170, player.comboCount, context.playerConfig.palette.hudPrimaryCss);
      } else if (player.overdriveActive) {
        this.drawSmallTag(ctx, 130, 168, 'OVERDRIVE +15%', '#ffe44d');
      } else if (context.mode === 'survival' && (context.activePerkCount ?? 0) > 0) {
        this.drawSmallTag(ctx, 118, 168, `${context.activePerkCount} PERK${context.activePerkCount === 1 ? '' : 'S'}`, '#84ffcf', 150);
      }

      if (ai.comboCount >= 2) {
        this.drawComboBadge(ctx, w - 210, 170, ai.comboCount, context.aiConfig.palette.hudPrimaryCss);
      } else if (ai.overdriveActive && !ai.isBoss) {
        this.drawSmallTag(ctx, w - 130, 168, 'OVERDRIVE +15%', '#ff8c2e');
      }
    }

    // Lower band: live 3D input telemetry (if enabled), Practice stats, or status banner
    if (context.hudInputTelemetry?.enabled && !bannerWide) {
      const tel = context.hudInputTelemetry;
      const btns = tel.activeLabels.length > 0 ? tel.activeLabels.join(' · ') : 'IDLE';
      const padPrefix = tel.connected ? 'PAD' : 'KEY';
      const line = `${padPrefix}  L(${tel.stickX.toFixed(1)}, ${tel.stickY.toFixed(1)})  ·  ${btns}`;
      this.drawSmallTag(ctx, cx, 226, line, '#00f5ff', 680);
    } else if (context.mode === 'training' && !activeBannerText) {
      const timing = context.dojoStats.lastTiming
        ? context.dojoStats.lastTiming.toUpperCase()
        : '—';
      const statsStr = `PARRY ${context.dojoStats.parryStreak}   ·   MAX COMBO ${context.dojoStats.maxCombo}   ·   TIMING: ${timing}`;
      this.drawSmallTag(ctx, cx, 226, statsStr, '#84ffcf', 610);
    } else if (banner && banner.text) {
      this.drawCenterBanner(ctx, cx, 199, banner.text, banner.color);
    }

    ctx.restore();
    this.texture.needsUpdate = true;
  }

  private drawCenterBanner(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    text: string,
    color: string,
  ): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 44px "Orbitron", "Segoe UI", sans-serif';

    const textW = Math.min(this.canvas.width - 100, ctx.measureText(text).width + 64);
    ctx.fillStyle = 'rgba(18, 48, 72, 0.44)';
    this.roundRect(ctx, cx - textW / 2, cy - 31, textW, 62, 14);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    this.roundRect(ctx, cx - textW / 2, cy - 31, textW, 62, 14);
    ctx.stroke();

    ctx.shadowColor = color;
    ctx.shadowBlur = 20;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, cx, cy + 1);
    ctx.restore();
  }

  private drawSmallTag(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    text: string,
    color: string,
    minWidth: number = 190,
  ): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 18px "Orbitron", "Segoe UI", sans-serif';
    const w = Math.max(minWidth, ctx.measureText(text).width + 36);
    ctx.fillStyle = 'rgba(20, 56, 80, 0.44)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    this.roundRect(ctx, cx - w / 2, cy - 18, w, 36, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, cx, cy + 1);
    ctx.restore();
  }

  private drawBracketFrame(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    accent: string,
    side: 'left' | 'right',
  ): void {
    ctx.fillStyle = side === 'left' ? 'rgba(0, 120, 165, 0.24)' : 'rgba(165, 32, 58, 0.24)';
    this.roundRect(ctx, x, y, w, h, 14);
    ctx.fill();

    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (side === 'left') {
      ctx.moveTo(x + 26, y);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x, y + h - 6);
      ctx.lineTo(x + 6, y + h);
      ctx.lineTo(x + w - 16, y + h);
    } else {
      ctx.moveTo(x + w - 26, y);
      ctx.lineTo(x + w - 6, y);
      ctx.lineTo(x + w, y + 6);
      ctx.lineTo(x + w, y + h - 6);
      ctx.lineTo(x + w - 6, y + h);
      ctx.lineTo(x + 16, y + h);
    }
    ctx.stroke();
  }

  private drawFighterPanel(
    ctx: CanvasRenderingContext2D,
    x: number,
    portraitX: number,
    monsterKey: MonsterKey,
    fighter: Fighter,
    hpTrail: number,
    name: string,
    primaryColor: string,
    secondaryColor: string,
    mirrored: boolean,
    showRoundDiamonds: boolean,
  ): void {
    const barW = 304;

    // Beveled glowing 68x68 fighter portrait frame
    const pSize = 68;
    const pY = 47;
    ctx.save();
    this.roundRect(ctx, portraitX, pY, pSize, pSize, 10);
    ctx.fillStyle = 'rgba(14, 48, 72, 0.72)';
    ctx.fill();
    ctx.clip();
    const portraitSrc = this.portraitResolver?.(monsterKey) ?? null;
    if (portraitSrc) {
      if (mirrored) {
        ctx.translate(portraitX + pSize, pY);
        ctx.scale(-1, 1);
        ctx.drawImage(portraitSrc, 0, 0, pSize, pSize);
      } else {
        ctx.drawImage(portraitSrc, portraitX, pY, pSize, pSize);
      }
    }
    ctx.restore();
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, portraitX, pY, pSize, pSize, 10);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.font = '800 18px "Orbitron", "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = primaryColor;
    ctx.shadowBlur = 10;
    ctx.textAlign = mirrored ? 'right' : 'left';
    ctx.fillText(name, mirrored ? x + barW : x, 44);
    ctx.shadowBlur = 0;

    if (showRoundDiamonds) {
      for (let i = 0; i < ROUNDS_TO_WIN; i += 1) {
        const won = i < fighter.roundsWon;
        const dx = mirrored ? x + 16 + i * 28 : x + barW - 16 - i * 28;
        const dy = 44;
        ctx.save();
        ctx.translate(dx, dy);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = won ? '#ffe44d' : 'rgba(255, 255, 255, 0.22)';
        ctx.strokeStyle = won ? '#ffffff' : primaryColor;
        ctx.lineWidth = 2;
        ctx.fillRect(-7, -7, 14, 14);
        ctx.strokeRect(-7, -7, 14, 14);
        ctx.restore();
      }
    }

    const hpY = 62;
    const hpH = 26;
    const hpPct = Math.max(0, Math.min(1, fighter.hp / fighter.maxHp));
    const trailPct = Math.max(hpPct, Math.min(1, hpTrail / fighter.maxHp));

    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    this.roundRect(ctx, x, hpY, barW, hpH, 6);
    ctx.fill();

    const trailW = barW * trailPct;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    this.roundRect(ctx, mirrored ? x + (barW - trailW) : x, hpY, trailW, hpH, 6);
    ctx.fill();

    const fillW = barW * hpPct;
    const hpGrad = ctx.createLinearGradient(x, 0, x + barW, 0);
    if (fighter.overdriveActive && Math.sin(this.elapsed * 16) > 0) {
      hpGrad.addColorStop(0, '#ffe44d');
      hpGrad.addColorStop(1, '#ffffff');
    } else if (mirrored) {
      hpGrad.addColorStop(0, secondaryColor);
      hpGrad.addColorStop(1, primaryColor);
    } else {
      hpGrad.addColorStop(0, primaryColor);
      hpGrad.addColorStop(1, '#ffffff');
    }
    ctx.fillStyle = hpGrad;
    if (fillW > 2) {
      this.roundRect(ctx, mirrored ? x + (barW - fillW) : x, hpY, fillW, hpH, 6);
      ctx.fill();
    }

    ctx.fillStyle = '#0c2836';
    ctx.font = '800 15px "Orbitron", "Segoe UI", sans-serif';
    ctx.textAlign = mirrored ? 'left' : 'right';
    ctx.fillText(`${Math.ceil(fighter.hp)}`, mirrored ? x + 10 : x + barW - 10, hpY + hpH / 2 + 1);

    const stamY = 96;
    const stamH = 12;
    const stamPct = Math.max(0, Math.min(1, fighter.stamina / fighter.maxStamina));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    this.roundRect(ctx, x, stamY, barW, stamH, 4);
    ctx.fill();
    const stamW = barW * stamPct;
    ctx.fillStyle = fighter.state === 'guard_broken' ? '#ff6464' : '#7ef9b8';
    if (stamW > 2) {
      this.roundRect(ctx, mirrored ? x + (barW - stamW) : x, stamY, stamW, stamH, 4);
      ctx.fill();
    }

    const spY = 114;
    const spH = 14;
    const spPct = Math.max(0, Math.min(1, fighter.special / fighter.maxSpecial));
    const ready = fighter.special >= fighter.maxSpecial;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    this.roundRect(ctx, x, spY, barW, spH, 4);
    ctx.fill();
    const spW = barW * spPct;
    if (spW > 2) {
      ctx.fillStyle =
        ready && Math.sin(this.elapsed * 14) > 0 ? '#ffffff' : ready ? '#ffe44d' : '#ffcf48';
      this.roundRect(ctx, mirrored ? x + (barW - spW) : x, spY, spW, spH, 4);
      ctx.fill();
    }
    if (ready) {
      ctx.fillStyle = '#0c2836';
      ctx.font = '800 11px "Orbitron", "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('SPECIAL READY!', x + barW / 2, spY + spH / 2 + 0.5);
    }
  }

  private drawComboBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    count: number,
    color: string,
  ): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(20, 56, 80, 0.42)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, cx - 108, cy - 22, 216, 44, 10);
    ctx.fill();
    ctx.stroke();

    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 22px "Orbitron", "Segoe UI", sans-serif';
    ctx.fillText(`${count} HIT COMBO!`, cx, cy + 1);
    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }
}
