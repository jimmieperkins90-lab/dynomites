import { getSupabase } from "@/lib/supabase";

export type GameResult = {
  home_matchup_id: string;
  away_matchup_id: string | null;
  season_id: string;
  season_year: number;
  week: number;
  phase: string | null;
  round_game: string | null;
  is_playoff: boolean;
  game_played: boolean;
  home_team_season_id: string;
  home_team_name: string | null;
  home_manager_name: string;
  home_avatar: string | null;
  home_points: number | null;
  home_projected_points: number | null;
  away_team_season_id: string | null;
  away_team_name: string | null;
  away_manager_name: string | null;
  away_avatar: string | null;
  away_points: number | null;
  away_projected_points: number | null;
};

export type LineupRow = {
  id: string;
  matchup_id: string;
  team_season_id: string;
  sleeper_player_id: string | null;
  player_name: string | null;
  position: string | null;
  points: number | null;
  projected_points: number | null;
  started: boolean;
};

export type CareerStat = {
  manager_id: string;
  manager_name: string;
  avatar: string | null;
  seasons_played: number;
  total_wins: number;
  total_losses: number;
  total_ties: number;
  total_points_for: number | null;
  total_points_against: number | null;
  championships: number;
  playoff_appearances: number;
};

export type TeamGameScore = {
  matchup_id: string;
  season_id: string;
  season_year: number;
  week: number;
  phase: string | null;
  round_game: string | null;
  is_playoff: boolean;
  game_played: boolean;
  team_season_id: string;
  team_name: string | null;
  manager_name: string;
  avatar: string | null;
  points: number | null;
  opponent_team_season_id: string | null;
  opponent_team_name: string | null;
  opponent_manager_name: string | null;
  opponent_points: number | null;
};

const POSITION_ORDER: Record<string, number> = {
  QB: 1,
  RB: 2,
  WR: 3,
  TE: 4,
  DEF: 5,
  K: 6,
};

function positionRank(pos: string | null) {
  if (!pos) return 99;
  return POSITION_ORDER[pos.toUpperCase()] ?? 50;
}

export async function getSeasonYears(): Promise<number[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("seasons")
    .select("year")
    .order("year", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => row.year as number);
}

export async function getGamesForSeason(year: number): Promise<GameResult[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("game_results")
    .select("*")
    .eq("season_year", year)
    .order("week", { ascending: true })
    .order("home_team_name", { ascending: true });
  if (error || !data) return [];
  return data as GameResult[];
}

export async function getGameById(id: string): Promise<GameResult | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("game_results")
    .select("*")
    .eq("home_matchup_id", id)
    .maybeSingle();
  if (error || !data) return null;
  return data as GameResult;
}

// getGameById() (and therefore the /games/[id] route) only looks games up by
// home_matchup_id. Several other tables/views (lineups, team_game_scores)
// expose matchup ids from the PER-TEAM perspective, which equals
// away_matchup_id for the away side of a game -- following that id straight
// into a /games/[id] link 404s roughly half the time. This map translates
// ANY per-team matchup id (home or away) to its canonical home_matchup_id so
// every link in the app can resolve correctly regardless of which side of
// the game a row came from.
export async function getCanonicalMatchupIdMap(): Promise<Map<string, string>> {
  const supabase = getSupabase();
  const map = new Map<string, string>();
  if (!supabase) return map;
  const { data, error } = await supabase
    .from("game_results")
    .select("home_matchup_id, away_matchup_id");
  if (error || !data) return map;
  for (const row of data as { home_matchup_id: string; away_matchup_id: string | null }[]) {
    map.set(row.home_matchup_id, row.home_matchup_id);
    if (row.away_matchup_id) map.set(row.away_matchup_id, row.home_matchup_id);
  }
  return map;
}

export type StandingsRow = {
  team_season_id: string;
  team_name: string | null;
  manager_name: string;
  avatar: string | null;
  division: string | null;
  wins: number;
  losses: number;
  ties: number;
  points_for: number | null;
  points_against: number | null;
  regular_season_rank: number | null;
  final_rank: number | null;
  made_playoffs: boolean;
  max_pf: number | null; // Sleeper "potential points" (best possible lineup each week)
};

export async function getStandingsForSeason(year: number): Promise<StandingsRow[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const { data: season, error: seasonError } = await supabase
    .from("seasons")
    .select("id")
    .eq("year", year)
    .maybeSingle();
  if (seasonError || !season) return [];

  const { data, error } = await supabase
    .from("team_seasons")
    .select(
      "id, team_name, division, wins, losses, ties, points_for, points_against, regular_season_rank, final_rank, made_playoffs, max_pf, managers(display_name, real_name, avatar)"
    )
    .eq("season_id", season.id);
  if (error || !data) return [];

  const rows: StandingsRow[] = data.map((row: any) => ({
    team_season_id: row.id,
    team_name: row.team_name,
    manager_name: row.managers?.real_name ?? row.managers?.display_name ?? "Unknown",
    avatar: row.managers?.avatar ?? null,
    division: row.division,
    wins: row.wins,
    losses: row.losses,
    ties: row.ties,
    points_for: row.points_for,
    points_against: row.points_against,
    regular_season_rank: row.regular_season_rank,
    final_rank: row.final_rank,
    made_playoffs: row.made_playoffs,
    max_pf: row.max_pf != null ? Number(row.max_pf) : null,
  }));

  // final_rank is only ever set once the playoffs conclude (see the
  // bracket-sync block in syncSleeper.ts), and regular_season_rank is
  // never populated by the sync at all (always null -- see the comment on
  // isBetterRegularSeason below, which exists for exactly this reason).
  // During the season, that meant every row fell back to the same 999 and
  // the "sort" was a no-op -- rows just showed up in whatever order
  // Supabase happened to return them, not by record. Once a team has a
  // real final_rank, that's authoritative (it reflects the actual playoff
  // result, not just regular-season record) and sorts first; everyone else
  // falls back to the same wins-then-points_for ordering used elsewhere
  // in this file for exactly this "no official rank yet" situation.
  rows.sort((a, b) => {
    if (a.final_rank != null && b.final_rank != null) return a.final_rank - b.final_rank;
    if (a.final_rank != null) return -1;
    if (b.final_rank != null) return 1;
    if (a.wins !== b.wins) return b.wins - a.wins;
    return (b.points_for ?? 0) - (a.points_for ?? 0);
  });

  return rows;
}

export async function getChampion(year: number): Promise<StandingsRow | null> {
  const standings = await getStandingsForSeason(year);
  return standings.find((r) => r.final_rank === 1) ?? null;
}

// A division title is only awarded once the regular season is over -- i.e.
// every regular-season game has been played, or a playoff game already has.
// Before that the "leader" is just the current standings, not a champion.
function isRegularSeasonComplete(games: GameResult[]): boolean {
  const regular = games.filter((g) => !g.is_playoff && g.away_team_season_id);
  if (regular.length === 0) return false;
  if (games.some((g) => g.is_playoff && g.game_played)) return true;
  return regular.every((g) => g.game_played);
}

function winPct(w: number, l: number, t: number): number {
  const n = w + l + t;
  return n === 0 ? 0 : (w + 0.5 * t) / n;
}

// Picks the division winner among `teams` (all in one division) using:
//   1. overall record
//   2. record in games against division opponents
//   3. head-to-head record among the teams still tied
//   4. points for
function pickDivisionWinner(teams: StandingsRow[], games: GameResult[]): StandingsRow {
  const ids = new Set(teams.map((t) => t.team_season_id));
  const played = games.filter(
    (g) => !g.is_playoff && g.game_played && g.away_team_season_id && g.home_points != null && g.away_points != null
  );

  // Tally W-L-T for each team, counting only games where BOTH teams are in `pool`.
  function recordAmong(pool: Set<string>): Map<string, number> {
    const rec = new Map<string, { w: number; l: number; t: number }>();
    for (const id of pool) rec.set(id, { w: 0, l: 0, t: 0 });
    for (const g of played) {
      const h = g.home_team_season_id;
      const a = g.away_team_season_id as string;
      if (!pool.has(h) || !pool.has(a)) continue;
      const hp = g.home_points as number;
      const ap = g.away_points as number;
      if (hp === ap) {
        rec.get(h)!.t++;
        rec.get(a)!.t++;
      } else if (hp > ap) {
        rec.get(h)!.w++;
        rec.get(a)!.l++;
      } else {
        rec.get(a)!.w++;
        rec.get(h)!.l++;
      }
    }
    const out = new Map<string, number>();
    for (const [id, r] of rec) out.set(id, winPct(r.w, r.l, r.t));
    return out;
  }

  function keepBest(pool: StandingsRow[], score: (t: StandingsRow) => number): StandingsRow[] {
    const best = Math.max(...pool.map(score));
    return pool.filter((t) => Math.abs(score(t) - best) < 1e-9);
  }

  // 1. Overall record
  let tied = keepBest(teams, (t) => winPct(t.wins, t.losses, t.ties));
  if (tied.length === 1) return tied[0];

  // 2. Division record (games against any team in the same division)
  const divRecord = recordAmong(ids);
  // recordAmong counts games among ALL division teams, which is exactly
  // each team's division record.
  tied = keepBest(tied, (t) => divRecord.get(t.team_season_id) ?? 0);
  if (tied.length === 1) return tied[0];

  // 3. Head-to-head among the teams still tied
  const h2h = recordAmong(new Set(tied.map((t) => t.team_season_id)));
  tied = keepBest(tied, (t) => h2h.get(t.team_season_id) ?? 0);
  if (tied.length === 1) return tied[0];

  // 4. Points for
  return tied.reduce((best, t) => ((t.points_for ?? 0) > (best.points_for ?? 0) ? t : best));
}

// Division champions for a season. Returns [] until the regular season is
// complete (or the playoffs have begun), so an in-progress season never
// shows or counts a division title.
export async function getDivisionChampions(year: number): Promise<StandingsRow[]> {
  const [standings, games] = await Promise.all([getStandingsForSeason(year), getGamesForSeason(year)]);
  if (!isRegularSeasonComplete(games)) return [];

  const byDivision = new Map<string, StandingsRow[]>();
  for (const row of standings) {
    if (!row.division) continue;
    const list = byDivision.get(row.division) ?? [];
    list.push(row);
    byDivision.set(row.division, list);
  }

  return Array.from(byDivision.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, teams]) => pickDivisionWinner(teams, games));
}

// Tallies division titles per manager across every season. Only seasons
// whose regular season is complete contribute (see getDivisionChampions).
export async function getDivisionTitleCountsByManager(): Promise<Record<string, number>> {
  const years = await getSeasonYears();
  const counts: Record<string, number> = {};
  for (const year of years) {
    const champs = await getDivisionChampions(year);
    for (const team of champs) {
      if (team.wins + team.losses + team.ties === 0) continue;
      counts[team.manager_name] = (counts[team.manager_name] ?? 0) + 1;
    }
  }
  return counts;
}

// Playoff appearances as a made/seasons ratio per manager (e.g. 1/1). A
// season only counts -- in either number -- once its playoffs have begun
// (a playoff game has been played), so an in-progress season doesn't dilute
// the ratio or hand out an appearance early.
export async function getPlayoffRatioByManager(): Promise<Record<string, { made: number; seasons: number }>> {
  const years = await getSeasonYears();
  const out: Record<string, { made: number; seasons: number }> = {};
  for (const year of years) {
    const [standings, games] = await Promise.all([getStandingsForSeason(year), getGamesForSeason(year)]);
    if (!games.some((g) => g.is_playoff && g.game_played)) continue;
    for (const row of standings) {
      const entry = out[row.manager_name] ?? { made: 0, seasons: 0 };
      entry.seasons += 1;
      if (row.made_playoffs) entry.made += 1;
      out[row.manager_name] = entry;
    }
  }
  return out;
}

export type PlayoffRound = {
  round: string;
  games: GameResult[];
};

export type PlayoffBracket = {
  winners: PlayoffRound[]; // the actual championship bracket
  losers: PlayoffRound[]; // the consolation bracket
  unplaced: GameResult[]; // is_playoff=true but phase wasn't set (sync data-quality gap)
};

function ordinalSuffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  switch (n % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

// The consolation (losers) bracket's own round labels are relative to ITS
// bracket only -- its "Championship" decides 1st place *within the losers
// bracket*, which is really (winnersBracketSize + 1)th place league-wide,
// not 1st. Once we know how many teams were in the winners bracket (the
// offset), translate the losers bracket's placement-deciding rounds
// (Championship, 3rd Place, 5th Place, ...) into real standings (7th, 9th,
// 11th, ...). Round 1/Semifinal are left alone since they're just bracket
// progress, not a placement decision themselves.
function relabelForAbsolutePlacement(round: string, offset: number): string {
  if (offset <= 0) return round;
  if (round === "Championship") {
    const place = offset + 1;
    return `${place}${ordinalSuffix(place)} Place`;
  }
  const match = round.match(/^(\d+)(?:st|nd|rd|th) Place$/);
  if (match) {
    const place = offset + Number(match[1]);
    return `${place}${ordinalSuffix(place)} Place`;
  }
  return round;
}

// Builds the playoff bracket for a season from game_results, grouping by
// phase (winners_bracket = championship bracket, losers_bracket =
// consolation bracket). Columns are ordered by the week they were actually
// played (earliest first), with placement games (round_game containing
// "Place") sorted after the main advancing game of that same week -- e.g.
// the real Semifinals before a same-week 5th Place game. This intentionally
// does NOT rely on a hardcoded round-name list, since a bracket can produce
// round labels beyond the basic Round 1/Semifinal/Championship/3rd Place set
// (5th Place, 7th Place, etc. on larger brackets) and week-order sorting
// handles any of them correctly without special-casing each one.
// home_matchup_id doubles as the canonical id here already, so no separate
// id-translation step is needed for the /games/[id] links.
//
// Only games that have actually been played are included -- Sleeper
// generates the full bracket's pairings (0-0, unplayed) as soon as seeding
// is set, often well before the games are actually played, so without this
// filter an in-progress or not-yet-started playoff bracket would show empty
// placeholder games.
export async function getPlayoffBracket(year: number): Promise<PlayoffBracket> {
  const games = await getGamesForSeason(year);
  const playoffGames = games.filter((g) => g.is_playoff && g.away_team_season_id && g.game_played);

  const winnersTeamCount = new Set(
    playoffGames
      .filter((g) => g.phase === "winners_bracket")
      .flatMap((g) => [g.home_team_season_id, g.away_team_season_id])
  ).size;

  function bucket(phase: "winners_bracket" | "losers_bracket"): PlayoffRound[] {
    const byRound = new Map<string, GameResult[]>();
    for (const g of playoffGames) {
      if (g.phase !== phase) continue;
      const round = g.round_game ?? "Playoff";
      (byRound.get(round) ?? byRound.set(round, []).get(round)!).push(g);
    }
    const groups = Array.from(byRound.entries()).map(([round, roundGames]) => ({
      round,
      games: roundGames,
      minWeek: Math.min(...roundGames.map((g) => g.week)),
    }));
    groups.sort((a, b) => {
      if (a.minWeek !== b.minWeek) return a.minWeek - b.minWeek;
      const aPlacement = /place/i.test(a.round);
      const bPlacement = /place/i.test(b.round);
      if (aPlacement !== bPlacement) return aPlacement ? 1 : -1;
      return a.round.localeCompare(b.round);
    });
    const offset = phase === "losers_bracket" ? winnersTeamCount : 0;
    return groups.map(({ round, games: roundGames }) => ({
      round: relabelForAbsolutePlacement(round, offset),
      games: roundGames,
    }));
  }

  const unplaced = playoffGames.filter((g) => g.phase !== "winners_bracket" && g.phase !== "losers_bracket");

  return {
    winners: bucket("winners_bracket"),
    losers: bucket("losers_bracket"),
    unplaced,
  };
}

export type Article = {
  id: string;
  title: string;
  slug: string;
  author: string | null;
  published_at: string;
  cover_image_url: string | null;
  body: string;
};

export async function getArticles(): Promise<Article[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("articles")
    .select("id, title, slug, author, published_at, cover_image_url, body")
    .order("published_at", { ascending: false });
  if (error || !data) return [];
  return data as Article[];
}

export async function getArticleBySlug(slug: string): Promise<Article | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("articles")
    .select("id, title, slug, author, published_at, cover_image_url, body")
    .eq("slug", slug)
    .maybeSingle();
  if (error || !data) return null;
  return data as Article;
}

export type FranchiseValuation = {
  manager_id: string;
  manager_name: string;
  team_name: string | null;
  avatar: string | null;
  value: number;
  note: string | null;
  updated_at: string;
};

export async function getFranchiseValuations(): Promise<FranchiseValuation[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("franchise_valuations")
    .select("manager_id, value, note, updated_at")
    .order("value", { ascending: false });
  if (error || !data) return [];
  if (data.length === 0) return [];

  // Fetched as a separate lookup rather than an embedded
  // `managers(...)` select -- PostgREST's automatic relationship
  // embedding depends on its schema cache being current, which can lag
  // behind recent migrations (this project has had many this session).
  // A plain filtered select on manager IDs has no such dependency.
  const managerIds = data.map((row: any) => row.manager_id);
  const { data: managerRows } = await supabase
    .from("managers")
    .select("id, display_name, real_name, avatar")
    .in("id", managerIds);
  const managerById = new Map<string, any>();
  for (const m of managerRows ?? []) {
    managerById.set(m.id, m);
  }

  // franchise_valuations doesn't store a team name itself, and a team's
  // name/logo can change year to year (e.g. "Louisville Morning Chubb"
  // becoming "JB's Morning Chubb") -- so "current" team name is defined as
  // whatever the manager's team was called in the most recent season.
  const years = await getSeasonYears();
  const latestYear = years[0];
  const teamNameByManager = new Map<string, string>();
  if (latestYear != null) {
    const { data: seasonRow } = await supabase
      .from("seasons")
      .select("id")
      .eq("year", latestYear)
      .maybeSingle();
    if (seasonRow) {
      const { data: teamRows } = await supabase
        .from("team_seasons")
        .select("manager_id, team_name")
        .eq("season_id", seasonRow.id);
      for (const row of (teamRows ?? []) as { manager_id: string; team_name: string | null }[]) {
        if (row.team_name) teamNameByManager.set(row.manager_id, row.team_name);
      }
    }
  }

  return data.map((row: any) => {
    const mgr = managerById.get(row.manager_id);
    return {
      manager_id: row.manager_id,
      manager_name: mgr?.real_name ?? mgr?.display_name ?? "Unknown",
      team_name: teamNameByManager.get(row.manager_id) ?? null,
      avatar: mgr?.avatar ?? null,
      value: Number(row.value),
      note: row.note,
      updated_at: row.updated_at,
    };
  });
}

export function sortStarters(a: LineupRow, b: LineupRow) {
  const posDiff = positionRank(a.position) - positionRank(b.position);
  if (posDiff !== 0) return posDiff;
  return (b.points ?? 0) - (a.points ?? 0);
}

export async function getLineupsForMatchup(
  matchupId: string
): Promise<{ starters: LineupRow[]; bench: LineupRow[] }> {
  const supabase = getSupabase();
  if (!supabase) return { starters: [], bench: [] };
  const { data, error } = await supabase
    .from("lineups")
    .select("*")
    .eq("matchup_id", matchupId);
  if (error || !data) return { starters: [], bench: [] };

  const rows = data as LineupRow[];
  const starters = rows.filter((r) => r.started).sort(sortStarters);
  const bench = rows
    .filter((r) => !r.started)
    .sort((a, b) => (b.points ?? 0) - (a.points ?? 0));

  return { starters, bench };
}

export async function getStartersForMatchupIds(
  matchupIds: string[]
): Promise<Record<string, LineupRow[]>> {
  const supabase = getSupabase();
  const grouped: Record<string, LineupRow[]> = {};
  if (!supabase || matchupIds.length === 0) return grouped;

  const BATCH_SIZE = 50;
  for (let i = 0; i < matchupIds.length; i += BATCH_SIZE) {
    const batch = matchupIds.slice(i, i + BATCH_SIZE);
    const { data, error } = await supabase
      .from("lineups")
      .select("*")
      .in("matchup_id", batch)
      .eq("started", true);
    if (error || !data) continue;
    for (const row of data as LineupRow[]) {
      (grouped[row.matchup_id] ??= []).push(row);
    }
  }

  for (const key of Object.keys(grouped)) {
    grouped[key].sort(sortStarters);
  }
  return grouped;
}

export async function getCareerStats(): Promise<CareerStat[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("career_stats")
    .select("*")
    .order("total_wins", { ascending: false, nullsFirst: false });
  if (error || !data) return [];
  return data as CareerStat[];
}

export type SplitRecord = { w: number; l: number; t: number };
export type CareerSplits = { division: SplitRecord; playoff: SplitRecord; consolation: SplitRecord };

// Per-manager records split three ways, across every season played:
//   division    -- regular-season games against a team in the same division
//   playoff     -- winners-bracket (championship bracket) games
//   consolation -- losers-bracket games
// Keyed by manager name (same naming as getCareerStats).
export async function getCareerSplits(): Promise<Record<string, CareerSplits>> {
  const supabase = getSupabase();
  if (!supabase) return {};
  const [games, { data: teamRows }] = await Promise.all([
    getAllPlayedGames(),
    supabase.from("team_seasons").select("id, division"),
  ]);
  const divisionOf = new Map<string, string | null>();
  for (const r of (teamRows ?? []) as { id: string; division: string | null }[]) {
    divisionOf.set(r.id, r.division);
  }

  const out: Record<string, CareerSplits> = {};
  function bucket(manager: string): CareerSplits {
    return (out[manager] ??= {
      division: { w: 0, l: 0, t: 0 },
      playoff: { w: 0, l: 0, t: 0 },
      consolation: { w: 0, l: 0, t: 0 },
    });
  }
  function tally(rec: SplitRecord, pts: number, oppPts: number) {
    if (pts > oppPts) rec.w++;
    else if (pts < oppPts) rec.l++;
    else rec.t++;
  }

  for (const g of games) {
    if (g.home_points == null || g.away_points == null || !g.away_team_season_id) continue;
    const homeName = g.home_manager_name;
    const awayName = g.away_manager_name;
    if (!homeName || !awayName) continue;

    let kind: keyof CareerSplits | null = null;
    if (g.is_playoff) {
      if (g.phase === "winners_bracket") kind = "playoff";
      else if (g.phase === "losers_bracket") kind = "consolation";
    } else {
      const hd = divisionOf.get(g.home_team_season_id);
      const ad = divisionOf.get(g.away_team_season_id);
      if (hd && ad && hd === ad) kind = "division";
    }
    if (!kind) continue;

    tally(bucket(homeName)[kind], g.home_points, g.away_points);
    tally(bucket(awayName)[kind], g.away_points, g.home_points);
  }
  return out;
}

export async function getAllTeamGameScores(): Promise<TeamGameScore[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("team_game_scores")
    .select("*")
    .eq("game_played", true);
  if (error || !data) return [];
  return data as TeamGameScore[];
}

export async function getAllPlayedGames(): Promise<GameResult[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("game_results")
    .select("*")
    .eq("game_played", true)
    .not("away_team_season_id", "is", null);
  if (error || !data) return [];
  return data as GameResult[];
}

export type HeadToHeadGame = {
  matchup_id: string; // per-team id -- do NOT link with this directly, see game_id
  game_id: string; // canonical home_matchup_id, safe to use in /games/[id] links
  season_year: number;
  week: number;
  points: number;
  opponent_points: number;
  result: "W" | "L" | "T";
  game_type: "Playoff" | "Consolation" | "Regular";
};

export type HeadToHeadData = {
  summary: Record<string, Record<string, { wins: number; losses: number; ties: number }>>;
  games: Record<string, Record<string, HeadToHeadGame[]>>;
};

function headToHeadGameType(row: TeamGameScore): "Playoff" | "Consolation" | "Regular" {
  if (row.phase === "winners_bracket") return "Playoff";
  if (row.phase === "losers_bracket") return "Consolation";
  // A handful of rows have is_playoff=true but no phase set (a sync data-
  // quality gap, same family as the premature-2026-row issue) -- treat
  // those as Playoff rather than silently mislabeling them Regular.
  if (row.is_playoff) return "Playoff";
  return "Regular";
}

