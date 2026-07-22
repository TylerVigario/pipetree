import { notFound } from "next/navigation";
import { isPmPlusRole } from "@/lib/auth/guards";
import Link from "next/link";
import { Prisma } from "@generated/prisma/client";
import prisma from "@/lib/db";
import { requireSessionUser } from "@/lib/auth/server-session";
import { PageHeader } from "@/components/ui/page-header";
import { cn } from "@/lib/utils";
import type {
  BranchStatus,
  BranchTapRef,
  LateralStatus,
  LateralSegment,
  BranchSegment,
} from "@/lib/infrastructure/pipe-tree";
import {
  getAddressStatusByPropertyId,
  getMainlineSegments,
  getLateralStatuses,
} from "@/lib/infrastructure/pipe-tree";
import { deriveAddressActionItems } from "@/lib/infrastructure/action-items/derive";
import type { ActionItem } from "@/lib/infrastructure/action-items/types";
import { getProjectActions, type AddressActionBundle } from "@/lib/infrastructure/project-actions";
import { deriveVerdict, VERDICT_STYLES } from "@/lib/addresses/verdict";
import {
  LateralDetail,
  BranchDetail,
  PhotoStrip,
  type PipeTreeAttachment,
} from "../../pipe-tree-view";
import { formatAccessPointById } from "@/lib/access-points/access-points";
import {
  AccessPointType,
  EventAction,
  EventTargetType,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import { entryRowToLoaded, formatEntryShortLabel } from "@/lib/submissions/entries/format";

type AddressTab = "inspections" | "details" | "activity" | "photos";

const TABS: { key: AddressTab; label: string }[] = [
  { key: "inspections", label: "Inspections" },
  { key: "details", label: "Details" },
  { key: "activity", label: "Activity" },
  { key: "photos", label: "Photos" },
];

interface PageProps {
  params: Promise<{ id: string; propertyId: string }>;
  searchParams: Promise<{ tab?: string }>;
}

export default async function AddressDetailPage({ params, searchParams }: PageProps) {
  const { id, propertyId } = await params;
  const { tab: rawTab = "inspections" } = await searchParams;
  const tab: AddressTab = TABS.find((t) => t.key === rawTab)?.key ?? "inspections";
  const projectId = Number(id);
  const propertyIdNum = Number(propertyId);
  if (!projectId || !propertyIdNum) notFound();

  const user = await requireSessionUser();
  const isPmPlus = isPmPlusRole(user.role);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true },
  });
  if (!project) notFound();

  const addr = await getAddressStatusByPropertyId(projectId, propertyIdNum);
  if (!addr) notFound();

  // Synthesis-layer action items for this address. Spec: docs/pipe-tree/action-items.md.
  const actionItems = deriveAddressActionItems(addr);

  // Action bundle scoped to this address. project-actions keys its
  // byAddress map by Property.id (canonical address identifier).
  const { laterals } = await getLateralStatuses(projectId);
  const actionData = await getProjectActions(projectId, laterals);
  const actions = actionData.byAddress.get(addr.property.id) ?? null;

  // Mainline source — every mainline tap that declared this address.
  const mainlineSegments = await getMainlineSegments(projectId, laterals);
  const mainlineTaps = mainlineSegments.flatMap((seg) =>
    seg.taps
      .filter((t) => t.property.id === addr.property.id)
      .map((t) => ({ segment: seg, tap: t })),
  );

  // Connected addresses — derived from the project's branch map,
  // classified from this address's perspective. Each BranchStatus
  // carries its declaringTaps (one per parent declaration); each
  // tap has `chainRootLateralKey` + `parentPropertyId`. A branch's
  // own `property.id` is the destination (where it physically lives).
  //
  //   - Inbound:  chain-root at another property, destination here
  //   - Outbound: chain-root at one of this address's laterals,
  //               destination elsewhere
  //
  // `getLateralStatuses` already ran above; reuse its `branches` map.
  const { branches: projectBranches } = await getLateralStatuses(projectId);
  const localLateralKeys = new Set(addr.laterals.map((l) => l.key));
  const inbound: { parentLateral: LateralStatus; tap: BranchTapRef; branch: BranchStatus }[] = [];
  const outbound: { lat: LateralStatus; tap: BranchTapRef; branch: BranchStatus }[] = [];
  for (const branch of projectBranches.values()) {
    for (const tap of branch.declaringTaps) {
      if (!tap.chainRootLateralKey) continue; // rootless → unlinked handles it
      const chainRoot = laterals.get(tap.chainRootLateralKey);
      if (!chainRoot) continue;
      const chainRootsHere = localLateralKeys.has(tap.chainRootLateralKey);
      const destinationHere = branch.property.id === addr.property.id;
      if (chainRootsHere && !destinationHere) {
        outbound.push({ lat: chainRoot, tap, branch });
      } else if (!chainRootsHere && destinationHere) {
        inbound.push({ parentLateral: chainRoot, tap, branch });
      }
    }
  }

  // Activity history — every Event row for entries at this address,
  // newest first. Address membership is determined by the typed-child's
  // propertyId (post-CTI; the base SubmissionEntry no longer carries
  // address fields). Mainline entries, project Notes, RepairRequest, and
  // TrafficControlRequest aren't address-scoped and so don't appear here.
  //
  // Two-phase query: 1) resolve the address-scoped entry ids,
  // 2) Event findMany scoped to (targetType=submission_entry, targetId
  //    in entryIds). The Event row's targetId is a plain integer (no
  //    FK) per the audit table's polymorphic-target design, so we
  //    enrich the entry context post-query via a separate include
  //    fetch keyed by id.
  const propertyFilter = { propertyId: addr.property.id };
  const addressEntries = await prisma.submissionEntry.findMany({
    where: {
      submission: { projectId },
      OR: [
        { lateralInspection: propertyFilter },
        { branchInspection: propertyFilter },
        { customerAccess: propertyFilter },
        { lateralJettingRequest: propertyFilter },
        { branchJettingRequest: propertyFilter },
        { lateralJetting: propertyFilter },
        { branchJetting: propertyFilter },
        { lateralCleaning: propertyFilter },
        { branchCleaning: propertyFilter },
        { lateralCleanoutRequest: propertyFilter },
        { branchCleanoutRequest: propertyFilter },
        { lateralCleanoutInstall: propertyFilter },
        { branchCleanoutInstall: propertyFilter },
        { addressNote: propertyFilter },
      ],
    },
    select: { id: true },
  });
  const addressEntryIds = addressEntries.map((e) => e.id);

  // Pull every Event targeting one of those entries. Newest first;
  // no cap — address-scoped entries are bounded by the address's own
  // entry count, which is small relative to the global feed.
  const events =
    addressEntryIds.length === 0
      ? []
      : await prisma.event.findMany({
          where: {
            targetType: EventTargetType.submission_entry,
            targetId: { in: addressEntryIds },
          },
          orderBy: { recordedAt: "desc" },
        });

  // Enrich: per-entry typed-child snapshot for the operator-side
  // entry display (formatEntryShortLabel reads from this shape).
  // Also actor initials in one batch (no FK per the audit design).
  const targetEntryIds = [...new Set(events.map((e) => e.targetId))];
  const actorUserIds = [
    ...new Set(events.filter((e) => e.actorUserId != null).map((e) => e.actorUserId!)),
  ];
  const [enrichedEntries, actors] = await Promise.all([
    targetEntryIds.length === 0
      ? Promise.resolve([])
      : prisma.submissionEntry.findMany({
          where: { id: { in: targetEntryIds } },
          select: ENTRY_SHAPE_FOR_ACTIVITY_FEED,
        }),
    actorUserIds.length === 0
      ? Promise.resolve([])
      : prisma.user.findMany({
          where: { id: { in: actorUserIds } },
          select: { id: true, initials: true },
        }),
  ]);
  const entryById = new Map(enrichedEntries.map((e) => [e.id, e]));
  const actorById = new Map(actors.map((u) => [u.id, u]));

  const history = events.map((e) => ({
    id: e.id,
    action: e.action,
    payload: e.payload,
    recordedAt: e.recordedAt,
    actorInitials: e.actorUserId != null ? (actorById.get(e.actorUserId)?.initials ?? "?") : "SYS",
    entry: entryById.get(e.targetId) ?? null,
  }));

  // AddressStatus directly satisfies the shared `AddressFlags`
  // contract — pass it straight to the verdict derivation.
  const verdict = deriveVerdict(addr);
  const verdictStyle = VERDICT_STYLES[verdict.tone];

  // Per-lateral branch grouping for display. Each lateral gets the
  // same-address branches whose chain roots here. Outbound
  // (chain-root here, destination elsewhere) and inbound (destination
  // here, chain-root elsewhere) are separate concerns and don't
  // belong inside wrappedLaterals.
  const sameAddressByRootKey = new Map<string, { tap: BranchTapRef; branch: BranchStatus }[]>();
  for (const branch of addr.branches) {
    for (const tap of branch.declaringTaps) {
      if (tap.parentPropertyId !== addr.property.id) continue; // inbound — skip
      if (!tap.chainRootLateralKey) continue;
      const bucket = sameAddressByRootKey.get(tap.chainRootLateralKey) ?? [];
      // Dedupe per (lateralKey, branch) so a branch with multiple
      // declaring taps at the same chain-root doesn't render twice.
      if (!bucket.some((b) => b.branch === branch)) {
        bucket.push({ tap, branch });
        sameAddressByRootKey.set(tap.chainRootLateralKey, bucket);
      }
    }
  }
  const wrappedLaterals = addr.laterals.map((l) => ({
    lateralId: l.lateralId,
    status: l,
    branches: sameAddressByRootKey.get(l.key) ?? [],
  }));

  // ---- Branch list (flat across local / inbound / unlinked) ----
  const localBranches = wrappedLaterals.flatMap((lw) =>
    lw.branches.map(({ tap, branch }) => ({
      key: `local-${lw.lateralId}-${tap.branchId}`,
      branchId: tap.branchId,
      building: tap.building,
      branch,
      parentLateral: lw.lateralId,
      source: "local" as const,
      crossAddress: null as string | null,
    })),
  );
  const inboundBranches = inbound.map(({ parentLateral, tap, branch }) => ({
    key: `in-${parentLateral.key}-${tap.branchId}`,
    branchId: tap.branchId,
    building: tap.building,
    branch,
    parentLateral: parentLateral.lateralId,
    source: "inbound" as const,
    crossAddress: `${parentLateral.property.houseNumber} ${parentLateral.property.streetName}`,
  }));
  // Unlinked branches destined to this address — filter the project
  // branches by status + destination property.
  const addrUnlinkedBranches = Array.from(projectBranches.values()).filter(
    (b) => b.status === "unlinked" && b.property.id === addr.property.id,
  );
  const unlinkedBranchItems = addrUnlinkedBranches.map((b) => ({
    key: `unl-${b.key}`,
    branchId: b.branchId,
    building: null as string | null,
    branch: b,
    parentLateral: b.lateralId,
    source: "unlinked" as const,
    crossAddress: null as string | null,
  }));
  const allBranches = [...localBranches, ...inboundBranches, ...unlinkedBranchItems];

  // ---- Photo buckets (chronological, newest first) ----
  interface PhotoBucket {
    key: string;
    label: string;
    date: Date;
    operator: string;
    attachments: PipeTreeAttachment[];
  }
  const photoBuckets: PhotoBucket[] = [];
  // Segment groups carry per-physical-segment verdicts; the per-entry
  // rows (with date/operator/files) live inside `group.entries`.
  for (const lat of addr.laterals) {
    const entries: LateralSegment[] = lat.segments.flatMap((g) => g.entries);
    for (const seg of entries) {
      if (seg.attachments.length === 0) continue;
      photoBuckets.push({
        key: `lat-${seg.id}`,
        label: `${lat.lateralId} · ${segDirection(seg)}`,
        date: new Date(seg.date),
        operator: seg.operatorName,
        attachments: seg.attachments,
      });
    }
  }
  for (const lw of wrappedLaterals) {
    for (const { tap, branch } of lw.branches) {
      const entries: BranchSegment[] = branch.segments.flatMap((g) => g.entries);
      for (const seg of entries) {
        if (seg.attachments.length === 0) continue;
        photoBuckets.push({
          key: `br-${seg.id}`,
          label: `${lw.lateralId} · ${tap.branchId} · ${segDirection(seg)}`,
          date: new Date(seg.date),
          operator: seg.operatorName,
          attachments: seg.attachments,
        });
      }
    }
  }
  for (const { parentLateral, tap, branch } of inbound) {
    const entries: BranchSegment[] = branch.segments.flatMap((g) => g.entries);
    for (const seg of entries) {
      if (seg.attachments.length === 0) continue;
      photoBuckets.push({
        key: `inb-${seg.id}`,
        label: `${parentLateral.lateralId} · ${tap.branchId} (inbound) · ${segDirection(seg)}`,
        date: new Date(seg.date),
        operator: seg.operatorName,
        attachments: seg.attachments,
      });
    }
  }
  for (const br of addrUnlinkedBranches) {
    const entries: BranchSegment[] = br.segments.flatMap((g) => g.entries);
    for (const seg of entries) {
      if (seg.attachments.length === 0) continue;
      photoBuckets.push({
        key: `unl-${seg.id}`,
        label: `${br.lateralId} · ${br.branchId} (unlinked) · ${segDirection(seg)}`,
        date: new Date(seg.date),
        operator: seg.operatorName,
        attachments: seg.attachments,
      });
    }
  }
  photoBuckets.sort((a, b) => b.date.getTime() - a.date.getTime());
  const photoCount = photoBuckets.reduce((sum, b) => sum + b.attachments.length, 0);

  return (
    <>
      <PageHeader
        title={`${addr.property.houseNumber} ${addr.property.streetName}`}
        subtitle={
          <span className="flex items-center gap-2 flex-wrap">
            <span>{project.name}</span>
            {addr.obligationLevel === TapObligationLevel.pl && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                PL
              </span>
            )}
            {addr.obligationLevel === TapObligationLevel.nr && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 border border-gray-200">
                NR
              </span>
            )}
          </span>
        }
        badge={
          <span
            className={cn(
              "inline-flex items-center gap-1 text-sm font-medium",
              verdictStyle.className,
            )}
          >
            <span className="text-base leading-none">{verdictStyle.icon}</span>
            <span>{verdict.text}</span>
          </span>
        }
        backHref={`/projects/${projectId}?tab=addresses`}
        backLabel="Addresses"
      />

      <ActionItemsHeader items={actionItems} />
      <SidecarChips actions={actions} projectId={projectId} propertyId={propertyIdNum} />

      {/* Progress row — mirrors the addresses-tab header styling so the
          rollup feels consistent across both surfaces. Stays visible
          across tabs. 0/0 categories are omitted. */}
      {(() => {
        const buildingsTotal = addr.buildings.length;
        const buildingsReached = addr.buildings.filter((b) => b.hasF).length;
        const lateralsTotal = wrappedLaterals.length;
        const lateralsComplete = wrappedLaterals.filter(
          (l) => l.status.status === "complete",
        ).length;
        const branchesTotal = allBranches.length;
        const branchesComplete = allBranches.filter((b) => b.branch.status === "complete").length;
        const denom = buildingsTotal + lateralsTotal + branchesTotal;
        const numer = buildingsReached + lateralsComplete + branchesComplete;
        const pct = denom > 0 ? Math.round((numer / denom) * 100) : 0;
        if (denom === 0) return null;

        const parts: { label: string; done: number; total: number }[] = [];
        if (buildingsTotal > 0)
          parts.push({ label: "buildings", done: buildingsReached, total: buildingsTotal });
        if (lateralsTotal > 0)
          parts.push({ label: "laterals", done: lateralsComplete, total: lateralsTotal });
        if (branchesTotal > 0)
          parts.push({ label: "branches", done: branchesComplete, total: branchesTotal });

        return (
          <div className="mt-3 bg-white rounded-lg shadow p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-3 flex-wrap">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-2xl font-bold text-gray-900">
                  {numer}
                  <span className="text-gray-400 font-medium">/{denom}</span>
                </span>
                <span className="text-sm text-gray-600">complete</span>
                <span
                  className={cn(
                    "text-sm font-semibold ml-1",
                    pct >= 80 ? "text-green-600" : pct >= 50 ? "text-amber-600" : "text-gray-500",
                  )}
                >
                  {pct}%
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs text-gray-500 flex-wrap">
                {parts.map((p, i) => (
                  <span key={p.label} className="flex items-center gap-1">
                    {i > 0 && <span className="text-gray-300">·</span>}
                    <span className="font-semibold text-gray-700">
                      {p.done}/{p.total}
                    </span>{" "}
                    {p.label}
                  </span>
                ))}
              </div>
            </div>
            <div
              className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden"
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={cn(
                  "h-full transition-all",
                  pct >= 80 ? "bg-green-500" : pct >= 50 ? "bg-amber-500" : "bg-gray-400",
                )}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })()}

      {actionItems.length > 0 && <ActionItemsSection items={actionItems} />}

      <div
        className="mt-3 flex gap-1 border-b border-gray-200 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0"
        style={{
          scrollbarWidth: "none",
          msOverflowStyle: "none",
          WebkitOverflowScrolling: "touch",
        }}
      >
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/projects/${projectId}/addresses/${propertyIdNum}?tab=${t.key}`}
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

      {tab === "details" && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <section className="rounded-lg border border-gray-200 bg-white p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
              Buildings ({addr.buildings.length})
            </h2>
            {addr.buildings.length === 0 ? (
              <div className="text-sm text-gray-400">No roster yet</div>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {addr.buildings.map((b) => (
                  <li
                    key={b.name ?? "_default"}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-gray-900">{b.name ?? "Default"}</span>
                    <span
                      className={cn(
                        "text-[11px] font-medium",
                        b.hasF ? "text-green-700" : "text-amber-700",
                      )}
                    >
                      {b.hasF ? "F reached" : "F not reached"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border border-gray-200 bg-white p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
              Mainline source ({mainlineTaps.length})
            </h2>
            {mainlineTaps.length === 0 ? (
              <div className="text-sm text-gray-400">No mainline tap declares this address</div>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {mainlineTaps.map(({ segment, tap }, i) => (
                  <li
                    key={`${segment.key}-${i}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-gray-900 font-mono text-xs">
                      MH {segment.fromId} → MH {segment.toId} · {tap.lateralId}
                    </span>
                    <span className="text-[11px] text-gray-500">
                      {tap.obligationLevel === TapObligationLevel.pl
                        ? "PL"
                        : tap.obligationLevel === TapObligationLevel.nr
                          ? "NR"
                          : "Full"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border border-gray-200 bg-white p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
              Connected addresses
            </h2>
            {outbound.length === 0 && inbound.length === 0 ? (
              <div className="text-sm text-gray-400">None</div>
            ) : (
              <div className="space-y-3 text-sm">
                {outbound.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold text-gray-500 mb-1">
                      Outbound ({outbound.length})
                    </div>
                    <ul className="space-y-1">
                      {outbound.map(({ lat, tap }, i) => (
                        <li key={`out-${i}`}>
                          <Link
                            href={`/projects/${projectId}/addresses/${tap.property.id}`}
                            className="text-[#1e3a5f] hover:underline"
                          >
                            {tap.property.houseNumber} {tap.property.streetName}
                          </Link>
                          <span className="text-[11px] text-gray-500 ml-1.5">
                            via {lat.lateralId} · {tap.branchId}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {inbound.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold text-gray-500 mb-1">
                      Inbound ({inbound.length})
                    </div>
                    <ul className="space-y-1">
                      {inbound.map(({ parentLateral, tap }, i) => (
                        <li key={`in-${i}`}>
                          <Link
                            href={`/projects/${projectId}/addresses/${parentLateral.property.id}`}
                            className="text-[#1e3a5f] hover:underline"
                          >
                            {parentLateral.property.houseNumber} {parentLateral.property.streetName}
                          </Link>
                          <span className="text-[11px] text-gray-500 ml-1.5">
                            via {parentLateral.lateralId} · {tap.branchId}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="sm:col-span-2 lg:col-span-3 rounded-lg border border-gray-200 bg-white p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
              Laterals ({wrappedLaterals.length}) · Branches ({allBranches.length})
            </h2>
            {wrappedLaterals.length === 0 && allBranches.length === 0 ? (
              <div className="text-sm text-gray-400">None inspected yet</div>
            ) : (
              <ul className="space-y-1 text-sm">
                {wrappedLaterals.map((lat) => (
                  <li key={lat.lateralId} className="flex items-center gap-2">
                    <span
                      className={cn(
                        "text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border",
                        lat.status.status === "complete"
                          ? "bg-green-50 text-green-700 border-green-200"
                          : lat.status.status === "incomplete"
                            ? "bg-amber-50 text-amber-700 border-amber-200"
                            : "bg-gray-50 text-gray-500 border-gray-200",
                      )}
                    >
                      {lat.lateralId}
                    </span>
                    {lat.status.building && (
                      <span className="text-xs text-gray-500">({lat.status.building})</span>
                    )}
                    <span className="text-xs text-gray-500">
                      {(() => {
                        const count = lat.branches.length;
                        return count > 0
                          ? `${count} branch${count === 1 ? "" : "es"}`
                          : "no branches";
                      })()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === "inspections" && (
        <>
          {wrappedLaterals.length > 0 && (
            <section className="mt-4 rounded-lg border border-gray-200 bg-white p-4 space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Laterals ({wrappedLaterals.length})
              </h2>
              {wrappedLaterals.map((lat) => (
                <LateralDetail
                  key={lat.status.lateralId}
                  lateral={lat.status}
                  isPmPlus={isPmPlus}
                />
              ))}
            </section>
          )}

          {allBranches.length > 0 && (
            <section className="mt-4 rounded-lg border border-gray-200 bg-white p-4 space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Branches ({allBranches.length})
              </h2>
              {allBranches.map((b) => (
                <BranchDetail
                  key={b.key}
                  branchId={b.branchId}
                  building={b.building}
                  branch={b.branch}
                  parentLateral={b.parentLateral}
                  source={b.source}
                  crossAddress={b.crossAddress}
                  isPmPlus={isPmPlus}
                />
              ))}
            </section>
          )}
        </>
      )}

      {tab === "activity" && (
        <section className="mt-4 rounded-lg border border-gray-200 bg-white p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3">
            Activity ({history.length})
          </h2>
          {history.length === 0 ? (
            <div className="text-sm text-gray-400">No activity yet</div>
          ) : (
            <ol className="space-y-2">
              {history.map((row) => {
                const loaded = row.entry ? entryRowToLoaded(row.entry) : null;
                const label = eventActionShortLabel(row.action);
                const tone = eventActionTone(row.action);
                const entryDisplay = loaded ? formatEntryShortLabel(loaded, segDirection) : "?";
                return (
                  <li key={row.id} className="flex items-start gap-2 text-xs">
                    <span
                      className={cn(
                        "inline-flex items-center justify-center text-[10px] font-semibold px-1.5 py-0.5 rounded border shrink-0 min-w-18",
                        tone,
                      )}
                    >
                      {label}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-gray-900">{entryDisplay}</div>
                      <div className="text-[11px] text-gray-500 mt-0.5">
                        {formatTimestamp(row.recordedAt)} · {row.actorInitials}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}

      {tab === "photos" && (
        <section className="mt-4 rounded-lg border border-gray-200 bg-white p-4 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Photos ({photoCount})
          </h2>
          {photoBuckets.length === 0 ? (
            <div className="text-sm text-gray-400">No photos yet</div>
          ) : (
            photoBuckets.map((b) => (
              <div key={b.key} className="space-y-1.5">
                <div className="text-xs text-gray-600">
                  <span className="font-medium">{b.label}</span>
                  <span className="text-gray-400 ml-2">
                    {formatTimestamp(b.date)} · {b.operator}
                  </span>
                </div>
                <PhotoStrip attachments={b.attachments} />
              </div>
            ))
          )}
        </section>
      )}
    </>
  );
}

/** Short labels for the address-detail activity feed chips. These
 *  are tighter than `EventActionLabel`'s dotted form so they fit a
 *  small `min-w-18` border-chip. Action name carries the QC verdict
 *  now (submission_entry_accepted / submission_entry_rejected) — no
 *  payload sniff needed like the legacy reader's extractQcTo. */
function eventActionShortLabel(action: EventAction): string {
  switch (action) {
    case EventAction.submission_entry_created:
      return "Created";
    case EventAction.submission_entry_finalized:
      return "Finalized";
    case EventAction.submission_entry_updated:
      return "Edited";
    case EventAction.submission_entry_deleted:
      return "Deleted";
    case EventAction.submission_entry_accepted:
      return "QC accept";
    case EventAction.submission_entry_rejected:
      return "QC reject";
    case EventAction.submission_entry_video_received:
      return "Video";
    case EventAction.submission_entry_map_updated:
      return "Map";
    default:
      return action;
  }
}

function eventActionTone(action: EventAction): string {
  switch (action) {
    case EventAction.submission_entry_created:
    case EventAction.submission_entry_finalized:
    case EventAction.submission_entry_accepted:
      return "bg-green-50 text-green-700 border-green-200";
    case EventAction.submission_entry_rejected:
    case EventAction.submission_entry_deleted:
      return "bg-red-50 text-red-700 border-red-200";
    case EventAction.submission_entry_video_received:
    case EventAction.submission_entry_map_updated:
      return "bg-purple-50 text-purple-700 border-purple-200";
    default:
      return "bg-gray-50 text-gray-700 border-gray-200";
  }
}

/** Per-entry locator/state fields used by `formatEntryShortLabel`
 *  (via `entryRowToLoaded`) to render the chip caption in the
 *  activity feed. Lives here so the address-page enrich-by-id
 *  fetch + the formatter agree on the same select shape. */
const ENTRY_SHAPE_FOR_ACTIVITY_FEED = {
  id: true,
  entryType: true,
  lateralInspection: {
    select: {
      lateralId: true,
      fromType: true,
      fromId: true,
      toType: true,
      toId: true,
      isContinuation: true,
      qcStatus: true,
    },
  },
  branchInspection: {
    select: {
      lateralId: true,
      branchId: true,
      fromType: true,
      fromId: true,
      toType: true,
      toId: true,
      isContinuation: true,
      qcStatus: true,
    },
  },
  lateralJettingRequest: { select: { lateralId: true } },
  branchJettingRequest: { select: { lateralId: true, branchId: true } },
  lateralJetting: { select: { lateralId: true } },
  branchJetting: { select: { lateralId: true, branchId: true } },
  lateralCleaning: { select: { lateralId: true } },
  branchCleaning: { select: { lateralId: true, branchId: true } },
  lateralCleanoutRequest: { select: { lateralId: true } },
  branchCleanoutRequest: { select: { lateralId: true, branchId: true } },
  lateralCleanoutInstall: { select: { lateralId: true } },
  branchCleanoutInstall: { select: { lateralId: true, branchId: true } },
} satisfies Prisma.SubmissionEntrySelect;

function segDirection(seg: {
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
}): string {
  const from = formatAccessPointById(seg.fromType, seg.fromId) || "?";
  const to = formatAccessPointById(seg.toType, seg.toId) || "?";
  return `${from} → ${to}`;
}

function formatTimestamp(d: Date): string {
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Target anchor — renders a human-readable label for the diagnostic's
 * `target`, with a drill-in link for the cases that have a canonical
 * URL (entry → submission editor). Lateral/branch/segment scopes
 * currently have no per-entity URL; they render as plain text so the
 * PM still sees *what* the diagnostic points at.
 */
/**
 * PM action item chips on the page header. Click scrolls to the Issues
 * section anchor where the full action-item list with suggested actions
 * and traceability lives. Synthesis-layer output. Spec:
 * `docs/pipe-tree/action-items.md`.
 */
function ActionItemsHeader({ items }: { items: ActionItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2 flex items-center gap-1.5 flex-wrap">
      {items.map((item) => {
        const severityDot =
          item.severity === "blocker" || item.severity === "error"
            ? "bg-red-500"
            : item.severity === "warning"
              ? "bg-amber-500"
              : "bg-blue-500";
        const chipClass =
          item.severity === "blocker"
            ? "bg-red-50 text-red-800 border-red-200 hover:bg-red-100"
            : "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100";
        const tooltip = [
          item.title,
          ...(item.derivedFrom.length > 0
            ? ["", "Derived from:", ...item.derivedFrom.map((d) => `  ${d.diagnosticKind}`)]
            : []),
        ].join("\n");
        return (
          <a
            key={item.id}
            href="#issues"
            title={tooltip}
            className={cn(
              "inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border",
              chipClass,
            )}
          >
            <span className={cn("w-1.5 h-1.5 rounded-full", severityDot)} aria-hidden />
            {item.title}
          </a>
        );
      })}
    </div>
  );
}

/**
 * Sidecar action chips on the page header — open cleanout / jetting /
 * customer-access escalation. Separate from diagnostic groups per spec
 * (these are sidecar action records, not pipe-tree topology errors).
 * Click links to the Activity tab where the records live.
 */
function SidecarChips({
  actions,
  projectId,
  propertyId,
}: {
  actions: AddressActionBundle | null;
  projectId: number;
  propertyId: number;
}) {
  if (!actions) return null;
  const openCleanouts = actions.cleanoutRequests.filter((c) => !c.resolved).length;
  const openJettings = actions.jettingRequests.filter((j) => !j.resolved).length;
  const escalation = actions.customerAccess.qualifyingEscalation;
  if (openCleanouts === 0 && openJettings === 0 && !escalation) return null;
  const activityHref = `/projects/${projectId}/addresses/${propertyId}?tab=activity`;
  return (
    <div className="mt-2 flex items-center gap-1.5 flex-wrap">
      {openCleanouts > 0 && (
        <Link
          href={activityHref}
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100"
        >
          Needs cleanout
          {openCleanouts > 1 && <span className="text-[10px] opacity-75">x{openCleanouts}</span>}
        </Link>
      )}
      {openJettings > 0 && (
        <Link
          href={activityHref}
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100"
        >
          Needs jetting
          {openJettings > 1 && <span className="text-[10px] opacity-75">x{openJettings}</span>}
        </Link>
      )}
      {escalation && (
        <Link
          href={activityHref}
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border bg-red-50 text-red-700 border-red-200 hover:bg-red-100"
        >
          Access escalation
        </Link>
      )}
    </div>
  );
}

/**
 * PM action items list — the primary review surface. Each item =
 * one synthesis-layer `ActionItem`; consolidates underlying diagnostics
 * (visible in tooltip + expanded detail). Suggested actions render as
 * buttons when their endpoints are wired; as text hints otherwise
 * (Phase 2 wiring). Spec: `docs/pipe-tree/action-items.md`.
 */
function ActionItemsSection({ items }: { items: ActionItem[] }) {
  return (
    <section id="issues" className="mt-3 bg-white rounded-lg shadow p-4 scroll-mt-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3">
        Action items ({items.length})
      </h2>
      <ul className="space-y-3">
        {items.map((item) => {
          const severityDot =
            item.severity === "blocker" || item.severity === "error"
              ? "bg-red-500"
              : item.severity === "warning"
                ? "bg-amber-500"
                : "bg-blue-500";
          const severityText =
            item.severity === "blocker" || item.severity === "error"
              ? "text-red-700"
              : item.severity === "warning"
                ? "text-amber-700"
                : "text-blue-700";
          const blocked = item.blockedBy.length > 0;
          return (
            <li
              key={item.id}
              className={cn("flex items-start gap-2 text-sm", blocked && "opacity-50")}
            >
              <span
                className={cn("mt-1.5 w-1.5 h-1.5 rounded-full shrink-0", severityDot)}
                aria-hidden
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className={cn("font-medium", severityText)}>{item.title}</span>
                  <span className="text-[10px] uppercase tracking-wide text-gray-400">
                    {item.severity}
                  </span>
                  {blocked && (
                    <span className="text-[10px] uppercase tracking-wide text-gray-500">
                      blocked by {item.blockedBy.length} item(s)
                    </span>
                  )}
                </div>
                {item.description && (
                  <div className="text-xs text-gray-600 mt-0.5">{item.description}</div>
                )}
                {item.suggestedActions.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {item.suggestedActions.map((action, i) => (
                      <span
                        key={`${action.verb}-${i}`}
                        className={cn(
                          "inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded border",
                          action.endpoint
                            ? "bg-white text-[#1e3a5f] border-[#1e3a5f]/30"
                            : "bg-gray-50 text-gray-500 border-gray-200",
                        )}
                        title={action.endpoint ?? "Action not yet wired"}
                      >
                        {action.label}
                      </span>
                    ))}
                  </div>
                )}
                {item.derivedFrom.length > 0 && (
                  <div className="text-[10px] text-gray-400 mt-1">
                    Derived from: {item.derivedFrom.map((d) => d.diagnosticKind).join(", ")}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
