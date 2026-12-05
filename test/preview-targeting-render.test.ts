import { describe, expect, it } from "vitest";
import type { TargetingSeason } from "../src/preview/targeting-metrics.js";
import { renderTargetingPage } from "../src/preview/targeting-render.js";

const season: TargetingSeason = {
  leagueId: 21,
  unadjusted: {
    open: { targets: 101, opportunities: 500, per100: 20.2 },
    women: { targets: 80, opportunities: 250, per100: 32 },
    ratio: 1.584,
    expectedWomenShare: 0.4,
  },
  genderFlows: [
    { thrower: "open", receiver: "open", targets: 80, expected: 70.53 },
    { thrower: "open", receiver: "women", targets: 21, expected: 31 },
    { thrower: "women", receiver: "open", targets: 19, expected: 20 },
    { thrower: "women", receiver: "women", targets: 61, expected: 50 },
  ],
  reputationScatter: {
    parity: { opportunities: 20, points: 62.5 },
    dots: [
      {
        canonicalKey: "k-open",
        pseudonym: "P010",
        division: "open",
        reputation: 12.5,
        perOpp: { targets: 30, opportunities: 200, per100: 15 },
        perPointPer100: 45,
        pointsOnField: 67,
      },
      {
        canonicalKey: "k-women",
        pseudonym: "P011",
        division: "women",
        reputation: 87.5,
        perOpp: { targets: 25, opportunities: 150, per100: 16.7 },
        perPointPer100: 50.5,
        pointsOnField: 99,
      },
      {
        canonicalKey: "k-nodiv",
        pseudonym: "U002",
        division: null,
        reputation: null,
        perOpp: { targets: 5, opportunities: 100, per100: 5 },
        perPointPer100: 7.5,
        pointsOnField: 67,
      },
    ],
    strip: [
      {
        canonicalKey: "k-new",
        pseudonym: "U003",
        division: "women",
        reputation: null,
        perOpp: { targets: 2, opportunities: 40, per100: 5 },
        perPointPer100: 4,
        pointsOnField: 50,
      },
      {
        canonicalKey: "k-unknown",
        pseudonym: "U001",
        division: null,
        reputation: null,
        perOpp: { targets: 1, opportunities: 10, per100: 10 },
        perPointPer100: 10,
        pointsOnField: 33,
      },
    ],
  },
  stripPlayers: 2,
  teams: [
    {
      team: "T001",
      open: { targets: 50, opportunities: 250, per100: 20 },
      women: { targets: 40, opportunities: 125, per100: 32 },
      ratio: 1.6,
      expectedWomenShare: 0.4,
      genderFlows: { openOpen: 30, openWomen: 20, womenOpen: 15, womenWomen: 25 },
      expectedFlows: { openOpen: 25, openWomen: 25, womenOpen: 15.2, womenWomen: 30 },
      passes: 90,
    },
  ],
  throwers: [
    {
      pseudonym: "P042",
      division: "open",
      percentile: 56,
      throws: 30,
      womenTargets: 12,
      openTargets: 18,
      expectedWomenShare: 0.4,
    },
  ],
  receivers: [
    {
      pseudonym: "P117",
      division: "women",
      percentile: 83.33333333333334,
      asReceiver: { targets: 30, opportunities: 100, per100: 30 },
    },
    {
      pseudonym: "P118",
      division: "women",
      percentile: null,
      asReceiver: { targets: 1, opportunities: 5, per100: 20 },
    },
  ],
  quality: {
    completedTargets: 500,
    droppedTargets: 10,
    changedLineActors: 2,
    crossLineActors: 1,
    selfPairs: 1,
    malformedDropPairs: 1,
    noEligibleReceivers: 0,
    unresolvedThrowers: 0,
    unresolvedReceivers: 0,
    tentativeIdentities: 1,
  },
  mergedTeamVariants: 2,
};

