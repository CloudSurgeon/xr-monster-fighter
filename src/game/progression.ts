import type { GameMode } from './types';

export type SurvivalPerkKey =
  | 'chain-lightning'
  | 'wide-parry'
  | 'vampiric-special'
  | 'double-dash'
  | 'glass-cannon'
  | 'titan-plating';

export interface SurvivalPerkDef {
  readonly key: SurvivalPerkKey;
  readonly name: string;
  readonly glyph: string;
  readonly description: string;
  readonly accentCss: string;
}

export const SURVIVAL_PERKS: readonly SurvivalPerkDef[] = [
  {
    key: 'chain-lightning',
    name: 'CHAIN LIGHTNING',
    glyph: '⚡',
    description: 'Combo finishers & Launchers deal +7 arc damage.',
    accentCss: '#00f5ff',
  },
  {
    key: 'wide-parry',
    name: 'CHRONO GUARD',
    glyph: '◈',
    description: '+0.10s Parry window and +12 bonus Special on parry.',
    accentCss: '#ffe44d',
  },
  {
    key: 'vampiric-special',
    name: 'SIPHON SURGE',
    glyph: '✦',
    description: 'Unleashing Special heals +18% Max HP.',
    accentCss: '#28ff9c',
  },
  {
    key: 'double-dash',
    name: 'PHASE STEP',
    glyph: '»',
    description: 'Dash cooldown -45% and stamina cost -6.',
    accentCss: '#72f6ff',
  },
  {
    key: 'glass-cannon',
    name: 'APEX OVERLOAD',
    glyph: '▲',
    description: '+30% Attack damage, +15% damage taken.',
    accentCss: '#ff5268',
  },
  {
    key: 'titan-plating',
    name: 'TITAN PLATING',
    glyph: '⬢',
    description: '+25 Max HP and instant armor top-off.',
    accentCss: '#a8ff2e',
  },
];

export function pickRandomPerks(
  owned: readonly SurvivalPerkKey[],
  count: number = 3,
  seed?: number,
): SurvivalPerkDef[] {
  const ownedSet = new Set(owned);
  const unowned = SURVIVAL_PERKS.filter((p) => !ownedSet.has(p.key));
  const pool = unowned.length >= count ? [...unowned] : [...SURVIVAL_PERKS];

  let rngState = (seed ?? Date.now()) >>> 0;
  const nextRand = (): number => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  return pool.slice(0, Math.min(count, pool.length));
}

export interface FighterModifiers {
  damageMult: number;
  damageTakenMult: number;
  parryWindowBonus: number;
  parrySpecialBonus: number;
  dashCooldownMult: number;
  dashCostDelta: number;
  vampiricSpecialHealRatio: number;
  chainLightningFinisher: boolean;
  maxHpBonus: number;
  bossScale: number;
}

export function createDefaultModifiers(): FighterModifiers {
  return {
    damageMult: 1,
    damageTakenMult: 1,
    parryWindowBonus: 0,
    parrySpecialBonus: 0,
    dashCooldownMult: 1,
    dashCostDelta: 0,
    vampiricSpecialHealRatio: 0,
    chainLightningFinisher: false,
    maxHpBonus: 0,
    bossScale: 1,
  };
}

export function buildModifiersFromPerks(perks: readonly SurvivalPerkKey[]): FighterModifiers {
  const mods = createDefaultModifiers();
  for (const key of perks) {
    switch (key) {
      case 'chain-lightning':
        mods.chainLightningFinisher = true;
        break;
      case 'wide-parry':
        mods.parryWindowBonus += 0.1;
        mods.parrySpecialBonus += 12;
        break;
      case 'vampiric-special':
        mods.vampiricSpecialHealRatio += 0.18;
        break;
      case 'double-dash':
        mods.dashCooldownMult *= 0.55;
        mods.dashCostDelta -= 6;
        break;
      case 'glass-cannon':
        mods.damageMult *= 1.3;
        mods.damageTakenMult *= 1.15;
        break;
      case 'titan-plating':
        mods.maxHpBonus += 25;
        break;
    }
  }
  return mods;
}

export type MatchGrade = 'S' | 'A' | 'B' | 'C';

export interface MatchStats {
  mode: GameMode;
  won: boolean;
  damageDealt: number;
  damageTaken: number;
  hitsLanded: number;
  parries: number;
  guardBreaks: number;
  wallSplats: number;
  clashesWon: number;
  counterHits: number;
  maxCombo: number;
  elapsedSeconds: number;
  waveReached: number;
}

export function createEmptyMatchStats(mode: GameMode): MatchStats {
  return {
    mode,
    won: false,
    damageDealt: 0,
    damageTaken: 0,
    hitsLanded: 0,
    parries: 0,
    guardBreaks: 0,
    wallSplats: 0,
    clashesWon: 0,
    counterHits: 0,
    maxCombo: 0,
    elapsedSeconds: 0,
    waveReached: 1,
  };
}

