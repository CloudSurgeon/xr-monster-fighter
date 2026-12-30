import './style.css';
import { GameEngine } from './game/GameEngine';
import type { HudSnapshot } from './game/GameEngine';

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
const controlsStrip = getEl<HTMLElement>('controls-strip');
const toast = getEl<HTMLDivElement>('toast');
const xrOverlay = getEl<HTMLDivElement>('xr-overlay');

const xrStatusText = getEl<HTMLParagraphElement>('xr-status-text');
const enterArBtn = getEl<HTMLButtonElement>('enter-ar-btn');
const toolbarArBtn = getEl<HTMLButtonElement>('toolbar-ar-btn');
const playDesktopBtn = getEl<HTMLButtonElement>('play-desktop-btn');
const rematchBtn = getEl<HTMLButtonElement>('rematch-btn');

const gamepadIndicator = getEl<HTMLSpanElement>('gamepad-indicator');
const gamepadText = getEl<HTMLSpanElement>('gamepad-text');
const toolbarRecenterBtn = getEl<HTMLButtonElement>('toolbar-recenter-btn');
const toolbarRestartBtn = getEl<HTMLButtonElement>('toolbar-restart-btn');
const toolbarMuteBtn = getEl<HTMLButtonElement>('toolbar-mute-btn');
const toolbarControlsBtn = getEl<HTMLButtonElement>('toolbar-controls-btn');

const xrRecenterBtn = getEl<HTMLButtonElement>('xr-recenter-btn');
const xrExitBtn = getEl<HTMLButtonElement>('xr-exit-btn');

let toastTimer: number | null = null;
let arSupported = false;
let controlsVisible = true;

function showToast(message: string, durationMs: number = 3200): void {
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
  // Prevent Space (Dash) from clicking the last focused UI button
  btn.blur();
}

function syncUI(snap: HudSnapshot): void {
  const inTitle = snap.phase === 'title';
  const inMatchEnd = snap.phase === 'match_end';

  titleOverlay.hidden = !inTitle || snap.xrActive;
  matchToolbar.hidden = inTitle || snap.xrActive;
  controlsStrip.hidden = inTitle || snap.xrActive || !controlsVisible;
  matchEndActions.hidden = !inMatchEnd || snap.xrActive;

  if (inMatchEnd) {
    const playerWon = snap.playerRounds > snap.aiRounds;
    matchEndLabel.textContent = playerWon
      ? `VICTORY · ${snap.playerRounds}-${snap.aiRounds}`
      : `DEFEAT · ${snap.playerRounds}-${snap.aiRounds}`;
  }

  gamepadIndicator.classList.toggle('connected', snap.gamepadConnected);
  gamepadText.textContent = snap.gamepadConnected
    ? `${snap.gamepadLabel}`
    : 'No Gamepad · Keyboard Ready';

  toolbarMuteBtn.innerHTML = snap.muted ? 'Unmute <kbd>M</kbd>' : 'Mute <kbd>M</kbd>';
}

const engine = new GameEngine(sceneContainer, {
  onStateChange: syncUI,
  onXRSessionChange: (active, hasDomOverlay) => {
    xrOverlay.hidden = !(active && hasDomOverlay);
    syncUI(engine.getSnapshot());
  },
});

async function detectAR(): Promise<void> {
  arSupported = await engine.checkXRSupport();
  if (arSupported) {
    xrStatusText.textContent = 'WebXR immersive-ar ready for XREAL AURA';
    xrStatusText.classList.add('ready');
    enterArBtn.disabled = false;
    toolbarArBtn.hidden = false;
  } else {
    xrStatusText.textContent =
      'WebXR AR not available in this browser — use Desktop 3D or open on XREAL AURA over HTTPS';
    xrStatusText.classList.remove('ready');
    toolbarArBtn.textContent = 'AR Unavailable';
    toolbarArBtn.disabled = true;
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

enterArBtn.addEventListener('click', () => {
  void handleEnterAR(enterArBtn);
});

toolbarArBtn.addEventListener('click', () => {
  void handleEnterAR(toolbarArBtn);
});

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

toolbarRecenterBtn.addEventListener('click', () => {
  blurButton(toolbarRecenterBtn);
  engine.recenterArena();
});

toolbarRestartBtn.addEventListener('click', () => {
  blurButton(toolbarRestartBtn);
  engine.restartMatch();
});

toolbarMuteBtn.addEventListener('click', () => {
  blurButton(toolbarMuteBtn);
  engine.toggleMute();
});

toolbarControlsBtn.addEventListener('click', () => {
  blurButton(toolbarControlsBtn);
  controlsVisible = !controlsVisible;
  syncUI(engine.getSnapshot());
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

// Expose read-only gamepad connection toast feedback
window.addEventListener('gamepadconnected', (e) => {
  showToast(`Gamepad connected: ${e.gamepad.id.slice(0, 32)}`, 2600);
});

window.addEventListener('gamepaddisconnected', () => {
  showToast('Gamepad disconnected — Keyboard controls active.', 2600);
});

syncUI(engine.getSnapshot());
void detectAR();
