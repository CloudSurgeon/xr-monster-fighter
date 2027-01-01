import codexJson from '../data/codex.json';
import type { ArenaThemeKey } from './arenas';
import type { MonsterKey } from './roster';

export interface FighterCodexEntry {
  readonly name: string;
  readonly title: string;
  readonly palette: readonly string[];
  readonly archetype: string;
  readonly signature_special: string;
  readonly codex_bio: string;
  readonly fighting_style_tagline: string;
  readonly pre_fight_intro_quote: string;
  readonly rival_intro_callouts: Partial<Record<MonsterKey, string>>;
  readonly phase_2_enrage_quote?: string;
  readonly victory_quote: string;
}

export interface StageCodexEntry {
  readonly name: string;
  readonly subtitle: string;
  readonly mechanic: string;
  readonly lore_blurb: string;
}

export interface AuraArenaCodex {
  readonly fighters: Record<MonsterKey, FighterCodexEntry>;
  readonly stages: Record<ArenaThemeKey, StageCodexEntry>;
}

export const AURA_CODEX: AuraArenaCodex = codexJson as AuraArenaCodex;

export function getFighterCodex(key: MonsterKey): FighterCodexEntry {
  return AURA_CODEX.fighters[key];
}

export function getStageCodex(key: ArenaThemeKey): StageCodexEntry {
  return AURA_CODEX.stages[key];
}

export function getPreFightQuote(speakerKey: MonsterKey, opponentKey: MonsterKey): string {
  const entry = getFighterCodex(speakerKey);
  return entry.rival_intro_callouts[opponentKey] ?? entry.pre_fight_intro_quote;
}

export function getVictoryQuote(winnerKey: MonsterKey): string {
  return getFighterCodex(winnerKey).victory_quote;
}

export function getBossPhase2Quote(bossKey: MonsterKey): string | null {
  return getFighterCodex(bossKey).phase_2_enrage_quote ?? null;
}