// Builds both the win/loss/tie summary AND the full per-game history for
// every manager pairing. Requires the canonical matchup-id map (see
// getCanonicalMatchupIdMap) since team_game_scores.matchup_id is a per-team
// id that can't be linked to /games/[id] directly.
export function buildHeadToHead(
  rows: TeamGameScore[],
  canonicalIds: Map<string, string>
): HeadToHeadData {
  const summary: HeadToHeadData["summary"] = {};
  const games: HeadToHeadData["games"] = {};

  for (const row of rows) {
    if (!row.opponent_manager_name || row.points == null || row.opponent_points == null) {
      continue;
    }
    const a = row.manager_name;
    const b = row.opponent_manager_name;
    summary[a] = summary[a] ?? {};
    summary[a][b] = summary[a][b] ?? { wins: 0, losses: 0, ties: 0 };
    games[a] = games[a] ?? {};
    games[a][b] = games[a][b] ?? [];

    let result: "W" | "L" | "T";
    if (row.points > row.opponent_points) {
      summary[a][b].wins += 1;
      result = "W";
    } else if (row.points < row.opponent_points) {
      summary[a][b].losses += 1;
      result = "L";
    } else {
      summary[a][b].ties += 1;
      result = "T";
    }

    games[a][b].push({
      matchup_id: row.matchup_id,
      game_id: canonicalIds.get(row.matchup_id) ?? row.matchup_id,
      season_year: row.season_year,
      week: row.week,
      points: row.points,
      opponent_points: row.opponent_points,
      result,
      game_type: headToHeadGameType(row),
    });
  }

  for (const a of Object.keys(games)) {
    for (const b of Object.keys(games[a])) {
      games[a][b].sort((x, y) => x.season_year - y.season_year || x.week - y.week);
    }
  }

  return { summary, games };
}

export type PlayerPerformance = {
  matchup_id: string; // per-team id -- internal join key only, do not link with this
  game_id: string; // canonical home_matchup_id, safe to use in /games/[id] links
  sleeper_player_id: string | null;
  player_name: string | null;
  position: string | null;
  points: number | null;
  projected_points: number | null;
  started: boolean;
  team_season_id: string;
  team_name: string | null;
  manager_name: string;
  season_year: number;
  week: number;
  opponent_team_name: string | null;
  opponent_manager_name: string | null;
};

// Every individual lineup entry with real points, joined against
// team_game_scores for week/season/opponent context, with matchup ids
// translated to the canonical home_matchup_id for safe /games/[id] links.
//
// IMPORTANT: filters out points = 0, not just points IS NULL. The 2026
// season's lineup rows are created with points defaulting to 0 before games
// are played (same premature-sync pattern as the career_stats bug fixed
// earlier) -- there are currently ~6,700 such zero-point rows vs. ~3,350
// real scored performances. Without this filter, PostgREST's default
// 1,000-row cap (no .order()/.range() was set) returned ONLY zero-point
// rows, which is why every player showed 0.0 on the Players tab.
export async function getAllPlayerPerformances(): Promise<PlayerPerformance[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const [{ data: lineupRows, error: lineupError }, { data: contextRows, error: contextError }, canonicalIds] =
    await Promise.all([
      supabase
        .from("lineups")
        .select(
          "matchup_id, sleeper_player_id, player_name, position, points, projected_points, started, team_season_id"
        )
        .not("points", "is", null)
        .gt("points", 0)
        .order("points", { ascending: false })
        .limit(5000),
      supabase
        .from("team_game_scores")
        .select(
          "matchup_id, season_year, week, team_name, manager_name, opponent_team_name, opponent_manager_name"
        ),
      getCanonicalMatchupIdMap(),
    ]);

  if (lineupError || !lineupRows || contextError || !contextRows) return [];

  const contextByMatchup = new Map<string, any>();
  for (const row of contextRows as any[]) {
    contextByMatchup.set(row.matchup_id, row);
  }

  const performances: PlayerPerformance[] = [];
  for (const l of lineupRows as any[]) {
    const ctx = contextByMatchup.get(l.matchup_id);
    if (!ctx) continue;
    performances.push({
      matchup_id: l.matchup_id,
      game_id: canonicalIds.get(l.matchup_id) ?? l.matchup_id,
      sleeper_player_id: l.sleeper_player_id,
      player_name: l.player_name,
      position: l.position,
      points: l.points,
      projected_points: l.projected_points,
      started: l.started,
      team_season_id: l.team_season_id,
      team_name: ctx.team_name,
      manager_name: ctx.manager_name,
      season_year: ctx.season_year,
      week: ctx.week,
      opponent_team_name: ctx.opponent_team_name,
      opponent_manager_name: ctx.opponent_manager_name,
    });
  }

  return performances;
}

// League-wide standard deviation of a single team's weekly score, computed
// from every played game. Used as the spread of the normal distribution
// behind the betting-line win probabilities below. Falls back to a generic
// assumption if there isn't enough played history yet.
export async function getLeagueScoreStdDev(): Promise<number> {
  const scores = await getAllTeamGameScores();
  const points = scores.map((s) => s.points).filter((p): p is number => p != null);
  if (points.length < 2) return 20;
  const mean = points.reduce((sum, p) => sum + p, 0) / points.length;
  const variance =
    points.reduce((sum, p) => sum + (p - mean) ** 2, 0) / (points.length - 1);
  return Math.sqrt(variance);
}

// Standard normal CDF via the Abramowitz-Stegun erf approximation (no stats
// library available in this environment).
function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const absZ = Math.abs(z) / Math.SQRT2;
  const a1 = 0.254829592,
    a2 = -0.284496736,
    a3 = 1.421413741,
    a4 = -1.453152027,
    a5 = 1.061405429,
    p = 0.3275911;
  const t = 1 / (1 + p * absZ);
  const y =
    1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-absZ * absZ);
  return 0.5 * (1 + sign * y);
}

function probToMoneyline(p: number): number {
  const clamped = Math.min(Math.max(p, 0.001), 0.999);
  if (clamped >= 0.5) return Math.round(-100 * (clamped / (1 - clamped)));
  return Math.round(100 * ((1 - clamped) / clamped));
}

export type ProjectedLine = {
  matchup_id: string;
  week: number;
  home_team_season_id: string;
  home_manager_name: string;
  home_team_name: string | null;
  home_avatar: string | null;
  home_projected: number;
  away_team_season_id: string;
  away_manager_name: string;
  away_team_name: string | null;
  away_avatar: string | null;
  away_projected: number;
  home_win_prob: number;
  home_moneyline: number;
  away_moneyline: number;
  spread: number; // positive = home favored by this many points
  over_under: number;
  game_played: boolean;
  home_points: number | null;
  away_points: number | null;
};

// Reads the FROZEN per-team projected points from frozen_week_lines --
// synced every run for any week that HASN'T started yet (so a future
// week's line keeps tracking roster/injury changes right up until
// kickoff), and left untouched forever once a week begins (see
// syncSleeper.ts, where the write only happens when `week > currentNflWeek`
// at sync time). Keyed by `${week}-${team_season_id}` so getProjectedLines
// can look up each side of a matchup independently.
export async function getFrozenProjections(year: number): Promise<Map<string, number>> {
  const supabase = getSupabase();
  const map = new Map<string, number>();
  if (!supabase) return map;
  const { data: season } = await supabase.from("seasons").select("id").eq("year", year).maybeSingle();
  if (!season) return map;
  const { data, error } = await supabase
    .from("frozen_week_lines")
    .select("week, team_season_id, projected_points")
    .eq("season_id", season.id);
  if (error || !data) return map;
  for (const row of data as { week: number; team_season_id: string; projected_points: number }[]) {
    map.set(`${row.week}-${row.team_season_id}`, Number(row.projected_points));
  }
  return map;
}

// Betting-style lines for every REGULAR-SEASON game in a season that
// currently has a projection synced -- both upcoming AND already-played
// games are included (game_played/home_points/away_points are attached to
// each line so callers, e.g. the Sportsbook page, can keep showing a
// week's card after it's over and grade it against the actual result,
// rather than the week just disappearing once it's played). Playoff-week
// games (is_playoff) are deliberately excluded here -- Sleeper
// pre-generates bracket placeholder matchups (and their projections) well
// before the playoffs start, which was leaking weeks 15-18 into the
// Sportsbook alongside the real weeks 1-14 lines.
//
// The projected points used to build each line come from
// getFrozenProjections wherever a frozen row exists, NOT from the live
// game_results view -- once a week begins, its line must stop moving even
// though the underlying lineups/projected_points keep changing all week as
// real stats roll in (Thursday played, Sunday played, Monday still to go,
// etc). A week that hasn't been frozen yet (a gap, or before this feature
// existed) falls back to the live view's value so nothing goes blank.
//
// NOTE: callers that want the live "what's left to happen" win-probability
// sum (see getProjectedWinTotals below) need to filter this list down to
// `!line.game_played` themselves -- this function intentionally returns
// everything so the Sportsbook's week-by-week display doesn't have to
// re-fetch/re-derive played games separately.
export async function getProjectedLines(year: number): Promise<ProjectedLine[]> {
  const [games, sigma, frozen] = await Promise.all([
    getGamesForSeason(year),
    getLeagueScoreStdDev(),
    getFrozenProjections(year),
  ]);
  const combinedSigma = sigma * Math.SQRT2;

  // ---- Calibration -------------------------------------------------------
  // Sleeper's projections use standard half-PPR scoring, but this league's
  // custom scoring (0.1/carry, 0.1/completion, 5-pt pass TD, TE bonus, first
  // downs...) produces much bigger scores, so raw projections ran ~20 points
  // per team too low and nearly every game went over. Backtest on weeks 4-13:
  // raw projections hit the over ~95% of the time; the calibration below hits
  // it ~50%. It only ever looks at games from EARLIER weeks, so a week's line
  // is the same whether it's viewed before or after the week is played.
  //   1. ratio  = actual / projected over all teams in the previous 4 weeks
  //   2. teamAvg = a team's own average score so far, shrunk toward the league
  //      average (as if it had 3 extra league-average games)
  //   3. O/U total = 50% calibrated projection + 50% team scoring averages
  //   4. Spread / moneyline use the ratio-calibrated projection (best at
  //      picking winners); both teams are then shifted equally so the shown
  //      projections add up to the O/U.
  type TeamWeek = { week: number; team: string; actual: number; proj: number | null };
  const teamWeeks: TeamWeek[] = [];
  for (const g of games) {
    if (g.is_playoff || !g.game_played || !g.away_team_season_id) continue;
    if (g.home_points == null || g.away_points == null) continue;
    teamWeeks.push({
      week: g.week,
      team: g.home_team_season_id,
      actual: g.home_points,
      proj: frozen.get(`${g.week}-${g.home_team_season_id}`) ?? g.home_projected_points,
    });
    teamWeeks.push({
      week: g.week,
      team: g.away_team_season_id,
      actual: g.away_points,
      proj: frozen.get(`${g.week}-${g.away_team_season_id}`) ?? g.away_projected_points,
    });
  }
  const DEFAULT_RATIO = 1.2;
  const calibrationCache = new Map<number, { ratio: number; leagueMean: number | null }>();
  function calibrationFor(week: number) {
    const cached = calibrationCache.get(week);
    if (cached) return cached;
    const prior = teamWeeks.filter((t) => t.week < week);
    const recent = prior.filter((t) => t.week >= week - 4 && t.proj != null && t.proj > 0);
    let ratio = DEFAULT_RATIO;
    if (recent.length > 0) {
      const a = recent.reduce((sum, t) => sum + t.actual, 0);
      const p = recent.reduce((sum, t) => sum + (t.proj as number), 0);
      if (p > 0) ratio = Math.min(Math.max(a / p, 0.8), 1.6);
    }
    const leagueMean =
      prior.length > 0 ? prior.reduce((sum, t) => sum + t.actual, 0) / prior.length : null;
    const result = { ratio, leagueMean };
    calibrationCache.set(week, result);
    return result;
  }
  function teamAverage(team: string, week: number, leagueMean: number | null): number | null {
    if (leagueMean == null) return null;
    const own = teamWeeks.filter((t) => t.team === team && t.week < week);
    const SHRINK_GAMES = 3;
    return (own.reduce((sum, t) => sum + t.actual, 0) + SHRINK_GAMES * leagueMean) / (own.length + SHRINK_GAMES);
  }

  const lines: ProjectedLine[] = [];
  for (const g of games) {
    if (!g.away_team_season_id) continue;
    if (g.is_playoff) continue;

    const rawHome = frozen.get(`${g.week}-${g.home_team_season_id}`) ?? g.home_projected_points;
    const rawAway = frozen.get(`${g.week}-${g.away_team_season_id}`) ?? g.away_projected_points;
    if (rawHome == null || rawAway == null) continue;

    const { ratio, leagueMean } = calibrationFor(g.week);
    const calHome = rawHome * ratio;
    const calAway = rawAway * ratio;
    const homeAvg = teamAverage(g.home_team_season_id, g.week, leagueMean);
    const awayAvg = teamAverage(g.away_team_season_id, g.week, leagueMean);

    const calTotal = calHome + calAway;
    const total =
      homeAvg != null && awayAvg != null ? 0.5 * calTotal + 0.5 * (homeAvg + awayAvg) : calTotal;

    const diff = calHome - calAway;
    const homeProjected = total / 2 + diff / 2;
    const awayProjected = total / 2 - diff / 2;
    const homeWinProb = normalCdf(diff / combinedSigma);

    lines.push({
      matchup_id: g.home_matchup_id,
      week: g.week,
      home_team_season_id: g.home_team_season_id,
      home_manager_name: g.home_manager_name,
      home_team_name: g.home_team_name,
      home_avatar: g.home_avatar,
      home_projected: homeProjected,
      away_team_season_id: g.away_team_season_id,
      away_manager_name: g.away_manager_name ?? "Unknown",
      away_team_name: g.away_team_name,
      away_avatar: g.away_avatar,
      away_projected: awayProjected,
      home_win_prob: homeWinProb,
      home_moneyline: probToMoneyline(homeWinProb),
      away_moneyline: probToMoneyline(1 - homeWinProb),
      spread: Math.round(diff * 2) / 2,
      over_under: Math.round(total * 2) / 2,
      game_played: g.game_played,
      home_points: g.home_points,
      away_points: g.away_points,
    });
  }
  return lines;
}

