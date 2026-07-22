"use client";

/**
 * Shared primitives for the per-kind entry modules — type aliases
 * (UiNumber, UiAddress), generic input components (TextField,
 * NotesField), domain pickers (SystemPicker, DirectionPicker,
 * ResultCodePicker, ...), tap-list components, AP-suggestion hooks,
 * AP-type filter helpers, and validation primitives (FormError,
 * requirePropertyId, requireNumber, optionalNumber). Anything used
 * by ≥2 per-kind modules lives here.
 *
 * Mirrors the server-side twin at src/lib/submissions/entries/shared.ts.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md § "What stays in the
 *     orchestrator" (the explicit list of cross-kind primitives that
 *     belong in this file)
 *   - docs/entry/entry-form.md § "Form state contract" (the UiNumber /
 *     UiAddress wrappers + serializer contract)
 *   - docs/entry/entry-form.md § "Shared sub-shapes" (AddressInput,
 *     building model)
 *   - docs/entry/entry-form.md § "Access points — `(typeId, id)` pair"
 *     (the AP suggestion behavior consumed by the inspection modules)
 */

import { useState } from "react";
import { z } from "zod";
import {
  type Control,
  useController,
  useFieldArray,
  useFormContext,
  useWatch,
} from "react-hook-form";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { AddressInput, type AddressSelection } from "@/components/ui/address-input";
import {
  AccessPointType,
  AccessPointTypeMeta,
  ActionResultLabel,
  BranchTapObligationLevel,
  CleaningMethod,
  CleaningMethodLabel,
  Direction,
  NozzleHead,
  NozzleHeadLabel,
  PipeSystem,
  PipeType,
  ResultCode,
  SurfaceType,
  SurfaceTypeLabel,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import { cn } from "@/lib/utils";
import { useProjectPropertyCache } from "@/lib/properties/project-property-cache";
import { useAccessPointIds } from "../use-access-point-ids";
import { usePipeIds } from "../use-pipe-ids";
import type { SiblingAccessPointId } from "../submission-helpers";

// ============================================================================
// Type aliases
// ============================================================================

export type UiNumber = number | "";

/** Form-state address — just the resolved `propertyId`. Display
 *  fields (house number, street, place id, coords) are read on demand from
 *  the project-property cache via `useProjectPropertyCache().byId(propertyId)`;
 *  the form no longer carries a snapshot. `propertyId` is null between picker
 *  open and resolution; the form blocks submit until it's a real id (the wire
 *  has been propertyId-only since 3c, commit febc9fd0). Resolution is eager
 *  (at pick) because the form's live ID/access-point suggestions scope by
 *  `propertyId` mid-edit (see `usePipeIds`). */
export type UiAddress = { propertyId: number | null };

/** Mainline tap in the form — `location` is a UiNumber (may be ""
 *  while the operator is typing). `building` is the destination
 *  building qualifier and lives on the MainlineTap row, sibling of
 *  address. */
export interface UiMainlineTap {
  address: UiAddress;
  building: string | null;
  lateralId: string;
  location: UiNumber;
  obligationLevel: TapObligationLevel;
}

/** Branch tap in the form — `location` is a UiNumber. `building` is
 *  the destination building qualifier (lives on the BranchTap row).
 *  `branchObligationLevel` lets the operator flag a discovered branch
 *  as out-of-scope (NotRequested) so the full-trace check doesn't
 *  demand an inspection — see
 *  addresses-topology-completeness.md § "Branch tap obligation". */
export interface UiBranchTap {
  address: UiAddress;
  building: string | null;
  branchId: string;
  location: UiNumber;
  branchObligationLevel: BranchTapObligationLevel;
}

export const EMPTY_ADDRESS: UiAddress = { propertyId: null };

// ============================================================================
// Validation primitives
// ============================================================================

export class FormError extends Error {}

export function requireNumber(v: UiNumber, field: string): number {
  if (v === "" || Number.isNaN(v)) {
    throw new FormError(`${field} is required`);
  }
  return v;
}

export function optionalNumber(v: UiNumber): number | null {
  if (v === "" || Number.isNaN(v)) return null;
  return v;
}

export function requirePropertyId(addr: UiAddress): number {
  if (addr.propertyId == null) {
    throw new FormError("Address required");
  }
  return addr.propertyId;
}

// ============================================================================
// Form-state zod helpers
// ============================================================================
//
// Each per-kind `<Kind>FormSchema` validates operator-facing form state
// (UiNumber, UiAddress, enum-or-null) AND transforms it to the wire
// `<Type>Input`. One schema is therefore the single source for the form
// type (`z.input`), its validation (zodResolver → per-field errors), and
// the form→wire serialization (`z.output`). These helpers express the
// recurring operator-facing field shapes; the error each raises lands on
// its own field path so the matching input renders it.

/** UiNumber (number | "") → required number. Empty / NaN raises
 *  "{field} is required" on this field. */
export function uiNumberRequired(field: string) {
  return z
    .union([z.number(), z.literal("")])
    .superRefine((v, ctx) => {
      if (v === "" || Number.isNaN(v)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${field} is required` });
      }
    })
    .transform((v) => v as number);
}

/** UiNumber → optional number. Empty / NaN → null. */
export function uiNumberOptional() {
  return z
    .union([z.number(), z.literal("")])
    .transform((v) => (v === "" || Number.isNaN(v) ? null : v));
}

/** UiAddress ({ propertyId: number | null }) → required propertyId.
 *  Null raises "Address required" on the address field. */
export function uiAddressRequired() {
  return z
    .object({ propertyId: z.number().nullable() })
    .superRefine((a, ctx) => {
      if (a.propertyId === null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Address required" });
      }
    })
    .transform((a) => a.propertyId as number);
}

/** `<Enum> | null` → required enum. Null raises `message` on this field. */
export function enumRequired<T extends Record<string, string>>(values: T, message: string) {
  return z
    .nativeEnum(values)
    .nullable()
    .superRefine((v, ctx) => {
      if (v === null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message });
      }
    })
    .transform((v) => v as Exclude<typeof v, null>);
}

// ============================================================================
// Address shape helpers
// ============================================================================

export function applyAddressSelection(addr: AddressSelection): UiAddress {
  return { propertyId: addr.propertyId };
}

/** Typed-child `property` → form-state address (propertyId-only). The
 *  display fields the form used to snapshot here now come from the
 *  project-property cache at render. Takes the property row but reads only its
 *  id — callers still pass `entry.property` unchanged. */
export function propertyToAddress(property: { id: number }): UiAddress {
  return { propertyId: property.id };
}

// ============================================================================
// Tap list components
// ============================================================================

const OBLIGATION_OPTIONS: { id: TapObligationLevel; label: string }[] = [
  { id: TapObligationLevel.full, label: "Full" },
  { id: TapObligationLevel.pl, label: "PL" },
  { id: TapObligationLevel.nr, label: "NR" },
];

/** Branch-tap obligation options. Separate id space from mainline
 *  taps (BranchTapObligationLevel ≠ TapObligationLevel; see migration
 *  20260421224932 for rationale). NR = NotRequested = out-of-scope. */
const BRANCH_OBLIGATION_OPTIONS = [
  { id: BranchTapObligationLevel.requested, label: "Req" },
  { id: BranchTapObligationLevel.not_requested, label: "NR" },
] as const;

function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * sinLng * sinLng;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function getDistanceWarning(
  point: { latitude: number; longitude: number },
  siblings: { latitude: number; longitude: number }[],
): "far" | "very_far" | null {
  const valid = siblings.filter((t) => t.latitude !== 0 || t.longitude !== 0);
  if (valid.length === 0 || (point.latitude === 0 && point.longitude === 0)) return null;
  const nearest = Math.min(
    ...valid.map((t) =>
      haversineM(
        { lat: point.latitude, lng: point.longitude },
        { lat: t.latitude, lng: t.longitude },
      ),
    ),
  );
  if (nearest > 300) return "very_far";
  if (nearest > 150) return "far";
  return null;
}

/** One registered mainline-tap row. Lives in its own component because
 *  each row calls field hooks — illegal inside the parent's `.map`. */
function MainlineTapRow({
  index,
  control,
  maxDistance,
  projectId,
  projectLocation,
  siblingCoords,
  onPickAddress,
  onRemove,
}: {
  index: number;
  control: Control<{ taps: UiMainlineTap[] }>;
  maxDistance: number | null;
  projectId: number;
  projectLocation?: { lat: number; lng: number } | null;
  siblingCoords: { latitude: number; longitude: number }[];
  onPickAddress: (addr: AddressSelection) => void;
  onRemove: () => void;
}) {
  const cache = useProjectPropertyCache();
  const address = useController({ control, name: `taps.${index}.address` as const });
  const building = useController({ control, name: `taps.${index}.building` as const });
  const lateralId = useController({ control, name: `taps.${index}.lateralId` as const });
  const location = useController({ control, name: `taps.${index}.location` as const });
  const obligationLevel = useController({
    control,
    name: `taps.${index}.obligationLevel` as const,
  });
  const tapProp = cache.byId(address.field.value.propertyId);
  const distWarning = getDistanceWarning(
    { latitude: tapProp?.latitude ?? 0, longitude: tapProp?.longitude ?? 0 },
    siblingCoords,
  );
  return (
    <div className="rounded border border-gray-200 p-2 space-y-1.5">
      <AddressInput
        projectId={projectId}
        propertyId={address.field.value.propertyId}
        houseNumber={tapProp?.houseNumber ?? ""}
        streetName={tapProp?.streetName ?? ""}
        building={building.field.value}
        placeId={tapProp?.placeId ?? null}
        latitude={tapProp?.latitude ?? null}
        longitude={tapProp?.longitude ?? null}
        onSelect={onPickAddress}
        required
        compact
        placeholder="Address *"
        projectLocation={projectLocation}
      />
      {distWarning && (
        <p className={`text-xs ${distWarning === "very_far" ? "text-red-600" : "text-amber-600"}`}>
          {distWarning === "very_far"
            ? "This address is very far from other taps — likely incorrect"
            : "This address seems far from other taps — double check"}
        </p>
      )}
      <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center">
        <input
          placeholder="ID"
          value={lateralId.field.value}
          onChange={(e) => lateralId.field.onChange(e.target.value)}
          required
          className="w-12 px-2 py-1.5 border border-gray-300 rounded text-sm text-center"
        />
        <span className="text-xs text-gray-500">@</span>
        <input
          placeholder="ft"
          value={location.field.value === "" ? "" : String(location.field.value)}
          onChange={(e) =>
            location.field.onChange(e.target.value === "" ? "" : Number(e.target.value))
          }
          required
          type="number"
          step="any"
          min="0"
          inputMode="decimal"
          max={maxDistance ?? undefined}
          className="w-20 px-2 py-1.5 border border-gray-300 rounded text-sm text-center"
        />
        <span className="text-xs text-gray-500">ft</span>
        <select
          value={obligationLevel.field.value}
          onChange={(e) => obligationLevel.field.onChange(e.target.value)}
          className={cn(
            "px-1.5 py-1.5 border border-gray-300 rounded text-xs",
            obligationLevel.field.value === TapObligationLevel.nr && "text-gray-400",
            obligationLevel.field.value === TapObligationLevel.pl && "text-amber-600",
          )}
          title="Obligation level"
        >
          {OBLIGATION_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove tap"
          title="Remove tap"
          className="p-1.5 text-gray-400 hover:text-red-600 ml-auto"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <FieldError
        error={
          address.fieldState.error?.message ??
          lateralId.fieldState.error?.message ??
          location.fieldState.error?.message
        }
      />
    </div>
  );
}

export function MainlineTapList({
  maxDistance,
  projectId,
  projectLocation,
}: {
  maxDistance: number | null;
  projectId: number;
  projectLocation?: { lat: number; lng: number } | null;
}) {
  const cache = useProjectPropertyCache();
  const { control, getValues, setValue } = useFormContext<{ taps: UiMainlineTap[] }>();
  const { fields, append, remove } = useFieldArray({ control, name: "taps" });
  const liveTaps = useWatch({ control, name: "taps", defaultValue: [] });

  // Picking an address recomputes lateralId from how many earlier taps
  // share this Property (propertyId compare — no case-folded string keys).
  const handlePickAddress = (index: number, addr: AddressSelection) => {
    const taps = getValues("taps");
    const sameAddrCount =
      addr.propertyId == null
        ? 0
        : taps.slice(0, index).filter((t) => t.address.propertyId === addr.propertyId).length;
    setValue(`taps.${index}.address`, applyAddressSelection(addr));
    setValue(`taps.${index}.building`, addr.building);
    setValue(`taps.${index}.lateralId`, `L${sameAddrCount + 1}`);
  };

  return (
    <div className="space-y-2">
      {fields.length > 0 && <label className="text-sm font-medium text-gray-700">Taps</label>}
      {fields.map((field, idx) => {
        const siblingCoords = liveTaps
          .filter((_, i) => i !== idx)
          .map((t) => {
            const p = cache.byId(t.address.propertyId);
            return { latitude: p?.latitude ?? 0, longitude: p?.longitude ?? 0 };
          });
        return (
          <MainlineTapRow
            key={field.id}
            index={idx}
            control={control}
            maxDistance={maxDistance}
            projectId={projectId}
            projectLocation={projectLocation}
            siblingCoords={siblingCoords}
            onPickAddress={(addr) => handlePickAddress(idx, addr)}
            onRemove={() => remove(idx)}
          />
        );
      })}
      <button
        type="button"
        onClick={() =>
          append({
            address: { ...EMPTY_ADDRESS },
            building: null,
            lateralId: "L1",
            location: "",
            obligationLevel: TapObligationLevel.full,
          })
        }
        className="inline-flex items-center gap-1 text-xs text-[#1e3a5f] hover:underline"
      >
        <Plus className="h-3 w-3" /> Add Tap
      </button>
    </div>
  );
}

/** One registered branch-tap row — own component so it can call field
 *  hooks (illegal inside the parent's `.map`). */
function BranchTapRow({
  index,
  control,
  maxDistance,
  projectId,
  projectLocation,
  siblingCoords,
  onRemove,
}: {
  index: number;
  control: Control<{ branches: UiBranchTap[] }>;
  maxDistance: number | null;
  projectId: number;
  projectLocation?: { lat: number; lng: number } | null;
  siblingCoords: { latitude: number; longitude: number }[];
  onRemove: () => void;
}) {
  const cache = useProjectPropertyCache();
  const address = useController({ control, name: `branches.${index}.address` as const });
  const building = useController({ control, name: `branches.${index}.building` as const });
  const branchId = useController({ control, name: `branches.${index}.branchId` as const });
  const location = useController({ control, name: `branches.${index}.location` as const });
  const branchObligationLevel = useController({
    control,
    name: `branches.${index}.branchObligationLevel` as const,
  });
  const branchProp = cache.byId(address.field.value.propertyId);
  const distWarning = getDistanceWarning(
    { latitude: branchProp?.latitude ?? 0, longitude: branchProp?.longitude ?? 0 },
    siblingCoords,
  );
  return (
    <div className="rounded border border-gray-200 p-2 space-y-1.5">
      <AddressInput
        projectId={projectId}
        propertyId={address.field.value.propertyId}
        houseNumber={branchProp?.houseNumber ?? ""}
        streetName={branchProp?.streetName ?? ""}
        building={building.field.value}
        placeId={branchProp?.placeId ?? null}
        latitude={branchProp?.latitude ?? null}
        longitude={branchProp?.longitude ?? null}
        onSelect={(addr) => {
          address.field.onChange(applyAddressSelection(addr));
          building.field.onChange(addr.building);
        }}
        compact
        placeholder="Address"
        projectLocation={projectLocation}
      />
      {distWarning && (
        <p className={`text-xs ${distWarning === "very_far" ? "text-red-600" : "text-amber-600"}`}>
          {distWarning === "very_far"
            ? "This address is very far from other branches — likely incorrect"
            : "This address seems far from other branches — double check"}
        </p>
      )}
      <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center">
        <input
          value={branchId.field.value}
          onChange={(e) => branchId.field.onChange(e.target.value)}
          required
          className="w-12 px-2 py-1.5 border border-gray-300 rounded text-sm text-center font-medium"
        />
        <span className="text-xs text-gray-500">@</span>
        <input
          placeholder="ft"
          value={location.field.value === "" ? "" : String(location.field.value)}
          onChange={(e) =>
            location.field.onChange(e.target.value === "" ? "" : Number(e.target.value))
          }
          required
          type="number"
          step="any"
          min="0"
          inputMode="decimal"
          max={maxDistance ?? undefined}
          className="w-20 px-2 py-1.5 border border-gray-300 rounded text-sm text-center"
        />
        <span className="text-xs text-gray-500">ft</span>
        <select
          value={branchObligationLevel.field.value}
          onChange={(e) => branchObligationLevel.field.onChange(e.target.value)}
          className={cn(
            "px-1.5 py-1.5 border border-gray-300 rounded text-xs",
            branchObligationLevel.field.value === BranchTapObligationLevel.not_requested &&
              "text-gray-400",
          )}
          title="Obligation level"
        >
          {BRANCH_OBLIGATION_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove branch"
          title="Remove branch"
          className="p-1 text-gray-400 hover:text-red-600 ml-auto"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <FieldError
        error={
          address.fieldState.error?.message ??
          branchId.fieldState.error?.message ??
          location.fieldState.error?.message
        }
      />
    </div>
  );
}

export function BranchTapList({
  maxDistance,
  parentAddress,
  parentBuilding,
  projectId,
  projectLocation,
}: {
  maxDistance: number | null;
  parentAddress: UiAddress;
  parentBuilding: string | null;
  projectId: number;
  projectLocation?: { lat: number; lng: number } | null;
}) {
  const cache = useProjectPropertyCache();
  const { control } = useFormContext<{ branches: UiBranchTap[] }>();
  const { fields, append, remove } = useFieldArray({ control, name: "branches" });
  const liveBranches = useWatch({ control, name: "branches", defaultValue: [] });

  return (
    <div className="space-y-2">
      {fields.length > 0 && <label className="text-sm font-medium text-gray-700">Branches</label>}
      {fields.map((field, idx) => {
        const siblingCoords = liveBranches
          .filter((_, i) => i !== idx)
          .map((b) => {
            const p = cache.byId(b.address.propertyId);
            return { latitude: p?.latitude ?? 0, longitude: p?.longitude ?? 0 };
          });
        return (
          <BranchTapRow
            key={field.id}
            index={idx}
            control={control}
            maxDistance={maxDistance}
            projectId={projectId}
            projectLocation={projectLocation}
            siblingCoords={siblingCoords}
            onRemove={() => remove(idx)}
          />
        );
      })}
      <button
        type="button"
        onClick={() =>
          append({
            address: { ...parentAddress },
            building: parentBuilding,
            branchId: `B${fields.length + 1}`,
            location: "",
            branchObligationLevel: BranchTapObligationLevel.requested,
          })
        }
        className="inline-flex items-center gap-1 text-xs text-[#1e3a5f] hover:underline"
      >
        <Plus className="h-3 w-3" /> Add Branch
      </button>
    </div>
  );
}

// ============================================================================
// Generic input primitives
// ============================================================================

/** Per-field validation message. Renders nothing when `error` is
 *  undefined, so every existing call site is unaffected. Consumers feed
 *  this from zodResolver's per-field errors. */
export function FieldError({ error }: { error?: string }) {
  if (!error) return null;
  return <p className="mt-1 text-xs text-red-600">{error}</p>;
}

export function TextField({
  label,
  value,
  onChange,
  required,
  placeholder,
  type = "text",
  suffix,
  step,
  min,
  inputMode,
  error,
}: {
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  required?: boolean;
  placeholder?: string;
  type?: string;
  suffix?: string;
  step?: string;
  min?: string;
  inputMode?: "decimal" | "numeric" | "text";
  error?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <div className={suffix ? "relative" : undefined}>
        <input
          type={type}
          step={step ?? (type === "number" ? "any" : undefined)}
          min={min ?? (type === "number" ? "0" : undefined)}
          inputMode={inputMode ?? (type === "number" ? "decimal" : undefined)}
          onWheel={type === "number" ? (e) => (e.target as HTMLInputElement).blur() : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          required={required}
          className={`w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]${suffix ? " pr-10" : ""}`}
        />
        {suffix && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">
            {suffix}
          </span>
        )}
      </div>
      <FieldError error={error} />
    </div>
  );
}

export function NotesField({
  value,
  onChange,
  placeholder,
  required,
  rows = 2,
  error,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  placeholder?: string;
  required?: boolean;
  rows?: number;
  error?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Notes {required && <span className="text-red-500">*</span>}
      </label>
      <textarea
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
        required={required}
        placeholder={placeholder ?? "Optional notes..."}
        rows={rows}
        className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
      />
      <FieldError error={error} />
    </div>
  );
}

// ============================================================================
// Domain pickers
// ============================================================================

export function SystemPicker({
  value,
  onChange,
  error,
}: {
  value: PipeSystem;
  onChange: (v: PipeSystem) => void;
  error?: string;
}) {
  const options: { id: PipeSystem; label: string; activeClass: string }[] = [
    { id: PipeSystem.sewer, label: "sewer", activeClass: "bg-emerald-600 text-white" },
    { id: PipeSystem.storm, label: "storm", activeClass: "bg-sky-600 text-white" },
  ];
  return (
    <>
      <div className="flex rounded-md border border-gray-300 overflow-hidden w-fit">
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`px-4 py-1.5 text-sm font-medium transition-colors capitalize ${
              value === opt.id ? opt.activeClass : "bg-white text-gray-500 hover:bg-gray-50"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <FieldError error={error} />
    </>
  );
}

export function DirectionPicker({
  value,
  onChange,
  error,
}: {
  value: Direction;
  onChange: (v: Direction) => void;
  error?: string;
}) {
  const options: { id: Direction; label: string }[] = [
    { id: Direction.upstream, label: "upstream" },
    { id: Direction.downstream, label: "downstream" },
  ];
  return (
    <>
      <div className="flex rounded-md border border-gray-300 overflow-hidden w-fit">
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`px-4 py-1.5 text-sm font-medium transition-colors capitalize ${
              value === opt.id
                ? "bg-gray-800 text-white"
                : "bg-white text-gray-500 hover:bg-gray-50"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <FieldError error={error} />
    </>
  );
}

/** Inspection mode pill — picks between Camera (default) and Visual.
 *  Visual mode = no crawler / push camera was run; distance still
 *  measured (walk wheel), result + access points are operator
 *  judgment. See docs/entry/visual-inspection-mode.md. Sits at the
 *  header of mainline/lateral/branch inspection forms. */
export function InspectionModePicker({
  value,
  onChange,
  error,
}: {
  /** `true` = visual mode; `false` = camera (crawler / push camera). */
  value: boolean;
  onChange: (v: boolean) => void;
  error?: string;
}) {
  const options: { id: boolean; label: string; activeClass: string }[] = [
    { id: false, label: "Camera", activeClass: "bg-gray-800 text-white" },
    { id: true, label: "Visual", activeClass: "bg-amber-600 text-white" },
  ];
  return (
    <>
      <div
        className="flex rounded-md border border-gray-300 overflow-hidden w-fit"
        role="group"
        aria-label="Inspection mode"
      >
        {options.map((opt) => (
          <button
            key={String(opt.id)}
            type="button"
            onClick={() => onChange(opt.id)}
            aria-pressed={value === opt.id}
            className={`px-4 py-1.5 text-sm font-medium transition-colors ${
              value === opt.id ? opt.activeClass : "bg-white text-gray-500 hover:bg-gray-50"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <FieldError error={error} />
    </>
  );
}

export function ContinuationToggle({
  value,
  onChange,
  error,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  error?: string;
}) {
  return (
    <>
      <button
        type="button"
        onClick={() => onChange(!value)}
        aria-pressed={value}
        className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border rounded-md transition-colors w-fit ${
          value
            ? "bg-blue-50 text-blue-700 border-blue-300"
            : "bg-white text-gray-500 border-gray-300 hover:bg-gray-50"
        }`}
      >
        <span
          className={`inline-flex items-center justify-center w-4 h-4 rounded border ${value ? "bg-blue-600 border-blue-600 text-white" : "bg-white border-gray-400"}`}
        >
          {value && <span className="text-[10px] font-bold leading-none">✓</span>}
        </span>
        Continuation
      </button>
      <FieldError error={error} />
    </>
  );
}

/**
 * Permission-required toggle for lateral/branch inspections. Off by
 * default — open access is the implied baseline; the operator only flags
 * the exception (locked gate, fenced yard, backyard). Roof inspections
 * use the `RV` access-point type, not this toggle, and imply permission
 * at query time.
 */
export function PermissionToggle({
  value,
  onChange,
  error,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  error?: string;
}) {
  return (
    <>
      <button
        type="button"
        onClick={() => onChange(!value)}
        aria-pressed={value}
        className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border rounded-md transition-colors w-fit ${
          value
            ? "bg-violet-50 text-violet-700 border-violet-300"
            : "bg-white text-gray-500 border-gray-300 hover:bg-gray-50"
        }`}
      >
        <span
          className={`inline-flex items-center justify-center w-4 h-4 rounded border ${value ? "bg-violet-600 border-violet-600 text-white" : "bg-white border-gray-400"}`}
        >
          {value && <span className="text-[10px] font-bold leading-none">✓</span>}
        </span>
        Permission required
      </button>
      <FieldError error={error} />
    </>
  );
}

export function ResultCodePicker({
  value,
  onChange,
  error,
}: {
  value: ResultCode | null;
  onChange: (v: ResultCode) => void;
  error?: string;
}) {
  const options: {
    id: ResultCode;
    icon: string;
    label: string;
    activeColor: string;
  }[] = [
    {
      id: ResultCode.success,
      icon: "✓",
      label: "Pass",
      activeColor: "bg-green-100 text-green-700 border-green-300",
    },
    {
      id: ResultCode.questionable,
      icon: "?",
      label: "Review",
      activeColor: "bg-yellow-100 text-yellow-700 border-yellow-300",
    },
    {
      id: ResultCode.unsuccessful,
      icon: "✗",
      label: "Fail",
      activeColor: "bg-red-100 text-red-700 border-red-300",
    },
  ];

  return (
    <>
      <div className="flex rounded-md border border-gray-300 overflow-hidden w-full">
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`flex-1 px-3 py-2 text-sm font-medium transition-colors border-r border-gray-300 last:border-r-0 ${
              value === opt.id ? opt.activeColor : "bg-white text-gray-400 hover:bg-gray-50"
            }`}
          >
            <span className="font-bold mr-1">{opt.icon}</span>
            {opt.label}
          </button>
        ))}
      </div>
      <FieldError error={error} />
    </>
  );
}

