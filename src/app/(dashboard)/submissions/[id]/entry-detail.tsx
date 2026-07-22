"use client";

/**
 * Per-kind entry detail components. One typed component per `kind`
 * discriminator — caller switches on `entry.kind` and mounts the
 * matching component. No union accessor wrapper: each component
 * takes the already-narrowed `LoadedEntryByKind<K>` and reads its
 * typed fields directly.
 *
 * `DetailFrame` + other visual primitives (`Row`, `Badge`, `Section`,
 * `Notes`, `ResultBadge`, `ActionResultBadge`, `SystemBadge`,
 * `ContinuationBadge`, `formatAddress`) know nothing about entry
 * types. They compose into each per-kind component.
 */

import { useMemo, useState } from "react";
import { formatAccessPointById } from "@/lib/access-points/access-points";
import { MediaViewer, type ViewerMedia } from "@/components/ui/media-viewer";
import { AttachmentThumb } from "@/components/ui/attachment-thumb";
import {
  AccessOutcome,
  AccessOutcomeLabel,
  ActionResultLabel,
  AttachmentCategoryMeta,
  CleaningMethodLabel,
  DirectionLabel,
  EntryTypeLabel,
  type NozzleHead,
  NozzleHeadLabel,
  PipeSystem,
  ResultCode,
  ResultCodeIcon,
  ResultCodeLabel,
  SurfaceTypeLabel,
} from "@/lib/enum-metadata";
import { formatInstantTimeLabel } from "@/lib/timezone";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { EntryAttachment } from "./entry-attachments";

// ---------------------------------------------------------------------------
// Label maps
// ---------------------------------------------------------------------------

const RESULT_STYLES = {
  [ResultCode.success]: "bg-green-100 text-green-700",
  [ResultCode.questionable]: "bg-yellow-100 text-yellow-700",
  [ResultCode.unsuccessful]: "bg-red-100 text-red-700",
} as const satisfies Record<ResultCode, string>;

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div className="flex justify-between items-baseline gap-4 py-1.5">
      <span className="text-xs text-gray-400 shrink-0">{label}</span>
      <span className="text-sm text-gray-900 text-right">{children}</span>
    </div>
  );
}

