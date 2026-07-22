/**
 * `deriveIsLate` — the read-time replacement for the dropped stored `isLate`
 * column. Late when the submit instant lands on a later calendar day than the
 * work-day (backdated / next-day submit) OR after the cutoff on the work-day;
 * a draft (no submittedAt) is never late.
 */

import { describe, expect, it } from "vitest";
import { deriveIsLate, parseCalendarDate, parseLocalDateTime } from "@/lib/timezone";

// Hard cutoff 17:00 (project TZ) for all cases.
const CUTOFF_H = 17;
const CUTOFF_M = 0;
// The work day as the `@db.Date` column hands it back: a calendar day at UTC
// midnight (a Monday, PST week). deriveIsLate reads its UTC date part.
const workDay = parseCalendarDate("2026-03-02");

describe("deriveIsLate", () => {
  it("is not late for a draft (null submittedAt)", () => {
    expect(deriveIsLate(workDay, null, CUTOFF_H, CUTOFF_M)).toBe(false);
  });

  it("is not late when submitted before the cutoff on the work-day", () => {
    const submittedAt = parseLocalDateTime("2026-03-02", "10:00");
    expect(deriveIsLate(workDay, submittedAt, CUTOFF_H, CUTOFF_M)).toBe(false);
  });

  it("is late when submitted after the cutoff on the work-day", () => {
    const submittedAt = parseLocalDateTime("2026-03-02", "18:00");
    expect(deriveIsLate(workDay, submittedAt, CUTOFF_H, CUTOFF_M)).toBe(true);
  });

  it("is late when submitted on a later calendar day (backdated work-day)", () => {
    const submittedAt = parseLocalDateTime("2026-03-03", "09:00"); // morning, but next day
    expect(deriveIsLate(workDay, submittedAt, CUTOFF_H, CUTOFF_M)).toBe(true);
  });

  it("is not late exactly at the cutoff (strictly-after semantics)", () => {
    const submittedAt = parseLocalDateTime("2026-03-02", "17:00");
    expect(deriveIsLate(workDay, submittedAt, CUTOFF_H, CUTOFF_M)).toBe(false);
  });
});