export type LineResult = {
  moneyline: "home" | "away" | "tie";
  spread: "home" | "away" | "push";
  overUnder: "over" | "under" | "push";
};

// Grades a played line against its three bet types. Returns null for a game
// that hasn't been played yet (or is missing a final score), so callers can
// tell "no result yet" apart from an actual push.
export function getLineResult(line: ProjectedLine): LineResult | null {
  if (!line.game_played || line.home_points == null || line.away_points == null) return null;

  const diff = line.home_points - line.away_points;
  const moneyline: LineResult["moneyline"] = diff > 0 ? "home" : diff < 0 ? "away" : "tie";

  const spreadDiff = diff - line.spread; // >0 means home beat the spread
  const spread: LineResult["spread"] = spreadDiff > 0 ? "home" : spreadDiff < 0 ? "away" : "push";

  const total = line.home_points + line.away_points;
  const overUnder: LineResult["overUnder"] =
    total > line.over_under ? "over" : total < line.over_under ? "under" : "push";

  return { moneyline, spread, overUnder };
}

export type TeamBettingGame = {
  week: number;
  opponent: string;
  teamPoints: number;
  oppPoints: number;
  spread: number; // from THIS team's view: negative = favored by that many
  total: number; // the over/under line
  ml: "W" | "L" | "T";
  ats: "W" | "L" | "P";
  ou: "O" | "U" | "P";
};

export type TeamBettingRecord = {
  team_season_id: string;
  team_name: string | null;
  manager_name: string;
  avatar: string | null;
  ml: { w: number; l: number; t: number };
  ats: { w: number; l: number; p: number };
  ou: { o: number; u: number; p: number };
  games: TeamBettingGame[];
};

// Season-to-date betting record for every team, built from the already-graded
// (played) lines: moneyline (straight-up) record, record against the spread,
// and over/under record, plus the per-game detail behind each.
export function getTeamBettingRecords(lines: ProjectedLine[]): TeamBettingRecord[] {
  const byTeam = new Map<string, TeamBettingRecord>();
  function team(id: string, name: string | null, manager: string, avatar: string | null) {
    let r = byTeam.get(id);
    if (!r) {
      r = {
        team_season_id: id,
        team_name: name,
        manager_name: manager,
        avatar,
        ml: { w: 0, l: 0, t: 0 },
        ats: { w: 0, l: 0, p: 0 },
        ou: { o: 0, u: 0, p: 0 },
        games: [],
      };
      byTeam.set(id, r);
    }
    return r;
  }

  const ordered = [...lines].sort((a, b) => a.week - b.week);
  for (const line of ordered) {
    const result = getLineResult(line);
    if (!result || line.home_points == null || line.away_points == null) continue;

    const sides = [
      { home: true, id: line.home_team_season_id, name: line.home_team_name, mgr: line.home_manager_name, av: line.home_avatar,
        oppName: line.away_team_name ?? line.away_manager_name, pts: line.home_points, oppPts: line.away_points, spread: -line.spread },
      { home: false, id: line.away_team_season_id, name: line.away_team_name, mgr: line.away_manager_name, av: line.away_avatar,
        oppName: line.home_team_name ?? line.home_manager_name, pts: line.away_points, oppPts: line.home_points, spread: line.spread },
    ];
    for (const s of sides) {
      const r = team(s.id, s.name, s.mgr, s.av);
      const side = s.home ? "home" : "away";
      const ml: TeamBettingGame["ml"] = result.moneyline === "tie" ? "T" : result.moneyline === side ? "W" : "L";
      const ats: TeamBettingGame["ats"] = result.spread === "push" ? "P" : result.spread === side ? "W" : "L";
      const ou: TeamBettingGame["ou"] = result.overUnder === "push" ? "P" : result.overUnder === "over" ? "O" : "U";
      if (ml === "W") r.ml.w++; else if (ml === "L") r.ml.l++; else r.ml.t++;
      if (ats === "W") r.ats.w++; else if (ats === "L") r.ats.l++; else r.ats.p++;
      if (ou === "O") r.ou.o++; else if (ou === "U") r.ou.u++; else r.ou.p++;
      r.games.push({
        week: line.week,
        opponent: s.oppName ?? "Unknown",
        teamPoints: s.pts,
        oppPoints: s.oppPts,
        spread: s.spread,
        total: line.over_under,
        ml,
        ats,
        ou,
      });
    }
  }
  return Array.from(byTeam.values());
}

// Chance each team wins the championship, by Monte Carlo simulation:
//   1. play out every unplayed regular-season game (scores drawn around each
//      team's calibrated projection -- see getProjectedLines -- so both wins
//      and points-for, the tiebreaker, move realistically)
//   2. seed the top 6 by wins then points for; seeds 1-2 get a bye
//   3. play the bracket: 3v6 and 4v5, then reseed (seed 1 plays the
//      lowest-seeded survivor, seed 2 the other), then the final
//   4. the six teams that MISS the playoffs play a consolation bracket for
//      the 1st overall pick (the winner gets it): seeds 7 and 8 are the two
//      lowest Max PF teams (byes); seeds 9-12 are the other four by record
//      (wins, then points for); 9v12 and 10v11, reseed (seed 7 plays the
//      lowest-seeded survivor), then the final. Max PF is Sleeper's
//      potential points, projected forward from each team's Max PF/PF ratio.
// Playoff games that have already been played keep their real result, so the
// odds stay correct once the playoffs start (and hit 100% / 0% at the end).
// Playoff scoring uses each team's average score so far, shrunk toward the
// league average. Seeded random numbers keep the result stable between loads.
// Returns team_season_id -> { title: probability (0-1), eliminated: true when
// the team can no longer win it (missed every simulated playoff bracket, or
// already lost a bracket game) }.
export type ChampionOdds = {
  title: number;
  eliminated: boolean;
  firstPick: number; // chance of winning the consolation bracket / 1st overall pick
  firstPickEliminated: boolean; // in the playoffs (or lost a consolation game)
};
export async function getChampionOdds(year: number, sims = 20000): Promise<Record<string, ChampionOdds>> {
  const [standings, games, lines, sigma] = await Promise.all([
    getStandingsForSeason(year),
    getGamesForSeason(year),
    getProjectedLines(year),
    getLeagueScoreStdDev(),
  ]);
  if (standings.length < 6) return {};

  const ids = standings.map((s) => s.team_season_id);

  // Team ratings: average actual score so far, shrunk toward the league mean
  // (as if each team had 6 extra league-average games -- a team's scoring so
  // far overstates how far it really is above or below average).
  const scoresBy = new Map<string, number[]>();
  const allScores: number[] = [];
  for (const g of games) {
    if (g.is_playoff || !g.game_played || !g.away_team_season_id) continue;
    if (g.home_points == null || g.away_points == null) continue;
    for (const [id, pts] of [
      [g.home_team_season_id, g.home_points],
      [g.away_team_season_id, g.away_points],
    ] as [string, number][]) {
      (scoresBy.get(id) ?? scoresBy.set(id, []).get(id)!).push(pts);
      allScores.push(pts);
    }
  }
  const leagueMean = allScores.length ? allScores.reduce((a, b) => a + b, 0) / allScores.length : 110;
  const rating = new Map<string, number>();
  for (const id of ids) {
    const sc = scoresBy.get(id) ?? [];
    rating.set(id, (sc.reduce((a, b) => a + b, 0) + 6 * leagueMean) / (sc.length + 6));
  }

  // Unplayed regular-season games: projected means from the line when there is
  // one, otherwise from the two teams' ratings.
  const lineByMatchup = new Map(lines.map((l) => [l.matchup_id, l]));
  type Remaining = { home: string; away: string; hMu: number; aMu: number };
  const remaining: Remaining[] = [];
  for (const g of games) {
    if (g.is_playoff || g.game_played || !g.away_team_season_id) continue;
    const line = lineByMatchup.get(g.home_matchup_id);
    remaining.push({
      home: g.home_team_season_id,
      away: g.away_team_season_id,
      hMu: line ? line.home_projected : rating.get(g.home_team_season_id) ?? leagueMean,
      aMu: line ? line.away_projected : rating.get(g.away_team_season_id) ?? leagueMean,
    });
  }

  // Playoff games already played (championship bracket only, not place games).
  const playedPlayoff = new Map<string, string>(); // "idA|idB" (sorted) -> winner
  const lostInBracket = new Set<string>();
  for (const g of games) {
    if (!g.is_playoff || g.phase !== "winners_bracket" || !g.game_played || !g.away_team_season_id) continue;
    if (g.home_points == null || g.away_points == null) continue;
    const round = g.round_game ?? "";
    if (/place/i.test(round) && !/^1st/i.test(round)) continue;
    const key = [g.home_team_season_id, g.away_team_season_id].sort().join("|");
    const homeWon = g.home_points > g.away_points;
    playedPlayoff.set(key, homeWon ? g.home_team_season_id : g.away_team_season_id);
    lostInBracket.add(homeWon ? g.away_team_season_id : g.home_team_season_id);
  }

  // Consolation (losers) bracket games already played.
  const playedConsolation = new Map<string, string>();
  const lostConsolation = new Set<string>();
  for (const g of games) {
    if (!g.is_playoff || g.phase !== "losers_bracket" || !g.game_played || !g.away_team_season_id) continue;
    if (g.home_points == null || g.away_points == null) continue;
    const round = g.round_game ?? "";
    if (/place/i.test(round) && !/^1st/i.test(round)) continue;
    const key = [g.home_team_season_id, g.away_team_season_id].sort().join("|");
    const homeWon = g.home_points > g.away_points;
    playedConsolation.set(key, homeWon ? g.home_team_season_id : g.away_team_season_id);
    lostConsolation.add(homeWon ? g.away_team_season_id : g.home_team_season_id);
  }

  // Seeded RNG (mulberry32) + normal draws (Box-Muller).
  let state = 20261210;
  function rand(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function normal(mu: number, sd: number): number {
    const u = Math.max(rand(), 1e-12);
    return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
  }

  function playoffGame(a: string, b: string, played = playedPlayoff): string {
    const known = played.get([a, b].sort().join("|"));
    if (known) return known;
    return normal(rating.get(a) ?? leagueMean, sigma) >= normal(rating.get(b) ?? leagueMean, sigma) ? a : b;
  }

  const idx = new Map(ids.map((id, i) => [id, i]));
  // Max PF / PF ratio per team (used to project Max PF forward); falls back to
  // the league ratio, then to 1, if Sleeper's potential points aren't synced.
  const withMax = standings.filter((s) => s.max_pf != null && (s.points_for ?? 0) > 0);
  const leagueRatio = withMax.length
    ? withMax.reduce((a, s) => a + (s.max_pf as number), 0) / withMax.reduce((a, s) => a + (s.points_for as number), 0)
    : 1;
  const maxRatio = standings.map((s) =>
    s.max_pf != null && (s.points_for ?? 0) > 0 ? (s.max_pf as number) / (s.points_for as number) : leagueRatio
  );
  const baseMax = standings.map((s) => s.max_pf ?? s.points_for ?? 0);
  const baseWins = standings.map((s) => s.wins + 0.5 * s.ties);
  const basePF = standings.map((s) => s.points_for ?? 0);
  const titles = new Array(ids.length).fill(0);
  const madePlayoffs = new Array(ids.length).fill(0);
  const firstPicks = new Array(ids.length).fill(0);

  for (let n = 0; n < sims; n++) {
    const wins = baseWins.slice();
    const pf = basePF.slice();
    const maxPf = baseMax.slice();
    for (const r of remaining) {
      const hi = idx.get(r.home);
      const ai = idx.get(r.away);
      if (hi == null || ai == null) continue;
      const hs = normal(r.hMu, sigma);
      const as = normal(r.aMu, sigma);
      pf[hi] += hs;
      pf[ai] += as;
      maxPf[hi] += hs * maxRatio[hi];
      maxPf[ai] += as * maxRatio[ai];
      if (hs > as) wins[hi] += 1;
      else if (as > hs) wins[ai] += 1;
      else {
        wins[hi] += 0.5;
        wins[ai] += 0.5;
      }
    }
    const order = ids
      .map((_, i) => i)
      .sort((a, b) => wins[b] - wins[a] || pf[b] - pf[a] || rand() - 0.5);
    const s = order.slice(0, 6).map((i) => ids[i]); // s[0] = seed 1
    for (const id of s) madePlayoffs[idx.get(id)!] += 1;
    // Round 1: 3v6 and 4v5. The bracket RESEEDS after round 1: seed 1 plays
    // the lowest-seeded survivor, seed 2 plays the other.
    const w36 = playoffGame(s[2], s[5]);
    const w45 = playoffGame(s[3], s[4]);
    const seedOf = (id: string) => s.indexOf(id);
    const [better, worse] = seedOf(w36) < seedOf(w45) ? [w36, w45] : [w45, w36];
    const sf1 = playoffGame(s[0], worse);
    const sf2 = playoffGame(s[1], better);
    const champ = playoffGame(sf1, sf2);
    titles[idx.get(champ)!] += 1;

    // Consolation bracket among the six teams that missed the playoffs.
    const inPlayoffs = new Set(s);
    const rest = order.filter((i) => !inPlayoffs.has(ids[i]));
    const byMax = rest.slice().sort((a, b) => maxPf[a] - maxPf[b] || rand() - 0.5);
    const seed7 = ids[byMax[0]];
    const seed8 = ids[byMax[1]];
    const others = rest
      .filter((i) => i !== byMax[0] && i !== byMax[1])
      .sort((a, b) => wins[b] - wins[a] || pf[b] - pf[a] || rand() - 0.5)
      .map((i) => ids[i]); // [seed 9, 10, 11, 12]
    if (others.length === 4) {
      const c = [seed7, seed8, ...others];
      const cw912 = playoffGame(c[2], c[5], playedConsolation);
      const cw1011 = playoffGame(c[3], c[4], playedConsolation);
      const cSeed = (id: string) => c.indexOf(id);
      const [cBetter, cWorse] = cSeed(cw912) < cSeed(cw1011) ? [cw912, cw1011] : [cw1011, cw912];
      const cf1 = playoffGame(c[0], cWorse, playedConsolation);
      const cf2 = playoffGame(c[1], cBetter, playedConsolation);
      firstPicks[idx.get(playoffGame(cf1, cf2, playedConsolation))!] += 1;
    }
  }

  const out: Record<string, ChampionOdds> = {};
  ids.forEach((id, i) => {
    out[id] = {
      title: titles[i] / sims,
      eliminated: madePlayoffs[i] === 0 || lostInBracket.has(id),
      firstPick: firstPicks[i] / sims,
      // Teams that make the playoffs in every simulation can't be in the
      // consolation bracket; a lost consolation game also ends the race.
      firstPickEliminated: madePlayoffs[i] === sims || lostConsolation.has(id),
    };
  });
  return out;
}

export type PreseasonProjection = {
  team_season_id: string;
  projected_wins: number;
};

// Reads the FROZEN preseason win-total simulation from
// preseason_win_projections -- captured once (via a one-off backfill
// simulating the full 14-week regular season with the same win-probability
// model as getProjectedLines/getProjectedWinTotals below) and never
// overwritten afterward. This is what lets the Sportsbook show a
// "Preseason Proj." column that doesn't move, alongside the live "Current
// Proj." column that does.
export async function getPreseasonWinProjections(year: number): Promise<PreseasonProjection[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data: season } = await supabase.from("seasons").select("id").eq("year", year).maybeSingle();
  if (!season) return [];
  const { data, error } = await supabase
    .from("preseason_win_projections")
    .select("team_season_id, projected_wins")
    .eq("season_id", season.id);
  if (error || !data) return [];
  return data.map((r: any) => ({
    team_season_id: r.team_season_id,
    projected_wins: Number(r.projected_wins),
  }));
}

