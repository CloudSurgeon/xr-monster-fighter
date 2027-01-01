import './style.css';
import { GameEngine } from './game/GameEngine';
import type { HudSnapshot } from './game/GameEngine';
import { ARENA_THEMES } from './game/arenas';
import type { ArenaThemeKey } from './game/arenas';
import { MONSTER_LIST, MONSTER_ROSTER } from './game/roster';
import type { MonsterKey } from './game/roster';
import { getFighterCodex, getPreFightQuote, getStageCodex, getVictoryQuote } from './game/codex';
import type { GameMode, PracticeChecklist } from './game/types';
import { CodexModal } from './ui/CodexModal';
import { ControllerTester } from './ui/ControllerTester';

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

const sceneContainer = getEl<HTMLDivElement>('scene-container');
const titleOverlay = getEl<HTMLElement>('title-overlay');
const titleCodexBtn = getEl<HTMLButtonElement>('title-codex-btn');
const titleBridgeBtn = getEl<HTMLButtonElement>('title-bridge-btn');
const titleBridgeDot = getEl<HTMLSpanElement>('title-bridge-dot');
const titleBridgeLabel = getEl<HTMLSpanElement>('title-bridge-label');
const titleControllerBtn = getEl<HTMLButtonElement>('title-controller-btn');
const titlePadDot = getEl<HTMLSpanElement>('title-pad-dot');
const titleLoreStrip = getEl<HTMLParagraphElement>('title-lore-strip');
const recWinsEl = getEl<HTMLElement>('rec-wins');
const recComboEl = getEl<HTMLElement>('rec-combo');
const recWaveEl = getEl<HTMLElement>('rec-wave');
const recBossEl = getEl<HTMLElement>('rec-boss');

const matchToolbar = getEl<HTMLElement>('match-toolbar');
const practicePanel = getEl<HTMLElement>('practice-panel');
const practiceChecklistEl = getEl<HTMLUListElement>('practice-checklist');
const practiceProgressEl = getEl<HTMLSpanElement>('practice-progress');
const practiceInputTapeEl = getEl<HTMLDivElement>('practice-input-tape');
const practiceDummyBtn = getEl<HTMLButtonElement>('practice-dummy-btn');
const practiceOppBtn = getEl<HTMLButtonElement>('practice-opp-btn');
const practiceMeterBtn = getEl<HTMLButtonElement>('practice-meter-btn');
const practiceResetPosBtn = getEl<HTMLButtonElement>('practice-reset-pos-btn');
const practiceSpecialBtn = getEl<HTMLButtonElement>('practice-special-btn');
const practiceResetChecksBtn = getEl<HTMLButtonElement>('practice-reset-checks-btn');

const pauseDock = getEl<HTMLElement>('pause-dock');
const perkDraftDock = getEl<HTMLElement>('perk-draft-dock');
const controllerTesterModal = getEl<HTMLDivElement>('controller-tester-modal');
const codexModalEl = getEl<HTMLDivElement>('codex-modal');
const matchEndActions = getEl<HTMLDivElement>('match-end-actions');
const matchEndLabel = getEl<HTMLParagraphElement>('match-end-label');
const matchEndQuoteEl = getEl<HTMLParagraphElement>('match-end-quote');
const scorecardGradeEl = getEl<HTMLSpanElement>('scorecard-grade');
const statDmgEl = getEl<HTMLElement>('stat-dmg');
const statComboEl = getEl<HTMLElement>('stat-combo');
const statParryEl = getEl<HTMLElement>('stat-parry');
const statTechEl = getEl<HTMLElement>('stat-tech');
const scorecardRecordsEl = getEl<HTMLDivElement>('scorecard-records');

const placementBar = getEl<HTMLElement>('placement-bar');
const controlsStrip = getEl<HTMLElement>('controls-strip');
const toast = getEl<HTMLDivElement>('toast');
const xrOverlay = getEl<HTMLDivElement>('xr-overlay');

const xrStatusText = getEl<HTMLParagraphElement>('xr-status-text');
const enterArBtn = getEl<HTMLButtonElement>('enter-ar-btn');
const toolbarArBtn = getEl<HTMLButtonElement>('toolbar-ar-btn');
const playDesktopBtn = getEl<HTMLButtonElement>('play-desktop-btn');
const rematchBtn = getEl<HTMLButtonElement>('rematch-btn');
const endMenuBtn = getEl<HTMLButtonElement>('end-menu-btn');

const gamepadIndicator = getEl<HTMLButtonElement>('gamepad-indicator');
const gamepadText = getEl<HTMLSpanElement>('gamepad-text');
const p2GamepadChip = getEl<HTMLSpanElement>('p2-gamepad-chip');
const p2GamepadDot = getEl<HTMLSpanElement>('p2-gamepad-dot');
const p2GamepadText = getEl<HTMLSpanElement>('p2-gamepad-text');
const modeBadge = getEl<HTMLSpanElement>('mode-badge');

const toolbarPauseBtn = getEl<HTMLButtonElement>('toolbar-pause-btn');
const toolbarPlaceBtn = getEl<HTMLButtonElement>('toolbar-place-btn');
const toolbarScaleLabel = getEl<HTMLSpanElement>('toolbar-scale-label');
const toolbarRecenterBtn = getEl<HTMLButtonElement>('toolbar-recenter-btn');
const toolbarMusicBtn = getEl<HTMLButtonElement>('toolbar-music-btn');
const toolbarMuteBtn = getEl<HTMLButtonElement>('toolbar-mute-btn');
const toolbarRestartBtn = getEl<HTMLButtonElement>('toolbar-restart-btn');
const toolbarMenuBtn = getEl<HTMLButtonElement>('toolbar-menu-btn');
const toolbarControlsBtn = getEl<HTMLButtonElement>('toolbar-controls-btn');

