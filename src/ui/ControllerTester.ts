import { DEFAULT_GAMEPAD_BINDINGS } from '../game/types';
import type {
  GamepadBindings,
  GamepadDiagnosticsSnapshot,
  RemappableAction,
} from '../game/types';

export interface ControllerTesterCallbacks {
  onClose: () => void;
  onDeadzoneChange: (value: number) => void;
  onTestRumble: (pattern: 'light' | 'heavy' | 'sweep') => boolean;
  onToggleHudTelemetry: (enabled: boolean) => void;
  onSelectDevice: (key: string | null) => void;
  onRescan: () => void;
  onBindAction: (action: RemappableAction, buttonIndex: number) => void;
  onResetBindings: () => void;
  onOpenBridgeHelp?: () => void;
}

interface MappedPadDef {
  id: string;
  action?: RemappableAction;
  fixedIndex?: number;
  label: string;
  role: string;
}

const MAPPED_PADS: readonly MappedPadDef[] = [
  { id: 'light', action: 'light', label: 'A', role: 'Light ×3' },
  { id: 'heavy', action: 'heavy', label: 'X', role: 'Heavy' },
  { id: 'dash', action: 'dash', label: 'B', role: 'Dash' },
  { id: 'specialAlt', action: 'specialAlt', label: 'Y', role: 'Special' },
  { id: 'block', action: 'block', label: 'L1 / LB', role: 'Block/Parry' },
  { id: 'special', action: 'special', label: 'R1 / RB', role: 'Special' },
  { id: 'select', action: 'select', label: 'Select', role: 'Recenter' },
  { id: 'start', action: 'start', label: 'Start', role: 'Pause/Reset' },
  { id: 'place', action: 'place', label: 'L3', role: 'Place Mode' },
  { id: 'r3', fixedIndex: 11, label: 'R3', role: 'Aux' },
  { id: 'dup', action: 'dpadUp', label: 'D-Up', role: 'Move / Nav' },
  { id: 'ddown', action: 'dpadDown', label: 'D-Down', role: 'Move / Nav' },
  { id: 'dleft', action: 'dpadLeft', label: 'D-Left', role: 'Move / Nav' },
  { id: 'dright', action: 'dpadRight', label: 'D-Right', role: 'Move / Nav' },
];

const KEYBOARD_MIRROR_KEYS: readonly string[] = [
  'W',
  'A',
  'S',
  'D',
  '↑',
  '↓',
  '←',
  '→',
  'J',
  'K',
  'L',
  'SPACE',
  'U',
  'P',
  'R',
  'C',
  'O',
  'I',
];

export class ControllerTester {
  private readonly root: HTMLElement;
  private readonly callbacks: ControllerTesterCallbacks;

  private readonly statusDot: HTMLSpanElement;
  private readonly deviceTitle: HTMLSpanElement;
  private readonly deviceMeta: HTMLSpanElement;
  private readonly devicesRow: HTMLDivElement;
  private readonly wakeBanner: HTMLParagraphElement;

  private readonly envSecureEl: HTMLSpanElement;
  private readonly envApiEl: HTMLSpanElement;
  private readonly envSlotsEl: HTMLSpanElement;
  private readonly envEventsEl: HTMLSpanElement;
  private readonly envXrEl: HTMLSpanElement;
  private readonly envBridgeEl: HTMLSpanElement;
  private readonly envKeyEl: HTMLSpanElement;
  private readonly bridgeBtn: HTMLButtonElement;

  private readonly leftCanvas: HTMLCanvasElement;
  private readonly leftCtx: CanvasRenderingContext2D | null;
  private readonly leftReadout: HTMLSpanElement;

  private readonly rightCanvas: HTMLCanvasElement;
  private readonly rightCtx: CanvasRenderingContext2D | null;
  private readonly rightReadout: HTMLSpanElement;

  private readonly deadzoneSlider: HTMLInputElement;
  private readonly deadzoneValue: HTMLSpanElement;

  private readonly triggerL2Fill: HTMLDivElement;
  private readonly triggerL2Val: HTMLSpanElement;
  private readonly triggerR2Fill: HTMLDivElement;
  private readonly triggerR2Val: HTMLSpanElement;

