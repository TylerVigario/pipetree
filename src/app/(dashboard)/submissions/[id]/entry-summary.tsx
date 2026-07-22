/**
 * Per-kind one-line summary components for the entry list row.
 *
 * No `getEntrySummary(entry)` union accessor — each component takes
 * the narrowed typed entry directly. The list row in
 * submission-editor.tsx switches on `entry.kind` and renders the
 * matching component. Adding a new entry type means a new component
 * here + a new case in the switch — no shared dispatcher updates.
 */

import React from "react";
import { formatAccessPointById } from "@/lib/access-points/access-points";
import { AccessPointType, CleaningMethodLabel, SurfaceTypeLabel } from "@/lib/enum-metadata";
import { formatInstantTimeLabel } from "@/lib/timezone";
import type { LoadedEntry, LoadedEntryByKind } from "@/lib/submissions/entries/load";

// ============================================================================
// Per-kind summary components — each takes its narrowed typed entry
// ============================================================================

export function MainlineInspectionSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"mainlineInspection">;
}) {
  return (
    <Line>
      <Bold>{segment(entry.fromType, entry.fromId, entry.toType, entry.toId)}</Bold>
      <Chip>{`${entry.distance}ft`}</Chip>
    </Line>
  );
}

export function LateralInspectionSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"lateralInspection">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, entry.building)}</Bold>
      <Chip>{entry.lateralId || "L1"}</Chip>
      <Muted>{segment(entry.fromType, entry.fromId, entry.toType, entry.toId)}</Muted>
      <Chip>{`${entry.distance}ft`}</Chip>
    </Line>
  );
}

export function BranchInspectionSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"branchInspection">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, entry.building)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{entry.branchId}</Chip>
      <Muted>{segment(entry.fromType, entry.fromId, entry.toType, entry.toId)}</Muted>
      <Chip>{`${entry.distance}ft`}</Chip>
    </Line>
  );
}

export function CustomerAccessSummary({
  entry,
  timeZone,
}: {
  entry: LoadedEntryByKind<"customerAccess">;
  timeZone: string;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{formatInstantTimeLabel(entry.attemptedAt, timeZone)}</Chip>
    </Line>
  );
}

export function MainlineJettingRequestSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"mainlineJettingRequest">;
}) {
  return (
    <Line>
      <Bold>{segment(entry.fromType, entry.fromId, entry.toType, entry.toId)}</Bold>
      <Muted>{entry.reason}</Muted>
    </Line>
  );
}

export function LateralJettingRequestSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"lateralJettingRequest">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{segment(entry.fromType, entry.fromId, entry.toType, entry.toId)}</Chip>
      <Muted>{entry.reason}</Muted>
    </Line>
  );
}

export function BranchJettingRequestSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"branchJettingRequest">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{entry.branchId}</Chip>
      <Chip>{segment(entry.fromType, entry.fromId, entry.toType, entry.toId)}</Chip>
      <Muted>{entry.reason}</Muted>
    </Line>
  );
}

export function MainlineJettingSummary({ entry }: { entry: LoadedEntryByKind<"mainlineJetting"> }) {
  return (
    <Line>
      <Bold>{segment(entry.fromType, entry.fromId, entry.toType, entry.toId)}</Bold>
    </Line>
  );
}

export function LateralJettingSummary({ entry }: { entry: LoadedEntryByKind<"lateralJetting"> }) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
    </Line>
  );
}

export function BranchJettingSummary({ entry }: { entry: LoadedEntryByKind<"branchJetting"> }) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{entry.branchId}</Chip>
    </Line>
  );
}

export function LateralCleaningSummary({ entry }: { entry: LoadedEntryByKind<"lateralCleaning"> }) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{CleaningMethodLabel[entry.cleaningMethod]}</Chip>
    </Line>
  );
}

export function BranchCleaningSummary({ entry }: { entry: LoadedEntryByKind<"branchCleaning"> }) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{entry.branchId}</Chip>
      <Chip>{CleaningMethodLabel[entry.cleaningMethod]}</Chip>
    </Line>
  );
}

export function LateralCleanoutRequestSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"lateralCleanoutRequest">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{`${entry.lateralDepth}in`}</Chip>
      <Chip>{SurfaceTypeLabel[entry.surfaceType]}</Chip>
    </Line>
  );
}

export function BranchCleanoutRequestSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"branchCleanoutRequest">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{entry.branchId}</Chip>
      <Chip>{`${entry.lateralDepth}in`}</Chip>
      <Chip>{SurfaceTypeLabel[entry.surfaceType]}</Chip>
    </Line>
  );
}

export function LateralCleanoutInstallSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"lateralCleanoutInstall">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Muted>{entry.installLocation}</Muted>
    </Line>
  );
}

export function BranchCleanoutInstallSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"branchCleanoutInstall">;
}) {
  return (
    <Line>
      <Bold>{address(entry.property, null)}</Bold>
      <Chip>{entry.lateralId}</Chip>
      <Chip>{entry.branchId}</Chip>
      <Muted>{entry.installLocation}</Muted>
    </Line>
  );
}

export function TrafficControlRequestSummary({
  entry,
}: {
  entry: LoadedEntryByKind<"trafficControlRequest">;
}) {
  return (
    <Line>
      <Bold>{formatAccessPointById(entry.accessType, entry.accessId)}</Bold>
      <Muted>{entry.reason}</Muted>
    </Line>
  );
}

export function RepairRequestSummary({ entry }: { entry: LoadedEntryByKind<"repairRequest"> }) {
  return (
    <Line>
      <Bold>{entry.equipmentAffected}</Bold>
      <Muted>{entry.description}</Muted>
    </Line>
  );
}

export function NoteSummary({ entry }: { entry: LoadedEntryByKind<"note"> }) {
  return (
    <span className="truncate">
      <span className="text-gray-400 italic">{entry.text}</span>
    </span>
  );
}

export function AddressNoteSummary({ entry }: { entry: LoadedEntryByKind<"addressNote"> }) {
  const addr = address(entry.property, null);
  return (
    <span className="truncate">
      {addr && <span className="font-medium">{addr}</span>}
      {addr && <span className="text-gray-300 mx-1">—</span>}
      <span className="text-gray-400 italic">{entry.text}</span>
    </span>
  );
}

// ============================================================================
// Visual primitives (truly reusable; not type-aware)
// ============================================================================

function Line({ children }: { children: React.ReactNode }) {
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <span className="flex items-center gap-1.5 truncate">
      {items.map((child, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="text-gray-300 select-none">·</span>}
          {child}
        </React.Fragment>
      ))}
    </span>
  );
}

function Bold({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <span className="font-medium">{children}</span>;
}

function Muted({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <span className="text-gray-400">{children}</span>;
}

function Chip({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <span className="inline-flex items-center rounded bg-gray-100 text-gray-500 px-1.5 py-0.5 text-xs font-medium">
      {children}
    </span>
  );
}

// ============================================================================
// Field-format helpers (tiny, type-specific, no entry awareness)
// ============================================================================

function segment(
  fromType: AccessPointType,
  fromId: string,
  toType: AccessPointType,
  toId: string,
): string {
  return `${formatAccessPointById(fromType, fromId)} → ${formatAccessPointById(toType, toId)}`;
}

function address(
  property: { houseNumber: string; streetName: string },
  building: string | null,
): string {
  const base = `${property.houseNumber} ${property.streetName}`.trim();
  if (!base) return "";
  return building ? `${base} (${building})` : base;
}

// Re-export the union for the list-row switch.
export type { LoadedEntry };
