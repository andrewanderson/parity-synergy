import { escapeXml } from "./charts.js";
import { BASE_STYLE } from "./style.js";
import type { TargetRate, TargetingData, TargetingSeason } from "./targeting-metrics.js";
import { targetingGrade, type TargetingGrade } from "./targeting-metrics.js";
import { renderReputationScatter } from "./targeting-scatter.js";

/**
 * The targeting page's own additions: dense tables, filters, and the
 * rate cards. It never introduces an external resource.
 */
const TARGETING_STYLE = `
.data-table { width: 100%; border-collapse: collapse; margin: 10px 0 18px; }
.data-table th, .data-table td {
  border-bottom: 1px solid var(--line);
  padding: 7px 8px;
  text-align: left;
  vertical-align: top;
}
.data-table th {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  cursor: pointer;
  white-space: nowrap;
}
.data-table td.num, .data-table th.num { text-align: right; font-variant-numeric: tabular-nums; }
.rate-value { font-size: 28px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
.rate-sample { font-size: 12px; color: var(--muted); margin: 2px 0 8px; }
.toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
.toolbar select, .toolbar button {
  appearance: none;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 4px 8px;
  font: inherit;
  font-size: 13px;
  background: var(--paper);
}
.thin { color: #7a5c00; font-size: 12px; }
.generated { font-size: 12px; color: var(--muted); }
.grade-card {
  display: flex;
  gap: 18px;
  align-items: flex-start;
  background: #ffffff;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 14px 16px;
  margin: 6px 0 16px;
}
.grade-letter { font-size: 64px; font-weight: 800; line-height: 1; min-width: 70px; text-align: center; }
.grade-body { flex: 1; }
.grade-reason { font-size: 15px; margin: 4px 0 8px; }
.rc-track { position: relative; height: 10px; background: #e4e2dc; border-radius: 5px; margin: 8px 0 2px; }
.rc-parity { position: absolute; top: -4px; bottom: -4px; left: 50%; width: 2px; background: var(--ink); }
.rc-parity-label { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); font-size: 10px; color: var(--muted); }
.rc-dot { position: absolute; top: -2px; width: 14px; height: 14px; border-radius: 50%; transform: translateX(-50%); z-index: 2; }
.rc-scale { font-size: 10px; color: var(--muted); display: flex; justify-content: space-between; margin-top: 26px; }
details.dense { margin: 4px 0 14px; }
details.dense summary { cursor: pointer; color: var(--muted); font-size: 13px; }
.muted { color: var(--muted); }
.team-rows { display: flex; flex-direction: column; margin: 4px 0 16px; }
.team-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
  position: relative;
  background: transparent;
}
.team-row:hover { background: rgba(27,27,26,0.04); }
.team-name { width: 280px; font-size: 13px; flex-shrink: 0; }
.team-grade { width: 34px; text-align: center; font-size: 24px; font-weight: 800; flex-shrink: 0; }
.team-row .rc-track { flex: 1; margin-right: 8px; }
.team-row .rc-parity-label { top: 13px; }
.team-row .rc-scale { display: none; }
.hover-card {
  display: none;
  position: absolute;
  right: 8px;
  top: 100%;
  z-index: 20;
  width: 280px;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 10px 12px;
  box-shadow: 0 4px 14px rgba(0,0,0,0.15);
  font-size: 12px;
}
.team-row:hover .hover-card, .bar-wrap:hover .hover-card { display: block; }
.bar-wrap { position: relative; }
.mini-flow { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; margin: 0 0 6px; }
.mf { display: flex; justify-content: space-between; border: 1px solid var(--line); border-radius: 5px; padding: 2px 6px; }
.tf-line { color: var(--muted); margin: 0; }
.team-nobar { flex: 1; color: var(--muted); font-size: 12px; }
.pill { border: 1px solid var(--line); background: var(--paper); color: var(--ink); border-radius: 16px; padding: 4px 12px; font: inherit; font-size: 12px; cursor: pointer; }
.pill-active { background: var(--wash); border-color: var(--muted); box-shadow: inset 0 0 0 1px var(--muted); }
.scatter-toggle { margin-bottom: 6px; }
.legend { display: inline-flex; gap: 12px; margin-left: 10px; font-size: 12px; color: var(--muted); }
.legend-open, .legend-women, .legend-unknown { display: inline-flex; align-items: center; gap: 3px; }
.scatter-wrap svg { background: #ffffff; border: 1px solid var(--line); border-radius: 8px; display: block; }
.dot-open { fill: #4477aa; stroke: none; }
.dot-women { fill: #cc6677; stroke: none; }
.dot-unknown { fill: #9aa1a9; }
.band-open { stroke: #4477aa; fill: #4477aa; }
.band-women { stroke: #cc6677; fill: #cc6677; }
.strip-bg { fill: var(--wash); }
.strip-divider { stroke: var(--line); }
.strip-label { fill: var(--muted); font-style: italic; }
.parity-line .parity-rule { stroke: #5d5d59; opacity: 0.55; }
.parity-line path:not(.parity-rule) { stroke: transparent; }
`;

