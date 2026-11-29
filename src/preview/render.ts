import {
  escapeXml,
  formatMoney,
  formatNumber,
  heatmapSvg,
  playerChemistrySvg,
  ratingBarSvg,
  signColour,
  signedMoney,
} from "./charts.js";
import {
  THIN_PAIR_GAMES,
  THIN_RATING_SHARED_POINTS,
} from "./rating.js";
import type { ResolvedTeam } from "./rosters.js";
import type { RatingStats } from "./stats.js";

/** Everything the page shows about one team. */
export type TeamSection = {
  team: ResolvedTeam;
  /** Each player's excess with each teammate, for the chemistry grid. */
  chemistry: {
    playerName: string;
    teammates: { name: string; excess: number; sharedPoints: number }[];
  }[];
  /** The team's best and worst pairing, with the pair's combined excess. */
  bestPair?: { a: string; b: string; sharedPoints: number; combinedExcess: number };
  worstPair?: { a: string; b: string; sharedPoints: number; combinedExcess: number };
  /** The team's top earners by baseline salary per point. */
  topEarners: { name: string; salaryPerPoint: number }[];
};

/** The whole page. */
export type PageData = {
  leagueId: number;
  /** The highest week in the store, 0 when no games have been played. */
  week: number;
  teams: TeamSection[];
  /** The 8x8 heatmap cells, row-major. */
  heatmap: { rowLabel: string; columnLabel: string; value: number; pointsCount: number }[];
  /** The maximum absolute cell value, for the colour scale. */
  heatmapMax: number;
  /** The method section's numbers, measured from the store. */
  method: RatingStats;
};

