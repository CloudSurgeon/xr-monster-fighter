import {
  createEmptyBridgeButtons,
  type BridgeGamepadButtons,
  type BridgeGamepadPayload,
} from './input/RemoteGamepadBridge';

type DpadKey = 'up' | 'down' | 'left' | 'right';
type ButtonKey = keyof BridgeGamepadButtons;

const dotEl = document.getElementById('relay-dot') as HTMLSpanElement;
const statusEl = document.getElementById('relay-status') as HTMLDivElement;
const deviceEl = document.getElementById('relay-device') as HTMLDivElement;
const packetsEl = document.getElementById('relay-packets') as HTMLSpanElement;
const readoutEl = document.getElementById('relay-readout') as HTMLDivElement;
const stickCanvas = document.getElementById('stick-canvas') as HTMLCanvasElement;
const stickCtx = stickCanvas.getContext('2d');

const dpadButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-dpad]'));
const actionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-btn]'));

const touchDpad: Record<DpadKey, boolean> = { up: false, down: false, left: false, right: false };
const touchBtns: BridgeGamepadButtons = createEmptyBridgeButtons();
const keysDown = new Set<string>();

let packetCount = 0;
let inFlight = false;
let pendingJson: string | null = null;
let lastSentJson = '';
let lastPushAt = 0;
let pushOk = false;
let hasError = false;

function snapAxis(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const clamped = Math.max(-1, Math.min(1, v));
  return Math.abs(clamped) < 0.04 ? 0 : Math.round(clamped * 1000) / 1000;
}

function decodeHatAxis(val: number): { neg: boolean; pos: boolean } {
  return { neg: val < -0.5, pos: val > 0.5 };
}

function decodeGamepadDpad(gp: Gamepad): { up: boolean; down: boolean; left: boolean; right: boolean } {
  let up = Boolean(gp.buttons[12]?.pressed);
  let down = Boolean(gp.buttons[13]?.pressed);
  let left = Boolean(gp.buttons[14]?.pressed);
  let right = Boolean(gp.buttons[15]?.pressed);

  if (gp.axes.length >= 8) {
    const h6 = decodeHatAxis(gp.axes[6] ?? 0);
    const h7 = decodeHatAxis(gp.axes[7] ?? 0);
    left = left || h6.neg;
    right = right || h6.pos;
    up = up || h7.neg;
    down = down || h7.pos;
  }
  if (gp.mapping !== 'standard' && gp.axes.length === 6) {
    const h4 = decodeHatAxis(gp.axes[4] ?? 0);
    const h5 = decodeHatAxis(gp.axes[5] ?? 0);
    left = left || h4.neg;
    right = right || h4.pos;
    up = up || h5.neg;
    down = down || h5.pos;
  }
  return { up, down, left, right };
}

function pickActiveGamepad(): Gamepad | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return null;
  }
  const pads = navigator.getGamepads();
  let best: Gamepad | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < pads.length; i += 1) {
    const gp = pads[i];
    if (!gp || !gp.connected) continue;
    let score = gp.mapping === 'standard' ? 100 : 20;
    if (/game\s*controller|gamepad|gamesir|xbox|dualsense|dualshock|pro controller|8bitdo/i.test(gp.id)) {
      score += 50;
    }
    if (/xreal\s+xreal\s+aura/i.test(gp.id)) {
      score -= 120;
    }
    if (score > bestScore) {
      bestScore = score;
      best = gp;
    }
  }
  return best;
}

