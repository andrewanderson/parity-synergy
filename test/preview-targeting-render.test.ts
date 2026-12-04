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
  skillAdjusted: {
    open: { targets: 101, opportunities: 500, per100: 20.2 },
    women: { targets: 80, opportunities: 250, per100: 32 },
    ratio: 1.31,
    expectedWomenShare: 0.4,
  },
  skillBands: [
    { band: "0-20", open: { targets: 10, opportunities: 100, per100: 10 }, women: { targets: 20, opportunities: 50, per100: 40 }, ratio: 4 },
    { band: "20-40", open: { targets: 20, opportunities: 100, per100: 20 }, women: { targets: 15, opportunities: 50, per100: 30 }, ratio: 1.5 },
    { band: "40-60", open: { targets: 25, opportunities: 100, per100: 25 }, women: { targets: 15, opportunities: 50, per100: 30 }, ratio: 1.2 },
    { band: "60-80", open: { targets: 22, opportunities: 100, per100: 22 }, women: { targets: 15, opportunities: 50, per100: 30 }, ratio: 1.36 },
    { band: "80-100", open: { targets: 24, opportunities: 100, per100: 24 }, women: { targets: 15, opportunities: 50, per100: 30 }, ratio: 1.25 },
  ],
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
      percentile: 21,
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
    unresolvedEligiblePlayers: 3,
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
    expect(html).toContain("1.31");
    expect(html).toContain("101 targets");
    expect(html).toContain("500 opportunities");
    expect(html).toContain("Expected woman share");
    expect(html).toContain("0.4");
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

  it("labels anonymized players by division and relative-skill percentile", () => {
    expect(html).toContain("P042 · Open player · 56th percentile");
    expect(html).toContain("P117 · Woman player · 83rd percentile");
    expect(html).not.toContain("83th percentile");
    expect(html).not.toContain("21th percentile");
    expect(html).not.toContain("Real Person");
    expect(html).not.toContain("real-name-key");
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

  it("presents the skill bands as level 2, last", () => {
    const bands = html.indexOf("Level 2");
    const quality = html.indexOf("Data quality");
    expect(bands).toBeGreaterThan(quality);
    expect(html.slice(bands)).toContain("Woman/Open ratio");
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
    const quality = html.slice(html.indexOf("<h3>Data quality</h3>"), html.indexOf("<h3>Level 2"));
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
