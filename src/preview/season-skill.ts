import type { Db } from "../store/db.js";
import { nameKeyFor } from "../query/pairs.js";

/**
 * One stored skill fact: a player's salary per point in one season, keyed
 * by the store's `name_key` so an alias merge at read time covers every
 * season the identity ever played (spec: the reputation scatter design).
 *
 * `source` says where the row came from: `store` rows are recomputed from
 * this store's own tables on every preview run for leagues the store
 * holds, and `api` rows are written once by the pre-17 backfill script
 * from the API's per-season aggregates. The two never mix within a
 * league: the backfill only ever touches leagues the store does not hold.
 */
export type SeasonSkillSource = "store" | "api";

export type SeasonSkillRow = {
  leagueId: number;
  nameKey: string;
  points: number;
  salaryPerPoint: number;
  source: SeasonSkillSource;
};

/**
 * The table's DDL. Created on demand rather than by the store's
 * migration, like `synergy_history`: the table belongs to the preview
 * feature, and the store's schema version covers the ingested game data
 * only (spec 10.6).
 */
const SEASON_SKILL_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS season_skill (
  league_id INTEGER NOT NULL,
  name_key TEXT NOT NULL,
  points INTEGER NOT NULL,
  salary_per_point REAL NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('store','api')),
  PRIMARY KEY (league_id, name_key)
)`;

/** Create the table if it is not there. Safe to call repeatedly. */
export function openSeasonSkillTable(db: Db): void {
  db.exec(SEASON_SKILL_TABLE_SQL);
}

/**
 * Recompute every stored league's rows from this store's own tables and
 * upsert them, replacing whatever was there for those leagues.
 *
 * Grouping is by the stored `name_key`, which the ingest already
 * normalized (lowercased, terminal `(S)` stripped), so a substitute stint
 * recorded under its own player row joins its player here. A league's
 * rows are replaced wholesale, so a re-run converges rather than
 * accumulating.
 */
export function refreshSeasonSkillFromStore(db: Db): void {
  openSeasonSkillTable(db);
  const rows = db
    .prepare(
      `SELECT g.league_id AS league_id, p.name_key AS name_key,
              COUNT(*) AS points, SUM(am.value) AS total
       FROM appearance_metric am
       JOIN appearances a ON a.point_id = am.point_id AND a.player_id = am.player_id
       JOIN points pt ON pt.point_id = a.point_id
       JOIN games g ON g.game_id = pt.game_id
       JOIN players p ON p.player_id = am.player_id
       WHERE am.metric = 'salary'
       GROUP BY g.league_id, p.name_key`,
    )
    .all() as Array<{ league_id: number; name_key: string; points: number; total: number }>;
  const upsert = db.prepare(
    `INSERT OR REPLACE INTO season_skill (league_id, name_key, points, salary_per_point, source)
     VALUES (?, ?, ?, ?, 'store')`,
  );
  const write = db.transaction(() => {
    for (const row of rows) {
      upsert.run(row.league_id, row.name_key, row.points, row.total / row.points);
    }
  });
  write();
}

/** Every stored row, ascending by league then key. */
export function loadSeasonSkill(db: Db): SeasonSkillRow[] {
  openSeasonSkillTable(db);
  const rows = db
    .prepare(
      `SELECT league_id, name_key, points, salary_per_point, source
       FROM season_skill ORDER BY league_id, name_key`,
    )
    .all() as Array<{
    league_id: number;
    name_key: string;
    points: number;
    salary_per_point: number;
    source: string;
  }>;
  return rows.map((row) => ({
    leagueId: row.league_id,
    nameKey: row.name_key,
    points: row.points,
    salaryPerPoint: row.salary_per_point,
    source: row.source as SeasonSkillSource,
  }));
}

/**
 * One parsed row from the API's `GET /api/<id>/stats` payload: the
 * `stats` object keyed by display name, per player `points_played` and
 * `salary_per_point`.
 *
 * The API reports a substitute stint as its own entry with a terminal
 * `(S)` on the name, and case-variant spellings of the same name appear
 * as separate keys, so merging runs each name through the same
 * normalization the ingest uses and re-averages the salary per point
 * weighted by points. The API's `pay` field is deliberately ignored: it
 * does not reconcile with `salary_per_point * points_played` (ratios
 * differ per player), so only the per-point field is trusted.
 */
export function parseApiSeasonStats(raw: unknown): Array<{ nameKey: string; points: number; salaryPerPoint: number }> {
  if (typeof raw !== "object" || raw === null) return [];
  type ApiStat = { points_played?: number; salary_per_point?: number };
  type ApiStats = Record<string, ApiStat>;
  const stats = raw as ApiStats;
  type Accumulator = { points: number; weighted: number };
  const merged = new Map<string, Accumulator>();
  for (const [name, stat] of Object.entries(stats)) {
    const points = stat?.points_played ?? 0;
    const perPoint = stat?.salary_per_point ?? 0;
    const key = nameKeyFor(name);
    const current = merged.get(key) ?? { points: 0, weighted: 0 };
    current.points += points;
    current.weighted += perPoint * points;
    merged.set(key, current);
  }
  return [...merged.entries()]
    .map(([nameKey, { points, weighted }]) => ({
      nameKey,
      points,
      salaryPerPoint: points > 0 ? weighted / points : 0,
    }))
    .sort((a, b) => a.nameKey.localeCompare(b.nameKey));
}

/**
 * Write one parsed season's rows into the table, tagged `api`. Used by
 * the pre-17 backfill script; REPLACE keeps a re-run idempotent.
 */
export function storeApiSeasonSkill(
  db: Db,
  leagueId: number,
  rows: Array<{ nameKey: string; points: number; salaryPerPoint: number }>,
): void {
  openSeasonSkillTable(db);
  const upsert = db.prepare(
    `INSERT OR REPLACE INTO season_skill (league_id, name_key, points, salary_per_point, source)
     VALUES (?, ?, ?, ?, 'api')`,
  );
  const write = db.transaction(() => {
    for (const row of rows) {
      upsert.run(leagueId, row.nameKey, row.points, row.salaryPerPoint);
    }
  });
  write();
}
