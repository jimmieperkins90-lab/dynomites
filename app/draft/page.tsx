import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { getDraftHistory, getDraftPickTradeLinks, type DraftPick } from "@/lib/queries";
import { DraftFilters } from "@/components/DraftFilters";

export const dynamic = "force-dynamic";

const POSITION_ORDER = ["QB", "RB", "WR", "TE", "DEF", "K"];

function formatLabel(pick: DraftPick): string | null {
  if (!pick.sleeper_draft_type) return null;
  const map: Record<string, string> = { auction: "Auction", snake: "Snake", linear: "Linear" };
  return map[pick.sleeper_draft_type] ?? pick.sleeper_draft_type;
}

function sectionTitle(pick: DraftPick): string {
  const base = pick.draft_type === "initial" ? "Initial Draft" : `${pick.season_year} Rookie Draft`;
  const format = formatLabel(pick);
  return format ? `${base} · ${format}` : base;
}

function draftKey(pick: DraftPick): string {
  return `${pick.draft_type}-${pick.season_year}`;
}

function isAuction(pick: DraftPick): boolean {
  return pick.sleeper_draft_type === "auction";
}

function teamLabel(pick: DraftPick): string | null {
  return pick.team_name ?? pick.manager_name ?? null;
}

export default async function DraftPage({
  searchParams,
}: {
  searchParams: Promise<{ team?: string; round?: string; position?: string; draft?: string }>;
}) {
  const [picks, tradeLinks] = await Promise.all([getDraftHistory(), getDraftPickTradeLinks()]);

  if (picks.length === 0) {
    return (
      <main className="max-w-4xl mx-auto px-4 py-10">
        <h1 className="page-heading font-display text-4xl tracking-wide mb-4">Draft History</h1>
        <p className="font-body opacity-70">
          No draft data synced yet. Run the Sleeper sync to pull the initial draft and rookie drafts.
        </p>
      </main>
    );
  }

  // Teams per round for each draft (picks / rounds, e.g. 48 / 4 = 12), used to
  // turn an overall pick number into a round.slot label like 1.01 or 4.12.
  const picksPerRound = new Map<string, number>();
  {
    const counts = new Map<string, { picks: number; maxRound: number }>();
    for (const p of picks) {
      const c = counts.get(draftKey(p)) ?? { picks: 0, maxRound: 0 };
      c.picks += 1;
      c.maxRound = Math.max(c.maxRound, p.round);
      counts.set(draftKey(p), c);
    }
    for (const [k, c] of counts) picksPerRound.set(k, Math.round(c.picks / Math.max(c.maxRound, 1)));
  }
  function slotLabel(pick: DraftPick): string {
    const per = picksPerRound.get(draftKey(pick)) ?? 0;
    if (!per) return "—";
    const slot = pick.pick_no - (pick.round - 1) * per;
    return `${pick.round}.${String(slot).padStart(2, "0")}`;
  }

  // manager -> team name per season, so "(from X)" can name the original
  // team the way the Team column does.
  const teamByManagerSeason = new Map<string, string>();
  for (const p of picks) {
    if (p.manager_name && p.team_name) teamByManagerSeason.set(`${p.season_year}-${p.manager_name}`, p.team_name);
  }
  function tradedFrom(pick: DraftPick): { from: string; tradeId: string | null } | null {
    if (isAuction(pick)) return null; // auction slots aren't real picks
    if (!pick.original_manager_name || !pick.manager_name) return null;
    if (pick.original_manager_name === pick.manager_name) return null;
    const from =
      teamByManagerSeason.get(`${pick.season_year}-${pick.original_manager_name}`) ?? pick.original_manager_name;
    const key = `${pick.season_year}-${pick.round}-${pick.original_manager_id}-${pick.manager_name}`;
    return { from, tradeId: tradeLinks[key] ?? null };
  }

  const params = await searchParams;
  const activeTeam = params.team ?? null;
  const activeRound = params.round ? parseInt(params.round, 10) : null;
  const activePosition = params.position?.toUpperCase() ?? null;
  const draftParam = params.draft ?? "";

  // Every draft that exists, newest first (a rookie draft wins a same-year tie
  // against the initial draft). The newest one is shown by default; the Draft
  // filter reveals the rest.
  const draftList = new Map<string, { key: string; label: string; year: number; initial: boolean }>();
  for (const pick of picks) {
    const key = draftKey(pick);
    if (!draftList.has(key)) {
      draftList.set(key, {
        key,
        label: sectionTitle(pick),
        year: pick.season_year,
        initial: pick.draft_type === "initial",
      });
    }
  }
  const draftsNewestFirst = Array.from(draftList.values()).sort((a, b) =>
    a.year !== b.year ? b.year - a.year : Number(a.initial) - Number(b.initial)
  );
  const latestKey = draftsNewestFirst[0].key;
  const anyPickFilter = !!(activeTeam || activeRound != null || activePosition);

  // Which draft(s) to show: an explicit choice wins; otherwise only the latest
  // draft -- unless a team/round/position filter is set, which searches all.
  const visibleKeys: Set<string> | null =
    draftParam === "all"
      ? null
      : draftList.has(draftParam)
        ? new Set([draftParam])
        : anyPickFilter
          ? null
          : new Set([latestKey]);
  const showingLatestOnly = visibleKeys != null && !draftList.has(draftParam);

  // Filter option lists are built from the FULL unfiltered pick set, so
  // choosing one filter doesn't narrow the options available in the others.
  const allTeams = Array.from(new Set(picks.map(teamLabel).filter((t): t is string => !!t))).sort();
  // Auction drafts have no rounds, so they don't contribute round options.
  const allRounds = Array.from(new Set(picks.filter((p) => !isAuction(p)).map((p) => p.round))).sort(
    (a, b) => a - b
  );
  const presentPositions = new Set(picks.map((p) => p.position).filter((p): p is string => !!p));
  const allPositions = [
    ...POSITION_ORDER.filter((p) => presentPositions.has(p)),
    ...Array.from(presentPositions).filter((p) => !POSITION_ORDER.includes(p)).sort(),
  ];

  const filteredPicks = picks.filter((pick) => {
    if (visibleKeys && !visibleKeys.has(draftKey(pick))) return false;
    if (activeTeam && teamLabel(pick) !== activeTeam) return false;
    if (activeRound != null && (isAuction(pick) || pick.round !== activeRound)) return false;
    if (activePosition && (pick.position ?? "").toUpperCase() !== activePosition) return false;
    return true;
  });

  // Group by (season_year, draft_type) preserving section order: initial
  // draft first (oldest), then each rookie draft newest-to-oldest, matching
  // getDraftHistory's season_year desc ordering -- except the initial draft
  // always belongs at the very top regardless of its year. Sections with no
  // picks left after filtering are dropped rather than shown empty.
  const sections = new Map<string, { title: string; auction: boolean; picks: DraftPick[] }>();
  for (const pick of filteredPicks) {
    const key = `${pick.draft_type}-${pick.season_year}`;
    if (!sections.has(key)) {
      sections.set(key, { title: sectionTitle(pick), auction: isAuction(pick), picks: [] });
    }
    sections.get(key)!.picks.push(pick);
  }

  const ordered = Array.from(sections.values());
  ordered.sort((a, b) => {
    const ay = a.picks[0]?.season_year ?? 0;
    const by = b.picks[0]?.season_year ?? 0;
    if (ay !== by) return by - ay;
    return Number(a.picks[0]?.draft_type === "initial") - Number(b.picks[0]?.draft_type === "initial");
  });
  // Auction drafts list the biggest price paid first (unpriced picks last,
  // in draft order).
  for (const section of ordered) {
    if (!section.auction) continue;
    section.picks.sort((a, b) => {
      const ap = a.auction_amount ?? -1;
      const bp = b.auction_amount ?? -1;
      if (ap !== bp) return bp - ap;
      return a.pick_no - b.pick_no;
    });
  }

  return (
    <main className="max-w-4xl mx-auto px-4 py-10">
      <h1 className="page-heading font-display text-4xl tracking-wide mb-6">Draft History</h1>

      <div className="mb-10">
        <DraftFilters
          drafts={draftsNewestFirst.map((d) => ({ key: d.key, label: d.label }))}
          activeDraft={draftParam === "all" || draftList.has(draftParam) ? draftParam : ""}
          teams={allTeams}
          rounds={allRounds}
          positions={allPositions}
          activeTeam={activeTeam}
          activeRound={activeRound}
          activePosition={activePosition}
        />
      </div>

      {showingLatestOnly && draftsNewestFirst.length > 1 && (
        <p className="font-body text-sm opacity-60 -mt-6 mb-8">
          Showing the most recent draft. Use the Draft filter to see the others.
        </p>
      )}

      {ordered.length === 0 ? (
        <p className="font-body opacity-60">No picks match this filter.</p>
      ) : (
        <div className="space-y-12">
          {ordered.map((section) => (
            <section key={section.title}>
              <h2 className="font-display text-xl text-[var(--color-rust)] mb-4 tracking-wide">
                {section.title}
              </h2>
              <div className="panel overflow-x-auto">
                <table className="w-full text-sm min-w-[600px]">
                  <thead>
                    <tr className="text-left text-[rgba(32,32,15,0.5)] font-mono text-xs uppercase">
                      {section.auction ? (
                        <th className="px-4 py-3 font-normal">Price</th>
                      ) : (
                        <>
                          <th className="px-4 py-3 font-normal">Overall</th>
                          <th className="px-4 py-3 font-normal">Rd</th>
                          <th className="px-4 py-3 font-normal">Pick</th>
                        </>
                      )}
                      <th className="px-4 py-3 font-normal">Player</th>
                      <th className="px-4 py-3 font-normal">Pos</th>
                      <th className="px-4 py-3 font-normal">Team</th>
                    </tr>
                  </thead>
                  <tbody>
                    {section.picks.map((pick) => (
                      <tr key={pick.id} className="border-t border-[rgba(32,32,15,0.12)]">
                        {section.auction ? (
                          <td className="px-4 py-2.5 font-mono text-[rgba(32,32,15,0.7)]">
                            {pick.auction_amount != null ? `$${pick.auction_amount}` : "—"}
                          </td>
                        ) : (
                          <>
                            <td className="px-4 py-2.5 font-mono text-[rgba(32,32,15,0.55)]">{pick.pick_no}</td>
                            <td className="px-4 py-2.5 font-mono text-[rgba(32,32,15,0.55)]">{pick.round}</td>
                            <td className="px-4 py-2.5 font-mono text-[rgba(32,32,15,0.7)]">{slotLabel(pick)}</td>
                          </>
                        )}
                        <td className="px-4 py-2.5 font-body">
                          {pick.player_name ?? "Unknown"}
                          {pick.is_keeper && (
                            <span className="ml-2 font-mono text-[10px] text-[rgba(32,32,15,0.4)] uppercase">
                              Keeper
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[rgba(32,32,15,0.6)]">{pick.position ?? "—"}</td>
                        <td className="px-4 py-2.5 font-body text-[rgba(32,32,15,0.8)]">
                          <span className="inline-flex items-center gap-2">
                            <Avatar avatar={pick.avatar} name={pick.manager_name ?? pick.team_name ?? "?"} size={22} />
                            {pick.team_name ?? pick.manager_name ?? "—"}
                          </span>
                          {(() => {
                            const t = tradedFrom(pick);
                            if (!t) return null;
                            return (
                              <span className="ml-2 font-mono text-[11px] text-[rgba(32,32,15,0.5)]">
                                (from {t.from}
                                {t.tradeId && (
                                  <>
                                    {" · "}
                                    <Link href={`/trades#trade-${t.tradeId}`} className="underline hover:text-[var(--color-rust)]">
                                      trade
                                    </Link>
                                  </>
                                )}
                                )
                              </span>
                            );
                          })()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
