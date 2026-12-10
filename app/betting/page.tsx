import { Avatar } from "@/components/Avatar";
import {
  getSeasonYears,
  getProjectedLines,
  getProjectedWinTotals,
  getLineResult,
  getTeamBettingRecords,
  getChampionOdds,
  type TeamBettingRecord,
  type ProjectedLine,
} from "@/lib/queries";
import Link from "next/link";

export const dynamic = "force-dynamic";

function formatOdds(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

function formatSpread(n: number): string {
  if (n === 0) return "PK";
  return n > 0 ? `-${n}` : `+${Math.abs(n)}`;
}

// Converts a raw expected-wins number (e.g. 9.1076, the output of a win-
// probability simulation) into a proper sportsbook-style win total line:
// always a half-point (X.5), never a whole number, so the total itself can
// never push. Rounds to the nearest half first (to stay close to the true
// expectation), then nudges up off any whole number that rounding happens
// to land on.
function toWinTotalLine(expected: number): number {
  let line = Math.round(expected * 2) / 2;
  if (Number.isInteger(line)) line += 0.5;
  return line;
}

// Sportsbook-style American odds from a win probability: favorites are -X
// (risk X to win 100), longshots are +X (win X on a 100 bet). Longshots round
// to a clean number (nearest 100 once past +1000) and are capped at +20000,
// so a team that is alive but nearly out of it sits just behind the real
// longshots instead of far away. Teams out of the playoffs show a long dash.
const MAX_ODDS = 20000;
function formatOddsFromProb(prob: number | undefined, eliminated: boolean | undefined): string {
  if (prob == null || eliminated) return "—";
  const q = Math.min(prob, 0.99);
  let odds = q >= 0.5 ? Math.round(-100 * (q / (1 - q))) : q <= 0 ? MAX_ODDS : Math.round(100 * ((1 - q) / q));
  if (odds >= 1000) odds = Math.round(odds / 100) * 100;
  odds = Math.min(odds, MAX_ODDS);
  return odds > 0 ? `+${odds}` : `${odds}`;
}

function groupByWeek(lines: ProjectedLine[]): { week: number; games: ProjectedLine[] }[] {
  const map = new Map<number, ProjectedLine[]>();
  for (const line of lines) {
    (map.get(line.week) ?? map.set(line.week, []).get(line.week)!).push(line);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a - b)
    .map(([week, games]) => ({ week, games }));
}

// A week can be fully in the past, fully upcoming, or (most Sundays) a mix
// of both -- this drives the small status tag next to the week header so
// it's obvious at a glance which weeks are done vs. still open.
function weekStatus(games: ProjectedLine[]): "Final" | "In Progress" | "Upcoming" {
  const playedCount = games.filter((g) => g.game_played).length;
  if (playedCount === 0) return "Upcoming";
  if (playedCount === games.length) return "Final";
  return "In Progress";
}

function fmtWLT(a: number, b: number, c: number): string {
  return `${a}-${b}${c > 0 ? `-${c}` : ""}`;
}

function TeamRecordRow({ record: r }: { record: TeamBettingRecord }) {
  const name = r.team_name ?? r.manager_name;
  const mark = (v: string) =>
    v === "W" || v === "O" ? "text-[var(--color-gold)] font-bold" : v === "L" || v === "U" ? "" : "opacity-50";
  return (
    <details className="panel">
      <summary className="cursor-pointer list-none px-5 py-3 grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_6rem_6rem] gap-3 items-center">
        <span className="inline-flex items-center gap-2 font-body min-w-0">
          <Avatar avatar={r.avatar} name={r.manager_name} size={22} />
          <span className="truncate">{name}</span>
        </span>
        <span className="font-mono text-sm text-right hidden sm:block">{fmtWLT(r.ats.w, r.ats.l, r.ats.p)}</span>
        <span className="font-mono text-sm text-right hidden sm:block">{fmtWLT(r.ou.o, r.ou.u, r.ou.p)}</span>
        <span className="font-mono text-xs text-right sm:hidden">
          ATS {fmtWLT(r.ats.w, r.ats.l, r.ats.p)} · O/U{" "}
          {fmtWLT(r.ou.o, r.ou.u, r.ou.p)}
        </span>
      </summary>
      <div className="px-5 pb-4 border-t border-[rgba(32,32,15,0.12)] pt-3 overflow-x-auto">
        <table className="w-full text-xs font-mono min-w-[420px]">
          <thead>
            <tr className="text-left text-[rgba(32,32,15,0.45)] uppercase">
              <th className="py-1 font-normal">Wk</th>
              <th className="py-1 font-normal">Opponent</th>
              <th className="py-1 font-normal text-right">Score</th>
              <th className="py-1 font-normal text-right">Spread</th>
              <th className="py-1 font-normal text-right">O/U</th>
            </tr>
          </thead>
          <tbody>
            {r.games.map((g) => (
              <tr key={g.week} className="border-t border-[rgba(32,32,15,0.08)]">
                <td className="py-1.5">{g.week}</td>
                <td className="py-1.5 font-body text-sm">{g.opponent}</td>
                <td className="py-1.5 text-right">
                  {g.teamPoints.toFixed(1)}-{g.oppPoints.toFixed(1)}
                </td>
                <td className={`py-1.5 text-right ${mark(g.ats)}`}>
                  {g.ats} <span className="opacity-50">({g.spread > 0 ? `+${g.spread}` : g.spread === 0 ? "PK" : g.spread})</span>
                </td>
                <td className={`py-1.5 text-right ${mark(g.ou)}`}>
                  {g.ou} <span className="opacity-50">({g.total})</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export default async function BettingPage({
  searchParams,
}: {
  searchParams: Promise<{ season?: string }>;
}) {
  const years = await getSeasonYears();
  if (years.length === 0) {
    return (
      <main className="max-w-4xl mx-auto px-4 py-10">
        <p className="font-body opacity-70">
          No seasons found. Check that the site is connected to Supabase and a sync has run.
        </p>
      </main>
    );
  }

  const params = await searchParams;
  const requestedYear = params.season ? parseInt(params.season, 10) : undefined;
  const activeYear = years.includes(requestedYear ?? -1) ? (requestedYear as number) : years[0];

  const [lines, winTotals, championOdds] = await Promise.all([
    getProjectedLines(activeYear),
    getProjectedWinTotals(activeYear),
    getChampionOdds(activeYear),
  ]);

  const weeks = groupByWeek(lines);
  const records = getTeamBettingRecords(lines).sort(
    (a, b) =>
      b.ml.w - a.ml.w ||
      b.ats.w - a.ats.w ||
      (a.team_name ?? a.manager_name).localeCompare(b.team_name ?? b.manager_name)
  );

  return (
    <main className="max-w-4xl mx-auto px-4 py-10">
      <div className="flex items-center justify-between mb-2 flex-wrap gap-4">
        <h1 className="page-heading font-display text-4xl tracking-wide">Sportsbook</h1>
        <div className="flex gap-2">
          {years.map((year) => (
            <Link
              key={year}
              href={`/betting?season=${year}`}
              className={`font-mono text-sm px-3 py-1.5 border rounded ${
                year === activeYear
                  ? "bg-[var(--color-gold)] text-[var(--color-ink)] border-[var(--color-gold)] font-bold"
                  : "border-[rgba(32,32,15,0.3)] text-[rgba(32,32,15,0.65)] hover:border-[var(--color-gold)]"
              }`}
            >
              {year}
            </Link>
          ))}
        </div>
      </div>
      <p className="font-body text-sm text-[rgba(32,32,15,0.6)] mb-10">
        Lines and win totals are generated from your league&apos;s own projected lineups — not a real
        sportsbook. Season win totals are shown as a half-point line (e.g. 9.5), same as a real
        sportsbook total, so there&apos;s never a push. Only regular-season games with a synced
        projection are shown below, so this typically covers the next several unplayed weeks rather
        than the full remaining schedule. A week&apos;s line locks the moment it begins and stays
        listed afterward, graded against the final score.
      </p>

      <section className="mb-12">
        <h2 className="font-display text-xl text-[var(--color-cream)] mb-4 tracking-wide [text-shadow:2px_2px_0_rgba(0,0,0,0.25)]">Season Win Totals</h2>
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-[rgba(32,32,15,0.5)] font-mono text-xs uppercase">
                <th className="px-4 py-3 font-normal">Team</th>
                <th className="px-4 py-3 font-normal text-right">Current W-L</th>
                <th className="px-4 py-3 font-normal text-right">Preseason Line</th>
                <th className="px-4 py-3 font-normal text-right">Current Line</th>
                <th className="px-4 py-3 font-normal text-right">Champion Odds</th>
                <th className="px-4 py-3 font-normal text-right">1st Pick Odds</th>
              </tr>
            </thead>
            <tbody>
              {winTotals
                .slice()
                .sort((a, b) => {
                  const aLine = a.preseason_projected_wins != null ? toWinTotalLine(a.projected_final_wins) : a.projected_final_wins;
                  const bLine = b.preseason_projected_wins != null ? toWinTotalLine(b.projected_final_wins) : b.projected_final_wins;
                  return bLine - aLine;
                })
                .map((row) => (
                  <tr key={row.team_season_id} className="border-t border-[rgba(32,32,15,0.12)]">
                    <td className="px-4 py-2.5 font-body">
                      <span className="inline-flex items-center gap-2">
                        <Avatar avatar={row.avatar} name={row.manager_name} size={22} />
                        {row.team_name ?? row.manager_name}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right">
                      {row.wins}-{row.losses}
                      {row.ties > 0 ? `-${row.ties}` : ""}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right text-[rgba(32,32,15,0.5)]">
                      {row.preseason_projected_wins != null ? toWinTotalLine(row.preseason_projected_wins).toFixed(1) : "—"}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right text-[var(--color-gold)] font-bold">
                      {toWinTotalLine(row.projected_final_wins).toFixed(1)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right">
                      {formatOddsFromProb(championOdds[row.team_season_id]?.title, championOdds[row.team_season_id]?.eliminated)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right">
                      {formatOddsFromProb(
                        championOdds[row.team_season_id]?.firstPick,
                        championOdds[row.team_season_id]?.firstPickEliminated
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      {records.length > 0 && (
        <section className="mb-12">
          <h2 className="font-display text-xl text-[var(--color-cream)] mb-2 tracking-wide [text-shadow:2px_2px_0_rgba(0,0,0,0.25)]">Team Betting Records</h2>
          <p className="font-body text-sm text-[rgba(32,32,15,0.6)] mb-4">
            Season to date, from every graded game: ATS is the record against the spread, and O/U is
            how often the game total went over or under. Click a team for its game-by-game results.
          </p>
          <div className="space-y-2">
            <div className="hidden sm:grid grid-cols-[1fr_6rem_6rem] gap-3 px-5 font-mono text-[10px] uppercase text-[rgba(32,32,15,0.7)]">
              <span>Team</span>
              <span className="text-right">ATS</span>
              <span className="text-right">O/U</span>
            </div>
            {records.map((r) => (
              <TeamRecordRow key={r.team_season_id} record={r} />
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="font-display text-xl text-[var(--color-cream)] mb-4 tracking-wide [text-shadow:2px_2px_0_rgba(0,0,0,0.25)]">Lines by Week</h2>
        {weeks.length === 0 ? (
          <p className="font-body opacity-60">No projected games available right now.</p>
        ) : (
          <div className="space-y-3">
            {weeks.map(({ week, games }) => {
              const status = weekStatus(games);
              return (
                <details key={week} className="panel group">
                  <summary className="cursor-pointer list-none px-5 py-4 flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <span className="font-display text-lg tracking-wide">Week {week}</span>
                      <span
                        className={`font-mono text-[10px] uppercase tracking-wide px-2 py-0.5 rounded ${
                          status === "Final"
                            ? "bg-[rgba(32,32,15,0.08)] text-[rgba(32,32,15,0.55)]"
                            : status === "In Progress"
                            ? "bg-[var(--color-gold)] text-[var(--color-ink)]"
                            : "bg-[rgba(32,32,15,0.06)] text-[rgba(32,32,15,0.45)]"
                        }`}
                      >
                        {status}
                      </span>
                    </span>
                    <span className="font-mono text-xs text-[rgba(32,32,15,0.5)]">
                      {games.length} game{games.length === 1 ? "" : "s"} · click to expand
                    </span>
                  </summary>
                  <div className="px-5 pb-5 space-y-4 border-t border-[rgba(32,32,15,0.12)] pt-4">
                    {games.map((line) => {
                      const result = getLineResult(line);
                      const homeLabel = line.home_team_name ?? line.home_manager_name;
                      const awayLabel = line.away_team_name ?? line.away_manager_name;
                      const homeName = (
                        <span className="inline-flex items-center gap-2">
                          <Avatar avatar={line.home_avatar} name={line.home_manager_name} size={22} />
                          {homeLabel}
                        </span>
                      );
                      const awayName = (
                        <span className="inline-flex items-center gap-2">
                          <Avatar avatar={line.away_avatar} name={line.away_manager_name} size={22} />
                          {awayLabel}
                        </span>
                      );

                      if (result) {
                        // Played -- show the final score and grade all three bet types.
                        return (
                          <div key={line.matchup_id} className="panel p-5">
                            <div className="flex items-center justify-between gap-4 flex-wrap">
                              <div className="flex-1 min-w-[140px]">
                                <p
                                  className={`font-body font-bold ${
                                    result.moneyline === "home" ? "text-[var(--color-gold)]" : ""
                                  }`}
                                >
                                  {result.moneyline === "home" ? "✓ " : ""}
                                  {homeName}
                                </p>
                                <p className="font-mono text-lg font-bold mt-1">
                                  {(line.home_points ?? 0).toFixed(1)}
                                </p>
                                <p className="font-mono text-xs text-[rgba(32,32,15,0.5)] mt-1">
                                  proj. {line.home_projected.toFixed(1)}
                                </p>
                              </div>
                              <div className="text-center px-4">
                                <p className="font-mono text-xs text-[rgba(32,32,15,0.5)] uppercase">O/U {line.over_under}</p>
                                <p className="font-mono text-sm font-bold mt-1">
                                  {((line.home_points ?? 0) + (line.away_points ?? 0)).toFixed(1)}
                                </p>
                                <p className="font-mono text-[10px] uppercase text-[rgba(32,32,15,0.5)] mt-1">
                                  {result.overUnder === "push" ? "Push" : result.overUnder}
                                </p>
                              </div>
                              <div className="flex-1 min-w-[140px] text-right">
                                <p
                                  className={`font-body font-bold ${
                                    result.moneyline === "away" ? "text-[var(--color-gold)]" : ""
                                  }`}
                                >
                                  {awayName}
                                  {result.moneyline === "away" ? " ✓" : ""}
                                </p>
                                <p className="font-mono text-lg font-bold mt-1">
                                  {(line.away_points ?? 0).toFixed(1)}
                                </p>
                                <p className="font-mono text-xs text-[rgba(32,32,15,0.5)] mt-1">
                                  proj. {line.away_projected.toFixed(1)}
                                </p>
                              </div>
                            </div>
                            <div className="mt-3 pt-3 border-t border-dashed border-[rgba(32,32,15,0.15)] flex flex-wrap gap-x-6 gap-y-1 font-mono text-xs text-[rgba(32,32,15,0.6)]">
                              <span>
                                ML:{" "}
                                {result.moneyline === "tie"
                                  ? "Tie"
                                  : `${result.moneyline === "home" ? homeLabel : awayLabel} won`}
                              </span>
                              <span>
                                Spread ({formatSpread(line.spread)}):{" "}
                                {result.spread === "push"
                                  ? "Push"
                                  : `${result.spread === "home" ? homeLabel : awayLabel} covered`}
                              </span>
                              <span>
                                O/U ({line.over_under}):{" "}
                                {result.overUnder === "push"
                                  ? "Push"
                                  : result.overUnder === "over"
                                  ? "Over hit"
                                  : "Under hit"}
                              </span>
                            </div>
                          </div>
                        );
                      }

                      // Not played yet -- original pregame odds display.
                      return (
                        <div key={line.matchup_id} className="panel p-5">
                          <div className="flex items-center justify-between gap-4 flex-wrap">
                            <div className="flex-1 min-w-[140px]">
                              <p className="font-body font-bold">{homeName}</p>
                              <p className="font-mono text-sm mt-1">{line.home_projected.toFixed(1)} proj.</p>
                              <p className="font-mono text-sm mt-2">
                                <span className="text-[var(--color-gold)] font-bold">{formatSpread(line.spread)}</span>
                                <span className="text-[rgba(32,32,15,0.5)]"> · ML {formatOdds(line.home_moneyline)}</span>
                              </p>
                            </div>
                            <div className="text-center px-4">
                              <p className="font-mono text-xs text-[rgba(32,32,15,0.5)] uppercase">O/U</p>
                              <p className="font-body">{line.over_under}</p>
                            </div>
                            <div className="flex-1 min-w-[140px] text-right">
                              <p className="font-body font-bold">{awayName}</p>
                              <p className="font-mono text-sm mt-1">{line.away_projected.toFixed(1)} proj.</p>
                              <p className="font-mono text-sm mt-2">
                                <span className="text-[rgba(32,32,15,0.5)]">ML {formatOdds(line.away_moneyline)} · </span>
                                <span className="text-[var(--color-gold)] font-bold">{formatSpread(-line.spread)}</span>
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