function Badge({ label, style, title }: { label: string; style: string; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${style}`}
    >
      {label}
    </span>
  );
}

function ResultBadge({ resultCode }: { resultCode: ResultCode | null }) {
  if (resultCode == null) return null;
  return (
    <Badge
      label={`${ResultCodeIcon[resultCode]} ${ResultCodeLabel[resultCode]}`}
      style={RESULT_STYLES[resultCode]}
    />
  );
}

function ActionResultBadge({ resultCode }: { resultCode: ResultCode | null }) {
  if (resultCode == null) return null;
  return <Badge label={ActionResultLabel[resultCode]} style={RESULT_STYLES[resultCode]} />;
}

function SystemBadge({ pipeSystem }: { pipeSystem: PipeSystem }) {
  const system = pipeSystem === PipeSystem.storm ? "Storm" : "Sewer";
  return (
    <Badge
      label={system}
      style={
        pipeSystem === PipeSystem.storm ? "bg-sky-100 text-sky-700" : "bg-gray-100 text-gray-600"
      }
    />
  );
}

function ContinuationBadge() {
  return <Badge label="Continuation" style="bg-purple-100 text-purple-700" />;
}

function VisualBadge() {
  return (
    <Badge
      label="VISUAL"
      style="bg-amber-100 text-amber-700"
      title="Surface-only inspection — no crawler or push camera was run. Distance measured (walk wheel); result and access points are operator judgment."
    />
  );
}

function Section({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-gray-100">{children}</div>;
}

function Notes({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="mt-2 rounded bg-gray-100 px-3 py-2 text-sm text-gray-700 whitespace-pre-line">
      {text}
    </div>
  );
}

function formatAddress(
  property: { houseNumber: string; streetName: string },
  building: string | null,
): string {
  const base = `${property.houseNumber} ${property.streetName}`.trim();
  if (!base) return "";
  return building ? `${base} (${building})` : base;
}

// ---------------------------------------------------------------------------
// DetailFrame — chrome primitive shared by every per-kind component
// ---------------------------------------------------------------------------

interface DetailFrameProps {
  title: string;
  badges?: React.ReactNode;
  onClose: () => void;
  photos?: EntryAttachment[];
  children: React.ReactNode;
}

/** Header + body container + photo grid + viewer. Knows nothing
 *  about entry types — every per-kind component composes through
 *  this frame. */
function DetailFrame({ title, badges, onClose, photos, children }: DetailFrameProps) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  // Build the flat MediaViewer list and the photoId → viewer-index
  // map. Images use the optimized JPEG variant; PDFs serve the
  // original. Unknown kinds are omitted from the viewer (their thumb
  // still renders an icon backstop via `AttachmentThumb`, but
  // clicking is a no-op until a kind branch is added here).
  const { viewerMedia, indexByPhotoId } = useMemo(() => {
    const media: ViewerMedia[] = [];
    const indexById = new Map<number, number>();
    if (!photos) return { viewerMedia: media, indexByPhotoId: indexById };
    for (const p of photos) {
      const label = AttachmentCategoryMeta[p.category].label;
      if (p.fileType === "image") {
        indexById.set(p.id, media.length);
        const im = p.imageMetadata;
        media.push({
          kind: "image",
          src: `/api/attachments/${p.id}?variant=opt`,
          alt: p.caption ?? "Entry photo",
          caption: p.caption,
          category: label,
          metadata: im && {
            latitude: im.latitude,
            longitude: im.longitude,
            gpsAccuracy: im.gpsAccuracy,
            heading: im.heading,
            headingAccuracy: im.headingAccuracy,
            pitch: im.pitch,
            capturedAt: im.capturedAt,
            captureSource: im.captureSource,
          },
        });
      } else if (p.fileType === "pdf") {
        indexById.set(p.id, media.length);
        media.push({
          kind: "pdf",
          src: `/api/attachments/${p.id}`,
          caption: p.caption ?? p.fileName,
          category: label,
        });
      }
    }
    return { viewerMedia: media, indexByPhotoId: indexById };
  }, [photos]);

  return (
    <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 bg-gray-50 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-gray-800">{title}</span>
          {badges}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-gray-400 hover:text-gray-600"
        >
          Close
        </button>
      </div>

      <div className="px-4 py-3 space-y-3">
        {children}

        {photos &&
          photos.length > 0 &&
          (() => {
            const groups = new Map<string, EntryAttachment[]>();
            for (const p of photos) {
              const key = AttachmentCategoryMeta[p.category].label;
              if (!groups.has(key)) groups.set(key, []);
              groups.get(key)!.push(p);
            }
            return (
              <div className="space-y-2">
                {Array.from(groups.entries()).map(([label, items]) => (
                  <div key={label}>
                    <div className="text-[10px] text-gray-400 font-medium mb-1">{label}</div>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                      {items.map((photo) => {
                        const viewerIdx = indexByPhotoId.get(photo.id);
                        return (
                          <button
                            key={photo.id}
                            type="button"
                            onClick={() => {
                              if (viewerIdx != null) setViewerIndex(viewerIdx);
                            }}
                            disabled={viewerIdx == null}
                            className="aspect-square rounded overflow-hidden border border-gray-200 hover:border-gray-400 transition-colors disabled:cursor-default"
                          >
                            <AttachmentThumb
                              attachment={photo}
                              size={80}
                              className="w-full h-full"
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
      </div>

      {viewerIndex !== null && (
        <MediaViewer
          media={viewerMedia}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-kind components
//
// Each takes its narrowed variant via `LoadedEntryByKind<"…">`. No
// further `switch (entry.kind)` is needed inside — the type is
// already specific. Visual composition goes through `DetailFrame` +
// the primitives above.
// ---------------------------------------------------------------------------

interface PerKindBaseProps {
  onClose: () => void;
  photos?: EntryAttachment[];
}

export function MainlineInspectionDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"mainlineInspection"> }) {
  return (
    <DetailFrame
      title={EntryTypeLabel[entry.entry.entryType]}
      badges={
        <>
          <SystemBadge pipeSystem={entry.pipeSystem} />
          {entry.isContinuation && <ContinuationBadge />}
          {entry.visualOnly && <VisualBadge />}
        </>
      }
      onClose={onClose}
      photos={photos}
    >
      <Section>
        <Row label="Segment">
          {formatAccessPointById(entry.fromType, entry.fromId)} →{" "}
          {formatAccessPointById(entry.toType, entry.toId)}
        </Row>
        <Row label="Direction">{DirectionLabel[entry.direction]}</Row>
        <Row label="Distance">{`${entry.distance} ft`}</Row>
        {entry.depthFrom != null && <Row label="Depth (from)">{entry.depthFrom}</Row>}
        {entry.depthTo != null && <Row label="Depth (to)">{entry.depthTo}</Row>}
        <Row label="Result">
          <ResultBadge resultCode={entry.resultCode} />
        </Row>
      </Section>
      <Notes text={entry.entry.notes} />
      {entry.entry.mainlineTaps.length > 0 && (
        <div>
          <div className="text-xs text-gray-400 mb-1">Taps</div>
          <div className="space-y-1 text-sm text-gray-700">
            {entry.entry.mainlineTaps.map((tap) => (
              <div key={tap.id}>
                {formatAddress(tap.property, tap.building)}
                <span className="text-gray-400">
                  {" "}
                  {tap.lateralId} @ {tap.location}ft
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </DetailFrame>
  );
}

export function LateralInspectionDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"lateralInspection"> }) {
  const branches = entry.entry.branchTaps;
  return (
    <DetailFrame
      title={EntryTypeLabel[entry.entry.entryType]}
      badges={
        <>
          <SystemBadge pipeSystem={entry.pipeSystem} />
          {entry.isContinuation && <ContinuationBadge />}
          {entry.visualOnly && <VisualBadge />}
        </>
      }
      onClose={onClose}
      photos={photos}
    >
      <Section>
        <Row label="Address">{formatAddress(entry.property, entry.building)}</Row>
        <Row label="Lateral">{entry.lateralId}</Row>
        {entry.permissionRequired && (
          <Row label="Permission">
            <span title="The operator had to gain access (locked gate, fenced yard, backyard) to reach the access point.">
              Required
            </span>
          </Row>
        )}
        <Row label="Segment">
          {formatAccessPointById(entry.fromType, entry.fromId)} →{" "}
          {formatAccessPointById(entry.toType, entry.toId)}
        </Row>
        <Row label="Direction">{DirectionLabel[entry.direction]}</Row>
        <Row label="Distance">{`${entry.distance} ft`}</Row>
        {entry.depthFrom != null && <Row label="Depth (from)">{entry.depthFrom}</Row>}
        {entry.depthTo != null && <Row label="Depth (to)">{entry.depthTo}</Row>}
        <Row label="Result">
          <ResultBadge resultCode={entry.resultCode} />
        </Row>
      </Section>
      <Notes text={entry.entry.notes} />
      {branches.length > 0 && (
        <div>
          <div className="text-xs text-gray-400 mb-1">Branches</div>
          <div className="space-y-1 text-sm text-gray-700">
            {branches.map((b) => (
              <div key={b.id}>
                {formatAddress(b.property, b.building)}
                <span className="text-gray-400">
                  {" "}
                  {b.branchId} @ {b.location}ft
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </DetailFrame>
  );
}

export function BranchInspectionDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"branchInspection"> }) {
  const branches = entry.entry.branchTaps;
  return (
    <DetailFrame
      title={EntryTypeLabel[entry.entry.entryType]}
      badges={
        <>
          <SystemBadge pipeSystem={entry.pipeSystem} />
          {entry.isContinuation && <ContinuationBadge />}
          {entry.visualOnly && <VisualBadge />}
        </>
      }
      onClose={onClose}
      photos={photos}
    >
      <Section>
        <Row label="Address">{formatAddress(entry.property, entry.building)}</Row>
        <Row label="Lateral / Branch">
          {entry.lateralId} / {entry.branchId}
        </Row>
        {entry.permissionRequired && (
          <Row label="Permission">
            <span title="The operator had to gain access (locked gate, fenced yard, backyard) to reach the access point.">
              Required
            </span>
          </Row>
        )}
        <Row label="Segment">
          {formatAccessPointById(entry.fromType, entry.fromId)} →{" "}
          {formatAccessPointById(entry.toType, entry.toId)}
        </Row>
        <Row label="Direction">{DirectionLabel[entry.direction]}</Row>
        <Row label="Distance">{`${entry.distance} ft`}</Row>
        {entry.depthFrom != null && <Row label="Depth (from)">{entry.depthFrom}</Row>}
        {entry.depthTo != null && <Row label="Depth (to)">{entry.depthTo}</Row>}
        <Row label="Result">
          <ResultBadge resultCode={entry.resultCode} />
        </Row>
      </Section>
      <Notes text={entry.entry.notes} />
      {branches.length > 0 && (
        <div>
          <div className="text-xs text-gray-400 mb-1">Sub-branches</div>
          <div className="space-y-1 text-sm text-gray-700">
            {branches.map((b) => (
              <div key={b.id}>
                {formatAddress(b.property, b.building)}
                <span className="text-gray-400">
                  {" "}
                  {b.branchId} @ {b.location}ft
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </DetailFrame>
  );
}

export function CustomerAccessDetail({
  entry,
  timeZone,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"customerAccess">; timeZone: string }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Time">{formatInstantTimeLabel(entry.attemptedAt, timeZone)}</Row>
        <Row label="Outcome">{AccessOutcomeLabel[entry.outcome]}</Row>
        {entry.outcome === AccessOutcome.scheduled && (
          <>
            {entry.scheduledReturn && (
              <Row label="Return">
                {new Date(entry.scheduledReturn).toLocaleString("en-US", {
                  timeZone,
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </Row>
            )}
            {entry.contactName && <Row label="Contact">{entry.contactName}</Row>}
            {entry.contactPhone && <Row label="Phone">{entry.contactPhone}</Row>}
          </>
        )}
        {entry.entry.notes && <Row label="Notes">{entry.entry.notes}</Row>}
      </Section>
    </DetailFrame>
  );
}

export function MainlineJettingRequestDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"mainlineJettingRequest"> }) {
  return (
    <DetailFrame
      title={EntryTypeLabel[entry.entry.entryType]}
      badges={<SystemBadge pipeSystem={entry.pipeSystem} />}
      onClose={onClose}
      photos={photos}
    >
      <Section>
        <Row label="Segment">
          {formatAccessPointById(entry.fromType, entry.fromId)} →{" "}
          {formatAccessPointById(entry.toType, entry.toId)}
        </Row>
        <Row label="Reason">{entry.reason}</Row>
        {(entry.dewatering || entry.plugRequired) && (
          <Row label="Flags">
            <span className="flex gap-2">
              {entry.dewatering && <Badge label="Dewatering" style="bg-amber-100 text-amber-700" />}
              {entry.plugRequired && (
                <Badge label="Plug Required" style="bg-amber-100 text-amber-700" />
              )}
            </span>
          </Row>
        )}
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function LateralJettingRequestDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"lateralJettingRequest"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral">{entry.lateralId}</Row>
        <Row label="Segment">
          {formatAccessPointById(entry.fromType, entry.fromId)} →{" "}
          {formatAccessPointById(entry.toType, entry.toId)}
        </Row>
        <Row label="Reason">{entry.reason}</Row>
        {(entry.dewatering || entry.plugRequired) && (
          <Row label="Flags">
            <span className="flex gap-2">
              {entry.dewatering && <Badge label="Dewatering" style="bg-amber-100 text-amber-700" />}
              {entry.plugRequired && (
                <Badge label="Plug Required" style="bg-amber-100 text-amber-700" />
              )}
            </span>
          </Row>
        )}
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function BranchJettingRequestDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"branchJettingRequest"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral / Branch">
          {entry.lateralId} / {entry.branchId}
        </Row>
        <Row label="Segment">
          {formatAccessPointById(entry.fromType, entry.fromId)} →{" "}
          {formatAccessPointById(entry.toType, entry.toId)}
        </Row>
        <Row label="Reason">{entry.reason}</Row>
        {(entry.dewatering || entry.plugRequired) && (
          <Row label="Flags">
            <span className="flex gap-2">
              {entry.dewatering && <Badge label="Dewatering" style="bg-amber-100 text-amber-700" />}
              {entry.plugRequired && (
                <Badge label="Plug Required" style="bg-amber-100 text-amber-700" />
              )}
            </span>
          </Row>
        )}
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

/** Optional jetting run parameters — rendered only when the operator
 *  recorded them. Shared by the three jetting resolution details. */
function JettingParamsRows({
  pressurePsi,
  flowGpm,
  nozzleHead,
}: {
  pressurePsi: number | null;
  flowGpm: number | null;
  nozzleHead: NozzleHead | null;
}) {
  if (pressurePsi == null && flowGpm == null && nozzleHead == null) return null;
  return (
    <Row label="Parameters">
      <span className="flex gap-2 flex-wrap">
        {pressurePsi != null && (
          <Badge label={`${pressurePsi} PSI`} style="bg-gray-100 text-gray-700" />
        )}
        {flowGpm != null && <Badge label={`${flowGpm} GPM`} style="bg-gray-100 text-gray-700" />}
        {nozzleHead != null && (
          <Badge label={NozzleHeadLabel[nozzleHead]} style="bg-gray-100 text-gray-700" />
        )}
      </span>
    </Row>
  );
}

export function MainlineJettingDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"mainlineJetting"> }) {
  return (
    <DetailFrame
      title={EntryTypeLabel[entry.entry.entryType]}
      badges={<SystemBadge pipeSystem={entry.pipeSystem} />}
      onClose={onClose}
      photos={photos}
    >
      <Section>
        <Row label="Segment">
          {formatAccessPointById(entry.fromType, entry.fromId)} →{" "}
          {formatAccessPointById(entry.toType, entry.toId)}
        </Row>
        <Row label="Passes">{entry.passes}</Row>
        {entry.plugUsed && (
          <Row label="Flags">
            <span className="flex gap-2">
              <Badge label="Plug Used" style="bg-amber-100 text-amber-700" />
            </span>
          </Row>
        )}
        <Row label="Result">
          <ActionResultBadge resultCode={entry.resultCode} />
        </Row>
        <JettingParamsRows
          pressurePsi={entry.pressurePsi}
          flowGpm={entry.flowGpm}
          nozzleHead={entry.nozzleHead}
        />
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function LateralJettingDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"lateralJetting"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral">{entry.lateralId}</Row>
        <Row label="Passes">{entry.passes}</Row>
        {entry.plugUsed && (
          <Row label="Flags">
            <span className="flex gap-2">
              <Badge label="Plug Used" style="bg-amber-100 text-amber-700" />
            </span>
          </Row>
        )}
        <Row label="Result">
          <ActionResultBadge resultCode={entry.resultCode} />
        </Row>
        <JettingParamsRows
          pressurePsi={entry.pressurePsi}
          flowGpm={entry.flowGpm}
          nozzleHead={entry.nozzleHead}
        />
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function BranchJettingDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"branchJetting"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral / Branch">
          {entry.lateralId} / {entry.branchId}
        </Row>
        <Row label="Passes">{entry.passes}</Row>
        {entry.plugUsed && (
          <Row label="Flags">
            <span className="flex gap-2">
              <Badge label="Plug Used" style="bg-amber-100 text-amber-700" />
            </span>
          </Row>
        )}
        <Row label="Result">
          <ActionResultBadge resultCode={entry.resultCode} />
        </Row>
        <JettingParamsRows
          pressurePsi={entry.pressurePsi}
          flowGpm={entry.flowGpm}
          nozzleHead={entry.nozzleHead}
        />
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function LateralCleaningDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"lateralCleaning"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral">{entry.lateralId}</Row>
        <Row label="Method">{CleaningMethodLabel[entry.cleaningMethod]}</Row>
        <Row label="Result">
          <ActionResultBadge resultCode={entry.resultCode} />
        </Row>
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function BranchCleaningDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"branchCleaning"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral / Branch">
          {entry.lateralId} / {entry.branchId}
        </Row>
        <Row label="Method">{CleaningMethodLabel[entry.cleaningMethod]}</Row>
        <Row label="Result">
          <ActionResultBadge resultCode={entry.resultCode} />
        </Row>
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function LateralCleanoutRequestDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"lateralCleanoutRequest"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral">{entry.lateralId}</Row>
        <Row label="Depth">{`${entry.lateralDepth} in`}</Row>
        <Row label="Surface">{SurfaceTypeLabel[entry.surfaceType]}</Row>
      </Section>
      <Notes text={entry.reason} />
    </DetailFrame>
  );
}

export function BranchCleanoutRequestDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"branchCleanoutRequest"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral / Branch">
          {entry.lateralId} / {entry.branchId}
        </Row>
        <Row label="Depth">{`${entry.lateralDepth} in`}</Row>
        <Row label="Surface">{SurfaceTypeLabel[entry.surfaceType]}</Row>
      </Section>
      <Notes text={entry.reason} />
    </DetailFrame>
  );
}

export function LateralCleanoutInstallDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"lateralCleanoutInstall"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral">{entry.lateralId}</Row>
        <Row label="Location">{entry.installLocation}</Row>
        {entry.depth != null && <Row label="Depth">{entry.depth}</Row>}
        <Row label="Materials">{entry.materials}</Row>
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function BranchCleanoutInstallDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"branchCleanoutInstall"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
        <Row label="Lateral / Branch">
          {entry.lateralId} / {entry.branchId}
        </Row>
        <Row label="Location">{entry.installLocation}</Row>
        {entry.depth != null && <Row label="Depth">{entry.depth}</Row>}
        <Row label="Materials">{entry.materials}</Row>
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function TrafficControlRequestDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"trafficControlRequest"> }) {
  return (
    <DetailFrame
      title={EntryTypeLabel[entry.entry.entryType]}
      badges={<SystemBadge pipeSystem={entry.pipeSystem} />}
      onClose={onClose}
      photos={photos}
    >
      <Section>
        <Row label="Access Point">{formatAccessPointById(entry.accessType, entry.accessId)}</Row>
        <Row label="Reason">{entry.reason}</Row>
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function RepairRequestDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"repairRequest"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Equipment">{entry.equipmentAffected}</Row>
        <Row label="Description">{entry.description}</Row>
      </Section>
      <Notes text={entry.entry.notes} />
    </DetailFrame>
  );
}

export function NoteDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"note"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <div className="text-sm text-gray-700 whitespace-pre-line">{entry.text}</div>
    </DetailFrame>
  );
}

export function AddressNoteDetail({
  entry,
  onClose,
  photos,
}: PerKindBaseProps & { entry: LoadedEntryByKind<"addressNote"> }) {
  return (
    <DetailFrame title={EntryTypeLabel[entry.entry.entryType]} onClose={onClose} photos={photos}>
      <Section>
        <Row label="Address">{formatAddress(entry.property, null)}</Row>
      </Section>
      <div className="text-sm text-gray-700 whitespace-pre-line">{entry.text}</div>
    </DetailFrame>
  );
}
