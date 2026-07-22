import { redirect, notFound } from "next/navigation";
import { isEditorRole, isOperatorRole, isPmPlusRole } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/server-session";
import prisma from "@/lib/db";
import {
  AttachmentCategory,
  AttachmentCategoryAllowedFileTypes,
  type AttachmentRequirement,
  EntryAttachmentRequirements,
  type EntryType,
  EventAction,
  type FileType,
  PipeSystem,
  SubmissionStatus,
  SubmissionStatusLabel,
} from "@/lib/enum-metadata";
import { PageHeader } from "@/components/ui/page-header";
import { SubmissionEditor } from "./submission-editor";
import { LockButton } from "./lock-button";
import { ArchiveButton } from "./archive-button";
import { ShareButton } from "./share-button";
import { MapButton } from "./map-button";
import { SubmissionSettings } from "./submission-settings";
import { parseId } from "@/lib/validation";
import { TIMEZONE, formatCalendarDate, formatDate, toCalendarDateString } from "@/lib/timezone";
import { getDisplayName } from "@/lib/name-utils";
import { getAllProjects, getActiveTrucks, getActiveOperators } from "@/lib/cached-data";
import { getSubmissionEventHistory } from "@/lib/audit/history";
import { loadEntryLabels } from "@/lib/audit/entry-labels";
import { getSubmissionMapPins } from "@/lib/submissions/submission-map-pins";
import { loadSubmissionEntries } from "@/lib/submissions/entries/load";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function SubmissionPage({ params }: PageProps) {
  // Captured before any data load so it's a lower bound on every query
  // below — this is the change-stream's initial `since` cursor. A
  // post-load (or client-mount) timestamp could miss a peer write that
  // commits between a query and render: the cursor only ever advances,
  // so a change older than it is never re-fetched. Mirrors the /changes
  // route's "snapshot now before the queries" discipline. The first
  // /changes may re-return a few already-loaded rows; the merge dedupes
  // by id, so the over-fetch is harmless.
  const initialChangesSince = new Date().toISOString();
  const user = await requireSessionUser();

  if (!isEditorRole(user.role)) {
    redirect("/");
  }

  const submissionId = parseId((await params).id);
  if (!submissionId) notFound();

  const log = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          latitude: true,
          longitude: true,
          radius: true,
          client: { select: { name: true } },
        },
      },
      truck: { select: { id: true, name: true, friendlyName: true } },
      user: { select: { id: true, initials: true, firstName: true, lastName: true } },
      collaborators: {
        select: {
          userId: true,
          addedById: true,
          createdAt: true,
          user: { select: { id: true, initials: true, firstName: true, lastName: true } },
        },
        orderBy: { createdAt: "asc" },
      },
      drafts: {
        // Active drafts only — finalize and discard both set
        // `removedAt`, leaving the row in place so the typed POST
        // can still return 410 Gone via finalizedAsEntryId.
        where: { removedAt: null },
        orderBy: { sortOrder: "asc" },
        include: {
          attachments: {
            orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            include: { imageMetadata: true, pdfMetadata: true },
          },
        },
      },
      attachments: {
        // Submission-scope attachments (Map / JSA / Documents).
        where: { entryId: null, draftId: null },
        orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        include: { imageMetadata: true, pdfMetadata: true },
      },
    },
  });

  if (!log) notFound();

  // Entries via parallel typed queries — one `findMany` per typed child,
  // merged server-side into a `LoadedEntry[]` discriminated union.
  const entries = await loadSubmissionEntries(submissionId);

  // Submission map pins — the map needs per-entry propertyId for
  // address-bearing entries. `LoadedEntry` narrows on `kind` to the
  // typed child which exposes `propertyId` for address-bearing variants.
  const mapPins = await getSubmissionMapPins({
    projectId: log.projectId,
    submissionEntries: entries.map((e) => {
      // Pull propertyId from whichever typed variant carries it.
      let propertyId: number | null = null;
      switch (e.kind) {
        case "lateralInspection":
        case "branchInspection":
        case "customerAccess":
        case "lateralJettingRequest":
        case "branchJettingRequest":
        case "lateralJetting":
        case "branchJetting":
        case "lateralCleaning":
        case "branchCleaning":
        case "lateralCleanoutRequest":
        case "branchCleanoutRequest":
        case "lateralCleanoutInstall":
        case "branchCleanoutInstall":
        case "addressNote":
          propertyId = e.propertyId;
          break;
        // mainlineInspection / mainlineJettingRequest / mainlineJetting /
        // trafficControlRequest / repairRequest / note — no address.
      }
      return {
        propertyId,
        createdAt: e.entry.createdAt,
      };
    }),
  });

  // Per-entry-type attachment category requirements + per-category
  // allowed file types are static code-side maps in `enum-metadata.ts`
  // (`EntryAttachmentRequirements`, `AttachmentCategoryAllowedFileTypes`)
  // — no DB query, no prop threading from a server fetch.
  const requirementsByEntryType: Partial<
    Record<
      EntryType,
      {
        category: AttachmentCategory;
        required: boolean;
        minCount: number;
        sortOrder: number;
        allowedFileTypes: readonly FileType[];
      }[]
    >
  > = {};
  for (const [entryType, rules] of Object.entries(EntryAttachmentRequirements) as [
    EntryType,
    readonly AttachmentRequirement[],
  ][]) {
    requirementsByEntryType[entryType] = rules.map((r) => ({
      category: r.category,
      required: r.required,
      minCount: r.minCount,
      sortOrder: r.sortOrder,
      allowedFileTypes: AttachmentCategoryAllowedFileTypes[r.category],
    }));
  }

  // Submission-scope categories — their allowed file types ride along
  // for the AttachmentsStep file picker. The enum literal IS the id, so
  // no lookup map is needed; uploads target the category enum directly.
  const submissionCategoryAllowedFileTypes: Partial<
    Record<AttachmentCategory, readonly FileType[]>
  > = {};
  for (const c of [
    AttachmentCategory.map,
    AttachmentCategory.jsa,
    AttachmentCategory.document,
    AttachmentCategory.other_submission,
  ]) {
    submissionCategoryAllowedFileTypes[c] = AttachmentCategoryAllowedFileTypes[c];
  }

  // Operator visibility: owner OR collaborator. PMs see
  // all submissions regardless of ownership.
  const currentUserId = user.id;
  const isCollaborator = log.collaborators.some((c) => c.userId === currentUserId);
  if (isOperatorRole(user.role) && currentUserId !== log.userId && !isCollaborator) {
    redirect("/submissions");
  }

  const dateStr = formatCalendarDate(log.workDate, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const badgeStyles: Record<SubmissionStatus, string> = {
    [SubmissionStatus.submitted]: "bg-green-100 text-green-700",
    [SubmissionStatus.archived]: "bg-gray-100 text-gray-500",
    [SubmissionStatus.draft]: "bg-yellow-100 text-yellow-700",
  };
  const badge = (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badgeStyles[log.status]}`}
    >
      {SubmissionStatusLabel[log.status]}
    </span>
  );

  // Per-entry footage metrics — inspections only, narrow on kind.
  let sewerFt = 0;
  let stormFt = 0;
  let lateralCount = 0;
  let lateralOnlyFt = 0;
  let branchCount = 0;
  let branchFt = 0;
  for (const entry of entries) {
    if (entry.kind === "mainlineInspection") {
      if (entry.pipeSystem === PipeSystem.storm) stormFt += entry.distance;
      else sewerFt += entry.distance;
    } else if (entry.kind === "lateralInspection") {
      lateralCount++;
      lateralOnlyFt += entry.distance;
    } else if (entry.kind === "branchInspection") {
      branchCount++;
      branchFt += entry.distance;
    }
  }
  const lateralTotalFt = lateralOnlyFt + branchFt;

  const projectCenter =
    log.project.latitude != null && log.project.longitude != null
      ? { lat: log.project.latitude, lng: log.project.longitude }
      : null;

  const isPmPlus = isPmPlusRole(user.role);
  // operators are now fetched for everyone — owner + PM both need
  // the list to add collaborators. Non-owner non-PM
  // collaborators don't use it, but the fetch is cached + cheap so
  // unconditional is simpler than gating.
  const [projects, trucks, operators, history] = await Promise.all([
    getAllProjects(),
    getActiveTrucks(),
    getActiveOperators(),
    isPmPlus ? getSubmissionEventHistory(submissionId) : Promise.resolve([]),
  ]);

  // Collaborator events carry a full SubmissionCollaborator row at
  // `payload.after` (added) / `payload.before` (removed) per the
  // canonical audit-event shape. The snapshot renderer skips
  // `addedById` (actor-mirror), so the only payload-side userId
  // we need to resolve is the added/removed operator.
  const payloadUserIds = new Set<number>();
  for (const e of history) {
    let snapshot: { userId?: unknown } | null | undefined;
    if (e.action === EventAction.submission_collaborator_added) {
      snapshot = (e.payload as { after?: { userId?: unknown } } | null)?.after;
    } else if (e.action === EventAction.submission_collaborator_removed) {
      snapshot = (e.payload as { before?: { userId?: unknown } } | null)?.before;
    } else {
      continue;
    }
    if (snapshot && typeof snapshot.userId === "number") payloadUserIds.add(snapshot.userId);
  }
  const operatorIds = new Set(operators.map((o) => o.id));
  const missingPayloadUserIds = [...payloadUserIds].filter((id) => !operatorIds.has(id));
  const extraPayloadUsers =
    missingPayloadUserIds.length === 0
      ? []
      : await prisma.user.findMany({
          where: { id: { in: missingPayloadUserIds } },
          select: { id: true, firstName: true, lastName: true, initials: true },
        });

  const historyLookups = {
    projects: Object.fromEntries(projects.map((p) => [p.id, p.name])),
    trucks: Object.fromEntries(trucks.map((t) => [t.id, t.name])),
    users: {
      ...Object.fromEntries(operators.map((o) => [o.id, o.name])),
      ...Object.fromEntries(extraPayloadUsers.map((u) => [u.id, getDisplayName(u)])),
    },
  };
  // Resolve entry locator labels ("123 Main · L1" etc.) for events
  // that target a still-existing SubmissionEntry. Same batched-per-type
  // helper the admin audit feed uses; reuse keeps the label format in
  // lockstep between the two views.
  const historyEntries: { id: number; entryType: EntryType }[] = [];
  const seenEntryIds = new Set<number>();
  for (const e of history) {
    if (e.entry && !seenEntryIds.has(e.entry.id)) {
      seenEntryIds.add(e.entry.id);
      historyEntries.push({ id: e.entry.id, entryType: e.entry.entryType });
    }
  }
  const entryLabels = await loadEntryLabels(historyEntries);
  const formattedHistory = history.map((e) => ({
    ...e,
    recordedAt: formatDate(e.recordedAt, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }),
    // Preserve the original timestamp as ms — the client needs a
    // stable numeric key for cluster ordering. Re-parsing the
    // pre-formatted display string is locale-fragile (year is gone,
    // tz is gone, `Date.parse` semantics vary by browser).
    recordedAtMs: e.recordedAt.getTime(),
    entry: e.entry ? { ...e.entry, label: entryLabels.get(e.entry.id) ?? null } : null,
  }));

  const canEdit = currentUserId === log.userId || isCollaborator || isPmPlus;
  const canLockUnlock = log.status === SubmissionStatus.submitted && canEdit;
  const editable =
    log.status === SubmissionStatus.draft ||
    (log.status === SubmissionStatus.submitted && !log.locked);

  const currentId = currentUserId ?? 0;
  let allOperators = operators;
  if (isPmPlus && !operators.some((op) => op.id === currentId)) {
    allOperators = [{ id: currentId, initials: "", name: user.name }, ...operators];
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={log.project.name}
        titleHref={`/projects/${log.project.id}`}
        subtitle={
          <>
            {log.project.client?.name && (
              <span className="block text-gray-700 font-medium">{log.project.client.name}</span>
            )}
            <span className="block text-gray-500">
              {dateStr} {"\u00B7"} {log.truck?.name} {"\u00B7"} {getDisplayName(log.user)}
            </span>
          </>
        }
        backHref="/submissions"
        backLabel="Submissions"
        badge={badge}
        actions={
          <>
            <ShareButton submissionId={log.id} />
            <MapButton pins={mapPins} projectCenter={projectCenter} />
            <SubmissionSettings
              submissionId={log.id}
              initialWorkDate={toCalendarDateString(log.workDate)}
              initialProjectId={log.projectId}
              initialTruckId={log.truckId}
              ownerId={log.userId}
              initialCollaborators={log.collaborators.map((c) => ({
                userId: c.userId,
                user: c.user,
              }))}
              projects={projects}
              trucks={trucks}
              operators={allOperators}
              currentUserId={currentId}
              isPmPlus={isPmPlus}
              editable={editable}
            />
            {(log.status === SubmissionStatus.draft || log.status === SubmissionStatus.archived) &&
              canEdit && (
                <ArchiveButton
                  submissionId={log.id}
                  archived={log.status === SubmissionStatus.archived}
                />
              )}
            {log.status === SubmissionStatus.submitted && canLockUnlock && (
              <LockButton submissionId={log.id} locked={log.locked} />
            )}
          </>
        }
      />

      <SubmissionEditor
        submissionId={log.id}
        status={log.status}
        locked={log.locked}
        projectLocation={
          log.project.latitude && log.project.longitude
            ? { lat: log.project.latitude, lng: log.project.longitude, radius: log.project.radius }
            : null
        }
        initialEntries={entries}
        initialDrafts={log.drafts}
        initialFiles={log.attachments}
        submissionCategoryAllowedFileTypes={submissionCategoryAllowedFileTypes}
        categoryRequirementsByEntryType={requirementsByEntryType}
        notes={log.notes}
        initialProjectId={log.projectId}
        initialChangesSince={initialChangesSince}
        timeZone={TIMEZONE}
        metrics={{
          mainlineFt: sewerFt + stormFt,
          sewerFt,
          stormFt,
          lateralCount,
          branchCount,
          lateralOnlyFt,
          branchFt,
          lateralTotalFt,
        }}
        history={isPmPlus ? formattedHistory : undefined}
        historyLookups={isPmPlus ? historyLookups : undefined}
      />
    </div>
  );
}
