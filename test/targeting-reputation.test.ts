import { describe, expect, it } from "vitest";
import type { PlayerIdentityMap } from "parity-mcp/data/identity";
import { openDb, type Db } from "../src/store/db.js";
import { openSeasonSkillTable } from "../src/preview/season-skill.js";
import { reputationsForSeason } from "../src/preview/targeting-reputation.js";

/** Seed rows directly: the measure reads the table, not how it got there. */
function seed(db: Db, rows: Array<[league: number, key: string, points: number, perPoint: number]>): void {
  openSeasonSkillTable(db);
  const insert = db.prepare(
    "INSERT INTO season_skill (league_id, name_key, points, salary_per_point, source) VALUES (?, ?, ?, ?, 'store')",
  );
  for (const [league, key, points, perPoint] of rows) insert.run(league, key, points, perPoint);
}

/**
 * The measure ranks within a division, so every key needs one: these
 * unit tests put their keys in the open pool unless a test builds a
 * mixed overlay itself.
 */
function openOverlay(keys: string[]): PlayerIdentityMap {
  return new Map(
    keys.map((key) => [key, { canonical: key, division: "open" as const, status: "confirmed" as const }]),
  );
}

describe("reputationsForSeason", () => {
  it("weights the three window seasons 1/6, 2/6, 3/6, oldest to newest", () => {
    const db = openDb(":memory:");
    seed(db, [
      // Player H is ranked above L in every season they share.
      // League 22: two players -> percentiles 25 (L) and 75 (H).
      [22, "high", 100, 5000],
      [22, "low", 100, 1000],
      // League 23: three players -> H is the middle, 50.
      [23, "high", 100, 2000],
      [23, "low", 100, 1000],
      [23, "mid", 100, 3000],
      // League 24: two players -> H 75.
      [24, "high", 100, 4000],
      [24, "low", 100, 1000],
      // League 20: outside the window for season 25.
      [20, "high", 100, 9000],
    ]);
    const map = reputationsForSeason(db, 25, openOverlay(["high", "low", "mid"]));
    // H: (1/6)*75 + (2/6)*50 + (3/6)*75 = 66.666...
    expect(map.get("high")).toMatchObject({ seasons: 3, points: 300 });
    expect(map.get("high")!.percentile).toBeCloseTo((75 + 2 * 50 + 3 * 75) / 6, 6);
    // L is in all three windows too.
    expect(map.get("low")).toMatchObject({ seasons: 3, points: 300 });
  });

  it("ignores seasons four or more back entirely (hard window)", () => {
    const db = openDb(":memory:");
    seed(db, [
      // Only history is league 20: outside the window for season 25.
      [20, "old", 300, 5000],
      [20, "peer", 300, 1000],
      // Someone inside the window keeps the league populated.
      [24, "old", 100, 4000],
      [24, "peer", 100, 1000],
    ]);
    const map = reputationsForSeason(db, 25, openOverlay(["old", "peer"]));
    expect(map.has("old")).toBe(true);
    // Their reputation is the league-24 percentile only, 75, unweighted by 20.
    expect(map.get("old")!.percentile).toBeCloseTo(75, 6);
    expect(map.get("old")!.seasons).toBe(1);
  });

  it("requires at least 20 window points", () => {
    const db = openDb(":memory:");
    seed(db, [
      [24, "thin", 19, 5000],
      [24, "peer", 100, 1000],
      [24, "exact", 20, 3000],
    ]);
    const map = reputationsForSeason(db, 25, openOverlay(["thin", "peer", "exact"]));
    expect(map.has("thin")).toBe(false);
    expect(map.has("exact")).toBe(true);
    expect(map.has("peer")).toBe(true);
  });

  it("merges raw keys through the overlay canonical", () => {
    const db = openDb(":memory:");
    seed(db, [
      [23, "sashi", 50, 4000],
      [24, "kashi", 50, 5000],
      [23, "peer", 100, 1000],
      [24, "peer", 100, 1000],
    ]);
    const overlay: PlayerIdentityMap = new Map([
      ["sashi", { canonical: "kashi", division: "open", status: "confirmed" }],
      ["kashi", { canonical: "kashi", division: "open", status: "confirmed" }],
      ["peer", { canonical: "peer", division: "open", status: "confirmed" }],
    ]);
    const map = reputationsForSeason(db, 25, overlay);
    expect(map.has("sashi")).toBe(false);
    const entry = map.get("kashi")!;
    expect(entry.seasons).toBe(2);
    expect(entry.points).toBe(100);
    // League 23: kashi + peer -> kashi 75; league 24: same -> 75.
    expect(entry.percentile).toBeCloseTo(75, 6);
  });

  it("weights by calendar season, not by seasons present (a skipped window season keeps its weight)", () => {
    const db = openDb(":memory:");
    seed(db, [
      // League 24 (N-1) and league 22 (N-3); the player sat out 23.
      // League 22: two players -> percentiles 25 (skippy) and 75 (peer).
      [22, "skippy", 100, 1000],
      [22, "peer22", 100, 5000],
      // League 24: two players -> skippy 75, peer 25.
      [24, "skippy", 100, 4000],
      [24, "peer24", 100, 1000],
      // League 23 exists but skippy is absent from it.
      [23, "other", 100, 1000],
    ]);
    const map = reputationsForSeason(db, 25, openOverlay(["skippy", "peer22", "peer24", "other"]));
    // Calendar weights: (3/6)*75 (league 24) + (1/6)*25 (league 22) = 41.667.
    // Index-weighting would give (3/6)*75 + (2/6)*25 = 45.833.
    expect(map.get("skippy")!.seasons).toBe(2);
    expect(map.get("skippy")!.percentile).toBeCloseTo((3 * 75 + 25) / 4, 6);
  });

  it("ranks within the player's own division, not across both", () => {
    const db = openDb(":memory:");
    seed(db, [
      // Open division: High is rich, Low is poor.
      [24, "high", 100, 5000],
      [24, "low", 100, 1000],
      // Women division: one player alone, middle salary.
      [24, "alone", 100, 3000],
    ]);
    const overlay = new Map(
      [
        ["high", "open"],
        ["low", "open"],
        ["alone", "women"],
      ].map(([key, division]) => [key, { canonical: key, division, status: "confirmed" as const }]),
    );
    const map = reputationsForSeason(db, 25, overlay);
    // Division-blind ranking would put High at 83.3 and Alone at 33.3
    // (tied with Low); within Open, High is 75; Alone is the whole Women
    // pool, so 50.
    expect(map.get("high")!.percentile).toBe(75);
    expect(map.get("low")!.percentile).toBe(25);
    expect(map.get("alone")!.percentile).toBe(50);
  });

  it("gives no reputation to a player with no division", () => {
    const db = openDb(":memory:");
    seed(db, [
      [24, "known", 100, 4000],
      [24, "peer", 100, 1000],
      [24, "nodiv", 100, 9000],
    ]);
    const overlay = new Map([
      ["known", { canonical: "known", division: "open", status: "confirmed" }],
      ["peer", { canonical: "peer", division: "open", status: "confirmed" }],
    ]);
    const map = reputationsForSeason(db, 25, overlay);
    expect(map.has("known")).toBe(true);
    expect(map.has("nodiv")).toBe(false);
  });

  it("pins the midpoint percentile on a two-player league", () => {
    const db = openDb(":memory:");
    seed(db, [
      [24, "top", 100, 2000],
      [24, "bottom", 100, 1000],
    ]);
    const map = reputationsForSeason(db, 25, openOverlay(["top", "bottom"]));
    expect(map.get("bottom")!.percentile).toBe(25);
    expect(map.get("top")!.percentile).toBe(75);
  });
});
