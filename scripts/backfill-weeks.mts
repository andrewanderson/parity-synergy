import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDb, type Db } from "../src/store/db.js";
import { rosterFromSignature } from "../src/preview/history-table.js";
import { buildSite } from "../src/preview/site.js";
import type { DataSource } from "parity-mcp/data/source";

/**
 * Regenerate the season's earliest reports into the site archive, as the
 * data stood at the time.
 *
 * For each target week the store is copied, the league's games after
 * that week are removed with every row that hangs off their points, the
 * history is cut back to what a report of that week could see, and the
 * rosters are taken from the report that was recorded at that game mark
 * rather than from the live API, whose rosters have moved since.
 */

/** The game mark each historical report was recorded at. */
const TARGETS = [
  { week: 1, highWater: 1017 },
  { week: 2, highWater: 1021 },
];

const db = openDb();
const dir = await mkdtemp(path.join(tmpdir(), "backfill-"));

for (const target of TARGETS) {
  const tempPath = path.join(dir, `week${target.week}.db`);
  db.exec(`VACUUM INTO '${tempPath.replace(/\\/g, "/")}'`);
  const temp = new Database(tempPath);

  // The target week is the one about to happen: the games of that week
  // and later have not been played yet, so they leave the store, with
  // every row hanging off their points.
  const doomed = temp
    .prepare("SELECT game_id FROM games WHERE league_id = 25 AND week >= ?")
    .all(target.week)
    .map((row) => row.game_id);
  // The rosters are read before anything is wiped: the recorded entries
  // at the target game mark are the report's own roster snapshot.
  const source = rosterSource(temp, target.highWater);

  if (doomed.length > 0) {
    const marks = doomed.map(() => "?").join(",");
    const doomedPoints = temp
      .prepare(`SELECT point_id FROM points WHERE game_id IN (${marks})`)
      .all(...doomed)
      .map((row) => row.point_id);
    const pointMarks = doomedPoints.map(() => "?").join(",");
    const wipe = temp.transaction(() => {
      temp.prepare(`DELETE FROM salary_components WHERE point_id IN (${pointMarks})`).run(...doomedPoints);
      temp.prepare(`DELETE FROM opponent_weight WHERE point_id IN (${pointMarks})`).run(...doomedPoints);
      temp.prepare(`DELETE FROM salary_rule WHERE point_id IN (${pointMarks})`).run(...doomedPoints);
      temp.prepare(`DELETE FROM appearance_metric WHERE point_id IN (${pointMarks})`).run(...doomedPoints);
      temp.prepare(`DELETE FROM appearances WHERE point_id IN (${pointMarks})`).run(...doomedPoints);
      temp.prepare(`DELETE FROM points WHERE game_id IN (${marks})`).run(...doomed);
      temp.prepare(`DELETE FROM games WHERE game_id IN (${marks})`).run(...doomed);
      // The history keeps only what existed before this report was made:
      // its own rows at the target mark are written by the build, not
      // inherited from the future. The season's first report stands
      // alone, with nothing before it at all.
      temp
        .prepare("DELETE FROM synergy_history WHERE league_id = 25 AND game_high_water >= ?")
        .run(target.highWater);
      if (target.week === 1) {
        temp.prepare("DELETE FROM synergy_history WHERE league_id = 25").run();
      }
    });
    wipe();
  }

  const result = await buildSite({
    db: temp as unknown as Db,
    baseUrl: "unused: the roster source is injected",
    leagueId: 25,
    siteDir: "site",
    source,
  });
  console.log(
    `week ${target.week}: wrote ${result.weekPagePath} (${result.byteLength} bytes), recorded=${result.recorded}`,
  );
  temp.close();
}

db.close();
await rm(dir, { recursive: true, force: true });

/**
 * The roster source as the historical report saw it: the recorded
 * entries at the target game mark, decoded through the players table.
 */
function rosterSource(db: import("better-sqlite3").Database, highWater: number): DataSource {
  const rows = db
    .prepare(
      `SELECT team_name, roster_signature FROM synergy_history
       WHERE league_id = 25 AND measure = 'salary' AND game_high_water = ?
       ORDER BY id`,
    )
    .all(highWater) as { team_name: string; roster_signature: string }[];
  const latest = new Map<string, string>();
  for (const row of rows) latest.set(row.team_name, row.roster_signature);
  const rosters = [...latest.entries()].map(([name, signature], index) => ({
    id: index + 1,
    name,
    players: rosterFromSignature(db as unknown as Db, signature).map((player) => ({
      name: player.name ?? player.key,
    })),
  }));
  return { getTeamRoster: async () => rosters } as unknown as DataSource;
}
