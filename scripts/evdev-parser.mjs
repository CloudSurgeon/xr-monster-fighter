/**
 * Pure parser and state tracker for Android `adb shell getevent` output.
 * Zero external dependencies so it runs identically in Node (Termux/desktop) and Vitest.
 */

const EXCLUDE_DEVICE_RE =
  /xreal\s+xreal\s+aura|aura\s*(glasses|hmd|imu|sensor)|touchscreen|touchpad|ts_input|fingerprint|pwrkey|power|volume|headset|jack|gpio-keys|qpnp|pmic|accelerometer|gyroscope|magnetometer/i;

const GAMEPAD_NAME_RE =
  /game\s*controller|gamepad|gamesir|xbox|dualsense|dualshock|8bitdo|pro controller/i;

const XREAL_GAMESIR_RE = /xreal\s+game\s*controller|gamesir/i;

const STRIP_NODE_SUFFIX_RE =
  /\s+(consumer\s+control|system\s+control|keyboard|mouse|touchpad|wireless\s+radio\s+controls?|sensor|motion|audio)$/i;

const AXIS_NORM_SNAP = 0.015;

export function parseGeteventCapabilities(output) {
  const devices = [];
  let current = null;
  let section = null;

  const lines = String(output ?? '').replace(/\r/g, '').split('\n');
  for (const rawLine of lines) {
    const devMatch = /^add device \d+:\s+(\/dev\/input\/event\d+)\s*$/.exec(rawLine);
    if (devMatch) {
      current = {
        path: devMatch[1],
        name: '',
        keyCodes: new Set(),
        absAxes: new Map(),
      };
      devices.push(current);
      section = null;
      continue;
    }

    if (!current) continue;

    const nameMatch = /^\s*name:\s+"(.*)"\s*$/.exec(rawLine);
    if (nameMatch) {
      current.name = nameMatch[1];
      section = null;
      continue;
    }

    const keyHeader = /^\s*KEY \(0001\):(.*)$/.exec(rawLine);
    if (keyHeader) {
      section = 'KEY';
      parseKeyTokens(keyHeader[1], current.keyCodes);
      continue;
    }

    const absHeader = /^\s*ABS \(0003\):(.*)$/.exec(rawLine);
    if (absHeader) {
      section = 'ABS';
      parseAbsLine(absHeader[1], current.absAxes);
      continue;
    }

    // Any other event-type section header (e.g. EV (0000):, REL (0002):, MSC (0004):)
    if (/^\s*[A-Z_]+\s*\([0-9a-fA-F]{4}\):/.test(rawLine)) {
      section = null;
      continue;
    }

    if (/^\s*(input props|events):/i.test(rawLine)) {
      section = null;
      continue;
    }

    if (section === 'KEY') {
      parseKeyTokens(rawLine, current.keyCodes);
    } else if (section === 'ABS') {
      parseAbsLine(rawLine, current.absAxes);
    }
  }

  return devices;
}

function parseKeyTokens(fragment, targetSet) {
  if (!fragment) return;
  const tokens = fragment.trim().split(/\s+/);
  for (const tok of tokens) {
    if (!tok) continue;
    const clean = tok.replace(/\*+$/, '');
    if (/^[0-9a-fA-F]{4}$/.test(clean)) {
      targetSet.add(parseInt(clean, 16));
    }
  }
}

function parseAbsLine(fragment, targetMap) {
  if (!fragment) return;
  const m =
    /^\s*([0-9a-fA-F]{4})\s*:\s*value\s+(-?\d+),\s*min\s+(-?\d+),\s*max\s+(-?\d+)(?:,\s*fuzz\s+(-?\d+))?(?:,\s*flat\s+(-?\d+))?/.exec(
      fragment,
    );
  if (!m) return;
  const code = parseInt(m[1], 16);
  targetMap.set(code, {
    value: parseInt(m[2], 10),
    min: parseInt(m[3], 10),
    max: parseInt(m[4], 10),
    flat: m[6] !== undefined ? parseInt(m[6], 10) : 0,
  });
}

