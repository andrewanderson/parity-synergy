import type { PlayerDivision, PlayerIdentityMap } from "parity-mcp/data/identity";
import type { Db } from "../store/db.js";
import {
  identityFacts,
  targetFacts,
  type PlayerIdentityFacts,
  type TargetingFacts,
} from "./targeting-facts.js";
import { buildTeamNames, type TeamNames } from "./team-names.js";
import { loadTeamIdentities } from "parity-mcp/data/identity";
import { refreshSeasonSkillFromStore } from "./season-skill.js";
import { reputationsForSeason, type ReputationEntry } from "./targeting-reputation.js";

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
};

export type ThrowerTargetingRow = {
  pseudonym: string;
  division: PlayerDivision;
  /** The reputation percentile; null when the player has no rankable history. */
  percentile: number | null;
  throws: number;
  womenTargets: number;
  openTargets: number;
  expectedWomenShare: number | null;
};

export type ReceiverTargetingRow = {
  pseudonym: string;
  division: PlayerDivision;
  /** The reputation percentile; null when the player has no rankable history. */
  percentile: number | null;
  asReceiver: TargetRate;
};

/** One dot on the reputation scatter. `canonicalKey` never reaches the HTML. */
export type ReputationDot = {
  canonicalKey: string;
  pseudonym: string;
  division: PlayerDivision | null;
  /** null rides the no-reputation strip. */
  reputation: number | null;
  perOpp: TargetRate;
  perPointPer100: number | null;
  pointsOnField: number;
};

export type ReputationScatter = {
  /** Ranked players meeting both sample floors, reputation ascending. */
  dots: ReputationDot[];
  /** Active players failing a floor: no rankable reputation or under 20 points on field. */
  strip: ReputationDot[];
  /**
   * The uniform-targeting anchor per rate mode: if every thrower picked
   * uniformly among eligible receivers, every dot would sit here. The
   * overall recorded rate is exactly that expectation, because every
   * target creates one opportunity per other eligible player.
   */
  parity: { opportunities: number | null; points: number | null };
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
  reputationScatter: ReputationScatter;
  /** Active players on the no-reputation strip: the data-quality count. */
  stripPlayers: number;
  teams: Array<{
    team: string;
    open: TargetRate;
    women: TargetRate;
    ratio: number | null;
    expectedWomenShare: number | null;
    genderFlows: { openOpen: number; openWomen: number; womenOpen: number; womenWomen: number };
    /** Each flow's expectation from this team's own eligible-receiver pools. */
    expectedFlows: { openOpen: number; openWomen: number; womenOpen: number; womenWomen: number };
    /** Recorded targets attributed to this team; the sum of genderFlows. */
    passes: number;
  }>;
  /** Raw team names merged into a captain variant within this league. */
  mergedTeamVariants: number;
  throwers: ThrowerTargetingRow[];
  receivers: ReceiverTargetingRow[];
  quality: TargetingFacts["quality"];
};

export type TargetingData = {
  seasons: TargetingSeason[];
};

/** The smallest sample the renderer calls out as thin. */
export const TARGETING_MIN_SAMPLE = 20;

type RateAccumulator = { targets: number; opportunities: number };

type IdentityGroup = {
  canonicalKey: string;
  division: PlayerDivision;
  playerIds: number[];
  firstGameId: number;
};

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

export type TargetingGrade = {
  /** A+ within 5 percent of parity, then A, B, C, D by gap band, or n/a. */
  letter: string;
  direction: "parity" | "under" | "over";
  /** |1.0 - ratio| when the grade comes from a real gap, else null. */
  gap: number | null;
};

/**
 * The season's or team's letter grade from the unadjusted Women/Open ratio
 * alone (spec 6.7, "Letter grade"). The report records the season as played:
 * the measured gap decides the letter, direction-blind.
 */
