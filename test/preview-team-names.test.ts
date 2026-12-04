import { describe, expect, it } from "vitest";
import { buildFixtureStore, type FixtureGame } from "./fixtures/fixture-store.js";
import { buildTeamNames } from "../src/preview/team-names.js";

/** A two-entry team overlay, as the parity-data file reports it. */
const OVERLAY = new Map([
  ["23:Mop it! (Moose)", "bop it! (Ben)"],
  ["23:bop it! (Ben)", "bop it! (Ben)"],
]);

/** Two leagues: one with the bare/parenthesized duplicate, one without. */
const NAMES_GAMES: FixtureGame[] = [
  {
    league: 9,
    week: 1,
    points: [
      { offense: [{ player: "P1", rules: [] }], defense: [] },
      { offense: [{ player: "P2", rules: [] }], defense: [] },
    ],
  },
  {
    league: 10,
    week: 1,
    points: [{ offense: [{ player: "P3", rules: [] }], defense: [] }],
  },
];

function nameGames(db: ReturnType<typeof buildFixtureStore>): void {
  // Game 1 point 1 under the bare name, game 1 point 2 under the captain
  // variant, game 2 (league 10) under a team with no variant anywhere.
  // Both columns so the fixture's default Home/Away names stay out.
  db.prepare("UPDATE points SET offense_team = 'bop it!', defense_team = 'bop it!' WHERE point_id = 1").run();
  db.prepare("UPDATE points SET offense_team = 'bop it! (Ben)', defense_team = 'bop it! (Ben)' WHERE point_id = 2").run();
  db.prepare("UPDATE points SET offense_team = 'Only Team', defense_team = 'Only Team' WHERE point_id = 3").run();
}

describe("buildTeamNames", () => {
  it("merges a bare team name into the captain variant found in the same league", () => {
    const db = buildFixtureStore(NAMES_GAMES);
    nameGames(db);
    const names = buildTeamNames(db);
    const league9 = names.canonical.get(9)!;
    expect(league9.get("bop it!")).toBe("bop it! (Ben)");
    expect(league9.get("bop it! (Ben)")).toBe("bop it! (Ben)");
    expect(names.mergedVariants.get(9)).toBe(1);
    expect(names.mergedVariants.get(10)).toBe(0);
    db.close();
  });

  it("keeps a bare name that has no captain variant in its own league", () => {
    const db = buildFixtureStore(NAMES_GAMES);
    nameGames(db);
    // Add a bare "Only Team" duplicate in league 10 with no parenthesized twin.
    db.prepare("UPDATE points SET defense_team = 'Only Team' WHERE point_id = 3").run();
    const names = buildTeamNames(db);
    expect(names.canonical.get(10)!.get("Only Team")).toBe("Only Team");
    expect(names.mergedVariants.get(10)).toBe(0);
    db.close();
  });

  it("does not merge a bare name into another league's captain variant", () => {
    const db = buildFixtureStore(NAMES_GAMES);
    nameGames(db);
    db.prepare("UPDATE points SET offense_team = 'bop it!' WHERE point_id = 3").run();
    const names = buildTeamNames(db);
    // League 10's bare "bop it!" has no parenthesized twin in league 10, so
    // it stays its own team even though league 9 has one.
    expect(names.canonical.get(10)!.get("bop it!")).toBe("bop it!");
    db.close();
  });

  it("assigns labels by first appearance, stable across seasons", () => {
    const db = buildFixtureStore(NAMES_GAMES);
    nameGames(db);
    const names = buildTeamNames(db);
    // "bop it! (Ben)" first appears in game 1 (through the bare variant),
    // "Only Team" in game 3.
    expect(names.label.get("bop it! (Ben)")).toMatch(/^T001 · /);
    expect(names.label.get("Only Team")).toMatch(/^T002 · /);
    db.close();
  });

  it("pairs each T-code with a stable, unique nonsense name", () => {
    const db = buildFixtureStore(NAMES_GAMES);
    nameGames(db);
    const first = buildTeamNames(db);
    const second = buildTeamNames(db);
    // Deterministic: two builds agree completely.
    expect([...first.label.entries()]).toEqual([...second.label.entries()]);
    const labels = [...first.label.values()];
    expect(labels).toHaveLength(new Set(labels).size);
    for (const label of labels) {
      expect(label).toMatch(/^T\d{3} · [A-Z][a-z]+ [A-Za-z]+$/);
      // The nonsense name must not echo the real identity it replaces.
      expect(label).not.toMatch(/Ben|bop/i);
    }
    db.close();
  });

  it("reads the captain from the last parenthetical, even when nested", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [{ offense: [{ player: "P1", rules: [] }], defense: [] }],
      },
    ]);
    db.prepare("UPDATE points SET offense_team = 'Quiet Skor (Just For Us) (Al)', defense_team = 'Quiet Skor (Just For Us) (Al)' WHERE point_id = 1").run();
    const names = buildTeamNames(db);
    expect(names.canonical.get(9)!.get("Quiet Skor (Just For Us) (Al)")).toBe("Quiet Skor (Just For Us) (Al)");
    expect(names.label.get("Quiet Skor (Just For Us) (Al)")).toMatch(/^T001 · /);
    db.close();
  });

  it("merges every name a captain used within a league into one team", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          { offense: [{ player: "P1", rules: [] }], defense: [] },
          { offense: [{ player: "P2", rules: [] }], defense: [] },
          { offense: [{ player: "P3", rules: [] }], defense: [] },
        ],
      },
    ]);
    // Placeholder week 1 name, then the pun name for the rest.
    for (const point of [1, 2, 3]) {
      const name = point === 1 ? "Team X (Cap)" : "Pun Name (Cap)";
      db.prepare("UPDATE points SET offense_team = ?, defense_team = ? WHERE point_id = ?").run(name, name, point);
    }
    const names = buildTeamNames(db);
    const league = names.canonical.get(9)!;
    expect(league.get("Team X (Cap)")).toBe("Pun Name (Cap)");
    expect(league.get("Pun Name (Cap)")).toBe("Pun Name (Cap)");
    expect(names.mergedVariants.get(9)).toBe(1);
    db.close();
  });

  it("resolves a captain change through the overlay", () => {
    const db = buildFixtureStore([
      {
        league: 23,
        week: 1,
        points: [
          { offense: [{ player: "P1", rules: [] }], defense: [] },
          { offense: [{ player: "P2", rules: [] }], defense: [] },
        ],
      },
    ]);
    db.prepare("UPDATE points SET offense_team = 'bop it! (Ben)', defense_team = 'bop it! (Ben)' WHERE point_id = 1").run();
    db.prepare("UPDATE points SET offense_team = 'Mop it! (Moose)', defense_team = 'Mop it! (Moose)' WHERE point_id = 2").run();
    const names = buildTeamNames(db, OVERLAY);
    const league = names.canonical.get(23)!;
    expect(league.get("Mop it! (Moose)")).toBe("bop it! (Ben)");
    expect(league.get("bop it! (Ben)")).toBe("bop it! (Ben)");
    expect(names.label.get("bop it! (Ben)")).toMatch(/^T001 · /);
    db.close();
  });
});
