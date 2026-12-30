import * as THREE from 'three';
import { ROUNDS_TO_WIN } from '../game/types';
import type { MatchPhase, RoundBannerState } from '../game/types';
import type { Fighter } from '../game/Fighter';

export class FloatingHud {
  public readonly mesh: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture;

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
    // Anchored just above the back edge of the arena so center view stays uncluttered
    this.mesh.position.set(0, 0.54, -0.68);
    this.mesh.rotation.x = 0.08;
  }

  public resetTrails(): void {
    this.playerHpTrail = 100;
    this.aiHpTrail = 100;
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
  ): void {
    this.elapsed += dt;

    // Smooth delayed white damage-trail bar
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
    const specialPulse =
      player.special >= player.maxSpecial || ai.special >= ai.maxSpecial
        ? Math.floor(this.elapsed * 8)
        : 0;
    const hash = [
      Math.round(player.hp),
      Math.round(this.playerHpTrail),
      Math.round(player.stamina),
      Math.round(player.special),
      player.roundsWon,
      player.comboCount,
      Math.round(ai.hp),
      Math.round(this.aiHpTrail),
      Math.round(ai.stamina),
      Math.round(ai.special),
      ai.roundsWon,
      ai.comboCount,
      roundNumber,
      Math.ceil(roundTimeLeft),
      phase,
      banner?.text ?? '',
      specialPulse,
    ].join('|');

    if (hash === this.lastHash && this.drawCooldown > 0) {
      return;
    }
    if (hash === this.lastHash) {
      return;
    }

    // Throttle to ~30Hz on steady animation frames, force immediately on major changes
    if (this.drawCooldown > 0 && phase === 'fighting' && Math.abs(player.hp - this.playerHpTrail) > 0.5) {
      return;
    }

    this.lastHash = hash;
    this.drawCooldown = 0.032;
    this.render(player, ai, roundNumber, roundTimeLeft, phase, banner);
  }

  private render(
    player: Fighter,
    ai: Fighter,
    roundNumber: number,
    roundTimeLeft: number,
    phase: MatchPhase,
    banner: RoundBannerState | null,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle luminous holographic header frame — NO opaque black panel fill
    ctx.save();
    this.drawBracketFrame(ctx, 18, 22, 412, 118, '#00f5ff', 'left');
    this.drawBracketFrame(ctx, w - 430, 22, 412, 118, '#ff4d6a', 'right');

    // Center round badge & countdown timer
    const cx = w / 2;
    ctx.fillStyle = 'rgba(20, 68, 92, 0.32)';
    ctx.strokeStyle = 'rgba(200, 250, 255, 0.85)';
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, cx - 72, 16, 144, 112, 18);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#c8f8ff';
    ctx.font = '700 18px "Orbitron", "Segoe UI", sans-serif';
    ctx.fillText(`ROUND ${Math.min(3, roundNumber)}/3`, cx, 40);

    const timeVal = Math.max(0, Math.ceil(roundTimeLeft));
    ctx.fillStyle = timeVal <= 10 && phase === 'fighting' ? '#ffd147' : '#ffffff';
    ctx.shadowColor = timeVal <= 10 ? '#ff9d00' : '#00f5ff';
    ctx.shadowBlur = 14;
    ctx.font = '800 54px "Orbitron", "Segoe UI", sans-serif';
    ctx.fillText(String(timeVal).padStart(2, '0'), cx, 86);
    ctx.shadowBlur = 0;

    // Left Fighter: VOLT-LYNX (Player)
    this.drawFighterPanel(
      ctx,
      36,
      player,
      this.playerHpTrail,
      'VOLT-LYNX',
      '#00f5ff',
      '#48b8ff',
      false,
    );

    // Right Fighter: MAGMA-REX (AI)
    this.drawFighterPanel(
      ctx,
      w - 36 - 376,
      ai,
      this.aiHpTrail,
      'MAGMA-REX',
      '#ff3e5a',
      '#ff8c2e',
      true,
    );

    // Combo Counter badges anchored under respective fighter bars (yield when wide banner shows)
    const bannerWide = Boolean(banner && banner.text && banner.text.length >= 10);
    if (!bannerWide) {
      if (player.comboCount >= 2) {
        this.drawComboBadge(ctx, 210, 178, player.comboCount, '#00f5ff');
      }
      if (ai.comboCount >= 2) {
        this.drawComboBadge(ctx, w - 210, 178, ai.comboCount, '#ff6848');
      }
    }

    // Dynamic high-contrast center status banner (ROUND 1 / FIGHT! / K.O.! / VICTORY!)
    if (banner && banner.text) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 48px "Orbitron", "Segoe UI", sans-serif';

      // Crisp translucent luminous halo strip so text stays sharp over bright rooms
      const textW = Math.min(w - 140, ctx.measureText(banner.text).width + 64);
      ctx.fillStyle = 'rgba(18, 48, 72, 0.42)';
      this.roundRect(ctx, cx - textW / 2, 166, textW, 64, 14);
      ctx.fill();

      ctx.strokeStyle = banner.color;
      ctx.lineWidth = 3;
      this.roundRect(ctx, cx - textW / 2, 166, textW, 64, 14);
      ctx.stroke();

      ctx.shadowColor = banner.color;
      ctx.shadowBlur = 20;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(banner.text, cx, 199);
      ctx.restore();
    }

    ctx.restore();
    this.texture.needsUpdate = true;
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
    // Semi-transparent glass-blue tint keeps text legible on real bright walls without rendering black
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
    fighter: Fighter,
    hpTrail: number,
    name: string,
    primaryColor: string,
    secondaryColor: string,
    mirrored: boolean,
  ): void {
    const barW = 376;

    // Name & round win diamonds
    ctx.textBaseline = 'middle';
    ctx.font = '800 22px "Orbitron", "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = primaryColor;
    ctx.shadowBlur = 10;
    ctx.textAlign = mirrored ? 'right' : 'left';
    ctx.fillText(name, mirrored ? x + barW : x, 44);
    ctx.shadowBlur = 0;

    // Round win diamonds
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

    // 1. Health Bar with delayed white damage trail
    const hpY = 62;
    const hpH = 26;
    const hpPct = Math.max(0, Math.min(1, fighter.hp / fighter.maxHp));
    const trailPct = Math.max(hpPct, Math.min(1, hpTrail / fighter.maxHp));

    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    this.roundRect(ctx, x, hpY, barW, hpH, 6);
    ctx.fill();

    // Trail fill
    const trailW = barW * trailPct;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    this.roundRect(ctx, mirrored ? x + (barW - trailW) : x, hpY, trailW, hpH, 6);
    ctx.fill();

    // HP fill
    const fillW = barW * hpPct;
    const hpGrad = ctx.createLinearGradient(x, 0, x + barW, 0);
    if (mirrored) {
      hpGrad.addColorStop(0, secondaryColor);
      hpGrad.addColorStop(1, primaryColor);
    } else {
      hpGrad.addColorStop(0, primaryColor);
      hpGrad.addColorStop(1, '#84fff9');
    }
    ctx.fillStyle = hpGrad;
    if (fillW > 2) {
      this.roundRect(ctx, mirrored ? x + (barW - fillW) : x, hpY, fillW, hpH, 6);
      ctx.fill();
    }

    // Numeric HP readout
    ctx.fillStyle = '#0c2836';
    ctx.font = '800 15px "Orbitron", "Segoe UI", sans-serif';
    ctx.textAlign = mirrored ? 'left' : 'right';
    ctx.fillText(`${Math.ceil(fighter.hp)}`, mirrored ? x + 10 : x + barW - 10, hpY + hpH / 2 + 1);

    // 2. Stamina Bar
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

    // 3. Special Meter Bar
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