/** The page's styles. No external font, no import, no network. */
const STYLE = `
:root {
  --ink: #1b1b1a;
  --muted: #5d5d59;
  --line: #d9d9d4;
  --paper: #ffffff;
  --wash: #f6f6f3;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 24px 20px 56px;
  background: var(--wash);
  color: var(--ink);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  line-height: 1.45;
}
h1 { font-size: 26px; margin: 0 0 4px; }
h2 { font-size: 20px; margin: 40px 0 12px; padding-top: 14px; border-top: 2px solid var(--ink); }
h3 { font-size: 16px; margin: 0 0 8px; }
p { margin: 8px 0; }
.muted { color: var(--muted); }
.small { font-size: 13px; }
.tabular { font-variant-numeric: tabular-nums; }
.wrap { max-width: 1180px; margin: 0 auto; }
/* The lede is the section's opening paragraph, given a wider measure than
   a body paragraph. Sentences sit in their own paragraphs, so each one
   wraps naturally instead of a forced balance dragging the break into
   the middle of a phrase. */
.lede { max-width: 900px; }
.cards {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}
@media (min-width: 900px) {
  .cards { grid-template-columns: 1fr 1fr; }
}
.card {
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 14px 16px 12px;
  break-inside: avoid;
}
.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.card-head h3 { margin: 0; flex: 1 1 auto; min-width: 0; }
/* The rating block takes only the width its own content needs, so the
   number sits against the card's right edge with no gap. It does not
   shrink: a comparison note that wrapped to two lines under the number
   read worse than a team name that wrapped, so the name takes the
   squeeze instead. */
.card-head > div { flex: 0 0 auto; text-align: right; }
.rating { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
.rating-note { font-size: 12px; color: var(--muted); margin: 2px 0 6px; }
/* The warning notes are amber, well away from the red that now means
   negative synergy, so a warning is never mistaken for a value. */
.thin-note { font-size: 12px; color: #7a5c00; margin: 2px 0 6px; }
.roster-note { font-size: 12px; color: #7a5c00; margin: 0 0 6px; }
.trades h4 { margin: 8px 0 0; }
.trades .chips { margin-top: 4px; }
.chip.joined { border-color: #1d7a36; color: #1d7a36; }
.chip.left { border-color: #a03030; color: #a03030; }
@media (max-width: 560px) {
  /* On a narrow card the name needs the full width, so the rating sits
     above it rather than squeezing it. */
  .card-head { flex-wrap: wrap; }
  .card-head > div { order: -1; }
}
.stat-row { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 8px 0 4px; }
.stat { font-size: 13px; }
.stat b { font-variant-numeric: tabular-nums; }
/* The two player counts read as one pair, so they are kept on one line
   together: the group wraps to the next row as a unit rather than
   leaving "contributing" stranded on a line of its own. */
.stat-group { display: inline-flex; gap: 18px; }
.stat-group .stat { white-space: nowrap; }
/* The tab bar is the page's spine: one Overview tab and one per team. The
   active tab is filled ink-on-paper, so its state never rests on colour
   alone. */
.tabbar {
  display: flex;
  gap: 4px;
  margin: 24px 0 0;
  padding: 8px 0 0;
  border-bottom: 2px solid var(--ink);
  overflow-x: auto;
}
/* The row scrolls by wheel or touch when it must, but never shows a
   scrollbar: on Windows the scrollbar draws arrow buttons into the bar
   itself, which read as mystery controls. Nine short tabs fit anyway. */
.tabbar {
  scrollbar-width: none;
}
.tabbar::-webkit-scrollbar {
  display: none;
}
.tab {
  appearance: none;
  border: 0;
  background: none;
  border-bottom: 2px solid var(--ink);
  margin-bottom: -2px;
  padding: 6px 14px;
  font: inherit;
  font-size: 14px;
  color: var(--muted);
  white-space: nowrap;
  cursor: pointer;
}
.tab[aria-selected="true"] {
  background: var(--ink);
  color: var(--paper);
  border-radius: 6px 6px 0 0;
  border-bottom-color: transparent;
}
@media print {
  .tabbar { display: none; }
  .panel { display: block !important; }
}
.pair-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
.pair-box { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
.pair-box h4 { margin: 0 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.pair-box p { margin: 0; font-size: 13px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.chip { border: 1px solid var(--line); border-radius: 999px; padding: 2px 9px; font-size: 12px; background: var(--wash); }
.chip.unknown { border-style: dashed; color: var(--muted); }
.roster h4 { margin: 10px 0 2px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.card-chemistry { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 8px; }
.card-chemistry h4 { margin: 0 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.team-chemistry { margin-top: 16px; }
.team-chemistry h3 { margin: 0 0 2px; }
.team-chemistry .lede { margin: 4px 0 0; }
.chem-players { display: grid; grid-template-columns: 1fr; gap: 10px; margin-top: 10px; }
@media (min-width: 900px) { .chem-players { grid-template-columns: 1fr 1fr; } }
.chem-player h4 { margin: 0 0 2px; font-size: 13px; }
.chart { overflow-x: auto; }
/* The card charts scale to their container: a fixed-width SVG would
   overflow the card on a narrow screen. */
.chart svg { width: 100%; height: auto; max-width: 100%; }
/* The heatmap keeps its natural size and scrolls sideways when it does
   not fit, because scaling it down would make the numbers unreadable. */
.heatmap-chart svg { width: auto; height: auto; max-width: none; }
.legend {
  display: inline-block;
  font-size: 12px;
  color: var(--muted);
  margin: 2px 0 8px;
}
.swatch {
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 3px;
  vertical-align: -1px;
  margin-right: 4px;
}
.swatch.more { background: #4f9455; }
.swatch.less { background: #c0564e; }
.method-grid { display: grid; grid-template-columns: 1fr; gap: 6px 24px; }
@media (min-width: 760px) { .method-grid { grid-template-columns: 1fr 1fr; } }
.method-grid div { font-size: 14px; margin-bottom: 4px; }
.method-grid + h3 { margin-top: 22px; }
.note {
  background: var(--paper);
  border: 1px solid var(--line);
  border-left: 4px solid var(--ink);
  border-radius: 6px;
  padding: 10px 14px;
  margin: 12px 0;
}
`;