export function computeMatchGrade(stats: MatchStats): MatchGrade {
  let score = 0;
  if (stats.won) score += 34;

  const totalExchange = Math.max(1, stats.damageDealt + stats.damageTaken);
  const efficiency = stats.damageDealt / totalExchange;
  score += Math.round(efficiency * 28);

  score += Math.min(18, stats.maxCombo * 3);
  score += Math.min(16, stats.parries * 6);
  score += Math.min(10, stats.counterHits * 4);
  score += Math.min(10, stats.wallSplats * 4);
  score += Math.min(10, stats.clashesWon * 7);
  score += Math.min(8, stats.guardBreaks * 4);

  if (stats.mode === 'survival') {
    score += Math.min(20, (stats.waveReached - 1) * 5);
  }

  if (score >= 82) return 'S';
  if (score >= 62) return 'A';
  if (score >= 42) return 'B';
  return 'C';
}

export interface PlayerRecords {
  totalWins: number;
  bestCombo: number;
  bestParryStreak: number;
  bestArcadeTimeSec: number | null;
  bestSurvivalWave: number;
  bossesDefeated: number;
  clashesWon: number;
}

const RECORDS_STORAGE_KEY = 'aura-arena-records-v1';

export function createDefaultRecords(): PlayerRecords {
  return {
    totalWins: 0,
    bestCombo: 0,
    bestParryStreak: 0,
    bestArcadeTimeSec: null,
    bestSurvivalWave: 0,
    bossesDefeated: 0,
    clashesWon: 0,
  };
}

export function loadPlayerRecords(): PlayerRecords {
  const base = createDefaultRecords();
  try {
    if (typeof localStorage === 'undefined') return base;
    const raw = localStorage.getItem(RECORDS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<PlayerRecords>;
    return {
      totalWins: typeof parsed.totalWins === 'number' ? Math.max(0, Math.floor(parsed.totalWins)) : 0,
      bestCombo: typeof parsed.bestCombo === 'number' ? Math.max(0, Math.floor(parsed.bestCombo)) : 0,
      bestParryStreak:
        typeof parsed.bestParryStreak === 'number'
          ? Math.max(0, Math.floor(parsed.bestParryStreak))
          : 0,
      bestArcadeTimeSec:
        typeof parsed.bestArcadeTimeSec === 'number' && Number.isFinite(parsed.bestArcadeTimeSec)
          ? parsed.bestArcadeTimeSec
          : null,
      bestSurvivalWave:
        typeof parsed.bestSurvivalWave === 'number'
          ? Math.max(0, Math.floor(parsed.bestSurvivalWave))
          : 0,
      bossesDefeated:
        typeof parsed.bossesDefeated === 'number'
          ? Math.max(0, Math.floor(parsed.bossesDefeated))
          : 0,
      clashesWon:
        typeof parsed.clashesWon === 'number' ? Math.max(0, Math.floor(parsed.clashesWon)) : 0,
    };
  } catch {
    return base;
  }
}

export function savePlayerRecords(records: PlayerRecords): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage failures in private/headless contexts
  }
}

export function applyMatchToRecords(
  current: PlayerRecords,
  stats: MatchStats,
  parryStreak: number,
): { records: PlayerRecords; newRecords: string[] } {
  const next: PlayerRecords = { ...current };
  const newRecords: string[] = [];

  if (stats.won && stats.mode !== 'training' && stats.mode !== 'exhibition') {
    next.totalWins += 1;
  }
  next.clashesWon += Math.max(0, stats.clashesWon);

  if (stats.maxCombo > next.bestCombo) {
    next.bestCombo = stats.maxCombo;
    if (stats.maxCombo >= 3) newRecords.push(`BEST COMBO ${stats.maxCombo}`);
  }
  if (parryStreak > next.bestParryStreak) {
    next.bestParryStreak = parryStreak;
    if (parryStreak >= 2) newRecords.push(`PARRY STREAK ${parryStreak}`);
  }
  if (stats.mode === 'survival' && stats.waveReached > next.bestSurvivalWave) {
    next.bestSurvivalWave = stats.waveReached;
    newRecords.push(`BEST WAVE ${stats.waveReached}`);
  }
  if (stats.mode === 'arcade' && stats.won && stats.elapsedSeconds > 1) {
    if (next.bestArcadeTimeSec === null || stats.elapsedSeconds < next.bestArcadeTimeSec) {
      next.bestArcadeTimeSec = Math.round(stats.elapsedSeconds);
      newRecords.push(`FASTEST ARCADE ${next.bestArcadeTimeSec}s`);
    }
  }
  if ((stats.mode === 'boss' || stats.mode === 'arcade') && stats.won) {
    next.bossesDefeated += 1;
    if (stats.mode === 'boss' && current.bossesDefeated === 0) {
      newRecords.push('APEX TITAN SLAIN');
    }
  }

  return { records: next, newRecords };
}
