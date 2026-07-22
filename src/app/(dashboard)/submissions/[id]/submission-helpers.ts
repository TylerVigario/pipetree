import { AccessPointType, Direction, PipeSystem } from "@/lib/enum-metadata";
import type { LoadedEntry } from "@/lib/submissions/entries/load";
import type { EntryFormState, SavedEntryPayload } from "./entry-form";
import { propertyToAddress } from "./entries/shared";

export interface SiblingAccessPointId {
  type: AccessPointType;
  id: string;
  pipeSystem: PipeSystem | null;
  /** Address scope of the sibling. `null` for mainline-shaped entries
   *  (mainline inspections, mainline jettings, traffic control) which
   *  are project-scoped. Set to the source entry's `propertyId` for
   *  address-scoped sources. The form filters this against its own
   *  scope so a lateral inspection at one Property doesn't see a
   *  sibling lateral's IDs from a different Property. */
  propertyId: number | null;
}

/** Apply carryforward rules (docs/entry/carryforward.md) to typed
 *  defaults. Principle: wrong-once trumps right-many.
 *
 *  ONE newest-first walk over prior entries with ONE inline switch;
 *  each case pulls whichever carry sources its kind carries into
 *  local accumulator variables. Stops as soon as every needed source
 *  for the target kind is found. */