export type ProjectedStandingsRow = StandingsRow & {
  projected_additional_wins: number;
  projected_final_wins: number;
  games_with_projections: number;
  preseason_projected_wins: number | null;
};

// Current standings plus each team's win total nudged forward by the win
// probability of every UNPLAYED game that currently has a projection
// available. This is necessarily partial -- see the caveat on
// getProjectedLines -- it is NOT a full rest-of-season projection, only
// what's projectable right now. getProjectedLines now returns played AND
// unplayed games together (so the Sportsbook's week view can grade past
// weeks), so this filters down to `!game_played` itself -- otherwise an
// already-decided game would get counted twice: once for real, in
// row.wins, and again here via its win probability.
// Also attaches the frozen preseason_projected_wins snapshot (see
// getPreseasonWinProjections) so the UI can show both numbers side by side.
export async function getProjectedWinTotals(year: number): Promise<ProjectedStandingsRow[]> {
  const [standings, allLines, preseason] = await Promise.all([
    getStandingsForSeason(year),
    getProjectedLines(year),
    getPreseasonWinProjections(year),
  ]);
  const lines = allLines.filter((line) => !line.game_played);

  const preseasonByTeam = new Map(preseason.map((p) => [p.team_season_id, p.projected_wins]));

  const addedWins = new Map<string, number>();
  const gameCounts = new Map<string, number>();

  for (const line of lines) {
    addedWins.set(
      line.home_manager_name,
      (addedWins.get(line.home_manager_name) ?? 0) + line.home_win_prob
    );
    addedWins.set(
      line.away_manager_name,
      (addedWins.get(line.away_manager_name) ?? 0) + (1 - line.home_win_prob)
    );
    gameCounts.set(line.home_manager_name, (gameCounts.get(line.home_manager_name) ?? 0) + 1);
    gameCounts.set(line.away_manager_name, (gameCounts.get(line.away_manager_name) ?? 0) + 1);
  }

  return standings
    .map((row) => {
      const additional = addedWins.get(row.manager_name) ?? 0;
      return {
        ...row,
        projected_additional_wins: additional,
        projected_final_wins: row.wins + additional,
        games_with_projections: gameCounts.get(row.manager_name) ?? 0,
        preseason_projected_wins: preseasonByTeam.get(row.team_season_id) ?? null,
      };
    })
    .sort((a, b) => b.projected_final_wins - a.projected_final_wins);
}

export type PowerRanking = {
  team_season_id: string;
  team_name: string | null;
  manager_name: string;
  avatar: string | null;
  rank: number;
  wins: number;
  losses: number;
  ties: number;
  points_for: number | null;
  writeup: string;
};

function teamScoreInGame(g: GameResult, teamSeasonId: string): number {
  return g.home_team_season_id === teamSeasonId ? g.home_points ?? 0 : g.away_points ?? 0;
}
function opponentScoreInGame(g: GameResult, teamSeasonId: string): number {
  return g.home_team_season_id === teamSeasonId ? g.away_points ?? 0 : g.home_points ?? 0;
}
function opponentNameInGame(g: GameResult, teamSeasonId: string): string {
  const isHome = g.home_team_season_id === teamSeasonId;
  return (isHome ? g.away_team_name ?? g.away_manager_name : g.home_team_name ?? g.home_manager_name) ?? "their opponent";
}

function meanAndStdDev(values: number[]): { mean: number; sd: number } {
  if (values.length === 0) return { mean: 0, sd: 1 };
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return { mean, sd: Math.sqrt(variance) || 1 };
}

