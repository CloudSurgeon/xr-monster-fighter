export type MonsterKey =
  | 'volt-lynx'
  | 'magma-rex'
  | 'aegis-golem'
  | 'zephyr-mantis'
  | 'adam-mech'
  | 'chrono-titan';

export interface MonsterPalette {
  readonly armorHex: number;
  readonly accentHex: number;
  readonly coreHex: number;
  readonly rimHex: number;
  readonly trimHex: number;
  readonly crackHex: number;
  readonly trailHex: number;
  readonly hudPrimaryCss: string;
  readonly hudSecondaryCss: string;
}

export interface MonsterConfig {
  readonly key: MonsterKey;
  readonly name: string;
  readonly title: string;
  readonly specialName: string;
  readonly isBoss?: boolean;
  readonly scale?: number;
  readonly maxHp: number;
  readonly moveSpeedMult: number;
  readonly dashSpeedMult: number;
  readonly staminaRegenMult: number;
  readonly damageMult: number;
  readonly knockbackMult: number;
  readonly reachMult: number;
  readonly parryWindowBonus: number;
  readonly heavyFootstep: boolean;
  readonly palette: MonsterPalette;
}

export const MONSTER_ROSTER: Record<MonsterKey, MonsterConfig> = {
  'volt-lynx': {
    key: 'volt-lynx',
    name: 'VOLT-LYNX',
    title: 'Cyber-Beast',
    specialName: 'PLASMA BLINK BARRAGE',
    maxHp: 100,
    moveSpeedMult: 1.08,
    dashSpeedMult: 1.08,
    staminaRegenMult: 1.05,
    damageMult: 1.0,
    knockbackMult: 1.0,
    reachMult: 1.0,
    parryWindowBonus: 0,
    heavyFootstep: false,
    palette: {
      armorHex: 0xbef8ff,
      accentHex: 0x2aa8ff,
      coreHex: 0x00f5ff,
      rimHex: 0x3ef8ff,
      trimHex: 0xe6ffff,
      crackHex: 0x00f5ff,
      trailHex: 0x45f8ff,
      hudPrimaryCss: '#00f5ff',
      hudSecondaryCss: '#48b8ff',
    },
  },
  'magma-rex': {
    key: 'magma-rex',
    name: 'MAGMA-REX',
    title: 'Armored Brute',
    specialName: 'MAGMA GEYSER WAVE',
    maxHp: 112,
    moveSpeedMult: 0.90,
    dashSpeedMult: 0.92,
    staminaRegenMult: 0.95,
    damageMult: 1.15,
    knockbackMult: 1.15,
    reachMult: 1.04,
    parryWindowBonus: 0,
    heavyFootstep: true,
    palette: {
      armorHex: 0xffd7be,
      accentHex: 0xff7b00,
      coreHex: 0xff2a4b,
      rimHex: 0xff5a2b,
      trimHex: 0xffda47,
      crackHex: 0xffae24,
      trailHex: 0xff7b28,
      hudPrimaryCss: '#ff3e5a',
      hudSecondaryCss: '#ff8c2e',
    },
  },
  'aegis-golem': {
    key: 'aegis-golem',
    name: 'AEGIS-GOLEM',
    title: 'Crystal Titan',
    specialName: 'PRISM CITADEL NOVA',
    maxHp: 115,
    moveSpeedMult: 0.92,
    dashSpeedMult: 0.94,
    staminaRegenMult: 1.0,
    damageMult: 1.04,
    knockbackMult: 1.12,
    reachMult: 1.02,
    parryWindowBonus: 0.07,
    heavyFootstep: true,
    palette: {
      armorHex: 0xc8ffe6,
      accentHex: 0x22d98e,
      coreHex: 0x28ff9c,
      rimHex: 0x56ffc0,
      trimHex: 0xffd94a,
      crackHex: 0xffe46b,
      trailHex: 0x3dffad,
      hudPrimaryCss: '#28ff9c',
      hudSecondaryCss: '#ffd94a',
    },
  },
  'zephyr-mantis': {
    key: 'zephyr-mantis',
    name: 'ZEPHYR-MANTIS',
    title: 'Cyber-Mantis',
    specialName: 'CYCLONE VORTEX',
    maxHp: 92,
    moveSpeedMult: 1.14,
    dashSpeedMult: 1.14,
    staminaRegenMult: 1.18,
    damageMult: 0.96,
    knockbackMult: 0.95,
    reachMult: 1.12,
    parryWindowBonus: 0.02,
    heavyFootstep: false,
    palette: {
      armorHex: 0xe6ffd1,
      accentHex: 0x76e832,
      coreHex: 0xa8ff2e,
      rimHex: 0xc2ff54,
      trimHex: 0xe4ffff,
      crackHex: 0xd9ff4d,
      trailHex: 0xbaff3d,
      hudPrimaryCss: '#a8ff2e',
      hudSecondaryCss: '#e4ffff',
    },
  },
  'adam-mech': {
    key: 'adam-mech',
    name: 'ADAM-MECH',
    title: 'Mech-Suited Brawler',
    specialName: 'METEOR ELBOW DROP',
    maxHp: 110,
    moveSpeedMult: 0.94,
    dashSpeedMult: 0.98,
    staminaRegenMult: 1.0,
    damageMult: 1.16,
    knockbackMult: 1.18,
    reachMult: 1.05,
    parryWindowBonus: 0.02,
    heavyFootstep: true,
    palette: {
      armorHex: 0xff3b2f,
      accentHex: 0xffb824,
      coreHex: 0xffd23f,
      rimHex: 0xff6228,
      trimHex: 0xffe066,
      crackHex: 0xff9a1f,
      trailHex: 0xffae24,
      hudPrimaryCss: '#ff4838',
      hudSecondaryCss: '#ffd047',
    },
  },
  'chrono-titan': {
    key: 'chrono-titan',
    name: 'CHRONO-TITAN',
    title: 'Kaiju Apex Boss',
    specialName: 'CHRONO NOVA PULSE',
    isBoss: true,
    scale: 1.36,
    maxHp: 170,
    moveSpeedMult: 0.88,
    dashSpeedMult: 0.90,
    staminaRegenMult: 1.08,
    damageMult: 1.18,
    knockbackMult: 1.25,
    reachMult: 1.18,
    parryWindowBonus: 0,
    heavyFootstep: true,
    palette: {
      armorHex: 0xf4dcff,
      accentHex: 0xd048ff,
      coreHex: 0xffd94a,
      rimHex: 0xff5ce6,
      trimHex: 0xffffff,
      crackHex: 0xffb830,
      trailHex: 0xff62f0,
      hudPrimaryCss: '#e458ff',
      hudSecondaryCss: '#ffd94a',
    },
  },
};