/** The page's title, naming the league and the pre-game week. */
function header(data: PageData): string {
  return `
    <header>
      <h1>Parity synergy pre-game analysis: league ${data.leagueId}, week ${data.week}</h1>
      <p class="lede muted">A synergy rating for each roster, built from every game in our store and
      the people on these rosters.</p>
      <p class="lede muted">This is a live report: it is regenerated as games are played and as
      rosters change.</p>
      <p class="small muted">Players are rated on their own store history, not on their current
      roster alone. A team's roster can change from game to game, so every number here is about
      the people on the roster and the history they carry, never about a team as an entity.</p>
    </header>`;
}

/**
 * One team card.
 *
 * The same card serves the overview grid and the team's own tab. The
 * list of traded players lives only on the team tab, where the roster
 * chips and the chemistry charts sit beside it; the overview card keeps
 * the roster-changed sentence beside the number, which is all a reader
 * scanning many cards needs.
 */
function teamCard(section: TeamSection, data: PageData, withTrades = false): string {
  const { team } = section;
  const returning = team.rosterNames.filter((name) => !team.unknownNames.includes(name));
  const pairCount = team.rating.pairCount;
  const sharedPoints = team.rating.sharedPointCount;
  const sharedGames = team.sharedGames;
  const hasRating = team.rating.contributingPlayers > 0;

  const best = section.bestPair
    ? `<div class="pair-box"><h4>Best pairing</h4><p><b>${escapeXml(section.bestPair.a)}</b> with
       <b>${escapeXml(section.bestPair.b)}</b><br><span class="tabular">${signedMoney(section.bestPair.combinedExcess)}</span>
       combined excess per shared point over <span class="tabular">${section.bestPair.sharedPoints}</span> shared points</p></div>`
    : "";
  const worst = section.worstPair
    ? `<div class="pair-box"><h4>Weakest pairing</h4><p><b>${escapeXml(section.worstPair.a)}</b> with
       <b>${escapeXml(section.worstPair.b)}</b><br><span class="tabular">${signedMoney(section.worstPair.combinedExcess)}</span>
       combined excess per shared point over <span class="tabular">${section.worstPair.sharedPoints}</span> shared points</p></div>`
    : "";

  const earners = section.topEarners
    .map(
      (earner) =>
        `<span class="chip tabular">${escapeXml(earner.name)}: ${formatMoney(Math.round(earner.salaryPerPoint))}/point</span>`,
    )
    .join("");

  // A roster with no shared history has no rating to report. Showing a
  // zero would read as a mid-pack result rather than as missing data.
  // The comparison note sits under the number in the corner, so the
  // corner block always carries the headline stat and its caption
  // together. The number takes the palette's full colour for its sign,
  // so a small positive rating still reads as positive rather than as
  // the near-neutral grey a faded bar would give.
  const ratingColour = signColour(team.rating.rating, "synergy");
  const ratingBlock = hasRating
    ? `<div class="rating tabular"${
        ratingColour === undefined ? "" : ` style="color: ${ratingColour}"`
      }>${team.rating.rating >= 0 ? "+" : ""}${formatNumber(team.rating.rating)}</div>
       <p class="rating-note tabular">${changeNote(team)}</p>`
    : `<div class="rating muted tabular">no rating</div>
       <p class="rating-note">no shared history on this roster yet</p>`;

  // A roster change is its own news: the two figures then describe
  // different groups of people, so the card says so beside the number.
  const rosterNote = team.rosterChanged
    ? `<p class="roster-note">The roster changed since the last report, so this figure is for a different group of people than the one it is compared against.</p>`
    : "";

  // The people behind that change: who arrived and who left, one chip
  // each with the direction on it, so the list reads without a legend.
  // Shown on the team tab only.
  const trades =
    withTrades && team.moves && (team.moves.joined.length > 0 || team.moves.left.length > 0)
      ? `<div class="trades">
           <h4>Trades since the last report</h4>
           <div class="chips">${[
             ...team.moves.joined.map(
               (name) => `<span class="chip joined">in: ${escapeXml(name)}</span>`,
             ),
             ...team.moves.left.map(
               (name) => `<span class="chip left">out: ${escapeXml(name)}</span>`,
             ),
           ].join("")}</div>
         </div>`
      : "";

  // A rating on little weight is not a rating close to zero. The card
  // says so next to the number, with the two figures that make it thin:
  // how few shared points back it, and how much of that little weight
  // sits on pairings that have barely shared any games.
  const thinShare = Math.round(team.rating.thinWeightShare * 100);
  const thinNote =
    hasRating && sharedPoints < THIN_RATING_SHARED_POINTS
      ? `<p class="thin-note">Small sample: ${sharedPoints} points, ${thinShare}% on <${THIN_PAIR_GAMES}-game pairings.</p>`
      : "";

  return `
    <article class="card">
      <div class="card-head">
        <h3>${escapeXml(team.name)}</h3>
        <div>
          ${ratingBlock}
        </div>
      </div>
      ${rosterNote}
      ${trades}
      ${thinNote}
      <div class="stat-row small">
        <span class="stat tabular"><b>${pairCount}</b> pairings</span>
        <span class="stat tabular"><b>${sharedPoints}</b> shared points</span>
        <span class="stat tabular"><b>${sharedGames}</b> shared games</span>
        <span class="stat-group">
          <span class="stat tabular"><b>${team.storePlayerIds.length}</b> of ${team.rosterNames.length} players in our data</span>
          <span class="stat tabular"><b>${team.rating.contributingPlayers}</b> contributing</span>
        </span>
      </div>
      ${
        hasRating
          ? `<div class="chart">${ratingBarSvg({
              label: "Current synergy",
              value: team.rating.rating,
              max: ratingScaleMax(data),
              note: `${pairCount} pairings, ${sharedGames} shared games`,
              pairCount,
            })}</div>`
          : ""
      }
      <div class="pair-grid">${best}${worst}</div>
      <div class="roster">
        <h4>Top earners by salary per point</h4>
        <div class="chips">${earners}</div>
        <h4>Roster with history in our data (${returning.length})</h4>
        <div class="chips">${returning.map((name) => `<span class="chip">${escapeXml(name)}</span>`).join("")}</div>
        <h4>No history in our data (${team.unknownNames.length})</h4>
        <div class="chips">${
          team.unknownNames.length > 0
            ? team.unknownNames.map((name) => `<span class="chip unknown">${escapeXml(name)}</span>`).join("")
            : '<span class="small muted">None</span>'
        }</div>
      </div>
    </article>`;
}