// Weekly power rankings with a punchy, ONE-LINE quip per team -- not a
// dry "they're 1-0" recap. Each quip is built from whichever real signal
// is most interesting for that team this week (a streak, a blowout, a
// roster-vs-results mismatch, a lopsided upcoming spread), with several
// phrasing variants per situation (see `pick` below) so it doesn't read
// as the same mad-lib every week. This is deliberately NOT just a re-sort
// of the Standings page -- Standings orders strictly by record, so an
// undefeated team on a weak schedule would always sit at #1 even if it's
// clearly the least impressive 3-0
// team in the league.
//
// The score blends TWO signals in equal measure, each converted to a
// league-wide z-score (standard deviations from the league average, so
// values on different scales can be combined fairly):
//
// 1. "Performance" (50%) -- what's actually happened on the field: season
//    points-for/game (40% of this half), season point differential/game
//    (30%), and average score over the team's last up to 3 played games
//    (30%, the "recent form" signal that lets a ranking move week to week
//    instead of just tracking the standings).
// 2. "Roster outlook" (50%) -- projected_final_wins from
//    getProjectedWinTotals, i.e. real wins banked so far PLUS the
//    win-probability sum of every remaining regular-season game using
//    each team's actual roster projections. This is what stops a team
//    from being buried after one bad week despite a genuinely strong
//    roster (or propped up by one lucky week with a weak one) -- without
//    it, a team currently favored by 20+ points in an upcoming game could
//    still rank dead last off a single fluky result, which isn't a
//    believable "power" ranking.
//
// Before ANY games have been played this season, there's no per-game rate
// to compute the performance half from at all -- this falls back entirely
// to the frozen preseason simulation (getPreseasonWinProjections) as the
// seed ranking instead, so the page still has something meaningful to
// show in the preseason.
export async function getPowerRankings(year: number): Promise<PowerRanking[]> {
  const [standings, games, lines, preseason, winTotals] = await Promise.all([
    getStandingsForSeason(year),
    getGamesForSeason(year),
    getProjectedLines(year),
    getPreseasonWinProjections(year),
    getProjectedWinTotals(year),
  ]);

  const regularGames = games.filter((g) => !g.is_playoff && g.away_team_season_id);
  const playedByTeam = new Map<string, GameResult[]>();
  function pushPlayedGame(teamSeasonId: string, game: GameResult) {
    (playedByTeam.get(teamSeasonId) ?? playedByTeam.set(teamSeasonId, []).get(teamSeasonId)!).push(game);
  }
  for (const g of regularGames) {
    if (!g.game_played) continue;
    pushPlayedGame(g.home_team_season_id, g);
    if (g.away_team_season_id) pushPlayedGame(g.away_team_season_id, g);
  }
  for (const teamGames of playedByTeam.values()) {
    teamGames.sort((a, b) => a.week - b.week);
  }

  const anyGamesPlayedYet = [...playedByTeam.values()].some((gs) => gs.length > 0);
  const preseasonByTeam = new Map(preseason.map((p) => [p.team_season_id, p.projected_wins]));
  const projectedFinalWinsByTeam = new Map(winTotals.map((r) => [r.team_season_id, r.projected_final_wins]));

  // How many regular-season weeks have actually finished so far -- drives
  // how much weight the frozen PRESEASON simulation still gets in the
  // roster-outlook signal below. A single played week isn't enough
  // sample to fully trust projected_final_wins over the preseason model
  // (one huge or tiny week can swing it hard), so the preseason number
  // stays a major input through roughly Week 3, then fades out entirely
  // by Week 4 as real in-season data takes over.
  const lastPlayedWeek = Math.max(0, ...regularGames.filter((g) => g.game_played).map((g) => g.week));
  const preseasonWeight = Math.max(0, Math.min(1, (4 - lastPlayedWeek) / 4));

  type Metrics = { teamSeasonId: string; pointsForPerGame: number; diffPerGame: number; recentAvg: number };
  const metrics: Metrics[] = standings.map((s) => {
    const teamGames = playedByTeam.get(s.team_season_id) ?? [];
    const gp = teamGames.length;
    const pointsForPerGame = gp > 0 ? (s.points_for ?? 0) / gp : 0;
    const pointsAgainstPerGame = gp > 0 ? (s.points_against ?? 0) / gp : 0;
    const recentGames = teamGames.slice(-3);
    const recentAvg =
      recentGames.length > 0
        ? recentGames.reduce((sum, g) => sum + teamScoreInGame(g, s.team_season_id), 0) / recentGames.length
        : 0;
    return { teamSeasonId: s.team_season_id, pointsForPerGame, diffPerGame: pointsForPerGame - pointsAgainstPerGame, recentAvg };
  });

  const pfStats = meanAndStdDev(metrics.map((m) => m.pointsForPerGame));
  const diffStats = meanAndStdDev(metrics.map((m) => m.diffPerGame));
  const recentStats = meanAndStdDev(metrics.map((m) => m.recentAvg));

  // "Roster outlook" blends the frozen preseason simulation with the
  // live projected_final_wins, weighted by preseasonWeight above -- NOT
  // just projected_final_wins on its own. Early in the season one week's
  // results can swing projected_final_wins a lot even though the
  // underlying rosters haven't changed at all, so leaning on the
  // preseason number through the first few weeks keeps the "roster
  // outlook" half of the score from overreacting to a single game.
  const rosterOutlookByTeam = new Map<string, number>();
  for (const s of standings) {
    const preseasonWins = preseasonByTeam.get(s.team_season_id) ?? projectedFinalWinsByTeam.get(s.team_season_id) ?? 0;
    const currentWins = projectedFinalWinsByTeam.get(s.team_season_id) ?? preseasonWins;
    rosterOutlookByTeam.set(s.team_season_id, preseasonWeight * preseasonWins + (1 - preseasonWeight) * currentWins);
  }
  const projStats = meanAndStdDev(standings.map((s) => rosterOutlookByTeam.get(s.team_season_id) ?? 0));

  const performanceZByTeam = new Map<string, number>();
  const rosterOutlookZByTeam = new Map<string, number>();
  const scoreByTeam = new Map<string, number>();
  for (const m of metrics) {
    if (anyGamesPlayedYet) {
      const performanceZ =
        0.4 * ((m.pointsForPerGame - pfStats.mean) / pfStats.sd) +
        0.3 * ((m.diffPerGame - diffStats.mean) / diffStats.sd) +
        0.3 * ((m.recentAvg - recentStats.mean) / recentStats.sd);
      const blendedOutlook = rosterOutlookByTeam.get(m.teamSeasonId) ?? 0;
      const rosterOutlookZ = (blendedOutlook - projStats.mean) / projStats.sd;
      performanceZByTeam.set(m.teamSeasonId, performanceZ);
      rosterOutlookZByTeam.set(m.teamSeasonId, rosterOutlookZ);
      scoreByTeam.set(m.teamSeasonId, 0.5 * performanceZ + 0.5 * rosterOutlookZ);
    } else {
      scoreByTeam.set(m.teamSeasonId, preseasonByTeam.get(m.teamSeasonId) ?? 0);
    }
  }

  const ranked = [...standings].sort(
    (a, b) => (scoreByTeam.get(b.team_season_id) ?? 0) - (scoreByTeam.get(a.team_season_id) ?? 0)
  );

  // Deterministic pick from a list of phrasing variants, seeded by a
  // string unique to this team+week -- so the SAME team+situation always
  // gets the SAME quip within a given week (stable across re-renders/
  // force-dynamic reloads), but different teams hitting the same
  // situation, or the same team in a different week, land on different
  // phrasing instead of the site repeating one mad-lib forever.
  function pick<T>(items: T[], seed: string): T {
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
    return items[Math.abs(h) % items.length];
  }

  const topScorer = anyGamesPlayedYet ? [...standings].sort((a, b) => (b.points_for ?? 0) - (a.points_for ?? 0))[0] : null;

  // The roster-vs-results "mismatch" narrative is restricted to the
  // SINGLE biggest overachiever and SINGLE biggest underachiever in the
  // whole league each week (not "anyone past a threshold") -- with a
  // fixed threshold, several teams can clear it in the same week
  // (especially early in the season when z-scores are noisy off 1-2
  // games), which was producing near-identical boilerplate across
  // multiple unrelated teams. Capping it to one team per direction
  // guarantees this narrative can never repeat itself in a given week.
  let biggestOverachieverId: string | null = null;
  let biggestUnderachieverId: string | null = null;
  if (anyGamesPlayedYet) {
    let maxGap = -Infinity;
    let minGap = Infinity;
    for (const s of standings) {
      const gap = (performanceZByTeam.get(s.team_season_id) ?? 0) - (rosterOutlookZByTeam.get(s.team_season_id) ?? 0);
      if (gap > maxGap) {
        maxGap = gap;
        biggestOverachieverId = s.team_season_id;
      }
      if (gap < minGap) {
        minGap = gap;
        biggestUnderachieverId = s.team_season_id;
      }
    }
    if (maxGap < 0.6) biggestOverachieverId = null;
    if (minGap > -0.6) biggestUnderachieverId = null;
  }

  return ranked.map((row, i) => {
    const teamGames = playedByTeam.get(row.team_season_id) ?? [];
    const lastGame = teamGames[teamGames.length - 1];
    const displayName = row.team_name ?? row.manager_name;
    const seed = `${row.team_season_id}-${lastGame?.week ?? "pre"}`;

    const nextLine = lines
      .filter((l) => !l.game_played && (l.home_team_season_id === row.team_season_id || l.away_team_season_id === row.team_season_id))
      .sort((a, b) => a.week - b.week)[0];
    let nextOppName = "";
    let teamSpread = 0;
    if (nextLine) {
      const isHome = nextLine.home_team_season_id === row.team_season_id;
      nextOppName = (isHome ? nextLine.away_team_name ?? nextLine.away_manager_name : nextLine.home_team_name ?? nextLine.home_manager_name) as string;
      teamSpread = isHome ? nextLine.spread : -nextLine.spread;
    }

    // --- No games played yet: lean entirely on the preseason simulation ---
    if (!lastGame) {
      const projWins = preseasonByTeam.get(row.team_season_id);
      const variants =
        projWins != null
          ? [
              `No games played yet, but the preseason model already has ${displayName} penciled in for about ${projWins.toFixed(1)} wins.`,
              `${displayName} hasn't taken the field yet — the simulation likes them for roughly ${projWins.toFixed(1)} wins this year.`,
              `Untested so far, but the numbers already have an opinion on ${displayName}: about ${projWins.toFixed(1)} wins on paper.`,
              `${displayName} is a mystery box until kickoff, but the model has them projected around ${projWins.toFixed(1)} wins.`,
              `Nothing's happened yet for ${displayName}, but on paper the roster grades out to roughly ${projWins.toFixed(1)} wins.`,
            ]
          : [`${displayName} hasn't played a game yet this season.`];
      return {
        team_season_id: row.team_season_id,
        team_name: row.team_name,
        manager_name: row.manager_name,
        avatar: row.avatar,
        rank: i + 1,
        wins: row.wins,
        losses: row.losses,
        ties: row.ties,
        points_for: row.points_for,
        writeup: pick(variants, seed),
      };
    }

    const own = teamScoreInGame(lastGame, row.team_season_id);
    const opp = opponentScoreInGame(lastGame, row.team_season_id);
    const oppName = opponentNameInGame(lastGame, row.team_season_id);
    const margin = Math.abs(own - opp);
    const won = own > opp;
    const tied = own === opp;

    // Streak (3+ in a row is worth mentioning; only fires if long enough
    // to be the headline rather than the blowout/mismatch below).
    let streakLen = 0;
    let streakType: "W" | "L" | "T" | null = null;
    for (let j = teamGames.length - 1; j >= 0; j--) {
      const g = teamGames[j];
      const gOwn = teamScoreInGame(g, row.team_season_id);
      const gOpp = opponentScoreInGame(g, row.team_season_id);
      const result: "W" | "L" | "T" = gOwn === gOpp ? "T" : gOwn > gOpp ? "W" : "L";
      if (streakType === null) {
        streakType = result;
        streakLen = 1;
      } else if (result === streakType) streakLen++;
      else break;
    }

    const rosterRank = [...standings]
      .map((s) => ({ id: s.team_season_id, z: rosterOutlookZByTeam.get(s.team_season_id) ?? 0 }))
      .sort((a, b) => b.z - a.z)
      .findIndex((s) => s.id === row.team_season_id) + 1;
    const rosterRankSuffix = rosterRank === 1 ? "st" : rosterRank === 2 ? "nd" : rosterRank === 3 ? "rd" : "th";
    const blendedOutlookWins = rosterOutlookByTeam.get(row.team_season_id);

    let quip: string;

    if (streakLen >= 3 && streakType === "W") {
      quip = pick(
        [
          `${displayName} is on a ${streakLen}-game heater — ${oppName} became the latest victim, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
          `Nobody's slowing ${displayName} down right now: ${streakLen} straight wins, most recently over ${oppName}.`,
          `${streakLen} in a row for ${displayName} after running past ${oppName}, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
          `${displayName} keeps finding ways to win — ${streakLen} straight, latest coming over ${oppName}.`,
          `${streakLen}-game win streak and climbing for ${displayName} after taking down ${oppName}.`,
        ],
        seed
      );
    } else if (streakLen >= 3 && streakType === "L") {
      quip = pick(
        [
          `${displayName} can't buy a win right now — ${streakLen} straight losses, the latest to ${oppName}.`,
          `The wheels are off for ${displayName}: ${streakLen} in a row now after falling to ${oppName}, ${opp.toFixed(1)}-${own.toFixed(1)}.`,
          `${streakLen} straight losses and counting for ${displayName} — ${oppName} was just the newest team to pile on.`,
          `${displayName} is stuck in a ${streakLen}-game slide after another loss, this one to ${oppName}.`,
          `Nothing's going right for ${displayName} — ${streakLen} straight losses, most recently against ${oppName}.`,
        ],
        seed
      );
    } else if (topScorer?.team_season_id === row.team_season_id) {
      quip = pick(
        [
          `${displayName} leads the league in scoring and it isn't particularly close, at ${(row.points_for ?? 0).toFixed(1)} points.`,
          `Nobody in the league is outscoring ${displayName} right now — ${(row.points_for ?? 0).toFixed(1)} points and counting.`,
          `${displayName} is the league's top scorer so far, ${(row.points_for ?? 0).toFixed(1)} points and climbing.`,
        ],
        seed
      );
    } else if (row.team_season_id === biggestOverachieverId) {
      quip = pick(
        [
          `${displayName}'s record is outrunning the roster — ranked ${rosterRank}${rosterRankSuffix} in the league by roster strength but playing like a lot more.`,
          `${displayName} is winning above their roster's weight class right now — enjoy it while it lasts.`,
          `On paper ${displayName} ranks ${rosterRank}${rosterRankSuffix} in roster strength — on the field, they're playing like a top team.`,
          `${displayName} is getting more out of this roster than anyone expected so far.`,
        ],
        seed
      );
    } else if (row.team_season_id === biggestUnderachieverId && blendedOutlookWins != null) {
      quip = pick(
        [
          `${displayName} has the roster to contend but the record doesn't show it yet — about ${blendedOutlookWins.toFixed(1)} projected wins says better weeks are coming.`,
          `The results haven't caught up to the talent for ${displayName} — the roster still projects for roughly ${blendedOutlookWins.toFixed(1)} wins.`,
          `${displayName} is the biggest gap between roster and record in the league right now — ${blendedOutlookWins.toFixed(1)} projected wins says it won't last.`,
          `Don't sleep on ${displayName} — the record is rough, but the roster's still projected for about ${blendedOutlookWins.toFixed(1)} wins.`,
        ],
        seed
      );
    } else if (margin >= 25) {
      quip = won
        ? pick(
            [
              `${displayName} turned ${oppName} into a punching bag, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
              `${displayName} didn't just beat ${oppName}, they lapped them, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
              `A ${margin.toFixed(1)}-point beatdown of ${oppName} — ${displayName} made a statement.`,
              `${displayName} left no doubt against ${oppName}, winning ${own.toFixed(1)}-${opp.toFixed(1)}.`,
              `${oppName} never had a chance — ${displayName} won by ${margin.toFixed(1)}.`,
            ],
            seed
          )
        : pick(
            [
              `${displayName} got run off the field by ${oppName}, ${opp.toFixed(1)}-${own.toFixed(1)}.`,
              `Ugly one for ${displayName} — a ${margin.toFixed(1)}-point beatdown at the hands of ${oppName}.`,
              `${displayName} had no answer for ${oppName}, losing by ${margin.toFixed(1)}.`,
              `Not much to like here — ${displayName} was overwhelmed by ${oppName}, ${opp.toFixed(1)}-${own.toFixed(1)}.`,
            ],
            seed
          );
    } else if (nextLine && Math.abs(teamSpread) >= 15) {
      quip =
        teamSpread > 0
          ? pick(
              [
                `${displayName} walks into Week ${nextLine.week} as a ${teamSpread}-point bully over ${nextOppName}.`,
                `${displayName} shouldn't have much trouble with ${nextOppName} in Week ${nextLine.week} — favored by ${teamSpread}.`,
                `Week ${nextLine.week} looks like a formality for ${displayName}, favored by ${teamSpread} over ${nextOppName}.`,
              ],
              seed
            )
          : pick(
              [
                `${displayName} is being set up to get run over in Week ${nextLine.week} — a ${Math.abs(teamSpread)}-point underdog against ${nextOppName}.`,
                `Rough spot for ${displayName}: a ${Math.abs(teamSpread)}-point dog against ${nextOppName} in Week ${nextLine.week}.`,
                `Week ${nextLine.week} isn't kind to ${displayName}, a ${Math.abs(teamSpread)}-point underdog against ${nextOppName}.`,
              ],
              seed
            );
    } else if (tied) {
      quip = pick(
        [
          `${displayName} tied ${oppName} ${own.toFixed(1)}-${opp.toFixed(1)} — fantasy football's rarest result.`,
          `A dead-even ${own.toFixed(1)}-${opp.toFixed(1)} tie between ${displayName} and ${oppName} — statistically almost impossible.`,
        ],
        seed
      );
    } else if (margin < 5) {
      quip = won
        ? pick(
            [
              `${displayName} survived ${oppName} by the skin of their teeth, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
              `${displayName} escaped ${oppName} in a nail-biter, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
              `A gut-check win for ${displayName}, edging ${oppName} by ${margin.toFixed(1)}.`,
              `${displayName} held on against ${oppName} in a game that came down to the wire.`,
            ],
            seed
          )
        : pick(
            [
              `${displayName} let one slip away against ${oppName}, ${opp.toFixed(1)}-${own.toFixed(1)}.`,
              `Heartbreaker for ${displayName} — lost to ${oppName} by ${margin.toFixed(1)}.`,
              `So close — ${displayName} fell to ${oppName} by just ${margin.toFixed(1)}.`,
              `${displayName} was right there against ${oppName} but came up ${margin.toFixed(1)} short.`,
            ],
            seed
          );
    } else {
      quip = won
        ? pick(
            [
              `${displayName} took care of business against ${oppName}, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
              `No drama for ${displayName} in a ${own.toFixed(1)}-${opp.toFixed(1)} win over ${oppName}.`,
              `${displayName} did what they were supposed to against ${oppName}, ${own.toFixed(1)}-${opp.toFixed(1)}.`,
              `A comfortable ${own.toFixed(1)}-${opp.toFixed(1)} win for ${displayName} over ${oppName}.`,
            ],
            seed
          )
        : pick(
            [
              `${displayName} couldn't get past ${oppName}, ${opp.toFixed(1)}-${own.toFixed(1)}.`,
              `${displayName} came up short against ${oppName}, ${opp.toFixed(1)}-${own.toFixed(1)}.`,
              `${displayName} didn't have enough this week, falling to ${oppName} ${opp.toFixed(1)}-${own.toFixed(1)}.`,
              `A quiet loss for ${displayName}, beaten by ${oppName} ${opp.toFixed(1)}-${own.toFixed(1)}.`,
            ],
            seed
          );
    }

    return {
      team_season_id: row.team_season_id,
      team_name: row.team_name,
      manager_name: row.manager_name,
      avatar: row.avatar,
      rank: i + 1,
      wins: row.wins,
      losses: row.losses,
      ties: row.ties,
      points_for: row.points_for,
      writeup: quip,
    };
  });
}

