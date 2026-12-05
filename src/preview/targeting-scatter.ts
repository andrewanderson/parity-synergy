import { escapeXml } from "./charts.js";
import type { ReputationScatter } from "./targeting-metrics.js";

/**
 * The reputation scatter: one SVG per season panel, self-contained like
 * every other surface on the page (spec 6.3).
 *
 * Both y modes are drawn: one dot layer and one quintile step per
 * division per rate denominator, and the page's toggle script flips
 * between them. Layer visibility, the y-axis labels, and the toggle
 * pills are wired by `data-` attributes so the script never needs to
 * know the geometry. Players without a rankable reputation sit in a
 * gutter column at the right: same y axis as everything else, jittered
 * horizontally so the dots never stack into an unhoverable pile.
 */

const WIDTH = 660;
const HEIGHT = 360;
const PAD_LEFT = 54;
const PAD_BOTTOM = 44;
const PAD_TOP = 14;
const PLOT_WIDTH = 440;
/** Fixed y scales: both rates read against a stable 0-100 axis per mode. */
const Y_MAX = { opportunities: 40, points: 100 } as const;
/** The no-reputation gutter sits to the right of the plot, past a gap. */
const STRIP_GAP = 16;
const STRIP_WIDTH = 64;

type RateMode = "opportunities" | "points";

type ScatterDot = ReputationScatter["dots"][number];

const divisionWord = (division: ScatterDot["division"]): string =>
  division === "open" ? "Open" : division === "women" ? "Woman" : "Unknown division";

const denominatorWord = (mode: RateMode): string =>
  mode === "opportunities" ? "opportunities" : "points on field";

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
const STRIP_X0 = PAD_LEFT + PLOT_WIDTH + STRIP_GAP;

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

type Division = "open" | "women";

const isDivision = (division: ScatterDot["division"]): division is Division =>
  division === "open" || division === "women";

/**
 * One division's quintile step for one mode: each reputation band's
 * combined rate among that division's band members, drawn as a
 * horizontal run across the band in the division's colour. The rate is
 * not printed on the chart: a transparent wide hit path over the run
 * carries a hover title with the band, the rate, and who contributed.
 *
 * Bands are reputation ranges shared by both divisions: a division's
 * members of band 80-100 are exactly its own top quintile, because
 * reputation ranks within the division.
 */
