/**
 * The submission list Data Access Layer (`listSubmissions`) — the shared
 * query both the SSR page and GET /api/submissions consume.
 *
 * Covers the filters/sort the API route doesn't pass through (projectName,
 * operatorIds, dateRange, draftsFirst, status defaulting) — those otherwise
 * live only in the SSR page, which isn't unit-testable. Self-scoped: each
 * case isolates via a fresh project (`filters.projectId`) or a unique
 * project name, so results reflect only its own rows.
 */

import { describe, expect, it } from "vitest";
import prisma from "@/lib/db";
import { SubmissionStatus } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { listSubmissions } from "@/lib/submissions/list-query";
import { parseCalendarDate } from "@/lib/timezone";

describe("listSubmissions — status defaulting", () => {
  it("excludes archived by default, filters a specific status, includes all on demand", async () => {
    const base = await buildBaselineWorld(prisma);
    const active = await makeSubmission(prisma, base);
    const gone = await makeSubmission(prisma, base);
    await prisma.submission.update({
      where: { id: gone.id },
      data: { status: SubmissionStatus.archived },
    });

    const dflt = await listSubmissions("all", {
      filters: { projectId: base.projectId },
      limit: 25,
      offset: 0,
    });
    expect(dflt.data.map((s) => s.id)).toEqual([active.id]);

    const onlyArchived = await listSubmissions("all", {
      filters: { projectId: base.projectId, status: SubmissionStatus.archived },
      limit: 25,
      offset: 0,
    });
    expect(onlyArchived.data.map((s) => s.id)).toEqual([gone.id]);

    const withArchived = await listSubmissions("all", {
      filters: { projectId: base.projectId, includeArchived: true },
      limit: 25,
      offset: 0,
    });
    expect(withArchived.total).toBe(2);
  });
});

describe("listSubmissions — filters", () => {
  it("filters by project name, case-insensitively", async () => {
    const base = await buildBaselineWorld(prisma);
    await makeSubmission(prisma, base);
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: base.projectId },
      select: { name: true },
    });
    // Names are `test-project-<unique tag>`; the upper-cased unique tail
    // isolates this project and proves the match is case-insensitive.
    const tag = project.name.replace("test-project-", "").toUpperCase();

    const res = await listSubmissions("all", {
      filters: { projectName: tag },
      limit: 25,
      offset: 0,
    });
    expect(res.data.map((s) => s.projectId)).toEqual([base.projectId]);
  });

  it("filters by operatorIds (owner among the set)", async () => {
    const base = await buildBaselineWorld(prisma);
    await makeSubmission(prisma, base);

    const mine = await listSubmissions("all", {
      filters: { projectId: base.projectId, operatorIds: [base.userId] },
      limit: 25,
      offset: 0,
    });
    expect(mine.total).toBe(1);

    const none = await listSubmissions("all", {
      filters: { projectId: base.projectId, operatorIds: [-999] },
      limit: 25,
      offset: 0,
    });
    expect(none.total).toBe(0);
  });

  it("treats an explicitly empty operatorIds as match-nothing, not all", async () => {
    const base = await buildBaselineWorld(prisma);
    await makeSubmission(prisma, base);
    const res = await listSubmissions("all", {
      filters: { projectId: base.projectId, operatorIds: [] },
      limit: 25,
      offset: 0,
    });
    expect(res.total).toBe(0); // empty set ⇒ nothing, NOT "no filter ⇒ everything"
  });

  it("filters by date range", async () => {
    const base = await buildBaselineWorld(prisma);
    await makeSubmission(prisma, base, { date: new Date(Date.UTC(2026, 2, 1)) }); // Mar 1
    await makeSubmission(prisma, base, { date: new Date(Date.UTC(2026, 2, 15)) }); // Mar 15
    await makeSubmission(prisma, base, { date: new Date(Date.UTC(2026, 3, 1)) }); // Apr 1

    const res = await listSubmissions("all", {
      filters: {
        projectId: base.projectId,
        dateFrom: new Date(Date.UTC(2026, 2, 1)),
        dateTo: new Date(Date.UTC(2026, 2, 20)),
      },
      limit: 25,
      offset: 0,
    });
    expect(res.total).toBe(2); // Mar 1 + Mar 15, not Apr 1
  });

  // Characterization test: lock the calendar-day filter at its tight
  // boundary. After the `workDate → @db.Date` retype, both the work day and the
  // range bounds are calendar dates (`parseCalendarDate`, UTC-midnight); a date
  // `lte` includes the whole day, so a single-day window must select exactly
  // that day with no bleed into the neighbours. (Pre-retype this used the
  // LA-midnight / end-of-day timestamp convention; the observable behaviour —
  // exactly-one-day — is unchanged, which is what this test pins.)
  describe("calendar-day filter boundary", () => {
    async function seedThreeDays() {
      const base = await buildBaselineWorld(prisma);
      await makeSubmission(prisma, base, { date: parseCalendarDate("2026-03-14") });
      await makeSubmission(prisma, base, { date: parseCalendarDate("2026-03-15") });
      await makeSubmission(prisma, base, { date: parseCalendarDate("2026-03-16") });
      return base;
    }
    const run = (projectId: number, dateFrom?: Date, dateTo?: Date) =>
      listSubmissions("all", { filters: { projectId, dateFrom, dateTo }, limit: 25, offset: 0 });

    it("a single-day window selects exactly that day, not the neighbours", async () => {
      const base = await seedThreeDays();
      const res = await run(
        base.projectId,
        parseCalendarDate("2026-03-15"),
        parseCalendarDate("2026-03-15"),
      );
      expect(res.total).toBe(1); // only 03-15 — 03-14 and 03-16 excluded
    });

    it("an open-start bound (dateFrom only) includes that day and after", async () => {
      const base = await seedThreeDays();
      const res = await run(base.projectId, parseCalendarDate("2026-03-15"));
      expect(res.total).toBe(2); // 03-15 + 03-16, not 03-14
    });

    it("an open-end bound (dateTo only) includes that day and before", async () => {
      const base = await seedThreeDays();
      const res = await run(base.projectId, undefined, parseCalendarDate("2026-03-15"));
      expect(res.total).toBe(2); // 03-14 + 03-15, not 03-16
    });
  });
});

describe("listSubmissions — sort", () => {
  it("draftsFirst floats drafts above submitted", async () => {
    const base = await buildBaselineWorld(prisma);
    const submitted = await makeSubmission(prisma, base);
    const draft = await makeSubmission(prisma, base);
    await prisma.submission.update({
      where: { id: draft.id },
      data: { status: SubmissionStatus.draft },
    });

    const res = await listSubmissions("all", {
      filters: { projectId: base.projectId },
      sort: "draftsFirst",
      limit: 25,
      offset: 0,
    });
    expect(res.data.map((s) => s.id)).toEqual([draft.id, submitted.id]);
  });
});
