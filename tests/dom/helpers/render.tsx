/**
 * Shared render harness for the `dom` (RTL) project.
 *
 * `renderWithProviders` wraps a component in only the providers a test
 * asks for — bare by default (most components need nothing), opt-in to:
 *   - the per-instance submission store (`submissionState`), for editor
 *     components that read `useSubmissionState`,
 *   - the project-property cache (`properties`), for address-bearing
 *     components that resolve `propertyId` → display text,
 *   - the Maps API key (`mapsApiKey`), for map components.
 *
 * `baseSubmissionState` is the canonical full `SubmissionState`, mirroring
 * `submission-editor.tsx`'s store init — override per test via the
 * `submissionState` partial.
 */

import { type ReactElement, type ReactNode } from "react";
import { render, type RenderOptions } from "@testing-library/react";
import {
  createSubmissionStore,
  SubmissionStoreContext,
  type SubmissionState,
} from "@/lib/submissions/editor-store";
import {
  ProjectPropertyCacheProvider,
  type CachedProperty,
} from "@/lib/properties/project-property-cache";
import { MapsApiKeyProvider } from "@/components/maps-api-key-context";

export function baseSubmissionState(over: Partial<SubmissionState> = {}): SubmissionState {
  return {
    entries: [],
    drafts: [],
    attachments: [],
    step: "entries",
    editingEntryId: null,
    draftEntryId: null,
    addingType: null,
    addingInitial: null,
    addingFormVersion: 0,
    transportStatus: "live",
    lastChangesSince: "2026-01-01T00:00:00.000Z",
    recentlyArrivedEntryIds: new Set(),
    remoteEntryIds: new Set(),
    seenEntryIds: new Set(),
    arrivalToast: null,
    activeConflict: null,
    error: null,
    pendingDeletions: { entries: new Set(), drafts: new Set(), attachments: new Set() },
    ...over,
  };
}

export interface ProvidersOptions extends Omit<RenderOptions, "wrapper"> {
  /** Mount a submission store seeded with this partial state. Presence
   *  (even `{}`) opts the tree into `SubmissionStoreContext`. */
  submissionState?: Partial<SubmissionState>;
  /** Seed the project-property cache with these resolved addresses. */
  properties?: CachedProperty[];
  /** Provide a Maps API key (map components read it via context). */
  mapsApiKey?: string;
  /** projectId for the property-cache provider. */
  projectId?: number;
}

export function renderWithProviders(ui: ReactElement, opts: ProvidersOptions = {}) {
  const { submissionState, properties, mapsApiKey, projectId = 1, ...rest } = opts;
  const store = submissionState
    ? createSubmissionStore(baseSubmissionState(submissionState))
    : null;

  function Wrapper({ children }: { children: ReactNode }) {
    let tree: ReactNode = children;
    if (properties) {
      tree = (
        <ProjectPropertyCacheProvider projectId={projectId} liveProperties={properties}>
          {tree}
        </ProjectPropertyCacheProvider>
      );
    }
    if (mapsApiKey != null) {
      tree = <MapsApiKeyProvider value={mapsApiKey}>{tree}</MapsApiKeyProvider>;
    }
    if (store) {
      tree = (
        <SubmissionStoreContext.Provider value={store}>{tree}</SubmissionStoreContext.Provider>
      );
    }
    return <>{tree}</>;
  }

  return { store, ...render(ui, { wrapper: Wrapper, ...rest }) };
}