const scaleMiniBtn = getEl<HTMLButtonElement>('scale-mini-btn');
const scaleTableBtn = getEl<HTMLButtonElement>('scale-table-btn');
const scaleWideBtn = getEl<HTMLButtonElement>('scale-wide-btn');
const scaleKaijuBtn = getEl<HTMLButtonElement>('scale-kaiju-btn');
const yawLeftBtn = getEl<HTMLButtonElement>('yaw-left-btn');
const yawRightBtn = getEl<HTMLButtonElement>('yaw-right-btn');
const placeConfirmBtn = getEl<HTMLButtonElement>('place-confirm-btn');
const placeCancelBtn = getEl<HTMLButtonElement>('place-cancel-btn');

const xrPauseBtn = getEl<HTMLButtonElement>('xr-pause-btn');
const xrInputDebug = getEl<HTMLDivElement>('xr-input-debug');
const xrPauseDock = getEl<HTMLDivElement>('xr-pause-dock');
const xrPlaceBtn = getEl<HTMLButtonElement>('xr-place-btn');
const xrScaleBtn = getEl<HTMLButtonElement>('xr-scale-btn');
const xrInputsBtn = getEl<HTMLButtonElement>('xr-inputs-btn');
const xrRecenterBtn = getEl<HTMLButtonElement>('xr-recenter-btn');
const xrExitBtn = getEl<HTMLButtonElement>('xr-exit-btn');

const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mode]'));
const arenaButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-arena]'));
const fighterButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-fighter]'));
const p2FighterBtn = getEl<HTMLButtonElement>('p2-fighter-btn');
const p2ChipPortrait = getEl<HTMLImageElement>('p2-chip-portrait');
const p2FighterLabel = getEl<HTMLSpanElement>('p2-fighter-label');
const portraitImgs = Array.from(
  document.querySelectorAll<HTMLImageElement>('img.chip-portrait[data-portrait]'),
);
const arenaThumbImgs = Array.from(
  document.querySelectorAll<HTMLImageElement>('img.arena-thumb[data-arena-thumb]'),
);
const vsSplash = getEl<HTMLDivElement>('vs-splash');
const vsP1Card = getEl<HTMLDivElement>('vs-p1-card');
const vsP1Img = getEl<HTMLImageElement>('vs-p1-img');
const vsP1Name = getEl<HTMLSpanElement>('vs-p1-name');
const vsP2Card = getEl<HTMLDivElement>('vs-p2-card');
const vsP2Img = getEl<HTMLImageElement>('vs-p2-img');
const vsP2Name = getEl<HTMLSpanElement>('vs-p2-name');
const vsArenaLabel = getEl<HTMLSpanElement>('vs-arena-label');
const vsQuoteEl = getEl<HTMLParagraphElement>('vs-quote');
const checklistItems = Array.from(
  practiceChecklistEl.querySelectorAll<HTMLLIElement>('li[data-check]'),
);

let toastTimer: number | null = null;
let arSupported = false;
let controlsVisible = true;
let lastTapeSig = '';
let lastPauseSig = '';
let lastXrPauseSig = '';
let lastPerkSig = '';

// Controller-first focus navigation state
let titleNavRow = 0; // 0: modes, 1: arenas, 2: fighters (+P2), 3: CTAs
let titleNavCol = 0;
let endNavIndex = 0; // 0: Rematch, 1: Menu

function showToast(message: string, durationMs: number = 3000): void {
  toast.textContent = message;
  toast.hidden = false;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
    toastTimer = null;
  }, durationMs);
}

function blurButton(btn: HTMLButtonElement): void {
  btn.blur();
}

function formatDummyShort(b: HudSnapshot['dojoDummyBehavior']): string {
  if (b === 'passive') return 'Stand';
  if (b === 'block') return 'Guard';
  if (b === 'heavy_telegraphs') return 'Heavy';
  if (b === 'light_combos') return 'Light';
  return 'Spar';
}

function getTitleNavRows(): HTMLButtonElement[][] {
  const fighterRow = p2FighterBtn.hidden ? fighterButtons : [...fighterButtons, p2FighterBtn];
  const ctaRow = arSupported ? [enterArBtn, playDesktopBtn] : [playDesktopBtn];
  return [modeButtons, arenaButtons, fighterRow, ctaRow];
}

function refreshNavFocus(phase: HudSnapshot['phase']): void {
  document.querySelectorAll('.nav-focus').forEach((el) => el.classList.remove('nav-focus'));
  if (phase === 'title') {
    const rows = getTitleNavRows();
    titleNavRow = Math.max(0, Math.min(rows.length - 1, titleNavRow));
    const row = rows[titleNavRow];
    titleNavCol = Math.max(0, Math.min(row.length - 1, titleNavCol));
    row[titleNavCol]?.classList.add('nav-focus');
  } else if (phase === 'match_end') {
    const btns = [rematchBtn, endMenuBtn];
    endNavIndex = Math.max(0, Math.min(btns.length - 1, endNavIndex));
    btns[endNavIndex]?.classList.add('nav-focus');
  }
}

