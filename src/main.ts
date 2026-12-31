import './style.css';
import { GameEngine } from './game/GameEngine';
import type { HudSnapshot } from './game/GameEngine';
import { MONSTER_ROSTER } from './game/roster';
import type { MonsterKey } from './game/roster';
import type { GameMode, PracticeChecklist } from './game/types';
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
const titleControllerBtn = getEl<HTMLButtonElement>('title-controller-btn');
const titlePadDot = getEl<HTMLSpanElement>('title-pad-dot');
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

const controllerTesterModal = getEl<HTMLDivElement>('controller-tester-modal');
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

const gamepadIndicator = getEl<HTMLButtonElement>('gamepad-indicator');
const gamepadText = getEl<HTMLSpanElement>('gamepad-text');
const modeBadge = getEl<HTMLSpanElement>('mode-badge');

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
const xrInputsBtn = getEl<HTMLButtonElement>('xr-inputs-btn');
const xrRecenterBtn = getEl<HTMLButtonElement>('xr-recenter-btn');
const xrExitBtn = getEl<HTMLButtonElement>('xr-exit-btn');

const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mode]'));
const fighterButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-fighter]'));
const checklistItems = Array.from(
  practiceChecklistEl.querySelectorAll<HTMLLIElement>('li[data-check]'),
);

let toastTimer: number | null = null;
let arSupported = false;
let controlsVisible = true;
let lastTapeSig = '';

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
});

function syncUI(snap: HudSnapshot): void {
  const inTitle = snap.phase === 'title';
  const inMatchEnd = snap.phase === 'match_end';
  const inPractice = snap.mode === 'training' && !inTitle;

  titleOverlay.hidden = !inTitle || snap.xrActive || snap.placementActive || snap.controllerTesterOpen;
  matchToolbar.hidden = inTitle || snap.xrActive;
  practicePanel.hidden = !inPractice || snap.xrActive || snap.placementActive || snap.controllerTesterOpen;
  placementBar.hidden = !snap.placementActive || snap.xrActive || snap.controllerTesterOpen;
  controllerTesterModal.hidden = !snap.controllerTesterOpen || snap.xrActive;
  controlsStrip.hidden =
    inTitle || snap.xrActive || snap.placementActive || snap.controllerTesterOpen || !controlsVisible;
  matchEndActions.hidden =
    !inMatchEnd || snap.xrActive || snap.placementActive || snap.controllerTesterOpen;

  modeButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === snap.mode);
  });
  fighterButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fighter === snap.playerMonsterKey);
  });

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
    modeBadge.textContent = `ARCADE ${snap.arcadeStage}/3`;
  } else {
    modeBadge.textContent = 'QUICK DUEL';
  }

  toolbarScaleLabel.textContent = `${snap.arenaScale.toFixed(1)}×`;
  toolbarMusicBtn.classList.toggle('muted', snap.musicMuted);
  toolbarMusicBtn.innerHTML = snap.musicMuted ? 'Music Off <kbd>N</kbd>' : 'Music <kbd>N</kbd>';
  toolbarMuteBtn.classList.toggle('muted', snap.muted);
  toolbarMuteBtn.innerHTML = snap.muted ? 'SFX Off <kbd>M</kbd>' : 'SFX <kbd>M</kbd>';
  xrInputsBtn.classList.toggle('muted', !snap.hudInputTelemetryEnabled);

  tester.setHudTelemetryChecked(snap.hudInputTelemetryEnabled);
  tester.setDeadzoneValue(snap.deadzone);

  if (inMatchEnd) {
    const playerWon = snap.playerRounds > snap.aiRounds;
    matchEndLabel.textContent =
      snap.mode === 'arcade' && playerWon && snap.arcadeStage === 3
        ? 'ARCADE CHAMPION!'
        : playerWon
          ? `VICTORY · ${snap.playerRounds}-${snap.aiRounds}`
          : `DEFEAT · ${snap.playerRounds}-${snap.aiRounds}`;
  }

  titlePadDot.classList.toggle('connected', snap.gamepadConnected);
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
  onDiagnostics: (diag) => tester.update(diag),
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

// Primary CTAs & Controller Tester triggers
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
if (!window.isSecureContext) {
  showToast(
    'Not HTTPS — Chrome blocks Bluetooth Gamepad & WebXR on http:// LAN URLs. Open https:// instead.',
    6500,
  );
}
void detectAR();
