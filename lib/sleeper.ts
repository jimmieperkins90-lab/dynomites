import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const BASE = "https://api.sleeper.app/v1";

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Sleeper API ${url} -> ${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export type SleeperLeague = {
  league_id: string;
  previous_league_id: string | null;
  name: string;
  season: string;
  status: string;
  total_rosters: number;
  settings: { playoff_week_start?: number };
  roster_positions: string[];
};

export type SleeperUser = {
  user_id: string;
  display_name: string;
  avatar: string | null;
  // metadata.avatar is the custom TEAM logo (a full image URL) a manager can
  // set per league; `avatar` is their personal profile photo id.
  metadata?: { team_name?: string; avatar?: string };
};

export type SleeperRoster = {
  roster_id: number;
  owner_id: string | null;
  settings: {
    wins: number;
    losses: number;
    ties: number;
    fpts: number;
    fpts_decimal?: number;
    fpts_against: number;
    fpts_against_decimal?: number;
    ppts?: number; // potential points: the best possible lineup every week ("Max PF")
    ppts_decimal?: number;
    rank?: number;
  };
};

export type SleeperMatchup = {
  matchup_id: number | null;
  roster_id: number;
  points: number;
  starters: string[];
  players: string[];
  players_points: Record<string, number>;
};

export type BracketMatch = {
  r: number; // round
  m: number; // match id within round
  t1: number | null; // roster_id, or null if TBD
  t2: number | null;
  w: number | null; // winner roster_id, once decided
  l: number | null;
  p?: number; // "place" game marker, e.g. 1 = championship, 3 = 3rd place game
};

// A league can have multiple drafts (mainly relevant for dynasty leagues
// with a rookie draft each year), sorted most-recent-first by Sleeper.
// Most leagues/seasons only have one.
export type SleeperDraft = {
  draft_id: string;
  league_id: string;
  season: string;
  status: string; // "pre_draft" | "drafting" | "complete"
  type: string; // "snake" | "linear" | "auction"
  start_time: number | null;
};

// roster_id comes back as a string in this endpoint's payload (unlike
// rosters/matchups, where it's a number) -- callers should Number() it
// before matching against teamSeasonIdByRosterId. draft_slot identifies
// which pre-trade draft slot this pick was made from -- combined with the
// full draft object's slot_to_roster_id (see getDraft below), this is what
// determines a pick's ORIGINAL owner, independent of how many times it
// changed hands via trades before the draft.
export type SleeperDraftPick = {
  round: number;
  pick_no: number;
  roster_id: string | number;
  player_id: string | null;
  picked_by: string | null;
  is_keeper: boolean | null;
  draft_id: string;
  draft_slot?: number;
  metadata?: {
    position?: string;
    first_name?: string;
    last_name?: string;
    team?: string;
    amount?: string | number; // auction drafts: price paid
  };
};

// The full draft object (distinct from the picks list) -- needed for
// slot_to_roster_id, which maps each pre-trade draft slot to the roster it
// was ORIGINALLY assigned to, before accounting for any picks traded away.
export type SleeperDraftFull = {
  draft_id: string;
  slot_to_roster_id: Record<string, number>;
};

// Sleeper's transactions endpoint returns waivers, free-agent moves, AND
// trades all mixed together for a given week ("leg") -- callers should
// filter to type === "trade" && status === "complete". For a trade, both
// sides of every swapped player show up once in `adds` (the roster
// RECEIVING the player) and once in `drops` (the roster giving it up) --
// `adds` alone is what a team received, which is all the ticker/trade
// history needs. `draft_picks` entries describe a traded pick: `roster_id`
// is whose original draft slot it is, `owner_id` is who holds it after this
// transaction, `previous_owner_id` who held it before.
export type SleeperTransaction = {
  transaction_id: string;
  type: string; // "trade" | "waiver" | "free_agent"
  status: string; // "complete" | "failed" | ...
  status_updated: number; // epoch ms
  roster_ids: number[];
  adds: Record<string, number> | null;
  drops: Record<string, number> | null;
  draft_picks: Array<{
    season: string;
    round: number;
    roster_id: number;
    previous_owner_id: number;
    owner_id: number;
  }>;
  leg: number;
};

export function getLeague(leagueId: string) {
  return get<SleeperLeague>(`${BASE}/league/${leagueId}`);
}

export function getUsers(leagueId: string) {
  return get<SleeperUser[]>(`${BASE}/league/${leagueId}/users`);
}

export function getRosters(leagueId: string) {
  return get<SleeperRoster[]>(`${BASE}/league/${leagueId}/rosters`);
}

export function getMatchups(leagueId: string, week: number) {
  return get<SleeperMatchup[]>(`${BASE}/league/${leagueId}/matchups/${week}`);
}

export function getWinnersBracket(leagueId: string) {
  return get<BracketMatch[]>(`${BASE}/league/${leagueId}/winners_bracket`);
}

export function getLosersBracket(leagueId: string) {
  return get<BracketMatch[]>(`${BASE}/league/${leagueId}/losers_bracket`);
}

export function getLeagueDrafts(leagueId: string) {
  return get<SleeperDraft[]>(`${BASE}/league/${leagueId}/drafts`);
}

export function getDraftPicks(draftId: string) {
  return get<SleeperDraftPick[]>(`${BASE}/draft/${draftId}/picks`);
}

export function getDraft(draftId: string) {
  return get<SleeperDraftFull>(`${BASE}/draft/${draftId}`);
}

export function getLeagueTransactions(leagueId: string, week: number) {
  return get<SleeperTransaction[]>(`${BASE}/league/${leagueId}/transactions/${week}`);
}

export function getNflState() {
  return get<{ week: number; season: string; season_type: string }>(`${BASE}/state/nfl`);
}

// The full player list is ~5MB and Sleeper asks that you not hammer this
// endpoint -- cache it to disk for 24h and only pull the fields we need for
// players actually seen in a lineup.
const CACHE_DIR = path.join(os.tmpdir(), "dynomites-cache");
const CACHE_FILE = path.join(CACHE_DIR, "players.json");
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type PlayerInfo = { full_name: string; position: string | null; team: string | null };
export type PlayerMap = Record<string, PlayerInfo>;

export async function getPlayerMap(): Promise<PlayerMap> {
  if (fs.existsSync(CACHE_FILE)) {
    const stat = fs.statSync(CACHE_FILE);
    if (Date.now() - stat.mtimeMs < CACHE_TTL_MS) {
      return JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
    }
  }

  const raw = await get<Record<string, any>>(`${BASE}/players/nfl`);
  const trimmed: PlayerMap = {};
  for (const [id, p] of Object.entries(raw)) {
    trimmed[id] = {
      full_name: p.full_name ?? `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim(),
      position: p.position ?? null,
      team: p.team ?? null,
    };
  }

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify(trimmed));
  return trimmed;
}

export type PlayerProjections = Record<string, number>; // sleeper_player_id -> projected half-PPR points

const PROJECTION_POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"];

/**
 * Bulk player projections for a season/week from Sleeper's projections endpoint.
 * NOTE: this is an unofficial, community-reverse-engineered endpoint (not in
 * Sleeper's published API docs) -- it could change or disappear without notice.
 * Returns half-PPR point projections keyed by sleeper_player_id.
 */
export async function getWeekProjections(season: string, week: number): Promise<PlayerProjections> {
  const results = await Promise.all(
    PROJECTION_POSITIONS.map(async (pos) => {
      const url = `https://api.sleeper.app/projections/nfl/${season}/${week}?season_type=regular&position[]=${pos}`;
      const res = await fetch(url);
      if (!res.ok) return [];
      return (await res.json()) as Array<{ player_id: string; stats?: Record<string, number> }>;
    })
  );

  const map: PlayerProjections = {};
  for (const list of results) {
    for (const proj of list) {
      const pts = proj.stats?.pts_half_ppr;
      if (pts != null) map[proj.player_id] = pts;
    }
  }
  return map;
}