export const MONSTER_LIST: MonsterConfig[] = [
  MONSTER_ROSTER['volt-lynx'],
  MONSTER_ROSTER['magma-rex'],
  MONSTER_ROSTER['aegis-golem'],
  MONSTER_ROSTER['zephyr-mantis'],
  MONSTER_ROSTER['adam-mech'],
];

export const ALL_MONSTER_LIST: MonsterConfig[] = [
  ...MONSTER_LIST,
  MONSTER_ROSTER['chrono-titan'],
];

/**
 * Returns the 3 other fighters ordered in ascending Arcade Ladder difficulty,
 * ensuring a heavy titan (`magma-rex` or `aegis-golem`) caps Stage 3 before the boss.
 */
export function getArcadeOpponents(playerKey: MonsterKey): MonsterKey[] {
  const order: MonsterKey[] =
    playerKey === 'magma-rex'
      ? ['zephyr-mantis', 'volt-lynx', 'adam-mech']
      : playerKey === 'adam-mech'
        ? ['volt-lynx', 'zephyr-mantis', 'magma-rex']
        : playerKey === 'aegis-golem'
          ? ['volt-lynx', 'zephyr-mantis', 'magma-rex']
          : playerKey === 'zephyr-mantis'
            ? ['volt-lynx', 'aegis-golem', 'magma-rex']
            : ['zephyr-mantis', 'aegis-golem', 'magma-rex'];
  return order.filter((k) => k !== playerKey);
}