/**
 * The line under the rating: the change since the last ingested game.
 * A roster change is reported on its own line, because it is a
 * different kind of news and the two together do not fit beside the
 * number.
 */
function changeNote(team: ResolvedTeam): string {
  if (!team.hasComparison) return "first report for this roster";
  if (team.changeSinceLastGame === undefined) return "no change since the last report";
  const change = team.changeSinceLastGame;
  const sign = change >= 0 ? "+" : "";
  return `${sign}${formatNumber(change)} since last game`;
}

/** The shared scale the rating bars are drawn on. */
function ratingScaleMax(data: PageData): number {
  const highest = Math.max(
    ...data.teams.map((section) => Math.abs(section.team.rating.rating)),
    1,
  );
  return Math.ceil(highest / 10) * 10;
}

/** The league-wide map: the roster-vs-roster heatmap. */
function heatmapBlock(data: PageData): string {
  const svg = heatmapSvg(data.heatmap, {
    max: data.heatmapMax,
  });
  return `
    <div class="block">
      <h2>Head-to-head matchups</h2>
      <p class="lede muted">Each row: how that team's players earn per point against each opponent,
      compared with their usual.</p>
      <p class="lede muted">Read a row left to right; every cell carries the number of points
      behind it.</p>
      <p class="legend"><span class="swatch more"></span> earn more than usual
      <span class="swatch less"></span> earn less than usual</p>
      <div class="chart heatmap-chart">${svg}</div>
      <p class="small muted">${workedExample(data)}</p>
    </div>`;
}

/**
 * One row of the matrix, walked as a sentence, so the chart's direction
 * is taught by example rather than by instruction.
 */
