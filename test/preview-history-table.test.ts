import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  appendHistory,
  latestHistory,
  openHistoryTable,
  previousEntry,
  rosterFromSignature,
  rosterSignature,
  rostersDiffer,
  type HistoryEntry,
} from "../src/preview/history-table.js";
import {
  hasPreviousReport,
  previousReport,
  rosterChangedSince,
  rosterMovesBetween,
} from "../src/preview/rosters.js";

/**
 * These tests use an in-memory store, never the real one. The history
 * table holds the report's memory, and a unit test that deleted from it
 * would destroy the user's record of their season.
 */
function openStore() {
  const db = new Database(":memory:");
  openHistoryTable(db);
  return db;
}

/**
 * A store with the `players` table the old id-format signatures need:
 * an id digest means nothing until the players table says who the ids are.
 */
function openStoreWithPlayers() {
  const db = openStore();
  db.exec(
    "CREATE TABLE players (player_id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL)",
  );
  const insert = db.prepare("INSERT INTO players (player_id, name, name_key) VALUES (?, ?, ?)");
  insert.run(1, "Kyle Hunter", "kyle hunter");
  insert.run(2, "Bryan Mendez", "bryan mendez");
  insert.run(3, "Sarah Thompson", "sarah thompson");
  return db;
}

const entry: HistoryEntry = {
  leagueId: 25,
  teamName: "Set Phasers to Huck (Nick)",
  entryType: "ingest",
  takenAt: "2026-11-08T10:00:00.000Z",
  rating: 65.42,
  pairCount: 24,
  sharedPointCount: 1504,
  sharedGameCount: 54,
  rosterSignature: "abc123",
  gameHighWater: 1017,
};

describe("openHistoryTable", () => {
  it("creates the table and is safe to run twice", () => {
    const db = openStore();
    openHistoryTable(db);
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='synergy_history'")
      .get();
    expect(row).toBeDefined();
    db.close();
  });
});

describe("appendHistory", () => {
  it("stores an entry and reads it back", () => {
    const db = openStore();
    appendHistory(db, [entry]);
    const stored = db.prepare("SELECT * FROM synergy_history").all() as Record<string, unknown>[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.team_name).toBe("Set Phasers to Huck (Nick)");
    expect(stored[0]!.league_id).toBe(25);
    expect(stored[0]!.rating).toBeCloseTo(65.42, 5);
    expect(stored[0]!.game_high_water).toBe(1017);
    db.close();
  });

  it("keeps many seasons apart", () => {
    const db = openStore();
    appendHistory(db, [
      { ...entry, leagueId: 25, teamName: "A" },
      { ...entry, leagueId: 26, teamName: "A" },
      { ...entry, leagueId: 26, teamName: "B" },
    ]);
    const rows = db
      .prepare("SELECT league_id, team_name FROM synergy_history ORDER BY league_id, team_name")
      .all() as { league_id: number; team_name: string }[];
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.league_id === 25)).toHaveLength(1);
    expect(rows.filter((r) => r.league_id === 26)).toHaveLength(2);
    db.close();
  });

  it("does not store the same league and team twice for one game mark", () => {
    const db = openStore();
    appendHistory(db, [entry]);
    appendHistory(db, [entry]);
    const count = db.prepare("SELECT COUNT(*) c FROM synergy_history").get() as { c: number };
    expect(count.c).toBe(1);
    db.close();
  });
});

describe("latestHistory", () => {
  it("returns the most recent entry per team for a league", () => {
    const db = openStore();
    appendHistory(db, [
      { ...entry, rating: 10, takenAt: "2026-11-01T00:00:00.000Z", gameHighWater: 1000 },
      { ...entry, rating: 20, takenAt: "2026-11-08T00:00:00.000Z", gameHighWater: 1017 },
    ]);
    const latest = latestHistory(db, 25);
    expect(latest.get("Set Phasers to Huck (Nick)")?.rating).toBeCloseTo(20, 5);
    db.close();
  });
});

