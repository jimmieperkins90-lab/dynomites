import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { getLineResult, type ProjectedLine } from "@/lib/queries";

function formatOdds(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

// Spread from one team's point of view: -3.5 when favored, +3.5 when not.
function teamSpread(homeSpread: number, isHome: boolean): string {
  const s = isHome ? -homeSpread : homeSpread;
  if (s === 0) return "PK";
  return s > 0 ? `+${s}` : `${s}`;
}

function Team({ avatar, name, size = 20 }: { avatar: string | null; name: string; size?: number }) {
  return (
    <span className="inline-flex items-center gap-2 min-w-0">
      <Avatar avatar={avatar} name={name} size={size} />
      <span className="truncate">{name}</span>
    </span>
  );
}

function LinesCard({ line }: { line: ProjectedLine }) {
  const rows = [
    { isHome: true, avatar: line.home_avatar, name: line.home_team_name ?? line.home_manager_name, ml: line.home_moneyline },
    { isHome: false, avatar: line.away_avatar, name: line.away_team_name ?? line.away_manager_name, ml: line.away_moneyline },
  ];
  return (
    <div className="panel px-4 py-3">
      {rows.map((r) => (
        <div key={r.isHome ? "h" : "a"} className="flex items-center justify-between gap-3 py-0.5">
          <span className="font-body text-sm min-w-0 flex-1">
            <Team avatar={r.avatar} name={r.name} />
          </span>
          <span className="font-mono text-xs w-14 text-right">{teamSpread(line.spread, r.isHome)}</span>
          <span className="font-mono text-xs w-14 text-right text-[rgba(32,32,15,0.6)]">{formatOdds(r.ml)}</span>
        </div>
      ))}
      <p className="font-mono text-[11px] text-[rgba(32,32,15,0.5)] uppercase mt-1.5">O/U {line.over_under}</p>
    </div>
  );
}

function ResultCard({ line }: { line: ProjectedLine }) {
  const result = getLineResult(line);
  if (!result) return null;
  const homePts = line.home_points ?? 0;
  const awayPts = line.away_points ?? 0;
  const total = homePts + awayPts;
  const rows = [
    {
      key: "h",
      avatar: line.home_avatar,
      name: line.home_team_name ?? line.home_manager_name,
      pts: homePts,
      won: result.moneyline === "home",
      covered: result.spread === "home",
      spread: teamSpread(line.spread, true),
    },
    {
      key: "a",
      avatar: line.away_avatar,
      name: line.away_team_name ?? line.away_manager_name,
      pts: awayPts,
      won: result.moneyline === "away",
      covered: result.spread === "away",
      spread: teamSpread(line.spread, false),
    },
  ];
  const ouLabel = result.overUnder === "push" ? "Push" : result.overUnder === "over" ? "Over" : "Under";
  return (
    <div className="panel px-4 py-3">
      {rows.map((r) => (
        <div key={r.key} className="flex items-center justify-between gap-3 py-0.5">
          <span className={`font-body text-sm min-w-0 flex-1 ${r.won ? "font-bold" : ""}`}>
            <Team avatar={r.avatar} name={r.name} />
          </span>
          <span
            className={`font-mono text-xs w-16 text-center rounded px-1 py-0.5 ${
              r.covered
                ? "bg-[var(--color-gold)] text-[var(--color-ink)] font-bold"
                : "text-[rgba(32,32,15,0.5)]"
            }`}
          >
            {r.spread}
          </span>
          <span className={`font-mono text-sm w-14 text-right ${r.won ? "font-bold" : "text-[rgba(32,32,15,0.6)]"}`}>
            {r.pts.toFixed(1)}
          </span>
        </div>
      ))}
      {result.spread === "push" && (
        <p className="font-mono text-[11px] text-[rgba(32,32,15,0.55)] mt-1">Spread: push</p>
      )}
      <p className="font-mono text-[11px] text-[rgba(32,32,15,0.55)] mt-1.5">
        Total{" "}
        <span
          className={`px-1 py-0.5 rounded ${
            result.overUnder === "push" ? "" : "bg-[var(--color-gold)] text-[var(--color-ink)] font-bold"
          }`}
        >
          {total.toFixed(1)}
        </span>{" "}
        vs O/U {line.over_under} · {ouLabel}
      </p>
    </div>
  );
}

// "This week's lines" (the earliest week that still has unplayed games) and
// "last week's results" (the most recent fully-played week before it), shown
// on the home page under the news ticker.
export function SportsbookSnapshot({ lines }: { lines: ProjectedLine[] }) {
  const weeks = Array.from(new Set(lines.map((l) => l.week))).sort((a, b) => a - b);
  const thisWeek = weeks.find((w) => lines.some((l) => l.week === w && !l.game_played));
  const finished = weeks.filter((w) => lines.filter((l) => l.week === w).every((l) => l.game_played));
  const lastWeek = [...finished].reverse().find((w) => thisWeek == null || w < thisWeek);

  if (thisWeek == null && lastWeek == null) return null;

  const upcoming = thisWeek != null ? lines.filter((l) => l.week === thisWeek) : [];
  const results = lastWeek != null ? lines.filter((l) => l.week === lastWeek) : [];

  return (
    <section className="mt-10">
      <div className="grid md:grid-cols-2 gap-6">
        {thisWeek != null && (
          <div>
            <div className="flex items-baseline justify-between mb-3">
              <h2 className="font-display text-xl text-[var(--color-cream)] tracking-wide [text-shadow:2px_2px_0_rgba(0,0,0,0.25)]">
                This Week&apos;s Lines <span className="font-mono text-sm opacity-60">· Week {thisWeek}</span>
              </h2>
              <Link href="/betting" className="font-mono text-xs underline opacity-60 hover:opacity-100">
                Sportsbook
              </Link>
            </div>
            <div className="flex items-center justify-end gap-3 font-mono text-[10px] uppercase text-[rgba(32,32,15,0.7)] pr-4 mb-1">
              <span className="w-14 text-right">Spread</span>
              <span className="w-14 text-right">ML</span>
            </div>
            <div className="space-y-3">
              {upcoming.map((l) => (
                <LinesCard key={l.matchup_id} line={l} />
              ))}
            </div>
          </div>
        )}
        {lastWeek != null && (
          <div>
            <div className="flex items-baseline justify-between mb-3">
              <h2 className="font-display text-xl text-[var(--color-cream)] tracking-wide [text-shadow:2px_2px_0_rgba(0,0,0,0.25)]">
                Last Week&apos;s Results <span className="font-mono text-sm opacity-60">· Week {lastWeek}</span>
              </h2>
              <Link href="/betting" className="font-mono text-xs underline opacity-60 hover:opacity-100">
                Sportsbook
              </Link>
            </div>
            <div className="flex items-center justify-end gap-3 font-mono text-[10px] uppercase text-[rgba(32,32,15,0.7)] pr-4 mb-1">
              <span className="w-16 text-center">Spread</span>
              <span className="w-14 text-right">Final</span>
            </div>
            <div className="space-y-3">
              {results.map((l) => (
                <ResultCard key={l.matchup_id} line={l} />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
