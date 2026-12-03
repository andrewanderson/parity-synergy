import type { PlayerDivision, PlayerIdentityMap } from "parity-mcp/data/identity";
import type { Db } from "../store/db.js";
import {
  identityFacts,
  targetFacts,
  type PlayerIdentityFacts,
  type TargetingFacts,
} from "./targeting-facts.js";

/**
 * One rate: targets divided by that division's own eligible-receiver
 * opportunities. `per100` is the reported rate; the raw counts stay beside
 * it so no charted value is ever sample-free.
 */
export type TargetRate = {
  targets: number;
  opportunities: number;
  per100: number | null;
};

export type TargetingHeadline = {
  open: TargetRate;
  women: TargetRate;
  ratio: number | null;
  expectedWomenShare: number | null;
  openInterval: [number | null, number | null];
  womenInterval: [number | null, number | null];
  ratioInterval: [number | null, number | null];
};

export type ThrowerTargetingRow = {
  pseudonym: string;
  division: PlayerDivision;
  percentile: number;
  throws: number;
  womenTargets: number;
  openTargets: number;
  expectedWomenShare: number | null;
};

export type ReceiverTargetingRow = {
  pseudonym: string;
  division: PlayerDivision;
  percentile: number;
  asReceiver: TargetRate;
};

export type TargetingSeason = {
  leagueId: number;
  unadjusted: TargetingHeadline;
  genderFlows: Array<{
    thrower: PlayerDivision;
    receiver: PlayerDivision;
    targets: number;
    expected: number;
  }>;
  skillAdjusted: TargetingHeadline;
  skillBands: Array<{
    band: "0-20" | "20-40" | "40-60" | "60-80" | "80-100";
    open: TargetRate;
    women: TargetRate;
    ratio: number | null;
  }>;
  teams: Array<{
    team: string;
    open: TargetRate;
    women: TargetRate;
    ratio: number | null;
    expectedWomenShare: number | null;
    genderFlows: { openOpen: number; openWomen: number; womenOpen: number; womenWomen: number };
    /** Recorded targets attributed to this team; the sum of genderFlows. */
    passes: number;
    ratioInterval: [number | null, number | null];
  }>;
  throwers: ThrowerTargetingRow[];
  receivers: ReceiverTargetingRow[];
  quality: TargetingFacts["quality"];
};

export type TargetingData = {
  seasons: TargetingSeason[];
};

/** The smallest sample the renderer calls out as thin. */
export const TARGETING_MIN_SAMPLE = 20;

const SKILL_BAND_LABELS = ["0-20", "20-40", "40-60", "60-80", "80-100"] as const;
type SkillBandIndex = 0 | 1 | 2 | 3 | 4;
const BOOTSTRAP_REPLICATES = 1000;

type RateAccumulator = { targets: number; opportunities: number };

type IdentityGroup = {
  canonicalKey: string;
  division: PlayerDivision;
  playerIds: number[];
  firstGameId: number;
};

type CareerSalary = { total: number; points: number };

const emptyRate = (): RateAccumulator => ({ targets: 0, opportunities: 0 });

function rateFrom(accumulator: RateAccumulator): TargetRate {
  return {
    targets: accumulator.targets,
    opportunities: accumulator.opportunities,
    per100: accumulator.opportunities > 0 ? (accumulator.targets / accumulator.opportunities) * 100 : null,
  };
}

function ratio(women: TargetRate, open: TargetRate): number | null {
  if (women.per100 === null || open.per100 === null || open.per100 === 0) return null;
  return women.per100 / open.per100;
}

/** The midpoint rank among ties, on a 0..100 scale. */
function percentileRanks(values: Array<{ key: string; value: number }>): Map<string, number> {
  const sorted = [...values].sort((a, b) => a.value - b.value || a.key.localeCompare(b.key));
  const ranks = new Map<string, number>();
  for (let index = 0; index < sorted.length; ) {
    let end = index + 1;
    while (end < sorted.length && sorted[end]!.value === sorted[index]!.value) end += 1;
    const rank = ((index + (end - index - 1) / 2 + 0.5) / sorted.length) * 100;
    for (let member = index; member < end; member += 1) {
      ranks.set(sorted[member]!.key, rank);
    }
    index = end;
  }
  return ranks;
}