function workedExample(data: PageData): string {
  const first = data.heatmap[0];
  if (first === undefined) return "";
  const row = first.rowLabel;
  const matchups = data.heatmap.filter(
    (cell) => cell.rowLabel === row && cell.columnLabel !== row,
  );
  const shown = matchups
    .slice(0, 3)
    .map(
      (cell) =>
        `${row}'s players vs ${cell.columnLabel}'s: ${cell.value > 0 ? "+" : ""}${Math.round(cell.value)}`,
    );
  if (shown.length === 0) return "";
  const more = matchups.length > shown.length ? " \u2026" : "";
  return `Read one row left to right: ${shown.join(" \u00b7")}${more}`;
}

/** One team's tab: its card, then the chemistry charts that belong to it. */
function teamPanel(section: TeamSection, data: PageData): string {
  const id = panelId(shortLabel(section.team.name, teamNames(data)));
  const rows = section.chemistry
    .map(
      (player) => `
      <div class="chem-player">
        <div class="chart">${playerChemistrySvg({
          playerName: player.playerName,
          teammates: player.teammates,
        })}</div>
      </div>`,
    )
    .join("");
  return `
    <section class="panel" id="panel-${id}" hidden>
      ${teamCard(section, data, true)}
      <div class="team-chemistry">
        <h3>Each player's excess per shared point with each teammate</h3>
        <p class="lede muted">Who carries the chemistry and who is dragged down by it, on this
        roster alone.</p>
        <p class="legend">Synergy: salary excess per shared point. Zero means the player earned
        what they would have earned alone. Green is above zero, red is below.</p>
        <div class="chem-players">${rows}</div>
      </div>
    </section>`;
}

/** The method section: how the numbers were made and what they mean. */
function methodBlock(data: PageData): string {
  const method = data.method;
  const sharedGameCounts = data.teams.map((section) => section.team.sharedGames);
  const leagueMin = sharedGameCounts.length > 0 ? Math.min(...sharedGameCounts) : 0;
  const leagueMax = sharedGameCounts.length > 0 ? Math.max(...sharedGameCounts) : 0;
  return `
    <div class="block">
      <h2>How this was made</h2>
      <div class="note">
        <p><b>The rating</b> measures how much a roster's players earn per point when they are on a
        line together, compared with what the same players earn per point across all their points. It
        counts a player's whole salary, so it moves with everything they earn: the goals and assists they
        make, the passes they complete, and the bonuses every player on a line shares. A player who earns
        more per point with a particular teammate than alone pushes their own rating up.</p>
        <p>Each player's excess with each teammate is averaged over their teammates, weighted by how
        much history each pairing has. The team rating is the mean over its players, so a player counts
        once no matter how many teammates they have, and thin pairings count for less. A pair needs at
        least 5 shared points to count.</p>
        <p>A positive rating means the roster earns more per point with each other than the same
        players would alone. A rating near zero means the players neither lift each other nor
        drag each other down, which is a real result and not a lack of one: a roster can have a lot of
        shared history and still be flat.</p>
        <p>A rating on little history is not a rating close to zero. The rosters with the most shared
        history sit closest to zero and the thin ones hold the extremes in both directions, which is
        why every card carries its sample size.</p>
        <p><b>This is a live report.</b> Each rating covers every game in our store, so it moves as the
        season is played. The change since the last game is the difference from the previous report's
        figure. When a roster has changed, that comparison spans two different groups of people, and
        the card says so.</p>
      </div>
      <div class="method-grid">
        <div>Correlation with point differential: <b class="tabular">${method.correlationWithPointDiff.toFixed(3)}</b></div>
        <div>Correlation with amount of shared history: <b class="tabular">${method.correlationWithSharedPoints.toFixed(3)}</b></div>
        <div>The median game margin was <b class="tabular">${method.medianGameMargin}</b> points</div>
        <div>Games decided by 3 points or fewer: <b class="tabular">${method.gamesDecidedByThreeOrFewer}</b> of ${method.gamesInStore}</div>
        <div>Shared games behind these rosters' ratings: <b class="tabular">${leagueMin}</b> to <b class="tabular">${leagueMax}</b></div>
        <div>Store: <b class="tabular">${method.gamesInStore}</b> games, <b class="tabular">${method.pointsInStore}</b> points, <b class="tabular">${method.playersInStore}</b> players</div>
      </div>
      <h3>What these numbers do not say</h3>
      <ul class="small muted">
        <li>A player's team is a property of a game, not of a person. Teams trade, and players change
        teams mid-season, so no number here is a team's record or a head-to-head history between two
        teams as entities.</li>
        <li>Players with no history in our data may well have played in leagues our store does not
        cover. We report that gap rather than guessing at a player's background.</li>
        <li>Pairings and shared games are sample sizes. A rating on few pairings rests on less
        evidence than a rating on many, and every card says which it is.</li>
        <li>A rating is not a record of who has played well. It says how much a group of people
        earn per point when they are on a line together, over what the same people earn alone.</li>
      </ul>
    </div>`;
}