export type DraftPick = {
  id: string;
  draft_id: string;
  draft_type: "initial" | "rookie";
  sleeper_draft_type: string | null; // Sleeper's own draft mechanic: "auction" | "snake" | "linear"
  season_year: number;
  round: number;
  pick_no: number;
  sleeper_player_id: string | null;
  player_name: string | null;
  position: string | null;
  is_keeper: boolean;
  team_season_id: string | null;
  team_name: string | null;
  manager_name: string | null;
  auction_amount: number | null; // price paid, auction drafts only
  original_manager_id: string | null; // whose slot this pick started in
  original_manager_name: string | null;
  avatar: string | null; // drafting manager's Sleeper avatar id
};

// Every draft pick ever synced, across the initial (startup) draft and every
// subsequent rookie draft. Reads from draft_picks_view, which joins
// drafts + draft_picks + seasons + team_seasons + managers so the caller
// doesn't need to do that stitching. Populated by the draft-sync block in
// syncSleeper.ts -- empty until that has run at least once.
export async function getDraftHistory(): Promise<DraftPick[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("draft_picks_view")
    .select("*")
    .order("season_year", { ascending: false })
    .order("round", { ascending: true })
    .order("pick_no", { ascending: true })
    .limit(5000);
  if (error || !data) return [];
  return data as DraftPick[];
}
async function getTotalRostersByYear(): Promise<Record<number, number>> {
  const supabase = getSupabase();
  if (!supabase) return {};
  const { data, error } = await supabase.from("seasons").select("year, total_rosters");
  if (error || !data) return {};
  const map: Record<number, number> = {};
  for (const row of data as { year: number; total_rosters: number }[]) {
    map[row.year] = row.total_rosters;
  }
  return map;
}

// Maps "season-round-originalManagerId" -> pick-within-round label (e.g.
// "1.10") for every rookie-draft pick that's actually been drafted and has
// a recorded original owner. Used on the Trades page to show what a
// still-traded-away draft pick ultimately became, e.g. "2026 Round 1 pick
// (1.10)". This is a single direct lookup (pick -> the player drafted with
// it) -- NOT the fuller multi-hop lineage trace (see the now-unused
// getGivenUpAssetLineage/traceForward below, if still present), which
// pivoted through every subsequent trade and proved unreliable. A pick
// keeps the same original_manager_id no matter how many times it's
// re-traded before draft day, so this always resolves correctly regardless
// of how many hands it passed through first.
export async function getDraftPickLabelsByOriginalOwner(): Promise<Record<string, string>> {
  const supabase = getSupabase();
  if (!supabase) return {};

  const [{ data: pickRows, error: pickError }, rosterCounts] = await Promise.all([
    supabase
      .from("draft_picks_view")
      .select("season_year, round, original_manager_id, pick_no")
      .not("original_manager_id", "is", null),
    getTotalRostersByYear(),
  ]);
  if (pickError || !pickRows) return {};

  const labels: Record<string, string> = {};
  for (const row of pickRows as {
    season_year: number;
    round: number;
    original_manager_id: string;
    pick_no: number;
  }[]) {
    const totalRosters = rosterCounts[row.season_year];
    const label = totalRosters
      ? `${row.round}.${((row.pick_no - 1) % totalRosters) + 1}`
      : String(row.pick_no);
    labels[`${row.season_year}-${row.round}-${row.original_manager_id}`] = label;
  }
  return labels;
}

// Maps a drafted pick to the trade that moved it to the team that used it,
// so the Draft page can link "(from X)" to that trade. Key:
// `${season}-${round}-${original_manager_id}-${drafting manager name}`. When a
// pick changed hands more than once, the most recent trade into the drafting
// manager wins.
export async function getDraftPickTradeLinks(): Promise<Record<string, string>> {
  const trades = await getAllTrades(); // newest first
  const links: Record<string, string> = {};
  for (const trade of trades) {
    for (const item of trade.items) {
      if (item.item_type !== "draft_pick") continue;
      if (item.traded_pick_season == null || item.traded_pick_round == null) continue;
      if (!item.original_manager_id || !item.manager_name) continue;
      const key = `${item.traded_pick_season}-${item.traded_pick_round}-${item.original_manager_id}-${item.manager_name}`;
      if (!(key in links)) links[key] = trade.trade_id; // first seen = newest
    }
  }
  return links;
}

export type TradeItem = {
  team_season_id: string | null;
  team_name: string | null;
  manager_name: string | null;
  item_type: "player" | "draft_pick";
  sleeper_player_id: string | null;
  player_name: string | null;
  position: string | null;
  traded_pick_season: number | null;
  traded_pick_round: number | null;
  original_manager_id: string | null;
  original_manager_name: string | null;
  previous_team_season_id: string | null;
  previous_team_name: string | null;
  avatar: string | null;
};

export type Trade = {
  trade_id: string;
  season_year: number;
  week: number;
  status_updated: string;
  items: TradeItem[];
};

// Every trade ever synced, most recent first, reconstructed from
// trades_view (one row per traded item -- grouped back into one Trade per
// trade_id here). Populated by the trade-sync block in syncSleeper.ts, plus
// a handful of 2025-season trades imported directly from a manually-kept
// CSV (the sync's automatic backfill for the pre-2026 league was never
// wired up -- see the draft-history backfill note for the same unresolved
// gap). League trade volume is small enough that fetching everything and
// grouping in JS is simpler than paginating.
export async function getAllTrades(): Promise<Trade[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("trades_view")
    .select("*")
    .order("status_updated", { ascending: false })
    .limit(2000);
  if (error || !data) return [];

  const byTrade = new Map<string, Trade>();
  for (const row of data as any[]) {
    if (!byTrade.has(row.trade_id)) {
      byTrade.set(row.trade_id, {
        trade_id: row.trade_id,
        season_year: row.season_year,
        week: row.week,
        status_updated: row.status_updated,
        items: [],
      });
    }
    byTrade.get(row.trade_id)!.items.push({
      team_season_id: row.team_season_id,
      team_name: row.team_name,
      manager_name: row.manager_name,
      item_type: row.item_type,
      sleeper_player_id: row.sleeper_player_id,
      player_name: row.player_name,
      position: row.position,
      traded_pick_season: row.traded_pick_season,
      traded_pick_round: row.traded_pick_round,
      original_manager_id: row.original_manager_id,
      original_manager_name: row.original_manager_name,
      previous_team_season_id: row.previous_team_season_id,
      previous_team_name: row.previous_team_name,
      avatar: row.avatar ?? null,
    });
  }

  return Array.from(byTrade.values()).sort(
    (a, b) => new Date(b.status_updated).getTime() - new Date(a.status_updated).getTime()
  );
}

export async function getRecentTrades(limit = 10): Promise<Trade[]> {
  const all = await getAllTrades();
  return all.slice(0, limit);
}

function formatTradeLine(trade: Trade): string {
  const byTeam = new Map<string, TradeItem[]>();
  for (const item of trade.items) {
    const key = item.team_name ?? item.manager_name ?? "Unknown team";
    (byTeam.get(key) ?? byTeam.set(key, []).get(key)!).push(item);
  }
  const sides = Array.from(byTeam.entries()).map(([team, items]) => {
    const names = items.map((i) =>
      i.item_type === "player"
        ? i.player_name ?? "a player"
        : `a ${i.traded_pick_season ?? ""} Round ${i.traded_pick_round ?? "?"} pick`
    );
    return `${team} get ${names.join(", ")}`;
  });
  return `Trade: ${sides.join(" · ")} (Week ${trade.week})`;
}