export function AdditionalDepthInfo({
  depthFrom,
  depthTo,
  onChange,
  error,
}: {
  depthFrom: UiNumber;
  depthTo: UiNumber;
  onChange: (patch: { depthFrom?: UiNumber; depthTo?: UiNumber }) => void;
  error?: string;
}) {
  const hasValues = depthFrom !== "" || depthTo !== "";
  const [open, setOpen] = useState(hasValues);

  return (
    <div className="border border-gray-200 rounded-md">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 w-full px-3 py-2 text-sm text-gray-500 hover:text-gray-700 transition-colors"
      >
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
        Additional Information
        {hasValues && !open && <span className="text-xs text-gray-400 ml-auto">has values</span>}
      </button>
      {open && (
        <div className="px-3 pb-3 grid grid-cols-2 gap-3">
          <TextField
            label="Depth (from)"
            value={depthFrom === "" ? "" : String(depthFrom)}
            onChange={(v) => onChange({ depthFrom: v === "" ? "" : Number(v) })}
            placeholder="Optional"
            type="number"
          />
          <TextField
            label="Depth (to)"
            value={depthTo === "" ? "" : String(depthTo)}
            onChange={(v) => onChange({ depthTo: v === "" ? "" : Number(v) })}
            placeholder="Optional"
            type="number"
          />
        </div>
      )}
      <FieldError error={error} />
    </div>
  );
}