  private readonly mappedTiles = new Map<string, { el: HTMLDivElement; btnEl: HTMLSpanElement; roleEl: HTMLSpanElement }>();
  private readonly rawButtonsGrid: HTMLDivElement;
  private readonly rawButtonCells: Array<{ el: HTMLDivElement; valEl: HTMLSpanElement }> = [];
  private readonly rawAxesRow: HTMLDivElement;
  private readonly rawAxisCells: HTMLDivElement[] = [];
  private readonly keyMirrorChips = new Map<string, HTMLSpanElement>();

  private readonly hapticStatus: HTMLSpanElement;
  private readonly hudTelemetryToggle: HTMLInputElement;
  private readonly eventLogEl: HTMLDivElement;

  private readonly verifiedButtons = new Set<string>();
  private readonly prevButtonPressed = new Map<number, boolean>();
  private readonly logEntries: string[] = [];
  private lastLoggedKeyTimestamp = 0;
  private bindings: GamepadBindings = { ...DEFAULT_GAMEPAD_BINDINGS };
  private listeningAction: RemappableAction | null = null;

  constructor(root: HTMLElement, callbacks: ControllerTesterCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.innerHTML = `
      <div class="tester-card" role="dialog" aria-modal="true" aria-label="Controller Tester">
        <div class="tester-header">
          <div class="tester-title-block">
            <span class="tester-eyebrow">HARDWARE DIAGNOSTICS</span>
            <h2 class="tester-heading">Controller Tester</h2>
          </div>
          <div class="tester-header-actions">
            <button id="tester-bridge-btn" class="hud-btn hud-btn-ghost" type="button" title="Copy /controller.html relay URL and show ADB bridge command">AR Relay</button>
            <button id="tester-rescan-btn" class="hud-btn hud-btn-ghost" type="button">Rescan</button>
            <button id="tester-reset-map-btn" class="hud-btn hud-btn-ghost" type="button">Reset Mapping</button>
            <button id="tester-reset-btn" class="hud-btn hud-btn-ghost" type="button">Reset Checks</button>
            <button id="tester-close-btn" class="hud-btn hud-btn-primary" type="button">Close <kbd>Esc</kbd></button>
          </div>
        </div>

        <div class="tester-device-bar">
          <span id="tester-status-dot" class="status-dot"></span>
          <span id="tester-device-title" class="tester-device-title">No Bluetooth Controller Detected</span>
          <span id="tester-device-meta" class="tester-device-meta">0 axes · 0 buttons</span>
        </div>
        <div id="tester-env-strip" class="tester-env-strip" aria-label="Environment Diagnostics">
          <span id="tester-env-secure" class="env-chip">Secure Context …</span>
          <span id="tester-env-api" class="env-chip">Gamepad API …</span>
          <span id="tester-env-slots" class="env-chip">Slots: 0/0</span>
          <span id="tester-env-events" class="env-chip">Events: 0</span>
          <span id="tester-env-xr" class="env-chip">XR Inputs: 0</span>
          <span id="tester-env-bridge" class="env-chip">AR Bridge: …</span>
          <span id="tester-env-key" class="env-chip">Last Key: —</span>
        </div>
        <div id="tester-devices-row" class="tester-devices-row"></div>
        <p id="tester-wake-banner" class="tester-wake-banner">
          Press any button or move a stick on your Bluetooth controller to wake the Web Gamepad API. Keyboard mirror is live below.
        </p>

        <div class="tester-grid">
          <div class="tester-col">
            <div class="tester-section">
              <div class="tester-section-head">
                <span class="tester-label">Analog Sticks</span>
                <label class="tester-deadzone-ctl">
                  <span>Deadzone</span>
                  <input id="tester-deadzone-slider" type="range" min="0.05" max="0.35" step="0.01" value="0.15" />
                  <span id="tester-deadzone-val" class="tester-mono">0.15</span>
                </label>
              </div>
              <div class="tester-sticks-row">
                <div class="stick-box">
                  <span class="stick-title">Left Stick (Move)</span>
                  <canvas id="tester-left-stick" width="124" height="124"></canvas>
                  <span id="tester-left-readout" class="tester-mono stick-readout">R(0.00, 0.00) · O(0.00, 0.00)</span>
                </div>
                <div class="stick-box">
                  <span class="stick-title">Right Stick (Place)</span>
                  <canvas id="tester-right-stick" width="124" height="124"></canvas>
                  <span id="tester-right-readout" class="tester-mono stick-readout">R(0.00, 0.00) · O(0.00, 0.00)</span>
                </div>
              </div>
            </div>

            <div class="tester-section">
              <div class="tester-section-head">
                <span class="tester-label">Haptics &amp; 3D Overlay</span>
                <span id="tester-haptic-status" class="tester-mono tester-subtle">Checking…</span>
              </div>
              <div class="tester-rumble-row">
                <button id="rumble-light-btn" class="hud-btn hud-btn-ghost" type="button">Light Pulse</button>
                <button id="rumble-heavy-btn" class="hud-btn hud-btn-ghost" type="button">Heavy Slam</button>
                <button id="rumble-sweep-btn" class="hud-btn hud-btn-ghost" type="button">Dual Sweep</button>
              </div>
              <label class="tester-hud-toggle">
                <input id="tester-hud-telemetry-chk" type="checkbox" />
                <span>Show live stick &amp; button readout on floating 3D AR HUD</span>
              </label>
            </div>

            <div class="tester-section">
              <span class="tester-label">Keyboard Mirror</span>
              <div id="tester-kb-mirror" class="tester-kb-mirror"></div>
            </div>
          </div>

          <div class="tester-col">
            <div class="tester-section">
              <span class="tester-label">AURA Action Mapping</span>
              <div id="tester-mapped-grid" class="tester-mapped-grid"></div>
              <div class="tester-triggers-row">
                <div class="trigger-meter">
                  <span class="trigger-label">L2 / LT (B6) <span id="tester-l2-val" class="tester-mono">0.00</span></span>
                  <div class="trigger-track"><div id="tester-l2-fill" class="trigger-fill"></div></div>
                </div>
                <div class="trigger-meter">
                  <span class="trigger-label">R2 / RT (B7) <span id="tester-r2-val" class="tester-mono">0.00</span></span>
                  <div class="trigger-track"><div id="tester-r2-fill" class="trigger-fill"></div></div>
                </div>
              </div>
            </div>

            <div class="tester-section">
              <span class="tester-label">Raw Axes &amp; Buttons</span>
              <div id="tester-raw-axes" class="tester-raw-axes"></div>
              <div id="tester-raw-buttons" class="tester-raw-buttons"></div>
            </div>

            <div class="tester-section">
              <span class="tester-label">Live Input Log</span>
              <div id="tester-event-log" class="tester-event-log">Waiting for input…</div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.statusDot = this.q('#tester-status-dot');
    this.deviceTitle = this.q('#tester-device-title');
    this.deviceMeta = this.q('#tester-device-meta');
    this.devicesRow = this.q('#tester-devices-row');
    this.wakeBanner = this.q('#tester-wake-banner');

    this.envSecureEl = this.q('#tester-env-secure');
    this.envApiEl = this.q('#tester-env-api');
    this.envSlotsEl = this.q('#tester-env-slots');
    this.envEventsEl = this.q('#tester-env-events');
    this.envXrEl = this.q('#tester-env-xr');
    this.envBridgeEl = this.q('#tester-env-bridge');
    this.envKeyEl = this.q('#tester-env-key');
    this.bridgeBtn = this.q('#tester-bridge-btn');

    this.leftCanvas = this.q('#tester-left-stick');
    this.leftCtx = this.leftCanvas.getContext('2d');
    this.leftReadout = this.q('#tester-left-readout');

    this.rightCanvas = this.q('#tester-right-stick');
    this.rightCtx = this.rightCanvas.getContext('2d');
    this.rightReadout = this.q('#tester-right-readout');

    this.deadzoneSlider = this.q('#tester-deadzone-slider');
    this.deadzoneValue = this.q('#tester-deadzone-val');

    this.triggerL2Fill = this.q('#tester-l2-fill');
    this.triggerL2Val = this.q('#tester-l2-val');
    this.triggerR2Fill = this.q('#tester-r2-fill');
    this.triggerR2Val = this.q('#tester-r2-val');

    this.rawButtonsGrid = this.q('#tester-raw-buttons');
    this.rawAxesRow = this.q('#tester-raw-axes');
    this.hapticStatus = this.q('#tester-haptic-status');
    this.hudTelemetryToggle = this.q('#tester-hud-telemetry-chk');
    this.eventLogEl = this.q('#tester-event-log');

    const mappedGrid = this.q<HTMLDivElement>('#tester-mapped-grid');
    for (const def of MAPPED_PADS) {
      const tile = document.createElement('div');
      tile.className = def.action ? 'mapped-tile remappable' : 'mapped-tile';
      if (def.action) {
        tile.setAttribute('role', 'button');
        tile.tabIndex = 0;
        tile.title = `Click to rebind ${def.role}`;
      }
      const btnEl = document.createElement('span');
      btnEl.className = 'mapped-btn';
      const roleEl = document.createElement('span');
      roleEl.className = 'mapped-role';
      roleEl.textContent = def.role;
      tile.appendChild(btnEl);
      tile.appendChild(roleEl);
      if (def.action) {
        const action = def.action;
        const toggleListen = () => {
          tile.blur();
          this.listeningAction = this.listeningAction === action ? null : action;
          this.refreshMappedTileLabels();
          if (this.listeningAction) {
            this.pushLog(`Listening for "${def.role}" — press any gamepad button…`);
          }
        };
        tile.addEventListener('click', toggleListen);
        tile.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleListen();
          }
        });
      }
      mappedGrid.appendChild(tile);
      this.mappedTiles.set(def.id, { el: tile, btnEl, roleEl });
    }
    this.refreshMappedTileLabels();

    const kbMirror = this.q<HTMLDivElement>('#tester-kb-mirror');
    for (const label of KEYBOARD_MIRROR_KEYS) {
      const chip = document.createElement('span');
      chip.className = 'kb-chip';
      chip.textContent = label;
      kbMirror.appendChild(chip);
      this.keyMirrorChips.set(label, chip);
    }

    // Bind controls (blur buttons so Space/Enter never re-clicks them)
    this.bridgeBtn.addEventListener('click', () => {
      this.bridgeBtn.blur();
      this.callbacks.onOpenBridgeHelp?.();
    });

    const closeBtn = this.q<HTMLButtonElement>('#tester-close-btn');
    closeBtn.addEventListener('click', () => {
      closeBtn.blur();
      this.listeningAction = null;
      this.refreshMappedTileLabels();
      this.callbacks.onClose();
    });

    const rescanBtn = this.q<HTMLButtonElement>('#tester-rescan-btn');
    rescanBtn.addEventListener('click', () => {
      rescanBtn.blur();
      this.callbacks.onRescan();
      this.pushLog('Rescanned gamepads & XR inputSources');
    });

    const resetMapBtn = this.q<HTMLButtonElement>('#tester-reset-map-btn');
    resetMapBtn.addEventListener('click', () => {
      resetMapBtn.blur();
      this.listeningAction = null;
      this.bindings = { ...DEFAULT_GAMEPAD_BINDINGS };
      this.callbacks.onResetBindings();
      this.refreshMappedTileLabels();
      this.pushLog('Reset gamepad mapping to default layout');
    });

    const resetBtn = this.q<HTMLButtonElement>('#tester-reset-btn');
    resetBtn.addEventListener('click', () => {
      resetBtn.blur();
      this.resetChecks();
    });

    this.deadzoneSlider.addEventListener('input', () => {
      const val = Number(this.deadzoneSlider.value);
      this.deadzoneValue.textContent = val.toFixed(2);
      this.callbacks.onDeadzoneChange(val);
    });

    for (const [id, pattern] of [
      ['#rumble-light-btn', 'light'],
      ['#rumble-heavy-btn', 'heavy'],
      ['#rumble-sweep-btn', 'sweep'],
    ] as const) {
      const btn = this.q<HTMLButtonElement>(id);
      btn.addEventListener('click', () => {
        btn.blur();
        const ok = this.callbacks.onTestRumble(pattern);
        this.pushLog(ok ? `Rumble test: ${pattern}` : `Rumble unavailable (${pattern})`);
      });
    }

    this.hudTelemetryToggle.addEventListener('change', () => {
      this.callbacks.onToggleHudTelemetry(this.hudTelemetryToggle.checked);
    });
  }

  private q<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector(selector);
    if (!el) throw new Error(`ControllerTester missing element ${selector}`);
    return el as T;
  }

  private getButtonIndexForDef(def: MappedPadDef): number {
    return def.action ? this.bindings[def.action] : (def.fixedIndex ?? 0);
  }

  private refreshMappedTileLabels(): void {
    for (const def of MAPPED_PADS) {
      const refs = this.mappedTiles.get(def.id);
      if (!refs) continue;
      const isListening = Boolean(def.action && this.listeningAction === def.action);
      refs.el.classList.toggle('listening', isListening);
      if (isListening) {
        refs.btnEl.textContent = 'Press btn…';
        refs.roleEl.textContent = def.role;
      } else if (def.action) {
        const boundIdx = this.bindings[def.action];
        refs.btnEl.textContent = `${def.label} · B${boundIdx}`;
        refs.roleEl.textContent = def.role;
      } else {
        refs.btnEl.textContent = def.label;
        refs.roleEl.textContent = def.role;
      }
    }
  }

  public setBindings(bindings: GamepadBindings): void {
    this.bindings = { ...bindings };
    this.refreshMappedTileLabels();
  }

  public setHudTelemetryChecked(checked: boolean): void {
    this.hudTelemetryToggle.checked = checked;
  }

  public setDeadzoneValue(val: number): void {
    this.deadzoneSlider.value = val.toFixed(2);
    this.deadzoneValue.textContent = val.toFixed(2);
  }

  public resetChecks(): void {
    this.verifiedButtons.clear();
    this.listeningAction = null;
    this.logEntries.length = 0;
    this.eventLogEl.textContent = 'Checks reset — press buttons to verify.';
    for (const refs of this.mappedTiles.values()) {
      refs.el.classList.remove('verified', 'listening');
    }
    this.refreshMappedTileLabels();
  }

  public update(diag: GamepadDiagnosticsSnapshot): void {
    if (document.activeElement !== this.deadzoneSlider) {
      this.deadzoneSlider.value = diag.deadzone.toFixed(2);
      this.deadzoneValue.textContent = diag.deadzone.toFixed(2);
    }

    this.statusDot.classList.toggle('connected', diag.connected);
    this.root.classList.toggle('has-pad', diag.connected);
    this.wakeBanner.hidden = diag.connected;

    // Environment & low-level diagnostics strip
    this.envSecureEl.textContent = diag.isSecureContext ? 'Secure Context ✓' : 'Insecure HTTP ⚠';
    this.envSecureEl.classList.toggle('ok', diag.isSecureContext);
    this.envSecureEl.classList.toggle('danger', !diag.isSecureContext);

    this.envApiEl.textContent = diag.gamepadApiAvailable ? 'Gamepad API ✓' : 'API Missing ✗';
    this.envApiEl.classList.toggle('ok', diag.gamepadApiAvailable);
    this.envApiEl.classList.toggle('danger', !diag.gamepadApiAvailable);

    this.envSlotsEl.textContent = `Slots: ${diag.devices.length}/${diag.rawSlotCount}`;
    this.envSlotsEl.classList.toggle('ok', diag.devices.length > 0);
    this.envSlotsEl.classList.toggle('warn', diag.devices.length === 0 && diag.rawSlotCount > 0);

    this.envEventsEl.textContent = `Events: ${diag.connectedEventCount}`;
    this.envEventsEl.classList.toggle('ok', diag.connectedEventCount > 0);

    this.envXrEl.textContent = `XR Inputs: ${diag.xrInputSources.length}`;
    this.envXrEl.classList.toggle('ok', diag.xrInputSources.length > 0);

    const bridgeStream = Boolean(diag.bridgeStreamConnected);
    const bridgeActive = Boolean(diag.bridgeActive);
    const bridgeSrc = diag.bridgeSource ?? 'none';
    const bridgePkts = diag.bridgePacketCount ?? 0;
    this.envBridgeEl.textContent = bridgeActive
      ? bridgeSrc === 'adb-evdev'
        ? `AR Bridge: ADB Live ✓ (${bridgePkts})`
        : `AR Bridge: Relay Live ✓ (${bridgePkts})`
      : bridgeStream
        ? 'AR Bridge: Ready'
        : 'AR Bridge: Offline';
    this.envBridgeEl.classList.toggle('ok', bridgeActive);
    this.envBridgeEl.classList.toggle('danger', !bridgeStream && !bridgeActive);
    this.bridgeBtn.textContent = bridgeActive ? 'AR Bridge ✓' : 'AR Relay';
    this.bridgeBtn.classList.toggle('active', bridgeActive);

    if (diag.lastKeyEvent) {
      const k = diag.lastKeyEvent;
      const keyLabel = k.code !== '(empty)' ? k.code : k.key;
      this.envKeyEl.textContent = `Last Key: ${keyLabel} (#${k.keyCode})`;
      this.envKeyEl.classList.add('active');
      if (k.timestamp !== this.lastLoggedKeyTimestamp) {
        this.lastLoggedKeyTimestamp = k.timestamp;
        this.pushLog(`Key: "${k.key}" code="${k.code}" (#${k.keyCode})`);
      }
    } else {
      this.envKeyEl.textContent = 'Last Key: —';
      this.envKeyEl.classList.remove('active');
    }

    if (!diag.isSecureContext) {
      this.wakeBanner.classList.add('danger');
      this.wakeBanner.textContent =
        'Chrome blocks the Web Gamepad API on insecure http:// LAN URLs. Open the https:// dev server URL (accept the local certificate) or use adb reverse tcp:5173 tcp:5173 with https://localhost:5173.';
    } else if (!diag.gamepadApiAvailable) {
      this.wakeBanner.classList.add('danger');
      this.wakeBanner.textContent =
        'This browser did not expose navigator.getGamepads(). Try Chrome on Android XR / XREAL AURA over HTTPS.';
    } else {
      this.wakeBanner.classList.remove('danger');
      this.wakeBanner.textContent =
        'Press any button or move a stick to wake the Gamepad API, or click Rescan. Click any mapped tile below to rebind a button.';
    }

    if (diag.connected) {
      const srcPrefix = diag.activeSource === 'xr' ? 'XR' : 'BT';
      this.deviceTitle.textContent = diag.activeId;
      this.deviceMeta.textContent = `${srcPrefix} Slot ${diag.activeIndex} · ${diag.mapping} · ${diag.axes.length} axes · ${diag.buttons.length} btns`;
      this.hapticStatus.textContent = diag.hasVibration ? 'Haptics Supported' : 'No Rumble API';
    } else {
      this.deviceTitle.textContent = 'No Bluetooth Controller Detected';
      this.deviceMeta.textContent = '0 axes · 0 buttons';
      this.hapticStatus.textContent = 'Connect controller';
    }

    // Update clickable multi-slot device selector pills
    const devSummary = `${diag.pinnedDeviceKey ?? 'auto'}|${diag.devices
      .map(
        (d) =>
          `${d.active ? '*' : ''}${d.pinned ? '!' : ''}${d.key}:${d.axesCount}a/${d.buttonsCount}b:${d.id.slice(0, 14)}`,
      )
      .join('|')}`;
    if (this.devicesRow.dataset.sig !== devSummary) {
      this.devicesRow.dataset.sig = devSummary;
      this.devicesRow.innerHTML = '';
      if (diag.devices.length > 0) {
        const autoBtn = document.createElement('button');
        autoBtn.type = 'button';
        autoBtn.className = `dev-pill${diag.pinnedDeviceKey === null ? ' active pinned' : ''}`;
        autoBtn.textContent = 'Auto';
        autoBtn.title = 'Automatically select whichever controller is active';
        autoBtn.addEventListener('click', () => {
          autoBtn.blur();
          this.callbacks.onSelectDevice(null);
          this.pushLog('Device selection: Auto (activity-based)');
        });
        this.devicesRow.appendChild(autoBtn);

        for (const d of diag.devices) {
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className = `dev-pill${d.active ? ' active' : ''}${d.pinned ? ' pinned' : ''}`;
          const srcPrefix = d.source === 'xr' ? 'XR' : 'BT';
          const shortId = d.id.replace(/\(.*\)/g, '').trim().slice(0, 22);
          pill.textContent = `${srcPrefix} Slot ${d.index}: ${shortId} (${d.axesCount}a/${d.buttonsCount}b · ${d.mapping})`;
          pill.title = `Click to pin ${d.id}`;
          pill.addEventListener('click', () => {
            pill.blur();
            this.callbacks.onSelectDevice(d.key);
            this.pushLog(`Pinned ${srcPrefix} Slot ${d.index}: ${shortId}`);
          });
          this.devicesRow.appendChild(pill);
        }
      }
    }

    // Draw dual analog stick radar scopes
    this.drawStickRadar(
      this.leftCtx,
      diag.leftStickRaw.x,
      diag.leftStickRaw.y,
      diag.leftStickOut.x,
      diag.leftStickOut.y,
      diag.deadzone,
    );
    this.leftReadout.textContent = `R(${diag.leftStickRaw.x.toFixed(2)}, ${diag.leftStickRaw.y.toFixed(2)}) · O(${diag.leftStickOut.x.toFixed(2)}, ${diag.leftStickOut.y.toFixed(2)})`;

    this.drawStickRadar(
      this.rightCtx,
      diag.rightStickRaw.x,
      diag.rightStickRaw.y,
      diag.rightStickOut.x,
      diag.rightStickOut.y,
      diag.deadzone,
    );
    this.rightReadout.textContent = `R(${diag.rightStickRaw.x.toFixed(2)}, ${diag.rightStickRaw.y.toFixed(2)}) · O(${diag.rightStickOut.x.toFixed(2)}, ${diag.rightStickOut.y.toFixed(2)})`;

    // Update analog trigger bars (L2=B6, R2=B7)
    const l2Val = diag.buttons[6]?.value ?? 0;
    const r2Val = diag.buttons[7]?.value ?? 0;
    this.triggerL2Fill.style.width = `${Math.round(Math.min(1, l2Val) * 100)}%`;
    this.triggerL2Val.textContent = l2Val.toFixed(2);
    this.triggerR2Fill.style.width = `${Math.round(Math.min(1, r2Val) * 100)}%`;
    this.triggerR2Val.textContent = r2Val.toFixed(2);

    // Track rising edges across all raw buttons for click-to-rebind capture & logging
    const newlyPressed: number[] = [];
    const totalBtns = diag.buttons.length;
    for (let idx = 0; idx < totalBtns; idx += 1) {
      const btn = diag.buttons[idx];
      const active = Boolean(btn && (btn.pressed || btn.value > 0.72));
      const prev = this.prevButtonPressed.get(idx) ?? false;
      if (active && !prev) {
        newlyPressed.push(idx);
      }
      this.prevButtonPressed.set(idx, active);
    }

    if (this.listeningAction !== null && newlyPressed.length > 0) {
      const capturedBtn = newlyPressed[0];
      const action = this.listeningAction;
      this.listeningAction = null;
      this.bindings[action] = capturedBtn;
      this.callbacks.onBindAction(action, capturedBtn);
      this.refreshMappedTileLabels();
      const def = MAPPED_PADS.find((m) => m.action === action);
      this.pushLog(`Rebound ${def?.role ?? action} → B${capturedBtn}`);
    }

    // Update mapped action pads using current bindings (+ decoded hat/key D-pad & Android KeyEvent state)
    const androidActionSet = new Set(diag.activeAndroidActions ?? []);
    for (const def of MAPPED_PADS) {
      const btnIdx = this.getButtonIndexForDef(def);
      const btn = diag.buttons[btnIdx];
      const decodedActive =
        (def.id === 'dup' && diag.decodedDpad.up) ||
        (def.id === 'ddown' && diag.decodedDpad.down) ||
        (def.id === 'dleft' && diag.decodedDpad.left) ||
        (def.id === 'dright' && diag.decodedDpad.right);
      const androidActive =
        (def.id === 'light' && androidActionSet.has('light')) ||
        (def.id === 'heavy' && androidActionSet.has('heavy')) ||
        (def.id === 'dash' && androidActionSet.has('dash')) ||
        (def.id === 'block' && androidActionSet.has('block')) ||
        ((def.id === 'special' || def.id === 'specialAlt') && androidActionSet.has('special')) ||
        (def.id === 'start' && androidActionSet.has('start')) ||
        (def.id === 'select' && androidActionSet.has('recenter'));
      const active = Boolean(
        (btn && (btn.pressed || btn.value > 0.72)) || decodedActive || androidActive,
      );
      const refs = this.mappedTiles.get(def.id);
      if (refs) {
        refs.el.classList.toggle('active', active);
        if (active) {
          this.verifiedButtons.add(def.id);
        }
        refs.el.classList.toggle('verified', this.verifiedButtons.has(def.id));
      }
      if (newlyPressed.includes(btnIdx)) {
        this.pushLog(`B${btnIdx} (${def.label}) → ${def.role}`);
      }
    }

    // Ensure raw button matrix cells match reported count
    const btnCount = Math.max(diag.buttons.length, 16);
    while (this.rawButtonCells.length < btnCount) {
      const idx = this.rawButtonCells.length;
      const cell = document.createElement('div');
      cell.className = 'raw-btn-cell';
      const valEl = document.createElement('span');
      valEl.className = 'raw-btn-val';
      valEl.textContent = '0.00';
      cell.innerHTML = `<span class="raw-btn-idx">B${idx}</span>`;
      cell.appendChild(valEl);
      this.rawButtonsGrid.appendChild(cell);
      this.rawButtonCells.push({ el: cell, valEl });
    }
    for (let i = 0; i < this.rawButtonCells.length; i += 1) {
      const reading = diag.buttons[i];
      const val = reading ? reading.value : 0;
      const active = Boolean(reading && (reading.pressed || val > 0.72));
      const cell = this.rawButtonCells[i];
      cell.el.classList.toggle('active', active);
      cell.el.classList.toggle('present', Boolean(reading));
      cell.valEl.textContent = val.toFixed(2);
    }

    // Ensure raw axis cells match reported count
    const axisCount = Math.max(diag.axes.length, 4);
    while (this.rawAxisCells.length < axisCount) {
      const cell = document.createElement('div');
      cell.className = 'raw-axis-cell';
      this.rawAxesRow.appendChild(cell);
      this.rawAxisCells.push(cell);
    }
    for (let i = 0; i < this.rawAxisCells.length; i += 1) {
      const v = diag.axes[i];
      this.rawAxisCells[i].textContent = `A${i}: ${v !== undefined ? v.toFixed(2) : '—'}`;
      this.rawAxisCells[i].classList.toggle('active', v !== undefined && Math.abs(v) > diag.deadzone);
    }

    // Keyboard mirror chips
    const activeSet = new Set(diag.activeKeys);
    for (const [label, chip] of this.keyMirrorChips.entries()) {
      chip.classList.toggle('active', activeSet.has(label));
    }
  }

