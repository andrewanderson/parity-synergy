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
  const denominatorOf = (dot: (typeof dots)[number]) =>
    mode === "per 100 opportunities" ? dot.perOpp.opportunities : dot.pointsOnField;
  console.log(`\n${mode}:`);
  for (const division of ["open", "women"] as const) {
    const members = dots.filter((dot) => dot.division === division);
    const overallRate =
      (members.reduce((sum, dot) => sum + dot.perOpp.targets, 0) /
        members.reduce((sum, dot) => sum + denominatorOf(dot), 0)) * 100;
    console.log(`  ${division} (${members.length} dots, overall ${overallRate.toFixed(1)}):`);
    for (let band = 0; band < 5; band += 1) {
      const lower = band * 20;
      const upper = (band + 1) * 20;
      const inBand = members.filter(
        (dot) => dot.reputation !== null && dot.reputation >= lower && (band === 4 ? dot.reputation <= upper : dot.reputation < upper),
      );
      const targets = inBand.reduce((sum, dot) => sum + dot.perOpp.targets, 0);
      const denominator = inBand.reduce((sum, dot) => sum + denominatorOf(dot), 0);
      const rate = denominator > 0 ? (targets / denominator) * 100 : Number.NaN;
      console.log(
        `    band ${band} (${lower}-${upper}): ${inBand.length} dots, rate ${rate.toFixed(1)} (${targets} targets / ${denominator})`,
      );
    }
  }
  const rates = dots.map((dot) =>
    mode === "per 100 opportunities" ? dot.perOpp.per100 : dot.perPointPer100,
  );
  const pairs = dots.map((dot, i) => [dot.reputation!, rates[i]!] as const).filter(([, y]) => y !== null);
  const r = pearson(pairs.map(([x]) => x), pairs.map(([, y]) => y));
  const parity = season.reputationScatter.parity;
  console.log(
    `  Pearson r over ${pairs.length} dots: ${r.toFixed(3)}` +
      `; uniform-targeting line at ${(mode === "per 100 opportunities" ? parity.opportunities : parity.points)?.toFixed(1)}`,
  );
}

db.close();