/** Every count uses the reader's locale digits, but never a decimal point. */
function count(value: number): string {
  return value.toLocaleString("en-CA");
}

/** Rates and shares print to one decimal; ratios keep three. */
function decimal(value: number, places: number): string {
  if (!Number.isFinite(value)) return "unavailable";
  return value.toFixed(places).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function rate(rate: TargetRate): string {
  return rate.per100 === null ? "unavailable" : decimal(rate.per100, 1);
}

function rateSample(rate: TargetRate): string {
  return `${count(rate.targets)} targets / ${count(rate.opportunities)} opportunities`;
}

function ordinal(percentile: number): string {
  const whole = Math.round(percentile);
  const remainder = whole % 100;
  if (remainder >= 11 && remainder <= 13) return `${whole}th`;
  const suffix = remainder % 10 === 1 ? "st" : remainder % 10 === 2 ? "nd" : remainder % 10 === 3 ? "rd" : "th";
  return `${whole}${suffix}`;
}

function playerLabel(row: { pseudonym: string; division: "open" | "women"; percentile: number | null }): string {
  const division = row.division === "open" ? "Open player" : "Woman player";
  return row.percentile === null
    ? `${row.pseudonym} · ${division}`
    : `${row.pseudonym} · ${division} · ${ordinal(row.percentile)} percentile`;
}

/** One numeric cell that carries its own sort value, including unavailable. */
function numCell(formatted: string, sortValue: number | string | null): string {
  const value = sortValue === null ? "" : String(sortValue);
  return `<td class="num" data-sort-value="${escapeXml(value)}">${escapeXml(formatted)}</td>`;
}

function headlineCard(title: string, headline: TargetingSeason["unadjusted"], kind: "open" | "women" | "ratio"): string {
  const label = kind === "open" ? "Open targets per 100 opportunities" : kind === "women" ? "Woman targets per 100 opportunities" : "Woman/Open ratio";
  const value =
    kind === "open" ? rate(headline.open)
    : kind === "women" ? rate(headline.women)
    : headline.ratio === null ? "unavailable" : decimal(headline.ratio, 3);
  const sample =
    kind === "open" ? rateSample(headline.open)
    : kind === "women" ? rateSample(headline.women)
    : `${rateSample(headline.women)} vs ${rateSample(headline.open)}`;
  const expectedShare =
    headline.expectedWomenShare === null ? "unavailable" : decimal(headline.expectedWomenShare, 3);
  return `<div class="card"><h3>${escapeXml(title)}</h3><div class="rate-value">${escapeXml(value)}</div>
    <p class="rate-sample">${escapeXml(label)}<br>${escapeXml(sample)}<br>
    Expected woman share ${escapeXml(expectedShare)}</p></div>`;
}

/** The bar axis is fixed and symmetric around parity (spec 6.7). */
const BAR_LOW = 0.5;
const BAR_HIGH = 1.5;

function barPosition(value: number): number {
  const percent = ((value - BAR_LOW) / (BAR_HIGH - BAR_LOW)) * 100;
  return Math.max(0, Math.min(100, percent));
}

const GRADE_COLOURS: Record<string, string> = {
  "A+": "#1c7c31",
  A: "#1c7c31",
  B: "#4f8a1e",
  C: "#a06a00",
  D: "#b03a1a",
  F: "#5c0e07",
};

function gradeReason(grade: TargetingGrade): string {
  if (grade.direction === "parity" || grade.gap === null || Math.round(grade.gap * 100) === 0) {
    return "Picking among equally eligible players, throwers chose women as often as Open players";
  }
  const percent = Math.round(grade.gap * 100);
  return grade.direction === "under"
    ? `Picking among equally eligible players, throwers chose Open players ${percent}% more often than women`
    : `Picking among equally eligible players, throwers chose women ${percent}% more often than Open players`;
}

/** ↑ above expectation, ↓ below, ≈ within 5% of it. */
function flowMarker(observed: number, expected: number): string {
  if (Math.abs(observed - expected) <= 0.05 * expected) return "≈";
  return observed > expected ? "↑" : "↓";
}

type FlowPair = { thrower: "open" | "women"; receiver: "open" | "women" };

/** One hover-cell flow: the marker alone carries the comparison. */
function flowCell(label: string, observed: number, expected: number): string {
  return `<div class="mf"><span>${escapeXml(label)}</span><b>${flowMarker(observed, expected)} ${escapeXml(count(observed))}</b></div>`;
}

/** The four flow cells shared by the team and season hover cards. */
type FlowCountKey = "openOpen" | "openWomen" | "womenOpen" | "womenWomen";

function flowCountKey(flow: FlowPair): FlowCountKey {
  return `${flow.thrower === "open" ? "open" : "women"}${flow.receiver === "open" ? "Open" : "Women"}`;
}

function flowGrid(flows: FlowPair[], observed: (flow: FlowPair) => number, expected: (flow: FlowPair) => number): string {
  const short = (flow: FlowPair): string =>
    `${flow.thrower === "open" ? "O" : "W"}->${flow.receiver === "open" ? "O" : "W"}`;
  return `<div class="mini-flow">${flows
    .map((flow) => flowCell(short(flow), observed(flow), expected(flow)))
    .join("")}</div>`;
}

/** The signed percentage a flow sits over or under its expectation. */
function flowPercent(observed: number, expected: number): number | null {
  return expected === 0 ? null : ((observed - expected) / expected) * 100;
}

function percentCell(value: number | null): string {
  if (value === null) return numCell("unavailable", null);
  const rounded = Math.round(value);
  return numCell(`${rounded > 0 ? "+" : ""}${rounded}%`, value);
}

/** The at-a-glance verdict card: letter, one-line reason, and the see-saw bar. */
function gradeCard(season: TargetingSeason): string {
  const headline = season.unadjusted;
  const grade = targetingGrade(headline.ratio);
  const colour = GRADE_COLOURS[grade.letter] ?? "#1b1b1a";
  if (grade.letter === "n/a") {
    return `<div class="grade-card" data-grade="n/a">
      <div class="grade-letter" style="color:${colour}">n/a</div>
      <div class="grade-body"><b>Season ${season.leagueId}</b>
        <p class="grade-reason">Rate unavailable for this season.</p></div>
    </div>`;
  }
  const bar = `<div class="bar-wrap">
      <div class="rc-track">
        <div class="rc-parity"></div>
        <div class="rc-parity-label">parity 1.00</div>
        <div class="rc-dot" style="left:${barPosition(headline.ratio!).toFixed(2)}%;background:${colour}"></div>
      </div>
      ${seasonHoverCard(season)}
    </div>
    <div class="rc-scale"><span>0.50 Open targeted more</span><span>1.50 Women targeted more</span></div>`;
  return `<div class="grade-card" data-grade="${escapeXml(grade.letter)}">
    <div class="grade-letter" style="color:${colour}">${escapeXml(grade.letter)}</div>
    <div class="grade-body"><b>Season ${season.leagueId}</b>
      <p class="grade-reason">${escapeXml(gradeReason(grade))}.</p>
      ${bar}
    </div>
  </div>`;
}

/** The season hover card: the same shape as a team's, over the season's own flows. */
function seasonHoverCard(season: TargetingSeason): string {
  const order: FlowPair[] = [
    { thrower: "open", receiver: "open" },
    { thrower: "open", receiver: "women" },
    { thrower: "women", receiver: "open" },
    { thrower: "women", receiver: "women" },
  ];
  const byFlow = new Map(season.genderFlows.map((flow) => [`${flow.thrower}->${flow.receiver}`, flow]));
  const ratioText = season.unadjusted.ratio === null ? "unavailable" : decimal(season.unadjusted.ratio, 3);
  const passes = season.genderFlows.reduce((sum, flow) => sum + flow.targets, 0);
  return `<div class="hover-card">
    ${flowGrid(order, (flow) => byFlow.get(`${flow.thrower}->${flow.receiver}`)?.targets ?? 0, (flow) => byFlow.get(`${flow.thrower}->${flow.receiver}`)?.expected ?? 0)}
    <p class="tf-line">Score ${escapeXml(ratioText)} · Total recorded passes ${count(passes)}</p>
  </div>`;
}

function teamRow(entry: TargetingSeason["teams"][number]): string {
  const grade = targetingGrade(entry.ratio);
  const colour = GRADE_COLOURS[grade.letter] ?? "#1b1b1a";
  const bar =
    grade.letter === "n/a"
      ? `<div class="team-nobar">Rate unavailable for this team</div>`
      : `<div class="rc-track">
      <div class="rc-parity"></div>
      <div class="rc-parity-label">parity</div>
      <div class="rc-dot" style="left:${barPosition(entry.ratio!).toFixed(2)}%;background:${colour}"></div>
    </div>`;
  const flows = entry.genderFlows;
  const expected = entry.expectedFlows;
  const ratioText = entry.ratio === null ? "unavailable" : decimal(entry.ratio, 3);
  const hover = `<div class="hover-card">
    ${flowGrid(
      [
        { thrower: "open", receiver: "open" },
        { thrower: "open", receiver: "women" },
        { thrower: "women", receiver: "open" },
        { thrower: "women", receiver: "women" },
      ],
      (flow) => flows[flowCountKey(flow)],
      (flow) => expected[flowCountKey(flow)],
    )}
    <p class="tf-line">Score ${escapeXml(ratioText)} · Total recorded passes ${count(entry.passes)}</p>
  </div>`;
  return `<div class="team-row">
    <div class="team-name">${escapeXml(entry.team)}</div>
    <div class="team-grade" data-grade="${escapeXml(grade.letter)}" style="color:${colour}">${escapeXml(grade.letter)}</div>
    ${bar}
    ${hover}
  </div>`;
}

function teamsSection(season: TargetingSeason): string {
  const rows = season.teams.map((entry) => teamRow(entry)).join("\n");
  return `<div class="team-rows">${rows}</div>`;
}

function table(headers: string[], rows: string[], attributes = ""): string {
  const head = headers.map((header, index) => `<th${index > 0 ? ' class="num"' : ""} data-sort>${escapeXml(header)}</th>`).join("");
  return `<table class="data-table" ${attributes}><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

function seasonSection(season: TargetingSeason): string {
  const headlineCards = [
    headlineCard("Equal targeting", season.unadjusted, "open"),
    headlineCard("Equal targeting", season.unadjusted, "women"),
    headlineCard("Equal targeting ratio", season.unadjusted, "ratio"),
  ].join("");

  const flowLabel = (flow: TargetingSeason["genderFlows"][number]): string =>
    `${flow.thrower === "open" ? "Open" : "Woman"}->${flow.receiver === "open" ? "Open" : "Woman"}`;
  const flows = season.genderFlows.map(
    (flow) =>
      `<tr><td>${escapeXml(flowLabel(flow))}</td>
       ${numCell(`${flowMarker(flow.targets, flow.expected)} ${count(flow.targets)}`, flow.targets)}${numCell(count(Math.round(flow.expected)), flow.expected)}
       ${percentCell(flowPercent(flow.targets, flow.expected))}</tr>`,
  );

  const throwerRows = season.throwers.map(
    (row) => `<tr data-division="${row.division}" data-percentile="${row.percentile ?? ""}">
      <td>${escapeXml(playerLabel(row))}</td>
      ${numCell(count(row.throws), row.throws)}
      ${numCell(count(row.womenTargets), row.womenTargets)}
      ${numCell(count(row.openTargets), row.openTargets)}
      ${numCell(row.expectedWomenShare === null ? "unavailable" : decimal(row.expectedWomenShare, 3), row.expectedWomenShare)}
      ${numCell(row.percentile === null ? "none" : ordinal(row.percentile), row.percentile)}
      <td>${row.throws < 20 ? '<span class="thin">small sample</span>' : ""}</td>
    </tr>`,
  );

  const receiverRows = season.receivers.map(
    (row) => `<tr data-division="${row.division}" data-percentile="${row.percentile ?? ""}">
      <td>${escapeXml(playerLabel(row))}</td>
      ${numCell(count(row.asReceiver.targets), row.asReceiver.targets)}
      ${numCell(count(row.asReceiver.opportunities), row.asReceiver.opportunities)}
      ${numCell(rate(row.asReceiver), row.asReceiver.per100)}
      ${numCell(row.percentile === null ? "none" : ordinal(row.percentile), row.percentile)}
      <td>${row.asReceiver.opportunities < 20 ? '<span class="thin">small sample</span>' : ""}</td>
    </tr>`,
  );

  const quality = season.quality;
  const qualityRows = [
    ["Completed targets", count(quality.completedTargets)],
    ["Counted dropped targets", count(quality.droppedTargets)],
    ["Line-changed actors excluded", count(quality.changedLineActors)],
    ["Cross-line actors excluded", count(quality.crossLineActors)],
    ["Self-pairs excluded", count(quality.selfPairs)],
    ["Malformed drop pairs excluded", count(quality.malformedDropPairs)],
    ["Lines with no eligible receiver excluded", count(quality.noEligibleReceivers)],
    ["Unknown throwers excluded", count(quality.unresolvedThrowers)],
    ["Unknown receivers excluded", count(quality.unresolvedReceivers)],
    ["Tentative overlay identities in this season", count(quality.tentativeIdentities)],
    ["Team name variants merged", count(season.mergedTeamVariants)],
    ["Dots on the no-reputation strip", count(season.stripPlayers)],
  ].map(([label, value]) => `<tr><td>${escapeXml(label)}</td>${numCell(value, null)}</tr>`);

  return `<section class="panel" id="panel-league-${season.leagueId}" hidden>
    <h2>Season ${season.leagueId}</h2>
    ${gradeCard(season)}
    <details class="dense"><summary>Detailed numbers</summary>
      <div class="cards">${headlineCards}</div>
    </details>
    <h3>Gender flows</h3>
    ${table(["Thrower->Receiver", "Targets", "Expected targets", "Vs expected"], flows)}
    <h3>Teams</h3>
    ${teamsSection(season)}
    <h3>Throwers</h3>
    <div class="toolbar"><label for="filter-throwers-${season.leagueId}">Show</label>
      <select id="filter-throwers-${season.leagueId}" data-filter-table="throwers-${season.leagueId}">
        <option value="">All</option><option value="open">Open</option><option value="women">Women</option>
      </select></div>
    ${table(["Player", "Throws", "To women", "To Open", "Expected woman share", "Percentile", "Sample"], throwerRows, `data-table-id="throwers-${season.leagueId}"`)}
    <h3>Receivers</h3>
    <div class="toolbar"><label for="filter-receivers-${season.leagueId}">Show</label>
      <select id="filter-receivers-${season.leagueId}" data-filter-table="receivers-${season.leagueId}">
        <option value="">All</option><option value="open">Open</option><option value="women">Women</option>
      </select></div>
    ${table(["Player", "Targets", "Opportunities", "Rate", "Percentile", "Sample"], receiverRows, `data-table-id="receivers-${season.leagueId}"`)}
    <h3>Data quality</h3>
    ${table(["Check", "Count"], qualityRows)}
    <h3>Does reputation predict targeting?</h3>
    <p class="muted">Each dot is one player this season. The x position is their reputation: the
    recency-weighted percentile of salary per point over that player's own three most recent
    seasons before this one, however old they are (nothing from this season). Players with no
    history at all, or under 20 points on the field, sit in the
    column at the right instead of a fake middle position. In each reputation band a dashed measure
    line per division shows that band's combined rate for Open players and for Women players, in
    the division's colour (Open triangles, Women circles, grey circles for an unknown division).
    Hover a line for its band, rate, and player count; hover any dot for both rates.</p>
    ${renderReputationScatter(season.reputationScatter, season.leagueId)}
  </section>`;
}

/**
 * Render the whole targeting-fairness page. The data is already anonymous;
 * the renderer's job is to make the two headline answers unmissable and to
 * keep every number beside its sample size.
 */
export function renderTargetingPage(data: TargetingData & { generatedAt: string }): string {
  // Newest season first: the tab strip reads left to right and the first
  // tab is the one opened by default.
  const seasons = [...data.seasons].sort((a, b) => b.leagueId - a.leagueId);
  const tabs = seasons
    .map(
      (season) =>
        `<button type="button" class="tab" data-target="panel-league-${season.leagueId}" aria-selected="false">Season ${season.leagueId}</button>`,
    )
    .join("");
  const sections = seasons.map(seasonSection).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Parity targeting fairness</title>
<style>${BASE_STYLE}${TARGETING_STYLE}</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>Parity targeting fairness</h1>
  <p class="lede muted">Are Women targeted as often as Open players, and does reputation explain
  who gets targeted?</p>
  <p class="lede muted">This report measures recorded targets, not every intended throw. Throwaways have no
  recorded receiver, so they are excluded. Rates are targets per 100 opportunities, where every other
  eligible player on the thrower's line gets one opportunity. Reputation is the recency-weighted
  percentile of salary per point over that player's own three most recent seasons before the one
  shown (the season immediately before counts most, anything older counts least; one or two seasons
  are enough), each season's percentile ranked within the player's own division among that
  season's active identities; it never uses the season being shown.</p>
  <p class="small muted">Generated ${escapeXml(data.generatedAt)}. These are the recorded facts of
  each season as played; sample sizes are printed beside every rate.
  Rows marked small sample have fewer than 20 throws or opportunities.</p>
</header>
<nav class="tabbar">${tabs}</nav>
${sections}
</div>
<script>
(function () {
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".tabbar .tab"));
  function activate(id) {
    var target = document.getElementById(id);
    if (target === null) return;
    var panels = Array.prototype.slice.call(document.querySelectorAll(".panel"));
    for (var i = 0; i < panels.length; i++) panels[i].hidden = panels[i] !== target;
    for (var j = 0; j < tabs.length; j++) {
      tabs[j].setAttribute("aria-selected", String(tabs[j].dataset.target === target.id));
    }
  }
  function fromHash() {
    var id = decodeURIComponent(window.location.hash.slice(1));
    activate(id === "" ? (tabs[0] ? tabs[0].dataset.target : "") : id);
  }
  for (var k = 0; k < tabs.length; k++) {
    tabs[k].addEventListener("click", function () {
      window.location.hash = this.dataset.target;
    });
  }
  window.addEventListener("hashchange", fromHash);
  fromHash();

  Array.prototype.slice.call(document.querySelectorAll("[data-filter-table]")).forEach(function (select) {
    select.addEventListener("change", function () {
      var table = document.querySelector('[data-table-id="' + select.dataset.filterTable + '"]');
      if (table === null) return;
      Array.prototype.slice.call(table.querySelectorAll("tbody tr")).forEach(function (row) {
        row.hidden = select.value !== "" && row.dataset.division !== select.value;
      });
    });
  });

  // The scatter's toggle flips both dot layers and both band-step layers,
  // the y-axis labels, and the y tick labels; the pills stay per-scatter.
  Array.prototype.slice.call(document.querySelectorAll(".scatter-toggle")).forEach(function (bar) {
    var wrap = bar.closest(".scatter-wrap");
    if (wrap === null) return;
    var pills = Array.prototype.slice.call(bar.querySelectorAll("[data-rate-mode]"));
    pills.forEach(function (pill) {
      pill.addEventListener("click", function () {
        var mode = this.dataset.rateMode;
        pills.forEach(function (other) {
          var active = other === this;
          other.classList.toggle("pill-active", active);
          other.setAttribute("aria-pressed", String(active));
        }, this);
        Array.prototype.slice.call(wrap.querySelectorAll("[data-dot-layer]")).forEach(function (layer) {
          layer.style.display = layer.dataset.dotLayer === mode ? "" : "none";
        });
        Array.prototype.slice.call(wrap.querySelectorAll("[data-step-layer]")).forEach(function (layer) {
          layer.style.display = layer.dataset.stepLayer === mode ? "" : "none";
        });
        Array.prototype.slice.call(wrap.querySelectorAll("[data-y-label]")).forEach(function (label) {
          label.style.display = label.dataset.yLabel === mode ? "" : "none";
        });
        Array.prototype.slice.call(wrap.querySelectorAll("[data-y-tick]")).forEach(function (tick) {
          tick.style.display = tick.dataset.yTick === mode ? "" : "none";
        });
        Array.prototype.slice.call(wrap.querySelectorAll("[data-parity]")).forEach(function (line) {
          line.style.display = line.dataset.parity === mode ? "" : "none";
        });
      });
    });
  });

  function parseSortValue(cell) {
    var text = cell.getAttribute("data-sort-value");
    if (text === null) return cell.textContent.trim();
    if (text === "") return null;
    var value = Number(text);
    return Number.isNaN(value) ? cell.textContent.trim() : value;
  }

  Array.prototype.slice.call(document.querySelectorAll("th[data-sort]")).forEach(function (header) {
    header.addEventListener("click", function () {
      var table = header.closest("table");
      if (table === null) return;
      var body = table.querySelector("tbody");
      if (body === null) return;
      var headers = Array.prototype.slice.call(header.parentNode.children);
      var column = headers.indexOf(header);
      var ascending = header.dataset.order !== "asc";
      Array.prototype.slice.call(body.querySelectorAll("tr")).sort(function (a, b) {
        var left = parseSortValue(a.children[column]);
        var right = parseSortValue(b.children[column]);
        if (typeof left === "number" && typeof right === "number") {
          return ascending ? left - right : right - left;
        }
        var leftText = String(left);
        var rightText = String(right);
        return ascending ? leftText.localeCompare(rightText) : rightText.localeCompare(leftText);
      }).forEach(function (row) { body.appendChild(row); });
      header.dataset.order = ascending ? "asc" : "desc";
    });
  });
})();
</script>
</body>
</html>
`;
}
