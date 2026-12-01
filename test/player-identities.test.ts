import { describe, expect, it } from "vitest";
import {
  defaultPlayerIdentitiesPath,
  loadPlayerIdentities,
} from "parity-mcp/data/identity";

/**
 * The real overlay is shared data, not test data: the report and later
 * apps must all read the same corrections, so this test pins the file
 * itself.
 */
const identities = loadPlayerIdentities(defaultPlayerIdentitiesPath());

describe("player identity overlay", () => {
  it("parses the shared overlay", () => {
    expect(identities.size).toBeGreaterThan(0);
  });

  it("resolves the aliases the user confirmed", () => {
    const expected: Array<[string, string]> = [
      ["annie", "annie christie"],
      ["jessie", "jessie robinson"],
      ["kashi", "kashi lee"],
      ["kashi lee", "kashi lee"],
      ["kashie lee", "kashi lee"],
      ["sashi", "kashi lee"],
      ["laura chambers", "laura chambers storey"],
      ["airel u.", "ariel untiveros"],
      ["ariel", "ariel untiveros"],
      ["cam", "cam sommerville"],
      ["kq", "kirsten querbach"],
      ["seton", "seton stiebert"],
      ["uri", "uri schoijett"],
    ];
    for (const [alias, canonical] of expected) {
      expect(identities.get(alias)?.canonical).toBe(canonical);
    }
  });

  it("gives every listed key a division", () => {
    for (const identity of identities.values()) {
      expect(["open", "women"]).toContain(identity.division);
      expect(["confirmed", "tentative"]).toContain(identity.status);
    }
  });
});
