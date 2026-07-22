/**
 * Calendar-day timezone primitives. `workDate` is an `@db.Date` column —
 * Prisma hands it back as a `Date` at UTC midnight. These helpers are what the
 * SSR dashboard / projects pages (not unit-testable themselves) build their
 * work-day display + date-window comparisons from, so pinning the primitives
 * pins that behavior: a calendar day must show as itself (never shifted by the
 * operating zone), and a single-day window must select exactly that day.
 */

import { describe, expect, it } from "vitest";
import {
  toCalendarDateString,
  formatCalendarDate,
  toCalendarBoundary,
  addCalendarDays,
  parseCalendarDate,
  parseLocalDate,
  formatDate,
} from "@/lib/timezone";

describe("calendar-day helpers", () => {
  // The value @db.Date hands back: a calendar day at UTC midnight.
  const workDay = new Date("2026-03-15T00:00:00.000Z");

  it("shows a UTC-midnight calendar day as itself, not the prior day", () => {
    expect(toCalendarDateString(workDay)).toBe("2026-03-15");
    expect(formatCalendarDate(workDay, { year: "numeric", month: "2-digit", day: "2-digit" })).toBe(
      "03/15/2026",
    );
    // Contrast: the operating-zone formatter shifts a UTC-midnight value back a
    // day — exactly the bug `formatCalendarDate` exists to avoid.
    expect(formatDate(workDay)).not.toBe(formatCalendarDate(workDay));
  });

  it("parseCalendarDate round-trips a YMD string at UTC midnight", () => {
    expect(parseCalendarDate("2026-03-15").toISOString()).toBe("2026-03-15T00:00:00.000Z");
    expect(toCalendarDateString(parseCalendarDate("2026-03-15"))).toBe("2026-03-15");
  });

  it("projects an operating-zone instant onto its calendar day (UTC midnight)", () => {
    // LA-midnight of 03-15 → calendar day 03-15.
    expect(toCalendarBoundary(parseLocalDate("2026-03-15")).toISOString()).toBe(
      "2026-03-15T00:00:00.000Z",
    );
    // A late-evening LA instant on 03-15 (21:00 PDT = 04:00Z next day) still
    // maps to 03-15, not 03-16 — the projection is by the operating-zone day.
    const lateEvening = new Date("2026-03-16T04:00:00.000Z");
    expect(toCalendarBoundary(lateEvening).toISOString()).toBe("2026-03-15T00:00:00.000Z");
  });

  it("steps whole days, staying at UTC midnight across month boundaries", () => {
    expect(addCalendarDays(parseCalendarDate("2026-03-15"), 1).toISOString()).toBe(
      "2026-03-16T00:00:00.000Z",
    );
    expect(addCalendarDays(parseCalendarDate("2026-03-15"), -14).toISOString()).toBe(
      "2026-03-01T00:00:00.000Z",
    );
    expect(addCalendarDays(parseCalendarDate("2026-03-31"), 1).toISOString()).toBe(
      "2026-04-01T00:00:00.000Z",
    );
  });

  it("a single-day window selects exactly that calendar day", () => {
    // The invariant the dashboard buckets + list filter rely on: bound the
    // window with toCalendarBoundary / addCalendarDays and compare @db.Date
    // (UTC-midnight) values with gte/lt.
    const from = toCalendarBoundary(parseLocalDate("2026-03-15"));
    const to = addCalendarDays(from, 1); // exclusive upper (lt)
    expect(parseCalendarDate("2026-03-15") >= from && parseCalendarDate("2026-03-15") < to).toBe(
      true,
    );
    expect(parseCalendarDate("2026-03-14") >= from).toBe(false);
    expect(parseCalendarDate("2026-03-16") < to).toBe(false);
  });
});