// ============================================================================
// Address block
// ============================================================================

/** Address + building emit as a single payload. Splitting them across
 *  two callbacks (the prior shape) made every inspection caller fire two
 *  setStates inside one event handler — both spread the same stale `state`
 *  closure, so React's batched apply ran the building update second and
 *  silently clobbered the address that was just set. UX symptom: clicking
 *  a Places suggestion appeared to wipe the address field even after
 *  /properties resolved successfully.
 *
 *  Forms without a `building` field on their state ignore the building
 *  half of the payload — it's just informational for them. */
export type AddressBlockChange = { address: UiAddress; building: string | null };

export function AddressBlock({
  address,
  building,
  onChange,
  required = true,
  projectId,
  projectLocation,
  error,
}: {
  address: UiAddress;
  /** Building qualifier displayed inside the AddressInput. Null when
   *  the form's typed entry has no building column (jetting / cleaning
   *  / cleanout / customer-access / address-note). */
  building: string | null;
  onChange: (next: AddressBlockChange) => void;
  required?: boolean;
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
  error?: string;
}) {
  const resolved = useProjectPropertyCache().byId(address.propertyId);
  return (
    <>
      <AddressInput
        projectId={projectId}
        propertyId={address.propertyId}
        houseNumber={resolved?.houseNumber ?? ""}
        streetName={resolved?.streetName ?? ""}
        building={building}
        placeId={resolved?.placeId ?? null}
        latitude={resolved?.latitude ?? null}
        longitude={resolved?.longitude ?? null}
        onSelect={(addr) =>
          onChange({ address: applyAddressSelection(addr), building: addr.building })
        }
        required={required}
        projectLocation={projectLocation}
      />
      <FieldError error={error} />
    </>
  );
}

