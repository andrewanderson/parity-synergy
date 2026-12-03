/** One-off, light: which pseudonym is a player in the targeting report? */
import { normalizePlayerRef } from "parity-mcp/data/normalize";
import { loadPlayerIdentities } from "parity-mcp/data/identity";
import { openExistingDb } from "../src/store/db.js";
import { identityFacts } from "../src/preview/targeting-facts.js";

const name = process.argv[2] ?? "Andrew Anderson";
const key = normalizePlayerRef(name).name.toLowerCase();

const db = openExistingDb();
const identityByPlayer = identityFacts(db, loadPlayerIdentities());

const mine = [...identityByPlayer.entries()].filter(([, identity]) => identity.canonicalKey === key);
if (mine.length === 0) {
  console.log(`"${name}" has no resolved identity in the report`);
} else {
  const playerIds = mine.map(([playerId]) => playerId);
  const marks = playerIds.map(() => "?").join(",");
  const first = db
    .prepare(
      `SELECT MIN(p.game_id) FROM appearances a JOIN points p ON p.point_id = a.point_id
       WHERE a.player_id IN (${marks})`,
    )
    .pluck()
    .get(...playerIds) as number;
  const division = mine[0]![1].division;
  const status = mine[0]![1].status ?? "store";

  // All resolved canonical keys, ordered by first appearance then key.
  const groups = new Map<string, number>();
  const all = db
    .prepare(
      `SELECT p.player_id AS player_id, MIN(p2.game_id) AS first
       FROM players p
       LEFT JOIN appearances a ON a.player_id = p.player_id
       JOIN points p2 ON p2.point_id = a.point_id
       GROUP BY p.player_id`,
    )
    .all() as Array<{ player_id: number; first: number }>;
  for (const row of all) {
    const identity = identityByPlayer.get(row.player_id);
    if (identity === undefined || identity.division === null) continue;
    const existing = groups.get(identity.canonicalKey);
    const firstGame = row.first ?? Number.MAX_SAFE_INTEGER;
    if (existing === undefined || firstGame < existing) groups.set(identity.canonicalKey, firstGame);
  }
  const ordered = [...groups.entries()].sort(
    (a, b) => a[1] - b[1] || a[0].localeCompare(b[0]),
  );
  const index = ordered.findIndex(([canonicalKey]) => canonicalKey === key);
  console.log(`${name} (${division}, ${status}) -> P${String(index + 1).padStart(3, "0")}`);
  console.log(`first appearance game: ${first}`);
}
db.close();
