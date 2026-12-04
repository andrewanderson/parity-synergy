import { escapeXml } from "./charts.js";
import type { ReputationScatter } from "./targeting-metrics.js";

/**
 * The reputation scatter: one SVG per season panel, self-contained like
 * every other surface on the page (spec 6.3).
 *
 * Both y modes are drawn: one dot layer and one quintile step per rate
 * denominator, and the page's toggle script flips between them. Layer
 * visibility, the y-axis label, and the toggle pills are wired by
 * `data-` attributes so the script never needs to know the geometry.
 */

const WIDTH = 660;
const HEIGHT = 360;
const PAD_LEFT = 54;
const PAD_BOTTOM = 44;
const PAD_TOP = 14;
const PLOT_WIDTH = 440;
/** The strip column sits to the right of the plot, past a gap. */
const STRIP_GAP = 36;
const STRIP_WIDTH = 44;
/** Fixed y scales: both rates read against a stable axis per mode. */
const Y_MAX = { opportunities: 40, points: 120 } as const;

type RateMode = "opportunities" | "points";

type ScatterDot = ReputationScatter["dots"][number];

const divisionWord = (division: ScatterDot["division"]): string =>
  division === "open" ? "Open" : division === "women" ? "Woman" : "Unknown division";

function ordinal(percentile: number): string {
  const whole = Math.round(percentile);
  const suffix =
    whole % 100 >= 11 && whole % 100 <= 13 ? "th"
    : whole % 10 === 1 ? "st"
    : whole % 10 === 2 ? "nd"
    : whole % 10 === 3 ? "rd"
    : "th";
  return `${whole}${suffix}`;
}

function ordinalSuffix(percentile: number): string {
  // A fractional percentile (12.5) always reads "th"; only a whole
  // number takes st/nd/rd.
  if (!Number.isInteger(Math.round(percentile * 10) / 10)) return "th";
  return ordinal(percentile).slice(String(Math.round(percentile)).length);
}