// ============================================================================
// AP/ID suggestion hooks
// ============================================================================

export function useApSuggestions({
  projectId,
  type,
  pipeSystem,
  address,
  enabled,
}: {
  projectId: number;
  type: AccessPointType | null;
  pipeSystem?: PipeSystem;
  address?: UiAddress;
  enabled: boolean;
}): string[] {
  const needsId = type ? AccessPointTypeMeta[type].requiresId : false;
  return useAccessPointIds({
    projectId,
    type,
    pipeSystem,
    propertyId: address?.propertyId ?? null,
    enabled: enabled && needsId,
  });
}

export function useLateralBranchSuggestions({
  projectId,
  pipeSystem,
  address,
  enabled,
}: {
  projectId: number;
  pipeSystem?: PipeSystem;
  address?: UiAddress;
  enabled: boolean;
}): { lateralIds: string[]; branchIds: string[] } {
  const propertyId = address?.propertyId ?? null;
  const hasProperty = propertyId != null;
  const lateralIds = usePipeIds({
    projectId,
    pipe: PipeType.lateral,
    pipeSystem,
    propertyId,
    enabled: enabled && hasProperty,
  });
  const branchIds = usePipeIds({
    projectId,
    pipe: PipeType.branch,
    pipeSystem,
    propertyId,
    enabled: enabled && hasProperty,
  });
  return { lateralIds, branchIds };
}

