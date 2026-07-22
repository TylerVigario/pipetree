/**
 * Operator wall-clock <-> stored instant, server-owned.
 *
 * Regression for the customer-access "Invalid ISO datetime" bug and its root
 * cause. The operator enters civil time (a `HH:mm` time-of-day, or a
 * `datetime-local` value); the stored value is a UTC instant. Only the server
 * authoritatively knows the operating zone, so the conversion lives here.
 *
 * Two things these pin:
 *  1. `localDateTimeToInstant` / `localDateTimeStringToInstant` return a native
 *     `Date` whose `.toISOString()` is a clean UTC `…Z` string — the form the
 *     wire contract (`z.iso.datetime()`) accepts. The original bug was a
 *     `TZDate` whose `.toISOString()` emitted a zoned offset (`…-07:00`) that
 *     the contract rejected; returning a `Date` makes that unrepresentable.
 *  2. The display formatters are the exact inverses and take the zone
 *     explicitly, so a stored instant round-trips back to the operator's
 *     wall-clock in whatever zone is passed (never a hidden module default).
 *
 * Zone is the default operating zone (America/Los_Angeles) — no APP_TIMEZONE in
 * the test env — so offsets are PDT (-07:00) in summer, PST (-08:00) in winter.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  localDateTimeToInstant,
  localDateTimeStringToInstant,
  formatInstantTimeInput,
  formatInstantDateTimeInput,
} from "@/lib/timezone";

const LA = "America/Los_Angeles";
const datetime = z.string().datetime();

describe("localDateTimeToInstant (work-day + HH:mm -> instant)", () => {
  it("resolves the civil time in the operating zone to a UTC instant", () => {
    // 07:55 on 2026-06-02 is PDT (-07:00) -> 14:55Z.
    expect(localDateTimeToInstant("2026-06-02", "07:55").toISOString()).toBe(
      "2026-06-02T14:55:00.000Z",
    );
    // 07:55 on 2026-01-15 is PST (-08:00) -> 15:55Z.
    expect(localDateTimeToInstant("2026-01-15", "07:55").toISOString()).toBe(
      "2026-01-15T15:55:00.000Z",
    );
  });

  it("produces the `…Z` form the wire contract accepts (the bug)", () => {
    // A native Date's toISOString is always UTC `Z`; the old TZDate path emitted
    // a zoned offset string that z.string().datetime() rejected.
    const iso = localDateTimeToInstant("2026-06-02", "07:55").toISOString();
    expect(iso.endsWith("Z")).toBe(true);
    expect(datetime.safeParse(iso).success).toBe(true);
  });

  it("round-trips back to the operator's wall-clock via the inverse formatter", () => {
    const instant = localDateTimeToInstant("2026-06-02", "07:55");
    expect(formatInstantTimeInput(instant, LA)).toBe("07:55");
  });

  it("formats in whatever zone is passed, not a hidden default", () => {
    const instant = localDateTimeToInstant("2026-06-02", "07:55"); // 14:55Z
    expect(formatInstantTimeInput(instant, LA)).toBe("07:55");
    expect(formatInstantTimeInput(instant, "America/New_York")).toBe("10:55");
    expect(formatInstantTimeInput(instant, "UTC")).toBe("14:55");
  });
});

describe("localDateTimeStringToInstant (datetime-local -> instant)", () => {
  it("resolves a YYYY-MM-DDTHH:mm value in the operating zone", () => {
    // 14:30 on 2026-06-05 is PDT (-07:00) -> 21:30Z.
    expect(localDateTimeStringToInstant("2026-06-05T14:30").toISOString()).toBe(
      "2026-06-05T21:30:00.000Z",
    );
  });

  it("round-trips back to the datetime-local form via the inverse formatter", () => {
    const instant = localDateTimeStringToInstant("2026-06-05T14:30");
    expect(formatInstantDateTimeInput(instant, LA)).toBe("2026-06-05T14:30");
  });
});
