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
});
