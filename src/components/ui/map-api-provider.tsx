"use client";

import { APIProvider, APILoadingStatus, useApiLoadingStatus } from "@vis.gl/react-google-maps";
import type { ReactNode } from "react";

interface MapAPIProviderProps {
  apiKey: string;
  /** Identifier for console error logs — disambiguates which map
   *  failed when multiple consume the API on the same page. */
  componentName: string;
  children: ReactNode;
}

/**
 * APIProvider wrapper that surfaces Google Maps load failures instead
 * of swallowing them. vis.gl's default error UX is the generic "Google
 * Maps JavaScript API failed to load" string with no actionable cause —
 * useless on prod when the cause is an auth / referrer / billing
 * rejection. This wrapper:
 *
 *  - Logs the actual error object via `onError` with a tagged source.
 *  - Renders an in-line {@link MapStatusOverlay} when the underlying
 *    `APILoadingStatus` is anything other than `LOADED` / `LOADING`,
 *    so the operator sees the failure reason without opening DevTools.
 *  - Wraps children in a positioned container so the overlay's
 *    `absolute inset-0` covers the same area as the map.
 */
export function MapAPIProvider({ apiKey, componentName, children }: MapAPIProviderProps) {
  return (
    <APIProvider
      apiKey={apiKey}
      onError={(err) => {
        console.error(`[${componentName}] Google Maps API load error`, err);
      }}
    >
      <div className="relative w-full h-full">
        <MapStatusOverlay />
        {children}
      </div>
    </APIProvider>
  );
}

/** Distinguishes AUTH_FAILURE (referrer / API restrictions / billing
 *  on the client key) from FAILED (network / CSP / blocked egress) so
 *  prod diagnosis doesn't depend on a console error name vis.gl
 *  swallows. Renders only when the API isn't successfully loaded. */
function MapStatusOverlay() {
  const status = useApiLoadingStatus();
  if (status === APILoadingStatus.LOADED || status === APILoadingStatus.LOADING) return null;
  // Remaining states: AUTH_FAILURE | FAILED | NOT_LOADED.
  let label: string;
  if (status === APILoadingStatus.AUTH_FAILURE) {
    label =
      "Maps auth failed — check the client key's referrer + API restrictions in the GCP console (key is otherwise present in the bundle).";
  } else if (status === APILoadingStatus.FAILED) {
    label =
      "Maps script failed to load (network / CSP / blocked egress). Check the request to maps.googleapis.com in the Network tab.";
  } else {
    label = "Maps API not loaded yet.";
  }
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/95 px-6">
      <div className="max-w-md rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="font-medium mb-1">{label}</p>
        <p className="text-xs text-amber-800">
          status: <code>{String(status)}</code>
        </p>
      </div>
    </div>
  );
}