export function scoreEvdevGamepadDevice(dev) {
  const name = dev?.name ?? '';
  const keyCodes = dev?.keyCodes ?? new Set();
  const absAxes = dev?.absAxes ?? new Map();

  const matchesGamepadName = GAMEPAD_NAME_RE.test(name);
  if (EXCLUDE_DEVICE_RE.test(name) && !matchesGamepadName) {
    return -1000;
  }

  // Exclude multi-touch screens (ABS_MT_POSITION_X without BTN_SOUTH)
  if (absAxes.has(0x35) && !keyCodes.has(0x130)) {
    return -1000;
  }

  let score = 0;
  if (XREAL_GAMESIR_RE.test(name)) score += 120;
  else if (matchesGamepadName) score += 80;

  if (absAxes.has(0x00) && absAxes.has(0x01)) score += 40;
  if (absAxes.has(0x10) && absAxes.has(0x11)) score += 35;
  if (keyCodes.has(0x130) || keyCodes.has(0x131)) score += 30;
  if (absAxes.has(0x02) || absAxes.has(0x05) || absAxes.has(0x03) || absAxes.has(0x04)) {
    score += 15;
  }

  return score;
}

function normalizeDevicePrefix(name) {
  let s = String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  while (STRIP_NODE_SUFFIX_RE.test(s)) {
    s = s.replace(STRIP_NODE_SUFFIX_RE, '').trim();
  }
  return s;
}

export function selectGamepadDevices(devices) {
  const scored = (devices ?? [])
    .map((dev) => ({ dev, score: scoreEvdevGamepadDevice(dev) }))
    .filter((entry) => entry.score >= 35)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) return [];

  const primary = scored[0];
  const primaryPrefix = normalizeDevicePrefix(primary.dev.name);
  const selected = [primary.dev];

  for (let i = 1; i < scored.length; i += 1) {
    const cand = scored[i].dev;
    if (!primaryPrefix) continue;
    const candPrefix = normalizeDevicePrefix(cand.name);
    if (
      candPrefix === primaryPrefix ||
      candPrefix.startsWith(`${primaryPrefix} `) ||
      primaryPrefix.startsWith(`${candPrefix} `)
    ) {
      selected.push(cand);
    }
  }

  return selected;
}

export function parseGeteventLine(line, fallbackPath = '') {
  const clean = String(line ?? '').replace(/\r/g, '').trim();
  if (!clean) return null;
  const m =
    /^(?:(\/dev\/input\/event\d+):\s+)?([0-9a-fA-F]{4})\s+([0-9a-fA-F]{4})\s+([0-9a-fA-F]{8})$/.exec(
      clean,
    );
  if (!m) return null;
  return {
    path: m[1] || fallbackPath,
    type: parseInt(m[2], 16),
    code: parseInt(m[3], 16),
    value: parseInt(m[4], 16) | 0,
  };
}

function normalizeAbsValue(raw, info) {
  if (!info || !Number.isFinite(info.min) || !Number.isFinite(info.max) || info.max <= info.min) {
    return 0;
  }
  const norm = ((raw - info.min) / (info.max - info.min)) * 2 - 1;
  const clamped = Math.max(-1, Math.min(1, norm));
  return Math.abs(clamped) < AXIS_NORM_SNAP ? 0 : clamped;
}

function createEmptyButtons() {
  return {
    light: false,
    heavy: false,
    dash: false,
    block: false,
    special: false,
    specialAlt: false,
    select: false,
    start: false,
    place: false,
  };
}

const KEY_TO_RAW_INDEX = new Map([
  [0x130, 0], // BTN_SOUTH / A
  [0x131, 1], // BTN_EAST / B
  [0x133, 2], // BTN_NORTH / X (Android Xbox layout)
  [0x134, 3], // BTN_WEST / Y
  [0x136, 4], // BTN_TL / L1
  [0x137, 5], // BTN_TR / R1
  [0x138, 6], // BTN_TL2 / L2
  [0x139, 7], // BTN_TR2 / R2
  [0x13a, 8], // BTN_SELECT
  [0x09e, 8], // KEY_BACK
  [0x13b, 9], // BTN_START
  [0x13d, 10], // BTN_THUMBL / L3
  [0x13e, 11], // BTN_THUMBR / R3
]);

