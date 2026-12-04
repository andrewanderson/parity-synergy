import { describe, expect, it } from "vitest";
import type { PlayerIdentityMap } from "parity-mcp/data/identity";
import { buildFixtureStore, type FixtureGame } from "./fixtures/fixture-store.js";
import { targetFacts, type TargetingFacts } from "../src/preview/targeting-facts.js";
import { buildTargetingSeason, targetingGrade } from "../src/preview/targeting-metrics.js";
import type { TeamNames } from "../src/preview/team-names.js";

/** A mapping that changes nothing, so tests can pin raw team names. */
const rawTeamNames = (): TeamNames => ({ canonical: new Map(), label: new Map(), mergedVariants: new Map() });

function identityMap(entries: Array<[name: string, division: "open" | "women"]>): PlayerIdentityMap {
  return new Map(
    entries.map(([name, division]) => [
      name.toLowerCase(),
      { canonical: name.toLowerCase(), division, status: "confirmed" },
    ]),
  );
}

function idFor(db: ReturnType<typeof buildFixtureStore>, name: string): number {
  return db.prepare("SELECT player_id FROM players WHERE name = ?").pluck().get(name) as number;
}

const RATE_GAMES: FixtureGame[] = [
  {
    league: 9,
    week: 1,
    points: [
      {
        offense: [
          { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
          { player: "ReceiverW", rules: [["CATCH", 500, 0]] },
          { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
          { player: "OpenPeer2", rules: [["HOLD", 1000, 2]] },
        ],
        defense: [],
      },
      {
        offense: [
          { player: "Thrower", rules: [["THREW_DROP", -1000, 0]] },
          { player: "ReceiverW2", rules: [["DROP", -4000, 1]] },
          { player: "OpenPeer", rules: [["HOLD", 1000, 2]] },
        ],
        defense: [],
      },
      {
        offense: [
          { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
          { player: "OpenPeer", rules: [["CATCH", 500, 0]] },
          { player: "ReceiverW2", rules: [] },
        ],
        defense: [],
      },
    ],
  },
];

const RATE_DIVISIONS: Array<[string, "open" | "women"]> = [
  ["Thrower", "open"],
  ["ReceiverW", "women"],
  ["ReceiverW2", "women"],
  ["OpenPeer", "open"],
  ["OpenPeer2", "open"],
];

const FLOW_GAMES: FixtureGame[] = [
  {
    league: 9,
    week: 1,
    points: [
      {
        offense: [
          { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
          { player: "ReceiverW", rules: [["CATCH", 500, 0]] },
          { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
          { player: "WomanPeer", rules: [["HOLD", 1000, 2]] },
        ],
        defense: [],
      },
      {
        offense: [
          { player: "WomanThrower", rules: [["COMPLETION", 500, 0]] },
          { player: "OpenReceiver", rules: [["CATCH", 500, 0]] },
          { player: "OpenPeer2", rules: [["HOLD", 1000, 1]] },
        ],
        defense: [],
      },
    ],
  },
  {
    league: 9,
    week: 2,
    points: [
      {
        offense: [],
        defense: [
          { player: "DefThrowerW", rules: [["COMPLETION", 500, 0]] },
          { player: "DefReceiverO", rules: [["CATCH", 500, 0]] },
        ],
      },
    ],
  },
];

const FLOW_DIVISIONS: Array<[string, "open" | "women"]> = [
  ["Thrower", "open"],
  ["ReceiverW", "women"],
  ["OpenPeer", "open"],
  ["WomanPeer", "women"],
  ["WomanThrower", "women"],
  ["OpenReceiver", "open"],
  ["OpenPeer2", "open"],
  ["DefThrowerW", "women"],
  ["DefReceiverO", "open"],
];

describe("buildTargetingSeason", () => {
  it("computes rates from each division's own opportunities", () => {
    const db = buildFixtureStore(RATE_GAMES);
    for (const [name, division] of RATE_DIVISIONS) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const facts = targetFacts(db, identityMap(RATE_DIVISIONS));
    const season = buildTargetingSeason(db, 9, facts, identityMap(RATE_DIVISIONS));

    expect(season.unadjusted.open).toEqual({ targets: 1, opportunities: 4, per100: 25 });
    expect(season.unadjusted.women.targets).toBe(2);
    expect(season.unadjusted.women.opportunities).toBe(3);
    expect(season.unadjusted.women.per100).toBeCloseTo(66.6667, 4);
    expect(season.unadjusted.ratio).toBeCloseTo(2.6667, 4);
    expect(season.unadjusted.expectedWomenShare).toBeCloseTo(4 / 9, 4);

    expect(season.genderFlows).toHaveLength(4);
    expect(season.genderFlows[0]).toMatchObject({ thrower: "open", receiver: "open", targets: 1 });
    expect(season.genderFlows[0]!.expected).toBeCloseTo(5 / 3, 6);
    expect(season.genderFlows[1]).toMatchObject({ thrower: "open", receiver: "women", targets: 2 });
    expect(season.genderFlows[1]!.expected).toBeCloseTo(4 / 3, 6);
    expect(season.genderFlows[2]).toEqual({ thrower: "women", receiver: "open", targets: 0, expected: 0 });
    expect(season.genderFlows[3]).toEqual({ thrower: "women", receiver: "women", targets: 0, expected: 0 });
    db.close();
  });

  it("uses the thrower's recorded line to name the team", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          {
            offense: [
              { player: "O1", rules: [] },
              { player: "O2", rules: [] },
            ],
            defense: [
              { player: "D1", rules: [] },
              { player: "D2", rules: [] },
            ],
          },
        ],
      },
    ]);
    db.prepare("UPDATE players SET division = 'open' WHERE name LIKE 'O%'").run();
    db.prepare("UPDATE players SET division = 'women' WHERE name LIKE 'D%'").run();
    const identities = identityMap([
      ["O1", "open"],
      ["O2", "open"],
      ["D1", "women"],
      ["D2", "women"],
    ]);
    const facts: TargetingFacts = {
      events: [
        {
          gameId: 1,
          leagueId: 9,
          pointId: 1,
          eventIndex: 0,
          line: "defense",
          throwerId: idFor(db, "D1"),
          receiverId: idFor(db, "D2"),
          eligibleIds: [idFor(db, "D2")],
        },
      ],
      quality: {
        completedTargets: 0,
        droppedTargets: 0,
        changedLineActors: 0,
        crossLineActors: 0,
        selfPairs: 0,
        malformedDropPairs: 0,
        noEligibleReceivers: 0,
        unresolvedThrowers: 0,
        unresolvedReceivers: 0,
        unresolvedEligiblePlayers: 0,
        tentativeIdentities: 0,
      },
      qualityByLeague: new Map(),
    };
    const season = buildTargetingSeason(db, 9, facts, identities, rawTeamNames());
    expect(season.teams[0]!.team).toBe("Away");
    db.close();
  });

  it("does not rank or list a line_changed-only appearance", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          {
            offense: [
              { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
              { player: "Receiver", rules: [["CATCH", 500, 0]] },
              { player: "ChangedOnly", rules: [["HOLD", 1000, 1]], changedLine: true },
            ],
            defense: [],
          },
        ],
      },
    ]);
    for (const [name, division] of [
      ["Thrower", "open"],
      ["Receiver", "women"],
      ["ChangedOnly", "open"],
    ] as const) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const identities = identityMap([
      ["Thrower", "open"],
      ["Receiver", "women"],
      ["ChangedOnly", "open"],
    ]);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities);
    expect(season.receivers.every((row) => row.division === "women")).toBe(true);
    db.close();
  });

  it("returns null rates and ratios when a division has no opportunities", () => {
    const db = buildFixtureStore([
      {
        league: 9,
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
    db.prepare("UPDATE players SET division = 'women'").run();
    const identities = identityMap([
      ["Thrower", "women"],
      ["Receiver", "women"],
    ]);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities);
    expect(season.unadjusted.open).toEqual({ targets: 0, opportunities: 0, per100: null });
    expect(season.unadjusted.ratio).toBeNull();
    expect(season.skillAdjusted.ratio).toBeNull();
    db.close();
  });

  it("uses the midpoint rank for tied salaries", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          {
            offense: ["One", "Two", "Three"].map((player) => ({ player, rules: [] })),
            defense: [],
          },
        ],
      },
    ]);
    db.prepare("UPDATE players SET division = 'women'").run();
    const baseline = db.prepare(
      "INSERT INTO player_baselines (player_id, metric, points, total, mean) VALUES (?, 'salary', 1, 100, 100)",
    );
    for (const name of ["One", "Two", "Three"]) {
      baseline.run(idFor(db, name));
    }
    const identities = identityMap([
      ["One", "women"],
      ["Two", "women"],
      ["Three", "women"],
    ]);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities);
    for (const row of season.receivers) expect(row.percentile).toBe(50);
    db.close();
  });

  it("counts each team's gender flows and passes", () => {
    const db = buildFixtureStore(FLOW_GAMES);
    for (const [name, division] of FLOW_DIVISIONS) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const identities = identityMap(FLOW_DIVISIONS);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities, rawTeamNames());
    const home = season.teams.find((row) => row.team === "Home");
    const away = season.teams.find((row) => row.team === "Away");
    expect(home!.genderFlows).toEqual({ openOpen: 0, openWomen: 1, womenOpen: 1, womenWomen: 0 });
    expect(home!.passes).toBe(2);
    expect(away!.genderFlows).toEqual({ openOpen: 0, openWomen: 0, womenOpen: 1, womenWomen: 0 });
    expect(away!.passes).toBe(1);
    db.close();
  });

  it("gives each team its own expected gender flows from its eligible pools", () => {
    const db = buildFixtureStore(FLOW_GAMES);
    for (const [name, division] of FLOW_DIVISIONS) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const identities = identityMap(FLOW_DIVISIONS);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities, rawTeamNames());
    const home = season.teams.find((row) => row.team === "Home")!;
    const away = season.teams.find((row) => row.team === "Away")!;
    // Point 1: thrower Open, eligible [W, O, W] -> O->O 1/3, O->W 2/3.
    // Point 2: thrower Woman, eligible [O, O] -> W->O 1, W->W 0.
    // Game 2 (Away, defence): thrower Woman, eligible [O] -> W->O 1.
    expect(home.expectedFlows.openOpen).toBeCloseTo(1 / 3, 6);
    expect(home.expectedFlows.openWomen).toBeCloseTo(2 / 3, 6);
    expect(home.expectedFlows.womenOpen).toBeCloseTo(1, 6);
    expect(home.expectedFlows.womenWomen).toBe(0);
    expect(away.expectedFlows).toEqual({ openOpen: 0, openWomen: 0, womenOpen: 1, womenWomen: 0 });
    db.close();
  });

  it("merges a bare team and its captain variant into one labelled team", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          {
            offense: [
              { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
              { player: "ReceiverW", rules: [["CATCH", 500, 0]] },
              { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
            ],
            defense: [],
          },
          {
            offense: [
              { player: "Thrower", rules: [["COMPLETION", 500, 0]] },
              { player: "ReceiverW", rules: [["CATCH", 500, 0]] },
              { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
            ],
            defense: [],
          },
        ],
      },
    ]);
    db.prepare("UPDATE points SET offense_team = 'Bare Team', defense_team = 'Bare Team' WHERE point_id = 1").run();
    db.prepare("UPDATE points SET offense_team = 'Bare Team (Cap)', defense_team = 'Bare Team (Cap)' WHERE point_id = 2").run();
    for (const [name, division] of [
      ["Thrower", "open"],
      ["ReceiverW", "women"],
      ["OpenPeer", "open"],
    ] as const) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const identities = identityMap([
      ["Thrower", "open"],
      ["ReceiverW", "women"],
      ["OpenPeer", "open"],
    ]);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities);
    expect(season.teams).toHaveLength(1);
    const team = season.teams[0]!;
    expect(team.team).toMatch(/^T001 · /);
    expect(team.genderFlows).toEqual({ openOpen: 0, openWomen: 2, womenOpen: 0, womenWomen: 0 });
    expect(team.passes).toBe(2);
    expect(team.open).toEqual({ targets: 0, opportunities: 2, per100: 0 });
    expect(team.women).toEqual({ targets: 2, opportunities: 2, per100: 100 });
    expect(team.expectedFlows.openWomen).toBeCloseTo(1, 6);
    expect(season.mergedTeamVariants).toBe(1);
    db.close();
  });

  it("keeps thrower and receiver samples in separate rows", () => {
    const db = buildFixtureStore(RATE_GAMES);
    for (const [name, division] of RATE_DIVISIONS) {
      db.prepare("UPDATE players SET division = ? WHERE name = ?").run(division, name);
    }
    const identities = identityMap(RATE_DIVISIONS);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities);
    expect(Object.keys(season.throwers[0]!)).toContain("throws");
    expect(Object.keys(season.throwers[0]!)).not.toContain("asReceiver");
    expect(Object.keys(season.receivers[0]!)).toContain("asReceiver");
    expect(Object.keys(season.receivers[0]!)).not.toContain("throws");
    db.close();
  });

  it("aggregates aliases before ranking salary per point", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          {
            offense: [
              { player: "Alias A", rules: [] },
              { player: "Alias One", rules: [] },
              { player: "Plain Woman", rules: [] },
            ],
            defense: [],
          },
        ],
      },
    ]);
    const baseline = db.prepare(
      "INSERT INTO player_baselines (player_id, metric, points, total, mean) VALUES (?, 'salary', ?, ?, ?)",
    );
    baseline.run(idFor(db, "Alias A"), 1, 900, 900);
    baseline.run(idFor(db, "Alias One"), 1, 1000, 1000);
    baseline.run(idFor(db, "Plain Woman"), 1, 500, 500);
    db.prepare("UPDATE players SET division = 'women'").run();

    const identities = identityMap([
      ["Alias A", "women"],
      ["Alias One", "women"],
      ["Plain Woman", "women"],
    ]);
    identities.set("alias a", { canonical: "alias one", division: "women", status: "confirmed" });
    identities.set("alias one", { canonical: "alias one", division: "women", status: "confirmed" });
    const facts: TargetingFacts = {
      events: [
        {
          gameId: 1,
          leagueId: 9,
          pointId: 1,
          eventIndex: 0,
          line: "offense",
          throwerId: idFor(db, "Plain Woman"),
          receiverId: idFor(db, "Alias One"),
          eligibleIds: [idFor(db, "Alias One"), idFor(db, "Alias A"), idFor(db, "Plain Woman")],
        },
      ],
      quality: {
        completedTargets: 0,
        droppedTargets: 0,
        changedLineActors: 0,
        crossLineActors: 0,
        selfPairs: 0,
        malformedDropPairs: 0,
        noEligibleReceivers: 0,
        unresolvedThrowers: 0,
        unresolvedReceivers: 0,
        unresolvedEligiblePlayers: 0,
        tentativeIdentities: 0,
      },
      qualityByLeague: new Map(),
    };
    const season = buildTargetingSeason(db, 9, facts, identities);
    const alias = season.receivers.find((row) => row.pseudonym === "P001");
    expect(alias).toBeDefined();
    expect(alias!.percentile).toBe(75);
    expect(alias!.asReceiver).toEqual({ targets: 1, opportunities: 2, per100: 50 });
    expect(season.receivers.find((row) => row.pseudonym === "P002")!.percentile).toBe(25);
    db.close();
  });

  it("weights band ratios by the combined opportunities in each band", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          {
            offense: [
              ...["Open1", "Open2", "Open3", "Open4", "Open5"].map((player) => ({ player, rules: [] })),
              ...["Woman1", "Woman2", "Woman3", "Woman4", "Woman5"].map((player) => ({ player, rules: [] })),
            ],
            defense: [],
          },
        ],
      },
    ]);
    const baseline = db.prepare(
      "INSERT INTO player_baselines (player_id, metric, points, total, mean) VALUES (?, 'salary', 1, ?, ?)",
    );
    for (const [index, name] of ["Open1", "Open2", "Open3", "Open4", "Open5"].entries()) {
      baseline.run(idFor(db, name), (index + 1) * 100, (index + 1) * 100);
    }
    for (const [index, name] of ["Woman1", "Woman2", "Woman3", "Woman4", "Woman5"].entries()) {
      baseline.run(idFor(db, name), (index + 1) * 100, (index + 1) * 100);
    }
    db.prepare("UPDATE players SET division = 'open' WHERE name LIKE 'Open%'").run();
    db.prepare("UPDATE players SET division = 'women' WHERE name LIKE 'Woman%'").run();

    const divisions = [
      ...["Open1", "Open2", "Open3", "Open4", "Open5"].map((name): [string, "open" | "women"] => [name, "open"]),
      ...["Woman1", "Woman2", "Woman3", "Woman4", "Woman5"].map((name): [string, "open" | "women"] => [name, "women"]),
    ];
    const identities = identityMap(divisions);
    const events = [
      ["Woman1", ["Open2", "Woman1"]],
      ["Open2", ["Open2", "Woman2"]],
      ["Woman2", ["Open3", "Woman2"]],
      ["Open3", ["Open3", "Woman3"]],
      ["Woman3", ["Open4", "Woman3"]],
      ["Open4", ["Open4", "Woman4"]],
      ["Woman4", ["Open5", "Woman4"]],
      ["Open5", ["Open5", "Woman5"]],
      ["Woman5", ["Open1", "Woman5"]],
      ["Open1", ["Open1", "Woman1"]],
      ["Woman2", ["Open2", "Woman2"]],
    ].map(([receiver, eligible], index) => ({
      gameId: 1,
      leagueId: 9,
      pointId: index + 1,
      eventIndex: index,
      line: "offense" as const,
      throwerId: idFor(db, "Open1"),
      receiverId: idFor(db, receiver),
      eligibleIds: eligible.map((name) => idFor(db, name)),
    }));
    const facts: TargetingFacts = {
      events,
      quality: {
        completedTargets: 0,
        droppedTargets: 0,
        changedLineActors: 0,
        crossLineActors: 0,
        selfPairs: 0,
        malformedDropPairs: 0,
        noEligibleReceivers: 0,
        unresolvedThrowers: 0,
        unresolvedReceivers: 0,
        unresolvedEligiblePlayers: 0,
        tentativeIdentities: 0,
      },
      qualityByLeague: new Map(),
    };
    const season = buildTargetingSeason(db, 9, facts, identities);
    expect(season.unadjusted.ratio).toBeCloseTo(1.2, 4);
    expect(season.skillAdjusted.ratio).toBeCloseTo(28 / 22, 4);
    db.close();
  });
});

