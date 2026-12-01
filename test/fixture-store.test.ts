import { describe, expect, it } from "vitest";
import { buildFixtureStore, type FixtureGame } from "./fixtures/fixture-store.js";

const GAMES: FixtureGame[] = [
  {
    league: 1,
    week: 1,
    points: [
      {
        offense: [
          {
            player: "Ada",
            rules: [["HOLD", 1000, 0], ["GOAL", 2000, 1]],
          },
        ],
        defense: [{ player: "Ben", rules: [["COMPLETION", 500]] }],
      },
    ],
  },
];

describe("buildFixtureStore", () => {
  it("writes the component indices the salary ledger carries", () => {
    const db = buildFixtureStore(GAMES);
    const rows = db
      .prepare(
        `SELECT p.name AS name, c.rule_name AS rule, c.amount AS amount, c.event_index AS event_index
         FROM salary_components c
         JOIN players p ON p.player_id = c.player_id
         ORDER BY p.name, c.rule_name`,
      )
      .all() as Array<{ name: string; rule: string; amount: number; event_index: number | null }>;
    expect(rows).toEqual([
      { name: "Ada", rule: "GOAL", amount: 2000, event_index: 1 },
      { name: "Ada", rule: "HOLD", amount: 1000, event_index: 0 },
      { name: "Ben", rule: "COMPLETION", amount: 500, event_index: null },
    ]);
    db.close();
  });
});