export function targetingGrade(ratio: number | null): TargetingGrade {
  if (ratio === null) return { letter: "n/a", direction: "parity", gap: null };
  const gap = Math.round(Math.abs(1.0 - ratio) * 1000) / 1000;
  if (gap === 0) return { letter: "A+", direction: "parity", gap: 0 };
  const letter =
    gap <= 0.05 ? "A+"
    : gap <= 0.1 ? "A"
    : gap <= 0.15 ? "B"
    : gap <= 0.2 ? "C"
    : gap <= 0.25 ? "D"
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

/**
 * Stable pseudonyms for identities with no known division.
 *
 * The P-codes above are assigned over division-known identities only,
 * and renumbering them to squeeze unknown-division players in would
 * rewrite every existing page's mapping in one commit. Unknown-division
 * players instead share the same ordering rule (first appearance, then
 * key) in their own `U`-code series, so they join the reputation scatter
 * anonymously without touching a single existing pseudonym.
 */
function unknownPseudonymMap(
  db: Db,
  facts: Map<number, PlayerIdentityFacts>,
  known: Map<string, IdentityGroup>,
): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT a.player_id AS player_id, MIN(p.game_id) AS first_game
       FROM appearances a
       JOIN points p ON p.point_id = a.point_id
       GROUP BY a.player_id`,
    )
    .all() as Array<{ player_id: number; first_game: number }>;
  const firstByCanonical = new Map<string, number>();
  for (const row of rows) {
    const identity = facts.get(row.player_id);
    if (identity === undefined || identity.division !== null) continue;
    if (known.has(identity.canonicalKey)) continue;
    const current = firstByCanonical.get(identity.canonicalKey) ?? Number.MAX_SAFE_INTEGER;
    firstByCanonical.set(identity.canonicalKey, Math.min(current, row.first_game));
  }
  const ordered = [...firstByCanonical.entries()].sort(
    (a, b) => a[1] - b[1] || a[0].localeCompare(b[0]),
  );
  const labels = new Map<string, string>();
  ordered.forEach(([canonicalKey], index) => {
    labels.set(canonicalKey, `U${String(index + 1).padStart(3, "0")}`);
  });
  return labels;
}

/** The unadjusted headline over a set of events. */
function headlineForEvents(
  events: TargetingFacts["events"],
  facts: Map<number, PlayerIdentityFacts>,
): {
  headline: TargetingHeadline;
} {
  const open = emptyRate();
  const women = emptyRate();
  let expectedWomen = 0;
  let expectedEvents = 0;
  for (const event of events) {
    // The gender headline keeps its old semantics: an event whose
    // thrower or receiver has no division is not a gendered target.
    const throwerDivision = facts.get(event.throwerId)?.division;
    const receiverDivision = facts.get(event.receiverId)?.division;
    if (throwerDivision === undefined || throwerDivision === null) continue;
    if (receiverDivision === undefined || receiverDivision === null) continue;
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    if (divisions.length === 0) continue;
    for (const division of divisions) (division === "open" ? open : women).opportunities += 1;
    (receiverDivision === "open" ? open : women).targets += 1;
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
    // Same semantics as the headline: an unknown receiver is not a
    // gendered target, and the event stays out of the expectations.
    const receiverDivision = facts.get(event.receiverId)?.division;
    if (receiverDivision === undefined || receiverDivision === null) continue;
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    if (divisions.length === 0) continue;
    for (const receiver of ["open", "women"] as const) {
      const key: FlowKey = `${thrower}->${receiver}`;
      const accumulator = accumulators.get(key)!;
      accumulator.expected += divisions.filter((division) => division === receiver).length / divisions.length;
      if (receiverDivision === receiver) accumulator.targets += 1;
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

type FlowAccumulator = { openOpen: number; openWomen: number; womenOpen: number; womenWomen: number };

const emptyFlows = (): FlowAccumulator => ({ openOpen: 0, openWomen: 0, womenOpen: 0, womenWomen: 0 });

function teamBreakdown(
  db: Db,
  leagueId: number,
  events: TargetingFacts["events"],
  facts: Map<number, PlayerIdentityFacts>,
  names: TeamNames,
): TargetingSeason["teams"] {
  const teams = pointTeams(db, leagueId);
  const canonicalFor = (raw: string): string =>
    names.canonical.get(leagueId)?.get(raw) ?? raw;
  const byTeam = new Map<
    string,
    {
      open: RateAccumulator;
      women: RateAccumulator;
      expectedWomen: number;
      expectedEvents: number;
      flows: FlowAccumulator;
      expectedFlows: FlowAccumulator;
    }
  >();
  for (const event of events) {
    const pointTeam = teams.get(event.pointId);
    const rawTeam = event.line === "offense" ? pointTeam?.offense : pointTeam?.defense;
    if (rawTeam === undefined || rawTeam === null) continue;
    const team = canonicalFor(rawTeam);
    let accumulator = byTeam.get(team);
    if (accumulator === undefined) {
      accumulator = {
        open: emptyRate(),
        women: emptyRate(),
        expectedWomen: 0,
        expectedEvents: 0,
        flows: emptyFlows(),
        expectedFlows: emptyFlows(),
      };
      byTeam.set(team, accumulator);
    }
    const divisions = event.eligibleIds
      .map((playerId) => facts.get(playerId)?.division)
      .filter((division): division is PlayerDivision => division !== undefined && division !== null);
    const throwerDivision = facts.get(event.throwerId)?.division;
    const receiverDivision = facts.get(event.receiverId)?.division;
    // Same semantics as the headline: an event with an unknown actor is
    // not a gendered target for this team.
    if (throwerDivision === undefined || throwerDivision === null
      || receiverDivision === undefined || receiverDivision === null) continue;
    const key = throwerDivision === "open"
      ? (receiverDivision === "open" ? "openOpen" : "openWomen")
      : (receiverDivision === "open" ? "womenOpen" : "womenWomen");
    accumulator.flows[key] += 1;
    if (divisions.length === 0) continue;
    const expected = accumulator.expectedFlows;
    for (const receiver of ["open", "women"] as const) {
      const share = divisions.filter((division) => division === receiver).length / divisions.length;
      const key = throwerDivision === "open"
        ? (receiver === "open" ? "openOpen" : "openWomen")
        : (receiver === "open" ? "womenOpen" : "womenWomen");
      expected[key] += share;
    }
    for (const division of divisions) (division === "open" ? accumulator.open : accumulator.women).opportunities += 1;
    (receiverDivision === "open" ? accumulator.open : accumulator.women).targets += 1;
    accumulator.expectedWomen += divisions.filter((division) => division === "women").length / divisions.length;
    accumulator.expectedEvents += 1;
  }
  return [...byTeam.entries()]
    .map(([canonicalName, accumulator]) => {
      const open = rateFrom(accumulator.open);
      const women = rateFrom(accumulator.women);
      return {
        team: names.label.get(canonicalName) ?? canonicalName,
        open,
        women,
        ratio: ratio(women, open),
        expectedWomenShare: accumulator.expectedEvents > 0 ? accumulator.expectedWomen / accumulator.expectedEvents : null,
        genderFlows: accumulator.flows,
        expectedFlows: accumulator.expectedFlows,
        passes: accumulator.flows.openOpen + accumulator.flows.openWomen + accumulator.flows.womenOpen + accumulator.flows.womenWomen,
      };
    })
    .sort((a, b) => a.team.localeCompare(b.team));
}

function playerRows(
  events: TargetingFacts["events"],
  active: Map<string, IdentityGroup>,
  facts: Map<number, PlayerIdentityFacts>,
  labels: Map<string, string>,
  reputations: Map<string, ReputationEntry>,
  stripKeys: Set<string> = new Set(),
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
        percentile: stripKeys.has(canonicalKey) ? null : (reputations.get(canonicalKey)?.percentile ?? null),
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
        percentile: stripKeys.has(canonicalKey) ? null : (reputations.get(canonicalKey)?.percentile ?? null),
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

/** Points on the field per canonical identity in one league: every appearance. */
function pointsOnField(
  db: Db,
  leagueId: number,
  facts: Map<number, PlayerIdentityFacts>,
): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT a.player_id AS player_id, COUNT(*) AS points
       FROM appearances a
       JOIN points p ON p.point_id = a.point_id
       JOIN games g ON g.game_id = p.game_id
       WHERE g.league_id = ?
       GROUP BY a.player_id`,
    )
    .all(leagueId) as Array<{ player_id: number; points: number }>;
  const byCanonical = new Map<string, number>();
  for (const row of rows) {
    const identity = facts.get(row.player_id);
    if (identity === undefined) continue;
    byCanonical.set(identity.canonicalKey, (byCanonical.get(identity.canonicalKey) ?? 0) + row.points);
  }
  return byCanonical;
}

