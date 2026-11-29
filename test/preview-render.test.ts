import { describe, expect, it } from "vitest";
import { renderPage, type PageData } from "../src/preview/render.js";

const data: PageData = {
  leagueId: 25,
  week: 3,
  teams: [
    {
      team: {
        name: "Set Phasers to Huck (Nick)",
        rosterNames: ["Kyle Hunter"],
        storePlayerIds: [1],
        unknownNames: ["New Player"],
        rating: {
          rating: 65.42,
          playerRatings: [],
          pairCount: 24,
          contributingPlayers: 9,
          sharedPointCount: 1504,
          thinWeightShare: 0.3,
        },
        sharedGames: 88,
        changeSinceLastGame: 3.1,
        rosterChanged: false,
        hasComparison: true,
        gameHighWater: 1017,
        rosterSignature: "1,2,3",
      },
      chemistry: [
        { playerName: "Kyle Hunter", teammates: [{ name: "Bryan Mendez", excess: 1129, sharedPoints: 31 }] },
      ],
      bestPair: { a: "Kyle Hunter", b: "Bryan Mendez", sharedPoints: 31, combinedExcess: 949 },
      worstPair: { a: "Kyle Hunter", b: "Sarah Thompson", sharedPoints: 8, combinedExcess: -3172 },
      topEarners: [{ name: "Kyle Hunter", salaryPerPoint: 5802 }],
    },
  ],
  heatmap: [{ rowLabel: "A", columnLabel: "B", value: 120, pointsCount: 2200 }],
  heatmapMax: 150,
  method: {
    gamesInStore: 154,
    pointsInStore: 5898,
    playersInStore: 198,
    correlationWithPointDiff: -0.187,
    correlationWithSharedPoints: -0.324,
    medianGameMargin: 4,
    gamesDecidedByThreeOrFewer: 73,
  },
};

