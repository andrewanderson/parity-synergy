/** One-off: which T-code is a captain's team in the targeting report? */
import { openExistingDb } from "../src/store/db.js";
import { buildTeamNames, teamCaptain } from "../src/preview/team-names.js";
import { loadTeamIdentities } from "parity-mcp/data/identity";

const wanted = process.argv[2]?.trim().toLowerCase();

const db = openExistingDb();
const names = buildTeamNames(db, loadTeamIdentities());

// The leagues each canonical team appears in, through every raw variant.
const rows = db
  .prepare(
    `SELECT g.league_id AS league, p.offense_team AS name
     FROM points p JOIN games g ON g.game_id = p.game_id
     UNION
     SELECT g.league_id, p.defense_team
     FROM points p JOIN games g ON g.game_id = p.game_id`,
  )
  .all() as Array<{ league: number; name: string | null }>;
const leagues = new Map<string, Set<number>>();
for (const row of rows) {
  if (row.name === null) continue;
  const canonical = names.canonical.get(row.league)?.get(row.name) ?? row.name;
  const set = leagues.get(canonical) ?? new Set<number>();
  set.add(row.league);
  leagues.set(canonical, set);
}

const print = (canonical: string): void => {
  const captain = teamCaptain(canonical) ?? "(no captain in name)";
  const seasonList = [...(leagues.get(canonical) ?? [])].sort((a, b) => a - b).join(", ");
  console.log(`${names.label.get(canonical)}  ${canonical}  captain ${captain}  leagues ${seasonList}`);
};

const all = [...names.label.keys()].sort((a, b) => names.label.get(a)!.localeCompare(names.label.get(b)!));
if (wanted === undefined) {
  for (const canonical of all) print(canonical);
} else {
  const matches = all.filter((canonical) => teamCaptain(canonical)?.toLowerCase() === wanted);
  if (matches.length === 0) {
    console.log(`no team whose captain is "${wanted}"`);
  } else {
    for (const canonical of matches) print(canonical);
  }
}
db.close();