/**
 * Every canonical identity active in the league (at least one
 * line_changed = 0 appearance), division or not: the scatter includes
 * unknown-division players, which the thrower/receiver tables cannot.
 */
function activeKeyDivisions(
  db: Db,
  leagueId: number,
  facts: Map<number, PlayerIdentityFacts>,
): Map<string, PlayerDivision | null> {
  const rows = db
    .prepare(
      `SELECT DISTINCT a.player_id AS player_id
       FROM appearances a
       JOIN points p ON p.point_id = a.point_id
       JOIN games g ON g.game_id = p.game_id
       WHERE g.league_id = ? AND a.line_changed = 0`,
    )
    .all(leagueId) as Array<{ player_id: number }>;
  const byCanonical = new Map<string, PlayerDivision | null>();
  for (const row of rows) {
    const identity = facts.get(row.player_id);
    if (identity === undefined) continue;
    if (!byCanonical.has(identity.canonicalKey)) {
      byCanonical.set(identity.canonicalKey, identity.division);
    }
  }
  return byCanonical;
}

/**
 * The reputation scatter for one season: one dot per active identity,
 * split into ranked dots (both sample floors met) and the strip (no
 * rankable reputation, or under 20 points on the field). Ranked dots
 * sort by reputation so the renderer can band them without re-sorting.
 */
