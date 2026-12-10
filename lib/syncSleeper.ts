import { createClient } from "@supabase/supabase-js";
import {
  getLeague,
  getUsers,
  getRosters,
  getMatchups,
  getWinnersBracket,
  getLosersBracket,
  getPlayerMap,
  getWeekProjections,
  getLeagueDrafts,
  getDraftPicks,
  getDraft,
  getLeagueTransactions,
  getNflState,
  type SleeperMatchup,
  type BracketMatch,
  type PlayerProjections,
  type SleeperDraft,
  type SleeperDraftPick,
  type SleeperDraftFull,
  type SleeperTransaction,
} from "./sleeper";

type Logger = (line: string) => void;

// The site displays these two teams under their original names rather than
// whatever Sleeper's team_name metadata currently says -- both were renamed
// on Sleeper at some point (see the franchise valuations mapping from an
// earlier session), and the site keeps the original name going forward.
// Matched by content rather than an exact string, since a curly vs. straight
// apostrophe (or a further rename on Sleeper's side) shouldn't silently
// un-apply this.
const TEAM_NAME_OVERRIDES: Array<{ match: (name: string) => boolean; replacement: string }> = [
  { match: (n) => n.includes("Morning Chubb"), replacement: "Louisville Morning Chubb" },
  { match: (n) => n === "Mud Dawgs", replacement: "Chicago Mud Dawgs" },
];

function applyTeamNameOverride(name: string | null): string | null {
  if (!name) return name;
  const hit = TEAM_NAME_OVERRIDES.find((o) => o.match(name));
  return hit ? hit.replacement : name;
}

