# parity-synergy spec

SQLite-backed teammate and opponent synergy analysis for Parity ultimate: a fact store, a CLI, a local MCP server, and a static pre-game report site. The site also carries a season-by-season targeting-fairness report (6.7).

Last verified 2026-11-30 against the code, the live store `parity-synergy.db`, and the `site\` output. Sections 6.6 and 6.7 were added and implemented on 2026-11-30. Where this file and any older document disagree, this file wins. Where this file and the code disagree, the code wins and this file is wrong.

## 1. Conventions in this file

- Paths are relative to `D:\Code\Parity\parity-synergy` unless absolute.
- "Store" means `parity-synergy.db`. "API" means the Parity API at `https://parity.kevinhughes27.workers.dev`.
- Volatile figures (game counts, ratings, correlations) are stated only where verified on 2026-11-28 and are labelled as such. Everything else is described by mechanism.
- Section 9 records why things are the way they are. Section 10 records traps.

## 2. What the project is

Three outputs over one SQLite store, wired into OpenCode.

| Output | Entry point | Purpose |
|---|---|---|
| CLI | `node dist/cli.js <subcommand>` (`bin`: `parity-synergy`) | Ingest games, query pairs and opponents, export CSV, build the report site |
| MCP server | `node dist/mcp/index.js` (`npm run mcp`) | Six read-only `synergy_*` tools over the store, over stdio |
| Site | `site\` folder, built by `preview` | One pre-game HTML report per league per week, plus a landing page and a targeting-fairness report |

The questions it answers:

1. Which pairs of players lift each other up or drag each other down (teammate effects)?
2. Which opposing players suppress or inflate a player's production (opponent effects)?
3. For a roster: how much do its players earn per point alongside each other, compared with what each earns alone (the team synergy rating)?
4. Are Women targeted as often as Open players, and does reputation explain who gets targeted (the targeting-fairness report, 6.7)?

The effects are descriptive, not predictive. The audience is a league that checks numbers by hand, so transparency and sample sizes outrank sophistication.

### Layout and dependencies

| Item | Location |
|---|---|
| Repo | `D:\Code\Parity\parity-synergy` (remote `github.com/andrewanderson/parity-synergy`) |
| Sibling API reader | `D:\Code\Parity\parity-mcp`, a required sibling: `package.json` declares `"parity-mcp": "file:../parity-mcp"` |
| Shared OpenCode config | `D:\Code\Parity\opencode.jsonc` and `D:\Code\Parity\AGENTS.md` |
| This project's own OpenCode config | `opencode.jsonc` (registers the synergy MCP, see section 7) |
| Store | `parity-synergy.db` at the project root (`src\paths.ts` resolves it from the file's location, not the working directory) |

Older docs say `D:\Code\parity-synergy`. That path is wrong.

Source layout:

| Path | Responsibility |
|---|---|
| `src\store\schema.ts` | DDL, the two effect views, migrations |
| `src\store\db.ts` | `openDb` (migrates), `openExistingDb` (does not), `storeFileState` |
| `src\store\ingest.ts` | Fetch, reconcile, write one game; the rejection gate |
| `src\store\facts.ts` | `writeGameFacts`: all point-level rows for one game |
| `src\store\baselines.ts` | Player identity, exact baseline recompute |
| `src\store\gameIds.ts` | External id normalization and internal id resolution |
| `src\verify\reconcile.ts` | Salary and per-point stat reconciliation against the API |
| `src\query\pairs.ts`, `opponents.ts`, `teams.ts` | Query layer shared by the CLI and the MCP |
| `src\mcp\server.ts`, `index.ts` | The synergy MCP server and its stdio entry |
| `src\cli.ts` | The CLI |
| `src\preview\*` | Rating arithmetic, windowed reads, roster resolution, history, charts, HTML, site builder, targeting-fairness report (measures, reputation, scatter) |
| `scripts\*` | `backfill-weeks.mts`, `verify-all-games.mts`, `repin-live-snapshot.ts`, `backfill-season-skill.mts` (pre-17 `season_skill` from the API), `validate-reputation.mts` (validation gate) |

### The parity-mcp boundary

This project never calls the API directly and never re-implements parity-mcp's derivations (canonicalization, salary ledger, per-point stats, player normalization, team resolution). It imports them through parity-mcp's subpath exports (`parity-mcp/data/api`, `data/source`, `data/normalize`, `domain/types`, `engine/pointStats`, `engine/salary`, `server`). It must not import the package root: `src/index.ts` in parity-mcp starts a stdio server on import, and the package `main` is `dist/lib.js` for that reason. parity-mcp must be built before this project builds.

What this project needed added to parity-mcp, all done: the `parity_get_point_stats` tool and a public importable surface; the salary BREAK fix (section 9.6); `getTeamRoster` returning typed rosters; game ids widened to `number | string` for UUIDs.

Added and implemented 2026-11-30: a shared player identity overlay lives in `parity-data\player-identities.json` and is loaded through a parity-mcp subpath export. Section 6.6 defines it.

## 3. Data store

### 3.1 Current scope

Verified 2026-11-28: 346 games, leagues 17 through 25. League 25 holds 12 games, all keyed by UUID external ids (three weeks played, so the next report is week 4). Leagues 17 to 24 use numeric external ids. Leagues 10 to 16 are not in the store. Earlier docs state 154 games (leagues 20 to 24) or 334 (leagues 17 to 24); both are superseded.

Scope history: leagues 20 to 24 were the first build (154 games, zero rejections). Leagues 17 to 19 were added on 2026-11-08 (180 games, zero rejections) so that returning players' baselines rest on their career and not a short recent stint; six league-25 players had no history at all before that. Leagues 10 to 16 remain a user decision. League 11 uses a different salary calculation (`sum_rate`) that the ingest gate has never been exercised against, so ingesting it needs a validation step first.

`games.date` is nullable and was null for every game checked in early November. No logic uses dates. Windows use `game_id`. When the user says "week" they mean "the latest set of games".

### 3.2 Schema

`SCHEMA_VERSION` is 2 (`schema_meta`). `openDb` runs `migrate` on every open: it applies the DDL (`IF NOT EXISTS`), runs the external-id migration, drops and recreates both views, and upserts the version, all in one transaction. The database runs in WAL mode with foreign keys on.

| Table | Key | Content |
|---|---|---|
| `games` | `game_id` INTEGER PK | `league_id`, `week`, `date`, `home_team`, `away_team`, scores, `salary_rules_version`, `imported_at`, `external_id` TEXT NOT NULL. Unique index `idx_games_external` on (`league_id`, `external_id`) |
| `players` | `player_id` AUTOINCREMENT; `name_key` UNIQUE | Display `name`, `name_key` (lowercase, terminal `(S)` substitute marker stripped), `is_substitute`, `division` (`open`, `women`, or NULL for unknown). First recorded name and substitute flag win. Division is written only when the row is first created |
| `points` | `point_id` AUTOINCREMENT; UNIQUE (`game_id`, `point_number`) | `offense_team`, `defense_team` (resolved from the first player on each recorded line, NULL when unresolvable), `duration_sec`. Cascades from `games` |
| `appearances` | (`point_id`, `player_id`) | `line` (`offense` or `defense`), `is_substitute`, `touches` (events the player acted in), `line_changed` |
| `appearance_metric` | (`point_id`, `player_id`, `metric`) | Long format. `salary` for every appearance (0 when nothing earned). The ten stat metrics (`goals`, `assists`, `second_assists`, `d_blocks`, `completions`, `catches`, `drops`, `throw_aways`, `threw_drops`, `pulls`) only for players with at least one touch |
| `salary_rule` | (`point_id`, `player_id`, `rule_name`) | Per-rule summed amount. The rule rows of a player-point sum to its `salary` metric |
| `salary_components` | none | One row per rule application with `event_index`, so any salary figure is auditable |
| `opponent_weight` | (`point_id`, `player_id`, `opponent_id`) | `weight`, `weighting` (`involvement` or `equal`). Written in both directions |
| `player_baselines` | (`player_id`, `metric`) | `points`, `total`, `mean`. The only materialized derived table |
| `ingest_log` | none | `game_id` (NULL for a rejection), `status` (`ok` or `rejected`), `reason`, `checked_at`, `external_id` |
| `synergy_history` | `id`; UNIQUE (`league_id`, `team_name`, `game_high_water`, `measure`) | Report memory, see 6.4. Created on demand by the preview code, not by `migrate`, and not covered by `SCHEMA_VERSION` |

Views: `pair_effects` and `opponent_effects` (section 4). Indexes: `appearances(player_id)`, `appearance_metric(player_id, metric)`, `opponent_weight(opponent_id)`, `points(game_id)`, `salary_rule(player_id, rule_name)`, plus the primary keys.

Line membership is not possession. A point records one O-line and one D-line, but possession flips on turnovers, so a recorded D-line player can score and a recorded O-line player can block. Stat attribution is per event, not per line. HOLD and BREAK are line-wide: HOLD goes to every player on the recorded O-line when it scores, BREAK to every player on the recorded D-line when it forces the turnover, so a player who never touches the disc still earns both. Two players on the same recorded line on a point are teammates; on opposite lines, opponents.

Salary rule amounts, owned by parity-mcp (`rulesName` `parity-v2`, `rulesVersion` 1): GOAL 10000, ASSIST 10000, SECOND_ASSIST 8000, DEFENSE 8000, COMPLETION 500, CATCH 500, HOLD 1000, BREAK 2000, THROWAWAY -5000, THREW_DROP -1000, DROP -4000.

### 3.3 Game ids: internal id and `external_id`

The API reports game ids as strings. Older leagues use a run of digits (`"1000"`). League 25 uses UUIDs (`"e5df9c1f-b861-4dc9-bf9f-2514abebb3e9"`). The original code coerced ids with `Number(...)`, which gave `NaN` for a UUID (the fetch became `GET /api/25/games/NaN`, a 404), and `games.game_id INTEGER PRIMARY KEY` rejects a UUID string. The fix (commit `7988c81`, "store games the API identifies by UUID") is the model below.

- `games.game_id` is the store's own integer id. `games.external_id` holds the API's id as text, unique per league.
- `ingest_log.external_id` records the API id. `ingest_log.game_id` is NULL for a rejected game: a rejected game has no stored game, and claiming an id would let another game take it later and make the log name the wrong game.
- `normalizeExternalGameId`: a number stays a number; a string of digits becomes a number; anything else stays the trimmed string. The same normalization is used on lookup and on write, so both name the same game. The API is still asked for the game by the id it reported, not the normalized one.
- `resolveGameId(db, league, external)` picks the internal id in this order: (1) reuse the row with this `external_id` in this league (what makes re-ingest replace rather than duplicate); (2) if the id is numeric and that integer is free in `games.game_id`, use it, so legacy games keep the ids they always had; (3) otherwise `MAX(game_id) + 1`.
- Internal ids must stay chronological: the rating windows read `game_id` ordering and `MIN`/`MAX(game_id)` as boundaries. `ingestLeagues` therefore stores a league's games in week order whatever order the API lists them in.
- Migration (`migrateExternalIds`, `src\store\schema.ts`): on a store written before this change, add `games.external_id` with default `''` and backfill it from `CAST(game_id AS TEXT)`; rebuild `ingest_log` (SQLite cannot drop NOT NULL) copying rows in original order and backfilling `external_id`; then create `idx_games_external`. The unique index is created in the migration, not the DDL, because the DDL runs before the column exists on an old store.
- Consequence: for league 25, internal ids are not API ids. CLI ingest output prints external ids.

### 3.4 Ingest flow

`ingestLeagues` walks the requested leagues in ascending order, lists each league's games through the source, optionally keeps only one `week`, sorts by week, and calls `ingestGame` for each, awaiting each in turn. `onProgress` fires per game.

`ingestGame` for one game:

1. Resolve the internal id (3.3).
2. Fetch the game by its reported id; `assembleFullGame` builds the salary ledger and interactions; `buildPointStats` builds per-point stat counts.
3. Collect `DROP_WITHOUT_PASS` anomalies from both. They are reported, never repaired: the game still lands, and the CLI prints a warning line saying the API paid it as a drop.
4. Gate 1, `reconcileSalary`: every API stats player's `pay` must equal the derived ledger total. A salary-rule change must never enter the store.
5. Gate 2, `reconcilePointStats`: derived totals must equal the API's game-level stats on all ten dimensions (goals, assists, second assists, d-blocks, completions, catches, drops, throwaways, threw-drops, pulls).
6. A failed gate writes only an `ingest_log` rejected row (outside the facts transaction, so no partial facts) and returns `rejected`.
7. Otherwise, in one transaction: `writeGameFacts` (delete the game's existing rows, insert everything for this game, append an `ok` log row), then `recomputeBaselines` for exactly the players touched (appearing now, plus players removed from a re-ingested version).

A source error (fetch fails, game absent) is not a rejection. Nothing is logged, the error propagates, and the run stops. A rejection means the data was fetched and failed to reconcile.

`writeGameFacts` details that matter downstream:

- Players are identified by `name_key`. A player recorded on both lines of one point gets one appearance, on `offense`.
- An event actor on neither recorded line (a mid-point substitution; the app mutates the saved line arrays in place) gets an appearance with `line_changed = 1`. The side comes from parity-mcp's team resolution: the side whose recorded team equals the actor's resolved team, falling back to `defense` when the point's teams are missing or equal or the actor resolves to neither. Such players form no teammate pairs (both views and the window queries filter `line_changed = 0`), but they are opponents of the other side.
- An outside-line actor whose only event earned nothing (a pull) has no ledger entry and gets salary 0. The writer does not throw.
- Opponent weights are written both ways over the appearance lines. For each player, the weights over the opposing side sum to 1: each opponent's `touches` divided by the side's touch total (`weighting = involvement`). An opponent with zero touches gets weight 0. If the whole opposing side has zero touches, weights are equal (`weighting = equal`). A player is never their own opponent.
- Re-ingesting a stored game changes nothing but `ingest_log`, which gains a row each time.

### 3.5 Source data facts

- API: `GET /api/{leagueId}/games/{gameId}` returns `homeTeam`, `awayTeam`, rosters, scores, `points[]` (`offensePlayers`, `defensePlayers`, `events[]`), and `stats` per player (including `pay` and `team`). `GET /api/{leagueId}/teams` returns the current rosters. Every event has exactly four keys: `type`, `firstActor`, `secondActor`, `timestamp`. There is no per-event line data anywhere. Event types: PULL, PASS, POINT, DEFENSE, THROWAWAY, DROP. Leagues 21 and 22 omit `secondActor` on single-actor events; 23 and later send `null`. parity-mcp handles both.
- League ids are canonical. Names are not unique: leagues 21 and 22 share a name.
- Upstream: `github.com/kevinhughes27/parity-server` (`server/db.py` `STAT_VALUES`, `server/stats_calculator.py`) and `github.com/kevinhughes27/parity-parser`.
- Recorded lines were checked at first ingest for leagues 20 to 24: every point's offence row belongs to one team and its defence row to the other.
- A point's saved lines are the lines for the rest of the point after any substitution. In league 24, 10 of 796 points (1.3%) had an event actor on neither saved line.
- HOLD and BREAK are line-wide binaries. League 24 had 506 holds and 290 breaks over 796 points, each paid to the whole line. Two league-24 points record a 7-player O-line (games 1013 point 40 and 1014 point 11), so those holds paid 7 players. The store is faithful to the source.
- The API publishes every player's `pay` and `salary_per_point` publicly with no login.

## 4. Metrics

### 4.1 Baselines

`player_baselines` holds one row per player per metric: `salary`, each stat metric, and `salary:<RULE>` for each salary rule. `points` is the player's appearance count across the whole store (one per point; both-lines players count once). `total` sums the metric over all of the player's appearances. `mean = total / points`, recomputed from facts on every update, never accumulated. A player with no appearances has no rows. Stat metrics are written only for appearances with touches, so their mean is per appearance point, not per touched point.

Baselines are per player over the whole store. There is no role, division, substitute, or season split.

### 4.2 Why views

A residual is `actual - baseline`, and the baseline shifts when a game is added. Storing residuals would rewrite a player's history on every ingest. So the store holds facts plus baselines, and `pair_effects` and `opponent_effects` are SQL views. Ingesting a game inserts that game's rows and recomputes baselines for only the players in it; every effect is correct immediately and no historical row is rewritten. A view query is heavier than an indexed lookup, so leaderboard queries filter, order, and limit in SQL.

### 4.3 Pair (teammate) effects

`pair_effects` has one row per unordered teammate pair. A teammate pair is two appearances on the same point, same `line`, both `line_changed = 0`. Line types are blended: `points_together` counts every shared point regardless of which line. Columns are keyed by `name_key`: `player_a` is the lower key, and every `a_` column belongs to that player.

For a pair sharing `n` points:

```
a_delta        = a_salary_with_b - a_baseline * n
a_shrunk_delta = a_delta * n / (n + 8)
```

The same form, without shrinkage, exists for every stat metric and for the rule columns (`a_goals_delta`, `a_assists_delta`, `a_hold_delta`, `a_break_delta`, `a_goal_delta` (GOAL rule), `a_defense_delta` (DEFENSE rule), and so on, each with a `b_` twin). The two families differ: `*_goals_delta` is a raw stat count, `*_goal_delta` is the salary rule's amount. Shrinkage constant k = 8 (a pair needs about 8 shared points before its delta counts for half its raw value). Pairs below 5 shared points (`MIN_SHARED_POINTS`) are excluded from every report surface.

Negative metrics (`throw_aways`, `drops`, `threw_drops`) are reported separately: `a_negative_rate_with_b` and `a_negative_rate_baseline` are negative events per point. A pair is `risky` (in `evaluate`) when either member has a positive salary delta and a negative rate with the partner above their own baseline. A player can score more with a partner and still be a bad partner; averaging that away would mislead.

The view also carries `first_game_id`, `last_game_id`, and both members' display names.

### 4.4 Opponent effects

`opponent_effects` has one directed row per (affected player, opponent) who faced each other on opposite lines, including outside-line actors. Per point: `residual = salary - baseline_mean`, `credit = residual * weight`, where `weight` comes from `opponent_weight` (4.5). Then:

```
affected_delta = SUM(credit) / SUM(weight)     (total_credit / weighted_points)
```

Negative means the opponent suppressed the player. There is no centring term. `points_against` counts distinct points. Eleven rule columns (`goal_delta`, `assist_delta`, `second_assist_delta`, `defense_delta`, `hold_delta`, `break_delta`, `throw_away_delta`, `completion_delta`, `catch_delta`, `drop_delta`, `threw_drop_delta`) are in the headline's unit (credit per weighted point) and sum to `affected_delta`, so a reader can reconcile a printed row by hand. `total_credit` and `weighted_points` are both exposed. Suppression is measured on whole salary, so it already includes denied holds and breaks, outscored possessions, and mistakes under pressure.

Accepted limitation: a player's baseline includes the points where the measured opponent was present, which shrinks the measured effect. The alternative (excluding the measured opponent from the baseline) is not implemented, in exchange for a baseline that accretes monotonically.

Teammate and opponent are different relations. Trades mean the same pair can be both across a store, so the two views are separate and their numbers are never summed or mixed.

### 4.5 Opponent weights

A weight is the opponent's share of the opposing side's touches on that point (an event with two actors counts for both). It is derived from the event stream, not from line membership, because possession flips mid-point. Weights are metric-independent and stored at ingest. Details in 3.4.

### 4.6 Whole-store versus windowed

The store's views use whole-store baselines, so their figures change on every ingest. The report needs figures that change only when its window changes, so `src\preview\history.ts` recomputes the same quantities over a window (`Window`: `baselineMaxGameId`, `sharedMaxGameId`, both exclusive). `allTimeWindow` is every game in the store; `windowBeforeLeague` is every game before a league's first `game_id`. `windowedOpponentEffects` mirrors the view's calculation; a live test pins that it agrees with `opponent_effects` over the whole store (within 1 salary unit).

### 4.7 Team synergy rating (preview)

Measure: whole-salary excess per shared point. Mechanism, in `src\preview\rating.ts`:

- Baseline: `salaryBaseline = salaryTotal / appearanceCount` over the window (whole salary per appearance point, 0 with no appearances).
- Pair excess for one member: `(member's salary on the shared points / n) - member's salaryBaseline`. Every salary rule counts. The two members' excesses are different numbers about different people.
- A pair qualifies at 5 or more shared points (`RATING_MIN_SHARED_POINTS`), same line, both `line_changed = 0`, and both members on the roster.
- Player rating (`excessPerPoint`): the mean of that player's excess over their qualifying teammates, each weighted by `n / (n + 8)` (`RATING_SHRINKAGE_K`).
- Team rating: the mean of its contributing players' ratings, so each player counts once however many teammates they have and thin pairings count for less. Each unordered pair is expanded into both directions so every player rates from their own side.
- Counts reported with every rating: `pairCount`, `sharedPointCount`, shared games (distinct games containing a qualifying pairing), players in the store (roster players with store history) and `contributingPlayers` (players with at least one qualifying pair). The last two differ: a player can be in the store yet never have shared a line with a teammate on the current roster. Never conflate them.
- Thinness: `THIN_RATING_SHARED_POINTS` = 2000 and `THIN_PAIR_GAMES` = 5. A card under 2000 shared points shows a small-sample note with the share of its weight on pairings under 5 shared games (`thinWeightShare`).
- The pairing boxes on a card rank pairs by `pairExcess` (the mean of the two excesses) and print the sum, the "combined excess per shared point". The sum is exactly twice the mean, so the ordering is identical.
- A roster with no contributing player shows "no rating", never zero.

Published statistics (`src\preview\stats.ts`, `computeRatingStats`) are computed at build time:

- Rating versus point differential (Pearson) and rating versus amount of shared history (Spearman), over the reference leagues 21 to 24: one team-league per distinct team name per league (41 when recorded on 2026-11-08, not re-derived since), each rated from the history before its own league began. Point differential uses the game's own `home_team`/`away_team` and score. Both are weak and negative with the current measure. As recorded in `test\fixtures\live-store.json` on 2026-11-21 they were -0.187 and -0.324. Treat these as a dated reading, not a constant.
- Median game margin, count of games decided by 3 or fewer, and store counts (games, points, players) are store-wide and drift on every ingest.
- A rating's spread is wider where the evidence is thinner: team-leagues with the fewest shared points hold both the highest and the lowest ratings. So a thin rating is not a rating near zero, and the page says so.
- Reliability is deliberately not measured or published (9.3).

### 4.8 Invariants worth testing

These come from the original review lists and still describe correct behaviour:

- A pair under 5 shared points never appears in a report, at any `--min-points`.
- A player on both lines of a point gets one appearance and counts once in baselines.
- A player on a line with no stats entry still gets an appearance with salary 0.
- A game ingested twice does not double any count, baseline total, or `points_together`.
- A baseline `mean` equals `total / points` after every ingest.
- Opponent weights for a player on a point sum to 1 across the opposing side.
- The per-rule salary decomposition of a player-point sums to its `salary` metric (zero mismatches verified on the store).
- Ingesting one game changes no pair or opponent effect except through the updated baselines of players who appeared in it.
- Names resolve case-insensitively with a terminal `(S)` stripped, to one identity.
- A pass followed by a drop by the receiver awards no COMPLETION or CATCH; a missing actor never crashes derivation or fabricates a stat. (Owned by parity-mcp's `buildPointStats`.)

## 5. CLI reference

Run from the project root as `node dist/cli.js <subcommand> [flags]` after `npm run build`, or `npm run dev -- <subcommand>` through `tsx`. `npm run ingest -- ...` is a `tsx` shortcut for `ingest`. Output is collected by `run()` and printed by the entry point; usage errors and failures exit 1 with the message on stderr. Unknown flags are errors, not warnings. Every subcommand accepts `--db <path>`. When `run` creates a store that did not exist, the first stdout line says so.

Seven subcommands:

| Subcommand | Flags | Behaviour |
|---|---|---|
| `ingest` | `--leagues 20,21,...` (required, digits only), `--week <n>`, `--base-url <url>`, `--db` | Fetch, reconcile, and store each listed game (section 3.4). `--week` limits each league to that week (must be at least 1; prints `no games in week n` if none). Prints one `ok <external id>` or `rejected <id>: <reason>` line per game, a warning line per anomaly, and `ingested N games, rejected M[, K anomalies]` |
| `leaderboard` | `--metric salary`, `--min-points 8`, `--limit 50`, `--db` | Teammate pairs at or above the floor, ordered by the metric's `a_` column (see section 10.7). Metrics: `salary` (orders by `a_shrunk_delta`), `goals`, `assists`, `second_assists`, `d_blocks`, `completions`, `throw_aways`, `threw_drops`, `catches`, `drops`, `pulls`, `hold`, `break`. The effective floor is `max(--min-points, 5)`. An unknown metric is an error naming the set. `--limit` must be at least 1 |
| `pair <a> <b>` | `--db` | Full `pair_effects` row at full precision, in either name order; exit 1 if the pair never shared a point |
| `opponents <player>` | `--min-points 5`, `--db` | Suppression rows for one player, most suppressing first (`affected_delta` ascending), with `total_credit`, `weighted_points`, and the eleven rule deltas. Exit 1 if the player is not in the store; an empty report is a different outcome |
| `evaluate --team "A,B,C"` | `--db` | Pairs among the resolved players (at least 5 shared points), the risky subset, and a rough team total. Unknown names go to stderr; the evaluation of the rest still succeeds |
| `export-csv --table <t> --out <path>` | `--db` | Every column of `pair_effects`, `opponent_effects`, or `player_baselines` as CSV with full precision. The table name is checked against that allowlist before it reaches SQL |
| `preview` | `--out <folder>` (default `site`), `--league 25`, `--base-url <url>`, `--db` | Build the report for the league into `<folder>\<league>\week<n>.html`, regenerate the targeting-fairness report into `<folder>\targeting-fairness.html` (6.7), regenerate `<folder>\index.html`, record history if warranted (section 6). Prints the base URL used, the league, the page path and size, the landing path, and what was recorded. Opens the store without migrating |

Base URL precedence for `ingest` and `preview`: `--base-url`, then the `PARITY_API_BASE_URL` environment variable, then `http://localhost:8000`. The default is wrong for the live API. Always pass `--base-url https://parity.kevinhughes27.workers.dev` or set the variable.

Typical weekly update: `ingest --leagues 25 --base-url <live>` (or `--week <n>`), then `preview --base-url <live>`. Trades need only a re-run of `preview`, which re-fetches rosters.

## 6. Site output and preview generation

### 6.1 Build

`preview` calls `buildSite` (`src\preview\site.ts`), which calls `buildReport` (`src\preview\index.ts`).

- The page for league `L` is written to `<out>\L\week<N>.html`, where `N` is the highest stored week for `L` plus one: the week about to happen, because the report is shared before the games are played. A league with no games is about to play week 1. Re-running in the same week overwrites that week's page with fresher data. Earlier weeks' pages are never touched.
- `<out>\index.html` (the landing page) is regenerated on every run from what is actually on disk: numeric league folders, `week<n>.html` files, newest week first, dated by file modification time. It lists pages this run did not generate. It carries a `<title>`; report pages do not.
- `<out>\targeting-fairness.html` (6.7) is regenerated on every run. The landing page links to it.
- Rosters come from the API (`getTeamRoster` through parity-mcp), the only source for a league with no games. Players are matched to the store by `name_key`. A roster player with no store row is "no history in our data".
- All figures come from one read of `allTimeWindow` (every game in the store), shared by the rating, pair details, heatmap, and top earners.
- Not published: match-up picks (the league coordinator runs a simulation for that), predictions, percentiles.

State on 2026-11-30: `site\` holds `index.html`, `targeting-fairness.html`, and `25\week1.html` to `week4.html`. The targeting page covers leagues 17 to 25, contains no real player names, and has no external resource.

### 6.2 Page structure

One self-contained HTML file per week, title "Parity synergy pre-game analysis: league L, week N".

- Header, tab bar (Overview plus one tab per team, labelled with the team's parenthetical captain, or the full name when two teams share a captain).
- Overview panel: "The teams" (one card per roster, ordered by rating), "Head-to-head matchups" (roster-by-roster heatmap), "How this was made" (method, published statistics, what the numbers do not say).
- Team panels, hidden until selected: that team's card (with the list of trades since the last report) and a per-player chart of each player's own excess with each teammate.
- A card shows: headline rating (bare number, coloured by sign), the comparison line, roster-changed note, small-sample note, pairings, shared points, shared games, players in our data and contributing, a rating bar, best and weakest pairing boxes (combined excess in money format with shared points), top three earners by windowed baseline salary per point, and the roster split into with-history and no-history.
- Heatmap cell: the points-weighted mean of windowed `affected_delta` between the people on two rosters, with the summed `points_against` behind it. Only player pairs with at least 5 points against count. A cell with no qualifying pairs reads 0 with "0 points". The diagonal (a team against itself) is a greyed cell with a dash.
- Tab switching is an inline script reading `location.hash` for deep links. Print CSS shows every panel and hides the tab bar.

### 6.3 Standing rules, each tested

- Self-contained: no external script or stylesheet, no `http(s)://`, no `@import`, no web fonts. Inline scripts are allowed for the existing tab switcher and the targeting page's season navigation, sorting, and filtering. No `<title>`, `<details>`, `<summary>`, hover handlers, or `aria-describedby` in weekly synergy report pages. The targeting-fairness page (6.7) may carry a `<title>` but follows every other rule here.
- Colour is never the only carrier of meaning: every charted value is printed as a number, and text colour is chosen by fill luminance.
- Two measures, two palettes, never compared: synergy (green above zero, red below) and opponent suppression ("earn more/less than usual"), each with its own legend and unit.
- Every charted value carries its sample size.
- Money: pairing excesses, chemistry values, and earner chips use dollar format (`signedMoney` where a sign matters). The headline rating and rating bar stay bare numbers by the user's instruction.
- No claim that a team has an identity or a record. A player's team is a property of a game; 40 of 77 league-24 players wore more than one team name that league.
- No claim that a player is new to the league; the wording is "no history in our data".
- No "predict" or "winner" wording anywhere. The method grid prints the measured correlation as a property.
- No percentile in the synergy rating surfaces. No reliability figure. No "hold-and-break" wording. The targeting-fairness report (6.7) uses salary-per-point percentiles by design.
- The rating claim: a player lifts their own rating, not their teammate's.

### 6.4 History and the comparison line

`synergy_history` is the report's memory. Columns: `league_id`, `team_name`, `entry_type` (`season_opening` or `ingest`), `taken_at`, `rating`, `pair_count`, `shared_point_count`, `shared_game_count`, `roster_signature`, `game_high_water`, `measure`. Unique on (`league_id`, `team_name`, `game_high_water`, `measure`), so recording is idempotent and many seasons coexist.

- Recording rule (`entriesToRecord`): write one row per team when the league has no row yet (`season_opening`), or when the highest `game_id` in the store has advanced past the last recorded mark (`ingest`). A roster change alone records nothing and never advances the comparison, because the two sides would span different sets of games.
- `measure` is `salary` now (`HISTORY_MEASURE`). Rows from before the measure column existed were relabelled `hold_break` by migration. Reads take only current-measure rows (`src\preview\history-table.ts`), so a whole-salary rating is never compared against a hold-and-break one. Old rows are kept but read by nothing.
- `roster_signature` is `names:` plus the sorted `name_key`s of the API roster (not store ids, so a player gaining store history is not a roster move). The older store-id format is decoded through `players` so a report straddling the change can still detect a trade.
- The comparison compares against the latest recorded entry whose mark is below the current mark; a re-render over the same games skips its own entry.
- Card line: "first report for this roster" (no rows), "no change since the last report" (games have not advanced), or "+X since last game". When the roster changed, an amber note says the figure is for a different group of people, and the team tab lists who came in and went out.

### 6.5 Backfill

`scripts\backfill-weeks.mts` rebuilds earlier weeks into the site archive as the data stood then. For each target in a hard-coded list (`{ week: 1, highWater: 1017 }`, `{ week: 2, highWater: 1021 }`) it copies the store with `VACUUM INTO` a temp file, deletes league-25 games from that week on with every dependent row, trims history to what a report of that week could see (week 1 has none), takes rosters from the recorded history at that mark instead of the live API, and calls `buildSite` against the copy. The live store is not modified. Run it from the project root through `tsx`. It only knows weeks 1 and 2; later weeks come from normal `preview` runs. To backfill another week, add a target with the right high-water mark.

### 6.6 Shared player identity overlay

Added and implemented 2026-11-30. The overlay is canonical data, not report-private state: other Parity apps are expected to consume it rather than repeat these corrections.

- File: `D:\Code\Parity\parity-data\player-identities.json`. It is loaded through a parity-mcp subpath export, not by hand-rolled readers in this project.
- Shape:

```json
{
  "version": 1,
  "identities": [
    {
      "canonical": "normalized name_key",
      "aliases": ["other normalized name_keys"],
      "division": "open",
      "status": "confirmed"
    }
  ]
}
```

- `canonical` and every `aliases` entry are normalized with the existing `normalizePlayerRef` rule: lowercase, terminal `(S)` stripped.
- `division` is `open` or `women`. `status` is `confirmed` when a human has confirmed the identity or division, and `tentative` when it is a best guess. The report never hides that distinction from its own data-quality section.
- A player not listed in the overlay keeps `players.division`. A listed alias resolves to the canonical identity, and that identity's career salary and appearance counts aggregate every store row it covers.
- The overlay never writes to the store. It is a read-time join.
- The first version records the alias merges and division corrections identified on 2026-11-30, including `Sashi` → `Kashi` as `tentative`. New players must be added there or they are reported as unknown division and excluded from the Open/Women comparison, with the exclusion count shown.

### 6.7 Targeting-fairness report

Added and implemented 2026-11-30. Purpose: answer "are Women targeted enough?" and "does reputation explain who gets targeted?" from the store's recorded passes.

**Output and integration**

- One file per preview run: `<out>\targeting-fairness.html`. It is not weekly and not league-scoped: it covers every league in the store, one season section per league.
- The landing page gains a prominent link to it. `scanSite` does not need to discover the file; the link is explicit in `landingPage`.
- `buildSite` writes it on every run, including the backfill path. A `preview` run for one league still regenerates the report for all stored leagues. No new CLI subcommand.
- The report follows the self-contained HTML rules in 6.3, including no real player names and no external resources. It may carry a `<title>` because it is a separate top-level page, not a weekly synergy report page.

**Recorded targets**

The store has no raw `events[]`. Targets are reconstructed from salary components:

- A completed pass is a `COMPLETION` row and a `CATCH` row sharing `point_id` and `event_index` (the thrower and receiver). `ASSIST` and `SECOND_ASSIST` rows do not change the target.
- A counted dropped pass is a `THREW_DROP` row at event index `i` and a `DROP` row at `i + 1` in the same point, with both actors on the same recorded line and no other salary rule at index `i`. That filter separates a thrown pass from a blocked or chained drop, whose `THREW_DROP` the salary engine attributes to the previous event's first actor.
- A `THROWAWAY` has no receiver in the store and is not counted. The report says plainly that it measures recorded targets, not every intended throw.
- Excluded and counted in the data-quality section: `line_changed = 1` actors, thrower and receiver on different recorded lines, self-pairs, malformed adjacent drop pairs, and a line with no other eligible receiver. An eligible player with no resolved division stays eligible: the gender analyses filter to known divisions, while the reputation scatter counts every eligible player, so there is no "unknown eligible players" counter.

**Opportunities and rates**

One recorded target creates one opportunity for every other `line_changed = 0` player on the thrower's recorded line, and one target for the receiver. A rate is targets per 100 opportunities.

The 4 Open : 2 Women line shape is handled by the eligible-receiver pool, not by playing time. A thrower cannot target themself. Level 1 answers equal targeting with:

- Targets per 100 opportunities for Open and for Women.
- The Women/Open ratio, with its sample sizes.
- Observed versus expected Women's share, where expected is the sum over events of eligible Women divided by eligible non-throwers.
- The four gender-flow cells: Open→Open, Open→Women, Women→Open, Women→Women, each observed against its own eligible-receiver expectation.
- Thrower, receiver, and team breakdowns.

**Reputation and the scatter (replaces Level 2, 2026-12-04)**

Level 2's career-skill bands and the skill-adjusted ratio are removed. Their replacement answers "does reputation predict targeting?" with one scatter per season:

- Reputation is a player's salary-per-point percentile ranked **within their own division** among the identities active in each window season (the reader's ruling: bands must compare like with like, and a division-blind rank lets one division's salary dominance compress the other's percentiles). The underlying figure is the recency-weighted mean of the player's own **three most recent seasons'** within-division percentiles, however old those seasons are: the season immediately before the one shown weights 3, two back 2, three back 1, any older season keeps that smallest weight rather than vanishing, and one or two seasons are enough (the reader's ruling that a returning player's history must rank them, not erase them). Nothing from the season being shown enters the figure: a season's dot can never explain itself. A player with no known division has no pool to rank in and therefore no reputation: the strip is where they ride.
- Floors: a reputation needs the player's own seasons used by the rule to sum to at least 20 points; a dot needs at least 20 points on the field in the season shown. A player missing either floor rides the strip instead of a fake middle percentile. After the own-last-three-seasons ruling, the strip holds genuine newcomers (no season before the one shown anywhere in the record) and thin samples; multi-season absentees are ranked from their older seasons. Strip membership is disclosed as "Dots on the no-reputation strip" in the data-quality table.
- The chart: x is the reputation percentile with ticks 0/20/40/60/80/100 under the quintile band edges; y has a toggle, "Per opportunity" (default, targets per 100 opportunities) and "Per point on field" (targets per 100 points on field). Both axes are capped at 100: a rate above 100 would need a player targeted more often than points they were on the field for. Both modes' tick labels are always in the markup (0-40 by 10, or 0-100 by 25); the toggle flips dot layers, step lines, y labels, and y ticks.
- Dots are coloured by division as well as shaped, so the measure lines and the markers read together: Open players are blue triangles, Women players are rose filled circles, and grey circles have an unknown division. The palette is muted (blue `#4477aa`, rose `#cc6677`), not saturated primaries. Hover shows the pseudonym, the reputation percentile (or "no reputation yet" on the strip), and the two rates; the sample counts stay in the tables. A toolbar legend names the shapes and colours.
- In each reputation band there is one dashed measure line per division, in the division's colour: each shows the band's combined rate among that division's band members (summed targets over summed opportunities, or summed points on field). Bands are reputation ranges (0-20, ..., 80-100) that mean the same thing for both divisions, because reputation ranks within the division: band 80-100 is "80th+ percentile for Open" and "80th+ percentile for Women" at once. Neither line ever averages per-player rates; a band with no member of a division draws no line for it. The rate is not printed on the chart: a transparent wide hit path over each line carries a hover title with the division, the band's reputation range, the rate, the contributing player count, and the targets/denominator sums. The band lines and their hit areas are painted under the dot layers, so a dot's hover always wins over a band line's.
- A faint dashed grey rule marks **uniform targeting** per mode: the season's overall recorded rate (targets over opportunities, or over points on field), which is exactly the rate every dot would carry if every thrower picked uniformly among eligible receivers, because every target creates one opportunity per other eligible player on the line. It spans the ranked plot only, is painted under everything else (its own wide hover hit area is forced transparent so the rule never paints as a bar), and carries its meaning on hover, with no printed label.
- Players with no rankable reputation sit in a gutter column at the right of the same chart, on the same y axis, jittered across the gutter's width so the column never stacks into an unhoverable pile. The gutter is its own visually separated region (a wash background behind its dots, a solid light divider) and is labelled "no reputation yet" on the same bottom row as the x tick numbers; a strip dot's hover also says so instead of a percentile. The band lines and their wide hover hit areas are painted under the dot layers, so a dot's hover always wins over a band line's. Strip membership is disclosed as "Dots on the no-reputation strip" in the data-quality table.
- The thrower and receiver tables' percentile column now shows this reputation percentile, with "none" for strip players. The skill-adjusted ratio card and the band table are gone; the headline cards carry only the unadjusted numbers.

