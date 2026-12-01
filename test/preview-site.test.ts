import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DataSource } from "parity-mcp/data/source";
import { upcomingWeek } from "../src/preview/index.js";
import { buildSite } from "../src/preview/site.js";
import { buildFixtureStore, type FixtureGame } from "./fixtures/fixture-store.js";

/**
 * These tests use a fixture store and a roster source that answers from
 * the fixture, never the live API or the growing store, so a week label
 * or a file name pinned here does not move with the season.
 */
const GAMES: FixtureGame[] = [
  {
    league: 7,
    week: 1,
    points: [
      { offense: [{ player: "Ada", rules: [["HOLD", 1000]] }], defense: [] },
    ],
  },
  {
    league: 7,
    week: 2,
    points: [
      { offense: [{ player: "Ada", rules: [["HOLD", 1000]] }], defense: [] },
    ],
  },
  {
    league: 2,
    week: 1,
    points: [
      { offense: [{ player: "Cy", rules: [["HOLD", 1000]] }], defense: [] },
    ],
  },
];

/** A roster source that reports the fixture's people, in two teams. */
function rosterSource(): DataSource {
  const rosters = [
    { id: 1, name: "Team Alpha", players: [{ name: "Ada" }, { name: "Ben" }] },
    { id: 2, name: "Team Beta", players: [{ name: "Cy" }, { name: "Dan" }] },
  ];
  return { getTeamRoster: async () => rosters } as unknown as DataSource;
}

describe("upcomingWeek", () => {
  it("is the week about to happen, one past the last played week", () => {
    const db = buildFixtureStore(GAMES);
    expect(upcomingWeek(db, 7)).toBe(3);
    db.close();
  });

  it("is week 1 for a league that has not played", () => {
    const db = buildFixtureStore(GAMES);
    expect(upcomingWeek(db, 99)).toBe(1);
    db.close();
  });
});

describe("buildSite", () => {
  it("writes the league's page named for the week about to happen", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "site-"));
    try {
      const db = buildFixtureStore(GAMES);
      const result = await buildSite({
        db,
        baseUrl: "http://fixture.test",
        leagueId: 7,
        siteDir: dir,
        source: rosterSource(),
        identities: new Map(),
      });
      expect(result.week).toBe(3);
      expect(result.teamCount).toBe(2);
      const html = await readFile(path.join(dir, "7", "week3.html"), "utf8");
      expect(html).toContain("Parity synergy pre-game analysis: league 7, week 3");
      expect(html).toContain("Team Alpha");
      const targeting = await readFile(result.targetingPath, "utf8");
      expect(targeting).toContain("<title>Parity targeting fairness</title>");
      expect(targeting).toContain("Season 7");
      const landing = await readFile(path.join(dir, "index.html"), "utf8");
      expect(landing).toContain('href="targeting-fairness.html"');
      db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lists every week generated to date on the landing page, newest first", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "site-"));
    try {
      const db = buildFixtureStore(GAMES);
      await buildSite({
        db,
        baseUrl: "http://fixture.test",
        leagueId: 7,
        siteDir: dir,
        source: rosterSource(),
      });
      // One more week is played before the next report.
      db.prepare(
        `INSERT INTO games (game_id, league_id, week, date, home_team, away_team,
           home_score, away_score, salary_rules_version, imported_at, external_id)
         VALUES (99, 7, 3, NULL, 'Home', 'Away', 1, 0, 1, 'fixture', '99')`,
      ).run();
      await buildSite({
        db,
        baseUrl: "http://fixture.test",
        leagueId: 7,
        siteDir: dir,
        source: rosterSource(),
      });
      const landing = await readFile(path.join(dir, "index.html"), "utf8");
      expect(landing).toContain("7/week4.html");
      expect(landing).toContain("7/week3.html");
      // Newest first, so the week someone came for is at the top.
      expect(landing.indexOf("7/week4.html")).toBeLessThan(landing.indexOf("7/week3.html"));
      expect(landing).toMatch(/Week 4/);
      expect(landing).toMatch(/Week 3/);
      db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lists every league that has reports on disk", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "site-"));
    try {
      const db = buildFixtureStore(GAMES);
      await buildSite({
        db,
        baseUrl: "http://fixture.test",
        leagueId: 7,
        siteDir: dir,
        source: rosterSource(),
      });
      await buildSite({
        db,
        baseUrl: "http://fixture.test",
        leagueId: 2,
        siteDir: dir,
        source: rosterSource(),
      });
      const landing = await readFile(path.join(dir, "index.html"), "utf8");
      expect(landing).toContain("League 7");
      expect(landing).toContain("League 2");
      expect(landing).toContain("2/week2.html");
      db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("carries the generation date beside each week link", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "site-"));
    try {
      const db = buildFixtureStore(GAMES);
      await buildSite({
        db,
        baseUrl: "http://fixture.test",
        leagueId: 7,
        siteDir: dir,
        source: rosterSource(),
      });
      const landing = await readFile(path.join(dir, "index.html"), "utf8");
      expect(landing).toMatch(/\d{4}-\d{2}-\d{2}/);
      db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
