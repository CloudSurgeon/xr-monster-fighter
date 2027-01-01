export type BridgeGamepadSourceKind = 'adb-evdev' | 'web-relay';

export interface BridgeGamepadButtons {
  light: boolean;
  heavy: boolean;
  dash: boolean;
  block: boolean;
  special: boolean;
  specialAlt: boolean;
  select: boolean;
  start: boolean;
  place: boolean;
}

export interface BridgeGamepadPayload {
  source: BridgeGamepadSourceKind;
  deviceName: string;
  timestamp: number;
  leftStick: { x: number; y: number };
  rightStick: { x: number; y: number };
  dpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  buttons: BridgeGamepadButtons;
  rawButtons?: boolean[];
}

export interface RemoteBridgeState {
  streamConnected: boolean;
  active: boolean;
  source: 'none' | BridgeGamepadSourceKind;
  deviceName: string;
  packetCount: number;
  lastReceivedMs: number;
  leftStick: { x: number; y: number };
  rightStick: { x: number; y: number };
  dpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  buttons: BridgeGamepadButtons;
  rawButtons: boolean[];
}

export interface RemoteBridgeDebugState {
  streamConnected: boolean;
  active: boolean;
  source: 'none' | BridgeGamepadSourceKind;
  deviceName: string;
  packetCount: number;
  lastPacketAgeMs: number | null;
  leftStick: { x: number; y: number };
  rightStick: { x: number; y: number };
  dpad: { up: boolean; down: boolean; left: boolean; right: boolean };
}

export const BRIDGE_STALE_TIMEOUT_MS = 3000;
const MAX_INITIAL_ERRORS = 3;

export function createEmptyBridgeButtons(): BridgeGamepadButtons {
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

function clampAxis(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(-1, Math.min(1, val));
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

export function normalizeBridgePayload(raw: unknown): BridgeGamepadPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const source = obj.source;
  if (source !== 'adb-evdev' && source !== 'web-relay') return null;

  const ls = obj.leftStick;
  if (!ls || typeof ls !== 'object') return null;
  const lsObj = ls as Record<string, unknown>;

  const rsObj =
    obj.rightStick && typeof obj.rightStick === 'object'
      ? (obj.rightStick as Record<string, unknown>)
      : null;

  const dpObj =
    obj.dpad && typeof obj.dpad === 'object'
      ? (obj.dpad as Record<string, unknown>)
      : null;

  const btnObj =
    obj.buttons && typeof obj.buttons === 'object'
      ? (obj.buttons as Record<string, unknown>)
      : null;

  const buttons = createEmptyBridgeButtons();
  if (btnObj) {
    buttons.light = Boolean(btnObj.light);
    buttons.heavy = Boolean(btnObj.heavy);
    buttons.dash = Boolean(btnObj.dash);
    buttons.block = Boolean(btnObj.block);
    buttons.special = Boolean(btnObj.special);
    buttons.specialAlt = Boolean(btnObj.specialAlt);
    buttons.select = Boolean(btnObj.select);
    buttons.start = Boolean(btnObj.start);
    buttons.place = Boolean(btnObj.place);
  }

  const rawButtons = Array.isArray(obj.rawButtons)
    ? obj.rawButtons.slice(0, 32).map((b) => Boolean(b))
    : undefined;

  return {
    source,
    deviceName: typeof obj.deviceName === 'string' ? obj.deviceName.slice(0, 128) : '',
    timestamp:
      typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)
        ? obj.timestamp
        : Date.now(),
    leftStick: {
      x: clampAxis(lsObj.x),
      y: clampAxis(lsObj.y),
    },
    rightStick: {
      x: rsObj ? clampAxis(rsObj.x) : 0,
      y: rsObj ? clampAxis(rsObj.y) : 0,
    },
    dpad: {
      up: Boolean(dpObj?.up),
      down: Boolean(dpObj?.down),
      left: Boolean(dpObj?.left),
      right: Boolean(dpObj?.right),
    },
    buttons,
    rawButtons,
  };
}

export class RemoteGamepadBridgeClient {
  private readonly onEvent?: (event: string, detail?: unknown) => void;
  private eventSource: EventSource | null = null;
  private streamConnected = false;
  private openedOnce = false;
  private consecutiveErrors = 0;
  private disposed = false;

  private lastReceivedMs = 0;
  private packetCount = 0;
  private lastSource: 'none' | BridgeGamepadSourceKind = 'none';
  private lastDeviceName = '';
  private lastLeftStick = { x: 0, y: 0 };
  private lastRightStick = { x: 0, y: 0 };
  private lastDpad = { up: false, down: false, left: false, right: false };
  private lastButtons: BridgeGamepadButtons = createEmptyBridgeButtons();
  private lastRawButtons: boolean[] = [];
  private wasActive = false;

