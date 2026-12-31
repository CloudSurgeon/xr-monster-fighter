export type ArenaThemeKey = 'cyber-deck' | 'storm-deck' | 'magma-caldera' | 'prism-nexus';

export interface ArenaThemeConfig {
  readonly key: ArenaThemeKey;
  readonly name: string;
  readonly shortName: string;
  readonly subtitle: string;
  readonly mechanicHint: string;
  readonly floorTintHex: number;
  readonly apronHex: number;
  readonly railHex: number;
  readonly railEmissiveHex: number;
  readonly haloPrimaryHex: number;
  readonly haloSecondaryHex: number;
  readonly pylonLeftHex: number;
  readonly pylonRightHex: number;
  readonly pylonMidHex: number;
  readonly hudAccentCss: string;
}

export const ARENA_THEMES: Record<ArenaThemeKey, ArenaThemeConfig> = {
  'cyber-deck': {
    key: 'cyber-deck',
    name: 'AURA DECK',
    shortName: 'AURA Deck',
    subtitle: 'Classic Holographic Duel Ring',
    mechanicHint: 'Pure skill · Wall-Splat pylons',
    floorTintHex: 0xffffff,
    apronHex: 0x50f6ff,
    railHex: 0xb8fcff,
    railEmissiveHex: 0x00efff,
    haloPrimaryHex: 0x2df6ff,
    haloSecondaryHex: 0xff5a6e,
    pylonLeftHex: 0x00f5ff,
    pylonRightHex: 0xff4b66,
    pylonMidHex: 0x70d8ff,
    hudAccentCss: '#00f5ff',
  },
  'storm-deck': {
    key: 'storm-deck',
    name: 'STORM DECK',
    shortName: 'Storm Deck',
    subtitle: 'High-Voltage Perimeter Pylons',
    mechanicHint: 'Charged pylons deal Shock Stun',
    floorTintHex: 0x9ed8ff,
    apronHex: 0x48b8ff,
    railHex: 0xdff6ff,
    railEmissiveHex: 0x3b8bff,
    haloPrimaryHex: 0x48b8ff,
    haloSecondaryHex: 0xffe44d,
    pylonLeftHex: 0x48b8ff,
    pylonRightHex: 0xffe44d,
    pylonMidHex: 0x8ad8ff,
    hudAccentCss: '#48b8ff',
  },
  'magma-caldera': {
    key: 'magma-caldera',
    name: 'MAGMA CALDERA',
    shortName: 'Magma Caldera',
    subtitle: 'Volcanic Vent Ring',
    mechanicHint: 'Floor vents erupt periodically',
    floorTintHex: 0xffb894,
    apronHex: 0xff7b28,
    railHex: 0xffe2bf,
    railEmissiveHex: 0xff5a24,
    haloPrimaryHex: 0xff8c2e,
    haloSecondaryHex: 0xff3850,
    pylonLeftHex: 0xff9b28,
    pylonRightHex: 0xff3850,
    pylonMidHex: 0xffd04d,
    hudAccentCss: '#ff8c2e',
  },
  'prism-nexus': {
    key: 'prism-nexus',
    name: 'PRISM NEXUS',
    shortName: 'Prism Nexus',
    subtitle: 'Crystal Energy Core',
    mechanicHint: 'Dash into orbs for Special & HP',
    floorTintHex: 0xc2ffea,
    apronHex: 0x28ff9c,
    railHex: 0xeefff9,
    railEmissiveHex: 0x28ff9c,
    haloPrimaryHex: 0x28ff9c,
    haloSecondaryHex: 0xe458ff,
    pylonLeftHex: 0x28ff9c,
    pylonRightHex: 0xe458ff,
    pylonMidHex: 0x7effdf,
    hudAccentCss: '#28ff9c',
  },
};

export const ARENA_THEME_LIST: readonly ArenaThemeConfig[] = [
  ARENA_THEMES['cyber-deck'],
  ARENA_THEMES['storm-deck'],
  ARENA_THEMES['magma-caldera'],
  ARENA_THEMES['prism-nexus'],
];
