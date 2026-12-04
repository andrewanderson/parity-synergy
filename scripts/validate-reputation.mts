import { openExistingDb } from "../src/store/db.js";
import {
  openSeasonSkillTable,
  refreshSeasonSkillFromStore,
} from "../src/preview/season-skill.js";
import { buildTargetingData } from "../src/preview/targeting-metrics.js";
import { loadPlayerIdentities } from "parity-mcp/data/identity";

/**
 * Validation gate for the shipped reputation measure (plan Task 6).
 *
 * Prints, for the newest stored league, the five reputation-quintile
 * combined target rates in both denominators and the Pearson r between
 * reputation percentile and each rate, computed from the exact dots the
 * report ships (strip excluded). No assertion is hard-coded: the human
 * reads the numbers against the career-to-date reference
 * (quintiles 51.5..77.4 per 100 points, r = 0.578).
 */

const db = openExistingDb();
openSeasonSkillTable(db);
refreshSeasonSkillFromStore(db);

const data = buildTargetingData(db, loadPlayerIdentities());
const season = data.seasons[data.seasons.length - 1]!;
const dots = season.reputationScatter.dots;
console.log(`league ${season.leagueId}: ${dots.length} ranked dots, ${season.stripPlayers} on the strip`);

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 2) return Number.NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  return sxy / Math.sqrt(sxx * syy);
}

for (const mode of ["per 100 opportunities", "per 100 points on field"] as const) {
  const bands: Array<{ rate: number; targets: number; denominator: number }> = [];
  for (let band = 0; band < 5; band += 1) {
    const members = dots.slice(
      Math.floor((band * dots.length) / 5),
      Math.floor(((band + 1) * dots.length) / 5),
    );
    const targets = members.reduce((sum, dot) => sum + dot.perOpp.targets, 0);
    const denominator = members.reduce(
      (sum, dot) => sum + (mode === "per 100 opportunities" ? dot.perOpp.opportunities : dot.pointsOnField),
      0,
    );
    bands.push({ rate: denominator > 0 ? (targets / denominator) * 100 : Number.NaN, targets, denominator });
  }
  const rates = dots.map((dot) =>
    mode === "per 100 opportunities" ? dot.perOpp.per100 : dot.perPointPer100,
  );
  const pairs = dots.map((dot, i) => [dot.reputation!, rates[i]!] as const).filter(([, y]) => y !== null);
  const r = pearson(pairs.map(([x]) => x), pairs.map(([, y]) => y));
  console.log(`\n${mode}:`);
  bands.forEach((band, index) => {
    console.log(
      `  band ${index}: rate ${band.rate.toFixed(1)} (${band.targets} targets / ${band.denominator})`,
    );
  });
  console.log(`  Pearson r over ${pairs.length} dots: ${r.toFixed(3)}`);
}

db.close();
