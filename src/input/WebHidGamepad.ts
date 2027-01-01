export interface WebHidReportItem {
  isAbsolute?: boolean;
  isArray?: boolean;
  isBufferedBytes?: boolean;
  isConstant?: boolean;
  isRange?: boolean;
  usages?: readonly number[];
  usageMinimum?: number;
  usageMaximum?: number;
  reportSize?: number;
  reportCount?: number;
  logicalMinimum?: number;
  logicalMaximum?: number;
}

export interface WebHidReportInfo {
  reportId: number;
  items?: readonly WebHidReportItem[];
}

export interface WebHidCollectionInfo {
  usagePage: number;
  usage: number;
  type?: number;
  inputReports?: readonly WebHidReportInfo[];
}

export interface WebHidInputReportEvent {
  device: WebHidDevice;
  reportId: number;
  data: DataView;
}

export interface WebHidDevice {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName: string;
  collections: readonly WebHidCollectionInfo[];
  open(): Promise<void>;
  close(): Promise<void>;
  addEventListener(type: 'inputreport', listener: (ev: WebHidInputReportEvent) => void): void;
  removeEventListener(type: 'inputreport', listener: (ev: WebHidInputReportEvent) => void): void;
}

export interface WebHidNavigatorHid {
  getDevices(): Promise<WebHidDevice[]>;
  requestDevice(options: {
    filters: Array<{
      vendorId?: number;
      productId?: number;
      usagePage?: number;
      usage?: number;
    }>;
  }): Promise<WebHidDevice[]>;
  addEventListener(
    type: 'connect' | 'disconnect',
    listener: (ev: { device: WebHidDevice }) => void,
  ): void;
  removeEventListener(
    type: 'connect' | 'disconnect',
    listener: (ev: { device: WebHidDevice }) => void,
  ): void;
}

export type HidAxisKey = 'x' | 'y' | 'z' | 'rx' | 'ry' | 'rz';
export type HidDpadBitKey = 'up' | 'down' | 'left' | 'right';

export interface CompiledHidAxisField {
  axis: HidAxisKey;
  bitOffset: number;
  bitSize: number;
  logicalMin: number;
  logicalMax: number;
  signed: boolean;
}

export interface CompiledHidHatField {
  bitOffset: number;
  bitSize: number;
  logicalMin: number;
  logicalMax: number;
}

export interface CompiledHidBitField {
  bitOffset: number;
  bitSize: number;
}

export interface CompiledHidButtonField {
  buttonIndex: number;
  bitOffset: number;
  bitSize: number;
}

export interface CompiledHidReportLayout {
  reportId: number;
  axes: CompiledHidAxisField[];
  hat: CompiledHidHatField | null;
  dpadBits: Array<{ key: HidDpadBitKey; bitOffset: number; bitSize: number }>;
  buttons: CompiledHidButtonField[];
  acBack: CompiledHidBitField | null;
  acHome: CompiledHidBitField | null;
  fieldCount: number;
  maxButtonIndex: number;
}

export interface ParsedHidReport {
  reportId: number;
  axes: Partial<Record<HidAxisKey, number>>;
  hat: { up: boolean; down: boolean; left: boolean; right: boolean };
  dpadBits: { up: boolean; down: boolean; left: boolean; right: boolean };
  buttons: boolean[];
  acBack: boolean;
  acHome: boolean;
  rawHex: string;
}

export interface WebHidStatus {
  supported: boolean;
  connected: boolean;
  deviceCount: number;
  deviceName: string;
  vendorId: string;
  productId: string;
  reportCount: number;
  lastReportId: number | null;
  lastRawHex: string;
}

export interface WebHidGamepadState extends WebHidStatus {
  hasParsedAxes: boolean;
  hasParsedHat: boolean;
  leftStick: { x: number; y: number };
  rightStick: { x: number; y: number };
  dpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  buttons: boolean[];
  mappedButtons: {
    light: boolean;
    dash: boolean;
    heavy: boolean;
    specialAlt: boolean;
    block: boolean;
    special: boolean;
    select: boolean;
    start: boolean;
    place: boolean;
  };
}

export interface WebHidDebugDeviceInfo {
  vendorId: string;
  productId: string;
  productName: string;
  opened: boolean;
  compiledReportIds: number[];
  axisKeys: string[];
  hasHat: boolean;
  buttonCount: number;
  collectionsCount: number;
}

