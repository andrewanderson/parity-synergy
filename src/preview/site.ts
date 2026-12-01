import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PlayerIdentityMap } from "parity-mcp/data/identity";
import { loadPlayerIdentities } from "parity-mcp/data/identity";
import { buildReport } from "./index.js";
import type { DataSource } from "parity-mcp/data/source";
import type { Db } from "../store/db.js";
import { buildTargetingData } from "./targeting-metrics.js";
import { renderTargetingPage } from "./targeting-render.js";

/**
 * Build the report and write it into the site: the league's page under
 * its own folder, and the landing page regenerated over every report on
 * disk.
 *
 * The page is named for the week about to happen, because the report is
 * shared pre-game. Running again in the same week overwrites that week's
 * page with fresher data; earlier weeks' pages are never touched, so the
 * folder is the archive of every report generated to date.
 */
export async function buildSite(options: {
  db: Db;
  baseUrl: string;
  leagueId: number;
  siteDir: string;
  /** A roster source the caller supplies; the live API when absent. */
  source?: DataSource;
  /** The identity overlay; the shared parity-data file when absent. */
  identities?: PlayerIdentityMap;
}): Promise<{
  weekPagePath: string;
  landingPath: string;
  targetingPath: string;
  week: number;
  teamCount: number;
  byteLength: number;
  targetingByteLength: number;
  recorded: "season_opening" | "ingest" | "unchanged";
}> {
  const report = await buildReport(options);
  const leagueDir = path.join(options.siteDir, String(options.leagueId));
  await mkdir(leagueDir, { recursive: true });
  const weekPagePath = path.join(leagueDir, `week${report.week}.html`);
  await writeFile(weekPagePath, report.html, "utf8");

  const identities = options.identities ?? loadPlayerIdentities();
  const targetingHtml = renderTargetingPage({
    ...buildTargetingData(options.db, identities),
    generatedAt: new Date().toISOString(),
  });
  const targetingPath = path.join(options.siteDir, "targeting-fairness.html");
  await writeFile(targetingPath, targetingHtml, "utf8");

  const landingPath = path.join(options.siteDir, "index.html");
  await writeFile(landingPath, await landingPage(options.siteDir), "utf8");

  return {
    weekPagePath,
    landingPath,
    targetingPath,
    week: report.week,
    teamCount: report.teamCount,
    byteLength: Buffer.byteLength(report.html, "utf8"),
    targetingByteLength: Buffer.byteLength(targetingHtml, "utf8"),
    recorded: report.recorded,
  };
}

/** One week's report as it sits on disk. */
type SiteWeek = { week: number; file: string; generatedAt: string };

/** One league's reports as they sit on disk. */
type SiteLeague = { leagueId: number; weeks: SiteWeek[] };

/**
 * Every report the site folder holds, oldest league first, newest week
 * first.
 *
 * The landing page is read off the disk rather than out of the store, so
 * it lists exactly what a visitor can open, including pages this run did
 * not generate. Only league folders whose names are numbers are read;
 * anything else in the folder is not the site's business.
 */
async function scanSite(siteDir: string): Promise<SiteLeague[]> {
  let dirents: import("node:fs").Dirent[];
  try {
    dirents = await readdir(siteDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const leagueDirs = dirents
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => Number(entry.name))
    .sort((a, b) => a - b);
  const leagues: SiteLeague[] = [];
  for (const leagueId of leagueDirs) {
    const files = (await readdir(path.join(siteDir, String(leagueId)))).filter((file) =>
      /^week\d+\.html$/.test(file),
    );
    const weeks: SiteWeek[] = [];
    for (const file of files) {
      const week = Number(/^week(\d+)\.html$/.exec(file)![1]!);
      const mtime = await stat(path.join(siteDir, String(leagueId), file));
      weeks.push({ week, file, generatedAt: dateOnly(mtime.mtime) });
    }
    weeks.sort((a, b) => b.week - a.week);
    leagues.push({ leagueId, weeks });
  }
  return leagues;
}

/** A date as YYYY-MM-DD, in the reader's own zone. */
function dateOnly(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The landing page: pick a league, then a week. */
async function landingPage(siteDir: string): Promise<string> {
  const leagues = await scanSite(siteDir);
  const sections = leagues
    .map((league) => {
      const links = league.weeks
        .map(
          (week) =>
            `<li><a href="${league.leagueId}/${week.file}">Week ${week.week}</a>
             <span class="date">${week.generatedAt}</span></li>`,
        )
        .join("\n");
      return `<section>
  <h2>League ${league.leagueId}</h2>
  <ul>${links}</ul>
</section>`;
    })
    .join("\n");
  const body =
    leagues.length === 0
      ? `<p class="muted">No reports yet.</p>`
      : sections;
  const feature = `<p class="feature"><a href="targeting-fairness.html">Targeting fairness</a>
   <span class="date">Open and Women target rates by season</span></p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Parity synergy reports</title>
<style>
body {
  margin: 0;
  padding: 24px 20px 56px;
  background: #f6f6f3;
  color: #1b1b1a;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  line-height: 1.45;
}
.wrap { max-width: 640px; margin: 0 auto; }
h1 { font-size: 24px; margin: 0 0 4px; }
h2 { font-size: 17px; margin: 28px 0 6px; padding-top: 12px; border-top: 2px solid #1b1b1a; }
.muted { color: #5d5d59; }
ul { list-style: none; margin: 6px 0; padding: 0; }
li { margin: 4px 0; }
.date { color: #5d5d59; font-size: 13px; margin-left: 8px; }
.feature { border: 1px solid #1b1b1a; border-radius: 8px; padding: 10px 12px; background: #ffffff; }
</style>
</head>
<body>
<div class="wrap">
<h1>Parity synergy reports</h1>
<p class="muted">Pick a league, then a week. Each page is the pre-game analysis as it stood
when it was generated.</p>
${feature}
${body}
</div>
</body>
</html>
`;

}