function cycleP2Monster(): void {
  const snap = engine.getSnapshot();
  const keys = MONSTER_LIST.map((m) => m.key);
  const idx = keys.indexOf(snap.p2MonsterKey);
  const next = keys[(idx + 1) % keys.length];
  engine.setPlayer2Monster(next);
}

function handleOpenBridgeHelp(triggerBtn?: HTMLButtonElement): void {
  if (triggerBtn) blurButton(triggerBtn);
  const relayUrl = `${window.location.origin}/controller.html`;
  try {
    void navigator.clipboard?.writeText(relayUrl);
  } catch {
    // Clipboard access is optional
  }
  showToast(
    `AR Bridge: run "npm run bridge" (ADB getevent) or open ${relayUrl} on a phone/PC (copied).`,
    5200,
  );
}

const tester = new ControllerTester(controllerTesterModal, {
  onClose: () => engine.setControllerTesterOpen(false),
  onDeadzoneChange: (val) => {
    engine.setDeadzone(val);
  },
  onTestRumble: (pattern) => {
    const ok = engine.testRumble(pattern);
    if (!ok) {
      showToast('Controller did not report vibrationActuator haptics.', 2400);
    }
    return ok;
  },
  onToggleHudTelemetry: (enabled) => {
    engine.setHudInputTelemetry(enabled);
    showToast(enabled ? 'Live inputs enabled on 3D HUD' : '3D HUD input readout hidden', 1800);
  },
  onSelectDevice: (key) => {
    engine.selectGamepadDevice(key);
  },
  onRescan: () => {
    const diag = engine.rescanGamepads();
    showToast(
      diag.connected
        ? `Detected: ${diag.activeId.slice(0, 28)}`
        : `No gamepad found (${diag.rawSlotCount} raw slot${diag.rawSlotCount === 1 ? '' : 's'})`,
      2200,
    );
  },
  onBindAction: (action, buttonIndex) => {
    engine.setGamepadBinding(action, buttonIndex);
    showToast(`Rebound ${action} → B${buttonIndex}`, 1800);
  },
  onResetBindings: () => {
    engine.resetGamepadBindings();
    showToast('Reset controller mapping to defaults', 1800);
  },
  onOpenBridgeHelp: () => handleOpenBridgeHelp(),
});

const codexModal = new CodexModal(codexModalEl, {
  getPortraitUrl: (key) => engine.assets.getPortraitUrl(key),
  getArenaThumbUrl: (key) => engine.assets.getArenaThumbUrl(key),
  onClose: () => {
    codexModal.setOpen(false);
    syncUI(engine.getSnapshot());
  },
});

function refreshPortraitAvatars(): void {
  for (const img of portraitImgs) {
    const key = img.dataset.portrait as MonsterKey | undefined;
    if (!key) continue;
    const url = engine.assets.getPortraitUrl(key);
    if (url && img.src !== url) img.src = url;
  }
  const p2Key = engine.getSnapshot().p2MonsterKey;
  const p2Url = engine.assets.getPortraitUrl(p2Key);
  if (p2Url && p2ChipPortrait.src !== p2Url) {
    p2ChipPortrait.src = p2Url;
  }
  for (const img of arenaThumbImgs) {
    const key = img.dataset.arenaThumb as ArenaThemeKey | undefined;
    if (!key) continue;
    const url = engine.assets.getArenaThumbUrl(key);
    if (url) {
      if (img.src !== url) img.src = url;
      img.hidden = false;
    } else {
      img.hidden = true;
    }
  }
}