function bandIndex(percentile: number): SkillBandIndex {
  return Math.min(4, Math.floor(percentile / 20)) as SkillBandIndex;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** The interval containing the middle 95% of a sorted bootstrap sample. */
function interval(values: number[]): [number | null, number | null] {
  if (values.length === 0) return [null, null];
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!;
  return [at(0.025), at(0.975)];
}

/**
 * Every metric reads the same identity resolution, so an alias merged in
 * one place cannot stay separate in another.
 */
function identityGroups(db: Db, identities: PlayerIdentityMap): {
  byPlayerId: Map<number, PlayerIdentityFacts>;
  groups: Map<string, IdentityGroup>;
} {
  const byPlayerId = identityFacts(db, identities);
  const groups = new Map<string, IdentityGroup>();
  for (const identity of byPlayerId.values()) {
    if (identity.division === null) continue;
    let group = groups.get(identity.canonicalKey);
    if (group === undefined) {
      group = {
        canonicalKey: identity.canonicalKey,
        division: identity.division,
        playerIds: [],
        firstGameId: Number.MAX_SAFE_INTEGER,
      };
      groups.set(identity.canonicalKey, group);
    }
    group.playerIds.push(identity.playerId);
  }
  if (groups.size === 0) return { byPlayerId, groups };

  const marks = [...byPlayerId.values()].map(() => "?").join(",");
  const firstRows = db
    .prepare(
      `SELECT a.player_id AS player_id, MIN(p.game_id) AS first_game
       FROM appearances a
       JOIN points p ON p.point_id = a.point_id
       WHERE a.player_id IN (${marks})
       GROUP BY a.player_id`,
    )
    .all(...byPlayerId.keys()) as Array<{ player_id: number; first_game: number }>;
  for (const row of firstRows) {
    const identity = byPlayerId.get(row.player_id);
    if (identity === undefined || identity.division === null) continue;
    const group = groups.get(identity.canonicalKey);
    if (group === undefined) continue;
    group.firstGameId = Math.min(group.firstGameId, row.first_game);
  }
  return { byPlayerId, groups };
}

function activeGroups(
  db: Db,
  leagueId: number,
  facts: ReturnType<typeof identityFacts>,
): Map<string, IdentityGroup> {
  const rows = db
    .prepare(
      `SELECT DISTINCT a.player_id AS player_id
       FROM appearances a
       JOIN points p ON p.point_id = a.point_id
       JOIN games g ON g.game_id = p.game_id
       WHERE g.league_id = ? AND a.line_changed = 0`,
    )
    .all(leagueId) as Array<{ player_id: number }>;
  const active = new Map<string, IdentityGroup>();
  for (const row of rows) {
    const identity = facts.get(row.player_id);
    if (identity === undefined || identity.division === null) continue;
    let group = active.get(identity.canonicalKey);
    if (group === undefined) {
      group = { canonicalKey: identity.canonicalKey, division: identity.division, playerIds: [], firstGameId: 0 };
      active.set(identity.canonicalKey, group);
    }
    group.playerIds.push(row.player_id);
  }
  return active;
}

function careerSalary(
  db: Db,
  facts: ReturnType<typeof identityFacts>,
): Map<string, CareerSalary> {
  const rows = db
    .prepare(
      `SELECT p.player_id AS player_id, COALESCE(b.total, 0) AS total, COALESCE(b.points, 0) AS points
       FROM players p
       LEFT JOIN player_baselines b ON b.player_id = p.player_id AND b.metric = 'salary'`,
    )
    .all() as Array<{ player_id: number; total: number; points: number }>;
  const career = new Map<string, CareerSalary>();
  for (const row of rows) {
    const identity = facts.get(row.player_id);
    if (identity === undefined) continue;
    const current = career.get(identity.canonicalKey) ?? { total: 0, points: 0 };
    current.total += row.total;
    current.points += row.points;
    career.set(identity.canonicalKey, current);
  }
  return career;
}

function salaryPerPoint(career: CareerSalary | undefined): number {
  if (career === undefined || career.points === 0) return 0;
  return career.total / career.points;
}

export type TargetingGrade = {
  /** A+ within parity at or above 1.0; A within parity below it; otherwise by gap band, or n/a. */
  letter: string;
  direction: "parity" | "under" | "over";
  /** |1.0 - ratio| when the grade comes from a real gap, else null. */
  gap: number | null;
};

/**
 * The season's letter grade from the unadjusted Women/Open ratio and its
 * interval (spec 6.7, "Letter grade"). Parity inside the interval is the
 * only grade that may claim chance is an explanation; every other grade
 * measures the raw distance from 1.0.
 */
export function targetingGrade(
  ratio: number | null,
  interval: [number | null, number | null],
): TargetingGrade {
  const [lo, hi] = interval;
  if (ratio === null || lo === null || hi === null) {
    return { letter: "n/a", direction: "parity", gap: null };
  }
  if (lo <= 1.0 && hi >= 1.0) {
    // Parity is the ideal in both directions (spec 6.7): A+ only near-exact.
    const nearParity = Math.round(Math.abs(1.0 - ratio) * 1000) / 1000 <= 0.02;
    return { letter: nearParity ? "A+" : "A", direction: "parity", gap: null };
  }
  const gap = Math.round(Math.abs(1.0 - ratio) * 1000) / 1000;
  const letter =
    gap <= 0.12 ? "B"
    : gap <= 0.15 ? "C"
    : gap <= 0.18 ? "C-"
    : gap <= 0.22 ? "D"
    : gap <= 0.25 ? "D-"
    : "F";
  return { letter, direction: ratio < 1.0 ? "under" : "over", gap };
}

function pseudonymMap(groups: Map<string, IdentityGroup>): Map<string, string> {
  const ordered = [...groups.values()].sort(
    (a, b) => a.firstGameId - b.firstGameId || a.canonicalKey.localeCompare(b.canonicalKey),
  );
  const labels = new Map<string, string>();
  ordered.forEach((group, index) => {
    labels.set(group.canonicalKey, `P${String(index + 1).padStart(3, "0")}`);
  });
  return labels;
}

/** The unadjusted headline over a set of events, without bootstrap intervals. */
function headlineForEvents(
  events: TargetingFacts["events"],
  facts: Map<number, PlayerIdentityFacts>,
): {
  headline: Omit<TargetingHeadline, "openInterval" | "womenInterval" | "ratioInterval">;
} {
  const open = emptyRate();
  const women = emptyRate();
  let expectedWomen = 0;
  let expectedEvents = 0;
  for (const event of events) {
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    if (divisions.length === 0) continue;
    for (const division of divisions) (division === "open" ? open : women).opportunities += 1;
    const receiverDivision = facts.get(event.receiverId)?.division;
    if (receiverDivision !== undefined && receiverDivision !== null) {
      (receiverDivision === "open" ? open : women).targets += 1;
    }
    expectedWomen += divisions.filter((division) => division === "women").length / divisions.length;
    expectedEvents += 1;
  }
  const openRate = rateFrom(open);
  const womenRate = rateFrom(women);
  return {
    headline: {
      open: openRate,
      women: womenRate,
      ratio: ratio(womenRate, openRate),
      expectedWomenShare: expectedEvents > 0 ? expectedWomen / expectedEvents : null,
    },
  };
}

type FlowKey = `${PlayerDivision}->${PlayerDivision}`;

function genderFlowsForEvents(
  events: TargetingFacts["events"],
  facts: Map<number, PlayerIdentityFacts>,
): TargetingSeason["genderFlows"] {
  const keys: FlowKey[] = [
    "open->open",
    "open->women",
    "women->open",
    "women->women",
  ];
  const accumulators = new Map<FlowKey, { targets: number; expected: number; events: number }>(
    keys.map((key) => [key, { targets: 0, expected: 0, events: 0 }]),
  );
  for (const event of events) {
    const thrower = facts.get(event.throwerId)?.division;
    if (thrower === undefined || thrower === null) continue;
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    if (divisions.length === 0) continue;
    for (const receiver of ["open", "women"] as const) {
      const key: FlowKey = `${thrower}->${receiver}`;
      const accumulator = accumulators.get(key)!;
      accumulator.expected += divisions.filter((division) => division === receiver).length / divisions.length;
      if (facts.get(event.receiverId)?.division === receiver) accumulator.targets += 1;
    }
    accumulators.get(`${thrower}->open`)!.events += 1;
    accumulators.get(`${thrower}->women`)!.events += 1;
  }
  return keys.map((key) => {
    const [thrower, receiver] = key.split("->") as [PlayerDivision, PlayerDivision];
    const accumulator = accumulators.get(key)!;
    return {
      thrower,
      receiver,
      targets: accumulator.targets,
      expected: accumulator.expected,
    };
  });
}

function pointTeams(db: Db, leagueId: number): Map<number, { offense: string | null; defense: string | null }> {
  const rows = db
    .prepare(
      `SELECT p.point_id AS point_id, p.offense_team AS offense_team, p.defense_team AS defense_team
       FROM points p
       JOIN games g ON g.game_id = p.game_id
       WHERE g.league_id = ?`,
    )
    .all(leagueId) as Array<{
    point_id: number;
    offense_team: string | null;
    defense_team: string | null;
  }>;
  return new Map(rows.map((row) => [row.point_id, { offense: row.offense_team, defense: row.defense_team }]));
}

function teamBreakdown(
  db: Db,
  leagueId: number,
  events: TargetingFacts["events"],
  facts: Map<number, PlayerIdentityFacts>,
): TargetingSeason["teams"] {
  const teams = pointTeams(db, leagueId);
  const byTeam = new Map<
    string,
    {
      open: RateAccumulator;
      women: RateAccumulator;
      expectedWomen: number;
      expectedEvents: number;
      flows: { openOpen: number; openWomen: number; womenOpen: number; womenWomen: number };
    }
  >();
  for (const event of events) {
    const pointTeam = teams.get(event.pointId);
    const team = event.line === "offense" ? pointTeam?.offense : pointTeam?.defense;
    if (team === undefined || team === null) continue;
    let accumulator = byTeam.get(team);
    if (accumulator === undefined) {
      accumulator = {
        open: emptyRate(),
        women: emptyRate(),
        expectedWomen: 0,
        expectedEvents: 0,
        flows: { openOpen: 0, openWomen: 0, womenOpen: 0, womenWomen: 0 },
      };
      byTeam.set(team, accumulator);
    }
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    const throwerDivision = facts.get(event.throwerId)?.division;
    const receiverDivision = facts.get(event.receiverId)?.division;
    if (throwerDivision !== undefined && throwerDivision !== null
      && receiverDivision !== undefined && receiverDivision !== null) {
      const key = throwerDivision === "open"
        ? (receiverDivision === "open" ? "openOpen" : "openWomen")
        : (receiverDivision === "open" ? "womenOpen" : "womenWomen");
      accumulator.flows[key] += 1;
    }
    if (divisions.length === 0) continue;
    for (const division of divisions) (division === "open" ? accumulator.open : accumulator.women).opportunities += 1;
    if (receiverDivision !== undefined && receiverDivision !== null) {
      (receiverDivision === "open" ? accumulator.open : accumulator.women).targets += 1;
    }
    accumulator.expectedWomen += divisions.filter((division) => division === "women").length / divisions.length;
    accumulator.expectedEvents += 1;
  }
  const intervals = teamBootstrapIntervals(events, teams, facts, leagueId);
  return [...byTeam.entries()]
    .map(([team, accumulator]) => {
      const open = rateFrom(accumulator.open);
      const women = rateFrom(accumulator.women);
      const flows = accumulator.flows;
      return {
        team,
        open,
        women,
        ratio: ratio(women, open),
        expectedWomenShare: accumulator.expectedEvents > 0 ? accumulator.expectedWomen / accumulator.expectedEvents : null,
        genderFlows: flows,
        passes: flows.openOpen + flows.openWomen + flows.womenOpen + flows.womenWomen,
        ratioInterval: intervals.get(team) ?? [null, null],
      };
    })
    .sort((a, b) => a.team.localeCompare(b.team));
}

/**
 * Per-team ratio intervals from the same game-level resampling the season
 * headline uses: same seed, same replicate count.
 */
function teamBootstrapIntervals(
  events: TargetingFacts["events"],
  teams: Map<number, { offense: string | null; defense: string | null }>,
  facts: Map<number, PlayerIdentityFacts>,
  leagueId: number,
): Map<string, [number | null, number | null]> {
  const perGame = new Map<number, Map<string, { open: RateAccumulator; women: RateAccumulator }>>();
  for (const event of events) {
    const pointTeam = teams.get(event.pointId);
    const team = event.line === "offense" ? pointTeam?.offense : pointTeam?.defense;
    if (team === undefined || team === null) continue;
    let game = perGame.get(event.gameId);
    if (game === undefined) {
      game = new Map();
      perGame.set(event.gameId, game);
    }
    let accumulator = game.get(team);
    if (accumulator === undefined) {
      accumulator = { open: emptyRate(), women: emptyRate() };
      game.set(team, accumulator);
    }
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    if (divisions.length === 0) continue;
    for (const division of divisions) (division === "open" ? accumulator.open : accumulator.women).opportunities += 1;
    const receiverDivision = facts.get(event.receiverId)?.division;
    if (receiverDivision !== undefined && receiverDivision !== null) {
      (receiverDivision === "open" ? accumulator.open : accumulator.women).targets += 1;
    }
  }
  const gameIds = [...perGame.keys()];
  if (gameIds.length === 0) return new Map();
  const random = mulberry32(leagueId);
  const samples = new Map<string, number[]>();
  for (let replicate = 0; replicate < BOOTSTRAP_REPLICATES; replicate += 1) {
    const sampled = new Map<string, { open: RateAccumulator; women: RateAccumulator }>();
    for (let index = 0; index < gameIds.length; index += 1) {
      const game = perGame.get(gameIds[Math.floor(random() * gameIds.length)]!)!;
      for (const [team, accumulator] of game) {
        let merged = sampled.get(team);
        if (merged === undefined) {
          merged = { open: emptyRate(), women: emptyRate() };
          sampled.set(team, merged);
        }
        merged.open.targets += accumulator.open.targets;
        merged.open.opportunities += accumulator.open.opportunities;
        merged.women.targets += accumulator.women.targets;
        merged.women.opportunities += accumulator.women.opportunities;
      }
    }
    for (const [team, accumulator] of sampled) {
      const value = ratio(rateFrom(accumulator.women), rateFrom(accumulator.open));
      if (value === null || !Number.isFinite(value)) continue;
      let list = samples.get(team);
      if (list === undefined) {
        list = [];
        samples.set(team, list);
      }
      list.push(value);
    }
  }
  const intervals = new Map<string, [number | null, number | null]>();
  for (const [team, list] of samples) {
    if (list.length === 0) continue;
    intervals.set(team, interval(list));
  }
  return intervals;
}

function playerRows(
  events: TargetingFacts["events"],
  active: Map<string, IdentityGroup>,
  facts: Map<number, PlayerIdentityFacts>,
  labels: Map<string, string>,
  percentiles: Map<string, number>,
): { throwers: ThrowerTargetingRow[]; receivers: ReceiverTargetingRow[] } {
  type ThrowerAccumulator = {
    throws: number;
    womenTargets: number;
    openTargets: number;
    expectedWomen: number;
  };
  const receiverOpportunities = new Map<string, RateAccumulator>();
  const throwers = new Map<string, ThrowerAccumulator>();
  for (const canonicalKey of active.keys()) {
    throwers.set(canonicalKey, { throws: 0, womenTargets: 0, openTargets: 0, expectedWomen: 0 });
    receiverOpportunities.set(canonicalKey, emptyRate());
  }
  for (const event of events) {
    const throwerIdentity = facts.get(event.throwerId);
    if (throwerIdentity !== undefined && throwerIdentity.division !== null) {
      const thrower = throwers.get(throwerIdentity.canonicalKey);
      if (thrower !== undefined) {
        thrower.throws += 1;
        const divisions = event.eligibleIds
          .map((playerId) => facts.get(playerId)?.division)
          .filter((division): division is PlayerDivision => division !== undefined && division !== null);
        if (divisions.length > 0) {
          thrower.expectedWomen += divisions.filter((division) => division === "women").length / divisions.length;
        }
        const receiver = facts.get(event.receiverId);
        if (receiver?.division === "women") thrower.womenTargets += 1;
        if (receiver?.division === "open") thrower.openTargets += 1;
      }
    }
    const receiverIdentity = facts.get(event.receiverId);
    if (receiverIdentity !== undefined && receiverIdentity.division !== null) {
      receiverOpportunities.get(receiverIdentity.canonicalKey)!.targets += 1;
    }
    for (const playerId of event.eligibleIds) {
      const identity = facts.get(playerId);
      if (identity === undefined || identity.division === null) continue;
      receiverOpportunities.get(identity.canonicalKey)!.opportunities += 1;
    }
  }

  const throwerRows: ThrowerTargetingRow[] = [];
  const receiverRows: ReceiverTargetingRow[] = [];
  for (const [canonicalKey, group] of active) {
    const thrower = throwers.get(canonicalKey)!;
    if (thrower.throws > 0) {
      throwerRows.push({
        pseudonym: labels.get(canonicalKey) ?? canonicalKey,
        division: group.division,
        percentile: percentiles.get(canonicalKey) ?? 50,
        throws: thrower.throws,
        womenTargets: thrower.womenTargets,
        openTargets: thrower.openTargets,
        expectedWomenShare: thrower.expectedWomen / thrower.throws,
      });
    }
    const receiver = receiverOpportunities.get(canonicalKey)!;
    if (receiver.opportunities > 0) {
      receiverRows.push({
        pseudonym: labels.get(canonicalKey) ?? canonicalKey,
        division: group.division,
        percentile: percentiles.get(canonicalKey) ?? 50,
        asReceiver: rateFrom(receiver),
      });
    }
  }
  const bySample = (a: { pseudonym: string }, b: { pseudonym: string }): number =>
    a.pseudonym.localeCompare(b.pseudonym);
  throwerRows.sort(bySample);
  receiverRows.sort(bySample);
  return { throwers: throwerRows, receivers: receiverRows };
}

type BandAccumulator = Map<PlayerDivision, Map<SkillBandIndex, RateAccumulator>>;

function bandAccumulator(): BandAccumulator {
  const bands = new Map<PlayerDivision, Map<SkillBandIndex, RateAccumulator>>();
  for (const division of ["open", "women"] as const) {
    bands.set(
      division,
      new Map([0, 1, 2, 3, 4].map((index) => [index as SkillBandIndex, emptyRate()])),
    );
  }
  return bands;
}

function skillBandsForEvents(
  events: TargetingFacts["events"],
  facts: Map<number, PlayerIdentityFacts>,
  percentiles: Map<string, number>,
): { bands: TargetingSeason["skillBands"]; accumulator: BandAccumulator } {
  const bands = bandAccumulator();
  for (const event of events) {
    for (const playerId of event.eligibleIds) {
      const identity = facts.get(playerId);
      if (identity === undefined || identity.division === null) continue;
      const band = bandIndex(percentiles.get(identity.canonicalKey) ?? 50);
      bands.get(identity.division)!.get(band)!.opportunities += 1;
    }
    const receiver = facts.get(event.receiverId);
    if (receiver !== undefined && receiver.division !== null) {
      const band = bandIndex(percentiles.get(receiver.canonicalKey) ?? 50);
      bands.get(receiver.division)!.get(band)!.targets += 1;
    }
  }
  const result = SKILL_BAND_LABELS.map((label, index) => {
    const open = rateFrom(bands.get("open")!.get(index as SkillBandIndex)!);
    const women = rateFrom(bands.get("women")!.get(index as SkillBandIndex)!);
    return { band: label, open, women, ratio: ratio(women, open) };
  });
  return { bands: result, accumulator: bands };
}

/**
 * The skill-adjusted ratio is the opportunity-weighted mean of the five
 * within-division band ratios. It is never the unadjusted ratio restated.
 */
function weightedSkillRatio(bands: BandAccumulator): number | null {
  let weighted = 0;
  let weight = 0;
  for (let index = 0 as SkillBandIndex; index <= 4; index = (index + 1) as SkillBandIndex) {
    const open = bands.get("open")!.get(index)!;
    const women = bands.get("women")!.get(index)!;
    if (open.opportunities === 0 || women.opportunities === 0) continue;
    const bandRatio = (women.targets / women.opportunities) / (open.targets / open.opportunities);
    if (!Number.isFinite(bandRatio)) continue;
    weighted += bandRatio * (open.opportunities + women.opportunities);
    weight += open.opportunities + women.opportunities;
  }
  return weight > 0 ? weighted / weight : null;
}

type GameContribution = {
  open: RateAccumulator;
  women: RateAccumulator;
  expectedWomen: number;
  expectedEvents: number;
  bands: BandAccumulator;
};

function contributionsByGame(
  events: TargetingFacts["events"],
  facts: Map<number, PlayerIdentityFacts>,
  percentiles: Map<string, number>,
): Map<number, GameContribution> {
  const games = new Map<number, GameContribution>();
  const contributionFor = (gameId: number): GameContribution => {
    let contribution = games.get(gameId);
    if (contribution === undefined) {
      contribution = {
        open: emptyRate(),
        women: emptyRate(),
        expectedWomen: 0,
        expectedEvents: 0,
        bands: bandAccumulator(),
      };
      games.set(gameId, contribution);
    }
    return contribution;
  };
  for (const event of events) {
    const contribution = contributionFor(event.gameId);
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    if (divisions.length === 0) continue;
    for (const division of divisions) (division === "open" ? contribution.open : contribution.women).opportunities += 1;
    const receiver = facts.get(event.receiverId);
    if (receiver !== undefined && receiver.division !== null) {
      (receiver.division === "open" ? contribution.open : contribution.women).targets += 1;
      const band = bandIndex(percentiles.get(receiver.canonicalKey) ?? 50);
      contribution.bands.get(receiver.division)!.get(band)!.targets += 1;
    }
    for (const playerId of event.eligibleIds) {
      const identity = facts.get(playerId);
      if (identity === undefined || identity.division === null) continue;
      const band = bandIndex(percentiles.get(identity.canonicalKey) ?? 50);
      contribution.bands.get(identity.division)!.get(band)!.opportunities += 1;
    }
    contribution.expectedWomen += divisions.filter((division) => division === "women").length / divisions.length;
    contribution.expectedEvents += 1;
  }
  return games;
}

function headlineFromContribution(contribution: GameContribution): {
  open: TargetRate;
  women: TargetRate;
  ratio: number | null;
  expectedWomenShare: number | null;
} {
  const open = rateFrom(contribution.open);
  const women = rateFrom(contribution.women);
  return {
    open,
    women,
    ratio: ratio(women, open),
    expectedWomenShare: contribution.expectedEvents > 0 ? contribution.expectedWomen / contribution.expectedEvents : null,
  };
}

function bootstrapIntervals(
  contributions: Map<number, GameContribution>,
  leagueId: number,
): {
  openInterval: TargetingHeadline["openInterval"];
  womenInterval: TargetingHeadline["womenInterval"];
  ratioInterval: TargetingHeadline["ratioInterval"];
  skillRatioInterval: TargetingHeadline["ratioInterval"];
} {
  const gameIds = [...contributions.keys()];
  if (gameIds.length === 0) {
    return {
      openInterval: [null, null],
      womenInterval: [null, null],
      ratioInterval: [null, null],
      skillRatioInterval: [null, null],
    };
  }
  const random = mulberry32(leagueId);
  const openRates: number[] = [];
  const womenRates: number[] = [];
  const ratios: number[] = [];
  const skillRatios: number[] = [];
  for (let replicate = 0; replicate < BOOTSTRAP_REPLICATES; replicate += 1) {
    const sampled: GameContribution = {
      open: emptyRate(),
      women: emptyRate(),
      expectedWomen: 0,
      expectedEvents: 0,
      bands: bandAccumulator(),
    };
    for (let index = 0; index < gameIds.length; index += 1) {
      const contribution = contributions.get(gameIds[Math.floor(random() * gameIds.length)]!)!;
      sampled.open.targets += contribution.open.targets;
      sampled.open.opportunities += contribution.open.opportunities;
      sampled.women.targets += contribution.women.targets;
      sampled.women.opportunities += contribution.women.opportunities;
      sampled.expectedWomen += contribution.expectedWomen;
      sampled.expectedEvents += contribution.expectedEvents;
      for (const [division, bands] of contribution.bands) {
        for (const [band, rate] of bands) {
          const target = sampled.bands.get(division)!.get(band)!;
          target.targets += rate.targets;
          target.opportunities += rate.opportunities;
        }
      }
    }
    const headline = headlineFromContribution(sampled);
    if (headline.open.per100 !== null) openRates.push(headline.open.per100);
    if (headline.women.per100 !== null) womenRates.push(headline.women.per100);
    if (headline.ratio !== null && Number.isFinite(headline.ratio)) ratios.push(headline.ratio);
    const skillRatio = weightedSkillRatio(sampled.bands);
    if (skillRatio !== null && Number.isFinite(skillRatio)) skillRatios.push(skillRatio);
  }
  return {
    openInterval: interval(openRates),
    womenInterval: interval(womenRates),
    ratioInterval: interval(ratios),
    skillRatioInterval: interval(skillRatios),
  };
}

/**
 * Build one league's targeting metrics. `facts` may cover every league;
 * only this league's events are used.
 */
export function buildTargetingSeason(
  db: Db,
  leagueId: number,
  facts: TargetingFacts,
  identities: PlayerIdentityMap,
): TargetingSeason {
  const identityByPlayer = identityFacts(db, identities);
  const allGroups = identityGroups(db, identities).groups;
  const active = activeGroups(db, leagueId, identityByPlayer);
  const labels = pseudonymMap(allGroups);
  const career = careerSalary(db, identityByPlayer);
  const percentileValues = [...active.entries()].map(([canonicalKey, group]) => ({
    key: canonicalKey,
    value: salaryPerPoint(career.get(canonicalKey)),
  }));
  const openValues = percentileValues.filter((entry) => active.get(entry.key)!.division === "open");
  const womenValues = percentileValues.filter((entry) => active.get(entry.key)!.division === "women");
  const percentiles = new Map<string, number>([
    ...percentileRanks(openValues),
    ...percentileRanks(womenValues),
  ]);

  const events = facts.events.filter((event) => event.leagueId === leagueId);
  const unadjustedCore = headlineForEvents(events, identityByPlayer).headline;
  const genderFlows = genderFlowsForEvents(events, identityByPlayer);
  const bands = skillBandsForEvents(events, identityByPlayer, percentiles);
  const contributions = contributionsByGame(events, identityByPlayer, percentiles);
  const intervals = bootstrapIntervals(contributions, leagueId);
  const skillAdjusted: TargetingHeadline = {
    ...unadjustedCore,
    ratio: weightedSkillRatio(bands.accumulator),
    openInterval: intervals.openInterval,
    womenInterval: intervals.womenInterval,
    ratioInterval: intervals.skillRatioInterval,
  };

  const rows = playerRows(events, active, identityByPlayer, labels, percentiles);  return {
    leagueId,
    unadjusted: {
      ...unadjustedCore,
      openInterval: intervals.openInterval,
      womenInterval: intervals.womenInterval,
      ratioInterval: intervals.ratioInterval,
    },
    genderFlows,
    skillAdjusted,
    skillBands: bands.bands,
    teams: teamBreakdown(db, leagueId, events, identityByPlayer),
    throwers: rows.throwers,
    receivers: rows.receivers,
    quality: facts.qualityByLeague.get(leagueId) ?? facts.quality,
  };
}

/** Build every stored league, ascending by league id. */
export function buildTargetingData(db: Db, identities: PlayerIdentityMap): TargetingData {
  const leagueIds = db
    .prepare("SELECT DISTINCT league_id FROM games ORDER BY league_id")
    .all() as Array<{ league_id: number }>;
  const facts = targetFacts(db, identities);
  const seasons = leagueIds.map((row) => buildTargetingSeason(db, row.league_id, facts, identities));
  return { seasons };
}