/** The team names on the page, in page order. */
function teamNames(data: PageData): string[] {
  return data.teams.map((section) => section.team.name);
}

/**
 * The tab label for a team: its parenthetical captain where there is one,
 * and the full name when two teams would otherwise share a tab.
 *
 * The same rule as the heatmap's labels, for the same reason: two tabs
 * named "Nick" would collapse into one ambiguous control.
 */
export function shortLabel(name: string, allNames: string[] = []): string {
  const match = /\(([^()]+)\)\s*$/.exec(name);
  if (match === null) return name;
  const captain = match[1]!;
  const others = allNames.filter((other) => other !== name);
  const clash = others.some((other) => /\(([^()]+)\)\s*$/.exec(other)?.[1] === captain);
  return clash ? name : captain;
}

/** A stable element id for a tab label: lowercased, condensed to dashes. */
function panelId(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "team" : slug;
}

/** The tab bar: Overview, then one tab per team in page order. */
function tabbar(data: PageData): string {
  const names = teamNames(data);
  const tabs = [
    `<button type="button" class="tab" data-target="panel-overview" aria-selected="true">Overview</button>`,
    ...data.teams.map((section) => {
      const label = shortLabel(section.team.name, names);
      const id = panelId(label);
      return `<button type="button" class="tab" data-target="panel-${id}" aria-selected="false">${escapeXml(label)}</button>`;
    }),
  ];
  return `<nav class="tabbar">${tabs.join("")}</nav>`;
}

/** Build the complete HTML document. */
export function renderPage(data: PageData): string {
  const cards = data.teams.map((section) => teamCard(section, data)).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${STYLE}</style>
</head>
<body>
<div class="wrap">
${header(data)}
${tabbar(data)}
<section class="panel" id="panel-overview">
<div class="block">
<h2>The teams</h2>
<p class="lede muted">One card per roster, ordered by rating. Each card carries the sample size behind
the number: pairings, shared points, and shared games.</p>
<div class="cards">${cards}</div>
</div>
${heatmapBlock(data)}
${methodBlock(data)}
</section>
${data.teams.map((section) => teamPanel(section, data)).join("\n")}
</div>
<script>
(function () {
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".tabbar .tab"));
  function activate(id) {
    var target = document.getElementById("panel-" + id);
    if (target === null) return;
    var panels = Array.prototype.slice.call(document.querySelectorAll(".panel"));
    for (var i = 0; i < panels.length; i++) panels[i].hidden = panels[i] !== target;
    for (var j = 0; j < tabs.length; j++) {
      tabs[j].setAttribute("aria-selected", String(tabs[j].dataset.target === target.id));
    }
  }
  function fromHash() {
    var id = decodeURIComponent(window.location.hash.slice(1));
    activate(id === "" ? "overview" : id);
  }
  for (var k = 0; k < tabs.length; k++) {
    tabs[k].addEventListener("click", function () {
      window.location.hash = this.dataset.target.replace(/^panel-/, "");
    });
  }
  window.addEventListener("hashchange", fromHash);
  fromHash();
})();
</script>
</body>
</html>
`;
}