**The `season_skill` fact table**

- Shape: `(league_id, name_key, points, salary_per_point, source)` with `source` `store` or `api`, primary key `(league_id, name_key)`, created on demand (like `synergy_history`, outside the schema version).
- `store` rows are recomputed from this store's own tables on every `buildTargetingData` run for every league the store holds, keyed by the ingest-normalized `name_key`, salary per point = summed salary over appearance count.
- `api` rows feed the leagues the store does not hold (registry leagues 1-16) and are written once by `scripts\backfill-season-skill.mts` (`--db`, `--base-url`, `--leagues 1-16|comma-list`). It fetches `GET /api/<id>/stats`, whose `stats` object is keyed by display name with `points_played` and `salary_per_point`; substitute stints arrive as `(S)`-suffixed keys and case-variant duplicates exist, so the parser merges through the same name normalization the ingest uses and re-weights salary per point by points. The `pay` field is ignored: it does not reconcile with `salary_per_point * points_played`. League 1's payload has an empty `stats` object; that is the API's own truth, so its row set is empty. A failed league prints `FAILED` and the script exits 1; the rest complete. REPLACE keeps re-runs idempotent.
- The two sources never mix within a league: the backfill only touches leagues the store does not hold, and the refresh replaces every stored league's rows wholesale.