export interface WebHidDebugState {
  supported: boolean;
  connected: boolean;
  reportCount: number;
  lastReportId: number | null;
  lastRawHex: string;
  leftStick: { x: number; y: number };
  rightStick: { x: number; y: number };
  dpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  devices: WebHidDebugDeviceInfo[];
}

interface HidDeviceEntry {
  device: WebHidDevice;
  layouts: Map<number, CompiledHidReportLayout>;
  listener: (ev: WebHidInputReportEvent) => void;
  axisKeys: string[];
  hasHat: boolean;
  buttonCount: number;
  restAxes: Partial<Record<HidAxisKey, number>>;
  lastAxes: Partial<Record<HidAxisKey, number>>;
  lastDpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  lastButtons: boolean[];
  lastAcBack: boolean;
  lastReportId: number | null;
  lastRawHex: string;
  lastReportSeq: number;
  lastUnknownLogMs: number;
}

const XREAL_GAME_CONTROLLER_VENDOR_ID = 0x3537;
const MAX_RAW_HEX_BYTES = 24;
const UNKNOWN_REPORT_LOG_THROTTLE_MS = 1000;

function formatHexId(value: number): string {
  return `0x${(value >>> 0).toString(16).padStart(4, '0')}`;
}

function dataViewToHex(data: DataView): string {
  const len = Math.min(data.byteLength, MAX_RAW_HEX_BYTES);
  const parts: string[] = [];
  for (let i = 0; i < len; i += 1) {
    parts.push(data.getUint8(i).toString(16).padStart(2, '0'));
  }
  return data.byteLength > MAX_RAW_HEX_BYTES ? `${parts.join(' ')}…` : parts.join(' ');
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Little-endian bit reader across HID input reports (USB HID 1.11 §6.2.2.4).
 * Returns 0 safely if the report payload is shorter than the requested bit range.
 */
export function readHidBits(
  data: DataView,
  bitOffset: number,
  bitSize: number,
  signed: boolean,
): number {
  if (bitSize <= 0 || bitSize > 32 || bitOffset < 0) return 0;
  const totalBits = data.byteLength * 8;
  if (bitOffset + bitSize > totalBits) return 0;

  let value = 0;
  for (let i = 0; i < bitSize; i += 1) {
    const absBit = bitOffset + i;
    const byte = data.getUint8(absBit >> 3);
    const bit = (byte >> (absBit & 7)) & 1;
    if (bit) {
      value |= 1 << i;
    }
  }

  if (signed) {
    if (bitSize < 32) {
      const signBit = 1 << (bitSize - 1);
      if (value & signBit) {
        value -= 1 << bitSize;
      }
    }
    return value;
  }

  return value >>> 0;
}

export function normalizeHidAxis(raw: number, logicalMin: number, logicalMax: number): number {
  if (!Number.isFinite(raw) || logicalMax <= logicalMin) return 0;
  const norm = ((raw - logicalMin) / (logicalMax - logicalMin)) * 2 - 1;
  return Math.max(-1, Math.min(1, norm));
}

export function decodeHidHatSwitch(
  raw: number,
  logicalMin: number,
  logicalMax: number,
): { up: boolean; down: boolean; left: boolean; right: boolean } {
  if (raw < logicalMin || raw > logicalMax) {
    return { up: false, down: false, left: false, right: false };
  }
  const dir = raw - logicalMin;
  const span = logicalMax - logicalMin;
  if (span === 7) {
    return {
      up: dir === 0 || dir === 1 || dir === 7,
      right: dir === 1 || dir === 2 || dir === 3,
      down: dir === 3 || dir === 4 || dir === 5,
      left: dir === 5 || dir === 6 || dir === 7,
    };
  }
  if (span === 3) {
    return {
      up: dir === 0,
      right: dir === 1,
      down: dir === 2,
      left: dir === 3,
    };
  }
  return { up: false, down: false, left: false, right: false };
}

function getExtendedUsageForSlot(item: WebHidReportItem, slot: number): number | null {
  if (item.isRange) {
    const min = item.usageMinimum ?? 0;
    const max = item.usageMaximum ?? min;
    return Math.min(max, min + slot);
  }
  const usages = item.usages;
  if (!usages || usages.length === 0) return null;
  return usages[Math.min(slot, usages.length - 1)] ?? null;
}

export function compileHidReportLayouts(
  collections: readonly WebHidCollectionInfo[],
): Map<number, CompiledHidReportLayout> {
  const bestByReportId = new Map<number, CompiledHidReportLayout>();

  for (const col of collections) {
    const reports = col.inputReports ?? [];
    for (const report of reports) {
      const items = report.items ?? [];
      const axes: CompiledHidAxisField[] = [];
      let hat: CompiledHidHatField | null = null;
      const dpadBits: Array<{ key: HidDpadBitKey; bitOffset: number; bitSize: number }> = [];
      const buttons: CompiledHidButtonField[] = [];
      let acBack: CompiledHidBitField | null = null;
      let acHome: CompiledHidBitField | null = null;
      let maxButtonIndex = -1;
      let bitOffset = 0;

      for (const item of items) {
        const size = item.reportSize ?? 0;
        const count = item.reportCount ?? 0;
        const totalBits = size * count;
        if (size <= 0 || count <= 0) continue;

        const hasUsages =
          Boolean(item.isRange && item.usageMinimum !== undefined) ||
          Boolean(item.usages && item.usages.length > 0);
        if (item.isConstant || item.isArray || !hasUsages) {
          bitOffset += totalBits;
          continue;
        }

        const logicalMin = item.logicalMinimum ?? 0;
        const logicalMax =
          item.logicalMaximum ?? (size >= 32 ? 0xffffffff : (1 << size) - 1);
        const signed = logicalMin < 0;

        for (let k = 0; k < count; k += 1) {
          const slotOffset = bitOffset + k * size;
          const extended = getExtendedUsageForSlot(item, k);
          if (extended === null) continue;
          const usagePage = (extended >>> 16) & 0xffff;
          const usageId = extended & 0xffff;

          if (usagePage === 0x01) {
            switch (usageId) {
              case 0x30:
                axes.push({ axis: 'x', bitOffset: slotOffset, bitSize: size, logicalMin, logicalMax, signed });
                break;
              case 0x31:
                axes.push({ axis: 'y', bitOffset: slotOffset, bitSize: size, logicalMin, logicalMax, signed });
                break;
              case 0x32:
                axes.push({ axis: 'z', bitOffset: slotOffset, bitSize: size, logicalMin, logicalMax, signed });
                break;
              case 0x33:
                axes.push({ axis: 'rx', bitOffset: slotOffset, bitSize: size, logicalMin, logicalMax, signed });
                break;
              case 0x34:
                axes.push({ axis: 'ry', bitOffset: slotOffset, bitSize: size, logicalMin, logicalMax, signed });
                break;
              case 0x35:
                axes.push({ axis: 'rz', bitOffset: slotOffset, bitSize: size, logicalMin, logicalMax, signed });
                break;
              case 0x39:
                hat = { bitOffset: slotOffset, bitSize: size, logicalMin, logicalMax };
                break;
              case 0x90:
                dpadBits.push({ key: 'up', bitOffset: slotOffset, bitSize: size });
                break;
              case 0x91:
                dpadBits.push({ key: 'down', bitOffset: slotOffset, bitSize: size });
                break;
              case 0x92:
                dpadBits.push({ key: 'right', bitOffset: slotOffset, bitSize: size });
                break;
              case 0x93:
                dpadBits.push({ key: 'left', bitOffset: slotOffset, bitSize: size });
                break;
              default:
                break;
            }
          } else if (usagePage === 0x09 && usageId >= 0x01 && usageId <= 0x20) {
            const buttonIndex = usageId - 1;
            buttons.push({ buttonIndex, bitOffset: slotOffset, bitSize: size });
            if (buttonIndex > maxButtonIndex) maxButtonIndex = buttonIndex;
          } else if (usagePage === 0x0c) {
            if (usageId === 0x224) {
              acBack = { bitOffset: slotOffset, bitSize: size };
            } else if (usageId === 0x223) {
              acHome = { bitOffset: slotOffset, bitSize: size };
            }
          }
        }

        bitOffset += totalBits;
      }

      const fieldCount =
        axes.length +
        (hat ? 1 : 0) +
        dpadBits.length +
        buttons.length +
        (acBack ? 1 : 0) +
        (acHome ? 1 : 0);

      if (fieldCount === 0) continue;

      const prev = bestByReportId.get(report.reportId);
      if (!prev || fieldCount > prev.fieldCount) {
        bestByReportId.set(report.reportId, {
          reportId: report.reportId,
          axes,
          hat,
          dpadBits,
          buttons,
          acBack,
          acHome,
          fieldCount,
          maxButtonIndex,
        });
      }
    }
  }

  return bestByReportId;
}

export function parseHidInputReport(
  layout: CompiledHidReportLayout,
  data: DataView,
): ParsedHidReport {
  const axes: Partial<Record<HidAxisKey, number>> = {};
  for (const field of layout.axes) {
    const raw = readHidBits(data, field.bitOffset, field.bitSize, field.signed);
    axes[field.axis] = normalizeHidAxis(raw, field.logicalMin, field.logicalMax);
  }

  const hat = layout.hat
    ? decodeHidHatSwitch(
        readHidBits(data, layout.hat.bitOffset, layout.hat.bitSize, false),
        layout.hat.logicalMin,
        layout.hat.logicalMax,
      )
    : { up: false, down: false, left: false, right: false };

  const dpadBits = { up: false, down: false, left: false, right: false };
  for (const bitField of layout.dpadBits) {
    if (readHidBits(data, bitField.bitOffset, bitField.bitSize, false) !== 0) {
      dpadBits[bitField.key] = true;
    }
  }

  const buttonCount = layout.maxButtonIndex >= 0 ? layout.maxButtonIndex + 1 : 0;
  const buttons = new Array<boolean>(buttonCount).fill(false);
  for (const field of layout.buttons) {
    if (readHidBits(data, field.bitOffset, field.bitSize, false) !== 0) {
      buttons[field.buttonIndex] = true;
    }
  }

  const acBack = layout.acBack
    ? readHidBits(data, layout.acBack.bitOffset, layout.acBack.bitSize, false) !== 0
    : false;
  const acHome = layout.acHome
    ? readHidBits(data, layout.acHome.bitOffset, layout.acHome.bitSize, false) !== 0
    : false;

  return {
    reportId: layout.reportId,
    axes,
    hat,
    dpadBits,
    buttons,
    acBack,
    acHome,
    rawHex: dataViewToHex(data),
  };
}

function getNavigatorHid(): WebHidNavigatorHid | null {
  if (typeof navigator === 'undefined') return null;
  const hid = (navigator as { hid?: WebHidNavigatorHid }).hid;
  if (!hid || typeof hid.getDevices !== 'function' || typeof hid.requestDevice !== 'function') {
    return null;
  }
  return hid;
}

function isRelevantHidDevice(device: WebHidDevice, layouts: Map<number, CompiledHidReportLayout>): boolean {
  if (device.vendorId === XREAL_GAME_CONTROLLER_VENDOR_ID) return true;
  if (layouts.size > 0) return true;
  return device.collections.some(
    (c) => c.usagePage === 0x01 && (c.usage === 0x05 || c.usage === 0x04 || c.usage === 0x08),
  );
}

function pickRightStick(
  axes: Partial<Record<HidAxisKey, number>>,
  restAxes: Partial<Record<HidAxisKey, number>>,
): { x: number; y: number } {
  const hasZ = axes.z !== undefined;
  const hasRz = axes.rz !== undefined;
  const hasRx = axes.rx !== undefined;
  const hasRy = axes.ry !== undefined;

  if (hasZ && hasRz && hasRx && hasRy) {
    const restZ = Math.abs(restAxes.z ?? 0);
    const restRz = Math.abs(restAxes.rz ?? 0);
    if (restZ < 0.35 && restRz < 0.35) {
      return { x: axes.z ?? 0, y: axes.rz ?? 0 };
    }
    return { x: axes.rx ?? 0, y: axes.ry ?? 0 };
  }
  if (hasZ && hasRz) {
    return { x: axes.z ?? 0, y: axes.rz ?? 0 };
  }
  if (hasRx && hasRy) {
    return { x: axes.rx ?? 0, y: axes.ry ?? 0 };
  }
  return { x: 0, y: 0 };
}

function mapStandaloneButtons(
  buttons: readonly boolean[],
  acBack: boolean,
): WebHidGamepadState['mappedButtons'] {
  const btn = (idx: number) => Boolean(buttons[idx]);
  if (buttons.length >= 15) {
    // Android HID gap layout (e.g. GameSir / XREAL Game Controller)
    return {
      light: btn(0),
      dash: btn(1),
      heavy: btn(3),
      specialAlt: btn(4),
      block: btn(6),
      special: btn(7),
      select: btn(10) || acBack,
      start: btn(11),
      place: btn(13),
    };
  }
  return {
    light: btn(0),
    dash: btn(1),
    heavy: btn(2),
    specialAlt: btn(3),
    block: btn(4),
    special: btn(5),
    select: btn(8) || acBack,
    start: btn(9),
    place: btn(10),
  };
}

export class WebHidGamepadManager {
  private readonly onEvent?: (event: string, detail?: unknown) => void;
  private readonly entries = new Map<WebHidDevice, HidDeviceEntry>();
  private readonly opening = new Map<WebHidDevice, Promise<boolean>>();
  private reportCount = 0;
  private lastReportId: number | null = null;
  private lastRawHex = '';
  private hidListenersAttached = false;
  private disposed = false;

  private readonly onConnectBound: (ev: { device: WebHidDevice }) => void;
  private readonly onDisconnectBound: (ev: { device: WebHidDevice }) => void;

  constructor(onEvent?: (event: string, detail?: unknown) => void) {
    this.onEvent = onEvent;
    this.onConnectBound = (ev) => {
      const device = ev?.device;
      if (!device || this.disposed) return;
      const layouts = compileHidReportLayouts(device.collections ?? []);
      if (isRelevantHidDevice(device, layouts)) {
        void this.openAndAttach(device, layouts);
      }
    };
    this.onDisconnectBound = (ev) => {
      const device = ev?.device;
      if (!device) return;
      this.detachDevice(device);
      this.onEvent?.('hid:disconnect', {
        productName: device.productName,
        vendorId: formatHexId(device.vendorId),
        productId: formatHexId(device.productId),
      });
    };
  }

  public isSupported(): boolean {
    return getNavigatorHid() !== null;
  }

  public async tryAutoReconnect(): Promise<number> {
    const hid = getNavigatorHid();
    if (!hid || this.disposed) return 0;
    this.ensureHidListeners(hid);
    try {
      const devices = await hid.getDevices();
      let opened = 0;
      for (const device of devices) {
        const layouts = compileHidReportLayouts(device.collections ?? []);
        if (!isRelevantHidDevice(device, layouts)) continue;
        const ok = await this.openAndAttach(device, layouts);
        if (ok) opened += 1;
      }
      return opened;
    } catch (err) {
      this.onEvent?.('hid:error', {
        phase: 'auto_reconnect',
        message: err instanceof Error ? err.message : String(err),
      });
      return 0;
    }
  }

  public async requestDevice(): Promise<WebHidStatus> {
    const hid = getNavigatorHid();
    if (!hid) {
      this.onEvent?.('hid:error', { phase: 'request', message: 'WebHID unavailable' });
      return this.getStatus();
    }
    this.ensureHidListeners(hid);
    try {
      const devices = await hid.requestDevice({
        filters: [
          { usagePage: 0x01, usage: 0x05 },
          { usagePage: 0x01, usage: 0x04 },
          { usagePage: 0x01, usage: 0x08 },
          { vendorId: XREAL_GAME_CONTROLLER_VENDOR_ID },
        ],
      });
      for (const device of devices) {
        const layouts = compileHidReportLayouts(device.collections ?? []);
        await this.openAndAttach(device, layouts);
      }
    } catch (err) {
      this.onEvent?.('hid:error', {
        phase: 'request',
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return this.getStatus();
  }

  public getStatus(): WebHidStatus {
    const primary = this.getPrimaryEntry();
    return {
      supported: this.isSupported(),
      connected: this.entries.size > 0,
      deviceCount: this.entries.size,
      deviceName: primary ? primary.device.productName || 'WebHID Controller' : '',
      vendorId: primary ? formatHexId(primary.device.vendorId) : '',
      productId: primary ? formatHexId(primary.device.productId) : '',
      reportCount: this.reportCount,
      lastReportId: this.lastReportId,
      lastRawHex: this.lastRawHex,
    };
  }

  public getState(): WebHidGamepadState {
    const status = this.getStatus();
    let hasParsedAxes = false;
    let hasParsedHat = false;
    let leftStick = { x: 0, y: 0 };
    let leftMag = 0;
    let rightStick = { x: 0, y: 0 };
    let rightMag = 0;
    const dpad = { up: false, down: false, left: false, right: false };
    let mergedButtons: boolean[] = [];
    let acBack = false;

    for (const entry of this.entries.values()) {
      if (entry.axisKeys.length > 0) hasParsedAxes = true;
      if (entry.hasHat) hasParsedHat = true;

      const lx = entry.lastAxes.x ?? 0;
      const ly = entry.lastAxes.y ?? 0;
      const lm = Math.hypot(lx, ly);
      if (lm > leftMag) {
        leftMag = lm;
        leftStick = { x: lx, y: ly };
      }

      const rs = pickRightStick(entry.lastAxes, entry.restAxes);
      const rm = Math.hypot(rs.x, rs.y);
      if (rm > rightMag) {
        rightMag = rm;
        rightStick = rs;
      }

      dpad.up = dpad.up || entry.lastDpad.up;
      dpad.down = dpad.down || entry.lastDpad.down;
      dpad.left = dpad.left || entry.lastDpad.left;
      dpad.right = dpad.right || entry.lastDpad.right;

      if (entry.lastButtons.length > mergedButtons.length) {
        const next = mergedButtons.slice();
        while (next.length < entry.lastButtons.length) next.push(false);
        mergedButtons = next;
      }
      for (let i = 0; i < entry.lastButtons.length; i += 1) {
        if (entry.lastButtons[i]) mergedButtons[i] = true;
      }
      acBack = acBack || entry.lastAcBack;
    }

    return {
      ...status,
      hasParsedAxes,
      hasParsedHat,
      leftStick,
      rightStick,
      dpad,
      buttons: mergedButtons,
      mappedButtons: mapStandaloneButtons(mergedButtons, acBack),
    };
  }

  public getDebugState(): WebHidDebugState {
    const state = this.getState();
    const devices: WebHidDebugDeviceInfo[] = Array.from(this.entries.values()).map((entry) => ({
      vendorId: formatHexId(entry.device.vendorId),
      productId: formatHexId(entry.device.productId),
      productName: entry.device.productName || 'WebHID Device',
      opened: entry.device.opened,
      compiledReportIds: Array.from(entry.layouts.keys()),
      axisKeys: entry.axisKeys.slice(),
      hasHat: entry.hasHat,
      buttonCount: entry.buttonCount,
      collectionsCount: entry.device.collections?.length ?? 0,
    }));

    return {
      supported: state.supported,
      connected: state.connected,
      reportCount: state.reportCount,
      lastReportId: state.lastReportId,
      lastRawHex: state.lastRawHex,
      leftStick: { x: round3(state.leftStick.x), y: round3(state.leftStick.y) },
      rightStick: { x: round3(state.rightStick.x), y: round3(state.rightStick.y) },
      dpad: { ...state.dpad },
      devices,
    };
  }

  public dispose(): void {
    this.disposed = true;
    const devices = Array.from(this.entries.keys());
    for (const device of devices) {
      this.detachDevice(device);
    }
    const hid = getNavigatorHid();
    if (hid && this.hidListenersAttached) {
      this.hidListenersAttached = false;
      hid.removeEventListener('connect', this.onConnectBound);
      hid.removeEventListener('disconnect', this.onDisconnectBound);
    }
  }

  private ensureHidListeners(hid: WebHidNavigatorHid): void {
    if (this.hidListenersAttached) return;
    this.hidListenersAttached = true;
    hid.addEventListener('connect', this.onConnectBound);
    hid.addEventListener('disconnect', this.onDisconnectBound);
  }

  private getPrimaryEntry(): HidDeviceEntry | null {
    let best: HidDeviceEntry | null = null;
    for (const entry of this.entries.values()) {
      if (!best) {
        best = entry;
        continue;
      }
      const entryScore = (entry.axisKeys.length > 0 ? 4 : 0) + (entry.hasHat ? 2 : 0) + (entry.lastReportSeq > best.lastReportSeq ? 1 : 0);
      const bestScore = (best.axisKeys.length > 0 ? 4 : 0) + (best.hasHat ? 2 : 0);
      if (entryScore > bestScore) {
        best = entry;
      }
    }
    return best;
  }

  private async openAndAttach(
    device: WebHidDevice,
    layouts: Map<number, CompiledHidReportLayout>,
  ): Promise<boolean> {
    if (this.entries.has(device)) return true;
    const inflight = this.opening.get(device);
    if (inflight) return inflight;

    const task = (async (): Promise<boolean> => {
      try {
        if (!device.opened) {
          await device.open();
        }
        if (this.disposed || this.entries.has(device)) return this.entries.has(device);

        const axisKeySet = new Set<string>();
        let hasHat = false;
        let maxButtonCount = 0;
        for (const layout of layouts.values()) {
          for (const a of layout.axes) axisKeySet.add(a.axis);
          if (layout.hat || layout.dpadBits.length > 0) hasHat = true;
          if (layout.maxButtonIndex + 1 > maxButtonCount) {
            maxButtonCount = layout.maxButtonIndex + 1;
          }
        }

        const entry: HidDeviceEntry = {
          device,
          layouts,
          listener: (ev) => this.handleInputReport(entry, ev),
          axisKeys: Array.from(axisKeySet),
          hasHat,
          buttonCount: maxButtonCount,
          restAxes: {},
          lastAxes: {},
          lastDpad: { up: false, down: false, left: false, right: false },
          lastButtons: [],
          lastAcBack: false,
          lastReportId: null,
          lastRawHex: '',
          lastReportSeq: 0,
          lastUnknownLogMs: 0,
        };

        device.addEventListener('inputreport', entry.listener);
        this.entries.set(device, entry);
        this.onEvent?.('hid:connect', {
          productName: device.productName,
          vendorId: formatHexId(device.vendorId),
          productId: formatHexId(device.productId),
          compiledReportIds: Array.from(layouts.keys()),
          axisKeys: entry.axisKeys,
          hasHat: entry.hasHat,
          buttonCount: entry.buttonCount,
          collectionsCount: device.collections?.length ?? 0,
        });
        return true;
      } catch (err) {
        this.onEvent?.('hid:error', {
          phase: 'open',
          productName: device.productName,
          vendorId: formatHexId(device.vendorId),
          productId: formatHexId(device.productId),
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      } finally {
        this.opening.delete(device);
      }
    })();

    this.opening.set(device, task);
    return task;
  }

  private detachDevice(device: WebHidDevice): void {
    const entry = this.entries.get(device);
    if (!entry) return;
    device.removeEventListener('inputreport', entry.listener);
    this.entries.delete(device);
  }

  private handleInputReport(entry: HidDeviceEntry, ev: WebHidInputReportEvent): void {
    this.reportCount += 1;
    this.lastReportId = ev.reportId;
    const rawHex = dataViewToHex(ev.data);
    this.lastRawHex = rawHex;
    entry.lastReportId = ev.reportId;
    entry.lastRawHex = rawHex;
    entry.lastReportSeq = this.reportCount;

    const layout = entry.layouts.get(ev.reportId);
    if (!layout) {
      const now = Date.now();
      if (now - entry.lastUnknownLogMs >= UNKNOWN_REPORT_LOG_THROTTLE_MS) {
        entry.lastUnknownLogMs = now;
        this.onEvent?.('hid:unknown_report', {
          productName: entry.device.productName,
          reportId: ev.reportId,
          byteLength: ev.data.byteLength,
          rawHex,
        });
      }
      return;
    }

    const parsed = parseHidInputReport(layout, ev.data);
    for (const [k, v] of Object.entries(parsed.axes) as Array<[HidAxisKey, number | undefined]>) {
      if (v === undefined) continue;
      if (entry.restAxes[k] === undefined) {
        entry.restAxes[k] = v;
      }
      entry.lastAxes[k] = v;
    }
    entry.lastDpad = {
      up: parsed.hat.up || parsed.dpadBits.up,
      down: parsed.hat.down || parsed.dpadBits.down,
      left: parsed.hat.left || parsed.dpadBits.left,
      right: parsed.hat.right || parsed.dpadBits.right,
    };
    entry.lastButtons = parsed.buttons;
    entry.lastAcBack = parsed.acBack;
  }
}
