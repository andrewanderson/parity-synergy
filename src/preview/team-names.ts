import type { TeamIdentityMap } from "parity-mcp/data/identity";
import type { Db } from "../store/db.js";

/**
 * A team's stored name. The trailing parenthetical carries the captain
 * ("Huck to the Future (Deanna)"). The same team can appear under several
 * spellings within one season; those spellings are one team and merge
 * before anything is labelled.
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
  /** Canonical team name -> its stable label. */
  label: Map<string, string>;
  /** League id -> how many raw names resolved to a different name. */
  mergedVariants: Map<number, number>;
};

type NameRow = { league: number; name: string | null; game: number };
type NameFacts = { first: number; points: number };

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

/**
 * Resolve the store's team names.
 *
 * Two durable rules run per league, where a season's roster lives:
 *
 * 1. Every name a captain used is one team. Parity teams are renamed
 * mid-season (placeholder "Team X (Cap)" weeks, then the pun name), and
 * the captain is the consistent thing. The group's canonical name is the
 * spelling the team carried for the most points, ties alphabetical.
 * 2. A bare name ("bop it!") attaches to the captain group that used its
 * base spelling, again by the most points.
 *
 * Two captains sharing a base name never merge, because they sit in
 * different captain groups. A team changing captain mid-season is beyond
 * any mechanical rule: those confirmed merges come in through the
 * `overlay` (the shared team-identity file in parity-data), keyed with
 * `teamIdentityKey(league, name)`.
 */
export function buildTeamNames(db: Db, overlay: TeamIdentityMap = new Map()): TeamNames {
  const rows = db
    .prepare(
      `SELECT g.league_id AS league, p.offense_team AS name, g.game_id AS game
       FROM points p JOIN games g ON g.game_id = p.game_id
       UNION ALL
       SELECT g.league_id, p.defense_team, g.game_id
       FROM points p JOIN games g ON g.game_id = p.game_id`,
    )
    .all() as NameRow[];

  const factsByName = new Map<number, Map<string, NameFacts>>();
  for (const row of rows) {
    if (row.name === null) continue;
    const names = factsByName.get(row.league) ?? new Map<string, NameFacts>();
    const facts = names.get(row.name) ?? { first: row.game, points: 0 };
    facts.first = Math.min(facts.first, row.game);
    facts.points += 1;
    names.set(row.name, facts);
    factsByName.set(row.league, names);
  }

  const canonical = new Map<number, Map<string, string>>();
  const mergedVariants = new Map<number, number>();
  for (const [league, names] of factsByName) {
    const leagueCanonical = new Map<string, string>();
    const byCaptain = new Map<string, string[]>();
    for (const name of names.keys()) {
      const captain = teamCaptain(name);
      if (captain === null) continue;
      const key = captain.toLowerCase();
      byCaptain.get(key)?.push(name) ?? byCaptain.set(key, [name]);
    }
    const groups = [...byCaptain.values()];
    /** The group's canonical: the spelling the team carried most, ties alphabetical. */
    const canonicalOf = (members: string[]): string =>
      [...members].sort(
        (a, b) => names.get(b)!.points - names.get(a)!.points || a.localeCompare(b),
      )[0]!;
    for (const members of groups) {
      const canonicalName = canonicalOf(members);
      for (const member of members) leagueCanonical.set(member, canonicalName);
    }
    for (const [name] of names) {
      if (teamCaptain(name) !== null) continue;
      const candidates = groups.filter((members) => members.some((member) => teamBase(member) === name));
      leagueCanonical.set(
        name,
        candidates.length === 0 ? name : canonicalOf(candidates.flat()),
      );
    }
    for (const [key, canonicalName] of overlay) {
      const prefix = `${league}:`;
      if (!key.startsWith(prefix)) continue;
      leagueCanonical.set(key.slice(prefix.length), canonicalName);
      if (!leagueCanonical.has(canonicalName)) leagueCanonical.set(canonicalName, canonicalName);
    }
    canonical.set(league, leagueCanonical);
    mergedVariants.set(
      league,
      [...leagueCanonical.entries()].filter(([name, resolved]) => name !== resolved).length,
    );
  }

  const firstByCanonical = new Map<string, number>();
  for (const [league, leagueCanonical] of canonical) {
    for (const [name, resolved] of leagueCanonical) {
      const first = factsByName.get(league)!.get(name)!.first;
      const existing = firstByCanonical.get(resolved);
      firstByCanonical.set(resolved, existing === undefined ? first : Math.min(existing, first));
    }
  }
  for (const canonicalName of new Set(overlay.values())) {
    if (!firstByCanonical.has(canonicalName)) firstByCanonical.set(canonicalName, Number.MAX_SAFE_INTEGER);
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