function syncUI(snap: HudSnapshot): void {
  const inTitle = snap.phase === 'title';
  const inMatchEnd = snap.phase === 'match_end';
  const inPractice = snap.mode === 'training' && !inTitle;
  if ((!inTitle || snap.xrActive || snap.controllerTesterOpen) && codexModal.isOpen()) {
    codexModal.setOpen(false);
  }

  titleOverlay.hidden =
    !inTitle ||
    snap.xrActive ||
    snap.placementActive ||
    snap.controllerTesterOpen ||
    codexModal.isOpen();
  matchToolbar.hidden = inTitle || snap.xrActive;
  practicePanel.hidden =
    !inPractice ||
    snap.xrActive ||
    snap.placementActive ||
    snap.controllerTesterOpen ||
    snap.pauseMenuOpen ||
    snap.perkDraftActive;
  placementBar.hidden = !snap.placementActive || snap.xrActive || snap.controllerTesterOpen;
  pauseDock.hidden = !snap.pauseMenuOpen || snap.xrActive || snap.controllerTesterOpen;
  perkDraftDock.hidden = !snap.perkDraftActive || snap.xrActive || snap.controllerTesterOpen;
  controllerTesterModal.hidden = !snap.controllerTesterOpen || snap.xrActive;
  controlsStrip.hidden =
    inTitle ||
    snap.xrActive ||
    snap.placementActive ||
    snap.controllerTesterOpen ||
    snap.pauseMenuOpen ||
    snap.perkDraftActive ||
    !controlsVisible;
  matchEndActions.hidden =
    !inMatchEnd || snap.xrActive || snap.placementActive || snap.controllerTesterOpen;

  const showVs =
    snap.phase === 'round_intro' &&
    snap.roundNumber === 1 &&
    !snap.xrActive &&
    !snap.placementActive &&
    !snap.controllerTesterOpen &&
    !snap.pauseMenuOpen &&
    !snap.perkDraftActive;
  vsSplash.hidden = !showVs;
  if (showVs) {
    const p1Cfg = MONSTER_ROSTER[snap.playerMonsterKey];
    const p2Cfg = MONSTER_ROSTER[snap.aiMonsterKey];
    const p1Url = engine.assets.getPortraitUrl(snap.playerMonsterKey);
    const p2Url = engine.assets.getPortraitUrl(snap.aiMonsterKey);
    vsP1Card.style.setProperty('--vs-accent', p1Cfg.palette.hudPrimaryCss);
    vsP1Name.textContent = p1Cfg.name.toUpperCase();
    if (p1Url && vsP1Img.src !== p1Url) vsP1Img.src = p1Url;
    vsP2Card.style.setProperty('--vs-accent', p2Cfg.palette.hudPrimaryCss);
    vsP2Name.textContent = p2Cfg.name.toUpperCase();
    if (p2Url && vsP2Img.src !== p2Url) vsP2Img.src = p2Url;
    vsArenaLabel.textContent = ARENA_THEMES[snap.arenaTheme].name;
    vsQuoteEl.textContent = `${p1Cfg.name}: "${getPreFightQuote(snap.playerMonsterKey, snap.aiMonsterKey)}"`;
  }

  if (inTitle) {
    const fCodex = getFighterCodex(snap.playerMonsterKey);
    const sCodex = getStageCodex(snap.arenaTheme);
    titleLoreStrip.textContent = `${fCodex.name}: ${fCodex.fighting_style_tagline}  ·  ${sCodex.name}: ${sCodex.lore_blurb}`;
  }

  // Records pill on Title
  recWinsEl.textContent = String(snap.records.totalWins);
  recComboEl.textContent = String(snap.records.bestCombo);
  recWaveEl.textContent = String(snap.records.bestSurvivalWave);
  recBossEl.textContent = String(snap.records.bossesDefeated);

  modeButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === snap.mode);
  });
  arenaButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.arena === snap.arenaTheme);
  });
  fighterButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fighter === snap.playerMonsterKey);
  });

  const showP2 = snap.mode === 'versus' || snap.mode === 'exhibition';
  p2FighterBtn.hidden = !showP2;
  if (showP2) {
    const p2Cfg = MONSTER_ROSTER[snap.p2MonsterKey];
    p2FighterBtn.style.setProperty('--chip-accent', p2Cfg.palette.hudPrimaryCss);
    p2FighterLabel.textContent = `P2: ${p2Cfg.name}`;
    const p2Url = engine.assets.getPortraitUrl(snap.p2MonsterKey);
    if (p2Url && p2ChipPortrait.src !== p2Url) p2ChipPortrait.src = p2Url;
  }

  // P2 Gamepad chip in Versus toolbar
  p2GamepadChip.hidden = snap.mode !== 'versus';
  if (snap.mode === 'versus') {
    p2GamepadChip.classList.toggle('connected', snap.p2GamepadConnected);
    p2GamepadDot.classList.toggle('connected', snap.p2GamepadConnected);
    p2GamepadText.textContent = snap.p2GamepadConnected ? snap.p2GamepadLabel : 'P2 Keys (Arrows)';
  }

  if (snap.mode === 'training') {
    modeBadge.textContent = 'PRACTICE';
    practiceDummyBtn.innerHTML = `Dummy: ${formatDummyShort(snap.dojoDummyBehavior)} <kbd>C</kbd>`;
    practiceOppBtn.innerHTML = `Opp: ${MONSTER_ROSTER[snap.aiMonsterKey].name} <kbd>O</kbd>`;
    practiceMeterBtn.innerHTML = `Meter: ${snap.practiceAutoMeter ? 'Auto' : 'Normal'} <kbd>I</kbd>`;

    let doneCount = 0;
    for (const li of checklistItems) {
      const key = li.dataset.check as keyof PracticeChecklist | undefined;
      const done = key ? snap.practiceChecklist[key] : false;
      li.classList.toggle('done', done);
      if (done) doneCount += 1;
    }
    practiceProgressEl.textContent = `${doneCount}/${checklistItems.length}`;

    const tapeSig = snap.practiceRecentInputs.map((e) => e.id).join(',');
    if (tapeSig !== lastTapeSig) {
      lastTapeSig = tapeSig;
      practiceInputTapeEl.innerHTML = '';
      if (snap.practiceRecentInputs.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'tape-empty';
        empty.textContent = 'Press any move…';
        practiceInputTapeEl.appendChild(empty);
      } else {
        for (const entry of snap.practiceRecentInputs) {
          const pill = document.createElement('span');
          pill.className = 'tape-pill';
          pill.style.setProperty('--pill-color', entry.accent);
          pill.textContent = entry.label;
          practiceInputTapeEl.appendChild(pill);
        }
      }
    }
  } else if (snap.mode === 'arcade') {
    modeBadge.textContent = snap.arcadeStage === 4 ? 'ARCADE BOSS' : `ARCADE ${snap.arcadeStage}/4`;
  } else if (snap.mode === 'survival') {
    modeBadge.textContent = `WAVE ${snap.survivalWave}`;
  } else if (snap.mode === 'boss') {
    modeBadge.textContent = snap.bossPhase === 2 ? 'TITAN PH.2' : 'APEX BOSS';
  } else if (snap.mode === 'versus') {
    modeBadge.textContent = '2P VERSUS';
  } else if (snap.mode === 'exhibition') {
    modeBadge.textContent = 'AI VS AI';
  } else {
    modeBadge.textContent = 'QUICK DUEL';
  }

  // Desktop Pause Menu Mirror Dock
  if (snap.pauseMenuOpen && !snap.xrActive) {
    const items = engine.getPauseMenuItems();
    const sig = `${snap.pauseMenuIndex}|${items.map((i) => `${i.id}:${i.value ?? ''}`).join(',')}`;
    if (sig !== lastPauseSig) {
      lastPauseSig = sig;
      pauseDock.innerHTML = '';
      items.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `hud-btn ${idx === snap.pauseMenuIndex ? 'hud-btn-primary' : 'hud-btn-ghost'}`;
        btn.textContent = item.value ? `${item.label}: ${item.value}` : item.label;
        btn.addEventListener('click', () => {
          btn.blur();
          if (item.id === 'resume-ar') {
            void handleEnterAR(btn);
          } else {
            engine.executePauseMenuAction(item.id);
          }
        });
        pauseDock.appendChild(btn);
      });
    }
  } else {
    lastPauseSig = '';
  }

  // AR DOM-Overlay Pause Action Dock
  const showXrPauseDock = snap.xrActive && snap.pauseMenuOpen;
  xrPauseDock.hidden = !showXrPauseDock;
  if (showXrPauseDock) {
    const items = engine.getPauseMenuItems();
    const sig = `${snap.pauseMenuIndex}|${items.map((i) => `${i.id}:${i.value ?? ''}`).join(',')}`;
    if (sig !== lastXrPauseSig) {
      lastXrPauseSig = sig;
      xrPauseDock.innerHTML = '';
      items.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `hud-btn ${idx === snap.pauseMenuIndex ? 'hud-btn-primary' : 'hud-btn-ghost'}`;
        btn.textContent = item.value ? `${item.label}: ${item.value}` : item.label;
        btn.addEventListener('click', () => {
          btn.blur();
          engine.executePauseMenuAction(item.id);
        });
        xrPauseDock.appendChild(btn);
      });
    }
  } else {
    lastXrPauseSig = '';
  }

  const showXrDebug =
    snap.xrActive && Boolean(snap.inputDebugLine) && (snap.pauseMenuOpen || snap.hudInputTelemetryEnabled);
  xrInputDebug.hidden = !showXrDebug;
  if (showXrDebug) {
    xrInputDebug.classList.toggle('above-dock', showXrPauseDock);
    xrInputDebug.textContent = snap.inputDebugLine;
  }

  // Desktop Survival Perk Draft Mirror Dock
  if (snap.perkDraftActive && !snap.xrActive) {
    const sig = `${snap.perkDraftIndex}|${snap.perkDraftChoices.map((p) => `${p.key}:${engine.assets.getPerkIconUrl(p.key) ? 1 : 0}`).join(',')}`;
    if (sig !== lastPerkSig) {
      lastPerkSig = sig;
      perkDraftDock.innerHTML = '';
      snap.perkDraftChoices.forEach((perk, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `perk-card-btn${idx === snap.perkDraftIndex ? ' selected' : ''}`;
        btn.style.setProperty('--perk-accent', perk.accentCss);
        const iconUrl = engine.assets.getPerkIconUrl(perk.key);
        const visual = iconUrl
          ? `<img class="perk-icon" src="${iconUrl}" alt="" />`
          : `<span class="perk-glyph">${perk.glyph}</span>`;
        btn.innerHTML = `<span class="perk-key">${idx + 1}</span>${visual}<span class="perk-name">${perk.name}</span><span class="perk-desc">${perk.description}</span>`;
        btn.addEventListener('click', () => {
          btn.blur();
          engine.selectSurvivalPerk(idx);
        });
        perkDraftDock.appendChild(btn);
      });
    }
  } else {
    lastPerkSig = '';
  }

  toolbarScaleLabel.textContent = `${snap.arenaScale.toFixed(1)}×`;
  toolbarPauseBtn.classList.toggle('paused', snap.pauseMenuOpen);
  toolbarPauseBtn.innerHTML = snap.pauseMenuOpen ? 'Resume <kbd>Esc</kbd>' : 'Pause <kbd>Esc</kbd>';
  toolbarArBtn.hidden = !arSupported || snap.xrActive;
  toolbarArBtn.textContent = snap.phase === 'title' ? 'Enter AR' : 'Resume in AR';
  toolbarMusicBtn.classList.toggle('muted', snap.musicMuted);
  toolbarMusicBtn.innerHTML = snap.musicMuted ? 'Music Off <kbd>N</kbd>' : 'Music <kbd>N</kbd>';
  toolbarMuteBtn.classList.toggle('muted', snap.muted);
  toolbarMuteBtn.innerHTML = snap.muted ? 'SFX Off <kbd>M</kbd>' : 'SFX <kbd>M</kbd>';

  xrPauseBtn.hidden = snap.phase === 'title';
  if (snap.phase === 'match_end') {
    xrPauseBtn.textContent = 'Rematch';
    xrPauseBtn.className = 'hud-btn hud-btn-primary';
  } else if (snap.pauseMenuOpen) {
    xrPauseBtn.textContent = 'Resume';
    xrPauseBtn.className = 'hud-btn hud-btn-primary';
  } else {
    xrPauseBtn.textContent = 'Pause';
    xrPauseBtn.className = 'hud-btn hud-btn-ghost';
  }
  xrPlaceBtn.textContent = snap.placementActive ? 'Lock' : 'Place';
  xrPlaceBtn.className = `hud-btn ${snap.placementActive ? 'hud-btn-primary' : 'hud-btn-ghost'}`;
  xrInputsBtn.classList.toggle('muted', !snap.hudInputTelemetryEnabled);

  tester.setHudTelemetryChecked(snap.hudInputTelemetryEnabled);
  tester.setDeadzoneValue(snap.deadzone);
  tester.setBindings(snap.bindings);

  if (inMatchEnd) {
    const playerWon = snap.matchStats.won;
    if (snap.mode === 'arcade' && playerWon && snap.arcadeStage === 4) {
      matchEndLabel.textContent = 'ARCADE CHAMPION!';
    } else if (snap.mode === 'survival') {
      matchEndLabel.textContent = `SURVIVAL OVER · WAVE ${snap.survivalWave}`;
    } else if (snap.mode === 'boss') {
      matchEndLabel.textContent = playerWon ? 'APEX TITAN SLAIN!' : 'DEFEATED BY TITAN';
    } else {
      matchEndLabel.textContent = playerWon
        ? `VICTORY · ${snap.playerRounds}-${snap.aiRounds}`
        : `DEFEAT · ${snap.playerRounds}-${snap.aiRounds}`;
    }

    const grade = snap.lastMatchGrade ?? 'B';
    scorecardGradeEl.textContent = grade;
    scorecardGradeEl.className = `grade-badge grade-${grade.toLowerCase()}`;
    statDmgEl.textContent = String(Math.round(snap.matchStats.damageDealt));
    statComboEl.textContent = String(snap.matchStats.maxCombo);
    statParryEl.textContent = String(snap.matchStats.parries);
    statTechEl.textContent = `${snap.matchStats.counterHits}/${snap.matchStats.clashesWon}`;

    if (snap.newRecordBadges.length > 0) {
      scorecardRecordsEl.hidden = false;
      scorecardRecordsEl.innerHTML = snap.newRecordBadges
        .map((b) => `<span class="record-badge">NEW · ${b}</span>`)
        .join('');
    } else {
      scorecardRecordsEl.hidden = true;
      scorecardRecordsEl.innerHTML = '';
    }

    const winnerKey = playerWon ? snap.playerMonsterKey : snap.aiMonsterKey;
    matchEndQuoteEl.textContent = `${MONSTER_ROSTER[winnerKey].name}: "${getVictoryQuote(winnerKey)}"`;
  }

  titlePadDot.classList.toggle('connected', snap.gamepadConnected);
  titleBridgeBtn.hidden = !(snap.bridgeStreamConnected || snap.bridgeActive);
  titleBridgeDot.classList.toggle('connected', snap.bridgeActive);
  titleBridgeLabel.textContent = snap.bridgeActive ? 'AR Bridge ✓' : 'AR Bridge';
  gamepadIndicator.classList.toggle('connected', snap.gamepadConnected);
  gamepadText.textContent = snap.gamepadConnected ? `${snap.gamepadLabel}` : 'No Gamepad';

  refreshNavFocus(snap.phase);
}

