import type {
  InputDebugSnapshot,
  InputKeyEventDebugInfo,
  InputPollResult,
} from '../input/InputManager';
import type { RemoteBridgeDebugState } from '../input/RemoteGamepadBridge';

export interface AuraDebugEvent {
  seq: number;
  tMs: number;
  iso: string;
  xrActive: boolean;
  category: string;
  message: string;
  data?: unknown;
}

export interface AuraEngineDebugState {
  phase: string;
  mode: string;
  xrActive: boolean;
  hasDomOverlay: boolean;
  pauseMenuOpen: boolean;
  pauseMenuIndex: number;
  placementActive: boolean;
  controllerTesterOpen: boolean;
  xrVisibilityState: string | null;
  cameraQuat: [number, number, number, number];
  arenaQuat: [number, number, number, number];
}

export interface AuraDebugGlobalApi {
  summary: () => Record<string, unknown>;
  dump: (limit?: number) => string;
  report: () => string;
  download: () => void;
  verbose: (on?: boolean) => boolean;
  enabled: (on?: boolean) => boolean;
  clear: () => void;
  getEngineState: () => AuraEngineDebugState | null;
  hidInfo: () => unknown;
  bridgeInfo: () => RemoteBridgeDebugState | null;
  readonly events: readonly AuraDebugEvent[];
}

export interface InputDebuggerOptions {
  getEngineState: () => AuraEngineDebugState;
  getInputSnapshot: () => InputDebugSnapshot;
  consoleEnabled?: boolean;
}

interface ArStats {
  startedAtMs: number;
  frames: number;
  gamepadChanges: number;
  xrSourceChanges: number;
  keyEvents: number;
  wheelEvents: number;
  pointerDowns: number;
  pointerMoves: number;
  xrSelects: number;
  xrSqueezes: number;
  initialTimestamps: Record<number, number>;
  timestampsAdvanced: Record<number, boolean>;
}

interface RawPadDigest {
  index: number;
  id: string;
  mapping: string;
  timestamp: number;
  axes: number[];
  pressedButtons: number[];
  nonZeroButtons: Array<{ index: number; value: number }>;
}

interface RawXrDigest {
  index: number;
  handedness: string;
  targetRayMode: string;
  profiles: string[];
  hasGamepad: boolean;
  axes: number[];
  pressedButtons: number[];
}

interface ExtendedXRSessionInfo {
  visibilityState?: string;
  environmentBlendMode?: string;
  interactionMode?: string;
  domOverlayState?: unknown;
  enabledFeatures?: Iterable<string> | ArrayLike<string>;
}

interface LegacyNav extends Navigator {
  webkitGetGamepads?: () => ArrayLike<Gamepad | null>;
}

const DEBUG_STORAGE_KEY = 'aura-arena-devtools-debug';
const MAX_EVENTS = 300;
const AXIS_LOG_THROTTLE_MS = 100;
const AXIS_LOG_VERBOSE_THROTTLE_MS = 32;
const HEARTBEAT_INTERVAL_S = 3.0;
const POINTER_MOVE_FLUSH_INTERVAL_MS = 1000;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function quantizeAxis(n: number): number {
  return Math.abs(n) < 0.04 ? 0 : Math.round(n * 20) / 20;
}

function createEmptyArStats(nowMs: number = 0): ArStats {
  return {
    startedAtMs: nowMs,
    frames: 0,
    gamepadChanges: 0,
    xrSourceChanges: 0,
    keyEvents: 0,
    wheelEvents: 0,
    pointerDowns: 0,
    pointerMoves: 0,
    xrSelects: 0,
    xrSqueezes: 0,
    initialTimestamps: {},
    timestampsAdvanced: {},
  };
}

function getGamepadsList(): ArrayLike<Gamepad | null> {
  if (typeof navigator === 'undefined') return [];
  if (typeof navigator.getGamepads === 'function') {
    return navigator.getGamepads();
  }
  const legacy = navigator as LegacyNav;
  if (typeof legacy.webkitGetGamepads === 'function') {
    return legacy.webkitGetGamepads();
  }
  return [];
}

function describeActiveElement(): string {
  if (typeof document === 'undefined' || !document.activeElement) return 'none';
  const el = document.activeElement as HTMLElement;
  const tag = (el.tagName || 'unknown').toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  return `${tag}${id}`;
}

