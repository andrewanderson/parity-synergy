import { describe, expect, it } from "vitest";
import { buildFixtureStore, type FixtureGame } from "./fixtures/fixture-store.js";
import {
  loadSeasonSkill,
  openSeasonSkillTable,
  parseApiSeasonStats,
  refreshSeasonSkillFromStore,
} from "../src/preview/season-skill.js";

const TWO_LEAGUES: FixtureGame[] = [
  {
    league: 9,
    week: 1,
    points: [
      {
        offense: [
          { player: "Ada", rules: [["HOLD", 1000]] },
          { player: "Ben", rules: [["COMPLETION", 500]] },
        ],
        defense: [{ player: "Cy", rules: [["HOLD", 1000]] }],
      },
      {
        offense: [
          { player: "Ada", rules: [["HOLD", 1000]] },
          { player: "Ben", rules: [["CATCH", 1500]] },
        ],
        defense: [{ player: "Cy", rules: [["HOLD", 1000]] }],
      },
    ],
  },
  {
    league: 10,
    week: 1,
    points: [
      {
        offense: [
          { player: "Ada", rules: [["HOLD", 2000]] },
          { player: "Dee", rules: [["CATCH", 1000]] },
        ],
        defense: [],
      },
    ],
  },
];

describe("refreshSeasonSkillFromStore", () => {
  it("writes one row per league and name key with the exact mean", () => {
    const db = buildFixtureStore(TWO_LEAGUES);
    openSeasonSkillTable(db);
    refreshSeasonSkillFromStore(db);
    const rows = loadSeasonSkill(db);
    expect(rows).toHaveLength(5);
    const byKey = new Map(rows.map((row) => [`${row.leagueId}:${row.nameKey}`, row]));
    // Ada in league 9: two appearances, 1000 + 1000.
    expect(byKey.get("9:ada")).toMatchObject({ points: 2, salaryPerPoint: 1000, source: "store" });
    // Ben in league 9: 500 + 1500 over two points.
    expect(byKey.get("9:ben")).toMatchObject({ points: 2, salaryPerPoint: 1000, source: "store" });
    // Cy in league 9: two appearances at 1000.
    expect(byKey.get("9:cy")).toMatchObject({ points: 2, salaryPerPoint: 1000, source: "store" });
    // Ada in league 10: one appearance at 2000.
    expect(byKey.get("10:ada")).toMatchObject({ points: 1, salaryPerPoint: 2000, source: "store" });
    // Dee in league 10: one appearance at 1000.
    expect(byKey.get("10:dee")).toMatchObject({ points: 1, salaryPerPoint: 1000, source: "store" });
  });

  it("groups by the stored name key, so an (S) stint joins its player", () => {
    // League 10's game omits Dee, so the (S) stint below is her only row.
    const db = buildFixtureStore([
      TWO_LEAGUES[0]!,
      {
        league: 10,
        week: 1,
        points: [
          {
            offense: [{ player: "Ada", rules: [["HOLD", 2000]] }],
            defense: [],
          },
        ],
      },
    ]);
    // The ingest normalizes a substitute stint's `(S)` name into the same
    // player row the player's own appearances use; simulate that row.
    db.prepare("INSERT INTO players (player_id, name, name_key) VALUES (99, 'Dee (S)', 'dee')").run();
    const pointId = db
      .prepare("SELECT p.point_id FROM points p JOIN games g ON g.game_id = p.game_id WHERE g.league_id = 10 ORDER BY p.point_id LIMIT 1")
      .pluck().get() as number;
    db.prepare("INSERT INTO appearances (point_id, player_id, line, is_substitute, touches, line_changed) VALUES (?, 99, 'offense', 1, 0, 0)").run(pointId);
    db.prepare("INSERT INTO appearance_metric (point_id, player_id, metric, value) VALUES (?, 99, 'salary', 3000)").run(pointId);
    openSeasonSkillTable(db);
    refreshSeasonSkillFromStore(db);
    const rows = loadSeasonSkill(db).filter((row) => row.nameKey === "dee");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ leagueId: 10, points: 1, salaryPerPoint: 3000, source: "store" });
  });

  it("is idempotent", () => {
    const db = buildFixtureStore(TWO_LEAGUES);
    openSeasonSkillTable(db);
    refreshSeasonSkillFromStore(db);
    const first = loadSeasonSkill(db);
    refreshSeasonSkillFromStore(db);
    expect(loadSeasonSkill(db)).toEqual(first);
  });
});

describe("parseApiSeasonStats", () => {
  it("merges (S) and case variants into one keyed row with weighted mean", () => {
    const rows = parseApiSeasonStats({
      "Cam Sommerville": { points_played: 100, salary_per_point: 6000 },
      "Cam Sommerville(S)": { points_played: 20, salary_per_point: 2000 },
      "ben yeung": { points_played: 10, salary_per_point: 3000 },
      "Ben YEUNG(S)": { points_played: 30, salary_per_point: 1000 },
    });
    const byKey = new Map(rows.map((row) => [row.nameKey, row]));
    expect(byKey.size).toBe(2);
    expect(byKey.get("cam sommerville")).toEqual({ nameKey: "cam sommerville", points: 120, salaryPerPoint: (6000 * 100 + 2000 * 20) / 120 });
    expect(byKey.get("ben yeung")).toEqual({ nameKey: "ben yeung", points: 40, salaryPerPoint: (3000 * 10 + 1000 * 30) / 40 });
  });

  it("parses an empty season to an empty list", () => {
    expect(parseApiSeasonStats({})).toEqual([]);
  });
});