function stepLayer(scatter: ReputationScatter, mode: RateMode, division: Division): string {
  const runs: string[] = [];
  for (let band = 0; band < 5; band += 1) {
    const lower = band * 20;
    const upper = (band + 1) * 20;
    const members = scatter.dots.filter(
      (dot) =>
        dot.division === division &&
        dot.reputation !== null &&
        dot.reputation >= lower &&
        (band === 4 ? dot.reputation <= upper : dot.reputation < upper),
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
    const d = `M ${x0} ${y.toFixed(1)} L ${x1} ${y.toFixed(1)}`;
    const title = `<title>${escapeXml(
      `${divisionWord(division)} · reputation ${band * 20}-${(band + 1) * 20} · ` +
        `${decimal(rate, 1)} targets per 100 ${denominatorWord(mode)} · ` +
        `${members.length} player${members.length === 1 ? "" : "s"} · ` +
        `${targets} targets / ${denominator} ${denominatorWord(mode)}`,
    )}</title>`;
    runs.push(
      `<path d="${d}" stroke-width="2"/>` +
        `<path d="${d}" stroke-width="10" stroke="transparent" fill="none" pointer-events="stroke">${title}</path>`,
    );
  }
  if (runs.length === 0) return "";
  const hidden = mode === "points" ? ' style="display:none"' : "";
  return `<g class="band-step band-${division}" data-step-layer="${mode}"${hidden}>${runs.join("")}</g>`;
}

/**
 * The uniform-targeting anchor for one mode: a faint dashed rule at the
 * season's overall rate, the rate every dot would carry if every thrower
 * picked uniformly among eligible receivers. It spans the ranked plot
 * only and carries its meaning on hover, not as a printed label.
 */
function parityLine(scatter: ReputationScatter, mode: RateMode): string {
  const value = scatter.parity[mode];
  if (value === null || !Number.isFinite(value)) return "";
  const y = Math.max(yFor(mode, value), PAD_TOP);
  const title = `<title>${escapeXml(
    `uniform targeting · ${decimal(value, 1)} targets per 100 ${denominatorWord(mode)} · ` +
      `every eligible player equally likely`,
  )}</title>`;
  const hidden = mode === "points" ? ' style="display:none"' : "";
  return `<g data-parity="${mode}" class="parity-line"${hidden}>` +
    `<path d="M ${PAD_LEFT} ${y.toFixed(1)} L ${PAD_LEFT + PLOT_WIDTH} ${y.toFixed(1)}" stroke-width="1.5" stroke-dasharray="5 4">${title}</path>` +
    `<path d="M ${PAD_LEFT} ${(y - 4).toFixed(1)} L ${PAD_LEFT + PLOT_WIDTH} ${(y - 4).toFixed(1)} L ${PAD_LEFT + PLOT_WIDTH} ${(y + 4).toFixed(1)} L ${PAD_LEFT} ${(y + 4).toFixed(1)} Z" stroke-width="10" stroke="transparent" fill="none" pointer-events="stroke">${title}</path>` +
    `</g>`;
}

function dotMarks(scatter: ReputationScatter, mode: RateMode): string {
  const marks: string[] = [];
  for (const dot of scatter.dots) {
    // A ranked dot always has a reputation; skip rather than trust it,
    // so malformed data degrades to a missing dot, not a NaN position.
    if (dot.reputation === null) continue;
    const cx = xFor(dot.reputation);
    const value = mode === "opportunities" ? dot.perOpp.per100 : dot.perPointPer100;
    if (value === null) continue;
    marks.push(marker(dot, cx, yFor(mode, value)));
  }
  // Strip dots share the chart's y axis; their x is jittered across the
  // gutter (deterministic slots, never an axis) so the column never
  // stacks into an unhoverable pile.
  stripDots(scatter, mode, marks);
  return marks.join("");
}

function stripDots(scatter: ReputationScatter, mode: RateMode, marks: string[]): void {
  const strip = scatter.strip;
  if (strip.length === 0) return;
  strip.forEach((dot, index) => {
    const value = mode === "opportunities" ? dot.perOpp.per100 : dot.perPointPer100;
    if (value === null) return;
    const cx = STRIP_X0 + ((index + 0.5) / strip.length) * STRIP_WIDTH;
    const cy = yFor(mode, Math.min(value, Y_MAX[mode]));
    marks.push(marker(dot, cx, cy));
  });
}

function yAxisLabels(mode: RateMode): string {
  // Both modes top out at 100 (a rate above 100 would need a player
  // targeted more often than points they were on the field for), so the
  // five tick positions are shared and only the labels differ: 0-40 by
  // 10 per opportunity, 0-100 by 25 per point.
  const fractions = [0, 0.25, 0.5, 0.75, 1];
  const labels = mode === "opportunities" ? ["0", "10", "20", "30", "40"] : ["0", "25", "50", "75", "100"];
  const height = HEIGHT - PAD_BOTTOM - PAD_TOP;
  return `<g data-y-label="${mode}" font-size="10" fill="currentColor" text-anchor="end"${mode === "points" ? ' style="display:none"' : ""}>` +
    fractions
      .map((fraction, index) => {
        const y = HEIGHT - PAD_BOTTOM - fraction * height;
        return `<text data-y-tick="${mode}" x="${PAD_LEFT - 6}" y="${(y + 3).toFixed(1)}"${mode === "points" ? ' style="display:none"' : ""}>${labels[index]}</text>`;
      })
      .join("") +
    `</g>`;
}

const legend = `<span class="legend"><span class="legend-open">&#9650; Open</span><span class="legend-women">&#9679; Women</span><span class="legend-unknown">&#9675; unknown division</span></span>`;

/**
 * One season's scatter. The gutter renders only when the season has
 * unranked players; the axis labels for both modes are always in the
 * markup so the toggle never has to build anything.
 */
export function renderReputationScatter(scatter: ReputationScatter, leagueId: number): string {
  const height = HEIGHT - PAD_BOTTOM - PAD_TOP;
  const axis = `<line x1="${PAD_LEFT}" y1="${HEIGHT - PAD_BOTTOM}" x2="${PAD_LEFT + PLOT_WIDTH}" y2="${HEIGHT - PAD_BOTTOM}" stroke="currentColor"/>` +
    `<line x1="${PAD_LEFT}" y1="${PAD_TOP}" x2="${PAD_LEFT}" y2="${HEIGHT - PAD_BOTTOM}" stroke="currentColor"/>`;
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
    : `<rect data-strip-bg class="strip-bg" x="${STRIP_X0 - 6}" y="${PAD_TOP}" width="${STRIP_WIDTH + 12}" height="${HEIGHT - PAD_BOTTOM - PAD_TOP}" rx="6"/>` +
      `<line data-strip-divider class="strip-divider" x1="${PAD_LEFT + PLOT_WIDTH + STRIP_GAP / 2}" y1="${PAD_TOP}" x2="${PAD_LEFT + PLOT_WIDTH + STRIP_GAP / 2}" y2="${HEIGHT - PAD_BOTTOM}"/>` +
      `<text data-strip-label class="strip-label" x="${STRIP_X0 + STRIP_WIDTH / 2}" y="${HEIGHT - PAD_BOTTOM + 14}" text-anchor="middle" font-size="9">no reputation yet</text>`;
  const yLabelPositions = { x: 14, y: PAD_TOP + height / 2 };
  return `<div class="scatter-wrap" data-scatter="scatter-${leagueId}">
  <div class="toolbar scatter-toggle">
    <button type="button" class="pill pill-active" data-rate-mode="opportunities" aria-pressed="true">Per opportunity</button>
    <button type="button" class="pill" data-rate-mode="points" aria-pressed="false">Per point on field</button>
    ${legend}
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
    ${parityLine(scatter, "opportunities")}
    ${parityLine(scatter, "points")}
    ${stepLayer(scatter, "opportunities", "open")}
    ${stepLayer(scatter, "opportunities", "women")}
    ${stepLayer(scatter, "points", "open")}
    ${stepLayer(scatter, "points", "women")}
    <!-- Dots after the step lines, so a dot's hover always wins over the
         band line's wide hit area underneath it. -->
    <g data-dot-layer="opportunities">${dotMarks(scatter, "opportunities")}</g>
    <g data-dot-layer="points" style="display:none">${dotMarks(scatter, "points")}</g>
  </svg>
</div>`;
}