// ============================================================================
// AP-type filter helpers
// ============================================================================

export function filterBySystem(
  types: readonly AccessPointType[],
  pipeSystem: PipeSystem,
): readonly AccessPointType[] {
  return types.filter((t) =>
    pipeSystem === PipeSystem.storm
      ? AccessPointTypeMeta[t].appliesToStorm
      : AccessPointTypeMeta[t].appliesToSewer,
  );
}

export function mergeSiblings({
  apiSuggestions,
  siblings,
  type,
  pipeSystem,
  scopePropertyId,
}: {
  apiSuggestions: string[];
  siblings: SiblingAccessPointId[];
  type: AccessPointType;
  pipeSystem: PipeSystem;
  /** The scope of the consuming form. Mainline-shaped contexts pass
   *  `null` and only see project-scoped (`propertyId: null`) siblings.
   *  Lateral / branch contexts pass their own propertyId and only see
   *  siblings at the same Property — a lateral at one address doesn't
   *  surface IDs from a sibling lateral at a different address. See
   *  docs/entry/access-point-scoping.md "Sibling entry merging". */
  scopePropertyId: number | null;
}): string[] {
  const siblingIds = siblings
    .filter(
      (s) => s.type === type && s.pipeSystem === pipeSystem && s.propertyId === scopePropertyId,
    )
    .map((s) => s.id);
  return [...new Set([...apiSuggestions, ...siblingIds])].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
}