  private drawStickRadar(
    ctx: CanvasRenderingContext2D | null,
    rawX: number,
    rawY: number,
    outX: number,
    outY: number,
    deadzone: number,
  ): void {
    if (!ctx) return;
    const size = 124;
    const cx = size / 2;
    const cy = size / 2;
    const maxR = 52;

    ctx.clearRect(0, 0, size, size);

    // Subtle translucent plate
    ctx.fillStyle = 'rgba(18, 52, 76, 0.35)';
    ctx.beginPath();
    ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
    ctx.fill();

    // Crosshairs
    ctx.strokeStyle = 'rgba(190, 242, 255, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - maxR, cy);
    ctx.lineTo(cx + maxR, cy);
    ctx.moveTo(cx, cy - maxR);
    ctx.lineTo(cx, cy + maxR);
    ctx.stroke();

    // Outer boundary ring
    ctx.strokeStyle = 'rgba(0, 245, 255, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
    ctx.stroke();

    // Adjustable deadzone ring
    ctx.strokeStyle = 'rgba(255, 209, 71, 0.72)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * deadzone, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Raw stick position (coral crosshair ring)
    const rx = cx + Math.max(-1, Math.min(1, rawX)) * maxR;
    const ry = cy + Math.max(-1, Math.min(1, rawY)) * maxR;
    ctx.strokeStyle = 'rgba(255, 110, 125, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(rx, ry, 5, 0, Math.PI * 2);
    ctx.stroke();

    // Filtered post-deadzone vector + dot (bright cyan)
    const ox = cx + Math.max(-1, Math.min(1, outX)) * maxR;
    const oy = cy + Math.max(-1, Math.min(1, outY)) * maxR;
    if (Math.hypot(outX, outY) > 0.01) {
      ctx.strokeStyle = 'rgba(0, 245, 255, 0.9)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ox, oy);
      ctx.stroke();
    }
    ctx.fillStyle = Math.hypot(outX, outY) > 0.01 ? '#00f5ff' : 'rgba(210, 248, 255, 0.5)';
    ctx.beginPath();
    ctx.arc(ox, oy, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  private pushLog(message: string): void {
    this.logEntries.unshift(message);
    if (this.logEntries.length > 6) {
      this.logEntries.length = 6;
    }
    this.eventLogEl.textContent = this.logEntries.join('\n');
  }
}