export class EvdevGamepadTracker {
  constructor(options = {}) {
    this.deviceName = options.deviceName || 'ADB Gamepad';
    this.absAxes = options.absAxes instanceof Map ? options.absAxes : new Map();

    // Auto-select right-stick axis pair: prefer (ABS_RX, ABS_RY) when ABS_Z is absent or rests at trigger -1
    const hasRxRy = this.absAxes.has(0x03) && this.absAxes.has(0x04);
    const hasZRz = this.absAxes.has(0x02) && this.absAxes.has(0x05);
    const zInfo = this.absAxes.get(0x02);
    const zIsTrigger = zInfo ? normalizeAbsValue(zInfo.value, zInfo) < -0.8 : false;

    if (hasRxRy && (!this.absAxes.has(0x02) || zIsTrigger)) {
      this.rightAxisX = 0x03;
      this.rightAxisY = 0x04;
    } else if (hasZRz) {
      this.rightAxisX = 0x02;
      this.rightAxisY = 0x05;
    } else {
      this.rightAxisX = 0x03;
      this.rightAxisY = 0x04;
    }

    this.axisValues = new Map();
    this.hatX = 0;
    this.hatY = 0;
    this.dpadKeys = { up: false, down: false, left: false, right: false };
    this.keyState = new Map();
    this.dirty = false;
  }

  applyEvent(ev) {
    if (!ev) return null;
    if (ev.type === 3) {
      // EV_ABS
      if (ev.code === 0x10) {
        this.hatX = ev.value;
      } else if (ev.code === 0x11) {
        this.hatY = ev.value;
      } else {
        const info = this.absAxes.get(ev.code);
        this.axisValues.set(ev.code, normalizeAbsValue(ev.value, info));
      }
      this.dirty = true;
      return null;
    }

    if (ev.type === 1) {
      // EV_KEY
      const pressed = ev.value > 0;
      if (ev.code === 0x67 || ev.code === 0x220) {
        this.dpadKeys.up = pressed;
      } else if (ev.code === 0x6c || ev.code === 0x221) {
        this.dpadKeys.down = pressed;
      } else if (ev.code === 0x69 || ev.code === 0x222) {
        this.dpadKeys.left = pressed;
      } else if (ev.code === 0x6a || ev.code === 0x223) {
        this.dpadKeys.right = pressed;
      } else {
        this.keyState.set(ev.code, pressed);
      }
      this.dirty = true;
      return null;
    }

    if (ev.type === 0 && ev.code === 0) {
      // SYN_REPORT
      if (!this.dirty) return null;
      this.dirty = false;
      return this.getSnapshot();
    }

    return null;
  }

  getSnapshot() {
    const dpad = {
      up: this.hatY < 0 || this.dpadKeys.up,
      down: this.hatY > 0 || this.dpadKeys.down,
      left: this.hatX < 0 || this.dpadKeys.left,
      right: this.hatX > 0 || this.dpadKeys.right,
    };

    const buttons = createEmptyButtons();
    const rawButtons = new Array(16).fill(false);

    for (const [code, rawIdx] of KEY_TO_RAW_INDEX.entries()) {
      if (this.keyState.get(code)) {
        rawButtons[rawIdx] = true;
      }
    }

    rawButtons[12] = dpad.up;
    rawButtons[13] = dpad.down;
    rawButtons[14] = dpad.left;
    rawButtons[15] = dpad.right;

    buttons.light = rawButtons[0];
    buttons.dash = rawButtons[1];
    buttons.heavy = rawButtons[2];
    buttons.specialAlt = rawButtons[3];
    buttons.block = rawButtons[4];
    buttons.special = rawButtons[5];
    buttons.select = rawButtons[8];
    buttons.start = rawButtons[9];
    buttons.place = rawButtons[10];

    return {
      source: 'adb-evdev',
      deviceName: this.deviceName,
      timestamp: Date.now(),
      leftStick: {
        x: this.axisValues.get(0x00) ?? 0,
        y: this.axisValues.get(0x01) ?? 0,
      },
      rightStick: {
        x: this.axisValues.get(this.rightAxisX) ?? 0,
        y: this.axisValues.get(this.rightAxisY) ?? 0,
      },
      dpad,
      buttons,
      rawButtons,
    };
  }

  resetNeutral() {
    this.axisValues.clear();
    this.hatX = 0;
    this.hatY = 0;
    this.dpadKeys.up = false;
    this.dpadKeys.down = false;
    this.dpadKeys.left = false;
    this.dpadKeys.right = false;
    this.keyState.clear();
    this.dirty = false;
    return this.getSnapshot();
  }
}