function decimal(value: number, places: number): string {
  return value.toFixed(places).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

const xFor = (percentile: number): number => PAD_LEFT + (percentile / 100) * PLOT_WIDTH;
const STRIP_CX = PAD_LEFT + PLOT_WIDTH + STRIP_GAP + STRIP_WIDTH / 2;

function yFor(mode: RateMode, value: number): number {
  const height = HEIGHT - PAD_BOTTOM - PAD_TOP;
  return HEIGHT - PAD_BOTTOM - (value / Y_MAX[mode]) * height;
}

function marker(dot: ScatterDot, cx: number, cy: number): string {
  const title = `<title>${escapeXml(
    `${dot.pseudonym} · ${divisionWord(dot.division)}` +
      `${dot.perOpp.per100 === null ? "" : ` · ${decimal(dot.perOpp.per100, 1)} per 100 opportunities`}` +
      `${dot.perPointPer100 === null ? "" : ` · ${decimal(dot.perPointPer100, 1)} per 100 points`}` +
      ` · ${dot.perOpp.targets} targets / ${dot.perOpp.opportunities} opportunities / ${dot.pointsOnField} points` +
      ` · reputation ${dot.reputation === null ? "no reputation yet" : `${decimal(dot.reputation, 1)}${ordinalSuffix(dot.reputation)} percentile`}`,
  )}</title>`;
  if (dot.division === "open") {
    return `<path class="dot-open" d="M ${cx} ${cy - 5.5} L ${cx + 5} ${cy + 4} L ${cx - 5} ${cy + 4} Z">${title}</path>`;
  }
  if (dot.division === "women") {
    return `<circle class="dot-women" cx="${cx}" cy="${cy}" r="4.5">${title}</circle>`;
  }
  return `<circle class="dot-unknown" cx="${cx}" cy="${cy}" r="4.5">${title}</circle>`;
}

/**
 * The quintile step: each reputation band's combined rate for one mode,
 * drawn as a horizontal run across the band. A band's rate divides the
 * band's summed targets by its summed denominator (opportunities or
 * points on field), so the line never averages rates.
 */
function stepLayer(scatter: ReputationScatter, mode: RateMode): string {
  const runs: string[] = [];
  for (let band = 0; band < 5; band += 1) {
    const members = scatter.dots.slice(
      Math.floor((band * scatter.dots.length) / 5),
      Math.floor(((band + 1) * scatter.dots.length) / 5),
    );
    if (members.length === 0) continue;
    const targets = members.reduce((sum, dot) => sum + dot.perOpp.targets, 0);
    const denominator = members.reduce(
      (sum, dot) => sum + (mode === "opportunities" ? dot.perOpp.opportunities : dot.pointsOnField),
      0,
    );
    if (denominator === 0) continue;
    const rate = (targets / denominator) * 100;
    const x0 = xFor(band * 20);
    const x1 = xFor((band + 1) * 20);
    const y = yFor(mode, rate);
    runs.push(
      `<path d="M ${x0} ${y.toFixed(1)} L ${x1} ${y.toFixed(1)}" stroke-width="2.5"/>` +
        `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle">${decimal(rate, 1)}</text>`,
    );
  }
  if (runs.length === 0) return "";
  return `<g class="band-step" data-step-layer="${mode}" stroke="#1a7f37" fill="#1a7f37" font-size="10"${mode === "points" ? ' style="display:none"' : ""}>${runs.join("")}</g>`;
}

function dotMarks(scatter: ReputationScatter, mode: RateMode): string {
  const marks: string[] = [];
  for (const dot of scatter.dots) {
    const cx = xFor(dot.reputation!);
    const value = mode === "opportunities" ? dot.perOpp.per100 : dot.perPointPer100;
    if (value === null) continue;
    marks.push(marker(dot, cx, yFor(mode, value)));
  }
  for (const dot of scatter.strip) {
    const value = mode === "opportunities" ? dot.perOpp.per100 : dot.perPointPer100;
    if (value === null) continue;
    marks.push(marker(dot, STRIP_CX, yFor(mode, value)));
  }
  return marks.join("");
}

function yAxisLabels(mode: RateMode): string {
  // Both modes share the same five tick positions (the points axis is
  // exactly three times the opportunities axis), so the geometry is
  // computed once and only the labels differ: 0-40 per opportunity,
  // 0-120 per point.
  const ticks = [0, 10, 20, 30, 40].map((value) => ({
    label: mode === "opportunities" ? String(value) : String(value * 3),
    y: yFor("opportunities", value),
  }));
  return `<g data-y-label="${mode}" font-size="10" fill="currentColor" text-anchor="end"${mode === "points" ? ' style="display:none"' : ""}>` +
    ticks
      .map((tick) => `<text data-y-tick="${mode}" x="${PAD_LEFT - 6}" y="${(tick.y + 3).toFixed(1)}"${mode === "points" ? ' style="display:none"' : ""}>${tick.label}</text>`)
      .join("") +
    `</g>`;
}

/**
 * One season's scatter. The strip column renders only when the season
 * has unranked players; the axis labels for both modes are always in the
 * markup so the toggle never has to build anything.
 */
export function renderReputationScatter(scatter: ReputationScatter, leagueId: number): string {
  const height = HEIGHT - PAD_BOTTOM - PAD_TOP;
  const axis = `<line x1="${PAD_LEFT}" y1="${HEIGHT - PAD_BOTTOM}" x2="${PAD_LEFT + PLOT_WIDTH}" y2="${HEIGHT - PAD_BOTTOM}"/>` +
    `<line x1="${PAD_LEFT}" y1="${PAD_TOP}" x2="${PAD_LEFT}" y2="${HEIGHT - PAD_BOTTOM}"/>`;
  const bandEdges = [20, 40, 60, 80]
    .map(
      (edge) =>
        `<line data-band-edge x1="${xFor(edge)}" y1="${PAD_TOP}" x2="${xFor(edge)}" y2="${HEIGHT - PAD_BOTTOM}" stroke-dasharray="3 3"/>`,
    )
    .join("");
  const ticks = [0, 20, 40, 60, 80, 100]
    .map(
      (tick) =>
        `<text data-x-tick="${tick}" x="${xFor(tick)}" y="${HEIGHT - PAD_BOTTOM + 14}" text-anchor="middle" font-size="10">${tick}</text>`,
    )
    .join("");
  const stripBlock = scatter.strip.length === 0
    ? ""
    : `<line x1="${PAD_LEFT + PLOT_WIDTH + STRIP_GAP / 2}" y1="${PAD_TOP}" x2="${PAD_LEFT + PLOT_WIDTH + STRIP_GAP / 2}" y2="${HEIGHT - PAD_BOTTOM}" stroke-dasharray="3 3"/>` +
      `<text x="${STRIP_CX}" y="${HEIGHT - PAD_BOTTOM + 14}" text-anchor="middle" font-size="10">No reputation yet</text>`;
  const yLabelPositions = { x: 14, y: PAD_TOP + height / 2 };
  return `<div class="scatter-wrap" data-scatter="scatter-${leagueId}">
  <div class="toolbar scatter-toggle">
    <button type="button" class="pill pill-active" data-rate-mode="opportunities" aria-pressed="true">Per opportunity</button>
    <button type="button" class="pill" data-rate-mode="points" aria-pressed="false">Per point on field</button>
  </div>
  <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" style="width:100%;height:auto" role="img" aria-label="Targeting rate against reputation percentile">
    ${axis}
    ${bandEdges}
    ${stripBlock}
    ${ticks}
    <text x="${PAD_LEFT + PLOT_WIDTH / 2}" y="${HEIGHT - 6}" text-anchor="middle" font-size="11">reputation percentile</text>
    <text data-y-label="opportunities" x="${yLabelPositions.x}" y="${yLabelPositions.y}" text-anchor="middle" font-size="11" transform="rotate(-90 ${yLabelPositions.x} ${yLabelPositions.y})">targets per 100 opportunities</text>
    <text data-y-label="points" x="${yLabelPositions.x}" y="${yLabelPositions.y}" text-anchor="middle" font-size="11" transform="rotate(-90 ${yLabelPositions.x} ${yLabelPositions.y})" style="display:none">targets per 100 points</text>
    ${yAxisLabels("opportunities")}
    ${yAxisLabels("points")}
    <g data-dot-layer="opportunities">${dotMarks(scatter, "opportunities")}</g>
    <g data-dot-layer="points" style="display:none">${dotMarks(scatter, "points")}</g>
    ${stepLayer(scatter, "opportunities")}
    ${stepLayer(scatter, "points")}
  </svg>
</div>`;
}