describe("previousEntry", () => {
  it("finds the entry before the given game mark, ignoring other leagues", () => {
    const db = openStore();
    appendHistory(db, [
      { ...entry, rating: 10, takenAt: "2026-11-01T00:00:00.000Z", gameHighWater: 1000 },
      { ...entry, rating: 20, takenAt: "2026-11-08T00:00:00.000Z", gameHighWater: 1017 },
      { ...entry, leagueId: 26, rating: 99, gameHighWater: 1000 },
    ]);
    const previous = previousEntry(db, 25, "Set Phasers to Huck (Nick)", 1017);
    expect(previous?.rating).toBeCloseTo(10, 5);
    db.close();
  });

  it("is undefined when there is no earlier entry", () => {
    const db = openStore();
    expect(previousEntry(db, 25, "Nobody", 1017)).toBeUndefined();
    db.close();
  });
});

describe("a history table that predates the measure column", () => {
  it("is migrated, and its rows are labelled with the old measure", () => {
    const db = new Database(":memory:");
    // The shape the table had before the rating moved from hold-and-break
    // to whole salary.
    db.exec(`CREATE TABLE synergy_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      league_id INTEGER NOT NULL,
      team_name TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      taken_at TEXT NOT NULL,
      rating REAL NOT NULL,
      pair_count INTEGER NOT NULL,
      shared_point_count INTEGER NOT NULL,
      shared_game_count INTEGER NOT NULL,
      roster_signature TEXT NOT NULL,
      game_high_water INTEGER NOT NULL,
      UNIQUE (league_id, team_name, game_high_water)
    )`);
    db.prepare(
      `INSERT INTO synergy_history
         (league_id, team_name, entry_type, taken_at, rating, pair_count,
          shared_point_count, shared_game_count, roster_signature, game_high_water)
       VALUES (25, 'Set Phasers to Huck (Nick)', 'season_opening', '2026-11-08T00:00:00.000Z',
               65.42, 24, 1504, 54, 'abc123', 1017)`,
    ).run();

    // The read helpers must not fail on the old shape, and its rows must
    // not be read as if they were whole-salary ratings.
    expect(latestHistory(db, 25).size).toBe(0);
    expect(previousEntry(db, 25, "Set Phasers to Huck (Nick)", 1017)).toBeUndefined();

    openHistoryTable(db);
    const columns = db.prepare("PRAGMA table_info(synergy_history)").all() as { name: string }[];
    expect(columns.some((column) => column.name === "measure")).toBe(true);
    const rows = db.prepare("SELECT measure FROM synergy_history").all() as { measure: string }[];
    expect(rows[0]!.measure).toBe("hold_break");
    // The old rows are still there, and still invisible to the report.
    expect(rows).toHaveLength(1);
    expect(latestHistory(db, 25).size).toBe(0);
    // The table's unique key includes the measure, so a rating under the
    // old measure cannot block one under the current measure.
    appendHistory(db, [entry]);
    expect(
      db.prepare("SELECT COUNT(*) c FROM synergy_history WHERE league_id = 25").get(),
    ).toEqual({ c: 2 });
    db.close();
  });
});

describe("entries recorded under another measure", () => {
  it("ignores them when reading the history", () => {
    const db = openStore();
    db.prepare(
      `INSERT INTO synergy_history
         (league_id, team_name, entry_type, taken_at, rating, pair_count,
          shared_point_count, shared_game_count, roster_signature, game_high_water, measure)
       VALUES (25, 'Set Phasers to Huck (Nick)', 'ingest', '2026-11-01T00:00:00.000Z',
               65.42, 24, 1504, 54, 'abc123', 1000, 'hold_break')`,
    ).run();
    // A hold-and-break rating cannot be compared with a whole-salary one.
    expect(previousEntry(db, 25, "Set Phasers to Huck (Nick)", 1017)).toBeUndefined();
    expect(latestHistory(db, 25).size).toBe(0);
    db.close();
  });

  it("records the new measure beside the old one for the same games", () => {
    const db = openStore();
    db.prepare(
      `INSERT INTO synergy_history
         (league_id, team_name, entry_type, taken_at, rating, pair_count,
          shared_point_count, shared_game_count, roster_signature, game_high_water, measure)
       VALUES (25, 'Set Phasers to Huck (Nick)', 'season_opening', '2026-11-08T00:00:00.000Z',
               65.42, 24, 1504, 54, 'abc123', 1017, 'hold_break')`,
    ).run();
    appendHistory(db, [entry]);
    const rows = db
      .prepare("SELECT measure, rating FROM synergy_history ORDER BY measure")
      .all() as { measure: string; rating: number }[];
    // The old rating is left alone: it cannot be compared with the new
    // one, and the report reads only the current measure.
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.measure)).toEqual(["hold_break", "salary"]);
    // The report sees the current measure's figure.
    expect(previousEntry(db, 25, "Set Phasers to Huck (Nick)", 1018)?.rating).toBeCloseTo(65.42, 5);
    db.close();
  });
});

