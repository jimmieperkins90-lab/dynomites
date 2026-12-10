import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import {
  getCareerStats,
  getAllTeamGameScores,
  getAllPlayedGames,
  buildHeadToHead,
  getDivisionTitleCountsByManager,
  getPlayoffRatioByManager,
  getCareerSplits,
  getCanonicalMatchupIdMap,
  type GameResult,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

function fmt(n: number | null | undefined) {
  return n != null ? n.toFixed(1) : "—";
}

function fmtRecord(r: { w: number; l: number; t: number } | undefined) {
  if (!r || r.w + r.l + r.t === 0) return "—";
  return `${r.w}-${r.l}${r.t > 0 ? `-${r.t}` : ""}`;
}

function RecordCard({
  title,
  points,
  manager,
  team,
  avatar,
  opponentPoints,
  opponentManager,
  season,
  week,
  gameId,
}: {
  title: string;
  points: number | null;
  manager: string;
  team: string | null;
  avatar?: string | null;
  opponentPoints?: number | null;
  opponentManager?: string | null;
  season: number;
  week: number;
  gameId: string | null;
}) {
  const content = (
    <div className="panel p-5 hover:border-[var(--color-gold)] transition-colors h-full">
      <p className="font-mono text-xs text-[rgba(32,32,15,0.5)] uppercase tracking-widest mb-2">{title}</p>
      <p className="font-display text-3xl text-[var(--color-gold)]">{fmt(points)}</p>
      <p className="font-body mt-1 flex items-center gap-2">
        <Avatar avatar={avatar} name={manager} size={24} />
        {team ?? manager}
      </p>
      <p className="font-mono text-xs text-[rgba(32,32,15,0.5)]">{manager}</p>
      {opponentManager && (
        <p className="font-mono text-xs text-[rgba(32,32,15,0.4)] mt-2">
          vs {opponentManager} ({fmt(opponentPoints)}) · {season} Wk {week}
        </p>
      )}
    </div>
  );
  return gameId ? <Link href={`/games/${gameId}`}>{content}</Link> : content;
}

// Used for blowout/nailbiter -- leads with the margin of victory (what
// actually makes those two records notable) instead of just one team's raw
// score, and always shows both teams' scores side by side.
function MarginRecordCard({
  title,
  winnerManager,
  winnerTeam,
  winnerAvatar,
  winnerPoints,
  loserManager,
  loserTeam,
  loserAvatar,
  loserPoints,
  season,
  week,
  gameId,
}: {
  title: string;
  winnerManager: string;
  winnerTeam: string | null;
  winnerAvatar?: string | null;
  winnerPoints: number;
  loserManager: string;
  loserTeam: string | null;
  loserAvatar?: string | null;
  loserPoints: number;
  season: number;
  week: number;
  gameId: string;
}) {
  const margin = Math.abs(winnerPoints - loserPoints);
  return (
    <Link href={`/games/${gameId}`}>
      <div className="panel p-5 hover:border-[var(--color-gold)] transition-colors h-full">
        <p className="font-mono text-xs text-[rgba(32,32,15,0.5)] uppercase tracking-widest mb-2">{title}</p>
        <p className="font-display text-3xl text-[var(--color-gold)]">Won by {margin.toFixed(1)}</p>
        <p className="font-body mt-2 flex items-center gap-2">
          <Avatar avatar={winnerAvatar} name={winnerManager} size={24} />
          <span>
            {winnerTeam ?? winnerManager}{" "}
            <span className="font-mono text-sm text-[rgba(32,32,15,0.6)]">({winnerPoints.toFixed(1)})</span>
          </span>
        </p>
        <p className="font-mono text-xs text-[rgba(32,32,15,0.5)]">{winnerManager}</p>
        <p className="font-body mt-2 text-[rgba(32,32,15,0.7)] flex items-center gap-2">
          <Avatar avatar={loserAvatar} name={loserManager} size={20} />
          <span>
            def. {loserTeam ?? loserManager}{" "}
            <span className="font-mono text-sm">({loserPoints.toFixed(1)})</span>
          </span>
        </p>
        <p className="font-mono text-xs text-[rgba(32,32,15,0.4)] mt-2">
          {season} Wk {week}
        </p>
      </div>
    </Link>
  );
}

const gameTypeBadgeClass: Record<"Playoff" | "Consolation" | "Regular", string> = {
  Playoff: "text-[var(--color-gold)]",
  Consolation: "text-[var(--color-rust)]",
  Regular: "text-[rgba(32,32,15,0.4)]",
};

export default async function HistoryPage() {
  const [careerStats, teamScores, playedGames, divisionTitles, playoffRatios, splits, canonicalIds] = await Promise.all([
    getCareerStats(),
    getAllTeamGameScores(),
    getAllPlayedGames(),
    getDivisionTitleCountsByManager(),
    getPlayoffRatioByManager(),
    getCareerSplits(),
    getCanonicalMatchupIdMap(),
  ]);

  const { summary: h2h, games: h2hGames } = buildHeadToHead(teamScores, canonicalIds);
  const managers = Array.from(new Set(teamScores.map((r) => r.manager_name))).sort();

  const scored = teamScores.filter((r) => r.points != null);
  const highest = [...scored].sort((a, b) => (b.points ?? 0) - (a.points ?? 0))[0];
  const lowest = [...scored].sort((a, b) => (a.points ?? 0) - (b.points ?? 0))[0];

  const withMargin = playedGames
    .filter(
      (g): g is GameResult & { home_points: number; away_points: number } =>
        g.home_points != null && g.away_points != null
    )
    .map((g) => ({ ...g, margin: Math.abs(g.home_points - g.away_points) }));

  const blowout = [...withMargin].sort((a, b) => b.margin - a.margin)[0];
  const nailbiter = [...withMargin].filter((g) => g.margin > 0).sort((a, b) => a.margin - b.margin)[0];

  function toWinnerLoser(game: (typeof withMargin)[number]) {
    const homeWon = game.home_points > game.away_points;
    return homeWon
      ? {
          winnerManager: game.home_manager_name,
          winnerTeam: game.home_team_name,
          winnerAvatar: game.home_avatar,
          winnerPoints: game.home_points,
          loserManager: game.away_manager_name ?? "Unknown",
          loserTeam: game.away_team_name,
          loserAvatar: game.away_avatar,
          loserPoints: game.away_points,
        }
      : {
          winnerManager: game.away_manager_name ?? "Unknown",
          winnerTeam: game.away_team_name,
          winnerAvatar: game.away_avatar,
          winnerPoints: game.away_points,
          loserManager: game.home_manager_name,
          loserTeam: game.home_team_name,
          loserAvatar: game.home_avatar,
          loserPoints: game.home_points,
        };
  }

  return (
    <main className="max-w-4xl mx-auto px-4 py-10">
      <h1 className="page-heading font-display text-4xl tracking-wide mb-8">History &amp; Records</h1>

      <section className="mb-12">
        <h2 className="font-display text-xl text-[var(--color-rust)] mb-4 tracking-wide">Career Standings</h2>
        <div className="panel overflow-auto max-h-[75vh]">
          <table className="w-full text-sm min-w-[820px] border-separate border-spacing-0">
            <thead>
              <tr className="text-left text-[rgba(32,32,15,0.5)] font-mono text-xs uppercase">
                <th className="px-4 py-3 font-normal sticky top-0 left-0 z-30 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Manager</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">W</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">L</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Win%</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">PF</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">PA</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Playoffs</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Div. Titles</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Titles</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Div.</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Playoff</th>
                <th className="px-4 py-3 font-normal text-right sticky top-0 z-20 bg-[var(--color-cream)] border-b border-[rgba(32,32,15,0.2)]">Consol.</th>
              </tr>
            </thead>
            <tbody>
              {[...careerStats]
                .sort(
                  (a, b) =>
                    b.total_wins - a.total_wins || (b.total_points_for ?? 0) - (a.total_points_for ?? 0)
                )
                .map((m) => {
                const games = m.total_wins + m.total_losses + m.total_ties;
                const winPct = games > 0 ? (m.total_wins + m.total_ties * 0.5) / games : 0;
                const divTitles = divisionTitles[m.manager_name] ?? 0;
                return (
                  <tr key={m.manager_id} className="[&>td]:border-t [&>td]:border-[rgba(32,32,15,0.12)]">
                    <td className="px-4 py-2.5 font-body sticky left-0 z-10 bg-[var(--color-cream)] whitespace-nowrap">
                      <span className="flex items-center gap-2.5">
                        <Avatar avatar={m.avatar} name={m.manager_name} size={26} />
                        {m.manager_name}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right">{m.total_wins}</td>
                    <td className="px-4 py-2.5 font-mono text-right">{m.total_losses}</td>
                    <td className="px-4 py-2.5 font-mono text-right text-[rgba(32,32,15,0.7)]">
                      {(winPct * 100).toFixed(0)}%
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right">{fmt(m.total_points_for)}</td>
                    <td className="px-4 py-2.5 font-mono text-right text-[rgba(32,32,15,0.7)]">
                      {fmt(m.total_points_against)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right text-[rgba(32,32,15,0.7)]">
                      {(playoffRatios[m.manager_name]?.made ?? 0)}/{playoffRatios[m.manager_name]?.seasons ?? 0}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right">
                      {divTitles > 0 ? (
                        <span className="text-[var(--color-rust)] font-bold">{divTitles}</span>
                      ) : (
                        <span className="text-[rgba(32,32,15,0.3)]">0</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right">
                      {m.championships > 0 ? (
                        <span className="text-[var(--color-gold)] font-bold">{m.championships}</span>
                      ) : (
                        <span className="text-[rgba(32,32,15,0.3)]">0</span>
                      )}
                    </td>
                    {(["division", "playoff", "consolation"] as const).map((k) => (
                      <td key={k} className="px-4 py-2.5 font-mono text-right text-[rgba(32,32,15,0.7)] whitespace-nowrap">
                        {fmtRecord(splits[m.manager_name]?.[k])}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mb-12">
        <h2 className="font-display text-xl text-[var(--color-rust)] mb-4 tracking-wide">Notable Games</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          {highest && (
            <RecordCard
              title="Highest Score"
              points={highest.points}
              manager={highest.manager_name}
              team={highest.team_name}
              avatar={highest.avatar}
              opponentPoints={highest.opponent_points}
              opponentManager={highest.opponent_manager_name}
              season={highest.season_year}
              week={highest.week}
              gameId={canonicalIds.get(highest.matchup_id) ?? highest.matchup_id}
            />
          )}
          {lowest && (
            <RecordCard
              title="Lowest Score"
              points={lowest.points}
              manager={lowest.manager_name}
              team={lowest.team_name}
              avatar={lowest.avatar}
              opponentPoints={lowest.opponent_points}
              opponentManager={lowest.opponent_manager_name}
              season={lowest.season_year}
              week={lowest.week}
              gameId={canonicalIds.get(lowest.matchup_id) ?? lowest.matchup_id}
            />
          )}
          {blowout && (
            <MarginRecordCard
              title="Biggest Blowout"
              {...toWinnerLoser(blowout)}
              season={blowout.season_year}
              week={blowout.week}
              gameId={blowout.home_matchup_id}
            />
          )}
          {nailbiter && (
            <MarginRecordCard
              title="Closest Game"
              {...toWinnerLoser(nailbiter)}
              season={nailbiter.season_year}
              week={nailbiter.week}
              gameId={nailbiter.home_matchup_id}
            />
          )}
        </div>
      </section>

      <section>
        <h2 className="font-display text-xl text-[var(--color-rust)] mb-4 tracking-wide">Head-to-Head</h2>
        <div className="space-y-2">
          {managers.map((manager) => {
            const opponents = h2h[manager] ?? {};
            const opponentNames = Object.keys(opponents).sort();
            if (opponentNames.length === 0) return null;
            return (
              <details key={manager} className="panel px-5 py-3">
                <summary className="font-body cursor-pointer">{manager}</summary>
                <div className="mt-3 space-y-4">
                  {opponentNames.map((opp) => {
                    const rec = opponents[opp];
                    const games = h2hGames[manager]?.[opp] ?? [];
                    return (
                      <details key={opp} className="border-t border-[rgba(32,32,15,0.12)] pt-3">
                        <summary className="cursor-pointer flex items-center justify-between font-body text-[rgba(32,32,15,0.85)]">
                          <span>{opp}</span>
                          <span className="font-mono text-sm text-[rgba(32,32,15,0.6)]">
                            {rec.wins}-{rec.losses}
                            {rec.ties > 0 ? `-${rec.ties}` : ""}
                          </span>
                        </summary>
                        <table className="w-full text-sm mt-2 mb-1">
                          <tbody>
                            {games.map((g) => (
                              <tr key={g.game_id + g.week} className="border-t border-[rgba(32,32,15,0.08)]">
                                <td className="py-1.5 font-mono text-xs text-[rgba(32,32,15,0.5)]">
                                  {g.season_year} Wk {g.week}
                                </td>
                                <td className="py-1.5 pl-3 font-mono text-[10px] uppercase tracking-widest">
                                  <span className={gameTypeBadgeClass[g.game_type]}>{g.game_type}</span>
                                </td>
                                <td className="py-1.5 pl-3 font-mono text-right">
                                  {g.points.toFixed(1)} - {g.opponent_points.toFixed(1)}
                                </td>
                                <td className="py-1.5 pl-3 font-mono text-xs">
                                  <span
                                    className={
                                      g.result === "W"
                                        ? "text-[var(--color-gold)] font-bold"
                                        : "text-[rgba(32,32,15,0.5)]"
                                    }
                                  >
                                    {g.result}
                                  </span>
                                </td>
                                <td className="py-1.5 pl-3 text-right">
                                  <Link
                                    href={`/games/${g.game_id}`}
                                    className="font-mono text-xs text-[rgba(32,32,15,0.5)] hover:text-[var(--color-rust)] underline"
                                  >
                                    Lineups
                                  </Link>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </details>
                    );
                  })}
                </div>
              </details>
            );
          })}
        </div>
      </section>
    </main>
  );
}