const engine = new GameEngine(sceneContainer, {
  onStateChange: syncUI,
  onXRSessionChange: (active, hasDomOverlay) => {
    xrOverlay.hidden = !(active && hasDomOverlay);
    syncUI(engine.getSnapshot());
  },
  onRequestEnterAR: () => {
    void handleEnterAR(toolbarArBtn, true);
  },
  onNotice: (msg) => showToast(msg, 2200),
  onDiagnostics: (diag) => tester.update(diag),
  onAssetsChange: () => {
    refreshPortraitAvatars();
    codexModal.refresh();
    syncUI(engine.getSnapshot());
  },
  onMenuNav: (nav) => {
    const snap = engine.getSnapshot();
    if (snap.phase === 'title') {
      const rows = getTitleNavRows();
      if (nav.navUp) {
        titleNavRow = (titleNavRow - 1 + rows.length) % rows.length;
        titleNavCol = Math.min(titleNavCol, rows[titleNavRow].length - 1);
      } else if (nav.navDown) {
        titleNavRow = (titleNavRow + 1) % rows.length;
        titleNavCol = Math.min(titleNavCol, rows[titleNavRow].length - 1);
      } else if (nav.navLeft) {
        const row = rows[titleNavRow];
        titleNavCol = (titleNavCol - 1 + row.length) % row.length;
        const target = row[titleNavCol];
        if (titleNavRow === 0 && target?.dataset.mode) {
          engine.setGameMode(target.dataset.mode as GameMode);
        } else if (titleNavRow === 1 && target?.dataset.arena) {
          engine.setArenaTheme(target.dataset.arena as ArenaThemeKey);
        } else if (titleNavRow === 2 && target?.dataset.fighter) {
          engine.setPlayerMonster(target.dataset.fighter as MonsterKey);
        }
      } else if (nav.navRight) {
        const row = rows[titleNavRow];
        titleNavCol = (titleNavCol + 1) % row.length;
        const target = row[titleNavCol];
        if (titleNavRow === 0 && target?.dataset.mode) {
          engine.setGameMode(target.dataset.mode as GameMode);
        } else if (titleNavRow === 1 && target?.dataset.arena) {
          engine.setArenaTheme(target.dataset.arena as ArenaThemeKey);
        } else if (titleNavRow === 2 && target?.dataset.fighter) {
          engine.setPlayerMonster(target.dataset.fighter as MonsterKey);
        }
      } else if (nav.navConfirm) {
        const target = rows[titleNavRow]?.[titleNavCol];
        if (target === p2FighterBtn) {
          cycleP2Monster();
        } else if (target === enterArBtn) {
          void handleEnterAR(enterArBtn);
        } else if (target === playDesktopBtn) {
          controlsVisible = true;
          engine.startMatch();
        } else if (titleNavRow === 2 && target?.dataset.fighter) {
          engine.previewMonsterTaunt();
        } else {
          target?.click();
        }
      }
      refreshNavFocus(snap.phase);
    } else if (snap.phase === 'match_end') {
      if (nav.navLeft || nav.navRight) {
        endNavIndex = endNavIndex === 0 ? 1 : 0;
      } else if (nav.navConfirm) {
        if (endNavIndex === 0) engine.restartMatch();
        else engine.returnToMenu();
      } else if (nav.navBack) {
        engine.returnToMenu();
      }
      refreshNavFocus(snap.phase);
    }
  },
});