**Uncertainty**

Removed 2026-12-03, by decision of the report's reader. The report is an exact accounting of the season as played: the dot, the rates, and the sample counts are the facts of the recorded games, and the page no longer resamples games or prints intervals. The 1,000-replicate game bootstrap, all interval fields, and the whisker rendering are gone. Sample sizes (targets over opportunities) remain beside every rate; that is the page's honesty device, not a margin of error. Nothing on the page claims to distinguish a real gap from luck; a reader who wants that question must ask it elsewhere.

**Letter grade**

Added 2026-12-03, revised from the grading conversation with the report's reader. Each season and each team gets a single at-a-glance verdict derived from the unadjusted Women/Open ratio `r` alone. The report records the season as played; it does not model re-runs, so there is no interval input to the grade and no parity claim:

- `A+` at a gap of 5% or less (`|1.0 - r| <= 0.05`), `A` at 10% or less, `B` at 15% or less, `C` at 20% or less, `D` at 25% or less, `F` beyond 25%. Direction does not affect the letter: women being favoured more is also unequal targeting, so the grade measures equity, not advantage.
- A null ratio (a division or team with no measurable rate) grades `n/a`. The grade is symmetric: a ratio above 1.0 grades by its distance from parity in the other direction. It is a presentation device, not a test; the printed sample sizes are what show how thin a number is.
- An exactly-even ratio grades `A+` with the parity sentence; a gap that rounds to 0% is spoken of as parity, never as "0% more often".
- The grade card renders the letter large in a grade colour, one plain sentence ("Picking among equally eligible players, throwers chose Open players 19% more often than women", its women-favoured mirror, or "chose women as often as Open players" at parity; no skill language, no chance-talk), and a see-saw bar: symmetric axis 0.50-1.50 shared by the season cards and every team row, parity tick exactly centred, solid dot in the grade colour at the ratio. There is no whisker and no interval ends; the dot is the measured fact.
- Grade colours: A+ and A green, B olive, C amber, D orange-red, F dark red.