describe("targetingGrade", () => {
  it("grades the nine real seasons by their measured gaps", () => {
    const cases: Array<[number, string]> = [
      [0.963, "A+"],
      [0.886, "B"],
      [0.872, "B"],
      [0.836, "C"],
      [0.808, "C"],
      [0.797, "D"],
      [0.781, "D"],
      [0.807, "C"],
      [0.763, "D"],
    ];
    for (const [ratio, letter] of cases) {
      expect(targetingGrade(ratio).letter).toBe(letter);
    }
  });

  it("bands by gap, direction-blind", () => {
    expect(targetingGrade(0.951).letter).toBe("A+");
    expect(targetingGrade(1.05).letter).toBe("A+");
    expect(targetingGrade(0.901).letter).toBe("A");
    expect(targetingGrade(1.099).letter).toBe("A");
    expect(targetingGrade(0.851).letter).toBe("B");
    expect(targetingGrade(1.15).letter).toBe("B");
    expect(targetingGrade(0.801).letter).toBe("C");
    expect(targetingGrade(1.2).letter).toBe("C");
    expect(targetingGrade(0.751).letter).toBe("D");
    expect(targetingGrade(1.25).letter).toBe("D");
    expect(targetingGrade(0.749).letter).toBe("F");
    expect(targetingGrade(1.251).letter).toBe("F");
  });

  it("reports direction and gap, and n/a for a null ratio", () => {
    expect(targetingGrade(0.807)).toEqual({ letter: "C", direction: "under", gap: 0.193 });
    expect(targetingGrade(1.584).direction).toBe("over");
    expect(targetingGrade(1.584).letter).toBe("F");
    expect(targetingGrade(1.0)).toEqual({ letter: "A+", direction: "parity", gap: 0 });
    expect(targetingGrade(null)).toEqual({ letter: "n/a", direction: "parity", gap: null });
  });
});