async function detectAR(): Promise<void> {
  arSupported = await engine.checkXRSupport();
  if (arSupported) {
    xrStatusText.textContent = 'WebXR immersive-ar + hit-test ready for XREAL AURA';
    xrStatusText.classList.add('ready');
    enterArBtn.disabled = false;
    toolbarArBtn.hidden = false;
  } else {
    xrStatusText.textContent =
      'WebXR AR not available in this browser — use Desktop 3D or open on XREAL AURA over HTTPS';
    xrStatusText.classList.remove('ready');
    toolbarArBtn.hidden = true;
  }
  refreshNavFocus(engine.getSnapshot().phase);
}

async function handleEnterAR(trigger: HTMLButtonElement, fromMenuAction: boolean = false): Promise<void> {
  blurButton(trigger);
  if (!arSupported) {
    showToast('WebXR immersive-ar requires Android XR / XREAL AURA Chrome over HTTPS.');
    return;
  }
  try {
    await engine.enterAR(xrOverlay);
  } catch (err) {
    const errName = err instanceof Error ? err.name : '';
    const msg = err instanceof Error ? err.message : 'Unable to start immersive-ar session.';
    const isGestureBlock =
      fromMenuAction &&
      (errName === 'SecurityError' ||
        errName === 'NotAllowedError' ||
        /user\s*(gesture|activation)/i.test(msg));
    if (isGestureBlock) {
      showToast("Tap 'Resume in AR' to return to full AR mode", 3600);
      const targetBtn =
        pauseDock.querySelector<HTMLButtonElement>('button') ?? toolbarArBtn;
      targetBtn.focus();
    } else {
      showToast(`AR session error: ${msg}`, 4200);
    }
  }
}