describe("rosterSignature", () => {
  it("is the same for a roster however its players are ordered", () => {
    expect(rosterSignature(["c", "a", "b"])).toBe(rosterSignature(["a", "b", "c"]));
  });

  it("differs when a player joins or leaves", () => {
    expect(rosterSignature(["a", "b", "c"])).not.toBe(rosterSignature(["a", "b", "d"]));
  });

  it("is built from the roster, not the store's coverage of it", () => {
    // A player who gains store history between two reports is not a
    // roster move, so the signature must not be over store ids.
    expect(rosterSignature(["kyle-hunter"])).toMatch(/^names:/);
  });
});

describe("rostersDiffer", () => {
  it("is false when the signatures are the same", () => {
    const db = openStore();
    expect(rostersDiffer(db, "names:a,b", "names:a,b")).toBe(false);
    db.close();
  });

  it("is true when a player joins or leaves", () => {
    const db = openStore();
    expect(rostersDiffer(db, "names:a,b", "names:a,b,c")).toBe(true);
    db.close();
  });

  it("meets the two formats in the players table", () => {
    // The old format held store player ids; the players table resolves
    // them to the same people the names: format names by identity key.
    // A report that straddles the format change must still be able to
    // say whether the roster moved, or every trade in that window is
    // invisible to it.
    const db = openStoreWithPlayers();
    expect(rostersDiffer(db, "names:kyle hunter,bryan mendez", "1,2")).toBe(false);
    expect(rostersDiffer(db, "names:kyle hunter,bryan mendez,sarah thompson", "1,2")).toBe(true);
    expect(rostersDiffer(db, "names:kyle hunter", "1,2")).toBe(true);
    expect(rostersDiffer(db, "1,2", "names:kyle hunter")).toBe(true);
    db.close();
  });
});

describe("rosterFromSignature", () => {
  it("reads the names format straight into identity keys", () => {
    const db = openStore();
    expect(rosterFromSignature(db, "names:kyle hunter,bryan mendez")).toEqual([
      { key: "kyle hunter", name: undefined },
      { key: "bryan mendez", name: undefined },
    ]);
    db.close();
  });

  it("resolves the old id format through the players table", () => {
    const db = openStoreWithPlayers();
    expect(rosterFromSignature(db, "2,1")).toEqual([
      { key: "bryan mendez", name: "Bryan Mendez" },
      { key: "kyle hunter", name: "Kyle Hunter" },
    ]);
    db.close();
  });

  it("falls back to the identity key when the players table does not name a person", () => {
    const db = openStore();
    expect(rosterFromSignature(db, "names:ghost-player")).toEqual([
      { key: "ghost-player", name: undefined },
    ]);
    db.close();
  });
});

describe("previousReport", () => {
  it("skips the entry at the current game mark, so a re-render compares with the report before it", () => {
    const db = openStore();
    appendHistory(db, [
      { ...entry, rating: 10, gameHighWater: 1000 },
      { ...entry, rating: 20, gameHighWater: 1017 },
    ]);
    // The current report sits at 1017, so the comparison is against the
    // entry at 1000, not against the current report's own row.
    expect(previousReport(db, 25, entry.teamName, 1017)?.rating).toBeCloseTo(10, 5);
    db.close();
  });

  it("finds the entry at the current mark when there is nothing below it", () => {
    const db = openStore();
    appendHistory(db, [{ ...entry, rating: 20, gameHighWater: 1017 }]);
    // Only one report exists, so there is nothing earlier to compare
    // against: the caller must not treat the report as its own
    // comparison.
    expect(previousReport(db, 25, entry.teamName, 1017)).toBeUndefined();
    db.close();
  });

  it("reports that a comparison exists once there is an earlier report", () => {
    const db = openStore();
    expect(hasPreviousReport(db, 25, entry.teamName, 1017)).toBe(false);
    appendHistory(db, [{ ...entry, rating: 20, gameHighWater: 1017 }]);
    // The only row is the current report's own, which is still a
    // previous report: the card says no change since the last report.
    expect(hasPreviousReport(db, 25, entry.teamName, 1017)).toBe(true);
    appendHistory(db, [{ ...entry, rating: 10, gameHighWater: 1000 }]);
    expect(hasPreviousReport(db, 25, entry.teamName, 1017)).toBe(true);
    db.close();
  });
});

