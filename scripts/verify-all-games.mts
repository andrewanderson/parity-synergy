// Reconciles every game of every v2 league against the live API with the
// current engine rules. The ingest gate does this per game on ingest; this
// script re-checks whole seasons at once, so an engine rule change cannot
// quietly break historical reconciliation.
import { ParityApiSource } from "parity-mcp/data/api";
import { reconcileSalary, reconcilePointStats } from "../src/verify/reconcile.js";
import { assembleFullGame } from "parity-mcp/server";
import { buildPointStats } from "parity-mcp/engine/pointStats";

const LEAGUES = [17, 18, 19, 20, 21, 22, 23, 24, 25];
const source = new ParityApiSource({ baseUrl: "https://parity.kevinhughes27.workers.dev" });

let ok = 0;
let failed = 0;
for (const leagueId of LEAGUES) {
  const games = await source.listGames({ id: leagueId });
  for (const game of games) {
    try {
      const payload = await source.getGame({ id: leagueId }, game.id);
      const full = assembleFullGame(payload);
      const stats = buildPointStats(payload);
      const salary = reconcileSalary(payload, full.salaryLedger);
      const counts = reconcilePointStats(payload, stats);
      if (salary.ok && counts.ok) {
        ok += 1;
      } else {
        failed += 1;
        console.log(`FAIL league ${leagueId} game ${game.id}: ${salary.ok ? "" : salary.reason} ${counts.ok ? "" : counts.reason}`);
      }
    } catch (error) {
      failed += 1;
      console.log(`ERROR league ${leagueId} game ${game.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`league ${leagueId}: done (${games.length} games)`);
}
console.log(`reconciled ${ok} games, ${failed} failures`);
