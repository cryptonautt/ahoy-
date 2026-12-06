// Player profiles, tokens, war info & faction scores. Optional JSON persistence.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FACTION_IDS, LOBBY, SHIP_CLASS_ORDER, WAR, PRIZE_POOL, PRIZE_VALUE, emptySkills, defaultLook, isValidLook, type WarHistoryEntry, type FactionId, type PlayerProfile, type WarInfo,
  type PrizeShip, type ShipClassId, type CampaignProgress, STAGE_COUNT, ENDINGS, emptyCampaign,
} from '@ahoy/shared';
import { randId, randToken } from './util.js';

export interface PersistShape {
  version: 1;
  war: { warNumber: number; startedAt: number; scores: Record<FactionId, number>; prizePool?: number; contributionRemainder?: number; history?: WarHistoryEntry[] };
  tokens: Record<string, string>;
  profiles: PlayerProfile[];
}

export class ProfileStore {
  private profiles = new Map<string, PlayerProfile>();
  private tokens = new Map<string, string>(); // token -> profileId
  warNumber = 1;
  prizePool: number = PRIZE_POOL.seed;
  contributionRemainder = 0;
  history: WarHistoryEntry[] = [];
  readonly warDurationMs = (() => {
    const seconds = Number(process.env.AHOY_WAR_SECONDS);
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : WAR.durationDays * 86400000;
  })();
  warStartedAt: number;
  private scores: Record<FactionId, number>;
  private dirty = false;
  private file: string | null;

  constructor(dataDir: string | null, now: number, fileName = 'profiles.json') {
    this.warStartedAt = now;
    this.scores = Object.fromEntries(FACTION_IDS.map(f => [f, 0])) as Record<FactionId, number>;
    this.file = dataDir ? join(dataDir, fileName) : null;
  }

  /** Load from disk if persistence is enabled and the file exists. Never throws. */
  load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as PersistShape;
      this.restoreSnapshot(data);
    } catch (err) {
      console.warn(`[profiles] failed to load ${this.file}:`, err);
    }
  }

  snapshot(): PersistShape {
    return { version: 1, war: { warNumber: this.warNumber, startedAt: this.warStartedAt, scores: { ...this.scores }, prizePool: this.prizePool, contributionRemainder: this.contributionRemainder, history: this.history }, tokens: Object.fromEntries(this.tokens), profiles: this.all() };
  }
  restoreSnapshot(data: PersistShape): void {
    this.profiles.clear(); this.tokens.clear();
      if (data && data.war) {
        this.prizePool = Math.max(0, Math.floor(data.war.prizePool ?? PRIZE_POOL.seed));
        this.contributionRemainder = data.war.contributionRemainder ?? 0;
        this.history = (data.war.history ?? []).slice(0, PRIZE_POOL.historyKept);
        this.warNumber = Number(data.war.warNumber) || 1;
        this.warStartedAt = Number(data.war.startedAt) || this.warStartedAt;
        for (const f of FACTION_IDS) this.scores[f] = Number(data.war.scores?.[f]) || 0;
      }
      for (const p of data.profiles ?? []) {
        if (!p || typeof p.id !== 'string') continue;
        this.profiles.set(p.id, normalizeProfile(p));
      }
      for (const [tok, id] of Object.entries(data.tokens ?? {})) if (this.profiles.has(id)) this.tokens.set(tok, id);
  }

  /** Write to disk if dirty. Atomic (tmp + rename). Never throws. */
  save(force = false): void {
    if (!this.file || (!this.dirty && !force)) return;
    try {
      const dir = join(this.file, '..');
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      const data: PersistShape = {
        version: 1,
        war: { warNumber: this.warNumber, startedAt: this.warStartedAt, scores: { ...this.scores }, prizePool: this.prizePool, contributionRemainder: this.contributionRemainder, history: this.history },
        tokens: Object.fromEntries(this.tokens),
        profiles: [...this.profiles.values()],
      };
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(data));
      renameSync(tmp, this.file);
      this.dirty = false;
    } catch (err) {
      console.warn(`[profiles] failed to save ${this.file}:`, err);
    }
  }

  all(): PlayerProfile[] { return [...this.profiles.values()]; }
  replaceProfiles(profiles: PlayerProfile[]): void {
    this.profiles = new Map(profiles.map(p => [p.id, p])); this.dirty = true;
  }
  issueToken(profileId: string): string {
    if (!this.profiles.has(profileId)) throw new Error('Unknown profile');
    const token = randToken(); this.tokens.set(token, profileId); this.dirty = true; return token;
  }
  fundExtraction(gold: number): void {
    this.contributionRemainder += Math.max(0, gold) * PRIZE_POOL.extractionContribution;
    const coins = Math.floor(this.contributionRemainder + 1e-9);
    this.prizePool += coins; this.contributionRemainder = Math.max(0, this.contributionRemainder - coins); this.dirty = true;
  }
  startNextWar(entry: WarHistoryEntry, now: number): void {
    this.history = [entry, ...this.history].slice(0, PRIZE_POOL.historyKept);
    this.warNumber++; this.warStartedAt = now; this.prizePool = PRIZE_POOL.seed; this.contributionRemainder = 0;
    for (const faction of FACTION_IDS) this.scores[faction] = 0;
    this.dirty = true;
  }
  markDirty(): void { this.dirty = true; }

  create(name: string): { profile: PlayerProfile; token: string } {
    const id = randId('p_');
    const profile: PlayerProfile = {
      id, look: defaultLook(id),
      name,
      faction: null,
      gold: LOBBY.startingGold,
      seaShards: 0,
      materials: 0,
      ownedShips: ['light_skiff'],
      ammoPacks: 0,
      reputation: 0, xp: 0, skills: emptySkills(), account: null, tutorialDone: false,
      stats: { voyages: 0, extractions: 0, sinks: 0, shipsSunk: 0, goldEarned: 0 },
      prizeShips: [],
      campaign: emptyCampaign(),
    };
    const token = randToken();
    this.profiles.set(profile.id, profile);
    this.tokens.set(token, profile.id);
    this.dirty = true;
    return { profile, token };
  }

  byToken(token: string): PlayerProfile | undefined {
    const id = this.tokens.get(token);
    return id ? this.profiles.get(id) : undefined;
  }

  get(id: string): PlayerProfile | undefined { return this.profiles.get(id); }

  addScore(faction: FactionId, amount: number): void {
    if (!(amount > 0)) return;
    this.scores[faction] += amount;
    this.dirty = true;
  }

  warInfo(): WarInfo {
    const players = Object.fromEntries(FACTION_IDS.map(f => [f, 0])) as Record<FactionId, number>;
    for (const p of this.profiles.values()) if (p.faction) players[p.faction]++;
    return {
      warNumber: this.warNumber,
      endsAt: this.warStartedAt + this.warDurationMs,
      prizePool: this.prizePool, history: structuredClone(this.history),
      scores: FACTION_IDS.map(f => ({ faction: f, score: Math.floor(this.scores[f]), players: players[f] })),
    };
  }
}

