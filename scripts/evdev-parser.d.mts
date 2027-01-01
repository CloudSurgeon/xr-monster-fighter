export interface EvdevAbsAxisInfo {
  value: number;
  min: number;
  max: number;
  flat: number;
}

export interface EvdevDeviceInfo {
  path: string;
  name: string;
  keyCodes: Set<number>;
  absAxes: Map<number, EvdevAbsAxisInfo>;
}

export interface EvdevEvent {
  path: string;
  type: number;
  code: number;
  value: number;
}

export interface EvdevSnapshotPayload {
  source: 'adb-evdev';
  deviceName: string;
  timestamp: number;
  leftStick: { x: number; y: number };
  rightStick: { x: number; y: number };
  dpad: { up: boolean; down: boolean; left: boolean; right: boolean };
  buttons: {
    light: boolean;
    heavy: boolean;
    dash: boolean;
    block: boolean;
    special: boolean;
    specialAlt: boolean;
    select: boolean;
    start: boolean;
    place: boolean;
  };
  rawButtons: boolean[];
}

export function parseGeteventCapabilities(output: string): EvdevDeviceInfo[];
export function scoreEvdevGamepadDevice(dev: EvdevDeviceInfo): number;
export function selectGamepadDevices(devices: readonly EvdevDeviceInfo[]): EvdevDeviceInfo[];
export function parseGeteventLine(line: string, fallbackPath?: string): EvdevEvent | null;

export class EvdevGamepadTracker {
  readonly deviceName: string;
  readonly rightAxisX: number;
  readonly rightAxisY: number;

  constructor(options?: {
    deviceName?: string;
    absAxes?: Map<number, EvdevAbsAxisInfo>;
  });

  applyEvent(ev: EvdevEvent | null): EvdevSnapshotPayload | null;
  getSnapshot(): EvdevSnapshotPayload;
  resetNeutral(): EvdevSnapshotPayload;
}
