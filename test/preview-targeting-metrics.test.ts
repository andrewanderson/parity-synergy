import { describe, expect, it } from "vitest";
import type { PlayerIdentityMap } from "parity-mcp/data/identity";
import { buildFixtureStore, type FixtureGame } from "./fixtures/fixture-store.js";
import { targetFacts, type TargetingFacts } from "../src/preview/targeting-facts.js";
import { buildTargetingData, buildTargetingSeason, targetingGrade } from "../src/preview/targeting-metrics.js";
import { loadSeasonSkill, openSeasonSkillTable } from "../src/preview/season-skill.js";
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

/**
 * The scatter fixture: league 10, twenty alternating points. Vet and
 * WomanVet each throw ten and catch ten; NoDiv is on every line with no
 * division recorded; NoHistory is on every line with no history seeded;
 * Thin rides the first five points only. History comes from league 9
 * season_skill rows seeded by `scatterStore`.
 */
const SCATTER_GAMES: FixtureGame[] = Array.from({ length: 20 }, (_, index) => {
  const vetThrows = index % 2 === 0;
  const offense = vetThrows
    ? [
        { player: "Vet", rules: [["COMPLETION", 500, 0]] },
        { player: "WomanVet", rules: [["CATCH", 500, 0]] },
        { player: "NoDiv", rules: [["HOLD", 1000, 1]] },
        { player: "NoHistory", rules: [["HOLD", 1000, 2]] },
        ...(index < 5 ? [{ player: "Thin", rules: [["HOLD", 1000, 3]] }] : []),
      ]
    : [
        { player: "WomanVet", rules: [["COMPLETION", 500, 0]] },
        { player: "Vet", rules: [["CATCH", 500, 0]] },
        { player: "NoDiv", rules: [["HOLD", 1000, 1]] },
        { player: "NoHistory", rules: [["HOLD", 1000, 2]] },
        ...(index < 5 ? [{ player: "Thin", rules: [["HOLD", 1000, 3]] }] : []),
      ];
  return { league: 10, week: 1, points: [{ offense, defense: [] }] };
});

const SCATTER_DIVISIONS: Array<[string, "open" | "women"]> = [
  ["Vet", "open"],
  ["WomanVet", "women"],
  ["Thin", "open"],
  ["NoHistory", "open"],
];