function getEnvironmentSnapshot(): Record<string, unknown> {
  return {
    isSecureContext: typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false,
    hasFocus: typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : false,
    documentVisibility: typeof document !== 'undefined' ? document.visibilityState : 'unknown',
    activeElement: describeActiveElement(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
    url: typeof window !== 'undefined' && window.location ? window.location.href : '',
  };
}

function loadStoredConsoleEnabled(): boolean | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DEBUG_STORAGE_KEY);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // Ignore storage access failures in private/sandboxed contexts
  }
  return null;
}

function saveStoredConsoleEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEBUG_STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore storage access failures
  }
}

export class InputDebugger {
  private readonly getEngineStateFn: () => AuraEngineDebugState;
  private readonly getInputSnapshotFn: () => InputDebugSnapshot;
  private readonly startPerfMs: number;
  private readonly ringBuffer: AuraDebugEvent[] = [];
  private nextSeq = 1;
  private consoleEnabled: boolean;
  private verboseMode = false;
  private bannerPrinted = false;
  private disposed = false;

  private arStats: ArStats = createEmptyArStats(0);
  private lastRawDiscreteSig = '';
  private lastRawAxisSig = '';
  private lastXrSig = '';
  private lastDecodedSig = '';
  private lastAxisLogAtMs = 0;
  private heartbeatTimerS = 0;

  private pendingPointerMoves = 0;
  private lastPointerMoveFlushMs = 0;
  private lastPointerType = '';
  private lastPointerMoveX = 0;
  private lastPointerMoveY = 0;

  private readonly onFocusBound: () => void;
  private readonly onBlurBound: () => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onDocVisibilityBound: () => void;
  private listenersAttached = false;

  private readonly api: AuraDebugGlobalApi;

  constructor(options: InputDebuggerOptions) {
    this.getEngineStateFn = options.getEngineState;
    this.getInputSnapshotFn = options.getInputSnapshot;
    this.startPerfMs = Date.now();

    if (typeof options.consoleEnabled === 'boolean') {
      this.consoleEnabled = options.consoleEnabled;
    } else {
      const isTestMode =
        typeof import.meta !== 'undefined' &&
        (import.meta as { env?: { MODE?: string } }).env?.MODE === 'test';
      const stored = loadStoredConsoleEnabled();
      this.consoleEnabled = isTestMode ? false : (stored ?? true);
    }

    this.onFocusBound = () => {
      const state = this.safeEngineState();
      this.recordEvent('dom:focus', 'window gained focus', getEnvironmentSnapshot(), state?.xrActive);
    };
    this.onBlurBound = () => {
      const state = this.safeEngineState();
      this.recordEvent('dom:blur', 'window lost focus', getEnvironmentSnapshot(), state?.xrActive);
    };
    this.onWheelBound = (e: WheelEvent) => {
      const state = this.safeEngineState();
      const inAr = Boolean(state?.xrActive);
      if (inAr) this.arStats.wheelEvents += 1;
      if (!inAr && !this.verboseMode) return;
      this.recordEvent(
        'dom:wheel',
        `wheel dx=${round2(e.deltaX)} dy=${round2(e.deltaY)}`,
        {
          deltaX: round2(e.deltaX),
          deltaY: round2(e.deltaY),
          deltaZ: round2(e.deltaZ),
          deltaMode: e.deltaMode,
          isTrusted: e.isTrusted,
        },
        inAr,
      );
    };
    this.onPointerDownBound = (e: PointerEvent) => {
      const state = this.safeEngineState();
      const inAr = Boolean(state?.xrActive);
      if (inAr) this.arStats.pointerDowns += 1;
      if (!inAr && !this.verboseMode) return;
      this.recordEvent(
        'dom:pointerdown',
        `pointerdown type=${e.pointerType} btn=${e.button}`,
        {
          pointerType: e.pointerType,
          button: e.button,
          buttons: e.buttons,
          x: Math.round(e.clientX),
          y: Math.round(e.clientY),
          isTrusted: e.isTrusted,
        },
        inAr,
      );
    };
    this.onPointerMoveBound = (e: PointerEvent) => {
      const state = this.safeEngineState();
      const inAr = Boolean(state?.xrActive);
      if (!inAr && !this.verboseMode) return;
      if (inAr) this.arStats.pointerMoves += 1;
      this.pendingPointerMoves += 1;
      this.lastPointerType = e.pointerType;
      this.lastPointerMoveX = Math.round(e.movementX ?? 0);
      this.lastPointerMoveY = Math.round(e.movementY ?? 0);
      const now = Date.now();
      if (this.verboseMode || now - this.lastPointerMoveFlushMs >= POINTER_MOVE_FLUSH_INTERVAL_MS) {
        this.lastPointerMoveFlushMs = now;
        const count = this.pendingPointerMoves;
        this.pendingPointerMoves = 0;
        this.recordEvent(
          'dom:pointermove',
          `pointermove x${count} type=${this.lastPointerType} d=(${this.lastPointerMoveX},${this.lastPointerMoveY})`,
          {
            count,
            pointerType: this.lastPointerType,
            movementX: this.lastPointerMoveX,
            movementY: this.lastPointerMoveY,
            isTrusted: e.isTrusted,
          },
          inAr,
        );
      }
    };
    this.onDocVisibilityBound = () => {
      const state = this.safeEngineState();
      this.recordEvent(
        'dom:visibilitychange',
        `document.visibilityState=${typeof document !== 'undefined' ? document.visibilityState : 'unknown'}`,
        getEnvironmentSnapshot(),
        state?.xrActive,
      );
    };

    const self = this;
    this.api = {
      summary: () => self.printSummary(),
      dump: (limit = MAX_EVENTS) => self.dumpJson(limit),
      report: () => self.printReport(),
      download: () => self.downloadJson(),
      verbose: (on?: boolean) => self.setVerbose(on),
      enabled: (on?: boolean) => self.setEnabled(on),
      clear: () => self.clear(),
      getEngineState: () => self.safeEngineState(),
      hidInfo: () => {
        const info = self.safeInputSnapshot()?.webHid ?? null;
        if (self.consoleEnabled) {
          console.log('[AURA-DEBUG] WebHID Info:', info);
        }
        return info;
      },
      bridgeInfo: () => {
        const info = self.safeInputSnapshot()?.remoteBridge ?? null;
        if (self.consoleEnabled) {
          console.log('[AURA-DEBUG] AR Bridge Info:', info);
        }
        return info;
      },
      get events(): readonly AuraDebugEvent[] {
        return self.ringBuffer.slice();
      },
    };
  }