// Mode, Arena & Fighter selectors
modeButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    blurButton(btn);
    titleNavRow = 0;
    titleNavCol = idx;
    const mode = btn.dataset.mode as GameMode | undefined;
    if (mode) engine.setGameMode(mode);
  });
});

arenaButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    blurButton(btn);
    titleNavRow = 1;
    titleNavCol = idx;
    const key = btn.dataset.arena as ArenaThemeKey | undefined;
    if (key) engine.setArenaTheme(key);
  });
});

fighterButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    blurButton(btn);
    titleNavRow = 2;
    titleNavCol = idx;
    const key = btn.dataset.fighter as MonsterKey | undefined;
    if (key) engine.setPlayerMonster(key);
  });
});

p2FighterBtn.addEventListener('click', () => {
  blurButton(p2FighterBtn);
  titleNavRow = 2;
  titleNavCol = fighterButtons.length;
  cycleP2Monster();
});

// Primary CTAs & Codex / Controller Tester triggers
titleCodexBtn.addEventListener('click', () => {
  blurButton(titleCodexBtn);
  const snap = engine.getSnapshot();
  codexModal.setOpen(!codexModal.isOpen(), snap.playerMonsterKey);
  syncUI(snap);
});
titleBridgeBtn.addEventListener('click', () => {
  handleOpenBridgeHelp(titleBridgeBtn);
});
titleControllerBtn.addEventListener('click', () => {
  blurButton(titleControllerBtn);
  engine.toggleControllerTester();
});
gamepadIndicator.addEventListener('click', () => {
  blurButton(gamepadIndicator);
  engine.toggleControllerTester();
});
enterArBtn.addEventListener('click', () => void handleEnterAR(enterArBtn));
toolbarArBtn.addEventListener('click', () => void handleEnterAR(toolbarArBtn));
playDesktopBtn.addEventListener('click', () => {
  blurButton(playDesktopBtn);
  controlsVisible = true;
  engine.startMatch();
  syncUI(engine.getSnapshot());
});
rematchBtn.addEventListener('click', () => {
  blurButton(rematchBtn);
  engine.restartMatch();
});
endMenuBtn.addEventListener('click', () => {
  blurButton(endMenuBtn);
  engine.returnToMenu();
});

// Practice Panel controls
practiceDummyBtn.addEventListener('click', () => {
  blurButton(practiceDummyBtn);
  engine.cycleDojoDummy();
});
practiceOppBtn.addEventListener('click', () => {
  blurButton(practiceOppBtn);
  engine.cyclePracticeOpponent();
});
practiceMeterBtn.addEventListener('click', () => {
  blurButton(practiceMeterBtn);
  engine.togglePracticeAutoMeter();
});
practiceResetPosBtn.addEventListener('click', () => {
  blurButton(practiceResetPosBtn);
  engine.resetPracticePositions();
});
practiceSpecialBtn.addEventListener('click', () => {
  blurButton(practiceSpecialBtn);
  engine.fillDojoSpecial();
});
practiceResetChecksBtn.addEventListener('click', () => {
  blurButton(practiceResetChecksBtn);
  engine.resetPracticeChecklist();
});