describe("renderTargetingPage", () => {
  const html = renderTargetingPage({ seasons: [season], generatedAt: "2026-11-30T21:00:00.000Z" });

  it("titles the standalone report and opens with its scope", () => {
    expect(html).toContain("<title>Parity targeting fairness</title>");
    expect(html).toContain("recorded targets");
    expect(html).toContain("not every intended throw");
    expect(html).not.toContain("covers every intended throw");
  });

  it("prints both headlines with sample sizes and expected shares", () => {
    expect(html).toContain("Open targets per 100 opportunities");
    expect(html).toContain("Woman targets per 100 opportunities");
    expect(html).toContain("1.584");
    expect(html).toContain("101 targets");
    expect(html).toContain("500 opportunities");
    expect(html).toContain("Expected woman share");
    expect(html).toContain("0.4");
    expect(html).not.toContain("Similar-skill ratio");
    expect(html).not.toContain("skill-adjusted");
  });

  it("keeps seasons separate and teams labelled", () => {
    expect(html).toContain("Season 21");
    expect(html).toContain("T001");
    expect(html).not.toContain("Hammer Time");
  });

  it("puts the most recent season first, leftmost and default open", () => {
    const older = { ...season, leagueId: 17 };
    const ordered = renderTargetingPage({ seasons: [older, season], generatedAt: "2026-11-30T21:00:00.000Z" });
    const firstTab = ordered.indexOf('class="tab"');
    expect(ordered.slice(firstTab)).toMatch(/Season 21/);
    const tab21 = ordered.indexOf(">Season 21</button>");
    const tab17 = ordered.indexOf(">Season 17</button>");
    expect(tab21).toBeGreaterThan(-1);
    expect(tab17).toBeGreaterThan(tab21);
    const panel21 = ordered.indexOf('id="panel-league-21"');
    const panel17 = ordered.indexOf('id="panel-league-17"');
    expect(panel17).toBeGreaterThan(panel21);
  });

  it("labels anonymized players by division and reputation percentile", () => {
    expect(html).toContain("P042 · Open player · 56th percentile");
    expect(html).toContain("P117 · Woman player · 83rd percentile");
    expect(html).not.toContain("83th percentile");
    expect(html).toContain("P118 · Woman player");
    expect(html).not.toContain("P118 · Woman player ·");
    expect(html).not.toContain("Real Person");
    expect(html).not.toContain("real-name-key");
  });

  it("shows none in the percentile column for a player without one", () => {
    const receiverSection = html.slice(html.indexOf("<h3>Receivers</h3>"));
    expect(receiverSection).toContain(">none</td>");
  });

  it("pairs each gender flow in one column", () => {
    expect(html).toContain("<th data-sort>Thrower-&gt;Receiver</th>");
    expect(html).toContain(">Open-&gt;Open</td>");
    expect(html).toContain(">Woman-&gt;Woman</td>");
    expect(html).not.toMatch(/<td>(Open|Woman)<\/td><td>(Open|Woman)<\/td>/);
  });

  it("rounds each flow's expected targets to a whole number", () => {
    expect(html).toContain(">71</td>");
    expect(html).toContain('data-sort-value="70.53"');
    expect(html).not.toContain(">70.53</td>");
  });

  it("marks each flow's targets against its expected value", () => {
    // 80/70 and 61/50 are above expected; 21/31 below; 19/20 within 5%.
    expect(html).toContain(">↑ 80</td>");
    expect(html).toContain(">↓ 21</td>");
    expect(html).toContain(">≈ 19</td>");
    expect(html).toContain(">↑ 61</td>");
    expect(html).toContain('data-sort-value="19"');
  });

  it("opens the panel with the grade card", () => {
    // The fixture season has ratio 1.584: a real gap the other way.
    expect(html).toMatch(/<div class="grade-card" data-grade="F">/);
    expect(html).toContain("Picking among equally eligible players, throwers chose women 58% more often than Open players");
    expect(html).toContain('class="rc-parity"');
    expect(html).toContain('class="rc-dot"');
    expect(html).toContain("0.50 Open targeted more");
    expect(html).toContain("1.50 Women targeted more");
    expect(html).not.toContain("could be");
  });

  it("records facts without any interval apparatus", () => {
    expect(html).not.toContain("95%");
    expect(html).not.toContain("interval");
    expect(html).not.toContain("resample");
    expect(html).not.toContain('class="rc-whisker"');
    expect(html).not.toContain('class="rc-end"');
    expect(html).toContain("targets / 500 opportunities");
  });

  it("keeps skill language out of the grade card itself", () => {
    const start = html.indexOf('class="grade-card"');
    const end = html.indexOf("<details", start);
    const card = html.slice(start, end);
    expect(card).not.toContain("skill");
  });

  it("speaks of parity, never of a 0 percent gap", () => {
    for (const ratio of [1.0, 1.004, 0.996]) {
      const page = renderTargetingPage({
        seasons: [{ ...season, unadjusted: { ...season.unadjusted, ratio } }],
        generatedAt: "2026-11-30T21:00:00.000Z",
      });
      expect(page).toContain("throwers chose women as often as Open players");
      expect(page).not.toContain("0% more often");
    }
  });

  it("collapses the dense numbers into a details block", () => {
    expect(html).toContain("<details");
    expect(html).toContain("Open targets per 100 opportunities");
  });

  it("clamps the bar inside its axis", () => {
    for (const match of html.matchAll(/style="left:(-?[\d.]+)%/g)) {
      expect(Number(match[1])).toBeGreaterThanOrEqual(0);
      expect(Number(match[1])).toBeLessThanOrEqual(100);
    }
  });

  it("renders the reputation scatter as the last section", () => {
    const scatter = html.indexOf("Does reputation predict targeting?");
    const quality = html.indexOf("Data quality");
    expect(scatter).toBeGreaterThan(quality);
    expect(html).not.toContain("Level 2");
  });

  it("draws one scatter with band edges, division step lines, and shared tick labels", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    // One chart: the no-reputation players share this svg's y axis.
    expect(section.match(/<svg/g)).toHaveLength(1);
    // Ticks under the quintile edges, exactly 0..100 by 20.
    const ticks = [...section.matchAll(/data-x-tick="([\d.]+)"/g)].map((match) => Number(match[1]));
    expect(ticks).toEqual([0, 20, 40, 60, 80, 100]);
    // One step per division per mode, each in the division's colour.
    expect(section.match(/class="band-step band-open"/g)).toHaveLength(2);
    expect(section.match(/class="band-step band-women"/g)).toHaveLength(2);
    // Dashed verticals at the four interior band edges.
    expect(section.match(/data-band-edge/g)).toHaveLength(4);
    // The legend names the shapes and colours.
    expect(section).toContain("legend-open");
    expect(section).toContain("legend-women");
  });

  it("tops both y scales at 100 with mode-specific labels", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    expect(section).not.toContain(">120<");
    const mainChart = section.slice(section.indexOf("<svg"), section.indexOf("</svg>"));
    const opportunities = [...mainChart.matchAll(/<text data-y-tick="opportunities"[^>]*>(\d+)<\/text>/g)].map((match) => match[1]);
    expect(opportunities).toEqual(["0", "10", "20", "30", "40"]);
    const points = [...mainChart.matchAll(/<text data-y-tick="points"[^>]*>(\d+)<\/text>/g)].map((match) => match[1]);
    expect(points).toEqual(["0", "25", "50", "75", "100"]);
  });

  it("keeps the no-reputation column on the chart's own y axis, jittered to hover", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    expect(section).toContain("no reputation yet");
    // The gutter is visually its own region: a wash background behind
    // the dots, a solid divider from the ranked plot.
    expect(section).toContain("data-strip-bg");
    expect(section).toContain('class="strip-divider"');
    // Its label sits on the same row as the x tick numbers, so every
    // axis label reads at the bottom.
    const mainChart = section.slice(section.indexOf("<svg"), section.indexOf("</svg>"));
    const labelY = Number(mainChart.match(/data-strip-label[^>]*y="([\d.]+)"/)![1]);
    const tickY = Number(mainChart.match(/data-x-tick="100"[^>]*y="([\d.]+)"/)![1]);
    expect(labelY).toBe(tickY);
    // The single fixture strip dot sits inside the gutter, past the
    // ranked plot (x > PAD_LEFT + PLOT_WIDTH = 494), not below the chart.
    const stripCx = [...mainChart.matchAll(/cx="([\d.]+)"/g)].map((match) => Number(match[1]));
    expect(stripCx.some((cx) => cx > 494)).toBe(true);
    // With more strip dots the slots spread across the gutter (64 wide
    // starting at 510): distinct x positions, never one stacked pile.
    // The strip dot keeps both mode layers and the division shapes.
    expect(mainChart).toContain('data-dot-layer="opportunities"');
    expect(mainChart).toContain('data-dot-layer="points"');
    expect(mainChart).toContain("dot-women");
  });

  it("moves the band rate onto a hover title instead of printed labels", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    const mainChart = section.slice(section.indexOf("<svg"), section.indexOf("</svg>"));
    const steps = mainChart.slice(mainChart.indexOf("band-step"));
    // No printed rate numbers on the lines.
    expect(steps).not.toMatch(/<text[^>]*>\d+\.\d+<\/text>/);
    // The hover describes the band: division, range, rate, player count.
    expect(steps).toContain("Open · reputation 0-20 ·");
    expect(steps).toContain("targets per 100 opportunities ·");
    expect(steps).toContain("player");
  });

  it("puts the dots on top of the band lines, so a dot's hover wins", () => {
    const mainChart = html.slice(html.indexOf("<svg"), html.indexOf("</svg>"));
    const lastStep = mainChart.lastIndexOf('class="band-step');
    const firstDots = mainChart.indexOf('data-dot-layer="opportunities"');
    expect(firstDots).toBeGreaterThan(lastStep);
  });

  it("draws a faint uniform-targeting rule per mode, toggle-wired", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    const mainChart = section.slice(section.indexOf("<svg"), section.indexOf("</svg>"));
    // One faint rule per mode, hidden with its mode, spanning the ranked
    // plot only.
    expect(mainChart.match(/data-parity="opportunities"/g)).toHaveLength(1);
    expect(mainChart.match(/data-parity="points"/g)).toHaveLength(1);
    const script = html.slice(html.indexOf("<script>"));
    expect(script).toContain("data-parity");
    // The rule's meaning lives on hover: uniform targeting, with the rate.
    expect(mainChart).toContain("uniform targeting");
    expect(mainChart).toContain("20 targets per 100 opportunities");
    // The line stops at the ranked plot: no strip-gutter coverage.
    const parity = mainChart.slice(mainChart.indexOf('data-parity="opportunities"'), mainChart.indexOf("</g>", mainChart.indexOf('data-parity="opportunities"')));
    const xs = [...parity.matchAll(/x="([\d.]+)"/g)].map((match) => Number(match[1]));
    for (const x of xs) expect(x).toBeLessThanOrEqual(494);
  });

  it("carries both rate modes with a toggle and swaps the y axis with the dots", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    expect(section).toContain('data-rate-mode="opportunities"');
    expect(section).toContain('data-rate-mode="points"');
    expect(section).toContain('data-dot-layer="opportunities"');
    expect(section).toContain('data-dot-layer="points"');
    expect(section).toContain("targets per 100 opportunities");
    expect(section).toContain("targets per 100 points");
    // The script wires the pills to both layers and both axis labels.
    const script = html.slice(html.indexOf("<script>"));
    expect(script).toContain("rate-mode");
    expect(script).toContain("dot-layer");
  });

  it("places the y tick labels at their true heights on both modes", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    const mainChart = section.slice(section.indexOf("<svg"), section.indexOf("</svg>"));
    const ticksOf = (mode: string) =>
      [...mainChart.matchAll(new RegExp(`<text data-y-tick="${mode}"[^>]*y="([\\d.]+)"[^>]*>(\\d+)</text>`, "g"))]
        .map((match) => ({ y: Number(match[1]), label: Number(match[2]) }));
    // Labels ascend only as y descends: the top tick sits at the top of
    // the axis. Both modes now share the same five heights, capped at
    // 100.
    const opportunities = ticksOf("opportunities");
    expect(opportunities.map((tick) => tick.label)).toEqual([0, 10, 20, 30, 40]);
    expect([...opportunities].sort((a, b) => a.y - b.y).map((tick) => tick.label)).toEqual([40, 30, 20, 10, 0]);
    const points = ticksOf("points");
    expect(points.map((tick) => tick.label)).toEqual([0, 25, 50, 75, 100]);
    expect([...points].sort((a, b) => a.y - b.y).map((tick) => tick.label)).toEqual([100, 75, 50, 25, 0]);
    expect(points.map((tick) => tick.y)).toEqual(opportunities.map((tick) => tick.y));
  });

  it("marks divisions by shape and keeps the unknown division neutral", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    expect(section).toContain('class="dot-open"');
    expect(section).toContain('class="dot-women"');
    expect(section).toContain('class="dot-unknown"');
  });

  it("keeps each dot's hover short: name, percentile, and the two rates", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    // The per-player counts live in the tables; the hover stays light.
    expect(section).toContain("P010 · 12.5th percentile · 15 per 100 opportunities · 45 per 100 points");
    // No dot title carries sample counts (the band lines' hovers do,
    // since band rates exist nowhere else on the page).
    const mainChart = section.slice(section.indexOf("<svg"), section.indexOf("</svg>"));
    const dotLayers = mainChart.slice(mainChart.indexOf('data-dot-layer="opportunities"'));
    expect(dotLayers).not.toContain("targets /");
    // A strip dot says so instead of a percentile.
    expect(dotLayers).toContain("U003 · no reputation yet · 5 per 100 opportunities · 4 per 100 points");
  });

  it("reserves a labelled gutter for unranked players", () => {
    const section = html.slice(html.indexOf("Does reputation predict targeting?"));
    expect(section).toContain("no reputation yet");
  });

  it("discloses the strip count in the data-quality table", () => {
    const quality = html.slice(html.indexOf("<h3>Data quality</h3>"), html.indexOf("Does reputation predict targeting?"));
    expect(quality).toContain("Dots on the no-reputation strip");
    expect(quality).toContain(">1</td>");
  });

  it("renders the unavailable card without a bar when the ratio is missing", () => {
    const unavailable = {
      ...season,
      unadjusted: { ...season.unadjusted, ratio: null },
    };
    const html2 = renderTargetingPage({ seasons: [unavailable], generatedAt: "2026-11-30T21:00:00.000Z" });
    const card = html2.slice(html2.indexOf('class="grade-card"'), html2.indexOf("<details"));
    expect(card).toContain('data-grade="n/a"');
    expect(card).toContain("Rate unavailable for this season");
    expect(card).not.toContain('class="rc-track"');
  });

  it("shows each team as a grade row with a hover card", () => {
    const start = html.indexOf('<h3>Teams</h3>');
    const end = html.indexOf("<h3>", start + 5);
    const section = html.slice(start, end);
    expect(section).toContain('class="team-row"');
    expect(section).toContain('data-grade="');
    expect(section).toContain('class="rc-track"');
    expect(section).not.toContain("Open rate");
    expect(section).not.toContain("Expected woman share");
    const hover = section.slice(section.indexOf('class="hover-card"'));
    expect(hover).toContain("O-&gt;O");
    expect(hover).toContain("Total recorded passes");
  });

  it("marks each team's flows above, below, or at its own expectation in the hover", () => {
    const start = html.indexOf('<h3>Teams</h3>');
    const end = html.indexOf("<h3>", start + 5);
    const section = html.slice(start, end);
    const hover = section.slice(section.indexOf('class="hover-card"'));
    // 30 observed against an expectation of 25, 20 against 25, 15 against
    // 15.2 (within 5 percent), 25 against 30.
    expect(hover).toContain("↑ 30");
    expect(hover).toContain("↓ 20");
    expect(hover).toContain("≈ 15");
    expect(hover).toContain("↓ 25");
    // The markers carry the comparison; the expected counts stay out.
    expect(hover).not.toMatch(/expected/);
  });

  it("renders an unavailable team grade without a bar", () => {
    const teams = [...season.teams, {
      team: "T002",
      open: { targets: 0, opportunities: 0, per100: null },
      women: { targets: 0, opportunities: 0, per100: null },
      ratio: null,
      expectedWomenShare: null,
      genderFlows: { openOpen: 0, openWomen: 0, womenOpen: 0, womenWomen: 0 },
      expectedFlows: { openOpen: 0, openWomen: 0, womenOpen: 0, womenWomen: 0 },
      passes: 0,
    }];
    const html2 = renderTargetingPage({ seasons: [{ ...season, teams }], generatedAt: "2026-11-30T21:00:00.000Z" });
    const section = html2.slice(html2.indexOf('<h3>Teams</h3>'));
    expect(section).toContain('data-grade="n/a"');
    expect(section).toContain("Rate unavailable for this team");
    expect(section.slice(section.indexOf("T002"), section.indexOf("T002") + 1200)).not.toContain('class="rc-track"');
  });

  it("discloses merged team-name variants in the quality table", () => {
    const quality = html.slice(html.indexOf("<h3>Data quality</h3>"), html.indexOf("Does reputation predict targeting?"));
    expect(quality).toContain("Team name variants merged");
    expect(quality).toContain(">2</td>");
  });

  it("gives the season's see-saw bar a hover card like the team rows have", () => {
    const card = html.slice(html.indexOf('class="grade-card"'), html.indexOf("<details"));
    expect(card).toContain('class="bar-wrap"');
    const hover = card.slice(card.indexOf('class="hover-card"'));
    // The season's flows against the season's expectations.
    expect(hover).toContain("↑ 80");
    expect(hover).toContain("↓ 21");
    expect(hover).toContain("≈ 19");
    expect(hover).toContain("↑ 61");
    expect(hover).not.toMatch(/expected/);
    expect(hover).toContain("Score 1.584");
    expect(hover).toContain("Total recorded passes 181");
  });

  it("shows each gender flow's percentage over or under expectation", () => {
    expect(html).toContain("Vs expected</th>");
    // (80-70.53)/70.53, (21-31)/31, (19-20)/20, (61-50)/50.
    expect(html).toContain("+13%");
    expect(html).toContain("-32%");
    expect(html).toContain("-5%");
    expect(html).toContain("+22%");
    expect(html).toContain('data-sort-value="13.4');
  });

  it("shows no percentage when a flow has no expectation", () => {
    const html2 = renderTargetingPage({
      seasons: [{
        ...season,
        genderFlows: [
          { thrower: "open", receiver: "open", targets: 0, expected: 0 },
          ...season.genderFlows.slice(1),
        ],
      }],
      generatedAt: "2026-11-30T21:00:00.000Z",
    });
    const flows = html2.slice(html2.indexOf("<h3>Gender flows</h3>"), html2.indexOf("<h3>Teams</h3>"));
    expect(flows).toContain(">unavailable</td>");
    expect(flows).toContain('data-sort-value=""');
  });

  it("keeps thrower and receiver samples separate", () => {
    const throwerHead = html.indexOf("<h3>Throwers</h3>");
    const receiverHead = html.indexOf("<h3>Receivers</h3>");
    expect(throwerHead).toBeGreaterThan(-1);
    expect(receiverHead).toBeGreaterThan(throwerHead);
    expect(html.slice(throwerHead, receiverHead)).toContain("Throws");
    expect(html.slice(throwerHead, receiverHead)).not.toContain("Opportunities</th>");
    expect(html.slice(receiverHead)).toContain("Opportunities</th>");
    expect(html.slice(receiverHead)).toContain("Rate</th>");
  });

  it("discloses tentative overlay identities and season-scoped quality", () => {
    expect(html).toContain("Tentative overlay identities in this season");
    expect(html).toContain("Completed targets");
  });

  it("sorts from explicit numeric values and never treats unavailable as zero", () => {
    expect(html).toContain('data-sort-value="100"');
    expect(html).toContain('data-sort-value=""');
    expect(html).toContain("function parseSortValue");
    expect(html).toContain('text === ""');
  });

  it("is self-contained and interactive only through inline script", () => {
    expect(html).not.toMatch(/<script[^>]+src/i);
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toMatch(/<script>\s*\(\s*function/);
  });
});