describe("renderPage", () => {
  it("titles the report as pre-game analysis for its league and week", () => {
    const html = renderPage(data);
    expect(html).toContain("Parity synergy pre-game analysis: league 25, week 3");
  });

  it("prints the week it is given, which is the one about to happen", () => {
    const html = renderPage({ ...data, week: 1 });
    expect(html).toContain("league 25, week 1");
  });

  it("includes every section", () => {
    const html = renderPage(data);
    expect(html).toContain("Set Phasers to Huck (Nick)");
    expect(html).toContain("65.4");
    expect(html).toContain("24");
    expect(html).toContain("New Player");
    expect(html).toContain("Bryan Mendez");
    expect(html).toContain("$1,129");
  });

  it("formats the salary figures as money", () => {
    const html = renderPage(data);
    expect(html).toContain("$5,802/point");
    expect(html).toContain("$1,129");
  });

  it("makes no network requests and loads no external resources", () => {
    const html = renderPage(data);
    // The tab switcher is an inline script, but it loads nothing: no
    // external script file, no stylesheet import, no network request.
    expect(html).not.toMatch(/<script[^>]+src/i);
    expect(html).not.toMatch(/<link[^>]+href/i);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/@import/i);
  });

  it("labels the tabs Overview and one tab per team's captain", () => {
    const html = renderPage(data);
    const bar = /<nav class="tabbar">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
    expect(bar).toContain("Overview");
    expect(bar).toContain(">Nick<");
  });

  it("falls back to the full team name when two teams share a captain", () => {
    const html = renderPage({
      ...data,
      teams: [
        data.teams[0],
        {
          ...data.teams[0],
          team: { ...data.teams[0].team, name: "Second Roster (Nick)" },
        },
      ],
    });
    const bar = /<nav class="tabbar">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
    expect(bar).toContain(">Overview<");
    // Two Nicks would collapse into one ambiguous tab, so both tabs
    // carry the full team name instead.
    expect(bar).not.toContain(">Nick<");
    expect(bar).toContain(">Set Phasers to Huck (Nick)<");
    expect(bar).toContain(">Second Roster (Nick)<");
  });

  it("shows the overview panel and hides the team panels", () => {
    const html = renderPage(data);
    const overview = /<section class="panel" id="panel-overview"[^>]*>/.exec(html);
    expect(overview).not.toBeNull();
    expect(overview![0]).not.toContain("hidden");
    const team = /<section class="panel" id="panel-nick" hidden>/.exec(html);
    expect(team).not.toBeNull();
  });

  it("keeps each team's card and chemistry inside that team's panel", () => {
    const html = renderPage(data);
    const panel = /<section class="panel" id="panel-nick" hidden>([\s\S]*?)<\/section>/.exec(
      html,
    )?.[1];
    expect(panel).toBeDefined();
    expect(panel).toContain("Set Phasers to Huck (Nick)");
    // The chemistry charts moved out of a shared section and into the
    // team's own tab, beside the card they belong to.
    expect(panel).toContain("Bryan Mendez");
    expect(panel).toContain("excess per shared point with each teammate");
  });

  it("keeps the teams grid, the map, and the method in the overview panel", () => {
    const html = renderPage(data);
    const panel = /<section class="panel" id="panel-overview"[^>]*>([\s\S]*?)<\/section>/.exec(
      html,
    )?.[1];
    expect(panel).toContain("The teams");
    expect(panel).toContain("Head-to-head matchups");
    expect(panel).toContain("How this was made");
  });

  it("teaches the head-to-head reading without the lede", () => {
    const html = renderPage(data);
    // The legend carries the two swatches, and a worked example walks
    // one row left to right, so the chart explains itself.
    expect(html).toContain("earn more than usual");
    expect(html).toContain("earn less than usual");
    expect(html).toMatch(/Read one row left to right/);
    expect(html).toContain("A's players vs B's: +120");
  });

  it("switches panels with an inline script and reads the hash for deep links", () => {
    const html = renderPage(data);
    expect(html).toMatch(/<script>\s*\(\s*function/);
    expect(html).toMatch(/location\.hash/);
  });

  it("shows every panel when printing, with the tab bar hidden", () => {
    const html = renderPage(data);
    expect(html).toMatch(/@media print[^}]*\{[\s\S]*\.panel \{ display: block/);
    expect(html).toMatch(/@media print[^}]*\{[\s\S]*\.tabbar \{ display: none/);
  });

  it("shows the pair's combined excess in the pairing box", () => {
    const html = renderPage(data);
    // The box carries one figure: the pair's two members' excesses added
    // together. It says "combined", so a reader does not take it as one
    // person's number.
    const best = /<h4>Best pairing<\/h4>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
    expect(best).toContain("+$949");
    expect(best).toContain("combined");
    expect(best).not.toContain("$1,129");
    expect(best).not.toContain("$180");
    const worst = /<h4>Weakest pairing<\/h4>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
    expect(worst).toContain("-$3,172");
  });

  it("says that a player lifts their own rating, not their teammate's", () => {
    const html = renderPage(data);
    // A player's excess with a teammate rises when that teammate is on
    // their line, so the player's own rating rises. The teammate's rating
    // is a different number about a different person.
    expect(html).toMatch(/pushes their own\s+rating up/);
    expect(html).not.toMatch(/pushes that teammate's\s+rating up/);
  });

  it("describes the measure as whole salary, not hold and break", () => {
    const html = renderPage(data);
    expect(html).not.toMatch(/hold-and-break/i);
    expect(html).not.toMatch(/hold and break/i);
    expect(html).toMatch(/salary excess per shared point/i);
  });

  it("does not frame the rating as a prediction of results", () => {
    const html = renderPage(data);
    expect(html).not.toMatch(/predict/i);
    expect(html).not.toMatch(/winner/i);
    // The page publishes the measured correlation itself, so a reader
    // can check the claim that it is weak.
    expect(html).toContain("-0.187");
  });

  it("shows the median game margin and the count of close games", () => {
    const html = renderPage(data);
    expect(html).toContain("median game margin");
    expect(html).toContain("73");
  });

  it("shows the sample-size range across the rosters", () => {
    const html = renderPage(data);
    expect(html).toContain("Shared games behind these rosters");
    expect(html).toContain("88");
  });

  it("prints every sample size so a screenshot carries it", () => {
    const html = renderPage(data);
    expect(html).toContain("24");
    expect(html).toContain("1504");
    expect(html).toContain("31");
    expect(html).toContain("88");
  });

  it("shows the change since the last game", () => {
    const html = renderPage(data);
    expect(html).toContain("since last game");
    expect(html).toContain("+3.1");
  });

  it("puts the comparison note under the rating, in the card's top right corner", () => {
    const html = renderPage(data);
    // The note belongs to the stat block beside the team name, not on a
    // line of its own under the head, and it must be inside that block
    // so it sits beneath the number.
    expect(html).toMatch(
      /<div class="rating tabular"[^>]*>[\s\S]*?<\/div>\s*<p class="rating-note tabular">/,
    );
    const head = html.slice(html.indexOf('<div class="card-head">'));
    const headEnd = head.indexOf("</div>\n      </div>");
    const cardHead = head.slice(0, headEnd);
    expect(cardHead).toContain("since last game");
  });

  it("says the roster changed when it did", () => {
    const html = renderPage({
      ...data,
      teams: [
        {
          ...data.teams[0],
          team: { ...data.teams[0].team, rosterChanged: true },
        },
      ],
    });
    expect(html).toContain("roster changed");
  });

  it("lists the trades on the team tab, not on the overview card", () => {
    const html = renderPage({
      ...data,
      teams: [
        {
          ...data.teams[0],
          team: {
            ...data.teams[0].team,
            moves: { joined: ["Nicole Rideout"], left: ["Kyle Hunter", "Eric Moore"] },
          },
        },
      ],
    });
    const overview = /<section class="panel" id="panel-overview"[^>]*>[\s\S]*?<\/section>/.exec(
      html,
    )?.[0];
    // The overview card keeps the roster-changed sentence beside the
    // number, but the list of people is the team tab's business.
    expect(overview).not.toContain('class="trades"');
    const panel = /<section class="panel" id="panel-nick" hidden>[\s\S]*?<\/section>/.exec(html)?.[0];
    expect(panel).toContain("Trades since the last report");
    expect(panel).toMatch(/in: Nicole Rideout/);
    expect(panel).toMatch(/out: Kyle Hunter/);
    expect(panel).toMatch(/out: Eric Moore/);
    // The direction is on the chip, so the list reads without a legend.
    expect(panel).toContain('class="chip joined"');
    expect(panel).toContain('class="chip left"');
  });

  it("stays quiet about trades when nobody moved", () => {
    const html = renderPage({
      ...data,
      teams: [
        {
          ...data.teams[0],
          team: { ...data.teams[0].team, moves: { joined: [], left: [] } },
        },
      ],
    });
    expect(html).not.toContain("Trades since the last report");
  });

  it("shows no rating for a roster with no shared history", () => {
    const html = renderPage({
      ...data,
      teams: [
        {
          ...data.teams[0],
          team: {
            ...data.teams[0].team,
            rating: {
              rating: 0,
              playerRatings: [],
              pairCount: 0,
              contributingPlayers: 0,
              sharedPointCount: 0,
              thinWeightShare: 0,
            },
            changeSinceLastGame: undefined,
          },
        },
      ],
    });
    expect(html).toContain("no rating");
    expect(html).toContain("no shared history");
    expect(html).not.toContain("+0");
  });

  it("says a thin rating rests on little history, by shared points", () => {
    const html = renderPage({
      ...data,
      teams: [
        {
          ...data.teams[0],
          team: {
            ...data.teams[0].team,
            rating: {
              ...data.teams[0].team.rating,
              pairCount: 5,
              sharedPointCount: 1000,
              thinWeightShare: 0.4,
            },
          },
        },
      ],
    });
    expect(html).toMatch(/Small sample: 1000 points, 40% on <5-game pairings/);
  });

  it("stays quiet about thinness once the shared points clear the floor", () => {
    const html = renderPage({
      ...data,
      teams: [
        {
          ...data.teams[0],
          team: {
            ...data.teams[0].team,
            rating: { ...data.teams[0].team.rating, sharedPointCount: 2500, thinWeightShare: 0.1 },
          },
        },
      ],
    });
    expect(html).not.toMatch(/Small sample: \d+ points/);
  });

  it("does not call the rating a percentile", () => {
    const html = renderPage(data);
    expect(html).not.toMatch(/percentile/i);
    expect(html).not.toMatch(/historical team-seasons/);
  });

  it("escapes markup in names", () => {
    const html = renderPage({
      ...data,
      teams: [
        {
          ...data.teams[0],
          team: { ...data.teams[0].team, name: "A & B <script>" },
        },
      ],
    });
    expect(html).not.toContain("B <script>");
    expect(html).toContain("&amp;");
  });

  it("carries no hover-only or collapsed content", () => {
    const html = renderPage(data);
    expect(html).not.toMatch(/onmouseover|onmouseenter/i);
    expect(html).not.toMatch(/<title>/i);
    expect(html).not.toMatch(/aria-describedby/i);
    expect(html).not.toMatch(/<details/i);
    expect(html).not.toMatch(/<summary/i);
  });

  it("gives each measure its own legend with its unit", () => {
    const html = renderPage(data);
    expect(html).toContain("salary excess per shared point");
    expect(html).toContain("earn per point");
  });

  it("says in the legend what green and red mean", () => {
    const html = renderPage(data);
    expect(html).toMatch(/Green is above zero, red is below/);
  });

  it("keeps the two player counts on one line together", () => {
    const html = renderPage(data);
    // The two counts read as a pair, so they are wrapped in one group
    // that wraps to the next row as a unit.
    expect(html).toMatch(
      /<span class="stat-group">[\s\S]*?players in our data<\/span>\s*<span class="stat tabular">[\s\S]*?contributing<\/span>\s*<\/span>/,
    );
  });

  it("names the per-player charts for what they show", () => {
    const html = renderPage(data);
    expect(html).toContain("Each player's excess with each teammate");
    expect(html).not.toContain("How each roster has played");
  });

  it("gives the lede a wider measure and wraps it naturally", () => {
    const html = renderPage(data);
    // A lede that nearly fits must not end on a stub line, and the
    // balance that forced one is gone: sentence-per-paragraph wraps
    // naturally at every width.
    expect(html).toMatch(/\.lede \{[^}]*max-width: 900px[^}]*\}/);
    expect(html).not.toMatch(/text-wrap/);
  });

  it("breaks the header lede at the sentence boundary", () => {
    const html = renderPage(data);
    const head = html.slice(html.indexOf("<header>"), html.indexOf("</header>"));
    expect(head).toMatch(
      /<p class="lede muted">A synergy rating for each roster[^<]*rosters\.<\/p>/,
    );
    expect(head).toMatch(
      /<p class="lede muted">This is a live report[^<]*change\.<\/p>/,
    );
  });

  it("breaks the map lede at the sentence boundary", () => {
    const html = renderPage(data);
    expect(html).toMatch(
      /<p class="lede muted">Each row: how that team's players earn per point against each opponent[^<]*usual\.<\/p>/,
    );
    expect(html).toMatch(
      /<p class="lede muted">Read a row left to right[^<]*behind it\.<\/p>/,
    );
  });

  it("does not claim a player is new to the league", () => {
    const html = renderPage(data);
    expect(html).not.toMatch(/new to the league/i);
    expect(html).toMatch(/no history in our data/i);
  });
});