function scatterStore(): ReturnType<typeof buildFixtureStore> {
  const db = buildFixtureStore(SCATTER_GAMES);
  openSeasonSkillTable(db);
  const seed = db.prepare(
    "INSERT INTO season_skill (league_id, name_key, points, salary_per_point, source) VALUES (9, ?, 100, ?, 'store')",
  );
  for (const [key, perPoint] of [
    ["peer", 1000],
    ["thin", 1500],
    ["womanvet", 2000],
    ["nodiv", 2500],
    ["vet", 3000],
  ] as const) {
    seed.run(key, perPoint);
  }
  return db;
}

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
    // History in the window, all tied: the midpoint rank is 50 for each.
    openSeasonSkillTable(db);
    const seedSkill = db.prepare(
      "INSERT INTO season_skill (league_id, name_key, points, salary_per_point, source) VALUES (8, ?, 100, 1000, 'store')",
    );
    for (const name of ["one", "two", "three"]) seedSkill.run(name);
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
    // Twenty points so all three identities clear the 20-points-on-field
    // floor and keep their percentiles out of the strip.
    const points = Array.from({ length: 20 }, () => ({
      offense: [
        { player: "Alias A", rules: [] },
        { player: "Alias One", rules: [] },
        { player: "Plain Woman", rules: [] },
      ],
      defense: [],
    }));
    const db = buildFixtureStore([{ league: 9, week: 1, points }]);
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
    // History for the window: the two alias rows aggregate to one identity.
    openSeasonSkillTable(db);
    const seedSkill = db.prepare(
      "INSERT INTO season_skill (league_id, name_key, points, salary_per_point, source) VALUES (8, ?, 100, ?, 'store')",
    );
    seedSkill.run("alias a", 900);
    seedSkill.run("alias one", 1000);
    seedSkill.run("plain woman", 500);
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

  it("ranks reputation percentiles from the window's season_skill rows", () => {
    // Twenty alternating points: each player throws ten and catches ten,
    // so both meet the 20-points-on-field floor and leave the strip.
    const points = Array.from({ length: 20 }, (_, index) => {
      const [thrower, receiver] = index % 2 === 0 ? ["Vet", "Peer"] : ["Peer", "Vet"];
      return {
        offense: [
          { player: thrower, rules: [["COMPLETION", 500, 0]] },
          { player: receiver, rules: [["CATCH", 500, 0]] },
        ],
        defense: [],
      };
    });
    const db = buildFixtureStore([{ league: 9, week: 1, points }]);
    db.prepare("UPDATE players SET division = 'women'").run();
    openSeasonSkillTable(db);
    const seedSkill = db.prepare(
      "INSERT INTO season_skill (league_id, name_key, points, salary_per_point, source) VALUES (8, ?, 100, ?, 'store')",
    );
    seedSkill.run("vet", 2000);
    seedSkill.run("peer", 1000);
    const identities = identityMap([
      ["Vet", "women"],
      ["Peer", "women"],
    ]);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities);
    // Pseudonyms order by first appearance then key: peer before vet.
    expect(season.receivers.find((row) => row.pseudonym === "P001")!.percentile).toBe(25);
    expect(season.receivers.find((row) => row.pseudonym === "P002")!.percentile).toBe(75);
    db.close();
  });

  it("builds the reputation scatter with ranked dots and a strip", () => {
    const db = scatterStore();
    const identities = identityMap(SCATTER_DIVISIONS);
    const season = buildTargetingSeason(db, 10, targetFacts(db, identities), identities);
    // Two ranked dots: Vet (open) and WomanVet (women). NoDiv has no
    // division, so with within-division ranking it has no reputation and
    // rides the strip; NoHistory has no rows; Thin has rows but fails
    // the 20-points-on-field floor.
    expect(season.reputationScatter.dots.map((dot) => dot.canonicalKey)).toEqual(["womanvet", "vet"]);
    expect(season.reputationScatter.strip.map((dot) => dot.canonicalKey)).toEqual(["nodiv", "nohistory", "thin"]);
    expect(season.stripPlayers).toBe(3);
    const byKey = new Map(season.reputationScatter.dots.map((dot) => [dot.canonicalKey, dot]));
    const vet = byKey.get("vet")!;
    // Ten targets over ten eligible events (the other ten they threw).
    expect(vet.perOpp).toEqual({ targets: 10, opportunities: 10, per100: 100 });
    // Ten targets over twenty points on the field.
    expect(vet.perPointPer100).toBe(50);
    expect(vet.pointsOnField).toBe(20);
    // Within the open pool of league 9 (vet 3000, thin 1500), Vet is 75.
    expect(vet.reputation).toBeCloseTo(75, 6);
    expect(vet.division).toBe("open");
    const womanVet = byKey.get("womanvet")!;
    // The whole women pool of league 9, so the midpoint: 50.
    expect(womanVet.reputation).toBeCloseTo(50, 6);
    // Ranked dots are in reputation order.
    const percentiles = season.reputationScatter.dots.map((dot) => dot.reputation);
    expect([...percentiles].sort((a, b) => a! - b!)).toEqual(percentiles);
    // No strip dot carries a percentile, even Thin with its league-9
    // rows: the strip never ranks.
    for (const dot of season.reputationScatter.strip) {
      expect(dot.reputation).toBeNull();
    }
    // The uniform-targeting anchor: 20 targets over 65 opportunities
    // (Vet 10 + WomanVet 10 + NoDiv 20 + NoHistory 20 + Thin 5), and 20
    // targets over 85 points on the field.
    expect(season.reputationScatter.parity.opportunities).toBeCloseTo((20 / 65) * 100, 6);
    expect(season.reputationScatter.parity.points).toBeCloseTo((20 / 85) * 100, 6);
    db.close();
  });

  it("counts an unknown-division receiver's own catches in the scatter", () => {
    const db = buildFixtureStore([
      {
        league: 9,
        week: 1,
        points: [
          {
            offense: [
              { player: "OpenThrower", rules: [["COMPLETION", 500, 0]] },
              { player: "NoDiv", rules: [["CATCH", 500, 0]] },
              { player: "OpenPeer", rules: [["HOLD", 1000, 1]] },
            ],
            defense: [],
          },
        ],
      },
    ]);
    for (const name of ["OpenThrower", "OpenPeer"]) {
      db.prepare("UPDATE players SET division = 'open' WHERE name = ?").run(name);
    }
    const identities = identityMap([
      ["OpenThrower", "open"],
      ["OpenPeer", "open"],
    ]);
    const season = buildTargetingSeason(db, 9, targetFacts(db, identities), identities);
    // NoDiv caught the pass: their dot is on the strip (no reputation)
    // but its rate counts the catch and the one opportunity they had.
    const dot = season.reputationScatter.strip.find((entry) => entry.canonicalKey === "nodiv")!;
    expect(dot).toBeDefined();
    expect(dot.perOpp).toEqual({ targets: 1, opportunities: 1, per100: 100 });
    // The gender numbers are unchanged from when such events were
    // dropped wholesale: the event stays out of the headline, the flows,
    // and the expected-women share, because the receiver has no
    // division.
    expect(season.unadjusted.open).toEqual({ targets: 0, opportunities: 0, per100: null });
    expect(season.unadjusted.women).toEqual({ targets: 0, opportunities: 0, per100: null });
    expect(season.unadjusted.ratio).toBeNull();
    expect(season.genderFlows.find((flow) => flow.thrower === "open" && flow.receiver === "open")!.expected).toBe(0);
    db.close();
  });

  it("puts every dot on the strip when the season_skill table is empty", () => {
    const db = buildFixtureStore(SCATTER_GAMES.filter((game) => game.league === 10));
    const identities = identityMap(SCATTER_DIVISIONS);
    const season = buildTargetingSeason(db, 10, targetFacts(db, identities), identities);
    expect(season.reputationScatter.dots).toHaveLength(0);
    expect(season.reputationScatter.strip.length).toBeGreaterThan(0);
    expect(season.stripPlayers).toBe(season.reputationScatter.strip.length);
    db.close();
  });

  it("refreshes season_skill from the store as a side effect of buildTargetingData", () => {
    const db = buildFixtureStore(TWO_LEAGUES);
    const identities = identityMap([
      ["Ada", "open"],
      ["Ben", "open"],
      ["Cy", "open"],
      ["Dee", "women"],
    ]);
    buildTargetingData(db, identities);
    const rows = loadSeasonSkill(db);
    expect(rows.filter((row) => row.leagueId === 10)).toHaveLength(2);
    expect(rows.every((row) => row.source === "store")).toBe(true);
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