export type TickerItem = {
  id: string;
  text: string;
  href: string | null;
};

function formatGameLine(g: GameResult): string {
  const home = g.home_team_name ?? g.home_manager_name;
  const away = g.away_team_name ?? g.away_manager_name ?? "Unknown";
  const homePts = g.home_points ?? 0;
  const awayPts = g.away_points ?? 0;
  const winner = homePts >= awayPts ? home : away;
  const loser = winner === home ? away : home;
  const winnerPts = winner === home ? homePts : awayPts;
  const loserPts = winner === home ? awayPts : homePts;
  return `${winner} topped ${loser} ${winnerPts.toFixed(1)}–${loserPts.toFixed(1)} (Week ${g.week})`;
}

// Builds the homepage ticker's items: most recent completed week's results,
// season-so-far records (high score, biggest margin), currently-clinched
// playoff teams, a short power ranking from the same projected-win-totals
// model already used on Betting, and the most recent trades. Everything
// here reuses data already proven reliable elsewhere in the app -- no new
// tables except trades, which is empty (and simply produces no ticker
// items) until its sync has run.
//
// Note on clinches: this reports teams CURRENTLY flagged made_playoffs, not
// the moment a team clinched -- the sync doesn't snapshot standings history,
// so a "just clinched" event can't be detected yet.
export async function getTickerItems(): Promise<TickerItem[]> {
  const years = await getSeasonYears();
  const currentYear = years[0];
  if (currentYear == null) return [];

  const [games, standings, trades, projected] = await Promise.all([
    getGamesForSeason(currentYear),
    getStandingsForSeason(currentYear),
    getRecentTrades(5),
    getProjectedWinTotals(currentYear),
  ]);

  const played = games.filter((g) => g.game_played && g.away_team_season_id);
  const items: TickerItem[] = [];

  if (played.length > 0) {
    const latestWeek = Math.max(...played.map((g) => g.week));
    const weekGames = played.filter((g) => g.week === latestWeek);
    for (const g of weekGames) {
      items.push({
        id: `game-${g.home_matchup_id}`,
        text: formatGameLine(g),
        href: `/games/${g.home_matchup_id}`,
      });
    }

    let highScoreGame = played[0];
    let highScoreVal = -1;
    let blowoutGame = played[0];
    let blowoutMargin = -1;
    for (const g of played) {
      const home = g.home_points ?? 0;
      const away = g.away_points ?? 0;
      if (home > highScoreVal) {
        highScoreVal = home;
        highScoreGame = g;
      }
      if (away > highScoreVal) {
        highScoreVal = away;
        highScoreGame = g;
      }
      const margin = Math.abs(home - away);
      if (margin > blowoutMargin) {
        blowoutMargin = margin;
        blowoutGame = g;
      }
    }
    items.push({
      id: `record-high-${highScoreGame.home_matchup_id}`,
      text: `Season high: ${highScoreVal.toFixed(1)} points in Week ${highScoreGame.week}`,
      href: `/games/${highScoreGame.home_matchup_id}`,
    });
    items.push({
      id: `record-blowout-${blowoutGame.home_matchup_id}`,
      text: `Biggest margin so far: ${blowoutMargin.toFixed(1)} points in Week ${blowoutGame.week}`,
      href: `/games/${blowoutGame.home_matchup_id}`,
    });
  }

  // Gated behind played.length > 0 -- with zero games played this season,
  // any made_playoffs=true would necessarily be stale/incorrect carryover,
  // so don't surface it even if it somehow occurs.
  const clinched = played.length > 0 ? standings.filter((s) => s.made_playoffs) : [];
  for (const team of clinched) {
    items.push({
      id: `clinch-${team.team_season_id}`,
      text: `${team.team_name ?? team.manager_name} has clinched a playoff spot`,
      href: `/standings`,
    });
  }

  const topRanked = [...projected]
    .sort((a, b) => b.projected_final_wins - a.projected_final_wins)
    .slice(0, 3);
  topRanked.forEach((team, i) => {
    items.push({
      id: `rank-${team.team_season_id}`,
      text: `#${i + 1} power ranking: ${team.team_name ?? team.manager_name} (${team.projected_final_wins.toFixed(1)} proj. wins)`,
      href: `/betting`,
    });
  });

  for (const trade of trades) {
    items.push({
      id: `trade-${trade.trade_id}`,
      text: formatTradeLine(trade),
      href: null,
    });
  }

  return items;
}
export type LineageHop =
  | {
      kind: "trade";
      from_team: string | null;
      to_team: string | null;
      asset_label: string;
    }
  | {
      kind: "drafted";
      season_year: number;
      round: number;
      pick_label: string; // e.g. "2.10" -- round.pick-within-round, not the overall pick number
      team_name: string | null;
      player_name: string | null;
    };

type Asset =
  | { kind: "player"; sleeperPlayerId: string | null; playerName: string | null }
  | { kind: "draft_pick"; originalManagerId: string; season: number; round: number };

function itemLabelFromRow(row: any): string {
  return row.item_type === "player"
    ? row.player_name ?? "a player"
    : `${row.traded_pick_season} Round ${row.traded_pick_round} pick`;
}

async function getTotalRostersForYear(year: number): Promise<number | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase.from("seasons").select("total_rosters").eq("year", year).maybeSingle();
  return (data as any)?.total_rosters ?? null;
}

// Finds the next time this exact asset was traded away, strictly after
// `after`. Scoping a pick by (season, round, originalManagerId) and a
// player by sleeper_player_id (or name, for the pre-2026 CSV import) always
// identifies one specific, unambiguous asset, even when a team holds
// several picks of the same round in the same season.
async function findNextTradeAway(asset: Asset, after: string): Promise<any | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  let query = supabase
    .from("trades_view")
    .select("*")
    .gt("status_updated", after)
    .order("status_updated", { ascending: true })
    .limit(1);

  if (asset.kind === "player") {
    if (!asset.sleeperPlayerId && !asset.playerName) return null;
    query = query.eq("item_type", "player");
    query = asset.sleeperPlayerId
      ? query.eq("sleeper_player_id", asset.sleeperPlayerId)
      : query.eq("player_name", asset.playerName as string);
  } else {
    query = query
      .eq("item_type", "draft_pick")
      .eq("traded_pick_season", asset.season)
      .eq("traded_pick_round", asset.round)
      .eq("original_manager_id", asset.originalManagerId);
  }

  const { data } = await query.maybeSingle();
  return data ?? null;
}

// The core of the feature: follows an asset forward through time. Whenever
// it's traded away, this does NOT just record where it physically went --
// it pivots to whatever the sending team received INSTEAD in that same
// trade, and continues tracing THAT forward. A drafted player is treated
// exactly the same way once a pick resolves into one: if that player is
// later traded, the chain keeps pivoting to what was received for him, all
// the way down. A pick that's simply held until draft day (never re-traded)
// resolves via draft_picks_view, matched by (season, round,
// originalManagerId) -- this is now unambiguous even when a team holds
// multiple picks of the same round in the same season, unlike the
// season+round+final-holder matching this used before.
async function traceForward(asset: Asset, after: string, depth: number): Promise<LineageHop[]> {
  if (depth > 12) return [];
  const supabase = getSupabase();
  if (!supabase) return [];

  const nextTrade = await findNextTradeAway(asset, after);

  if (nextTrade) {
    const senderTeamSeasonId = nextTrade.previous_team_season_id;
    if (!senderTeamSeasonId) {
      // Can't identify who sent it (a data gap on an older trade) -- fall
      // back to just showing the move itself rather than dead-ending.
      return [
        {
          kind: "trade",
          from_team: nextTrade.previous_team_name,
          to_team: nextTrade.team_name,
          asset_label: itemLabelFromRow(nextTrade),
        },
      ];
    }

    const { data: exchangedItems } = await supabase
      .from("trades_view")
      .select("*")
      .eq("trade_id", nextTrade.trade_id)
      .eq("team_season_id", senderTeamSeasonId);

    const hops: LineageHop[] = [];
    for (const item of exchangedItems ?? []) {
      hops.push({
        kind: "trade",
        from_team: item.previous_team_name,
        to_team: item.team_name,
        asset_label: `Received: ${itemLabelFromRow(item)}`,
      });
      const childAsset: Asset =
        item.item_type === "player"
          ? { kind: "player", sleeperPlayerId: item.sleeper_player_id, playerName: item.player_name }
          : {
              kind: "draft_pick",
              originalManagerId: item.original_manager_id,
              season: item.traded_pick_season,
              round: item.traded_pick_round,
            };
      hops.push(...(await traceForward(childAsset, item.status_updated, depth + 1)));
    }
    return hops;
  }

  // Not traded further. If it's a pick, check whether it's actually been
  // used in the draft yet.
  if (asset.kind === "draft_pick") {
    const { data: draftRow } = await supabase
      .from("draft_picks_view")
      .select("*")
      .eq("season_year", asset.season)
      .eq("round", asset.round)
      .eq("original_manager_id", asset.originalManagerId)
      .maybeSingle();
    if (!draftRow) return [];

    const totalRosters = await getTotalRostersForYear(asset.season);
    const pickLabel = totalRosters
      ? `${asset.round}.${((draftRow as any).pick_no - 1) % totalRosters + 1}`
      : String((draftRow as any).pick_no);

    const draftedHop: LineageHop = {
      kind: "drafted",
      season_year: (draftRow as any).season_year,
      round: (draftRow as any).round,
      pick_label: pickLabel,
      team_name: (draftRow as any).team_name,
      player_name: (draftRow as any).player_name,
    };

    const playerHops = await traceForward(
      {
        kind: "player",
        sleeperPlayerId: (draftRow as any).sleeper_player_id,
        playerName: (draftRow as any).player_name,
      },
      "1970-01-01T00:00:00Z",
      depth + 1
    );
    return [draftedHop, ...playerHops];
  }

  return [];
}

// Traces an asset's OWN onward journey from the point it was received --
// used for the "Received" side of a trade card. `since` should be the
// current trade's date, so this only looks at what happens AFTER landing
// here rather than replaying this pick/player's earlier history too.
export async function getAssetLineage(
  input:
    | { kind: "player"; sleeperPlayerId: string | null; playerName: string | null; since: string }
    | { kind: "draft_pick"; originalManagerId: string; season: number; round: number; since: string }
): Promise<LineageHop[]> {
  if (input.kind === "player") {
    return traceForward(
      { kind: "player", sleeperPlayerId: input.sleeperPlayerId, playerName: input.playerName },
      input.since,
      0
    );
  }
  return traceForward(
    { kind: "draft_pick", originalManagerId: input.originalManagerId, season: input.season, round: input.round },
    input.since,
    0
  );
}

// The "Gave up" side: given what a team sent away in a specific trade,
// finds what they received in exchange (there may be more than one item)
// and traces each forward from there via the same pivot-on-every-trade
// logic as traceForward.
export async function getGivenUpAssetLineage(
  tradeId: string,
  sentByTeamSeasonId: string
): Promise<LineageHop[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("trades_view")
    .select("*")
    .eq("trade_id", tradeId)
    .eq("team_season_id", sentByTeamSeasonId);
  if (error || !data) return [];

  // NOTE: deliberately does NOT push a "Received: X" hop for what this
  // team got in THIS trade -- that's already shown in the "Received"
  // section of this same trade card, so repeating it here would be
  // redundant. traceForward's own internal "Received: X" hops (for a
  // GENUINE later trade further down the chain) are unaffected -- those
  // are new information and still show.
  const hops: LineageHop[] = [];
  for (const row of data as any[]) {
    const childAsset: Asset =
      row.item_type === "player"
        ? { kind: "player", sleeperPlayerId: row.sleeper_player_id, playerName: row.player_name }
        : {
            kind: "draft_pick",
            originalManagerId: row.original_manager_id,
            season: row.traded_pick_season,
            round: row.traded_pick_round,
          };
    hops.push(...(await traceForward(childAsset, row.status_updated, 0)));
  }
  return hops;
}