function flushPush(): void {
  if (inFlight || pendingJson === null) return;
  const body = pendingJson;
  pendingJson = null;
  inFlight = true;

  void fetch('/api/gamepad/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
    .then((res) => {
      if (res.ok) {
        packetCount += 1;
        pushOk = true;
        hasError = false;
      } else {
        hasError = true;
      }
    })
    .catch(() => {
      hasError = true;
    })
    .finally(() => {
      inFlight = false;
      if (pendingJson !== null) {
        flushPush();
      }
    });
}

function enqueuePush(payload: BridgeGamepadPayload, force: boolean): void {
  const sig = JSON.stringify({
    s: payload.source,
    n: payload.deviceName,
    l: payload.leftStick,
    r: payload.rightStick,
    d: payload.dpad,
    b: payload.buttons,
  });
  const now = Date.now();
  if (!force && sig === lastSentJson && now - lastPushAt < 1000) {
    return;
  }
  lastSentJson = sig;
  lastPushAt = now;
  pendingJson = JSON.stringify(payload);
  flushPush();
}

function bindHoldButton(el: HTMLButtonElement, onChange: (down: boolean) => void): void {
  const activePointers = new Set<number>();
  const setDown = (down: boolean) => {
    el.classList.toggle('pressed', down);
    onChange(down);
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    activePointers.add(e.pointerId);
    setDown(true);
  });
  const release = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) setDown(false);
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('lostpointercapture', () => {
    activePointers.clear();
    setDown(false);
  });
}

for (const btn of dpadButtons) {
  const dir = btn.dataset.dpad as DpadKey | undefined;
  if (!dir) continue;
  bindHoldButton(btn, (down) => {
    touchDpad[dir] = down;
  });
}

for (const btn of actionButtons) {
  const key = btn.dataset.btn as ButtonKey | undefined;
  if (!key) continue;
  bindHoldButton(btn, (down) => {
    touchBtns[key] = down;
  });
}

window.addEventListener('keydown', (e) => {
  if (
    e.code === 'ArrowUp' ||
    e.code === 'ArrowDown' ||
    e.code === 'ArrowLeft' ||
    e.code === 'ArrowRight' ||
    e.code === 'Space'
  ) {
    e.preventDefault();
  }
  keysDown.add(e.code);
});
window.addEventListener('keyup', (e) => {
  keysDown.delete(e.code);
});
window.addEventListener('blur', () => {
  keysDown.clear();
});

function drawStick(lx: number, ly: number, dpad: BridgeGamepadPayload['dpad']): void {
  if (!stickCtx) return;
  const w = stickCanvas.width;
  const h = stickCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const r = w * 0.42;

  stickCtx.clearRect(0, 0, w, h);

  stickCtx.strokeStyle = 'rgba(0, 245, 255, 0.25)';
  stickCtx.lineWidth = 1.5;
  stickCtx.beginPath();
  stickCtx.arc(cx, cy, r, 0, Math.PI * 2);
  stickCtx.stroke();

  stickCtx.beginPath();
  stickCtx.moveTo(cx - r, cy);
  stickCtx.lineTo(cx + r, cy);
  stickCtx.moveTo(cx, cy - r);
  stickCtx.lineTo(cx, cy + r);
  stickCtx.stroke();

  const dx = lx !== 0 ? lx : dpad.right ? 1 : dpad.left ? -1 : 0;
  const dy = ly !== 0 ? ly : dpad.down ? 1 : dpad.up ? -1 : 0;
  const mag = Math.hypot(dx, dy);
  const px = cx + (mag > 1 ? dx / mag : dx) * r * 0.85;
  const py = cy + (mag > 1 ? dy / mag : dy) * r * 0.85;

  stickCtx.fillStyle = mag > 0.1 ? '#38f9a8' : '#00f5ff';
  stickCtx.beginPath();
  stickCtx.arc(px, py, 9, 0, Math.PI * 2);
  stickCtx.fill();
}

