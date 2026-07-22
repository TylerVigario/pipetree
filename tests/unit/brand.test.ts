/**
 * Unit tests for rowToBrand — the pure translation from a Settings
 * row to the Brand value object surfaced to consumers.
 *
 * What it covers:
 *   - appShortName null in DB falls back to appName (so chrome that
 *     reads brand.appShortName always gets a non-null string).
 *   - appOwner / logoFile null pass through as null (callers handle).
 *   - chromeLogoSrc derives from logoFile: when set, points at the
 *     dynamic /api/branding/logo route; when null, points at the
 *     bundled fallback (/branding/icon-192.png, served from
 *     public/branding/).
 *
 * What it does NOT cover: the unstable_cache + connection wrappers
 * (getBrand / readBrand). Those wrap rowToBrand without changing
 * its semantics; integration-testing them requires a Next request
 * context the vitest node env doesn't provide.
 */

import { describe, expect, it } from "vitest";
import { rowToBrand } from "@/lib/brand";

describe("rowToBrand", () => {
  it("renders all fields when every column is set", () => {
    expect(
      rowToBrand({
        appName: "Pipetree",
        appShortName: "Pipe",
        appOwner: "Acme Inspections",
        logoFile: "abc123.png",
      }),
    ).toEqual({
      appName: "Pipetree",
      appShortName: "Pipe",
      appOwner: "Acme Inspections",
      logoFile: "abc123.png",
      chromeLogoSrc: "/api/branding/logo",
    });
  });

  it("falls back appShortName → appName when null", () => {
    const brand = rowToBrand({
      appName: "Pipetree",
      appShortName: null,
      appOwner: null,
      logoFile: null,
    });
    expect(brand.appShortName).toBe("Pipetree");
  });

  it("passes appOwner null through unchanged (chrome omits subtitle on null)", () => {
    const brand = rowToBrand({
      appName: "Pipetree",
      appShortName: null,
      appOwner: null,
      logoFile: null,
    });
    expect(brand.appOwner).toBeNull();
  });

  it("passes logoFile null through unchanged", () => {
    const brand = rowToBrand({
      appName: "Pipetree",
      appShortName: null,
      appOwner: null,
      logoFile: null,
    });
    expect(brand.logoFile).toBeNull();
  });

  it("chromeLogoSrc → bundled icon-192 when logoFile is null", () => {
    const brand = rowToBrand({
      appName: "Pipetree",
      appShortName: null,
      appOwner: null,
      logoFile: null,
    });
    expect(brand.chromeLogoSrc).toBe("/branding/icon-192.png");
  });

  it("chromeLogoSrc → /api/branding/logo when logoFile is set", () => {
    const brand = rowToBrand({
      appName: "Pipetree",
      appShortName: null,
      appOwner: null,
      logoFile: "9f8e7d6c.png",
    });
    expect(brand.chromeLogoSrc).toBe("/api/branding/logo");
  });

  it("default-shape row (all-nullables-null, appName='Pipetree') is consistent", () => {
    // The seed/migration inserts id=1 with appName="Pipetree" and the
    // three nullable columns null. This is what a fresh install renders
    // before any operator customization — the canonical baseline.
    expect(
      rowToBrand({
        appName: "Pipetree",
        appShortName: null,
        appOwner: null,
        logoFile: null,
      }),
    ).toEqual({
      appName: "Pipetree",
      appShortName: "Pipetree",
      appOwner: null,
      logoFile: null,
      chromeLogoSrc: "/branding/icon-192.png",
    });
  });

  it("operator-set appShortName wins over the appName fallback", () => {
    const brand = rowToBrand({
      appName: "Pipetree",
      appShortName: "PT",
      appOwner: null,
      logoFile: null,
    });
    expect(brand.appShortName).toBe("PT");
  });

  it("empty-string appShortName takes the explicit value (DB layer should normalize to null at write time)", () => {
    // setBrand() translates an empty string to null at the Zod / form
    // boundary, so this case shouldn't reach the DB in practice. The
    // pure translator's job is to be predictable: empty string is a
    // value, not nullish, so `??` doesn't fall through. Documents the
    // invariant for future-readers who notice the asymmetry vs the
    // env-era `||` fallthrough.
    const brand = rowToBrand({
      appName: "Pipetree",
      appShortName: "",
      appOwner: null,
      logoFile: null,
    });
    expect(brand.appShortName).toBe("");
  });
});