export function applyCarryforward(
  defaults: EntryFormState,
  entries: LoadedEntry[],
): EntryFormState {
  if (entries.length === 0) return defaults;

  // Which sources does the target kind care about? (Derived from the
  // per-kind carryforward rules — see docs/entry/carryforward.md.)
  const wantsAddress = "address" in defaults;
  const wantsLateral = "lateralId" in defaults;
  const wantsBranch = "branchId" in defaults;
  const wantsDirection = "direction" in defaults;
  // mainlineInspection + mainline-scoped request/resolution + traffic
  // control carry pipeSystem directly; lateral/branch action
  // variants don't have the field on their form state at all.
  const wantsSystem = "pipeSystem" in defaults;
  // Only the three inspection kinds carry visualOnly — session-sticky
  // per docs/entry/visual-inspection-mode.md § Carryforward.
  const wantsVisualOnly = "visualOnly" in defaults;
  // tc-access carries nothing per spec.
  if (defaults.kind === "trafficControlRequest") return defaults;

  // Accumulators — populated once (by newest entry that carries each
  // source). `null` = not yet seen.
  let carryAddress: ReturnType<typeof propertyToAddress> | null = null;
  let carryLateralId: string | null = null;
  let carryBranchId: string | null = null;
  let carryDirection: Direction | null = null;
  let carrySystem: PipeSystem | null = null;
  let carryVisualOnly: boolean | null = null;

  // Walk newest-first.
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    switch (e.kind) {
      case "mainlineInspection":
        if (wantsSystem && carrySystem === null) carrySystem = e.pipeSystem;
        if (wantsVisualOnly && carryVisualOnly === null) carryVisualOnly = e.visualOnly;
        break;
      // Lateral/branch kinds neither receive NOR provide pipeSystem:
      // their column is pinned to sewer (not operator intent), so
      // sourcing it would flip a storm mainline session back to sewer
      // after any lateral detour — the mirror of the storm-lateral bug.
      case "lateralInspection":
        if (wantsAddress && carryAddress === null) carryAddress = propertyToAddress(e.property);
        if (wantsLateral && carryLateralId === null) carryLateralId = e.lateralId;
        if (wantsDirection && carryDirection === null) carryDirection = e.direction;
        if (wantsVisualOnly && carryVisualOnly === null) carryVisualOnly = e.visualOnly;
        break;
      case "branchInspection":
        if (wantsAddress && carryAddress === null) carryAddress = propertyToAddress(e.property);
        if (wantsLateral && carryLateralId === null) carryLateralId = e.lateralId;
        if (wantsBranch && carryBranchId === null) carryBranchId = e.branchId;
        if (wantsDirection && carryDirection === null) carryDirection = e.direction;
        if (wantsVisualOnly && carryVisualOnly === null) carryVisualOnly = e.visualOnly;
        break;
      case "customerAccess":
        if (wantsAddress && carryAddress === null) carryAddress = propertyToAddress(e.property);
        break;
      case "mainlineJettingRequest":
      case "mainlineJetting":
        if (wantsSystem && carrySystem === null) carrySystem = e.pipeSystem;
        break;
      case "lateralJettingRequest":
      case "lateralJetting":
      case "lateralCleaning":
      case "lateralCleanoutRequest":
      case "lateralCleanoutInstall":
        if (wantsAddress && carryAddress === null) carryAddress = propertyToAddress(e.property);
        if (wantsLateral && carryLateralId === null) carryLateralId = e.lateralId;
        break;
      case "branchJettingRequest":
      case "branchJetting":
      case "branchCleaning":
      case "branchCleanoutRequest":
      case "branchCleanoutInstall":
        if (wantsAddress && carryAddress === null) carryAddress = propertyToAddress(e.property);
        if (wantsLateral && carryLateralId === null) carryLateralId = e.lateralId;
        if (wantsBranch && carryBranchId === null) carryBranchId = e.branchId;
        break;
      case "trafficControlRequest":
        if (wantsSystem && carrySystem === null) carrySystem = e.pipeSystem;
        break;
      case "addressNote":
        if (wantsAddress && carryAddress === null) carryAddress = propertyToAddress(e.property);
        break;
      case "repairRequest":
      case "note":
        // Nothing carries from these shapes.
        break;
    }

    // Early exit once every source the target kind cares about has a
    // value.
    const doneAddress = !wantsAddress || carryAddress !== null;
    const doneLateral = !wantsLateral || carryLateralId !== null;
    const doneBranch = !wantsBranch || carryBranchId !== null;
    const doneDirection = !wantsDirection || carryDirection !== null;
    const doneSystem = !wantsSystem || carrySystem !== null;
    const doneVisualOnly = !wantsVisualOnly || carryVisualOnly !== null;
    if (doneAddress && doneLateral && doneBranch && doneDirection && doneSystem && doneVisualOnly)
      break;
  }

  // Mainline inspection: pipeSystem + visualOnly carry (direction
  // doesn't, per spec — even though the shape has a direction
  // field, that case intentionally doesn't carry it).
  if (defaults.kind === "mainlineInspection") {
    let next = defaults;
    if (carrySystem !== null) next = { ...next, pipeSystem: carrySystem };
    if (carryVisualOnly !== null) next = { ...next, visualOnly: carryVisualOnly };
    return next;
  }

  // Mainline request/resolution: only pipeSystem carries.
  if (defaults.kind === "mainlineJettingRequest" || defaults.kind === "mainlineJetting") {
    return carrySystem !== null ? { ...defaults, pipeSystem: carrySystem } : defaults;
  }

  let next: EntryFormState = { ...defaults };
  if ("address" in next && carryAddress) next = { ...next, address: carryAddress };
  if ("lateralId" in next && carryLateralId) next = { ...next, lateralId: carryLateralId };
  if ("branchId" in next && carryBranchId) next = { ...next, branchId: carryBranchId };
  if ("direction" in next && carryDirection) next = { ...next, direction: carryDirection };
  // No pipeSystem carry in this tail. Every kind that reaches it with
  // a pipeSystem column is a lateral/branch kind (inspections +
  // jetting requests) pinned to sewer — laterals are sewer-only until
  // storm laterals become a product decision — and their forms render
  // no picker, so a carried `storm` from a prior mainline would
  // overwrite the pin invisibly (the bug that minted storm laterals
  // in prod). Mainline kinds carry pipeSystem in their dedicated
  // blocks above; traffic control early-returns (carries nothing in).
  if ("visualOnly" in next && carryVisualOnly !== null) {
    next = { ...next, visualOnly: carryVisualOnly };
  }
  return next;
}

/** Derive sibling access-point ids from every finalized entry in the
 *  current submission. Each entry contributes its from/to (and any
 *  branch-tap branchIds) tagged with its scope. The consuming
 *  *Fields component filters this pool by its own scope at merge
 *  time — see `mergeSiblings`. */