function frame(): void {
  const gp = pickActiveGamepad();
  const gpDpad = gp ? decodeGamepadDpad(gp) : { up: false, down: false, left: false, right: false };

  const dpad = {
    up: gpDpad.up || touchDpad.up || keysDown.has('ArrowUp') || keysDown.has('KeyW'),
    down: gpDpad.down || touchDpad.down || keysDown.has('ArrowDown') || keysDown.has('KeyS'),
    left: gpDpad.left || touchDpad.left || keysDown.has('ArrowLeft') || keysDown.has('KeyA'),
    right: gpDpad.right || touchDpad.right || keysDown.has('ArrowRight') || keysDown.has('KeyD'),
  };

  const buttons: BridgeGamepadButtons = {
    light: Boolean(gp?.buttons[0]?.pressed) || touchBtns.light || keysDown.has('KeyJ'),
    dash: Boolean(gp?.buttons[1]?.pressed) || touchBtns.dash || keysDown.has('Space'),
    heavy: Boolean(gp?.buttons[2]?.pressed) || touchBtns.heavy || keysDown.has('KeyK'),
    specialAlt: Boolean(gp?.buttons[3]?.pressed) || touchBtns.specialAlt,
    block: Boolean(gp?.buttons[4]?.pressed) || touchBtns.block || keysDown.has('KeyL'),
    special: Boolean(gp?.buttons[5]?.pressed) || touchBtns.special || keysDown.has('KeyU'),
    select: Boolean(gp?.buttons[8]?.pressed) || touchBtns.select || keysDown.has('KeyR'),
    start: Boolean(gp?.buttons[9]?.pressed) || touchBtns.start || keysDown.has('Enter'),
    place: Boolean(gp?.buttons[10]?.pressed) || touchBtns.place,
  };

  const leftStick = {
    x: snapAxis(gp?.axes[0] ?? 0),
    y: snapAxis(gp?.axes[1] ?? 0),
  };
  const rightStick = {
    x: snapAxis(gp?.axes[2] ?? 0),
    y: snapAxis(gp?.axes[3] ?? 0),
  };

  const deviceName = gp ? gp.id : 'Companion Touch/Keys';
  const payload: BridgeGamepadPayload = {
    source: 'web-relay',
    deviceName,
    timestamp: Date.now(),
    leftStick,
    rightStick,
    dpad,
    buttons,
    rawButtons: [
      buttons.light,
      buttons.dash,
      buttons.heavy,
      buttons.specialAlt,
      buttons.block,
      buttons.special,
      Boolean(gp?.buttons[6]?.pressed),
      Boolean(gp?.buttons[7]?.pressed),
      buttons.select,
      buttons.start,
      buttons.place,
      Boolean(gp?.buttons[11]?.pressed),
      dpad.up,
      dpad.down,
      dpad.left,
      dpad.right,
    ],
  };

  const activeInput =
    gp !== null ||
    dpad.up ||
    dpad.down ||
    dpad.left ||
    dpad.right ||
    Object.values(buttons).some(Boolean);

  enqueuePush(payload, false);

  dotEl.classList.toggle('live', pushOk && !hasError);
  dotEl.classList.toggle('error', hasError);
  statusEl.textContent = hasError
    ? 'Connection error — check server'
    : pushOk
      ? 'Streaming to AURA ✓'
      : 'Connecting…';
  deviceEl.textContent = gp
    ? `Gamepad: ${gp.id.slice(0, 48)}`
    : activeInput
      ? 'Streaming touch / keyboard input'
      : 'Pair a gamepad here or use touch / keyboard';
  packetsEl.textContent = `${packetCount} pkts`;

  const dpStr = `${dpad.up ? 'U' : ''}${dpad.down ? 'D' : ''}${dpad.left ? 'L' : ''}${dpad.right ? 'R' : ''}` || '-';
  const activeBtnLabels = Object.entries(buttons)
    .filter(([, v]) => v)
    .map(([k]) => k)
    .join(',');
  readoutEl.innerHTML = `L: ${leftStick.x.toFixed(2)}, ${leftStick.y.toFixed(2)}<br />DP: ${dpStr}<br />BTN: ${activeBtnLabels || '-'}`;

  drawStick(leftStick.x, leftStick.y, dpad);
  window.requestAnimationFrame(frame);
}

window.requestAnimationFrame(frame);