// ============================================================================
// Resolution + cleanout select primitives
// ============================================================================

/** Clean → Maybe → Needs more (the attempt progression). Labels come
 *  from ActionResultLabel so the picker, badges, and docs stay in one
 *  vocabulary. */
const ACTION_RESULT_ORDER: readonly ResultCode[] = [
  ResultCode.success,
  ResultCode.questionable,
  ResultCode.unsuccessful,
];

export function JettingResultSelect({
  value,
  onChange,
  error,
}: {
  value: ResultCode;
  onChange: (v: ResultCode) => void;
  error?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Result <span className="text-red-500">*</span>
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as ResultCode)}
        className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
      >
        {ACTION_RESULT_ORDER.map((code) => (
          <option key={code} value={code}>
            {ActionResultLabel[code]}
          </option>
        ))}
      </select>
      <FieldError error={error} />
    </div>
  );
}

/** Order matters here — drives the <select> render order. Matches the
 *  former sortOrder column on the CleaningMethod lookup table. */
const CLEANING_METHOD_ORDER: readonly CleaningMethod[] = [
  CleaningMethod.bladder,
  CleaningMethod.manual_rodding,
  CleaningMethod.flex_shaft,
  CleaningMethod.powered_rodder,
  CleaningMethod.other,
];

export function CleaningMethodSelect({
  value,
  onChange,
  error,
}: {
  value: CleaningMethod;
  onChange: (v: CleaningMethod) => void;
  error?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Method <span className="text-red-500">*</span>
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as CleaningMethod)}
        className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
      >
        {CLEANING_METHOD_ORDER.map((code) => (
          <option key={code} value={code}>
            {CleaningMethodLabel[code]}
          </option>
        ))}
      </select>
      <FieldError error={error} />
    </div>
  );
}