function normalizeProfile(p: PlayerProfile): PlayerProfile {
  const owned = Array.isArray(p.ownedShips) ? p.ownedShips.filter(s => SHIP_CLASS_ORDER.includes(s)) : [];
  if (!owned.includes('light_skiff')) owned.unshift('light_skiff');
  const s = p.stats ?? ({} as PlayerProfile['stats']);
  return {
    id: p.id,
    name: String(p.name ?? 'Pirate'),
    faction: FACTION_IDS.includes(p.faction as FactionId) ? p.faction : null,
    gold: Math.max(0, Math.floor(Number(p.gold) || 0)),
    seaShards: Math.max(0, Math.floor(Number(p.seaShards) || 0)),
    materials: Math.max(0, Math.floor(Number(p.materials) || 0)),
    ownedShips: owned,
    ammoPacks: Math.max(0, Math.floor(Number(p.ammoPacks) || 0)),
    reputation: Number(p.reputation) || 0,
    xp: Math.max(0, Number(p.xp) || 0),
    skills: Object.fromEntries(Object.keys(emptySkills()).map(k => [k, Math.max(0, Number(p.skills?.[k as keyof PlayerProfile['skills']]) || 0)])) as PlayerProfile['skills'],
    account: typeof p.account === 'string' ? p.account : null,
    tutorialDone: p.tutorialDone === true,
    // Both legacy profiles.json and checkpoint.profiles pass through this migration.
    look: isValidLook(p.look) ? p.look : defaultLook(p.id),
    stats: {
      voyages: Number(s.voyages) || 0, extractions: Number(s.extractions) || 0, sinks: Number(s.sinks) || 0,
      shipsSunk: Number(s.shipsSunk) || 0, goldEarned: Number(s.goldEarned) || 0,
    },
    prizeShips: normalizePrizes(p.prizeShips),
    campaign: normalizeCampaign(p.campaign),
  };
}

/** Saved campaign progress: clamp the stage count, keep string titles, validate the ending. */
export function normalizeCampaign(c: unknown): CampaignProgress {
  const raw = (c && typeof c === 'object' ? c : {}) as Partial<CampaignProgress>;
  const cleared = Math.max(0, Math.min(STAGE_COUNT, Math.floor(Number(raw.cleared) || 0)));
  const titles = Array.isArray(raw.titles) ? raw.titles.filter((t: unknown): t is string => typeof t === 'string').slice(-20) : [];
  const ending = raw.ending && raw.ending in ENDINGS ? raw.ending : null;
  const subs = Array.isArray(raw.subs) ? [...new Set(raw.subs.filter((t: unknown): t is string => typeof t === 'string' && /^\d+\.[a-z]$/.test(t)))].slice(0, 200) : [];
  return { cleared, titles, ending, subs };
}

/** Saved prize ships: keep well-formed entries only, offers clamped to their class range, no duplicate ids. */
function normalizePrizes(list: unknown): PrizeShip[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>(), out: PrizeShip[] = [];
  for (const raw of list as Partial<PrizeShip>[]) {
    if (!raw || typeof raw.id !== 'string' || seen.has(raw.id) || !SHIP_CLASS_ORDER.includes(raw.shipClass as ShipClassId)) continue;
    const [lo, hi] = PRIZE_VALUE[raw.shipClass as ShipClassId];
    seen.add(raw.id);
    out.push({
      id: raw.id, shipClass: raw.shipClass as ShipClassId, name: String(raw.name ?? 'Prize'),
      capturedAt: Number(raw.capturedAt) || 0, offer: Math.max(lo, Math.min(hi, Math.floor(Number(raw.offer) || lo))),
    });
  }
  return out;
}
