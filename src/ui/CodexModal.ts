import { ARENA_THEME_LIST } from '../game/arenas';
import type { ArenaThemeKey } from '../game/arenas';
import { getFighterCodex, getStageCodex } from '../game/codex';
import { ALL_MONSTER_LIST, MONSTER_ROSTER } from '../game/roster';
import type { MonsterKey } from '../game/roster';

export interface CodexModalOptions {
  readonly getPortraitUrl: (key: MonsterKey) => string | null;
  readonly getArenaThumbUrl: (key: ArenaThemeKey) => string | null;
  readonly onClose: () => void;
}

export class CodexModal {
  private readonly container: HTMLElement;
  private readonly opts: CodexModalOptions;
  private tab: 'fighters' | 'arenas' = 'fighters';
  private selectedFighter: MonsterKey = 'adam-mech';
  private open = false;

  constructor(container: HTMLElement, opts: CodexModalOptions) {
    this.container = container;
    this.opts = opts;
    this.container.addEventListener('click', (e) => {
      if (e.target === this.container) {
        this.opts.onClose();
      }
    });
  }

  public isOpen(): boolean {
    return this.open;
  }

  public setOpen(next: boolean, focusFighter?: MonsterKey): void {
    this.open = next;
    this.container.hidden = !next;
    if (focusFighter) {
      this.selectedFighter = focusFighter;
    }
    if (next) {
      this.render();
    }
  }

  public refresh(): void {
    if (this.open) {
      this.render();
    }
  }

