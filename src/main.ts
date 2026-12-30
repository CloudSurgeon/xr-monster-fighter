import './style.css';
import { GameEngine } from './game/GameEngine';
import type { HudSnapshot } from './game/GameEngine';
import type { MonsterKey } from './game/roster';
import type { GameMode } from './game/types';

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

const sceneContainer = getEl<HTMLDivElement>('scene-container');
const titleOverlay = getEl<HTMLElement>('title-overlay');
const matchToolbar = getEl<HTMLElement>('match-toolbar');
const matchEndActions = getEl<HTMLDivElement>('match-end-actions');
const matchEndLabel = getEl<HTMLParagraphElement>('match-end-label');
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

const gamepadIndicator = getEl<HTMLSpanElement>('gamepad-indicator');
const gamepadText = getEl<HTMLSpanElement>('gamepad-text');
const modeBadge = getEl<HTMLSpanElement>('mode-badge');
const dojoDummyBtn = getEl<HTMLButtonElement>('dojo-dummy-btn');
const dojoSpecialBtn = getEl<HTMLButtonElement>('dojo-special-btn');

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

const xrPlaceBtn = getEl<HTMLButtonElement>('xr-place-btn');
const xrScaleBtn = getEl<HTMLButtonElement>('xr-scale-btn');
const xrRecenterBtn = getEl<HTMLButtonElement>('xr-recenter-btn');
const xrExitBtn = getEl<HTMLButtonElement>('xr-exit-btn');

const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mode]'));
const fighterButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-fighter]'));

let toastTimer: number | null = null;
let arSupported = false;
let controlsVisible = true;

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
  if (b === 'heavy_telegraphs') return 'Heavy';
  if (b === 'sparring') return 'Spar';
  return 'Passive';
}

function syncUI(snap: HudSnapshot): void {
  const inTitle = snap.phase === 'title';
  const inMatchEnd = snap.phase === 'match_end';

  titleOverlay.hidden = !inTitle || snap.xrActive || snap.placementActive;
  matchToolbar.hidden = inTitle || snap.xrActive;
  placementBar.hidden = !snap.placementActive || snap.xrActive;
  controlsStrip.hidden = inTitle || snap.xrActive || snap.placementActive || !controlsVisible;
  matchEndActions.hidden = !inMatchEnd || snap.xrActive || snap.placementActive;

  modeButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === snap.mode);
  });
  fighterButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fighter === snap.playerMonsterKey);
  });

  if (snap.mode === 'training') {
    modeBadge.textContent = 'PARRY DOJO';
    dojoDummyBtn.hidden = false;
    dojoSpecialBtn.hidden = false;
    dojoDummyBtn.innerHTML = `Dummy: ${formatDummyShort(snap.dojoDummyBehavior)} <kbd>C</kbd>`;
  } else if (snap.mode === 'arcade') {
    modeBadge.textContent = `ARCADE ${snap.arcadeStage}/3`;
    dojoDummyBtn.hidden = true;
    dojoSpecialBtn.hidden = true;
  } else {
    modeBadge.textContent = 'QUICK DUEL';
    dojoDummyBtn.hidden = true;
    dojoSpecialBtn.hidden = true;
  }

  toolbarScaleLabel.textContent = `${snap.arenaScale.toFixed(1)}×`;
  toolbarPlaceBtn.classList.toggle('muted', false);
  toolbarMusicBtn.classList.toggle('muted', snap.musicMuted);
  toolbarMusicBtn.innerHTML = snap.musicMuted ? 'Music Off <kbd>N</kbd>' : 'Music <kbd>N</kbd>';
  toolbarMuteBtn.classList.toggle('muted', snap.muted);
  toolbarMuteBtn.innerHTML = snap.muted ? 'SFX Off <kbd>M</kbd>' : 'SFX <kbd>M</kbd>';

  if (inMatchEnd) {
    const playerWon = snap.playerRounds > snap.aiRounds;
    matchEndLabel.textContent =
      snap.mode === 'arcade' && playerWon && snap.arcadeStage === 3
        ? 'ARCADE CHAMPION!'
        : playerWon
          ? `VICTORY · ${snap.playerRounds}-${snap.aiRounds}`
          : `DEFEAT · ${snap.playerRounds}-${snap.aiRounds}`;
  }

  gamepadIndicator.classList.toggle('connected', snap.gamepadConnected);
  gamepadText.textContent = snap.gamepadConnected ? `${snap.gamepadLabel}` : 'No Gamepad';
}

const engine = new GameEngine(sceneContainer, {
  onStateChange: syncUI,
  onXRSessionChange: (active, hasDomOverlay) => {
    xrOverlay.hidden = !(active && hasDomOverlay);
    syncUI(engine.getSnapshot());
  },
  onNotice: (msg) => showToast(msg, 2200),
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
}

async function handleEnterAR(trigger: HTMLButtonElement): Promise<void> {
  blurButton(trigger);
  if (!arSupported) {
    showToast('WebXR immersive-ar requires Android XR / XREAL AURA Chrome over HTTPS.');
    return;
  }
  try {
    await engine.enterAR(xrOverlay);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to start immersive-ar session.';
    showToast(`AR session error: ${msg}`, 4200);
  }
}

// Mode & Fighter selectors
modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    blurButton(btn);
    const mode = btn.dataset.mode as GameMode | undefined;
    if (mode) engine.setGameMode(mode);
  });
});

fighterButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    blurButton(btn);
    const key = btn.dataset.fighter as MonsterKey | undefined;
    if (key) engine.setPlayerMonster(key);
  });
});

// Primary CTAs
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

// Toolbar actions
dojoDummyBtn.addEventListener('click', () => {
  blurButton(dojoDummyBtn);
  engine.cycleDojoDummy();
});
dojoSpecialBtn.addEventListener('click', () => {
  blurButton(dojoSpecialBtn);
  engine.fillDojoSpecial();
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

// XR DOM overlay bar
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
xrRecenterBtn.addEventListener('click', () => {
  blurButton(xrRecenterBtn);
  engine.recenterArena();
});
xrExitBtn.addEventListener('click', () => {
  blurButton(xrExitBtn);
  void engine.exitAR();
});

window.addEventListener('keydown', (e) => {
  if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) {
    controlsVisible = !controlsVisible;
    syncUI(engine.getSnapshot());
  }
});

window.addEventListener('gamepadconnected', (e) => {
  showToast(`Gamepad connected: ${e.gamepad.id.slice(0, 32)}`, 2600);
});

window.addEventListener('gamepaddisconnected', () => {
  showToast('Gamepad disconnected — Keyboard controls active.', 2600);
});

syncUI(engine.getSnapshot());
void detectAR();
