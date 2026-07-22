import { Prisma } from "@generated/prisma/client";
import { isPmPlusRole } from "@/lib/auth/guards";
import {
  AttachmentCategory,
  EntryType,
  entryTypesByCategory,
  PipeSystem,
  PipeType,
  QcStatus,
  ResultCode,
  SubmissionStatus,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import prisma from "@/lib/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSessionUser } from "@/lib/auth/server-session";
import { PageHeader } from "@/components/ui/page-header";
import { getDisplayName } from "@/lib/name-utils";
import { ProjectActions } from "./project-actions";
import { cn } from "@/lib/utils";
import { MainlineTab } from "./mainline-tab";
import { getAddressStatuses } from "@/lib/infrastructure/pipe-tree";
import { computeProjectPace } from "@/lib/infrastructure/project-pace";
import { getProjectActions } from "@/lib/infrastructure/project-actions";
import {
  deriveAddressActionItems,
  deriveMainlineSegmentActionItems,
} from "@/lib/infrastructure/action-items/derive";
import { AddressesTab } from "./addresses-tab";
import { ReviewTab, type ReviewEntry } from "./review-tab";
import { formatAccessPointById } from "@/lib/access-points/access-points";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}

export default async function ProjectDetailPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  const projectId = Number(id);
  if (!projectId) notFound();

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      client: { select: { id: true, name: true } },
      submissions: {
        where: { status: { not: SubmissionStatus.archived } },
        include: {
          user: { select: { id: true, initials: true, firstName: true, lastName: true } },
          truck: { select: { name: true, friendlyName: true } },
          // Operator footage: only inspections feed the leaderboard.
          // Pull the typed children that carry distance + result.
          entries: {
            where: { entryType: { in: entryTypesByCategory("inspection") } },
            select: {
              entryType: true,
              mainlineInspection: {
                select: { distance: true, pipeSystem: true, resultCode: true },
              },
              lateralInspection: { select: { distance: true, resultCode: true } },
              branchInspection: { select: { distance: true, resultCode: true } },
            },
          },
        },
        orderBy: { workDate: "desc" },
      },
    },
  });

  if (!project) notFound();

  const user = await requireSessionUser();
  const isPmPlus = isPmPlusRole(user.role);

  // Pipe tree data + pace. getAddressStatuses is the single source of
  // truth for the pipe tree — it internally runs getLateralStatuses
  // and getMainlineSegments in parallel and exposes all four outputs
  // (addresses, laterals, unlinkedBranches, mainlineSegments) in one
  // query set. Hoisted above the Review-tab block so the elected flag
  // each segment carries can drive the Review filter without
  // re-running election.
  const [pipeTree, pace] = await Promise.all([
    getAddressStatuses(projectId),
    computeProjectPace(projectId),
  ]);

  // Elected inspection entries for review tab (PM+ only).
  // Three typed-child queries union into a single review list. Each
  // type elects within its own scope universe; scopes don't collide
  // across pipe types.
  let reviewEntries: ReviewEntry[] = [];
  if (isPmPlus) {
    // PM-workflow columns (qcStatus, videoReceivedAt, mapUpdatedAt)
    // live on each inspection typed child after the CTI move; the
    // base SubmissionEntry select carries only identity, notes,
    // createdAt, submission + files. Each typed-child select below
    // adds the PM columns at the top level alongside its own fields.
    const baseSelect = {
      id: true,
      submissionId: true,
      notes: true,
      createdAt: true,
      submission: {
        select: {
          id: true,
          workDate: true,
          user: { select: { initials: true, firstName: true, lastName: true } },
          attachments: {
            where: {
              entryId: null,
              draftId: null,
              category: AttachmentCategory.map,
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              filePath: true,
              fileName: true,
              fileType: true,
            },
          },
        },
      },
      attachments: {
        orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        include: { imageMetadata: true, pdfMetadata: true },
      },
    } satisfies Prisma.SubmissionEntrySelect;

    // qcStatus now lives on each typed inspection child — filter at
    // the child level, not via the base entry. The submission/project
    // scope still traverses entry → submission.
    //
    // Visual-mode entries are filtered out: the Review tab's checklist
    // is the video-receipt sign-off, and visual inspections never had
    // video to receive. They show up everywhere else (Mainline,
    // Addresses, submission editor) with the VISUAL chip — just not
    // on this checklist. See docs/entry/visual-inspection-mode.md.
    const reviewWhere = {
      OR: [{ qcStatus: null }, { qcStatus: { not: QcStatus.rejected } }],
      visualOnly: false,
      entry: { submission: { projectId } },
    };

    const [mlInsp, latInsp, brInsp] = await Promise.all([
      prisma.mainlineInspection.findMany({
        where: reviewWhere,
        select: {
          id: true,
          pipeSystem: true,
          fromType: true,
          fromId: true,
          toType: true,
          toId: true,
          distance: true,
          resultCode: true,
          isContinuation: true,
          qcStatus: true,
          videoReceivedAt: true,
          mapUpdatedAt: true,
          entry: { select: baseSelect },
        },
      }),
      prisma.lateralInspection.findMany({
        where: reviewWhere,
        select: {
          id: true,
          pipeSystem: true,
          fromType: true,
          fromId: true,
          toType: true,
          toId: true,
          distance: true,
          resultCode: true,
          isContinuation: true,
          lateralId: true,
          qcStatus: true,
          videoReceivedAt: true,
          mapUpdatedAt: true,
          property: { select: { houseNumber: true, streetName: true } },
          entry: { select: baseSelect },
        },
      }),
      prisma.branchInspection.findMany({
        where: reviewWhere,
        select: {
          id: true,
          pipeSystem: true,
          fromType: true,
          fromId: true,
          toType: true,
          toId: true,
          distance: true,
          resultCode: true,
          isContinuation: true,
          lateralId: true,
          branchId: true,
          qcStatus: true,
          videoReceivedAt: true,
          mapUpdatedAt: true,
          property: { select: { houseNumber: true, streetName: true } },
          entry: { select: baseSelect },
        },
      }),
    ]);

    // Read the canonical-run flag from pipeTree instead of re-deriving
    // election. `getAddressStatuses` already ran the election rule per
    // docs/pipe-tree/election.md (markElected in laterals.ts, inline in
    // mainline.ts) and stamped `elected: true` on the canonical row
    // per scope. The Review tab just filters on that flag.
    //
    // Each segment group carries the per-physical-segment verdict +
    // its entries inside; the elected flag lives on the per-entry
    // rows, so walk `seg.entries` to collect it.
    const electedMl = new Set<number>();
    for (const seg of pipeTree.mainlineSegments) {
      for (const e of seg.entries) if (e.elected) electedMl.add(e.id);
    }
    const electedLat = new Set<number>();
    const electedBr = new Set<number>();
    for (const lat of pipeTree.laterals.values()) {
      for (const segGroup of lat.segments) {
        for (const e of segGroup.entries) if (e.elected) electedLat.add(e.id);
      }
    }
    // Branches live in pipeTree.branches (Map<string, BranchStatus>).
    // Dedupe isn't needed since the map keys on branch identity.
    for (const br of pipeTree.branches.values()) {
      for (const segGroup of br.segments) {
        for (const e of segGroup.entries) if (e.elected) electedBr.add(e.id);
      }
    }

    const mlReview: ReviewEntry[] = mlInsp
      .filter((r) => electedMl.has(r.id))
      .map((r) => ({
        id: r.id,
        pipe: PipeType.mainline,
        segment: `${formatAccessPointById(r.fromType, r.fromId)} → ${formatAccessPointById(r.toType, r.toId)}`,
        address: null,
        lateralId: null,
        branchId: null,
        distance: r.distance,
        resultCode: r.resultCode,
        operatorInitials: r.entry.submission.user.initials,
        date: r.entry.submission.workDate.toISOString(),
        notes: r.entry.notes,
        videoReceivedAt: r.videoReceivedAt?.toISOString() ?? null,
        mapUpdatedAt: r.mapUpdatedAt?.toISOString() ?? null,
        attachments: r.entry.attachments.map((f) => ({
          id: f.id,
          filePath: f.filePath,
          fileName: f.fileName,
          fileSize: f.fileSize,
          caption: f.caption,
          category: f.category,
          fileType: f.fileType,
          imageMetadata: f.imageMetadata
            ? {
                latitude: f.imageMetadata.latitude,
                longitude: f.imageMetadata.longitude,
                gpsAccuracy: f.imageMetadata.gpsAccuracy,
                heading: f.imageMetadata.heading,
                headingAccuracy: f.imageMetadata.headingAccuracy,
                pitch: f.imageMetadata.pitch,
                capturedAt: f.imageMetadata.capturedAt.toISOString(),
                captureSource: f.imageMetadata.captureSource,
              }
            : null,
        })),
        submissionMaps: r.entry.submission.attachments.map((f) => ({
          id: f.id,
          filePath: f.filePath,
          fileName: f.fileName,
          fileType: f.fileType,
        })),
      }));
    const latReview: ReviewEntry[] = latInsp
      .filter((r) => electedLat.has(r.id))
      .map((r) => ({
        id: r.id,
        pipe: PipeType.lateral,
        segment: `${r.property.houseNumber} ${r.property.streetName}`,
        address: `${r.property.houseNumber} ${r.property.streetName}`,
        lateralId: r.lateralId,
        branchId: null,
        distance: r.distance,
        resultCode: r.resultCode,
        operatorInitials: r.entry.submission.user.initials,
        date: r.entry.submission.workDate.toISOString(),
        notes: r.entry.notes,
        videoReceivedAt: r.videoReceivedAt?.toISOString() ?? null,
        mapUpdatedAt: r.mapUpdatedAt?.toISOString() ?? null,
        attachments: r.entry.attachments.map((f) => ({
          id: f.id,
          filePath: f.filePath,
          fileName: f.fileName,
          fileSize: f.fileSize,
          caption: f.caption,
          category: f.category,
          fileType: f.fileType,
          imageMetadata: f.imageMetadata
            ? {
                latitude: f.imageMetadata.latitude,
                longitude: f.imageMetadata.longitude,
                gpsAccuracy: f.imageMetadata.gpsAccuracy,
                heading: f.imageMetadata.heading,
                headingAccuracy: f.imageMetadata.headingAccuracy,
                pitch: f.imageMetadata.pitch,
                capturedAt: f.imageMetadata.capturedAt.toISOString(),
                captureSource: f.imageMetadata.captureSource,
              }
            : null,
        })),
        submissionMaps: r.entry.submission.attachments.map((f) => ({
          id: f.id,
          filePath: f.filePath,
          fileName: f.fileName,
          fileType: f.fileType,
        })),
      }));
    const brReview: ReviewEntry[] = brInsp
      .filter((r) => electedBr.has(r.id))
      .map((r) => ({
        id: r.id,
        pipe: PipeType.branch,
        segment: `${r.property.houseNumber} ${r.property.streetName}`,
        address: `${r.property.houseNumber} ${r.property.streetName}`,
        lateralId: r.lateralId,
        branchId: r.branchId,
        distance: r.distance,
        resultCode: r.resultCode,
        operatorInitials: r.entry.submission.user.initials,
        date: r.entry.submission.workDate.toISOString(),
        notes: r.entry.notes,
        videoReceivedAt: r.videoReceivedAt?.toISOString() ?? null,
        mapUpdatedAt: r.mapUpdatedAt?.toISOString() ?? null,
        attachments: r.entry.attachments.map((f) => ({
          id: f.id,
          filePath: f.filePath,
          fileName: f.fileName,
          fileSize: f.fileSize,
          caption: f.caption,
          category: f.category,
          fileType: f.fileType,
          imageMetadata: f.imageMetadata
            ? {
                latitude: f.imageMetadata.latitude,
                longitude: f.imageMetadata.longitude,
                gpsAccuracy: f.imageMetadata.gpsAccuracy,
                heading: f.imageMetadata.heading,
                headingAccuracy: f.imageMetadata.headingAccuracy,
                pitch: f.imageMetadata.pitch,
                capturedAt: f.imageMetadata.capturedAt.toISOString(),
                captureSource: f.imageMetadata.captureSource,
              }
            : null,
        })),
        submissionMaps: r.entry.submission.attachments.map((f) => ({
          id: f.id,
          filePath: f.filePath,
          fileName: f.fileName,
          fileType: f.fileType,
        })),
      }));

    reviewEntries = [...mlReview, ...latReview, ...brReview];
  }

  // Per-operator stats for leaderboard
  const opStatsMap = new Map<
    number,
    {
      id: number;
      initials: string;
      name: string;
      sewerFt: number;
      stormFt: number;
      lateralCount: number;
      lateralFt: number;
      submissions: number;
    }
  >();

  for (const log of project.submissions) {
    const uid = log.user.id;
    if (!opStatsMap.has(uid)) {
      opStatsMap.set(uid, {
        id: uid,
        initials: log.user.initials,
        name: getDisplayName(log.user),
        sewerFt: 0,
        stormFt: 0,
        lateralCount: 0,
        lateralFt: 0,
        submissions: 0,
      });
    }
    const opStat = opStatsMap.get(uid)!;
    opStat.submissions++;

    for (const entry of log.entries) {
      // Operator footage tracking — inspection-only. Counts only
      // successful runs (the same ResultCode.success gate as before;
      // questionable / unsuccessful don't add to a leaderboard total).
      if (entry.entryType === EntryType.mainline_inspection && entry.mainlineInspection) {
        const m = entry.mainlineInspection;
        if (m.resultCode !== ResultCode.success) continue;
        if (m.pipeSystem === PipeSystem.storm) opStat.stormFt += m.distance;
        else opStat.sewerFt += m.distance;
      } else if (entry.entryType === EntryType.lateral_inspection && entry.lateralInspection) {
        const l = entry.lateralInspection;
        if (l.resultCode !== ResultCode.success) continue;
        opStat.lateralCount++;
        opStat.lateralFt += l.distance;
      } else if (entry.entryType === EntryType.branch_inspection && entry.branchInspection) {
        const b = entry.branchInspection;
        if (b.resultCode !== ResultCode.success) continue;
        opStat.lateralCount++;
        opStat.lateralFt += b.distance;
      }
    }
  }

  // Sort operators by total footage (sewer + storm) descending
  const operatorLeaderboard = Array.from(opStatsMap.values()).sort(
    (a, b) => b.sewerFt + b.stormFt + b.lateralFt - (a.sewerFt + a.stormFt + a.lateralFt),
  );

  // pipeTree was already computed above the Review-tab block.
  // Action items — pass the laterals map so getProjectActions can
  // supersede cleanout/jetting requests via later successful
  // inspections at the same lateral (a later M→F run moots an
  // earlier "needs jetting" flag — the blockage cleared somehow).
  const projectActionData = await getProjectActions(projectId, pipeTree.laterals);
  const {
    addresses: addressStatuses,
    laterals: allLateralStatuses,
    mainlineSegments: pipeSegments,
  } = pipeTree;
  const { workDays, firstDay, lastDay, mainlineSegsPerDay, lateralsPerDay, daysRemaining } = pace;

  // Serialize for client component (dates → strings)
  const serializedSegments = JSON.parse(JSON.stringify(pipeSegments)) as typeof pipeSegments;
  const serializedLaterals = JSON.parse(
    JSON.stringify(Array.from(allLateralStatuses.values())),
  ) as import("@/lib/infrastructure/pipe-tree").LateralStatus[];
  // Full AddressStatus[] — server is the source of truth. The tab
  // renders verdict, diagnostics, laterals, branches, and buildings
  // straight from this shape; no client-side re-derivation. See
  // docs/pipe-tree/project-detail-page.md "Architectural rules".
  const serializedAddressStatuses = JSON.parse(
    JSON.stringify(Array.from(addressStatuses.values())),
  ) as import("@/lib/infrastructure/pipe-tree").AddressStatus[];

  // Synthesis layer — derive PM action items per address + per mainline
  // segment. Serialized alongside the raw AddressStatus/MainlineSegmentStatus
  // so PM-facing surfaces consume ActionItem[] while drill-in / audit
  // surfaces keep access to the raw diagnostics. Spec: docs/pipe-tree/action-items.md.
  const actionItemsByPropertyId: Record<
    number,
    import("@/lib/infrastructure/action-items/types").ActionItem[]
  > = {};
  for (const a of addressStatuses.values()) {
    actionItemsByPropertyId[a.property.id] = deriveAddressActionItems(a);
  }
  const actionItemsBySegmentKey: Record<
    string,
    import("@/lib/infrastructure/action-items/types").ActionItem[]
  > = {};
  for (const seg of pipeSegments) {
    actionItemsBySegmentKey[seg.key] = deriveMainlineSegmentActionItems(seg);
  }

  // Serialize project actions for client components.
  // - Map → Record (Maps don't survive server→client)
  // - Date → ISO string
  const actionsByAddress: Record<number, unknown> = {};
  for (const [propertyId, bundle] of projectActionData.byAddress) {
    actionsByAddress[propertyId] = JSON.parse(JSON.stringify(bundle));
  }

  // Serialize mainline jetting requests for MainlineTab (Date → ISO)
  const mainlineJettingSerialized = projectActionData.mainlineJetting.map((m) => ({
    id: m.id,
    submissionId: m.submissionId,
    fromType: m.fromType,
    fromId: m.fromId,
    toType: m.toType,
    toId: m.toId,
    date: m.date.toISOString(),
    operator: m.operator,
    reason: m.reason,
    resolved: m.resolved,
    attachments: m.attachments,
  }));

  // Address completion stats — driven by the authoritative
  // AddressStatus primitive per docs/pipe-tree/addresses-topology-completeness.md.
  // An address is "complete" when its rollup verdict is `complete`
  // (every rule satisfied, no pending PM review items). NR addresses
  // are excluded from both the numerator and denominator.
  const requiredAddresses = Array.from(addressStatuses.values()).filter(
    (a) => a.obligationLevel !== TapObligationLevel.nr,
  );
  const totalAddresses = requiredAddresses.length;
  const completeAddresses = requiredAddresses.filter((a) => a.status === "complete").length;
  // Pooled project completion: addresses + mainline segments
  const mainlineComplete = pipeSegments.filter((s) => s.status === "complete").length;
  const pool = totalAddresses + pipeSegments.length;
  const done = completeAddresses + mainlineComplete;
  const projectPct = pool > 0 ? Math.round((done / pool) * 100) : 0;

  return (
    <div className="space-y-4">
      <PageHeader
        backHref="/projects"
        backLabel="Projects"
        actions={
          isPmPlus ? (
            <ProjectActions
              projectId={project.id}
              currentName={project.name}
              currentClientId={project.clientId}
              currentClientName={project.client?.name ?? ""}
              currentLat={project.latitude}
              currentLng={project.longitude}
              currentCity={project.city}
              currentState={project.state}
              currentHouseNumber={project.houseNumber}
              currentStreetName={project.streetName}
              currentAddress={project.address}
              currentPlaceId={project.placeId}
              currentRadius={project.radius}
              locationLocked={project.locationLocked}
              active={project.active}
            />
          ) : undefined
        }
      />

      {/* Project Details */}
      <div className="bg-white rounded-lg shadow px-6 py-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-gray-900 truncate">
              {project.name}
              {!project.active && (
                <span className="ml-2 text-xs font-semibold px-2 py-0.5 rounded bg-gray-100 text-gray-500 border border-gray-200 align-middle">
                  Archived
                </span>
              )}
            </h1>
            <p className="text-sm text-gray-400 mt-0.5 truncate">
              {[
                [project.houseNumber, project.streetName].filter(Boolean).join(" "),
                project.city,
                project.state,
              ]
                .filter(Boolean)
                .join(", ")}
              {project.client?.name && (
                <span className="text-gray-500">
                  {" "}
                  {"\u00B7"} {project.client.name}
                </span>
              )}
            </p>
          </div>
          <div className="text-right shrink-0">
            <div
              className={cn(
                "text-3xl font-bold tabular-nums",
                projectPct === 100
                  ? "text-green-600"
                  : projectPct >= 50
                    ? "text-[#1e3a5f]"
                    : "text-gray-500",
              )}
            >
              {projectPct}%
            </div>
            <div className="text-[10px] uppercase tracking-wide text-gray-400 -mt-0.5">
              complete
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div
        className="flex gap-1 border-b border-gray-200 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0"
        style={{
          scrollbarWidth: "none",
          msOverflowStyle: "none",
          WebkitOverflowScrolling: "touch",
        }}
      >
        {[
          { key: "overview", label: "Overview" },
          { key: "mainline", label: "Mainline" },
          { key: "addresses", label: "Addresses" },
          ...(isPmPlus ? [{ key: "review", label: "Review" }] : []),
        ].map((t) => (
          <Link
            key={t.key}
            href={`/projects/${project.id}?tab=${t.key}`}
            className={cn(
              "px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0",
              tab === t.key
                ? "border-[#1e3a5f] text-[#1e3a5f]"
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {/* Overview tab */}
      {tab === "overview" && (
        <>
          {(() => {
            // Total footage across all operators for percentage calc
            const totalOpFt = operatorLeaderboard.reduce(
              (sum, op) => sum + op.sewerFt + op.stormFt + op.lateralFt,
              0,
            );

            return (
              <>
                {/* Pace & Timeline */}
                <div className="bg-white rounded-lg shadow px-4 sm:px-6 py-4">
                  <h2 className="text-sm font-medium text-gray-500 mb-3">Project Pace</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div>
                      <div className="text-2xl font-bold text-gray-900">{workDays}</div>
                      <div className="text-xs text-gray-500">Work Days</div>
                    </div>
                    <div>
                      <div className="text-2xl font-bold text-gray-900">{mainlineSegsPerDay}</div>
                      <div className="text-xs text-gray-500">Mainline runs/day</div>
                    </div>
                    <div>
                      <div className="text-2xl font-bold text-gray-900">{lateralsPerDay}</div>
                      <div className="text-xs text-gray-500">Laterals/day</div>
                    </div>
                    <div>
                      <div className="text-2xl font-bold text-[#1e3a5f]">
                        {daysRemaining !== null ? `~${daysRemaining}` : "—"}
                      </div>
                      <div className="text-xs text-gray-500">Days remaining</div>
                    </div>
                  </div>
                  {firstDay && (
                    <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                      <span>
                        Started:{" "}
                        {/* firstDay/lastDay are work-day calendar strings
                            (YYYY-MM-DD); format in UTC so they aren't shifted a
                            day by an operating-zone render. */}
                        {new Date(firstDay).toLocaleDateString("en-US", {
                          timeZone: "UTC",
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </span>
                      <span>
                        Last activity:{" "}
                        {new Date(lastDay ?? "").toLocaleDateString("en-US", {
                          timeZone: "UTC",
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </span>
                      <span>{project.submissions.length} submissions</span>
                    </div>
                  )}
                </div>

                {/* Operator Contributions */}
                {operatorLeaderboard.length > 0 && (
                  <div className="bg-white rounded-lg shadow overflow-hidden">
                    <div className="px-6 py-3 border-b border-gray-100">
                      <h2 className="text-sm font-medium text-gray-500">Operator Contributions</h2>
                    </div>
                    <div className="divide-y divide-gray-50">
                      {operatorLeaderboard.map((op, i) => {
                        const mainlineFt = op.sewerFt + op.stormFt;
                        const total = mainlineFt + op.lateralFt;
                        const pctOfProject =
                          totalOpFt > 0 ? Math.round((total / totalOpFt) * 100) : 0;
                        // Within the operator's own bar, each segment's share
                        // of the filled portion equals its share of the op's total.
                        // The bar fill length = pctOfProject; segment widths are
                        // relative to the fill, not the full bar.
                        const opSewerPct = total > 0 ? (op.sewerFt / total) * 100 : 0;
                        const opStormPct = total > 0 ? (op.stormFt / total) * 100 : 0;
                        const opLateralPct = total > 0 ? (op.lateralFt / total) * 100 : 0;
                        return (
                          <div key={op.id} className="px-4 sm:px-6 py-3">
                            <div className="flex items-center gap-3">
                              <span className="text-lg font-bold text-gray-300 w-5 text-right shrink-0">
                                {i + 1}
                              </span>
                              <span className="flex items-center gap-2 min-w-0">
                                <span className="font-mono font-bold text-gray-800">
                                  {op.initials}
                                </span>
                                <span className="text-sm text-gray-600 hidden sm:inline">
                                  {op.name}
                                </span>
                              </span>
                              <div className="flex-1 min-w-0 hidden sm:block">
                                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                                  <div
                                    className="flex h-full"
                                    style={{ width: `${pctOfProject}%` }}
                                  >
                                    <div
                                      className="bg-emerald-600 h-full"
                                      style={{ width: `${opSewerPct}%` }}
                                    />
                                    <div
                                      className="bg-sky-600 h-full"
                                      style={{ width: `${opStormPct}%` }}
                                    />
                                    <div
                                      className="bg-[#7a5ba3] h-full"
                                      style={{ width: `${opLateralPct}%` }}
                                    />
                                  </div>
                                </div>
                              </div>
                              <span className="text-sm font-semibold text-gray-900 ml-auto tabular-nums">
                                {total.toLocaleString()} ft
                              </span>
                              <span className="text-sm font-bold text-gray-400 w-8 text-right shrink-0">
                                {pctOfProject}%
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs mt-1 ml-8 sm:ml-0 sm:mt-0.5">
                              {op.sewerFt > 0 && (
                                <span className="text-emerald-600">
                                  Sewer {Math.round(op.sewerFt).toLocaleString()} ft
                                </span>
                              )}
                              {op.stormFt > 0 && (
                                <span className="text-sky-600">
                                  Storm {Math.round(op.stormFt).toLocaleString()} ft
                                </span>
                              )}
                              {op.lateralFt > 0 && (
                                <span className="text-[#7a5ba3]">
                                  Lateral {Math.round(op.lateralFt).toLocaleString()} ft
                                </span>
                              )}
                              <span className="text-gray-500">{op.submissions} submissions</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {project.submissions.length === 0 && (
            <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
              No submissions yet for this project.
            </div>
          )}
        </>
      )}

      {/* Mainline tab */}
      {tab === "mainline" && (
        <MainlineTab
          segments={serializedSegments}
          actionItemsBySegmentKey={actionItemsBySegmentKey}
          jettingRequests={mainlineJettingSerialized}
          isPmPlus={isPmPlus}
        />
      )}

      {/* Addresses tab */}
      {tab === "addresses" && (
        <AddressesTab
          projectId={projectId}
          addresses={serializedAddressStatuses}
          actionItemsByPropertyId={actionItemsByPropertyId}
          actionsByAddress={
            actionsByAddress as Parameters<typeof AddressesTab>[0]["actionsByAddress"]
          }
          isPmPlus={isPmPlus}
          mapCenter={{ lat: project.latitude, lng: project.longitude }}
          mapLaterals={serializedLaterals}
        />
      )}

      {/* Review tab (PM+ only) — per-entry elected inspection checklist */}
      {tab === "review" && isPmPlus && <ReviewTab entries={reviewEntries} />}
    </div>
  );
}
