import type { ApiGame, ApiStatLine, GamePayload, SupportedLeague } from "parity-mcp/domain/types";
import type { DataSource, LeagueRef, ListGamesOptions } from "parity-mcp/data/source";
import { canonicalizeGame } from "parity-mcp/data/normalize";

/** The league the synthetic games below belong to. */
export const league24: SupportedLeague = {
  id: 24,
  name: "Winter Indoor Parity 2026",
  statValues: "v2",
  lineSize: 6,
  salaryCalc: "pro_rate",
};

/** A stat line with every dimension zero except the ones a test names. */
export function statLine(pay: number, overrides: Partial<ApiStatLine> = {}): ApiStatLine {
  return {
    goals: 0,
    assists: 0,
    second_assists: 0,
    d_blocks: 0,
    completions: 0,
    throw_aways: 0,
    threw_drops: 0,
    catches: 0,
    drops: 0,
    pulls: 0,
    callahan: 0,
    o_points_for: 0,
    o_points_against: 0,
    d_points_for: 0,
    d_points_against: 0,
    points_played: 0,
    pay,
    team: null,
    ...overrides,
  };
}

/**
 * A one-point game whose only event is a naked drop: a drop with no pass
 * before it, the shape the live API paid as a drop (league 25, games
 * 31875fed and 32e9486f). The stat line carries the drop and the -4,000 it
 * cost, so the game reconciles and ingests.
 */
export function nakedDropGame(overrides: Partial<ApiGame> = {}): ApiGame {
  return {
    id: "drop-game",
    league_id: 24,
    status: "final",
    week: 3,
    homeTeam: "Home",
    awayTeam: "Away",
    homeRoster: [],
    awayRoster: [],
    homeScore: 0,
    awayScore: 0,
    points: [
      {
        offensePlayers: ["Ann"],
        defensePlayers: ["Bo"],
        events: [
          {
            type: "DROP",
            firstActor: "Bo",
            secondActor: null,
            timestamp: "3/15/2026, 6:13:40 PM",
          },
        ],
      },
    ],
    stats: {
      Ann: statLine(0),
      Bo: statLine(-4000, { drops: 1 }),
    },
    ...overrides,
  };
}

/** A source that serves the naked-drop game and nothing else. */
export class NakedDropSource implements DataSource {
  async listSupportedLeagues(): Promise<SupportedLeague[]> {
    return [league24];
  }

  async listGames(_leagueRef: LeagueRef, _options?: ListGamesOptions): Promise<ApiGame[]> {
    return [nakedDropGame()];
  }

  async getGame(_leagueRef: LeagueRef, gameId: number | string): Promise<GamePayload> {
    if (String(gameId) !== "drop-game") {
      throw new Error(`game ${String(gameId)} not found`);
    }
    return canonicalizeGame(nakedDropGame(), league24);
  }
}
