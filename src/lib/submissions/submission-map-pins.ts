/**
 * Server-side derivation of pin data for the submission-editor map
 * modal. Pulls together project-wide address completion state
 * (`getAddressStatuses`) with actionable-state flags (`getProjectActions`)
 * so the map can render every address the operator might care about
 * when moving from property to property, color-coded by state.
 *
 * The modal uses this to show the operator:
 *   - where they are right now (target, blue)
 *   - where they've been today (white)
 *   - which neighbors are done (green)
 *   - which are blocked on something (red)
 *   - which are incomplete but unblocked (grey)
 *
 * State precedence (first match wins):
 *   1. target          — latest address-bearing entry in the current submission
 *   2. blocker         — open cleanout/jetting request, or customer-access escalation
 *   3. today           — worked on in the current submission but not the latest
 *   4. prior_complete  — fullyTraced per AddressStatus and not touched today
 *   5. incomplete      — everything else
 */

import { getAddressStatuses } from "@/lib/infrastructure/pipe-tree/addresses";
import { getProjectActions } from "@/lib/infrastructure/project-actions";

export type MapPinState = "target" | "blocker" | "today" | "prior_complete" | "incomplete";

export interface MapPin {
  /** Property.id — drives the address detail route + Map identity. */
  propertyId: number;
  address: string;
  lat: number;
  lng: number;
  state: MapPinState;
  /** Number of laterals + branches at this address that have status === "complete" */
  doneCount: number;
  /** Total laterals + branches at this address */
  totalCount: number;
}

export async function getSubmissionMapPins(args: {
  projectId: number;
  submissionEntries: Array<{
    propertyId: number | null;
    createdAt: Date | string;
  }>;
}): Promise<MapPin[]> {
  const { projectId, submissionEntries } = args;

  const { addresses, laterals } = await getAddressStatuses(projectId);
  const actions = await getProjectActions(projectId, laterals);

  // Figure out which Property ids the operator has touched in this
  // submission, and which one is the most recent (the target).
  const submissionPropertyIds = new Set<number>();
  let targetPropertyId: number | null = null;
  let latestCreatedAt = 0;
  for (const e of submissionEntries) {
    if (e.propertyId == null) continue;
    submissionPropertyIds.add(e.propertyId);
    const t = new Date(e.createdAt).getTime();
    if (t > latestCreatedAt) {
      latestCreatedAt = t;
      targetPropertyId = e.propertyId;
    }
  }

  const pins: MapPin[] = [];

  for (const addr of addresses.values()) {
    // Coords come straight off the Property snapshot — every Property
    // row carries lat/lng (either Google-resolved or manual-pin), so
    // this is unconditional.
    const lat = addr.property.latitude;
    const lng = addr.property.longitude;
    if (lat == null || lng == null) continue;

    let doneCount = 0;
    let totalCount = 0;
    for (const l of addr.laterals) {
      totalCount++;
      if (l.status === "complete") doneCount++;
    }
    for (const br of addr.branches) {
      totalCount++;
      if (br.status === "complete") doneCount++;
    }

    const propertyId = addr.property.id;
    const bundle = actions.byAddress.get(propertyId);
    const hasOpenRequest = (bundle?.openCount ?? 0) > 0;
    const caEscalation = bundle?.customerAccess.qualifyingEscalation ?? false;

    let state: MapPinState;
    if (propertyId === targetPropertyId) {
      state = "target";
    } else if (hasOpenRequest || caEscalation) {
      state = "blocker";
    } else if (submissionPropertyIds.has(propertyId)) {
      state = "today";
    } else if (addr.status === "complete") {
      state = "prior_complete";
    } else {
      state = "incomplete";
    }

    pins.push({
      propertyId,
      address: `${addr.property.houseNumber} ${addr.property.streetName}`,
      lat,
      lng,
      state,
      doneCount,
      totalCount,
    });
  }

  return pins;
}
