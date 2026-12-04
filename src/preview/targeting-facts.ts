import type {
  IdentityStatus,
  PlayerDivision,
  PlayerIdentityMap,
} from "parity-mcp/data/identity";
import type { Db } from "../store/db.js";

/**
 * One recorded pass the store can attribute to a receiver: a completion,
 * or a counted dropped pass. The store holds no raw event stream, so this
 * is the targeting report's data basis; a throwaway has no receiver and is
 * therefore not a recorded target at all.
 */
export type TargetEvent = {
  gameId: number;
  leagueId: number;
  pointId: number;
  eventIndex: number;
  line: "offense" | "defense";
  throwerId: number;
  receiverId: number;
  /**
   * The other players on the thrower's line with `line_changed = 0`,
   * any division: the reputation scatter counts every eligible player,
   * while the gender analyses filter to known divisions.
   */
  eligibleIds: number[];
};

/**
 * The exclusions behind the report's data-quality section. The counts are
 * diagnostics, not a partition: one malformed candidate can fail more than
 * one check.
 */
export type TargetingQuality = {
  completedTargets: number;
  droppedTargets: number;
  changedLineActors: number;
  crossLineActors: number;
  selfPairs: number;
  malformedDropPairs: number;
  noEligibleReceivers: number;
  unresolvedThrowers: number;
  unresolvedReceivers: number;
  /** Distinct overlay identities marked tentative that took part in a target event. */
  tentativeIdentities: number;
};

export type TargetingFacts = {
  events: TargetEvent[];
  /** Store-wide quality, for the top-level method note. */
  quality: TargetingQuality;
  /** The same checks scoped to one league, for each season panel. */
  qualityByLeague: Map<number, TargetingQuality>;
};

type PlayerRow = {
  player_id: number;
  name_key: string;
  division: PlayerDivision | null;
};

/** One store player resolved through the overlay, then the store's division. */
export type PlayerIdentityFacts = {
  playerId: number;
  division: PlayerDivision | null;
  canonicalKey: string;
  /** Present only when the division came from the overlay. */
  status?: IdentityStatus;
};

type AppearanceRow = {
  point_id: number;
  player_id: number;
  line: "offense" | "defense";
  line_changed: number;
};

type Candidate = {
  pointId: number;
  eventIndex: number;
  throwerId: number;
  receiverId: number;
  source: "completed" | "dropped";
};

type PointLine = {
  gameId: number;
  leagueId: number;
  lines: Map<"offense" | "defense", AppearanceRow[]>;
};

const emptyQuality = (): TargetingQuality => ({
  completedTargets: 0,
  droppedTargets: 0,
  changedLineActors: 0,
  crossLineActors: 0,
  selfPairs: 0,
  malformedDropPairs: 0,
  noEligibleReceivers: 0,
  unresolvedThrowers: 0,
  unresolvedReceivers: 0,
  tentativeIdentities: 0,
});

const COMPLETED_TARGET_SQL = `
  SELECT c1.point_id AS point_id, c1.event_index AS event_index,
         c1.player_id AS thrower_id, c2.player_id AS receiver_id
  FROM salary_components c1
  JOIN salary_components c2
    ON c2.point_id = c1.point_id AND c2.event_index = c1.event_index
  JOIN points p ON p.point_id = c1.point_id
  JOIN games g ON g.game_id = p.game_id
  WHERE c1.rule_name = 'COMPLETION' AND c2.rule_name = 'CATCH'
  ORDER BY c1.point_id, c1.event_index
`;

const DROPPED_TARGET_SQL = `
  SELECT c1.point_id AS point_id, c1.event_index AS event_index,
         c1.player_id AS thrower_id, c2.player_id AS receiver_id
  FROM salary_components c1
  JOIN salary_components c2
    ON c2.point_id = c1.point_id AND c2.event_index = c1.event_index + 1
  JOIN points p ON p.point_id = c1.point_id
  JOIN games g ON g.game_id = p.game_id
  WHERE c1.rule_name = 'THREW_DROP' AND c2.rule_name = 'DROP'
    AND c1.event_index IS NOT NULL AND c2.event_index IS NOT NULL
  ORDER BY c1.point_id, c1.event_index
`;

