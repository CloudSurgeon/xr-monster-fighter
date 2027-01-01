import * as THREE from 'three';
import type { SurvivalPerkDef, SurvivalPerkKey } from '../game/progression';

export interface PauseMenu3DItem {
  readonly id: string;
  readonly label: string;
  readonly value?: string;
}

export class HolographicMenu3D {
  public readonly mesh: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture;
  private readonly mat: THREE.MeshBasicMaterial;
  private perkIconResolver: ((key: SurvivalPerkKey) => CanvasImageSource | null) | null = null;
  private elapsed = 0;

  private mode: 'hidden' | 'pause' | 'perks' = 'hidden';
  private pauseTitle = 'PAUSED';
  private pauseItems: readonly PauseMenu3DItem[] = [];
  private perks: readonly SurvivalPerkDef[] = [];
  private waveNumber = 1;
  private selectedIndex = 0;
  private debugLine = '';
  private lastSig = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 512;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;

    const geo = new THREE.PlaneGeometry(0.96, 0.48);
    this.mat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.set(0, 0.36, 0.14);
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
  }

  public setPerkIconResolver(resolver: (key: SurvivalPerkKey) => CanvasImageSource | null): void {
    this.perkIconResolver = resolver;
    this.lastSig = '';
  }

  public setDebugLine(line: string): void {
    if (line === this.debugLine) return;
    this.debugLine = line;
    if (this.mode === 'pause') {
      this.lastSig = '';
      this.renderPause();
    }
  }

  public invalidate(): void {
    this.lastSig = '';
    if (this.mode === 'perks') {
      this.renderPerks();
    } else if (this.mode === 'pause') {
      this.renderPause();
    }
  }

  public hide(): void {
    this.mode = 'hidden';
    this.mesh.visible = false;
    this.lastSig = '';
  }

  public showPause(
    items: readonly PauseMenu3DItem[],
    selectedIndex: number,
    title: string = 'ARENA PAUSED',
  ): void {
    this.mode = 'pause';
    this.pauseTitle = title;
    this.pauseItems = items;
    this.selectedIndex = selectedIndex;
    this.mesh.visible = true;
    const sig = `P|${title}|${selectedIndex}|${items.map((i) => `${i.id}:${i.value ?? ''}`).join(',')}|${this.debugLine}`;
    if (sig !== this.lastSig) {
      this.lastSig = sig;
      this.renderPause();
    }
  }

  public showPerkDraft(
    perks: readonly SurvivalPerkDef[],
    selectedIndex: number,
    waveCleared: number,
  ): void {
    this.mode = 'perks';
    this.perks = perks;
    this.selectedIndex = selectedIndex;
    this.waveNumber = waveCleared;
    this.mesh.visible = true;
    const sig = `K|${waveCleared}|${selectedIndex}|${perks.map((p) => p.key).join(',')}`;
    if (sig !== this.lastSig) {
      this.lastSig = sig;
      this.renderPerks();
    }
  }

  public update(dt: number): void {
    if (this.mode === 'hidden') return;
    this.elapsed += dt;
    this.mesh.position.y = 0.36 + Math.sin(this.elapsed * 2.4) * 0.009;
    this.mat.opacity = 0.92 + Math.sin(this.elapsed * 4.2) * 0.04;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.texture.dispose();
  }

  private renderPause(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Rich translucent holo-glass card (bright blue-teal, no black fills for Micro-OLED clarity)
    ctx.fillStyle = 'rgba(12, 62, 92, 0.84)';
    ctx.strokeStyle = 'rgba(0, 245, 255, 0.96)';
    ctx.lineWidth = 4;
    this.roundRect(ctx, 168, 16, w - 336, h - 32, 22);
    ctx.fill();
    ctx.stroke();

    // Header
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 32px "Orbitron", "Segoe UI", sans-serif';
    ctx.shadowColor = '#00f5ff';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.pauseTitle, w / 2, 58);
    ctx.shadowBlur = 0;

    // Items (dynamic spacing so 6–7 items fit cleanly above the footer hint & debug telemetry pill)
    const count = Math.max(1, this.pauseItems.length);
    const startY = 96;
    const bottomReserve = this.debugLine ? 92 : 68;
    const gap = count >= 7 ? 6 : 8;
    const availH = h - bottomReserve - startY;
    const rowH = Math.min(46, Math.floor((availH - (count - 1) * gap) / count));
    const boxW = w - 440;
    const boxX = 220;
    const selectedFontSize = count >= 7 ? 19 : 22;
    const normalFontSize = count >= 7 ? 17 : 20;

    for (let i = 0; i < this.pauseItems.length; i += 1) {
      const item = this.pauseItems[i];
      const y = startY + i * (rowH + gap);
      const selected = i === this.selectedIndex;

      ctx.fillStyle = selected ? 'rgba(0, 245, 255, 0.46)' : 'rgba(255, 255, 255, 0.16)';
      ctx.strokeStyle = selected ? '#ffffff' : 'rgba(140, 245, 255, 0.48)';
      ctx.lineWidth = selected ? 3.5 : 2;
      this.roundRect(ctx, boxX, y, boxW, rowH, 12);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = item.value ? 'left' : 'center';
      ctx.font = selected
        ? `800 ${selectedFontSize}px "Orbitron", "Segoe UI", sans-serif`
        : `700 ${normalFontSize}px "Orbitron", "Segoe UI", sans-serif`;
      ctx.fillStyle = '#ffffff';
      const labelText = selected ? `▸ ${item.label}` : item.label;
      ctx.fillText(labelText, item.value ? boxX + 26 : w / 2, y + rowH / 2 + 1);

      if (item.value) {
        ctx.textAlign = 'right';
        ctx.fillStyle = selected ? '#ffe44d' : '#9cf8ff';
        ctx.fillText(item.value, boxX + boxW - 24, y + rowH / 2 + 1);
      }
    }

    // Footer controller hint
    ctx.textAlign = 'center';
    ctx.font = '700 15px "Space Grotesk", "Segoe UI", sans-serif';
    ctx.fillStyle = '#d4faff';
    ctx.fillText(
      'Stick / D-Pad Select  ·  A / Enter Confirm  ·  B / Start / Esc Resume',
      w / 2,
      this.debugLine ? h - 68 : h - 42,
    );

    if (this.debugLine) {
      ctx.fillStyle = 'rgba(0, 245, 255, 0.16)';
      ctx.strokeStyle = 'rgba(0, 245, 255, 0.55)';
      ctx.lineWidth = 1.5;
      this.roundRect(ctx, 192, h - 50, w - 384, 24, 7);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '700 13px "Space Grotesk", monospace';
      ctx.fillStyle = '#ffe44d';
      ctx.fillText(this.debugLine.slice(0, 86), w / 2, h - 37);
    }

    this.texture.needsUpdate = true;
  }

  private renderPerks(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Header pill
    ctx.fillStyle = 'rgba(14, 68, 96, 0.86)';
    ctx.strokeStyle = '#ffe44d';
    ctx.lineWidth = 3.5;
    this.roundRect(ctx, 130, 18, w - 260, 74, 16);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 30px "Orbitron", "Segoe UI", sans-serif';
    ctx.shadowColor = '#ffe44d';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`WAVE ${this.waveNumber} CLEARED — CHOOSE UPGRADE`, w / 2, 56);
    ctx.shadowBlur = 0;

    const cardCount = Math.max(1, this.perks.length);
    const cardW = 296;
    const cardH = 326;
    const gap = 28;
    const totalW = cardCount * cardW + (cardCount - 1) * gap;
    const startX = (w - totalW) / 2;
    const cardY = 114;

    for (let i = 0; i < this.perks.length; i += 1) {
      const perk = this.perks[i];
      const x = startX + i * (cardW + gap);
      const selected = i === this.selectedIndex;

      ctx.fillStyle = selected ? 'rgba(16, 86, 122, 0.90)' : 'rgba(14, 58, 86, 0.78)';
      ctx.strokeStyle = selected ? '#ffffff' : perk.accentCss;
      ctx.lineWidth = selected ? 5 : 3;
      this.roundRect(ctx, x, cardY, cardW, cardH, 20);
      ctx.fill();
      ctx.stroke();

      // Key badge
      ctx.fillStyle = perk.accentCss;
      this.roundRect(ctx, x + cardW / 2 - 22, cardY + 18, 44, 28, 8);
      ctx.fill();
      ctx.fillStyle = '#092434';
      ctx.font = '900 17px "Orbitron", "Segoe UI", sans-serif';
      ctx.fillText(`${i + 1}`, x + cardW / 2, cardY + 33);

      // Perk Icon (custom image when loaded, Unicode glyph fallback)
      const iconSrc = this.perkIconResolver?.(perk.key) ?? null;
      if (iconSrc) {
        const iconSize = 84;
        const iconX = x + cardW / 2 - iconSize / 2;
        const iconY = cardY + 60;
        ctx.save();
        this.roundRect(ctx, iconX, iconY, iconSize, iconSize, 14);
        ctx.fillStyle = '#000000';
        ctx.fill();
        ctx.clip();
        ctx.drawImage(iconSrc, iconX, iconY, iconSize, iconSize);
        ctx.restore();
        ctx.strokeStyle = perk.accentCss;
        ctx.lineWidth = 2.5;
        this.roundRect(ctx, iconX, iconY, iconSize, iconSize, 14);
        ctx.stroke();
      } else {
        ctx.font = '800 56px "Segoe UI Symbol", "Orbitron", sans-serif';
        ctx.shadowColor = perk.accentCss;
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(perk.glyph, x + cardW / 2, cardY + 106);
        ctx.shadowBlur = 0;
      }

      // Title
      ctx.font = '800 22px "Orbitron", "Segoe UI", sans-serif';
      ctx.fillStyle = perk.accentCss;
      ctx.fillText(perk.name, x + cardW / 2, cardY + 168);

      // Wrapped description
      ctx.font = '600 19px "Space Grotesk", "Segoe UI", sans-serif';
      ctx.fillStyle = '#f0fcff';
      this.drawWrappedText(ctx, perk.description, x + cardW / 2, cardY + 218, cardW - 44, 26);

      if (selected) {
        ctx.fillStyle = '#ffe44d';
        ctx.font = '800 16px "Orbitron", "Segoe UI", sans-serif';
        ctx.fillText('▸ PRESS A / ENTER ◂', x + cardW / 2, cardY + cardH - 26);
      }
    }

    ctx.font = '700 17px "Space Grotesk", "Segoe UI", sans-serif';
    ctx.fillStyle = '#d4faff';
    ctx.fillText('← / → Select Card  ·  A / Enter / 1-3 Equip Upgrade', w / 2, h - 30);

    this.texture.needsUpdate = true;
  }

  private drawWrappedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    cx: number,
    startY: number,
    maxW: number,
    lineH: number,
  ): void {
    const words = text.split(' ');
    let line = '';
    let y = startY;
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, cx, y);
        line = word;
        y += lineH;
      } else {
        line = test;
      }
    }
    if (line) {
      ctx.fillText(line, cx, y);
    }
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
