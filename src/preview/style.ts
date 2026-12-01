/** The shared page styles. No external font, no import, no network. */
export const BASE_STYLE = `/** The shared page styles. No external font, no import, no network. */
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

