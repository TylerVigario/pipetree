"use client";

import { createContext, useContext } from "react";

/**
 * Browser-side Google Maps API key, provided per-deploy by the
 * dashboard layout. The value is read from server-side env by
 * `src/lib/client-config.ts` and threaded into the layout's
 * `<MapsApiKeyProvider value={CLIENT_MAPS_API_KEY}>` wrap — every
 * client component nested under the dashboard layout consumes it
 * via `useMapsApiKey()` without prop drilling.
 *
 * Why context instead of prop drilling: the consumers (LocationPicker,
 * AddressInput → LocationPicker, CompletionMap, SubmissionMap) are
 * 4+ layers deep across 14+ entry-form files. A provider keeps the
 * value's single point of truth (the server-component read) without
 * forcing every intermediate parent to know it exists.
 *
 * The context default is `""` — the empty-string value the
 * downstream Google Maps SDK treats as "not configured", matching
 * the previous build-time-inlined fallback shape. In practice
 * `runtime-config.ts` validates the env at boot, so by the time
 * any client component renders the Provider value is always
 * populated.
 */
const MapsApiKeyContext = createContext<string>("");

export function MapsApiKeyProvider({
  value,
  children,
}: {
  value: string;
  children: React.ReactNode;
}) {
  return <MapsApiKeyContext.Provider value={value}>{children}</MapsApiKeyContext.Provider>;
}

export function useMapsApiKey(): string {
  return useContext(MapsApiKeyContext);
}
