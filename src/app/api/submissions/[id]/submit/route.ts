/**
 * Submission finalize gate — validates entries, drafts, and required
 * attachments before flipping `submission.status` to `submitted`.
 * Failure shapes are mixed: some gates return structured payloads
 * (e.g. `{ draftCount }` for outstanding drafts), others return a
 * plain `badRequest("…")` string.
 *
 * Spec: docs/entry/entry-api-surface.md § "Submit validation gates"
 * (the canonical list of gates).
 */

import { NextResponse } from "next/server";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { badRequest, conflict, forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { sendSuccessNotification } from "@/lib/email/mailer";
import {
  AttachmentCategory,
  EntryType,
  EntryTypeLabel,
  EventAction,
  EventTargetType,
  SubmissionStatus,
} from "@/lib/enum-metadata";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import {
  checkEntryRequirements,
  checkSubmissionRequirements,
} from "@/lib/submissions/photo-requirements";
import { formatAccessPointById } from "@/lib/access-points/access-points";

export const POST = withApiContext<{ id: string }>(
  policies.authenticated,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: {
        entries: true,
        user: { select: { initials: true, firstName: true, lastName: true } },
        project: { select: { name: true } },
        truck: { select: { name: true, friendlyName: true } },
        collaborators: { select: { userId: true } },
      },
    });

    if (!log) return notFound("Submission");

    // Authorize before any state-specific conflict so an unauthorized
    // caller can't read submission state off the 409.
    if (!canAccessSubmission(ctx, log)) return forbidden();

    if (log.status === SubmissionStatus.submitted) {
      return conflict("Log is already submitted");
    }

    const draftCount = await prisma.draftEntry.count({
      where: { submissionId, removedAt: null },
    });
    if (draftCount > 0) {
      // Problem Details + extension. The `detail` text is what the
      // editor's `formatApiError` surfaces to the operator; without
      // it the client falls back to the generic "Failed to submit
      // log" and the operator has no clue why.
      return NextResponse.json(
        {
          type: "/errors/has-drafts",
          title: "Bad Request",
          status: 400,
          detail: `${draftCount} draft ${draftCount === 1 ? "entry needs" : "entries need"} to be saved or discarded before submitting`,
          draftCount,
        },
        { status: 400 },
      );
    }

    if (log.entries.length === 0) {
      return badRequest("Cannot submit a log with no entries");
    }

    // Submission-scope attachment requirements (e.g. Map is required).
    // Driven by `SubmissionAttachmentRequirements` in enum-metadata.ts.
    const submissionUnsatisfied = await checkSubmissionRequirements(prisma, submissionId);
    if (submissionUnsatisfied.length > 0) {
      const missing = submissionUnsatisfied.map((s) => s.categoryLabel).join(", ");
      return NextResponse.json(
        {
          type: "/errors/missing-attachments",
          title: "Bad Request",
          status: 400,
          detail: `Missing required attachment${submissionUnsatisfied.length === 1 ? "" : "s"}: ${missing}`,
          unsatisfied: submissionUnsatisfied,
        },
        { status: 400 },
      );
    }

    // Per-entry photo requirement check. Blocks submit if any entry is
    // missing required category photos. The per-entry finalize gate should
    // have caught these already, but entries can be created without
    // going through the draft path (direct POST) and operators may
    // delete photos from a previously-satisfied entry.
    const entryErrors: {
      entryId: number;
      label: string;
      missingCategories: { category: AttachmentCategory; categoryLabel: string }[];
    }[] = [];
    for (const entry of log.entries) {
      const unsatisfied = await checkEntryRequirements(prisma, entry.id, entry.entryType);
      if (unsatisfied.length === 0) continue;
      entryErrors.push({
        entryId: entry.id,
        label: EntryTypeLabel[entry.entryType],
        missingCategories: unsatisfied.map((u) => ({
          category: u.category,
          categoryLabel: u.categoryLabel,
        })),
      });
    }

    // Enrich the labels with locator context — fetch the typed child
    // for each failing entry and append a "from→to" or address suffix.
    if (entryErrors.length > 0) {
      const failIds = entryErrors.map((f) => f.entryId);
      const mainlineTypes: EntryType[] = [
        EntryType.mainline_inspection,
        EntryType.mainline_jetting_request,
        EntryType.mainline_jetting,
      ];
      const isMainline = (id: number) => {
        const e = log.entries.find((x) => x.id === id);
        return e ? mainlineTypes.includes(e.entryType) : false;
      };
      const isInspection = (id: number, t: EntryType) => {
        const e = log.entries.find((x) => x.id === id);
        return e?.entryType === t;
      };
      const isTC = (id: number) => {
        const e = log.entries.find((x) => x.id === id);
        return e?.entryType === EntryType.traffic_control_request;
      };
      const [mlInsp, mlJetReq, mlJet, latInsp, brInsp, tcReq] = await Promise.all([
        prisma.mainlineInspection.findMany({
          where: {
            id: { in: failIds.filter((id) => isInspection(id, EntryType.mainline_inspection)) },
          },
          select: { id: true, fromType: true, fromId: true, toType: true, toId: true },
        }),
        prisma.mainlineJettingRequest.findMany({
          where: { id: { in: failIds.filter((id) => isMainline(id)) } },
          select: { id: true, fromType: true, fromId: true, toType: true, toId: true },
        }),
        prisma.mainlineJetting.findMany({
          where: { id: { in: failIds.filter((id) => isMainline(id)) } },
          select: { id: true, fromType: true, fromId: true, toType: true, toId: true },
        }),
        prisma.lateralInspection.findMany({
          where: {
            id: { in: failIds.filter((id) => isInspection(id, EntryType.lateral_inspection)) },
          },
          include: { property: { select: { houseNumber: true, streetName: true } } },
        }),
        prisma.branchInspection.findMany({
          where: {
            id: { in: failIds.filter((id) => isInspection(id, EntryType.branch_inspection)) },
          },
          include: { property: { select: { houseNumber: true, streetName: true } } },
        }),
        prisma.trafficControlRequest.findMany({
          where: { id: { in: failIds.filter((id) => isTC(id)) } },
          select: { id: true, accessType: true, accessId: true },
        }),
      ]);
      const labelById = new Map<number, string>();
      for (const m of [...mlInsp, ...mlJetReq, ...mlJet]) {
        const from = formatAccessPointById(m.fromType, m.fromId);
        const to = formatAccessPointById(m.toType, m.toId);
        labelById.set(m.id, `${from} → ${to}`);
      }
      for (const t of tcReq) {
        labelById.set(t.id, formatAccessPointById(t.accessType, t.accessId));
      }
      for (const l of [...latInsp, ...brInsp]) {
        labelById.set(l.id, `${l.property.houseNumber} ${l.property.streetName}`);
      }
      for (const e of entryErrors) {
        const ctx = labelById.get(e.entryId);
        if (ctx) e.label = `${e.label} · ${ctx}`;
      }
    }
    if (entryErrors.length > 0) {
      return NextResponse.json(
        {
          type: "/errors/missing-photos",
          title: "Bad Request",
          status: 400,
          detail: `${entryErrors.length} ${entryErrors.length === 1 ? "entry is" : "entries are"} missing required photos`,
          entryErrors,
        },
        { status: 400 },
      );
    }

    // Submit auto-locks the submission. Legacy audit recorded only the
    // `submitted` action — the lock is implicit in submission semantics
    // and there's no paired `unlocked` event for the same submission's
    // submit-time lock, so a separate `submission_locked` event here
    // would be a new behavior, not a refactor. Preserve legacy: one
    // event, `submission_submitted`.
    //
    // `submittedAt` is the instant of submission — the source of truth for
    // lateness, which is now derived on read (`deriveIsLate`) from this +
    // the work-day + the cutoff setting, not stored as a frozen boolean.
    const eventContext = await currentContext(ctx, request);
    const submittedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.submission.update({
        where: { id: submissionId },
        data: { status: SubmissionStatus.submitted, submittedAt, locked: true },
      });

      await recordEvent({
        client: tx,
        action: EventAction.submission_submitted,
        target: { type: EventTargetType.submission, id: submissionId },
        payload: {},
        ...eventContext,
      });
    });

    notifySubmissionChange(submissionId);

    // Fire-and-forget notification to pm+
    void sendSuccessNotification(submissionId);

    return new Response(null, { status: 204 });
  },
);
