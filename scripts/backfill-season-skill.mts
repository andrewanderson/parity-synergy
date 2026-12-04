import { openExistingDb } from "../src/store/db.js";
import { resolveDbPath } from "../src/paths.js";
import {
  openSeasonSkillTable,
  parseApiSeasonStats,
  storeApiSeasonSkill,
} from "../src/preview/season-skill.js";

/**
 * One-time backfill of `season_skill` for the leagues this store does not
 * hold (the registry's leagues 1-16 by default): fetch each season's
 * aggregate stats from the API's `/api/<id>/stats`, parse them through the
 * same merge the ingest uses, and write them tagged `source = 'api'`.
 *
 * The API's `pay` field is ignored on purpose: it does not reconcile with
 * `salary_per_point * points_played`, so only the per-point field is
 * trusted. REPLACE keeps a re-run idempotent.
 *
 * Flags: `--db <path>` (default: the standard store), `--base-url <url>`
 * (default: the live worker), `--leagues 1-16` or a comma list.
 */

const DEFAULT_BASE_URL = "https://parity.kevinhughes27.workers.dev";
const DEFAULT_LEAGUES = "1-16";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function parseLeagues(spec: string): number[] {
  const ids: number[] = [];
  for (const part of spec.split(",")) {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range !== null) {
      for (let id = Number(range[1]); id <= Number(range[2]); id += 1) ids.push(id);
    } else if (/^\d+$/.test(part)) {
      ids.push(Number(part));
    } else {
      throw new Error(`bad --leagues entry: ${part}`);
    }
  }
  return ids;
}

const dbPath = resolveDbPath(argValue("--db"));
const baseUrl = argValue("--base-url") ?? DEFAULT_BASE_URL;
const leagues = parseLeagues(argValue("--leagues") ?? DEFAULT_LEAGUES);

const db = openExistingDb(dbPath);
openSeasonSkillTable(db);

let failed = 0;
for (const leagueId of leagues) {
  try {
    const response = await fetch(`${baseUrl}/api/${leagueId}/stats`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const stats = typeof payload === "object" && payload !== null ? (payload as { stats?: unknown }).stats : undefined;
    if (typeof stats !== "object" || stats === null || Array.isArray(stats)) {
      throw new Error("payload has no stats object");
    }
    const rows = parseApiSeasonStats(stats);
    storeApiSeasonSkill(db, leagueId, rows);
    console.log(`league ${leagueId}: ${rows.length} players`);
  } catch (error) {
    failed += 1;
    console.log(`league ${leagueId}: FAILED ${error instanceof Error ? error.message : String(error)}`);
  }
}

db.close();
process.exitCode = failed > 0 ? 1 : 0;