// Toolbar actions
toolbarPauseBtn.addEventListener('click', () => {
  blurButton(toolbarPauseBtn);
  engine.togglePauseMenu();
});
toolbarPlaceBtn.addEventListener('click', () => {
  blurButton(toolbarPlaceBtn);
  engine.togglePlacementMode();
});
toolbarRecenterBtn.addEventListener('click', () => {
  blurButton(toolbarRecenterBtn);
  engine.recenterArena();
});
toolbarMusicBtn.addEventListener('click', () => {
  blurButton(toolbarMusicBtn);
  engine.toggleMusicMute();
});
toolbarMuteBtn.addEventListener('click', () => {
  blurButton(toolbarMuteBtn);
  engine.toggleMute();
});
toolbarRestartBtn.addEventListener('click', () => {
  blurButton(toolbarRestartBtn);
  engine.restartMatch();
});
toolbarMenuBtn.addEventListener('click', () => {
  blurButton(toolbarMenuBtn);
  engine.returnToMenu();
});
toolbarControlsBtn.addEventListener('click', () => {
  blurButton(toolbarControlsBtn);
  controlsVisible = !controlsVisible;
  syncUI(engine.getSnapshot());
});

// Placement & scale bar
scaleMiniBtn.addEventListener('click', () => {
  blurButton(scaleMiniBtn);
  engine.setScalePreset(0.8);
});
scaleTableBtn.addEventListener('click', () => {
  blurButton(scaleTableBtn);
  engine.setScalePreset(1.0);
});
scaleWideBtn.addEventListener('click', () => {
  blurButton(scaleWideBtn);
  engine.setScalePreset(1.5);
});
scaleKaijuBtn.addEventListener('click', () => {
  blurButton(scaleKaijuBtn);
  engine.setScalePreset(2.2);
});
yawLeftBtn.addEventListener('click', () => {
  blurButton(yawLeftBtn);
  engine.rotateArenaYaw(Math.PI / 12);
});
yawRightBtn.addEventListener('click', () => {
  blurButton(yawRightBtn);
  engine.rotateArenaYaw(-Math.PI / 12);
});
placeConfirmBtn.addEventListener('click', () => {
  blurButton(placeConfirmBtn);
  engine.confirmPlacement();
});
placeCancelBtn.addEventListener('click', () => {
  blurButton(placeCancelBtn);
  engine.cancelPlacement();
});

// XR DOM overlay bar — block WebXR selectstart when tapping overlay buttons
xrOverlay.addEventListener('beforexrselect', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (target?.closest('button, .xr-pause-dock, .xr-overlay-bar')) {
    ev.preventDefault();
  }
});
xrPauseBtn.addEventListener('click', () => {
  blurButton(xrPauseBtn);
  if (engine.getSnapshot().phase === 'match_end') {
    engine.restartMatch();
  } else {
    engine.togglePauseMenu();
  }
});
xrPlaceBtn.addEventListener('click', () => {
  blurButton(xrPlaceBtn);
  if (engine.getSnapshot().placementActive) {
    engine.confirmPlacement();
  } else {
    engine.togglePlacementMode();
  }
});
xrScaleBtn.addEventListener('click', () => {
  blurButton(xrScaleBtn);
  const current = engine.getSnapshot().arenaScale;
  engine.setScalePreset(current >= 2.0 ? 0.8 : current + 0.4);
});
xrInputsBtn.addEventListener('click', () => {
  blurButton(xrInputsBtn);
  const next = !engine.getSnapshot().hudInputTelemetryEnabled;
  engine.setHudInputTelemetry(next);
});
xrRecenterBtn.addEventListener('click', () => {
  blurButton(xrRecenterBtn);
  engine.recenterArena();
});
xrExitBtn.addEventListener('click', () => {
  blurButton(xrExitBtn);
  void engine.exitAR();
});

window.addEventListener('keydown', (e) => {
  const snap = engine.getSnapshot();
  if (e.key === 'Escape' && codexModal.isOpen()) {
    codexModal.setOpen(false);
    syncUI(snap);
    return;
  }
  if ((e.key === 'c' || e.key === 'C') && snap.phase === 'title' && !snap.xrActive && !snap.controllerTesterOpen) {
    codexModal.setOpen(!codexModal.isOpen(), snap.playerMonsterKey);
    syncUI(snap);
    return;
  }
  if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) {
    controlsVisible = !controlsVisible;
    syncUI(engine.getSnapshot());
    return;
  }
  if (snap.perkDraftActive && (e.key === '1' || e.key === '2' || e.key === '3')) {
    engine.selectSurvivalPerk(Number(e.key) - 1);
  }
});

window.addEventListener('gamepadconnected', (e) => {
  showToast(`Gamepad connected: ${e.gamepad.id.slice(0, 32)}`, 2600);
});

window.addEventListener('gamepaddisconnected', () => {
  showToast('Gamepad disconnected — Keyboard controls active.', 2600);
});

refreshPortraitAvatars();
syncUI(engine.getSnapshot());
if (!window.isSecureContext) {
  showToast(
    'Not HTTPS — Chrome blocks Bluetooth Gamepad & WebXR on http:// LAN URLs. Open https:// instead.',
    6500,
  );
}
void detectAR();