  constructor(onEvent?: (event: string, detail?: unknown) => void) {
    this.onEvent = onEvent;
    this.connectIfBrowser();
  }

  private connectIfBrowser(): void {
    if (
      this.disposed ||
      typeof window === 'undefined' ||
      typeof EventSource === 'undefined' ||
      !/^https?:$/.test(window.location?.protocol ?? '')
    ) {
      return;
    }

    try {
      const es = new EventSource('/api/gamepad/stream');
      this.eventSource = es;

      es.onopen = () => {
        if (this.disposed) return;
        this.openedOnce = true;
        this.consecutiveErrors = 0;
        const changed = !this.streamConnected;
        this.streamConnected = true;
        if (changed) {
          this.onEvent?.('bridge:stream_open', { url: '/api/gamepad/stream' });
        }
      };

      es.onmessage = (ev: MessageEvent<string>) => {
        if (this.disposed) return;
        try {
          const parsed = JSON.parse(String(ev.data)) as unknown;
          this.injectPayload(parsed, Date.now());
        } catch {
          // Ignore malformed SSE payloads
        }
      };

      es.onerror = () => {
        if (this.disposed) return;
        const wasConnected = this.streamConnected;
        this.streamConnected = false;
        this.consecutiveErrors += 1;

        if (wasConnected) {
          this.onEvent?.('bridge:disconnected', { openedOnce: this.openedOnce });
        }

        if (!this.openedOnce && this.consecutiveErrors >= MAX_INITIAL_ERRORS) {
          es.close();
          if (this.eventSource === es) {
            this.eventSource = null;
          }
        }
      };
    } catch {
      this.streamConnected = false;
    }
  }

  public injectPayload(raw: unknown, nowMs: number = Date.now()): boolean {
    const normalized = normalizeBridgePayload(raw);
    if (!normalized) return false;

    const prevSource = this.lastSource;
    const prevDevice = this.lastDeviceName;
    this.lastReceivedMs = nowMs;
    this.packetCount += 1;
    this.lastSource = normalized.source;
    this.lastDeviceName = normalized.deviceName;
    this.lastLeftStick = { ...normalized.leftStick };
    this.lastRightStick = { ...normalized.rightStick };
    this.lastDpad = { ...normalized.dpad };
    this.lastButtons = { ...normalized.buttons };
    this.lastRawButtons = normalized.rawButtons ? normalized.rawButtons.slice() : [];

    if (!this.wasActive || prevSource !== normalized.source || prevDevice !== normalized.deviceName) {
      this.wasActive = true;
      this.onEvent?.('bridge:connected', {
        source: normalized.source,
        deviceName: normalized.deviceName,
        packetCount: this.packetCount,
      });
    }
    return true;
  }

  public getState(nowMs: number = Date.now()): RemoteBridgeState {
    const isFresh =
      this.lastReceivedMs > 0 && nowMs - this.lastReceivedMs <= BRIDGE_STALE_TIMEOUT_MS;

    if (!isFresh) {
      if (this.wasActive) {
        this.wasActive = false;
        this.onEvent?.('bridge:stale', {
          source: this.lastSource,
          deviceName: this.lastDeviceName,
          packetCount: this.packetCount,
        });
      }
      return {
        streamConnected: this.streamConnected,
        active: false,
        source: 'none',
        deviceName: this.lastDeviceName,
        packetCount: this.packetCount,
        lastReceivedMs: this.lastReceivedMs,
        leftStick: { x: 0, y: 0 },
        rightStick: { x: 0, y: 0 },
        dpad: { up: false, down: false, left: false, right: false },
        buttons: createEmptyBridgeButtons(),
        rawButtons: [],
      };
    }

    return {
      streamConnected: this.streamConnected,
      active: true,
      source: this.lastSource,
      deviceName: this.lastDeviceName,
      packetCount: this.packetCount,
      lastReceivedMs: this.lastReceivedMs,
      leftStick: { ...this.lastLeftStick },
      rightStick: { ...this.lastRightStick },
      dpad: { ...this.lastDpad },
      buttons: { ...this.lastButtons },
      rawButtons: this.lastRawButtons.slice(),
    };
  }

  public getDebugState(nowMs: number = Date.now()): RemoteBridgeDebugState {
    const state = this.getState(nowMs);
    return {
      streamConnected: state.streamConnected,
      active: state.active,
      source: state.source,
      deviceName: state.deviceName,
      packetCount: state.packetCount,
      lastPacketAgeMs:
        this.lastReceivedMs > 0 ? Math.max(0, Math.round(nowMs - this.lastReceivedMs)) : null,
      leftStick: { x: round3(state.leftStick.x), y: round3(state.leftStick.y) },
      rightStick: { x: round3(state.rightStick.x), y: round3(state.rightStick.y) },
      dpad: { ...state.dpad },
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.streamConnected = false;
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }
}
