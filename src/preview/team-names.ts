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

/**
 * The word lists behind the fake team names. Fixed on purpose: a name is a
 * hash-seeded pick from these, so the same team always gets the same name,
 * no build can drift, and no fake name can echo the real team or its
 * captain. Nothing here resembles the league's own naming vocabulary.
 */
const ADJECTIVES = [
  "Amber", "Ancient", "Bewildered", "Bubbly", "Cheerful", "Cinnamon", "Clockwork",
  "Cobalt", "Curious", "Dizzy", "Elegant", "Fearless", "Ferocious", "Fuzzy",
  "Gentle", "Glorious", "Grumpy", "Hasty", "Jolly", "Luminous", "Majestic",
  "Marbled", "Mysterious", "Nimble", "Nostalgic", "Opulent", "Pampered",
  "Peculiar", "Polite", "Quirky", "Radiant", "Ridiculous", "Rowdy", "Serene",
  "Sleepy", "Sneaky", "Stellar", "Tremendous", "Velvet", "Vibrant", "Whimsical",
  "Wobbly", "Wandering", "Zealous",
];

const ANIMALS = [
  "Armadillo", "Axolotl", "Badger", "Beaver", "Capybara", "Chinchilla", "Ferret",
  "Gecko", "Gopher", "Hedgehog", "Heron", "Iguana", "Jellyfish", "Kiwi", "Lemur",
  "Loon", "Llama", "Marmot", "Meerkat", "Mongoose", "Narwhal", "Newt", "Ocelot",
  "Otter", "Pangolin", "Platypus", "Porcupine", "Puffin", "Quokka", "Salamander",
  "Tapir", "Toucan", "Urchin", "Vole", "Wallaby", "Walrus", "Wombat", "Yak",
  "Zebra",
];

/** FNV-1a over a string, as the seed for a team's nonsense name. */
function seedFrom(text: string): number {
  let hash = 0x811c9dc5;
  for (const character of text) {
    hash ^= character.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32: a small deterministic stream from the seed. */
function numberStream(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function fakeName(canonical: string, used: Set<string>): string {
  const random = numberStream(seedFrom(canonical));
  let candidate = "";
  do {
    const adjective = ADJECTIVES[Math.floor(random() * ADJECTIVES.length)]!;
    const animal = ANIMALS[Math.floor(random() * ANIMALS.length)]!;
    candidate = `${adjective} ${animal}`;
  } while (used.has(candidate));
  return candidate;
}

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
  const usedNames = new Set<string>();
  ordered.forEach((canonicalName, index) => {
    const code = `T${String(index + 1).padStart(3, "0")}`;
    label.set(canonicalName, `${code} · ${fakeName(canonicalName, usedNames)}`);
  });

  return { canonical, label, mergedVariants };
}