/**
 * Resolve every store player through the overlay first, then the store's
 * own division. Shared with the metrics layer so one report cannot mix two
 * identity rules.
 */
export function identityFacts(db: Db, identities: PlayerIdentityMap): Map<number, PlayerIdentityFacts> {
  const resolved = new Map<number, PlayerIdentityFacts>();
  const players = db
    .prepare("SELECT player_id, name_key, division FROM players ORDER BY player_id")
    .all() as PlayerRow[];
  for (const player of players) {
    const overlay = identities.get(player.name_key);
    resolved.set(player.player_id, {
      playerId: player.player_id,
      division: overlay?.division ?? player.division ?? null,
      canonicalKey: overlay?.canonical ?? player.name_key,
      status: overlay?.status,
    });
  }
  return resolved;
}

/**
 * Extract the store's recorded targets and the eligibility around each one.
 *
 * A dropped pass is counted only when the `THREW_DROP` and the next `DROP`
 * share the same recorded line and no other salary rule sits at the
 * `THREW_DROP` index. That is an approximation from the salary ledger, not
 * a re-derivation of the raw event stream: it excludes the blocked and
 * chained drops whose `THREW_DROP` the engine attributes to the previous
 * event's first actor.
 */
export function targetFacts(db: Db, identities: PlayerIdentityMap): TargetingFacts {
  const qualityByLeague = new Map<number, TargetingQuality>();
  const tentativeKeys = new Map<number, Set<string>>();
  const qualityFor = (leagueId: number): TargetingQuality => {
    let quality = qualityByLeague.get(leagueId);
    if (quality === undefined) {
      quality = emptyQuality();
      qualityByLeague.set(leagueId, quality);
    }
    return quality;
  };
  const tentativeFor = (leagueId: number): Set<string> => {
    let keys = tentativeKeys.get(leagueId);
    if (keys === undefined) {
      keys = new Set();
      tentativeKeys.set(leagueId, keys);
    }
    return keys;
  };
  const identityByPlayer = identityFacts(db, identities);

  const pointLines = new Map<number, PointLine>();
  const appearances = db
    .prepare(
      `SELECT a.point_id AS point_id, a.player_id AS player_id, a.line AS line,
              a.line_changed AS line_changed, p.game_id AS game_id, g.league_id AS league_id
       FROM appearances a
       JOIN points p ON p.point_id = a.point_id
       JOIN games g ON g.game_id = p.game_id
       ORDER BY a.point_id, a.line, a.player_id`,
    )
    .all() as AppearanceRow[];
  for (const row of appearances) {
    let point = pointLines.get(row.point_id);
    if (point === undefined) {
      const game = db
        .prepare("SELECT game_id, league_id FROM games WHERE game_id = (SELECT game_id FROM points WHERE point_id = ?)")
        .get(row.point_id) as { game_id: number; league_id: number } | undefined;
      if (game === undefined) continue;
      point = { gameId: game.game_id, leagueId: game.league_id, lines: new Map() };
      pointLines.set(row.point_id, point);
    }
    const line = point.lines.get(row.line) ?? [];
    line.push(row);
    point.lines.set(row.line, line);
  }

  const events: TargetEvent[] = [];
  type CandidateRow = {
    point_id: number;
    event_index: number;
    thrower_id: number;
    receiver_id: number;
  };

  const toCandidate = (row: CandidateRow, source: Candidate["source"]): Candidate => ({
    pointId: row.point_id,
    eventIndex: row.event_index,
    throwerId: row.thrower_id,
    receiverId: row.receiver_id,
    source,
  });
  const candidates: Candidate[] = [
    ...(db.prepare(COMPLETED_TARGET_SQL).all() as CandidateRow[]).map((row) => toCandidate(row, "completed")),
    ...(db.prepare(DROPPED_TARGET_SQL).all() as CandidateRow[]).map((row) => toCandidate(row, "dropped")),
  ];

  const malformedDrop = db.prepare(
    `SELECT COUNT(*) AS n FROM salary_components
     WHERE point_id = ? AND event_index = ? AND rule_name <> 'THREW_DROP'`,
  );

  for (const candidate of candidates) {
    const point = pointLines.get(candidate.pointId);
    if (point === undefined) continue;
    const quality = qualityFor(point.leagueId);
    const tentative = tentativeFor(point.leagueId);
    const allRows = [...(point.lines.get("offense") ?? []), ...(point.lines.get("defense") ?? [])];
    const byId = new Map(allRows.map((row) => [row.player_id, row]));
    const thrower = byId.get(candidate.throwerId);
    const receiver = byId.get(candidate.receiverId);
    if (thrower === undefined || receiver === undefined) continue;

    const changedActors = (thrower.line_changed === 1 ? 1 : 0) + (receiver.line_changed === 1 ? 1 : 0);
    if (changedActors > 0) {
      quality.changedLineActors += changedActors;
      continue;
    }
    if (thrower.line !== receiver.line) {
      quality.crossLineActors += 1;
      continue;
    }
    if (candidate.throwerId === candidate.receiverId) {
      quality.selfPairs += 1;
      continue;
    }
    if (candidate.source === "dropped") {
      const other = malformedDrop.get(candidate.pointId, candidate.eventIndex) as { n: number };
      if (other.n > 0) {
        quality.malformedDropPairs += 1;
        continue;
      }
    }

    // An unresolved actor no longer removes the event: the catch or drop
    // happened, and the reputation scatter counts it. The counters stay
    // as diagnostics, and the gender analyses skip events with an
    // unknown actor (headline, gender flows, and team breakdowns guard
    // on their own), so the gender numbers are as they always were.
    const throwerIdentity = identityByPlayer.get(candidate.throwerId);
    const receiverIdentity = identityByPlayer.get(candidate.receiverId);
    if (throwerIdentity?.division == null) quality.unresolvedThrowers += 1;
    if (receiverIdentity?.division == null) quality.unresolvedReceivers += 1;
    if (throwerIdentity?.status === "tentative") tentative.add(throwerIdentity.canonicalKey);
    if (receiverIdentity?.status === "tentative") tentative.add(receiverIdentity.canonicalKey);

    const lineRows = point.lines.get(thrower.line) ?? [];
    const eligibleIds: number[] = [];
    for (const row of lineRows) {
      if (row.player_id === candidate.throwerId) continue;
      if (row.line_changed === 1) continue;
      const identity = identityByPlayer.get(row.player_id);
      if (identity === undefined) continue;
      // An identity with no resolved division is still an eligible
      // receiver: the gender analyses filter to known divisions, while
      // the reputation scatter counts every eligible player.
      if (identity.status === "tentative") tentative.add(identity.canonicalKey);
      eligibleIds.push(row.player_id);
    }

    if (eligibleIds.length === 0) {
      quality.noEligibleReceivers += 1;
      continue;
    }

    if (candidate.source === "completed") quality.completedTargets += 1;
    else quality.droppedTargets += 1;
    events.push({
      gameId: point.gameId,
      leagueId: point.leagueId,
      pointId: candidate.pointId,
      eventIndex: candidate.eventIndex,
      line: thrower.line,
      throwerId: candidate.throwerId,
      receiverId: candidate.receiverId,
      eligibleIds,
    });
  }

  const quality = emptyQuality();
  for (const [leagueId, keys] of tentativeKeys) {
    qualityByLeague.get(leagueId)!.tentativeIdentities = keys.size;
  }
  for (const leagueQuality of qualityByLeague.values()) {
    quality.completedTargets += leagueQuality.completedTargets;
    quality.droppedTargets += leagueQuality.droppedTargets;
    quality.changedLineActors += leagueQuality.changedLineActors;
    quality.crossLineActors += leagueQuality.crossLineActors;
    quality.selfPairs += leagueQuality.selfPairs;
    quality.malformedDropPairs += leagueQuality.malformedDropPairs;
    quality.noEligibleReceivers += leagueQuality.noEligibleReceivers;
    quality.unresolvedThrowers += leagueQuality.unresolvedThrowers;
    quality.unresolvedReceivers += leagueQuality.unresolvedReceivers;
  }
  quality.tentativeIdentities = new Set([...tentativeKeys.values()].flatMap((keys) => [...keys])).size;

  return { events, quality, qualityByLeague };
}
