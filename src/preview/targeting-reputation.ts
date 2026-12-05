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
 * The recency weights by calendar distance from the season shown: the
 * season immediately before counts 3, two back 2, three back 1, and any
 * older season keeps the smallest weight rather than vanishing (the
 * reader's ruling, 2026-12-04: a returning player's history must rank
 * them, not erase them).
 */
const WINDOW_SIZE = 3;
const WINDOW_WEIGHTS = [3 / 6, 2 / 6, 1 / 6];
const OLDEST_WEIGHT = 1 / 6;
const weightFor = (seasonLeagueId: number, leagueId: number): number => {
  const distance = seasonLeagueId - leagueId;
  return distance <= WINDOW_SIZE ? WINDOW_WEIGHTS[distance - 1]! : OLDEST_WEIGHT;
};

/** The smallest history the measure ranks: unweighted points across the seasons used. */
export const REPUTATION_MIN_POINTS = 20;

/** The canonical key an overlay gives a raw key, or the raw key itself. */
function canonicalKeyFor(nameKey: string, identities: PlayerIdentityMap): string {
  return identities.get(nameKey)?.canonical ?? nameKey;
}

/**
 * Reputation percentiles for one season panel.
 *
 * Per-season skill comes from `season_skill`: within each season with
 * rows, raw keys aggregate to their canonical identity (points summed,
 * salary per point re-averaged weighted by points), then
 * midpoint-ranked by salary per point within the identity's own
 * division. A player's reputation is the weight-average of their own
 * three most recent seasons' percentiles (however old they are: the
 * reader's ruling that a returning player's history must rank them, not
 * erase them), each weighted by calendar distance from the season shown
 * and renormalized over the seasons actually used, one or two being
 * enough. Nothing from the season being shown or later, so the panel's
 * own targets cannot inflate its x-axis.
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
  if (rows.length === 0) return new Map();

  // Every league before the one shown can contribute, because a player
  // with no recent seasons falls back to their own older ones. Rank each
  // league's pool once; players pick their own most recent three.
  const leagues = [...new Set(rows.map((row) => row.leagueId))].sort((a, b) => b - a);

  type PerSeason = { leagueId: number; pct: number; points: number };
  const seasonsByCanonical = new Map<string, PerSeason[]>();
  for (const leagueId of leagues) {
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
          list.push({ leagueId, pct, points: aggregate.points });
          seasonsByCanonical.set(key, list);
        }
        index = end;
      }
    }
  }

  const result = new Map<string, ReputationEntry>();
  for (const [key, seasons] of seasonsByCanonical) {
    // The player's own three most recent seasons, however old they are;
    // each carries its calendar weight (3, 2, then 1 for anything older),
    // so a short or gapped history renormalizes over what it has.
    const used = seasons.sort((a, b) => b.leagueId - a.leagueId).slice(0, WINDOW_SIZE);
    const points = used.reduce((sum, season) => sum + season.points, 0);
    if (points < REPUTATION_MIN_POINTS) continue;
    let weighted = 0;
    let weight = 0;
    for (const season of used) {
      const seasonWeight = weightFor(seasonLeagueId, season.leagueId);
      weighted += season.pct * seasonWeight;
      weight += seasonWeight;
    }
    result.set(key, {
      percentile: weighted / weight,
      seasons: used.length,
      points,
    });
  }
  return result;
}
