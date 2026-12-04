import type { Db } from "../store/db.js";

/**
 * A team's stored name. The trailing parenthetical carries the captain
 * ("Huck to the Future (Deanna)"). The same team can appear under the bare
 * name and the captain variant within one season; those spellings are one
 * team and merge before anything is labelled.
 */
const CAPTAIN_VARIANT = /^(.*)\s*\(([^()]*)\)$/;

/** The name without its trailing captain parenthetical, or null when bare. */
export function teamBase(name: string): string | null {
  const match = name.match(CAPTAIN_VARIANT);
  return match ? match[1]!.trim() : null;
}

/** The captain in the name's trailing parenthetical, or null when bare. */
export function teamCaptain(name: string): string | null {
  const match = name.match(CAPTAIN_VARIANT);
  return match ? match[2]! : null;
}

export type TeamNames = {
  /** League id -> raw team name -> canonical team name. */
  canonical: Map<number, Map<string, string>>;
  /** Canonical team name -> its stable T-code label. */
  label: Map<string, string>;
  /** League id -> how many raw names merged into a captain variant. */
  mergedVariants: Map<number, number>;
};

type NameRow = { league: number; name: string | null; first: number };

/**
 * Resolve the store's team names.
 *
 * The merge rule is conservative and per league: a bare name merges into a
 * captain variant of the same base only when that variant exists in the
 * same league (ties go to the alphabetically first variant, so the rule
 * stays deterministic). Parenthesized names always keep their own
 * identity, so two captains sharing a base name never merge. The same
 * canonical name keeps one label across every season it appears in.
 */
export function buildTeamNames(db: Db): TeamNames {
  const rows = db
    .prepare(
      `SELECT g.league_id AS league, p.offense_team AS name, MIN(g.game_id) AS first
       FROM points p JOIN games g ON g.game_id = p.game_id
       GROUP BY g.league_id, p.offense_team
       UNION
       SELECT g.league_id, p.defense_team, MIN(g.game_id)
       FROM points p JOIN games g ON g.game_id = p.game_id
       GROUP BY g.league_id, p.defense_team`,
    )
    .all() as NameRow[];

  const firstByName = new Map<number, Map<string, number>>();
  for (const row of rows) {
    if (row.name === null) continue;
    const names = firstByName.get(row.league) ?? new Map<string, number>();
    const existing = names.get(row.name);
    names.set(row.name, existing === undefined ? row.first : Math.min(existing, row.first));
    firstByName.set(row.league, names);
  }

  const canonical = new Map<number, Map<string, string>>();
  const mergedVariants = new Map<number, number>();
  const firstByCanonical = new Map<string, number>();
  for (const [league, names] of firstByName) {
    const leagueCanonical = new Map<string, string>();
    let merged = 0;
    for (const [name, first] of names) {
      let resolved = name;
      if (teamBase(name) === null) {
        const variants = [...names.keys()]
          .filter((other) => other !== name && teamBase(other) === name)
          .sort();
        if (variants.length > 0) {
          resolved = variants[0]!;
          merged += 1;
        }
      }
      leagueCanonical.set(name, resolved);
      const canonicalFirst = firstByCanonical.get(resolved);
      firstByCanonical.set(resolved, canonicalFirst === undefined ? first : Math.min(canonicalFirst, first));
    }
    canonical.set(league, leagueCanonical);
    mergedVariants.set(league, merged);
  }

  const ordered = [...firstByCanonical.keys()].sort(
    (a, b) => firstByCanonical.get(a)! - firstByCanonical.get(b)! || a.localeCompare(b),
  );
  const label = new Map<string, string>();
  ordered.forEach((canonicalName, index) => {
    label.set(canonicalName, `T${String(index + 1).padStart(3, "0")}`);
  });

  return { canonical, label, mergedVariants };
}