export function deriveSiblingAccessPointIds(entries: LoadedEntry[]): SiblingAccessPointId[] {
  const out: SiblingAccessPointId[] = [];
  for (const e of entries) {
    switch (e.kind) {
      case "mainlineInspection":
      case "mainlineJettingRequest":
      case "mainlineJetting": {
        const sys = e.pipeSystem;
        if (e.fromType && e.fromId)
          out.push({ type: e.fromType, id: e.fromId, pipeSystem: sys, propertyId: null });
        if (e.toType && e.toId)
          out.push({ type: e.toType, id: e.toId, pipeSystem: sys, propertyId: null });
        // Mainline taps don't carry a branchId post-split — they
        // live in MainlineTap, which is mainline-flavor by table.
        // Any branch surface comes from the lateralInspection case below.
        break;
      }
      case "lateralInspection":
      case "branchInspection": {
        const sys = e.pipeSystem;
        const scope = e.propertyId;
        if (e.fromType && e.fromId)
          out.push({ type: e.fromType, id: e.fromId, pipeSystem: sys, propertyId: scope });
        if (e.toType && e.toId)
          out.push({ type: e.toType, id: e.toId, pipeSystem: sys, propertyId: scope });
        // Branch taps on a lateral OR branch inspection may point at a
        // cross-address destination — tag with the TAP's propertyId so
        // the branch surfaces in suggestions at the destination
        // address, not the parent inspection's address. Both kinds
        // declare branchTaps (lateral taps off the main, sub-branches
        // off a branch); both contribute to the sibling surface here.
        for (const t of e.entry.branchTaps) {
          out.push({
            type: AccessPointType.B,
            id: t.branchId.replace(/^B/i, ""),
            pipeSystem: sys,
            propertyId: t.propertyId,
          });
        }
        break;
      }
      case "trafficControlRequest":
        if (e.accessType && e.accessId)
          out.push({
            type: e.accessType,
            id: e.accessId,
            pipeSystem: e.pipeSystem,
            propertyId: null,
          });
        break;
    }
  }
  return out;
}

/** SavedEntryPayload → { sortOrder?, notes, <typedChild>: <Input> }.
 *  sortOrder is omitted (server-assigned). */
export function payloadWireBody(payload: SavedEntryPayload): Record<string, unknown> {
  return {
    notes: payload.notes,
    ...payloadTypedChild(payload),
  };
}

/** Just the `<typedChild>: <Input>` object, the body shape under
 *  `notes`. Private — `payloadWireBody` is the public composer. */
function payloadTypedChild(payload: SavedEntryPayload): Record<string, unknown> {
  switch (payload.kind) {
    case "mainlineInspection":
      return { mainlineInspection: payload.mainlineInspection };
    case "lateralInspection":
      return { lateralInspection: payload.lateralInspection };
    case "branchInspection":
      return { branchInspection: payload.branchInspection };
    case "customerAccess":
      return { customerAccess: payload.customerAccess };
    case "mainlineJettingRequest":
      return { mainlineJettingRequest: payload.mainlineJettingRequest };
    case "lateralJettingRequest":
      return { lateralJettingRequest: payload.lateralJettingRequest };
    case "branchJettingRequest":
      return { branchJettingRequest: payload.branchJettingRequest };
    case "mainlineJetting":
      return { mainlineJetting: payload.mainlineJetting };
    case "lateralJetting":
      return { lateralJetting: payload.lateralJetting };
    case "branchJetting":
      return { branchJetting: payload.branchJetting };
    case "lateralCleaning":
      return { lateralCleaning: payload.lateralCleaning };
    case "branchCleaning":
      return { branchCleaning: payload.branchCleaning };
    case "lateralCleanoutRequest":
      return { lateralCleanoutRequest: payload.lateralCleanoutRequest };
    case "branchCleanoutRequest":
      return { branchCleanoutRequest: payload.branchCleanoutRequest };
    case "lateralCleanoutInstall":
      return { lateralCleanoutInstall: payload.lateralCleanoutInstall };
    case "branchCleanoutInstall":
      return { branchCleanoutInstall: payload.branchCleanoutInstall };
    case "trafficControlRequest":
      return { trafficControlRequest: payload.trafficControlRequest };
    case "repairRequest":
      return { repairRequest: payload.repairRequest };
    case "note":
      return { note: payload.note };
    case "addressNote":
      return { addressNote: payload.addressNote };
  }
}