  public attachGlobal(): void {
    if (this.disposed) return;
    if (typeof window !== 'undefined') {
      (window as unknown as { __auraDebug?: AuraDebugGlobalApi }).__auraDebug = this.api;
      if (!this.listenersAttached && typeof window.addEventListener === 'function') {
        this.listenersAttached = true;
        window.addEventListener('focus', this.onFocusBound);
        window.addEventListener('blur', this.onBlurBound);
        window.addEventListener('wheel', this.onWheelBound, { passive: true, capture: true });
        window.addEventListener('pointerdown', this.onPointerDownBound, { passive: true, capture: true });
        window.addEventListener('pointermove', this.onPointerMoveBound, { passive: true, capture: true });
      }
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.onDocVisibilityBound);
    }
    if (this.consoleEnabled && !this.bannerPrinted) {
      this.bannerPrinted = true;
      console.info(
        '[AURA-DEBUG] DevTools input/XR debugger active. Run __auraDebug.summary(), __auraDebug.report(), or copy(__auraDebug.dump()) in Console.',
      );
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (typeof window !== 'undefined') {
      if (this.listenersAttached && typeof window.removeEventListener === 'function') {
        this.listenersAttached = false;
        window.removeEventListener('focus', this.onFocusBound);
        window.removeEventListener('blur', this.onBlurBound);
        window.removeEventListener('wheel', this.onWheelBound, true);
        window.removeEventListener('pointerdown', this.onPointerDownBound, true);
        window.removeEventListener('pointermove', this.onPointerMoveBound, true);
      }
      const win = window as unknown as { __auraDebug?: AuraDebugGlobalApi };
      if (win.__auraDebug === this.api) {
        delete win.__auraDebug;
      }
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.onDocVisibilityBound);
    }
  }

  public setEnabled(on?: boolean): boolean {
    if (typeof on === 'boolean') {
      this.consoleEnabled = on;
      saveStoredConsoleEnabled(on);
    }
    return this.consoleEnabled;
  }

  public setVerbose(on?: boolean): boolean {
    if (typeof on === 'boolean') {
      this.verboseMode = on;
    }
    return this.verboseMode;
  }

  public clear(): void {
    this.ringBuffer.length = 0;
    this.arStats = createEmptyArStats(this.safeEngineState()?.xrActive ? Date.now() : 0);
    this.lastRawDiscreteSig = '';
    this.lastRawAxisSig = '';
    this.lastXrSig = '';
    this.lastDecodedSig = '';
    this.pendingPointerMoves = 0;
  }

  public recordEvent(
    category: string,
    message: string,
    data?: unknown,
    xrActiveOverride?: boolean,
  ): void {
    const xrActive = xrActiveOverride ?? Boolean(this.safeEngineState()?.xrActive);
    const now = Date.now();
    const entry: AuraDebugEvent = {
      seq: this.nextSeq++,
      tMs: now - this.startPerfMs,
      iso: new Date(now).toISOString(),
      xrActive,
      category,
      message,
      ...(data !== undefined ? { data } : {}),
    };
    this.ringBuffer.push(entry);
    if (this.ringBuffer.length > MAX_EVENTS) {
      this.ringBuffer.shift();
    }
    if (this.consoleEnabled) {
      const badge = xrActive ? '%c[AURA-DEBUG][AR]' : '%c[AURA-DEBUG][2D]';
      const style = xrActive
        ? 'background:#073642;color:#00f5ff;font-weight:700;padding:1px 5px;border-radius:3px;border:1px solid #ffe44d;'
        : 'background:#1e293b;color:#7dd3fc;font-weight:600;padding:1px 5px;border-radius:3px;';
      if (data !== undefined) {
        console.log(`${badge} ${category}: ${message}`, style, data);
      } else {
        console.log(`${badge} ${category}: ${message}`, style);
      }
    }
  }

  public logKeyEvent(ev: InputKeyEventDebugInfo): void {
    if (ev.repeat && !this.verboseMode) return;
    const state = this.safeEngineState();
    const inAr = Boolean(state?.xrActive);
    if (inAr) this.arStats.keyEvents += 1;
    const env = getEnvironmentSnapshot();
    const msg = `${ev.type} key="${ev.key}" code="${ev.code}" #${ev.keyCode}${ev.androidAction ? ` -> ${ev.androidAction}` : ''}`;
    this.recordEvent(
      `key:${ev.type}`,
      msg,
      {
        ...ev,
        hasFocus: env.hasFocus,
        activeElement: env.activeElement,
      },
      inAr,
    );
  }

  public logGamepadConnection(
    type: 'gamepadconnected' | 'gamepaddisconnected',
    gp: Gamepad,
  ): void {
    this.recordEvent(type, `slot ${gp.index} "${gp.id}" (${gp.axes.length}a/${gp.buttons.length}b)`, {
      index: gp.index,
      id: gp.id,
      mapping: gp.mapping || 'non-standard',
      axes: gp.axes.length,
      buttons: gp.buttons.length,
      timestamp: gp.timestamp,
    });
  }

  public logXRSessionStart(meta: {
    requestedFeatures: unknown;
    useDomOverlay: boolean;
    session: XRSession;
    overlaySupported: boolean;
  }): void {
    const now = Date.now();
    this.arStats = createEmptyArStats(now);
    this.heartbeatTimerS = 0;
    this.lastRawDiscreteSig = '';
    this.lastRawAxisSig = '';
    this.lastXrSig = '';
    this.lastDecodedSig = '';
    this.pendingPointerMoves = 0;

    const pads = getGamepadsList();
    for (let i = 0; i < pads.length; i += 1) {
      const gp = pads[i];
      if (!gp) continue;
      this.arStats.initialTimestamps[gp.index] = gp.timestamp || 0;
      this.arStats.timestampsAdvanced[gp.index] = false;
    }

    const ext = meta.session as unknown as ExtendedXRSessionInfo;
    const enabledFeatures = ext.enabledFeatures
      ? Array.from(ext.enabledFeatures)
      : undefined;
    const env = getEnvironmentSnapshot();
    this.recordEvent(
      'xr:session_start',
      `immersive-ar started (overlay=${meta.overlaySupported}, vis=${ext.visibilityState ?? 'unknown'})`,
      {
        requestedFeatures: meta.requestedFeatures,
        useDomOverlay: meta.useDomOverlay,
        overlaySupported: meta.overlaySupported,
        visibilityState: ext.visibilityState ?? null,
        environmentBlendMode: ext.environmentBlendMode ?? null,
        interactionMode: ext.interactionMode ?? null,
        domOverlayState: ext.domOverlayState ?? null,
        enabledFeatures,
        ...env,
        inputSnapshot: this.safeInputSnapshot(),
      },
      true,
    );
  }

  public logXRSessionEvent(kind: string, detail?: unknown): void {
    if (kind === 'selectstart' || kind === 'selectend') {
      this.arStats.xrSelects += 1;
    } else if (kind === 'squeezestart' || kind === 'squeezeend') {
      this.arStats.xrSqueezes += 1;
    }
    const isError = kind === 'enterAR_error';
    this.recordEvent(
      `xr:${kind}`,
      typeof detail === 'string' ? detail : kind,
      detail,
      isError ? undefined : true,
    );
  }

  public logXRSessionEnd(): void {
    const durationMs = this.arStats.startedAtMs > 0 ? Date.now() - this.arStats.startedAtMs : 0;
    this.recordEvent(
      'xr:session_end',
      `immersive-ar ended (${Math.round(durationMs)}ms, frames=${this.arStats.frames}, gpChg=${this.arStats.gamepadChanges}, xrChg=${this.arStats.xrSourceChanges}, keys=${this.arStats.keyEvents})`,
      {
        durationMs,
        arStats: { ...this.arStats },
      },
      true,
    );
    this.heartbeatTimerS = 0;
  }

  public onPollFrame(
    dt: number,
    engineState: AuraEngineDebugState,
    pollResult: InputPollResult,
    xrSession: XRSession | null,
  ): void {
    const rawGamepads = this.collectRawPadDigests();
    const rawXrSources = this.collectRawXrDigests(xrSession);

    if (engineState.xrActive) {
      this.arStats.frames += 1;
      for (const pad of rawGamepads) {
        if (!(pad.index in this.arStats.initialTimestamps)) {
          this.arStats.initialTimestamps[pad.index] = pad.timestamp;
          this.arStats.timestampsAdvanced[pad.index] = false;
        } else if (
          !this.arStats.timestampsAdvanced[pad.index] &&
          pad.timestamp > this.arStats.initialTimestamps[pad.index]
        ) {
          this.arStats.timestampsAdvanced[pad.index] = true;
          this.recordEvent(
            'xr:gp_timestamp_live',
            `gp:${pad.index} timestamp advanced in AR (+${Math.round(pad.timestamp - this.arStats.initialTimestamps[pad.index])}ms)`,
            {
              index: pad.index,
              id: pad.id,
              initialTimestamp: this.arStats.initialTimestamps[pad.index],
              timestamp: pad.timestamp,
              axes: pad.axes,
              pressedButtons: pad.pressedButtons,
            },
            true,
          );
        }
      }
    }

    const rawDiscreteSig = rawGamepads
      .map((p) => `${p.index}:${p.id.slice(0, 16)}:b[${p.pressedButtons.join(',')}]`)
      .join('|');
    const rawAxisSig = rawGamepads
      .map((p) => `${p.index}:a[${p.axes.map(quantizeAxis).join(',')}]`)
      .join('|');
    const xrSig = rawXrSources
      .map(
        (s) =>
          `${s.index}:${s.targetRayMode}:${s.profiles.join('+')}:a[${s.axes.map(quantizeAxis).join(',')}]:b[${s.pressedButtons.join(',')}]`,
      )
      .join('|');

    const navFlags: string[] = [];
    if (pollResult.navUp) navFlags.push('U');
    if (pollResult.navDown) navFlags.push('D');
    if (pollResult.navLeft) navFlags.push('L');
    if (pollResult.navRight) navFlags.push('R');
    if (pollResult.navConfirm) navFlags.push('OK');
    if (pollResult.navBack) navFlags.push('BACK');

    const actFlags: string[] = [];
    if (pollResult.fighterInput.lightPressed) actFlags.push('L');
    if (pollResult.fighterInput.heavyPressed) actFlags.push('H');
    if (pollResult.fighterInput.dashPressed) actFlags.push('D');
    if (pollResult.fighterInput.blockHeld) actFlags.push('BLK');
    if (pollResult.fighterInput.specialPressed) actFlags.push('SP');
    if (pollResult.pausePressed) actFlags.push('PAUSE');
    if (pollResult.recenterRequested) actFlags.push('REC');

    const decodedSig = `m(${quantizeAxis(pollResult.fighterInput.moveX)},${quantizeAxis(pollResult.fighterInput.moveZ)})|nav[${navFlags.join(',')}]|act[${actFlags.join(',')}]`;

    const discreteChanged =
      rawDiscreteSig !== this.lastRawDiscreteSig ||
      xrSig !== this.lastXrSig ||
      decodedSig !== this.lastDecodedSig;
    const axisChanged = rawAxisSig !== this.lastRawAxisSig;

    if (engineState.xrActive && (rawDiscreteSig !== this.lastRawDiscreteSig || axisChanged)) {
      this.arStats.gamepadChanges += 1;
    }
    if (engineState.xrActive && xrSig !== this.lastXrSig) {
      this.arStats.xrSourceChanges += 1;
    }

    const nowMs = Date.now();
    const minAxisInterval = this.verboseMode ? AXIS_LOG_VERBOSE_THROTTLE_MS : AXIS_LOG_THROTTLE_MS;
    const shouldLog =
      (discreteChanged && this.lastRawDiscreteSig !== '') ||
      (axisChanged && (this.verboseMode || nowMs - this.lastAxisLogAtMs >= minAxisInterval));

    if (shouldLog) {
      this.lastAxisLogAtMs = nowMs;
      const padSummary =
        rawGamepads.length > 0
          ? rawGamepads
              .map(
                (p) =>
                  `gp:${p.index} ax=[${p.axes.map((v) => v.toFixed(2)).join(',')}] btns=[${p.pressedButtons.join(',')}]`,
              )
              .join(' ; ')
          : 'no-gp';
      const msg = `${padSummary} | xr=${rawXrSources.length} | dec: move=(${pollResult.fighterInput.moveX.toFixed(2)},${pollResult.fighterInput.moveZ.toFixed(2)})${navFlags.length > 0 ? ` nav=[${navFlags.join('')}]` : ''}${actFlags.length > 0 ? ` act=[${actFlags.join(',')}]` : ''}`;
      this.recordEvent(
        'poll:delta',
        msg,
        {
          rawGamepads,
          rawXrSources,
          decoded: {
            moveX: round2(pollResult.fighterInput.moveX),
            moveZ: round2(pollResult.fighterInput.moveZ),
            navFlags,
            actFlags,
            gamepadConnected: pollResult.gamepadConnected,
            gamepadLabel: pollResult.gamepadLabel,
          },
          engine: {
            phase: engineState.phase,
            xrActive: engineState.xrActive,
            pauseMenuOpen: engineState.pauseMenuOpen,
            pauseMenuIndex: engineState.pauseMenuIndex,
          },
          focus: getEnvironmentSnapshot(),
        },
        engineState.xrActive,
      );
    }

    this.lastRawDiscreteSig = rawDiscreteSig;
    this.lastRawAxisSig = rawAxisSig;
    this.lastXrSig = xrSig;
    this.lastDecodedSig = decodedSig;

    if (engineState.xrActive) {
      this.heartbeatTimerS += dt;
      if (this.heartbeatTimerS >= HEARTBEAT_INTERVAL_S) {
        this.heartbeatTimerS = 0;
        const env = getEnvironmentSnapshot();
        const padHeartbeats = rawGamepads.map((p) => ({
          index: p.index,
          id: p.id,
          tsDelta: Math.round(p.timestamp - (this.arStats.initialTimestamps[p.index] ?? p.timestamp)),
          axes: p.axes,
          pressed: p.pressedButtons,
        }));
        this.recordEvent(
          'xr:heartbeat',
          `frames=${this.arStats.frames} focus=${env.hasFocus} docVis=${env.documentVisibility} xrVis=${engineState.xrVisibilityState ?? 'unknown'} phase=${engineState.phase} paused=${engineState.pauseMenuOpen}`,
          {
            frames: this.arStats.frames,
            hasFocus: env.hasFocus,
            docVis: env.documentVisibility,
            xrVis: engineState.xrVisibilityState,
            phase: engineState.phase,
            pauseMenuOpen: engineState.pauseMenuOpen,
            pads: padHeartbeats,
            rawXrSources,
            arStats: { ...this.arStats },
          },
          true,
        );
      }
    } else {
      this.heartbeatTimerS = 0;
    }
  }

  public getSummaryData(): Record<string, unknown> {
    const environment = getEnvironmentSnapshot();
    const engineState = this.safeEngineState();
    const inputSnapshot = this.safeInputSnapshot();
    return {
      generatedAt: new Date().toISOString(),
      environment,
      engineState,
      inputSnapshot,
      arStats: { ...this.arStats },
      eventCount: this.ringBuffer.length,
    };
  }

  public printSummary(): Record<string, unknown> {
    const data = this.getSummaryData();
    const inputSnapshot = data.inputSnapshot as InputDebugSnapshot | null;
    if (typeof console.group === 'function') {
      console.group('[AURA-DEBUG] Live Summary');
      if (inputSnapshot && typeof console.table === 'function') {
        console.log('Raw & Scored Gamepad/XR Candidates:');
        console.table(
          inputSnapshot.candidates.map((c) => ({
            key: c.key,
            active: c.active,
            score: c.score,
            suspect: c.isSuspect,
            mapping: c.mapping,
            axes: c.axes.join(','),
            pressed: c.pressedButtons.join(','),
            ts: Math.round(c.timestamp),
            id: c.id,
          })),
        );
        console.log('Raw XRInputSources (pre-filter):');
        console.table(
          inputSnapshot.rawXrSources.map((s) => ({
            index: s.index,
            accepted: s.acceptedByFilter,
            ray: s.targetRayMode,
            hand: s.handedness,
            hasHand: s.hasHand,
            profiles: s.profiles.join(','),
            axes: s.axes.join(','),
            pressed: s.pressedButtons.join(','),
          })),
        );
      }
      console.log('Engine State:', data.engineState);
      console.log('Environment:', data.environment);
      console.log('AR Stats:', data.arStats);
      if (typeof console.groupEnd === 'function') console.groupEnd();
    }
    return data;
  }

  public dumpJson(limit: number = MAX_EVENTS): string {
    const safeLimit = Math.max(1, Math.min(MAX_EVENTS, Math.floor(limit)));
    return JSON.stringify(
      {
        ...this.getSummaryData(),
        events: this.ringBuffer.slice(-safeLimit),
      },
      null,
      2,
    );
  }

  public buildReport(): string {
    const env = getEnvironmentSnapshot();
    const engine = this.safeEngineState();
    const snap = this.safeInputSnapshot();
    const lines: string[] = [
      '=== AURA Arena DevTools Report ===',
      `Time: ${new Date().toISOString()}`,
      `Env: secure=${env.isSecureContext} focus=${env.hasFocus} docVis=${env.documentVisibility} activeEl=${env.activeElement}`,
      `Engine: ${engine ? `phase=${engine.phase} mode=${engine.mode} xrActive=${engine.xrActive} domOverlay=${engine.hasDomOverlay} paused=${engine.pauseMenuOpen} xrVis=${engine.xrVisibilityState}` : 'unavailable'}`,
      `Active Input: key=${snap?.activeKey ?? 'none'} src=${snap?.activeSource ?? 'none'} pinned=${snap?.pinnedDeviceKey ?? 'auto'} line="${snap?.compactDebugLine ?? ''}"`,
      `Candidates (${snap?.candidates.length ?? 0} of ${snap?.rawSlotCount ?? 0} raw slots):`,
    ];

    if (snap) {
      for (const c of snap.candidates) {
        const adv = this.arStats.timestampsAdvanced[c.index];
        lines.push(
          `  ${c.active ? '*' : ' '} ${c.key} score=${c.score} suspect=${c.isSuspect} map=${c.mapping} ts=${Math.round(c.timestamp)}${adv !== undefined ? ` arTsLive=${adv}` : ''} ax=[${c.axes.join(',')}] btn=[${c.pressedButtons.join(',')}] "${c.id}"`,
        );
      }
      lines.push(`Raw XRInputSources (${snap.rawXrSources.length}):`);
      for (const s of snap.rawXrSources) {
        lines.push(
          `  xr:${s.index} accepted=${s.acceptedByFilter} ray=${s.targetRayMode} hand=${s.handedness} hasHand=${s.hasHand} profiles=[${s.profiles.join(',')}] ax=[${s.axes.join(',')}] btn=[${s.pressedButtons.join(',')}]`,
        );
      }
      if (snap.webHid) {
        const wh = snap.webHid;
        lines.push(
          `WebHID: supported=${wh.supported} connected=${wh.connected} reports=${wh.reportCount} lastId=${wh.lastReportId ?? 'none'} stick=(${wh.leftStick.x},${wh.leftStick.y}) dpad=${wh.dpad.up ? 'U' : ''}${wh.dpad.down ? 'D' : ''}${wh.dpad.left ? 'L' : ''}${wh.dpad.right ? 'R' : ''} raw="${wh.lastRawHex}"`,
        );
        for (const d of wh.devices) {
          lines.push(
            `  hid ${d.vendorId}:${d.productId} "${d.productName}" opened=${d.opened} rpts=[${d.compiledReportIds.join(',')}] axes=[${d.axisKeys.join(',')}] hat=${d.hasHat} btns=${d.buttonCount}`,
          );
        }
      }
      if (snap.remoteBridge) {
        const br = snap.remoteBridge;
        lines.push(
          `AR Bridge: stream=${br.streamConnected} active=${br.active} src=${br.source} pkts=${br.packetCount} ageMs=${br.lastPacketAgeMs ?? 'none'} stick=(${br.leftStick.x},${br.leftStick.y}) dpad=${br.dpad.up ? 'U' : ''}${br.dpad.down ? 'D' : ''}${br.dpad.left ? 'L' : ''}${br.dpad.right ? 'R' : ''} "${br.deviceName}"`,
        );
      }
    }

    lines.push(
      `AR Stats: frames=${this.arStats.frames} gpChanges=${this.arStats.gamepadChanges} xrChanges=${this.arStats.xrSourceChanges} keys=${this.arStats.keyEvents} wheels=${this.arStats.wheelEvents} ptrDown=${this.arStats.pointerDowns} ptrMove=${this.arStats.pointerMoves} xrSel=${this.arStats.xrSelects} xrSq=${this.arStats.xrSqueezes}`,
    );
    lines.push(`Recent Events (${Math.min(12, this.ringBuffer.length)} of ${this.ringBuffer.length}):`);
    for (const ev of this.ringBuffer.slice(-12)) {
      lines.push(`  #${ev.seq} [${ev.xrActive ? 'AR' : '2D'}] ${ev.category}: ${ev.message}`);
    }
    return lines.join('\n');
  }

  public printReport(): string {
    const report = this.buildReport();
    if (this.consoleEnabled) {
      console.log(report);
    }
    return report;
  }

  public downloadJson(): void {
    if (
      typeof document === 'undefined' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return;
    }
    const payload = this.dumpJson(MAX_EVENTS);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aura-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body?.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  private safeEngineState(): AuraEngineDebugState | null {
    try {
      return this.getEngineStateFn();
    } catch {
      return null;
    }
  }

  private safeInputSnapshot(): InputDebugSnapshot | null {
    try {
      return this.getInputSnapshotFn();
    } catch {
      return null;
    }
  }

  private collectRawPadDigests(): RawPadDigest[] {
    const out: RawPadDigest[] = [];
    const pads = getGamepadsList();
    for (let i = 0; i < pads.length; i += 1) {
      const gp = pads[i];
      if (!gp || gp.connected === false) continue;
      const pressedButtons: number[] = [];
      const nonZeroButtons: Array<{ index: number; value: number }> = [];
      for (let b = 0; b < gp.buttons.length; b += 1) {
        const btn = gp.buttons[b];
        if (!btn) continue;
        if (btn.pressed) pressedButtons.push(b);
        if (btn.value > 0.05) nonZeroButtons.push({ index: b, value: round2(btn.value) });
      }
      out.push({
        index: gp.index,
        id: gp.id || `Gamepad #${gp.index}`,
        mapping: gp.mapping || 'non-standard',
        timestamp: gp.timestamp || 0,
        axes: Array.from(gp.axes, round2),
        pressedButtons,
        nonZeroButtons,
      });
    }
    return out;
  }

  private collectRawXrDigests(xrSession: XRSession | null): RawXrDigest[] {
    const out: RawXrDigest[] = [];
    if (!xrSession || !xrSession.inputSources) return out;
    for (let i = 0; i < xrSession.inputSources.length; i += 1) {
      const src = xrSession.inputSources[i];
      if (!src) continue;
      const gp = src.gamepad;
      const pressedButtons: number[] = [];
      if (gp) {
        for (let b = 0; b < gp.buttons.length; b += 1) {
          if (gp.buttons[b]?.pressed) pressedButtons.push(b);
        }
      }
      out.push({
        index: i,
        handedness: src.handedness || 'none',
        targetRayMode: src.targetRayMode || 'unknown',
        profiles: src.profiles ? Array.from(src.profiles) : [],
        hasGamepad: Boolean(gp),
        axes: gp ? Array.from(gp.axes, round2) : [],
        pressedButtons,
      });
    }
    return out;
  }
}