function buildReputationScatter(
  events: TargetingFacts["events"],
  activeKeys: Map<string, PlayerDivision | null>,
  facts: Map<number, PlayerIdentityFacts>,
  labels: Map<string, string>,
  reputations: Map<string, ReputationEntry>,
  onField: Map<string, number>,
): { scatter: ReputationScatter; stripCount: number } {
  type Accumulator = { targets: number; opportunities: number };
  const receivers = new Map<string, Accumulator>();
  for (const canonicalKey of activeKeys.keys()) receivers.set(canonicalKey, { targets: 0, opportunities: 0 });
  for (const event of events) {
    const receiverIdentity = facts.get(event.receiverId);
    if (receiverIdentity !== undefined) {
      receivers.get(receiverIdentity.canonicalKey)!.targets += 1;
    }
    for (const playerId of event.eligibleIds) {
      const identity = facts.get(playerId);
      if (identity === undefined) continue;
      receivers.get(identity.canonicalKey)!.opportunities += 1;
    }
  }

  const dots: ReputationDot[] = [];
  const strip: ReputationDot[] = [];
  for (const [canonicalKey, division] of activeKeys) {
    const receiver = receivers.get(canonicalKey)!;
    const points = onField.get(canonicalKey) ?? 0;
    const reputation = reputations.get(canonicalKey)?.percentile ?? null;
    const dot: ReputationDot = {
      canonicalKey,
      pseudonym: labels.get(canonicalKey) ?? canonicalKey,
      division,
      reputation,
      perOpp: rateFrom(receiver),
      perPointPer100: points > 0 ? ((receiver.targets / points) * 100) : null,
      pointsOnField: points,
    };
    if (reputation !== null && points >= TARGETING_MIN_SAMPLE) dots.push(dot);
    else {
      // A strip dot never carries a percentile: the strip's whole point
      // is that the player has nothing comparable to rank, whether the
      // reason is history or this season's floor.
      strip.push({ ...dot, reputation: null });
    }
  }
  dots.sort((a, b) => a.reputation! - b.reputation! || a.canonicalKey.localeCompare(b.canonicalKey));
  strip.sort((a, b) => a.canonicalKey.localeCompare(b.canonicalKey));
  // The uniform-targeting anchor: every recorded target creates one
  // opportunity per other eligible player, so the overall rate is what
  // every dot would carry if pickers chose uniformly. Per point on
  // field, the same expectation over the active players' points.
  const totalOpportunities = [...receivers.values()].reduce((sum, accumulator) => sum + accumulator.opportunities, 0);
  const totalPoints = [...onField.values()].reduce((sum, points) => sum + points, 0);
  const parity = {
    opportunities: totalOpportunities > 0 ? (events.length / totalOpportunities) * 100 : null,
    points: totalPoints > 0 ? (events.length / totalPoints) * 100 : null,
  };
  return { scatter: { dots, strip, parity }, stripCount: strip.length };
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
  teamNames?: TeamNames,
): TargetingSeason {
  const names = teamNames ?? buildTeamNames(db);
  const identityByPlayer = identityFacts(db, identities);
  const allGroups = identityGroups(db, identities).groups;
  const active = activeGroups(db, leagueId, identityByPlayer);
  const labels = new Map<string, string>([
    ...pseudonymMap(allGroups),
    ...unknownPseudonymMap(db, identityByPlayer, allGroups),
  ]);
  const reputations = reputationsForSeason(db, leagueId, identities);

  const events = facts.events.filter((event) => event.leagueId === leagueId);
  const unadjustedCore = headlineForEvents(events, identityByPlayer).headline;
  const genderFlows = genderFlowsForEvents(events, identityByPlayer);

  const scatter = buildReputationScatter(
    events,
    activeKeyDivisions(db, leagueId, identityByPlayer),
    identityByPlayer,
    labels,
    reputations,
    pointsOnField(db, leagueId, identityByPlayer),
  );
  // The tables agree with the strip: a player the chart cannot rank
  // prints "none" in the percentile column too.
  const stripKeys = new Set(scatter.scatter.strip.map((dot) => dot.canonicalKey));
  const rows = playerRows(events, active, identityByPlayer, labels, reputations, stripKeys);
  return {
    leagueId,
    unadjusted: unadjustedCore,
    genderFlows,
    reputationScatter: scatter.scatter,
    stripPlayers: scatter.stripCount,
    teams: teamBreakdown(db, leagueId, events, identityByPlayer, names),
    mergedTeamVariants: names.mergedVariants.get(leagueId) ?? 0,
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
  // The season_skill rows for leagues the store holds are recomputed on
  // every build, so a new ingest feeds the next report's reputations
  // without any separate step. The table is the preview feature's own
  // (like synergy_history), which is the only write the preview makes.
  refreshSeasonSkillFromStore(db);
  const facts = targetFacts(db, identities);
  const teamNames = buildTeamNames(db, loadTeamIdentities());
  const seasons = leagueIds.map((row) => buildTargetingSeason(db, row.league_id, facts, identities, teamNames));
  return { seasons };
}