describe("rosterChangedSince", () => {
  it("is false when the roster is the same as it was", () => {
    const db = openStore();
    appendHistory(db, [{ ...entry, rosterSignature: "1,2,3", gameHighWater: 1017 }]);
    expect(rosterChangedSince(db, 25, entry.teamName, 1017, "1,2,3")).toBe(false);
    db.close();
  });

  it("is true when the roster changed at the same game mark", () => {
    // A trade before the next ingest: the games have not advanced, but
    // the people on the roster have, and the card must say so.
    const db = openStore();
    appendHistory(db, [{ ...entry, rosterSignature: "1,2,3", gameHighWater: 1017 }]);
    expect(rosterChangedSince(db, 25, entry.teamName, 1017, "1,2,4")).toBe(true);
    db.close();
  });

  it("is true when the roster changed in an earlier report too", () => {
    const db = openStore();
    appendHistory(db, [
      { ...entry, rosterSignature: "1,2,3", gameHighWater: 1000 },
      { ...entry, rosterSignature: "1,2,3", gameHighWater: 1017 },
    ]);
    expect(rosterChangedSince(db, 25, entry.teamName, 1017, "1,2,4")).toBe(true);
    db.close();
  });

  it("is false when there is no history to compare against", () => {
    const db = openStore();
    expect(rosterChangedSince(db, 25, entry.teamName, 1017, "1,2,4")).toBe(false);
    db.close();
  });

  it("compares across the two signature formats through the players table", () => {
    // The opening entry was recorded before the signature was built
    // from the roster itself. Its ids still name the same people the
    // players table knows, so the formats can be bridged and a trade
    // that happened in that window is still reported.
    const db = openStoreWithPlayers();
    appendHistory(db, [{ ...entry, rosterSignature: "1,2", gameHighWater: 1017 }]);
    expect(rosterChangedSince(db, 25, entry.teamName, 1017, "names:kyle hunter,bryan mendez")).toBe(
      false,
    );
    expect(rosterChangedSince(db, 25, entry.teamName, 1017, "names:kyle hunter")).toBe(true);
    db.close();
  });
});

describe("rosterMovesBetween", () => {
  it("names the players who joined and left, whichever format the stored entry is in", () => {
    const db = openStoreWithPlayers();
    appendHistory(db, [{ ...entry, rosterSignature: "1,2", gameHighWater: 1017 }]);
    expect(
      rosterMovesBetween(db, { ...entry, rosterSignature: "1,2" }, [
        "Bryan Mendez",
        "Sarah Thompson",
        "Nicole Rideout",
      ]),
    ).toEqual({ joined: ["Sarah Thompson", "Nicole Rideout"], left: ["Kyle Hunter"] });
    db.close();
  });

  it("returns no moves when the roster is the same", () => {
    const db = openStoreWithPlayers();
    appendHistory(db, [{ ...entry, rosterSignature: "1,2", gameHighWater: 1017 }]);
    expect(
      rosterMovesBetween(db, { ...entry, rosterSignature: "1,2" }, ["Kyle Hunter", "Bryan Mendez"]),
    ).toEqual({ joined: [], left: [] });
    db.close();
  });

  it("keeps a name it cannot resolve rather than dropping the person", () => {
    const db = openStore();
    appendHistory(db, [{ ...entry, rosterSignature: "names:ghost-player", gameHighWater: 1017 }]);
    expect(
      rosterMovesBetween(db, { ...entry, rosterSignature: "names:ghost-player" }, ["Kyle Hunter"]),
    ).toEqual({ joined: ["Kyle Hunter"], left: ["ghost-player"] });
    db.close();
  });
});

describe("reading a store with no history table", () => {
  it("returns nothing rather than failing", () => {
    // A store that has never recorded a report has no history table, and
    // the read helpers must not try to create one.
    const db = new Database(":memory:");
    expect(latestHistory(db, 25).size).toBe(0);
    expect(previousEntry(db, 25, "Nobody", 1017)).toBeUndefined();
    db.close();
  });
});