const NOZZLE_HEAD_ORDER: readonly NozzleHead[] = [
  NozzleHead.flusher,
  NozzleHead.penetrator,
  NozzleHead.chisel,
  NozzleHead.rotary,
  NozzleHead.root_cutter,
  NozzleHead.bottom_cleaner,
];

/** Optional jetting run parameters — PSI, GPM, nozzle head. All optional
 *  (the operator records what they know); blank = not recorded (null). */
export function JettingParamsRow({
  pressurePsi,
  flowGpm,
  nozzleHead,
  onChange,
  error,
}: {
  pressurePsi: UiNumber;
  flowGpm: UiNumber;
  nozzleHead: NozzleHead | null;
  onChange: (p: {
    pressurePsi?: UiNumber;
    flowGpm?: UiNumber;
    nozzleHead?: NozzleHead | null;
  }) => void;
  error?: string;
}) {
  // PSI / GPM are server-validated as integers. Guard against NaN from
  // intermediate input (e.g. a lone "-") so it never lands in state as
  // the literal "NaN"; step="1" + numeric keypad steer toward whole
  // numbers (decimals would be rejected on submit).
  const toUiNumber = (v: string): UiNumber => {
    if (v === "") return "";
    const n = Number(v);
    return Number.isNaN(n) ? "" : n;
  };
  return (
    <>
      <div className="grid grid-cols-3 gap-3">
        <TextField
          label="PSI"
          value={pressurePsi === "" ? "" : String(pressurePsi)}
          onChange={(v) => onChange({ pressurePsi: toUiNumber(v) })}
          type="number"
          step="1"
          inputMode="numeric"
          placeholder="optional"
        />
        <TextField
          label="GPM"
          value={flowGpm === "" ? "" : String(flowGpm)}
          onChange={(v) => onChange({ flowGpm: toUiNumber(v) })}
          type="number"
          step="1"
          inputMode="numeric"
          placeholder="optional"
        />
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Nozzle head</label>
          <select
            value={nozzleHead ?? ""}
            onChange={(e) =>
              onChange({
                nozzleHead: e.target.value === "" ? null : (e.target.value as NozzleHead),
              })
            }
            className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
          >
            <option value="">—</option>
            {NOZZLE_HEAD_ORDER.map((code) => (
              <option key={code} value={code}>
                {NozzleHeadLabel[code]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <FieldError error={error} />
    </>
  );
}

/** Renders a checkbox only for each flag actually passed, so the same row
 *  serves the jetting REQUEST (dewatering + plugRequired — what the job
 *  needs) and the jetting RESOLUTION (plugUsed — what was actually used). */
export function JettingFlagsRow({
  dewatering,
  plugRequired,
  plugUsed,
  onChange,
  error,
}: {
  dewatering?: boolean;
  plugRequired?: boolean;
  plugUsed?: boolean;
  onChange: (p: { dewatering?: boolean; plugRequired?: boolean; plugUsed?: boolean }) => void;
  error?: string;
}) {
  return (
    <>
      <div className="flex items-center gap-4 py-2">
        {dewatering !== undefined && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={dewatering}
              onChange={(e) => onChange({ dewatering: e.target.checked })}
              className="rounded border-gray-300"
            />
            DW
          </label>
        )}
        {plugRequired !== undefined && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={plugRequired}
              onChange={(e) => onChange({ plugRequired: e.target.checked })}
              className="rounded border-gray-300"
            />
            Plug req
          </label>
        )}
        {plugUsed !== undefined && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={plugUsed}
              onChange={(e) => onChange({ plugUsed: e.target.checked })}
              className="rounded border-gray-300"
            />
            Plug used
          </label>
        )}
      </div>
      <FieldError error={error} />
    </>
  );
}

/** Order matters here — drives the <select> render order. Matches the
 *  former sortOrder column on the SurfaceType lookup table. */
const SURFACE_TYPE_ORDER: readonly SurfaceType[] = [
  SurfaceType.dirt,
  SurfaceType.concrete,
  SurfaceType.asphalt,
  SurfaceType.landscaping,
  SurfaceType.other,
];

export function SurfaceTypeSelect({
  value,
  onChange,
  error,
}: {
  value: SurfaceType;
  onChange: (v: SurfaceType) => void;
  error?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Surface at dig location <span className="text-red-500">*</span>
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as SurfaceType)}
        required
        className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
      >
        {SURFACE_TYPE_ORDER.map((code) => (
          <option key={code} value={code}>
            {SurfaceTypeLabel[code]}
          </option>
        ))}
      </select>
      <FieldError error={error} />
    </div>
  );
}