  private render(): void {
    this.container.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'codex-card';

    // Header
    const header = document.createElement('div');
    header.className = 'codex-header';

    const titleBlock = document.createElement('div');
    titleBlock.className = 'codex-title-block';
    titleBlock.innerHTML = `
      <span class="tester-eyebrow">OFFICIAL ARCHIVE</span>
      <h2 class="tester-heading">AURA ARENA CODEX</h2>
    `;

    const actions = document.createElement('div');
    actions.className = 'codex-header-actions';

    const fightersTab = document.createElement('button');
    fightersTab.type = 'button';
    fightersTab.className = `seg-btn${this.tab === 'fighters' ? ' active' : ''}`;
    fightersTab.textContent = `Fighters (${ALL_MONSTER_LIST.length})`;
    fightersTab.addEventListener('click', () => {
      this.tab = 'fighters';
      this.render();
    });

    const arenasTab = document.createElement('button');
    arenasTab.type = 'button';
    arenasTab.className = `seg-btn${this.tab === 'arenas' ? ' active' : ''}`;
    arenasTab.textContent = `Arenas (${ARENA_THEME_LIST.length})`;
    arenasTab.addEventListener('click', () => {
      this.tab = 'arenas';
      this.render();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'hud-btn hud-btn-ghost';
    closeBtn.innerHTML = 'Close <kbd>Esc</kbd>';
    closeBtn.addEventListener('click', () => this.opts.onClose());

    actions.append(fightersTab, arenasTab, closeBtn);
    header.append(titleBlock, actions);
    card.appendChild(header);

    if (this.tab === 'fighters') {
      card.appendChild(this.renderFightersView());
    } else {
      card.appendChild(this.renderArenasView());
    }

    this.container.appendChild(card);
  }

  private renderFightersView(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'codex-fighters-layout';

    const list = document.createElement('div');
    list.className = 'codex-roster-list';

    for (const cfg of ALL_MONSTER_LIST) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `codex-roster-item${cfg.key === this.selectedFighter ? ' active' : ''}`;
      btn.style.setProperty('--chip-accent', cfg.palette.hudPrimaryCss);

      const url = this.opts.getPortraitUrl(cfg.key);
      if (url) {
        const img = document.createElement('img');
        img.className = 'codex-list-portrait';
        img.src = url;
        img.alt = '';
        btn.appendChild(img);
      }

      const meta = document.createElement('div');
      meta.className = 'codex-list-meta';
      const name = document.createElement('span');
      name.className = 'codex-list-name';
      name.textContent = cfg.name;
      const role = document.createElement('span');
      role.className = 'codex-list-title';
      role.textContent = cfg.isBoss ? `${cfg.title} · BOSS` : cfg.title;
      meta.append(name, role);
      btn.appendChild(meta);

      btn.addEventListener('click', () => {
        this.selectedFighter = cfg.key;
        this.render();
      });
      list.appendChild(btn);
    }

    const cfg = MONSTER_ROSTER[this.selectedFighter];
    const entry = getFighterCodex(this.selectedFighter);
    const detail = document.createElement('div');
    detail.className = 'codex-detail';
    detail.style.setProperty('--chip-accent', cfg.palette.hudPrimaryCss);

    const hero = document.createElement('div');
    hero.className = 'codex-hero';

    const portraitUrl = this.opts.getPortraitUrl(this.selectedFighter);
    if (portraitUrl) {
      const img = document.createElement('img');
      img.className = 'codex-hero-portrait';
      img.src = portraitUrl;
      img.alt = entry.name;
      hero.appendChild(img);
    }

    const heroInfo = document.createElement('div');
    heroInfo.className = 'codex-hero-info';
    heroInfo.innerHTML = `
      <div class="codex-hero-title-row">
        <h3 class="codex-fighter-name">${entry.name}</h3>
        ${cfg.isBoss ? '<span class="codex-badge codex-badge-boss">APEX BOSS</span>' : ''}
      </div>
      <p class="codex-subtitle">${entry.title} · ${entry.archetype}</p>
      <p class="codex-tagline">"${entry.fighting_style_tagline}"</p>
      <div class="codex-chips">
        ${entry.palette.map((c) => `<span class="codex-chip">${c}</span>`).join('')}
        <span class="codex-chip codex-chip-special">⚡ ${entry.signature_special}</span>
      </div>
    `;
    hero.appendChild(heroInfo);
    detail.appendChild(hero);

    const bio = document.createElement('p');
    bio.className = 'codex-bio';
    bio.textContent = entry.codex_bio;
    detail.appendChild(bio);

    const quotes = document.createElement('div');
    quotes.className = 'codex-quotes-grid';
    quotes.innerHTML = `
      <div class="codex-quote-box">
        <span class="codex-q-label">Pre-Fight Intro</span>
        <p class="codex-q-text">"${entry.pre_fight_intro_quote}"</p>
      </div>
      <div class="codex-quote-box">
        <span class="codex-q-label">Victory Line</span>
        <p class="codex-q-text">"${entry.victory_quote}"</p>
      </div>
    `;
    detail.appendChild(quotes);

    if (entry.phase_2_enrage_quote) {
      const p2 = document.createElement('div');
      p2.className = 'codex-quote-box codex-quote-boss';
      p2.innerHTML = `
        <span class="codex-q-label">Phase 2 Enrage</span>
        <p class="codex-q-text">"${entry.phase_2_enrage_quote}"</p>
      `;
      detail.appendChild(p2);
    }

    const calloutEntries = Object.entries(entry.rival_intro_callouts) as Array<[MonsterKey, string]>;
    if (calloutEntries.length > 0) {
      const callouts = document.createElement('div');
      callouts.className = 'codex-callouts';
      callouts.innerHTML = `<span class="codex-q-label">Rival Intro Callouts</span>`;
      const ul = document.createElement('ul');
      ul.className = 'codex-callout-list';
      for (const [rivalKey, line] of calloutEntries) {
        const li = document.createElement('li');
        const rivalName = MONSTER_ROSTER[rivalKey]?.name ?? rivalKey.toUpperCase();
        li.innerHTML = `<b>vs. ${rivalName}:</b> "${line}"`;
        ul.appendChild(li);
      }
      callouts.appendChild(ul);
      detail.appendChild(callouts);
    }

    wrap.append(list, detail);
    return wrap;
  }

  private renderArenasView(): HTMLElement {
    const grid = document.createElement('div');
    grid.className = 'codex-arenas-grid';

    for (const theme of ARENA_THEME_LIST) {
      const entry = getStageCodex(theme.key);
      const item = document.createElement('article');
      item.className = 'codex-arena-card';
      item.style.setProperty('--chip-accent', theme.hudAccentCss);

      const thumbUrl = this.opts.getArenaThumbUrl(theme.key);
      if (thumbUrl) {
        const img = document.createElement('img');
        img.className = 'codex-arena-thumb';
        img.src = thumbUrl;
        img.alt = entry.name;
        item.appendChild(img);
      }

      const body = document.createElement('div');
      body.className = 'codex-arena-body';
      body.innerHTML = `
        <div class="codex-hero-title-row">
          <h3 class="codex-arena-name">${entry.name}</h3>
          <span class="codex-chip">${entry.mechanic}</span>
        </div>
        <p class="codex-subtitle">${entry.subtitle}</p>
        <p class="codex-bio">${entry.lore_blurb}</p>
      `;
      item.appendChild(body);
      grid.appendChild(item);
    }

    return grid;
  }
}