**Page structure**

- Top of each season panel: the letter-grade card above.
- Then: the dense headline numbers (both rates with samples, the ratio, expected women share) in a collapsed `<details>` block labelled as the detailed numbers, so they stay available without dominating.
- Then: gender-flow matrix (single Thrower→Receiver pairing column, each row's targets marked against expectation, plus a "Vs expected" column giving the signed percentage over or under expectation, unavailable when a flow has no expectation).
- The season grade card's see-saw bar is hoverable and shows the same card shape as a team's: the season's four gender flows, each marked above, below, or at (within 5% of) its expectation, the season score, and the season's total recorded passes. The marker alone carries the comparison; the expected counts stay in the gender-flow matrix.
- Then: the teams section, one compact row per team: team name, letter grade from the same rubric, and the see-saw bar. Hovering a team shows a small card with the team's gender-flow counts, each marked against the team's own expected flows (from its eligible-receiver pools, the same method as the season matrix), the ratio the dot sits on, and the team's total recorded passes; the dense per-team rates and samples live only there, not in columns.
- Then: anonymized thrower and receiver tables sortable and filterable by division and percentile, and a data-quality section.
- Last: the reputation scatter answering "does reputation predict targeting?" (above).
- Player pseudonyms are stable across seasons and derived from the canonical identity. Division-known players hold their P-codes; unknown-division players have their own U-code series under the same first-appearance ordering, so they join the scatter anonymously without renumbering anyone. Percentiles change by season.
- Teams carry stable labels instead of real names: a T-code plus a nonsense name ("T019 · Nostalgic Newt"), derived deterministically from the canonical team name across every season (a hash-seeded pick from fixed word lists, so builds never drift and no fake name can echo the real team or its captain), ordered by first appearance like the player pseudonyms. The real-name mapping stays outside the HTML; the `whichteam` script resolves a label from a captain's name.
- Team name variants merge before labelling, by two rules and one overlay, all per league: every name a captain used within a league is one team ("Team Nick (Nick)" and "paNICK! at the discthrow (Nick)"), because Parity renames teams mid-season and the captain is the consistent thing; a bare name ("bop it!") attaches to the captain group that used its base spelling; and confirmed merges no rule can see come from the shared team-identity overlay (`parity-data\team-identities.json`), such as league 23's mid-season captain change from Ben to Moose. The group's canonical name is the spelling the team carried for the most points. Two captains sharing a base name never merge. Each season's data-quality table reports the count as "Team name variants merged", which is the detector for future instances.
- A player's team is still a property of a point, as in 6.3.

## 7. MCP tool surface

Registration. `opencode.jsonc` in this project registers a local server named `parity-synergy` (`node dist/mcp/index.js`, `cwd` `.`). The shared `D:\Code\Parity\opencode.jsonc` registers only the `parity` server (`D:/Code/Parity/parity-mcp/dist/index.js`, the API reader), and the project file adds the synergy MCP in sessions rooted here. The build (`npm run build`) must have produced `dist\mcp\index.js`; `dist` is gitignored. The server opens the store at the default path with `openDb` (so it migrates), prints a notice to stderr if it had to create a new empty store, and never calls the API.

Six tools, created by `createSynergyServer` over the same query functions the CLI uses. Results are JSON text content. On `isError`, a store failure is `{ "error": "INTERNAL", "message": ... }`, while a rejected argument is plain text (MCP error -32602). Every effect row carries its sample size (`points_together`, `points_against`, or baseline `points`).

| Tool | Inputs | Returns |
|---|---|---|
| `synergy_list_leagues` | none | `{ leagues: [{ league_id, games }] }` |
| `synergy_pair_leaderboard` | `metric` (enum of the 13 leaderboard metrics, optional), `minPoints`, `limit` (min 1), `order` (`asc` or `desc`, default `desc`) | `{ pairs }`. Default min 8, floor 5, default limit 50 |
| `synergy_pair_detail` | `playerA`, `playerB` | `{ pair }`, with `pair: null` when they never shared a point (a result, not a failure) |
| `synergy_opponent_effects` | `player`, `minPoints`, `limit` | `{ player, opponents }`, most suppressing first, floor 5 |
| `synergy_team_evaluation` | `team` (array of names) | Resolved players, unknown names, pairs, risky pairs, rough team total, pairs at 5 or more shared points |
| `synergy_player_profile` | `player` | `{ player, baseline, teammates, opponents }`, teammates and opponents filtered to 5 or more points; baseline rows keep their own `points` |

No tool returns a bare effect number.

## 8. Testing

Two suites, split on 2026-11-09 so a store that grows every week never blocks a commit. Stated cause: two different things had been pinned with one mechanism (the measure's behaviour and the store's contents). Test counts drift and are not recorded here.

| | Unit suite | Live suite |
|---|---|---|
| Command | `npm test` (`vitest run`) | `npm run test:live` (`vitest run --config vitest.live.config.ts`) |
| Config | `vitest.config.ts`: `test.include` `test/**/*.test.ts`, `exclude` `test/**/*.live.test.ts` | `vitest.live.config.ts`: `test.include` `test/**/*.live.test.ts`, `fileParallelism: false` |
| Reads | In-memory stores built by tests; captured parity-mcp game fixtures | The real `parity-synergy.db` (path relative to the working directory) and the live API |
| Speed | Seconds, store-free (proved by renaming the store away) | Minutes (long per-test timeouts) |
| Files | `views`, `schema`, `query`, `facts`, `ingest`, `cli`, `mcp`, `preview-rating`, `preview-history`, `preview-history-table`, `preview-charts`, `preview-render`, `preview-site`, `preview-targeting` | `preview-store`, `preview-stats`, `preview-rosters`, `preview-cli` (all `*.live.test.ts`) |

Notes:

- vitest 4 ignores a root-level `include`. Both configs put `include` inside `test`.
- The live suite serializes its files because one inserts a temporary league-25 game into the real store, and others would see it. Some live tests also empty `synergy_history` and restore it afterwards, with the `measure` preserved.
- Unit tests that need real games read captured payloads from the sibling `..\parity-mcp\test\fixtures\captures\` (for example `game-1000.json`) relative to `process.cwd()`, so they must run from the project root with parity-mcp present.
- `test\fixtures\fixture-store.ts` builds a small in-memory store (`buildFixtureStore`, `measureFixtureStore`) that the measure tests own: four players over three games, baselines checkable by hand, one pairing below the floor, one pairing with a member who changed line, goals and assists in the salary so a hold-and-break implementation would give different numbers. Pin the measure here, never against live data. `test\fixtures\dropGame.ts` supplies a synthetic game with a naked drop.
- UUID and id handling have unit tests: UUID ingest under an allocated internal id, idempotence, rejection logged against the external id, rejected games claim no id, week-order numbering, migration of a pre-UUID store with legacy ids intact.
- The live suite pins invariants (every appearance has a `salary` metric row, each equals the sum of its rules, no zero-salary player, ratings finite, windowed opponent effects agree with the view over the whole store, no pair below the floor, contributing never exceeds players in the store, shared-history correlation negative) and compares the store's figures to a recorded snapshot.
- The snapshot is `test\fixtures\live-store.json`: `capturedAt`, store counts (games, points, players, appearances), the two correlations, the median margin, and the close-game count. After an ingest, run `npm run test:live` to see what moved, then `npm run repin:live` (`tsx scripts/repin-live-snapshot.ts`) to rewrite the file, and read the diff as the record of what the new games did. League-25 ratings are not in the snapshot: a trade moves them without any ingest.
- `scripts\verify-all-games.mts` re-reconciles every game of leagues 17 to 25 (both gates) against the live API with the current engine rules, so a salary-engine change cannot quietly break historical reconciliation. It is not a test; it needs the network and is run through `tsx`.
- `npm run type-check` runs `tsc --noEmit`.

## 9. Decisions and why

Each entry is meant to stop a question being re-asked.

### 9.1 Anti-goals and user pushback

Do not over-engineer: the user said "10 subs a year is not going to pollute these stats much", so substitutes get no special baseline and simple beats precise. No season picker: the tool transcends seasons, baselines span the whole store, and the user saw no value in a filter (league filtering, where it exists, selects which rows are listed, never how they are computed). Hold denial was proposed as a separate metric and removed: salary suppression already covers a denied hold or break. The framing is people, not teams: teams churn and trade every two games, so every cross-team number is about the individuals on two rosters and never claims a team has an identity or a record. Do not get lost in data archaeology: one session spent a long time reconstructing per-event possession, and the only useful outcome was negative (recorded lines are good enough, no separate defence weighting). Also out of scope from the start: per-role baselines, line combinations beyond pairs, a simulator or predictive model (the live report in 6.4 describes completed games only), a predictive-accuracy claim, and anything that reports small-sample effects without saying so or confuses "played together often" with "played together well". Replies are terse by the user's standing rule.

### 9.2 Defence weighting rejected (the 17:1 evidence)

A separate defensive-involvement weight was rejected on league-24 data (796 points): 417 DEFENSE events and 194 DROPs against 7,434 offence events (6,638 passes plus 796 points). The median point has zero defensive events, and 411 of 796 points (51.6%) have none. A defensive weight would be zero for half the points and near-arbitrary for the rest. One involvement weight per opponent, from all events, is used instead.

### 9.3 Rating formulation, percentile, and reliability

The original hold-and-break rating was tested against five formulations. "Mean of shrunk hold-and-break totals" correlated 0.62 with a team's amount of shared history, so it ranked data volume, not chemistry; unweighted per-point excess correlated 0.19 with pair count. The precision-weighted per-point excess (`n / (n + 8)`) was chosen because it was uncorrelated with sample size (Spearman about -0.02 with shared points across the then 41 team-leagues). The percentile against those 41 historical team-leagues was later removed entirely: the league trades every two games, so a figure pinned to the season start does not describe the roster as it is, and the user chose a live report showing the raw rating with its sample sizes. Split-half reliability was dropped and is not to be added: the plan's figures (Pearson 0.966, Spearman 0.952) did not reproduce. Pearson 0.9662 reproduces only under a cumulative window whose "second half" still contains the first half, so it is not a split; Spearman on that same pair of series is 0.9453 with no ties, so no rank convention yields 0.952; a true disjoint split measures 0.78 by game count and 0.81 by PULL-defined halves, and letting each half use its own baselines drops it to about 0.3. A league with trades every two games has no stable half-season roster, so the user preferred published sample sizes. (A half of a game is located by its second PULL event; 148 of 154 early games have exactly two pull-bearing points. Six had one, so their boundary is unknown.) For the whole-salary measure, per-pair split-half correlation was 0.005 (0.030 for hold-and-break) across 4,201 pairs, measured on the 154-game store and not recomputed. That means a single pairing's number is not reliable, and the page must never call it so.

### 9.4 Hold-and-break measure replaced by whole salary

On 2026-11-08 the user rejected the HOLD+BREAK measure: "if that's the only thing these numbers are using, that's super wrong and not what I asked to be built." The evidence: HOLD and BREAK are flat per line (a player-point can only be 0, 1000, or 2000), so the largest excess in the store was 1,368 against a ceiling of 2000; decomposing one pairing's +352.91 gave BREAK +398.56 and HOLD -11.80, a break-rate measure wearing a synergy label; excess correlated 0.967 with raw shared-point rate; and both members of a pairing got near-identical excesses (mean absolute difference 62), so per-player chemistry rows were near-duplicates. The user's intent is player-level outcomes and synergy in one number: with chemistry you might do better in every stat category. The measure is now every salary rule per shared point over the baseline, which includes individual production, an accepted trade. Members now genuinely differ (mean absolute difference about 1,100 when measured), which is what the per-player chart shows. Old pinned figures from the hold-and-break era (the +65.4 and +26.6 league-25 ratings, the 0.009 and -0.028 correlations, the 0.62, 0.19, 0.97 split-half figures) are dead.

### 9.5 Pairing box shows the sum; Option C rejected

The pairing box shows the two members' excesses summed, at the user's request: "I'd prefer to see the two numbers summed. One clean number representing the net lift to salary the synergy is bringing." The wording says "combined" so nobody reads it as one person's number. Ranking uses the mean, which orders pairs identically (the sum is twice the mean). For seven of eight league-25 rosters, ranking by the mean and by the weaker member picked the same best pairing; the mean was kept. A per-rule decomposition on the page ("Option C") was considered and rejected in favour of whole salary only ("Option A"). The per-rule deltas stay in `pair_effects` and the CLI `pair` report, and the page does not show them. Suppression already used whole salary and needed no change; the user's rationale for keeping it: "if I know your tendencies I might move to intercept a throw before it even leaves your hand."

### 9.6 The parity-mcp BREAK bug

The first full ingest (leagues 20 to 24) rejected 15 of 154 games at the salary gate. Cause, in parity-mcp's salary engine: it paid the recorded D-line its BREAK only when the scorer was on the D-line, and paid nothing when the scorer was on neither recorded line (a mid-point substitute). The live API pays the D-line its BREAK in that case too. The rule is now: scorer not on the recorded O-line, therefore the recorded D-line earns the BREAK. Verified by reimplementing both rules from the raw event stream: the old rule gave 6 to 9 wrong players per affected game, the new rule zero. Two parity-mcp tests that pinned the old behaviour were updated, and the exact BREAK amount is now pinned so a reversion fails. The earlier claim that salary reconciled for every sampled game across all v2 leagues was true only of a sample that happened to contain no outside-line-scorer game. The user approved the change explicitly: "The fix is good. We own the parity-mcp, and the other project will benefit from the fix." Other bugs the first real data exposed: a pull-only outside-line actor with no ledger entry made the fact writer throw (now salary 0); outside-line actors were hard-coded to the defence side regardless of team (15 of 26 sampled were wrong; now resolved by team, defence only as fallback); and the opponent report mixed units, with the headline a per-point mean and the rule columns weighted sums (now all in the headline's unit, both denominators printed).

### 9.7 Other settled choices

- Salary rules are fixed at `rulesVersion` 1; a game whose derived salary or stats disagree with the API never enters the store.
- Baseline circularity is accepted. No centring term on opponent effects. Line types are blended. Negative metrics are reported separately.
- League 25 UUID ids use an internal-id model rather than changing the key type, so legacy ids, their tests, and chronological window ordering stay untouched.
- The page is plain inline SVG and HTML with no chart library, built for screenshots to Slack. The original one-page screenshot layout became tabs with a print stylesheet that shows every panel. The hard "no script" rule was retired for the tab switcher alone.
- Visibility: the user decided the report is not public, after being told a public link would expose a ranked analysis of named people. The API already publishes each player's `pay` and `salary_per_point`, but a ranked page about individuals is a different thing from a data dump, and the league did not ask for one. The files are generated locally and screenshotted or shared as files. Google Sheets and Docs are not used (the API key available is read-only and there is no OAuth client). The code has no publish step. `site\` is not in `.gitignore`; whether it is committed or hosted is not recorded in the code, so confirm before assuming it is private.
- The reference leagues for the published correlations stayed 21 to 24 when 17 to 19 were ingested, so the figure keeps the same meaning.

### 9.8 Corrections trail

These were once stated as fact and were wrong. Do not restate them.

- "890 of 2,926 distinct pairs in league 24 were both teammates and opponents" did not reproduce. 2,926 is C(77,2), every pair among the league's 77 players. 890 matches no natural definition: 286 pairs share a line and cross a line, 305 share a game roster and cross a line, 554 share a team name and cross a line. The original definition is unknown, so the figure is unreproduced.
- "Within a single game, no pair is ever both teammates and opponents." True for league 24, false store-wide. Game 997 (league 23) has one substitute, Heather Wallace, recorded on the offence row in some points and the defence row in others, producing 16 pairs that are both within that one game. Verified against the raw API payload: the store is faithful and the original claim was too strong.
- The "17 to 1" ratio of offence to defensive events is a rounding choice. The three counts (417, 194, 7,434) reproduce exactly. It is 17.8:1 against DEFENSE alone and 12.2:1 counting DROPs too.
- "Salary reconciles for every sampled game across all 15 v2 leagues" was false before the BREAK fix (9.6).
- "Teammate pairs: 13,556" versus 4,653 is not a discrepancy: the first is the sum over games of each game's distinct pairs, the second counts each unordered pair once for the store.
- Counts in early docs (154 games, 334 games) are history; the current scope is in 3.1.
- The 2026-11-08 verification pinned three figures that its own descriptions did not reproduce (reliability, point-differential correlation 0.005, shared-history correlation -0.023). Each was measured and the measured value published. The point-differential correlation depends on how a team-league's games are named: 0.009 with game names (what the code does), -0.070 with point-derived names, 0.022 as a points-won ratio, 0.090 with side from the first point's line split. All are near zero for that era's measure.

### 9.9 Targeting-fairness report

Added and implemented 2026-11-30.

- The user's framing: "target and completion are the same thing"; a disc directed at a player is evidence of inclusion. The report measures recorded targets because throwaway receivers are absent from the store. It must not claim to cover every intended throw.
- Equal targeting means every eligible non-thrower on the recorded line is equally likely to be the target. Field time is not a denominator: every line is 4 Open : 2 Women, and the eligible-receiver pool handles the shape.
- Level 1 is that equal-targeting comparison. The similar-skill follow-up was first answered with career salary per point bands and a skill-adjusted ratio; revised 2026-12-04, below. The user chose salary per point over career-total salary because total rewards games played.
- The report is anonymized at the player level: pseudonyms are stable across seasons, and the real-name mapping stays outside the HTML. (Teams originally kept their names; revised 2026-12-03, below.)

Revised 2026-12-03, at the reader's request: teams are now obfuscated too, with a T-code plus a stable nonsense name in place of real names, so the page can be shared without exposing rosters. The nonsense name is a hash-seeded pick from fixed adjective and animal lists, so it is the same on every build and cannot leak the real identity. The `scripts\whichteam.ts` script de-obfuscates: pass a captain's name and it prints that captain's teams, their labels, and the seasons they appear in; with no argument it prints the whole mapping. Team renames are merged before labels are assigned (captain rule, bare-name rule, and the team overlay for captain changes; league 23's "Mop it! (Moose)" is Ben's team), and the data-quality count is the durable detector for future instances.
- Percentiles are legitimate here and banned in the synergy rating surfaces (6.3). They are a different measure: relative standing among a season's players, not a published rating percentile.

Revised 2026-12-04, with the report's reader: Level 2's career-based skill measure is replaced by reputation, a recency-weighted percentile of salary per point over the three seasons before the one shown, pre-season data only, so a dot can never explain its own season. The reader chose the framing ("does reputation predict targeting?" beats "similar skill"), the hard window, the two rates behind one toggle (per opportunity and per point on field, "both are interesting for different reasons"), triangles for Open and circles for Women with grey circles for unknown divisions, a separate labelled strip instead of a fake middle percentile for unranked players, and aggregate season_skill rows for the pre-17 leagues the store does not hold (one-time API backfill) instead of ingesting their games. The skill-adjusted ratio and the band table are removed, not kept alongside. A second revision the same day, after the reader saw the first build: both y axes cap at 100 (the 120 axis "is silly given 100 is the top possible score"); the right-hand strip column became a labelled lane below the chart, spread out horizontally, because a single vertical column layered its dots into an unhoverable stack; the toggle pills shade instead of inverting, so the labels stay readable when active; and each band carries one measure line per division in the division's colour, because one combined line hid the Open/Women contrast the chart exists to show, with the dots taking the same colours so lines and markers read together. A third revision the same day, after the reader saw the lane build: the lane came back into the chart as a jittered gutter column, because a horizontal lane flips the meaning of the x axis and its two mode copies ignored the toggle ("horizontal instead of vertical is confusing because it flips the meaning of the axis"); the division colours were muted to blue/rose because the first pair was garish; and the printed band rates moved onto hover titles with the band, rate, and player count, because the reader prefers hovers to on-chart labels. A fourth revision, also 2026-12-04: the reader asked for a faint parity line and for the quintiles to mean something within a gender category, and both changed the chart's semantics. The uniform-targeting rule (the season's overall rate, the rate every dot would carry under uniform picking) now anchors the y axis in both modes, hover-labelled only. And reputation percentiles became within-division: band 80-100 reads "80th+ percentile for Open" and "80th+ percentile for Women" at once, which both removes the apples-and-oranges cross-division comparison and stops one division's salary dominance from compressing the other's percentiles; the consequence is that a player with no known division has no pool to rank in and always rides the strip. The band lines are painted under the dots so a dot's hover wins over a band line's hit area. A fifth revision, the same day again: the reader pressure-tested the strip (29 of 88 league-25 actives) and rejected the hard window outright once the split was known (17 genuine newcomers, 11 returners, 1 thin season). The window is now the player's own three most recent seasons, however old: the season immediately before the one shown weights 3, two back 2, anything older keeps the smallest weight, one or two seasons suffice, and the pre-17 API backfill is what gives the oldest returners anything to rank from. The strip's meaning shrank to "never played before this season" or "under 20 points on the field", and the ranked population grew from 59 to 70 dots. Career-based reference figures from the spike (quintiles 77.4 down to 51.5 targets per 100 points, r = 0.578) were the acceptance bar; the shipped measure holds after each fix, most recently with within-division banding and the own-last-three-seasons rule (70 ranked dots, 18 on the strip; per 100 opportunities: Open 13.9/17.9/20.9/22.5/25.9, Women 14.2/14.4/17.8/19.3/21.8, both monotone, r = 0.630; per 100 points: Open 49.0/58.8/62.3/66.5/80.8, Women 48.0/52.7/60.3/62.8/67.6, r = 0.568; uniform-targeting line at 20.0 per 100 opportunities and 63.8 per 100 points, with the top Women band crossing it at 21.8; see `scripts\validate-reputation.mts`).

### 9.10 Shared player identity overlay

Added and implemented 2026-11-30. The user asked that other Parity apps use the same player and alias mapping rather than each rebuilding it. It therefore lives in `parity-data`, is loaded through parity-mcp, and is a read-time overlay rather than a store edit. `players.division` remains write-once source data; corrections live in the overlay. Revised 2026-12-03: team identities join the same pattern, with `parity-data\team-identities.json` read through parity-mcp's `loadTeamIdentities`, recording the team merges no mechanical rule can see (a team changing captain mid-season).

## 10. Landmines and known quirks

1. **Dead junction.** `"parity-mcp": "file:../parity-mcp"` must resolve to a sibling checkout. If it does not, npm does not error: it silently creates an empty junction, and the build fails with about a dozen `TS2307: Cannot find module 'parity-mcp/...'` errors instead of a clear message. Tested 2026-11-07: npm does not substitute environment variables in dependency specs, so `file:${PARITY_MCP_PATH}` also creates a dead junction literally named `${PARITY_MCP_PATH}`. The sibling layout is the only supported one. The junction is a live link, so parity-mcp changes need no reinstall but do need `npm run build` in parity-mcp.
2. **API base URL.** The CLI default is `http://localhost:8000`. Always pass `--base-url` or set `PARITY_API_BASE_URL`; the command prints the URL it used so a wrong one is visible.
3. **Internal versus external game ids.** `game_id` is not the API id for league 25. Do not carry internal ids between stores. A numeric API id already taken as an internal id gets `MAX + 1` instead. A rejected game's log row has a NULL `game_id`.
4. **The live snapshot is stale.** `test\fixtures\live-store.json` is repinned against the store at capture time; after a new ingest the store-shape check in the live suite fails until `npm run repin:live` is run (2026-12-04: 342 games became 350). Live tests also hard-code two player ids (`PAIR_ON_ONE_ROSTER`, currently `[111, 55]`, Desmond Top and Andrew Anderson, a pair that must share a roster) and a team-name prefix ("Twenty Thousand Hammers"); trades or renames can break them without any code change. The pair went stale once already: the original `[104, 174]` split across teams by trades and was re-pinned against the live API rosters (2026-12-04).
5. **`openDb` rewrites views.** Every `openDb` drops and recreates both effect views. `preview` and the repin script use `openExistingDb` precisely to avoid that, because they claim only to read. `preview` writes only its own preview tables (`synergy_history`, `season_skill`).
6. **`synergy_history` sits outside the schema version.** It is created on demand and migrated by `openHistoryTable`. After a measure change the first report reads "first report for this roster" on every card.
7. **Leaderboard order is by the `a` side.** `pairLeaderboard` sorts by `a_shrunk_delta` (for `salary`) or the metric's `a_` column. `player_a` is the lower `name_key`, so this ranks by one member, not a pair score, and which member is "a" is alphabetical. Use it as a listing, not a ranking of pair quality.
8. **`evaluate` total is rough.** `teamTotalShrunkDelta` sums both members' shrunk deltas per pair, so a player in six pairs counts six times.
9. **Whole-store views move on ingest.** `pair_effects`, `opponent_effects`, and `player_baselines` change when any game is ingested, through baselines. The report uses windowed equivalents. The store-wide method figures (median margin, close games, store counts) also drift.
10. **Team names are per point.** A player's team is a property of a point, and `/teams` returns the current roster, not who was on a team when a game was played. 2 of 5,898 points (both in game 1003, league 24) carry a team name that is neither of the game's `home_team`/`away_team`: a mid-season rename ("Swing Break (Des)"). `leagueTeams` builds rosters from point names; the point-differential statistic uses game names. Using game names for rosters would move one reference value (49.17 to 52.60 on the old reference scheme).
11. **Both-sides players.** A player recorded on both rows of the same point has one appearance, on offence. Across points, such a player can be teammate and opponent of the same person (game 997).
12. **Outside-line actors** are `line_changed = 1`: no teammate pairs, opponent pairs only. Zero-salary appearances are ordinary (24,057 of the first 70,874 appearances). A 7-player O-line pays 7.
13. **Re-ingest appends to `ingest_log`.** Facts are replaced, the log gains a row each time.
14. **Backfill is hard-coded** to weeks 1 and 2 of league 25 (marks 1017 and 1021) and cannot rebuild a week it has no target for.
15. **Landing dates are file mtimes.** Copying or touching report files changes the dates shown.
16. **Stale artifacts.** `preview.html` at the project root is a leftover from the retired single-file `preview --out preview.html` command; it is gitignored and not regenerated. `.superpowers\` holds old working logs and brainstorm files.
17. **Rewritten history.** Both this repo's and parity-mcp's histories were rewritten on 2026-11-07 to replace a placeholder author, so every commit SHA quoted in pre-11-07 documents is dead. `7988c81` (UUID ids) is a post-rewrite SHA.
18. **Credentials outside this repo.** An older handoff flagged a local Parity API key and Google Sheets credentials stored in plaintext in a separate `ParityAnalysis` project (an `appsettings.json` there and a copy on the Desktop), flagged for rotation in a `D:\Code\docs` handover from 2026-10-11. Not part of this project; not re-checked 2026-11-28.
19. **Manifest typo.** `package.json` has `"license": "UNLENSED"` (presumably `UNLICENSED`).
20. **Targeting data has no raw events.** The store keeps salary components, not event types. Throwaway receivers are unrecoverable, and `THREW_DROP` is attributed to the previous event's first actor even after a block or chained drop. The targeting report (6.7) filters drop pairs by same line and no other salary rule at the previous index; the filter is approximate, not a re-derivation.
21. **The identity overlay is read-time.** It does not change `players`, baselines, or any synergy measure. A future app that wants merged identities must load the overlay itself.
22. **Targeting percentiles differ from banned rating percentiles.** Section 6.3's "no percentile" rule is about the synergy rating. The targeting-fairness report uses reputation percentiles by design.
23. **`targeting-fairness.html` is outside `scanSite`.** It is regenerated by `buildSite` and linked explicitly from the landing page; copying or touching it does not change league list dates beyond the landing page's own mtime behaviour.
24. **The strip holds newcomers, not absentees.** Originally the hard three-season window erased a player whose every season was older than the span; the reader rejected that after seeing 29 of 88 league-25 actives on the strip (17 genuine newcomers, 11 returners, 1 thin season). Since 2026-12-04 the measure uses each player's own three most recent seasons, however old, so the strip means "never played before this season" or "under 20 points on the field". 17 of season 25's newcomers were verified against the store's leagues 17-24 and the backfilled API stats for leagues 1-16: no unmerged spellings found.
25. **`season_skill` sits outside the schema version.** Like `synergy_history`, it is created on demand by the preview feature, and the store's schema version covers ingested game data only. `store` rows for stored leagues are replaced wholesale on every preview run; `api` rows for leagues 1-16 are written only by the backfill script and survive a preview run untouched. The two sources never mix within a league.
26. **League 1's API stats are empty.** `GET /api/1/stats` returns an empty `stats` object (confirmed against the cached validation payloads), so the backfill prints `league 1: 0 players`. That is the API's own truth, not a script failure.
27. **Case-variant duplicate keys in API payloads.** `/api/<id>/stats` can carry the same player under keys differing only in case, which `JSON.parse` tolerates but PowerShell does not; the backfill parser is node-side and merges through the ingest's name normalization. The API's `pay` field is ignored: it does not reconcile with `salary_per_point * points_played`.
28. **The reputation validation gate has reference numbers.** `scripts\validate-reputation.mts` prints league 25's quintile band rates and Pearson r for the shipped measure; the 2026-12-04 run (59 ranked dots, 29 on the strip) gave 14.8/18.3/19.7/21.8/25.5 per 100 opportunities (r = 0.682) and 52.1/59.3/63.6/61.5/79.0 per 100 points (r = 0.573) against a career-based reference of 51.5-77.4 with r = 0.578. If a future change collapses monotonicity or r, stop and re-read before shipping.

## 11. Doc history

This file supersedes and replaces every document that was under `docs\superpowers\`. Those 12 files were all untracked and are listed in `.gitignore` (`docs/superpowers/`, "Local superpowers working docs ... Not published."), so they were never committed and cannot be recovered from git once deleted. `docs\spec.md` is not covered by that ignore rule, so it is tracked only if committed.

Absorbed:

| Original | Absorbed into |
|---|---|
| `specs\2026-11-04-parity-synergy-design.md` | Sections 3, 4, 7, 9.1, 9.2 (architecture, data model, metrics, ingest, outputs) |
| `specs\2026-11-05-parity-synergy-handoff.md` | 3.5, 9.2, 9.6, 9.8 (verified facts, first-ingest results, corrections) |
| `specs\2026-11-07-parity-synergy-handoff.md` | 9.6, 9.8, 10.1, 10.17 (repo consolidation, dead junction, history rewrite) |
| `specs\2026-11-07-team-preview-design.md` | 4.7, 6, 9.3, 9.7 (rating origin, privacy, delivery) |
| `specs\2026-11-07-team-preview-verification.md` | 6.4, 9.3, 9.8 (history table, reliability, unreproduced figures) |
| `specs\2026-11-08-team-preview-handover.md` | 5, 6, 9.7 (live report decision, history, standing rules) |
| `specs\2026-11-08-total-salary-synergy-design.md` | 4.7, 9.4, 9.5 |
| `specs\2026-11-08-total-salary-synergy-verification.md` | 8, 9.4, 9.7 (suite split, repin flow, ledger rulings) |
| `plans\2026-11-05-parity-synergy.md` | 3, 4.8 (file structure, review-focus invariants) |
| `plans\2026-11-07-parity-team-preview.md` | 4.6, 4.7, 10.10 (windows, reference scheme, team-name quirk) |
| `plans\2026-11-08-total-salary-synergy.md` | 4.7, 9.4, 9.5 |
| `2026-11-09-uuid-game-ids.md` (stray; implemented in commit `7988c81`) | 3.3 and 3.4 |

Dropped on purpose: task-by-task implementation steps and test bodies (the code and tests are the record), dated rating tables and per-pair examples (volatile), first-ingest row counts, and top-and-bottom pair lists (volatile). Charts, once deferred, are built (section 6). Leagues 10 to 16 remain an open user decision (3.1).

Added 2026-11-30: sections 6.6 and 6.7 (shared player identity overlay and targeting-fairness report), with decisions in 9.9 and 9.10 and traps in 10.20 to 10.23. Implemented the same day.

Added 2026-12-04: the targeting-fairness report's Level 2 (career-skill bands, skill-adjusted ratio) is replaced by the reputation scatter (measure, `season_skill` table, pre-17 API backfill, validation gate), folded into 6.7 with decisions in 9.9 and traps 10.24 to 10.28. The design doc `2026-12-04-reputation-scatter-design.md` is absorbed here and deleted.