export async function runSleeperSync(
  opts: {
    supabaseUrl: string;
    serviceRoleKey: string;
    leagueId: string;
  },
  log: Logger = console.log
) {
  const { supabaseUrl, serviceRoleKey, leagueId } = opts;
  // Service role key bypasses RLS -- this is the only thing that writes.
  const db = createClient(supabaseUrl, serviceRoleKey);

  log(`Syncing Sleeper league ${leagueId}...`);

  const league = await getLeague(leagueId);
  const year = Number(league.season);
  log(
    `League: ${league.name} (${league.season}), status=${league.status}, previous_league_id=${league.previous_league_id}`
  );

  // The real current NFL week, independent of any team's scoring. Used
  // below to decide whether a fantasy week's matchups are actually
  // finished -- a fantasy week is only "played" once the NFL has moved
  // past it entirely, NOT the moment any single point trickles in from an
  // early game (e.g. Thursday Night Football). Previously this was
  // inferred from `weekMatchups.some((m) => m.points > 0)`, which flagged
  // an ENTIRE week's matchups as game_played=true the instant even one
  // roster had any nonzero points -- marking every game "final" off a
  // single Thursday-night game with 15 other games still to be played.
  const nflState = await getNflState();
  const currentNflWeek = nflState.week;
  log(`Current NFL week per Sleeper state: ${currentNflWeek} (season_type=${nflState.season_type})`);

  // ---- seasons -------------------------------------------------------
  const { data: season, error: seasonErr } = await db
    .from("seasons")
    .upsert(
      {
        year,
        sleeper_league_id: league.league_id,
        previous_sleeper_league_id: league.previous_league_id,
        total_rosters: league.total_rosters,
        status: league.status,
        playoff_week_start: league.settings?.playoff_week_start ?? null,
      },
      { onConflict: "sleeper_league_id" }
    )
    .select()
    .single();
  if (seasonErr) throw seasonErr;

  // ---- managers --------------------------------------------------------
  const users = await getUsers(leagueId);
  const managerIdByUserId = new Map<string, string>();

  for (const u of users) {
    // Prefer the custom team logo (metadata.avatar, a full URL) over the
    // personal profile photo when a manager has set one.
    const logo = u.metadata?.avatar?.trim() || null;
    log(`Avatar for ${u.display_name}: profile=${u.avatar ?? "none"} teamLogo=${logo ?? "none"}`);
    const { data: manager, error } = await db
      .from("managers")
      .upsert(
        { sleeper_user_id: u.user_id, display_name: u.display_name, avatar: logo ?? u.avatar },
        { onConflict: "sleeper_user_id" }
      )
      .select()
      .single();
    if (error) throw error;
    managerIdByUserId.set(u.user_id, manager.id);
  }

  // ---- team_seasons ------------------------------------------------------
  const rosters = await getRosters(leagueId);
  const teamSeasonIdByRosterId = new Map<number, string>();
  // A traded FUTURE pick's original owner needs to survive years before
  // that season's team_seasons row even exists (e.g. a 2027 pick traded in
  // 2026) -- roster_id -> manager_id is stable across seasons within this
  // league lineage, unlike a season-specific team_seasons id, so this is
  // what "original owner" gets tagged with instead.
  const managerIdByRosterId = new Map<number, string>();

  for (const r of rosters) {
    const managerId = r.owner_id ? managerIdByUserId.get(r.owner_id) : undefined;
    if (!managerId) {
      log(`Roster ${r.roster_id} has no matching manager (owner_id=${r.owner_id}), skipping.`);
      continue;
    }
    const rawTeamName = users.find((u) => u.user_id === r.owner_id)?.metadata?.team_name ?? null;
    const teamName = applyTeamNameOverride(rawTeamName);

    const { data: ts, error } = await db
      .from("team_seasons")
      .upsert(
        {
          season_id: season.id,
          manager_id: managerId,
          sleeper_roster_id: r.roster_id,
          team_name: teamName,
          wins: r.settings.wins,
          losses: r.settings.losses,
          ties: r.settings.ties,
          points_for: r.settings.fpts + (r.settings.fpts_decimal ?? 0) / 100,
          points_against: r.settings.fpts_against + (r.settings.fpts_against_decimal ?? 0) / 100,
          regular_season_rank: r.settings.rank ?? null,
          max_pf: r.settings.ppts != null ? r.settings.ppts + (r.settings.ppts_decimal ?? 0) / 100 : null,
        },
        { onConflict: "season_id,sleeper_roster_id" }
      )
      .select()
      .single();
    if (error) throw error;
    teamSeasonIdByRosterId.set(r.roster_id, ts.id);
    managerIdByRosterId.set(r.roster_id, managerId);
  }

  // ---- playoff brackets (best-effort phase/round labeling) --------------
  // NOTE: bracket JSON shape (the `p` placement field especially) varies by
  // league settings (3rd-place game on/off, # of playoff teams). This is a
  // reasonable default -- once this league's first playoffs happen, verify
  // the actual shape and adjust labels if they don't look right.
  const playoffWeekStart = league.settings?.playoff_week_start ?? null;
  // Sleeper marks ANY placement/consolation game with a "p" field (3 => 3rd
  // place, 5 => 5th place, etc.) -- crucially, a placement game can share
  // the same round number as that week's "real" advancing games (e.g. a
  // 5th-place game between the two Round-1 losers is often scheduled in the
  // same round as the actual Semifinals). So `p` must be checked at every
  // round, not just the final one, or a same-round placement game gets
  // mislabeled as Semifinal alongside the real semifinal games.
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
  const roundLabel = (r: number, maxR: number, p?: number) => {
    if (p != null) return `${p}${ordinalSuffix(p)} Place`;
    if (r === maxR) return "Championship";
    if (r === maxR - 1) return "Semifinal";
    return `Round ${r}`;
  };

  const bracketMatchupInfo = new Map<number, { phase: "winners_bracket" | "losers_bracket"; week: number; round_game: string }>();

  async function indexBracket(bracket: BracketMatch[], phase: "winners_bracket" | "losers_bracket") {
    if (!bracket.length || playoffWeekStart == null) return;
    const maxR = Math.max(...bracket.map((m) => m.r));
    for (const m of bracket) {
      const week = playoffWeekStart + (m.r - 1);
      const label = roundLabel(m.r, maxR, m.p);
      for (const rosterId of [m.t1, m.t2]) {
        if (rosterId != null) {
          bracketMatchupInfo.set(rosterId * 1000 + week, { phase, week, round_game: label });
        }
      }
      if (m.r === maxR && m.w != null && m.l != null) {
        const winnerRank = phase === "winners_bracket" ? (m.p === 3 ? 3 : 1) : null;
        const loserRank = phase === "winners_bracket" ? (m.p === 3 ? 4 : 2) : null;
        if (winnerRank) {
          const tsId = teamSeasonIdByRosterId.get(m.w);
          if (tsId) await db.from("team_seasons").update({ final_rank: winnerRank, made_playoffs: true }).eq("id", tsId);
        }
        if (loserRank) {
          const tsId = teamSeasonIdByRosterId.get(m.l);
          if (tsId) await db.from("team_seasons").update({ final_rank: loserRank, made_playoffs: true }).eq("id", tsId);
        }
      }
      // IMPORTANT: only mark made_playoffs once a match has an actual
      // decided winner (m.w != null). Sleeper pre-seeds the winners-bracket
      // structure with t1/t2 roster slots filled in as soon as seeding is
      // computed -- the same premature-placeholder behavior already guarded
      // against on the read side in getPlayoffBracket()'s game_played
      // filter -- so without this check, every team in the bracket gets
      // flagged made_playoffs=true before a single playoff game is played.
      if (phase === "winners_bracket" && m.w != null) {
        for (const rosterId of [m.t1, m.t2]) {
          if (rosterId != null) {
            const tsId = teamSeasonIdByRosterId.get(rosterId);
            if (tsId) await db.from("team_seasons").update({ made_playoffs: true }).eq("id", tsId);
          }
        }
      }
    }
  }

  try {
    await indexBracket(await getWinnersBracket(leagueId), "winners_bracket");
    await indexBracket(await getLosersBracket(leagueId), "losers_bracket");
  } catch (e) {
    log(`Bracket fetch/parse failed (likely no playoffs yet this season): ${e}`);
  }

  // ---- matchups + lineups, week by week ----------------------------------
  const playerMap = await getPlayerMap();
  const cachedPlayerIds = new Set<string>();

  // ---- draft(s) for this league -------------------------------------------
  // Sleeper ties a draft to a specific league_id, so this only ever needs to
  // look at the CURRENT leagueId being synced -- no need to separately walk
  // the previous_league_id chain, since each season is already synced via
  // its own leagueId (see previous_sleeper_league_id on seasons). A league
  // with no previous_league_id is the first-ever season for this league
  // lineage, so its draft is the initial/startup draft; every subsequent
  // season's draft (on a continuing dynasty lineage) is a rookie draft.
  const draftType: "initial" | "rookie" = league.previous_league_id ? "rookie" : "initial";
  try {
    const leagueDrafts: SleeperDraft[] = await getLeagueDrafts(leagueId);
    for (const draft of leagueDrafts) {
      const { data: draftRow, error: draftErr } = await db
        .from("drafts")
        .upsert(
          {
            season_id: season.id,
            sleeper_draft_id: draft.draft_id,
            sleeper_league_id: leagueId,
            draft_type: draftType,
            sleeper_draft_type: draft.type ?? null,
          },
          { onConflict: "sleeper_draft_id" }
        )
        .select()
        .single();
      if (draftErr) throw draftErr;

      const picks: SleeperDraftPick[] = await getDraftPicks(draft.draft_id);

      // slot_to_roster_id maps each pre-trade draft SLOT to whichever
      // roster was ORIGINALLY assigned it -- independent of how many times
      // that pick was traded away before the draft. Combined with each
      // pick's own draft_slot, this is what lets lineage tracing later
      // identify exactly which team's original pick became which drafted
      // player, even when the team that ended up drafting holds several
      // picks of the same round in the same season.
      let slotToRosterId: Record<string, number> = {};
      try {
        const fullDraft: SleeperDraftFull = await getDraft(draft.draft_id);
        slotToRosterId = fullDraft.slot_to_roster_id ?? {};
      } catch (e) {
        log(`Draft ${draft.draft_id}: couldn't fetch full draft object for slot mapping, original owners will be unset. ${e}`);
      }

      const pickRows = picks.map((pick) => {
        const playerInfo = pick.player_id ? playerMap[pick.player_id] : undefined;
        const originalRosterId = pick.draft_slot != null ? slotToRosterId[String(pick.draft_slot)] : undefined;
        return {
          draft_id: draftRow.id,
          round: pick.round,
          pick_no: pick.pick_no,
          team_season_id: teamSeasonIdByRosterId.get(Number(pick.roster_id)) ?? null,
          original_manager_id: originalRosterId != null ? managerIdByRosterId.get(originalRosterId) ?? null : null,
          sleeper_player_id: pick.player_id ?? null,
          player_name: playerInfo?.full_name ?? null,
          position: playerInfo?.position ?? pick.metadata?.position ?? null,
          is_keeper: Boolean(pick.is_keeper),
          auction_amount:
            pick.metadata?.amount != null && Number.isFinite(Number(pick.metadata.amount))
              ? Math.round(Number(pick.metadata.amount))
              : null,
        };
      });
      if (pickRows.length) {
        const { error: pickErr } = await db
          .from("draft_picks")
          .upsert(pickRows, { onConflict: "draft_id,pick_no" });
        if (pickErr) throw pickErr;
      }
      log(`Draft ${draft.draft_id} (${draftType}): synced ${pickRows.length} picks.`);
    }
  } catch (e) {
    log(`Draft sync failed (non-fatal, rest of sync continues): ${e}`);
  }

  // ---- auction prices for earlier leagues' drafts ---------------------------
  // The draft block above only covers THIS league's drafts. The initial
  // auction draft belongs to the previous league in the lineage, so its
  // picks (and their prices) are never re-fetched there. Fill in the price
  // for any stored auction draft whose picks still have none.
  try {
    const { data: auctionDrafts } = await db
      .from("drafts")
      .select("id, sleeper_draft_id")
      .eq("sleeper_draft_type", "auction");
    for (const d of (auctionDrafts ?? []) as { id: string; sleeper_draft_id: string }[]) {
      const { count } = await db
        .from("draft_picks")
        .select("id", { count: "exact", head: true })
        .eq("draft_id", d.id)
        .is("auction_amount", null);
      if (!count) continue;
      const sleeperPicks: SleeperDraftPick[] = await getDraftPicks(d.sleeper_draft_id);
      const priced = sleeperPicks.filter(
        (p) => p.metadata?.amount != null && Number.isFinite(Number(p.metadata.amount))
      );
      for (let i = 0; i < priced.length; i += 25) {
        await Promise.all(
          priced.slice(i, i + 25).map((p) =>
            db
              .from("draft_picks")
              .update({ auction_amount: Math.round(Number(p.metadata!.amount)) })
              .eq("draft_id", d.id)
              .eq("pick_no", p.pick_no)
          )
        );
      }
      log(`Auction draft ${d.sleeper_draft_id}: saved prices for ${priced.length} of ${sleeperPicks.length} picks.`);
    }
  } catch (e) {
    log(`Auction price backfill failed (non-fatal): ${e}`);
  }

  for (let week = 1; week <= 18; week++) {
    let weekMatchups: SleeperMatchup[];
    try {
      weekMatchups = await getMatchups(leagueId, week);
    } catch (e) {
      log(`Week ${week}: fetch failed, stopping. ${e}`);
      break;
    }
    if (!weekMatchups.length) {
      log(`Week ${week}: no data yet, stopping sync.`);
      break;
    }

    // Player projections for this week (used to fill in projected_points on
    // lineup rows for games that haven't been played yet). Best-effort --
    // an unofficial endpoint failing shouldn't take down the whole sync.
    let weekProjections: PlayerProjections = {};
    try {
      weekProjections = await getWeekProjections(String(year), week);
    } catch (e) {
      log(`Week ${week}: projections fetch failed, continuing without them. ${e}`);
    }

    const byMatchupId = new Map<number, SleeperMatchup[]>();
    for (const m of weekMatchups) {
      if (m.matchup_id == null) continue;
      const arr = byMatchupId.get(m.matchup_id) ?? [];
      arr.push(m);
      byMatchupId.set(m.matchup_id, arr);
    }

    // A fantasy week is only considered "played" once the real NFL has
    // moved past it entirely (see currentNflWeek above) -- NOT based on
    // whether any points have posted yet. This replaces the old
    // `weekMatchups.some((m) => m.points > 0)` check, which flagged every
    // matchup in the week as game_played=true off a single early game.
    const isWeekPlayed = week < currentNflWeek;

    for (const [sleeperMatchupId, pair] of byMatchupId) {
      const [a, b] = pair;
      const teamSeasonA = teamSeasonIdByRosterId.get(a.roster_id);
      const teamSeasonB = b ? teamSeasonIdByRosterId.get(b.roster_id) : undefined;
      if (!teamSeasonA) continue;

      const bracketInfoA = bracketMatchupInfo.get(a.roster_id * 1000 + week);
      const isPlayoffWeek = playoffWeekStart != null && week >= playoffWeekStart;

      const rowsToUpsert = [
        {
          season_id: season.id,
          week,
          team_season_id: teamSeasonA,
          opponent_team_season_id: teamSeasonB ?? null,
          sleeper_matchup_id: sleeperMatchupId,
          points: a.points,
          opponent_points: b?.points ?? null,
          game_played: isWeekPlayed,
          is_playoff: isPlayoffWeek,
          phase: bracketInfoA?.phase ?? (isPlayoffWeek ? null : "regular"),
          round_game: bracketInfoA?.round_game ?? null,
        },
      ];

      if (b && teamSeasonB) {
        const bracketInfoB = bracketMatchupInfo.get(b.roster_id * 1000 + week);
        rowsToUpsert.push({
          season_id: season.id,
          week,
          team_season_id: teamSeasonB,
          opponent_team_season_id: teamSeasonA,
          sleeper_matchup_id: sleeperMatchupId,
          points: b.points,
          opponent_points: a.points,
          game_played: isWeekPlayed,
          is_playoff: isPlayoffWeek,
          phase: bracketInfoB?.phase ?? (isPlayoffWeek ? null : "regular"),
          round_game: bracketInfoB?.round_game ?? null,
        });
      }

      const { data: insertedMatchups, error: matchupErr } = await db
        .from("matchups")
        .upsert(rowsToUpsert, { onConflict: "season_id,week,team_season_id" })
        .select();
      if (matchupErr) throw matchupErr;

      for (const raw of pair) {
        const teamSeasonId = teamSeasonIdByRosterId.get(raw.roster_id);
        const matchupRow = insertedMatchups.find((m) => m.team_season_id === teamSeasonId);
        if (!teamSeasonId || !matchupRow) continue;

        const starterSet = new Set(raw.starters);
        const lineupRows = raw.players
          .map((playerId) => {
            if (!playerMap[playerId]) return null;
            cachedPlayerIds.add(playerId);
            return {
              matchup_id: matchupRow.id,
              team_season_id: teamSeasonId,
              sleeper_player_id: playerId,
              player_name: playerMap[playerId].full_name,
              position: playerMap[playerId].position,
              points: raw.players_points?.[playerId] ?? null,
              projected_points: weekProjections[playerId] ?? null,
              started: starterSet.has(playerId),
            };
          })
          .filter(Boolean);

        if (lineupRows.length) {
          await db.from("lineups").delete().eq("matchup_id", matchupRow.id);
          const { error: lineupErr } = await db.from("lineups").insert(lineupRows as any[]);
          if (lineupErr) throw lineupErr;
        }

        // Freeze this team's Sportsbook line for the week, but ONLY while
        // the week hasn't started yet (week > currentNflWeek). Every sync
        // run before kickoff overwrites this with the latest projection
        // (so it still tracks roster moves/injuries right up until the
        // week begins) -- once currentNflWeek reaches this week, this
        // upsert is simply skipped forever, permanently locking in
        // whatever was captured on the last pre-kickoff run. This is what
        // stops the Sportsbook's lines from drifting mid-week as real
        // stats replace projections (Thursday played, Sunday played,
        // Monday still to go, etc.) -- see getFrozenProjections/
        // getProjectedLines in lib/queries.ts, which read from this table
        // instead of the live per-week projected sum.
        if (week > currentNflWeek) {
          const startedProjectedSum = lineupRows
            .filter((r): r is NonNullable<typeof r> => r !== null && r.started)
            .reduce((sum, r) => sum + (r.projected_points ?? 0), 0);
          const { error: freezeErr } = await db.from("frozen_week_lines").upsert(
            {
              season_id: season.id,
              week,
              team_season_id: teamSeasonId,
              projected_points: startedProjectedSum,
            },
            { onConflict: "season_id,week,team_season_id" }
          );
          if (freezeErr) throw freezeErr;
        }
      }
    }

    log(`Week ${week}: synced ${byMatchupId.size} matchups.`);
  }

  // ---- players_cache (only players actually seen in a lineup) -----------
  const playerRows = [...cachedPlayerIds].map((id) => ({
    sleeper_player_id: id,
    full_name: playerMap[id].full_name,
    position: playerMap[id].position,
    nfl_team: playerMap[id].team,
  }));
  if (playerRows.length) {
    const { error } = await db.from("players_cache").upsert(playerRows, { onConflict: "sleeper_player_id" });
    if (error) throw error;
  }

  // ---- trades -------------------------------------------------------------
  // Sleeper's transactions endpoint is keyed by week ("leg"), not a single
  // "give me everything" call, so this loops across the season's weeks on
  // its own, independently of the matchups loop above -- a week's
  // transactions can exist even in a week matchups scoring hasn't picked up
  // yet (e.g. preseason/offseason trades under leg 1), so this shouldn't
  // stop early the way the matchups loop does. Only type === "trade" &&
  // status === "complete" entries are kept -- waivers and free-agent
  // adds/drops are ignored here.

  // If a newly-synced REAL Sleeper trade turns out to duplicate a trade
  // that was previously entered by hand via the manual CSV import (see
  // trades.sleeper_transaction_id values like "manual-csv-t1".."t6"),
  // remove the CSV row -- the real synced trade, carrying an actual
  // Sleeper transaction id, is authoritative going forward. This is what
  // silently produced duplicate trade cards on the Trades page before
  // (same real trade recorded once by hand, once automatically) with no
  // cleanup step to catch it.
  //
  // Matches on same calendar date + same set of items (by player name /
  // pick season+round) rather than an exact timestamp or sleeper_player_id,
  // since CSV rows carry no sleeper_player_id and their status_updated is
  // midnight-of-day, not the real trade time.
  async function dedupeAgainstManualCsv(
    seasonId: string,
    newTradeId: string,
    tradeDate: string,
    newItems: any[]
  ) {
    const { data: candidates } = await db
      .from("trades")
      .select("id, sleeper_transaction_id, status_updated")
      .eq("season_id", seasonId)
      .like("sleeper_transaction_id", "manual-csv-%");
    if (!candidates || candidates.length === 0) return;

    const itemSignature = (items: any[]) =>
      new Set(
        items.map((it) =>
          it.item_type === "player"
            ? `player:${(it.player_name ?? "").trim().toLowerCase()}`
            : `pick:${it.traded_pick_season}-${it.traded_pick_round}`
        )
      );
    const newSig = itemSignature(newItems);

    // A manually-entered CSV date and Sleeper's actual UTC timestamp for
    // the same real trade can legitimately land on different calendar
    // dates (a late-night trade rolling past midnight UTC, or the CSV
    // simply being off by a day) -- a 2-day tolerance window catches this
    // without being so loose it risks matching a genuinely different
    // trade. The item-signature comparison below is what actually proves
    // it's the same trade; the date window is just a cheap first filter.
    const newDateMs = new Date(tradeDate).getTime();
    const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

    for (const candidate of candidates) {
      const candidateDateMs = new Date(String(candidate.status_updated).slice(0, 10)).getTime();
      if (Math.abs(candidateDateMs - newDateMs) > TWO_DAYS_MS) continue;

      const { data: candidateItems } = await db
        .from("trade_items")
        .select("item_type, player_name, traded_pick_season, traded_pick_round")
        .eq("trade_id", candidate.id);
      if (!candidateItems) continue;

      const candidateSig = itemSignature(candidateItems);
      const isMatch =
        candidateSig.size === newSig.size && [...candidateSig].every((s) => newSig.has(s));

      if (isMatch) {
        await db.from("trade_items").delete().eq("trade_id", candidate.id);
        await db.from("trades").delete().eq("id", candidate.id);
        log(
          `Removed duplicate manual-CSV trade ${candidate.sleeper_transaction_id} -- superseded by newly-synced trade ${newTradeId}.`
        );
      }
    }
  }

  for (let week = 1; week <= 18; week++) {
    let transactions: SleeperTransaction[];
    try {
      transactions = await getLeagueTransactions(leagueId, week);
    } catch (e) {
      log(`Week ${week}: transactions fetch failed, skipping. ${e}`);
      continue;
    }

    const trades = transactions.filter((t) => t.type === "trade" && t.status === "complete");
    for (const trade of trades) {
      const { data: tradeRow, error: tradeErr } = await db
        .from("trades")
        .upsert(
          {
            season_id: season.id,
            sleeper_transaction_id: trade.transaction_id,
            week,
            status_updated: new Date(trade.status_updated).toISOString(),
          },
          { onConflict: "sleeper_transaction_id" }
        )
        .select()
        .single();
      if (tradeErr) throw tradeErr;

      const itemRows: any[] = [];
      // `adds` maps player_id -> the roster_id that RECEIVED the player in
      // this trade; `drops` maps the same player_id -> whichever roster
      // GAVE UP that player. Cross-referencing the two by player_id gives
      // both sides needed for lineage tracing (which pivots off knowing who
      // sent an asset, not just who received it).
      for (const [playerId, rosterId] of Object.entries(trade.adds ?? {})) {
        const info = playerMap[playerId];
        const sentByRosterId = trade.drops?.[playerId];
        itemRows.push({
          trade_id: tradeRow.id,
          team_season_id: teamSeasonIdByRosterId.get(rosterId) ?? null,
          previous_team_season_id:
            sentByRosterId != null ? teamSeasonIdByRosterId.get(sentByRosterId) ?? null : null,
          item_type: "player",
          sleeper_player_id: playerId,
          player_name: info?.full_name ?? null,
          position: info?.position ?? null,
        });
      }
      for (const pick of trade.draft_picks ?? []) {
        itemRows.push({
          trade_id: tradeRow.id,
          team_season_id: teamSeasonIdByRosterId.get(pick.owner_id) ?? null,
          previous_team_season_id: teamSeasonIdByRosterId.get(pick.previous_owner_id) ?? null,
          original_manager_id: managerIdByRosterId.get(pick.roster_id) ?? null,
          item_type: "draft_pick",
          traded_pick_season: Number(pick.season),
          traded_pick_round: pick.round,
        });
      }

      await db.from("trade_items").delete().eq("trade_id", tradeRow.id);
      if (itemRows.length) {
        const { error: itemErr } = await db.from("trade_items").insert(itemRows);
        if (itemErr) throw itemErr;
      }

      await dedupeAgainstManualCsv(
        season.id,
        tradeRow.id,
        new Date(trade.status_updated).toISOString().slice(0, 10),
        itemRows
      );
    }

    if (trades.length) log(`Week ${week}: synced ${trades.length} trade(s).`);
  }

  log("Sync complete.");
}
