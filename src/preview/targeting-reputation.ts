import type { PlayerDivision, PlayerIdentityMap } from "parity-mcp/data/identity";
import type { Db } from "../store/db.js";
import { loadSeasonSkill } from "./season-skill.js";

/** One player's reputation going into a season. */
export type ReputationEntry = {
  /** The recency-weighted within-season percentile, 0-100. */
  percentile: number;
  /** How many window seasons contributed. */
  seasons: number;
  /** Total unweighted points across the window seasons. */
  points: number;
};

/**
 * The hard window: the last three seasons before the one shown, weighted
 * 3/6, 2/6, 1/6 newest to oldest. Anything older contributes nothing, so
 * a player whose every season is outside the window has no reputation.
 * Recent memory, not career archive (design: "Decisions made with the
 * reader", 2026-12-04).
 */
const WINDOW_SIZE = 3;
const WINDOW_WEIGHTS = [3 / 6, 2 / 6, 1 / 6];

/** The smallest history the measure ranks: unweighted points in the window. */
export const REPUTATION_MIN_POINTS = 20;

/** The canonical key an overlay gives a raw key, or the raw key itself. */
function canonicalKeyFor(nameKey: string, identities: PlayerIdentityMap): string {
  return identities.get(nameKey)?.canonical ?? nameKey;
}

/**
 * Reputation percentiles for one season panel.
 *
 * Per-season skill comes from `season_skill`: within each window season,
 * raw keys aggregate to their canonical identity (points summed, salary
 * per point re-averaged weighted by points), then midpoint-ranked by
 * salary per point among that season's identities. The reputation is the
 * weight-average of the player's own seasons' percentiles; a season the
 * player missed contributes nothing, and the weights renormalize over
 * the seasons they do have. Nothing from the season being shown or
 * later, so the panel's own targets cannot inflate its x-axis.
 */
export function reputationsForSeason(
  db: Db,
  seasonLeagueId: number,
  identities: PlayerIdentityMap,
): Map<string, ReputationEntry> {
  // A season ranks within a division, so every canonical key needs one:
  // the overlay's division first, then the store's own players.division.
  // A key with neither has no pool to rank in and gets no reputation.
  const storeDivisions = new Map<string, PlayerDivision>();
  for (const row of db
    .prepare("SELECT name_key, division FROM players")
    .all() as Array<{ name_key: string; division: string | null }>) {
    if (row.division !== "open" && row.division !== "women") continue;
    if (!storeDivisions.has(row.name_key)) storeDivisions.set(row.name_key, row.division);
  }
  const divisionOf = (key: string): PlayerDivision | null =>
    identities.get(key)?.division ?? storeDivisions.get(key) ?? null;

  const rows = loadSeasonSkill(db).filter((row) => row.leagueId < seasonLeagueId);
  // The window is the three calendar seasons before the one shown: a
  // league older than that contributes nothing even when it is the only
  // one with rows, so a multi-season absence has no reputation.
  const windowLeagues = [...new Set(rows.map((row) => row.leagueId))]
    .filter((leagueId) => seasonLeagueId - WINDOW_SIZE <= leagueId)
    .sort((a, b) => b - a)
    .slice(0, WINDOW_SIZE);
  if (windowLeagues.length === 0) return new Map();

  type PerSeason = { pct: number; points: number; weight: number };
  const seasonsByCanonical = new Map<string, PerSeason[]>();
  for (const leagueId of windowLeagues) {
    // The weight is the calendar season's, not the player's position in
    // their own history: a player who sat out the middle season gets the
    // oldest season's 1/6, not the middle one's 2/6.
    const weight = WINDOW_WEIGHTS[seasonLeagueId - 1 - leagueId]!;
    // Aggregate the league's raw keys to canonical identities first, so
    // an alias split across two player rows ranks once.
    type Aggregate = { points: number; weighted: number };
    const aggregates = new Map<string, Aggregate>();
    for (const row of rows) {
      if (row.leagueId !== leagueId) continue;
      const key = canonicalKeyFor(row.nameKey, identities);
      const current = aggregates.get(key) ?? { points: 0, weighted: 0 };
      current.points += row.points;
      current.weighted += row.salaryPerPoint * row.points;
      aggregates.set(key, current);
    }
    // Rank within the canonical key's own division, so a band on the
    // chart always compares players of the same category (the reader's
    // apples-and-oranges ruling). Midpoint rank among ties, ascending by
    // salary per point (the same tie rule the store's own percentile
    // code uses).
    const byDivision = new Map<PlayerDivision, Array<[string, Aggregate]>>();
    for (const [key, aggregate] of aggregates) {
      const division = divisionOf(key);
      if (division === null) continue;
      const list = byDivision.get(division) ?? [];
      list.push([key, aggregate]);
      byDivision.set(division, list);
    }
    for (const ranked of byDivision.values()) {
      ranked.sort((a, b) => a[1].weighted / a[1].points - b[1].weighted / b[1].points || a[0].localeCompare(b[0]));
      for (let index = 0; index < ranked.length; ) {
        let end = index + 1;
        while (end < ranked.length && ranked[end]![1].weighted / ranked[end]![1].points === ranked[index]![1].weighted / ranked[index]![1].points) end += 1;
        const pct = ((index + (end - index - 1) / 2 + 0.5) / ranked.length) * 100;
        for (let member = index; member < end; member += 1) {
          const [key, aggregate] = ranked[member]!;
          const list = seasonsByCanonical.get(key) ?? [];
          list.push({ pct, points: aggregate.points, weight });
          seasonsByCanonical.set(key, list);
        }
        index = end;
      }
    }
  }

  const result = new Map<string, ReputationEntry>();
  for (const [key, seasons] of seasonsByCanonical) {
    const points = seasons.reduce((sum, season) => sum + season.points, 0);
    if (points < REPUTATION_MIN_POINTS) continue;
    // Each season carries its own calendar weight, so a short or gapped
    // history renormalizes over the weights it actually has.
    let weighted = 0;
    let weight = 0;
    for (const season of seasons) {
      weighted += season.pct * season.weight;
      weight += season.weight;
    }
    result.set(key, {
      percentile: weighted / weight,
      seasons: seasons.length,
      points,
    });
  }
  return result;
}
