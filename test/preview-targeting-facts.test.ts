import { describe, expect, it } from "vitest";
import type { PlayerIdentityMap } from "parity-mcp/data/identity";
import { buildFixtureStore, type FixtureGame } from "./fixtures/fixture-store.js";
import { targetFacts } from "../src/preview/targeting-facts.js";

const GAMES: FixtureGame[] = [
  {
    league: 1,
    week: 1,
    points: [
      {
        offense: [
          { player: "Thrower", rules: [["COMPLETION", 500, 0], ["ASSIST", 200, 0]] },
          { player: "Receiver", rules: [["CATCH", 500, 0]] },
          { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
          { player: "UnknownPeer", rules: [["HOLD", 1000, 2]] },
        ],
        defense: [{ player: "Defender", rules: [["BREAK", 2000, 3]] }],
      },
      {
        offense: [
          { player: "DropThrower", rules: [["THREW_DROP", -1000, 0]] },
          { player: "DropReceiver", rules: [["DROP", -4000, 1]] },
          { player: "DropPeer", rules: [["HOLD", 1000, 2]] },
        ],
        defense: [],
      },
      {
        offense: [
          { player: "FirstDropper", rules: [["DROP", -4000, 0], ["THREW_DROP", -1000, 0]] },
          { player: "SecondDropper", rules: [["DROP", -4000, 1]] },
        ],
        defense: [],
      },
      {
        offense: [
          { player: "Thrower", rules: [["THROWAWAY", -5000, 0]] },
          { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
        ],
        defense: [],
      },
      {
        offense: [
          { player: "Changed", rules: [["COMPLETION", 500, 0]], changedLine: true },
          { player: "Receiver", rules: [["CATCH", 500, 0]] },
        ],
        defense: [],
      },
      {
        offense: [
          { player: "Self", rules: [["COMPLETION", 500, 0], ["CATCH", 500, 0]] },
          { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
        ],
        defense: [],
      },
      {
        offense: [{ player: "CrossThrower", rules: [["COMPLETION", 500, 0]] }],
        defense: [{ player: "CrossReceiver", rules: [["CATCH", 500, 0]] }],
      },
    ],
  },
];

function identityMap(names: string[]): PlayerIdentityMap {
  return new Map(
    names.map((name) => [name.toLowerCase(), { canonical: name.toLowerCase(), division: "open", status: "confirmed" }]),
  );
}

describe("targetFacts", () => {
  it("extracts completed and counted dropped passes, and counts exclusions", () => {
    const db = buildFixtureStore(GAMES);
    const divisions = new Map<string, "open" | "women">([
      ["Thrower", "open"],
      ["Receiver", "women"],
      ["OpenPeer", "open"],
      ["DropThrower", "open"],
      ["DropReceiver", "women"],
      ["DropPeer", "open"],
      ["FirstDropper", "open"],
      ["SecondDropper", "women"],
      ["Changed", "open"],
      ["Self", "open"],
      ["CrossThrower", "open"],
      ["CrossReceiver", "women"],
      ["Defender", "open"],
    ]);
    for (const [name, division] of divisions) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const identities = identityMap([...divisions.keys()]);
    const facts = targetFacts(db, identities);

    expect(facts.events).toHaveLength(2);
    expect(facts.quality).toEqual({
      completedTargets: 1,
      droppedTargets: 1,
      changedLineActors: 1,
      crossLineActors: 1,
      selfPairs: 1,
      malformedDropPairs: 1,
      noEligibleReceivers: 0,
      unresolvedThrowers: 0,
      unresolvedReceivers: 0,
      unresolvedEligiblePlayers: 1,
      tentativeIdentities: 0,
    });

    const idFor = (name: string): number =>
      db.prepare("SELECT player_id FROM players WHERE name = ?").pluck().get(name) as number;
    const completed = facts.events[0]!;
    expect(completed.leagueId).toBe(1);
    expect(completed.gameId).toBe(1);
    expect(completed.line).toBe("offense");
    expect(completed.eventIndex).toBe(0);
    expect(completed.throwerId).toBe(idFor("Thrower"));
    expect(completed.receiverId).toBe(idFor("Receiver"));
    expect(completed.eligibleIds).toEqual([idFor("Receiver"), idFor("OpenPeer")]);

    const dropped = facts.events[1]!;
    expect(dropped.eventIndex).toBe(0);
    expect(dropped.throwerId).toBe(idFor("DropThrower"));
    expect(dropped.receiverId).toBe(idFor("DropReceiver"));
    db.close();
  });

  it("never gives an opportunity to a line_changed player", () => {
    const db = buildFixtureStore([
      {
        league: 1,
        week: 1,
        points: [
          {
            offense: [
              { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
              { player: "Receiver", rules: [["CATCH", 500, 0]] },
              { player: "ChangedPeer", rules: [["HOLD", 1000, 1]], changedLine: true },
            ],
            defense: [],
          },
        ],
      },
    ]);
    for (const [name, division] of [
      ["Thrower", "open"],
      ["Receiver", "women"],
      ["ChangedPeer", "open"],
    ] as const) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const identities = identityMap(["Thrower", "Receiver", "ChangedPeer"]);
    const facts = targetFacts(db, identities);
    expect(facts.events).toHaveLength(1);
    expect(facts.events[0]!.eligibleIds).toEqual([
      db.prepare("SELECT player_id FROM players WHERE name = 'Receiver'").pluck().get() as number,
    ]);
    expect(facts.quality.unresolvedEligiblePlayers).toBe(0);
    db.close();
  });

  it("counts an unknown thrower without counting its unknown teammates", () => {
    const db = buildFixtureStore([
      {
        league: 1,
        week: 1,
        points: [
          {
            offense: [
              { player: "UnknownThrower", rules: [["COMPLETION", 500, 0]] },
              { player: "UnknownPeer", rules: [["HOLD", 1000, 1]] },
              { player: "Receiver", rules: [["CATCH", 500, 0]] },
            ],
            defense: [],
          },
        ],
      },
    ]);
    db.prepare("UPDATE players SET division = 'women' WHERE name = 'Receiver'").run();
    const facts = targetFacts(db, identityMap(["Receiver"]));
    expect(facts.events).toHaveLength(0);
    expect(facts.quality.unresolvedThrowers).toBe(1);
    expect(facts.quality.unresolvedReceivers).toBe(0);
    expect(facts.quality.unresolvedEligiblePlayers).toBe(0);
    db.close();
  });

  it("counts an unknown receiver once and does not call the line ineligible", () => {
    const db = buildFixtureStore([
      {
        league: 1,
        week: 1,
        points: [
          {
            offense: [
              { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
              { player: "UnknownReceiver", rules: [["CATCH", 500, 0]] },
              { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
            ],
            defense: [],
          },
        ],
      },
    ]);
    db.prepare("UPDATE players SET division = 'open' WHERE name IN ('Thrower','OpenPeer')").run();
    const facts = targetFacts(db, identityMap(["Thrower", "OpenPeer"]));
    expect(facts.events).toHaveLength(0);
    expect(facts.quality.unresolvedReceivers).toBe(1);
    expect(facts.quality.unresolvedThrowers).toBe(0);
    expect(facts.quality.unresolvedEligiblePlayers).toBe(0);
    expect(facts.quality.noEligibleReceivers).toBe(0);
    db.close();
  });

  it("reports tentative overlay identities in each league", () => {
    const db = buildFixtureStore([
      {
        league: 1,
        week: 1,
        points: [
          {
            offense: [
              { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
              { player: "Receiver", rules: [["CATCH", 500, 0]] },
            ],
            defense: [],
          },
        ],
      },
      {
        league: 2,
        week: 1,
        points: [
          {
            offense: [
              { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
              { player: "Receiver", rules: [["CATCH", 500, 0]] },
            ],
            defense: [],
          },
        ],
      },
    ]);
    db.prepare("UPDATE players SET division = 'open' WHERE name = 'Thrower'").run();
    db.prepare("UPDATE players SET division = 'women' WHERE name = 'Receiver'").run();
    const identities = new Map([
      ["thrower", { canonical: "thrower", division: "open" as const, status: "confirmed" as const }],
      ["receiver", { canonical: "receiver", division: "women" as const, status: "tentative" as const }],
    ]);
    const facts = targetFacts(db, identities);
    expect(facts.qualityByLeague.get(1)!.tentativeIdentities).toBe(1);
    expect(facts.qualityByLeague.get(2)!.tentativeIdentities).toBe(1);
    expect(facts.quality.tentativeIdentities).toBe(1);
    db.close();
  });
});
