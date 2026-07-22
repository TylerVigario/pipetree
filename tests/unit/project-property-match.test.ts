/**
 * Local-first address matching — the in-memory query the project-property
 * cache uses so the picker answers already-known addresses without a Google
 * round-trip. Pins the token-AND matching, case-insensitivity, and the cap.
 */

import { describe, expect, it } from "vitest";
import { matchProperties, type CachedProperty } from "@/lib/properties/project-property-cache";

function prop(id: number, houseNumber: string, streetName: string): CachedProperty {
  return { id, houseNumber, streetName, placeId: null, latitude: 0, longitude: 0 };
}

const properties: CachedProperty[] = [
  prop(1, "123", "Main St"),
  prop(2, "125", "Main St"),
  prop(3, "1234", "Oak Ave"),
  prop(4, "40", "Fillmore St"),
];

describe("matchProperties", () => {
  it("matches every query token regardless of order", () => {
    expect(matchProperties(properties, "123 main").map((p) => p.id)).toEqual([1]);
    expect(matchProperties(properties, "main 123").map((p) => p.id)).toEqual([1]);
  });

  it("is case-insensitive", () => {
    expect(matchProperties(properties, "FILLMORE").map((p) => p.id)).toEqual([4]);
  });

  it("returns all addresses sharing a token", () => {
    expect(matchProperties(properties, "main").map((p) => p.id)).toEqual([1, 2]);
  });

  it("matches tokens by substring, so a shared digit-run surfaces both until the street narrows it", () => {
    // Tokens match by substring within "<house> <street>", so "123" matches
    // both "123 Main" and "1234 Oak" ("1234 oak ave" contains "123"). The
    // operator narrows by adding the street.
    expect(matchProperties(properties, "123").map((p) => p.id)).toEqual([1, 3]);
    expect(matchProperties(properties, "123 main").map((p) => p.id)).toEqual([1]);
  });

  it("returns nothing for an empty / whitespace query", () => {
    expect(matchProperties(properties, "")).toEqual([]);
    expect(matchProperties(properties, "   ")).toEqual([]);
  });

  it("caps results at the limit", () => {
    expect(matchProperties(properties, "st", 1)).toHaveLength(1);
    expect(matchProperties(properties, "st").length).toBeLessThanOrEqual(6);
  });
});
