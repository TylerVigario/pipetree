"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { MapPin, Check, Loader2 } from "lucide-react";
import { LocationPicker } from "@/components/ui/location-picker";
import { shortenStreet, normalizeStreet } from "@/lib/address-utils";
import { getCurrentPosition } from "@/lib/permissions/permissions";
import {
  useProjectPropertyCache,
  type CachedProperty,
} from "@/lib/properties/project-property-cache";

interface AddressResult {
  houseNumber: string;
  streetName: string;
  fullAddress: string;
  placeId: string;
  /** Set when this suggestion is an address the project already resolved
   *  (from the local cache). Picking it resolves instantly with no Google
   *  Details + no resolve round-trip. Absent for Google Places suggestions. */
  property?: CachedProperty;
}

export interface AddressSelection {
  /** Property row id — eagerly resolved via POST /api/projects/[id]/properties
   *  the moment the operator commits an address. Null only between clear and
   *  next selection. Downstream form state is the propertyId; the address
   *  string fields below are display-only after resolution. */
  propertyId: number | null;
  houseNumber: string;
  streetName: string;
  building: string | null;
  placeId: string | null;
  latitude: number | null;
  longitude: number | null;
}

interface AddressInputProps {
  /** Project context for the find-or-create properties endpoint. */
  projectId: number;
  /** Current resolved Property id, if any. Preserved across building edits. */
  propertyId?: number | null;
  houseNumber: string;
  streetName: string;
  building?: string | null;
  /** Places placeId if the address was searched-and-selected; null for manual pin or unset */
  placeId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  onSelect: (data: AddressSelection) => void;
  required?: boolean;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
  /** Compact mode: no label, smaller padding, inline-friendly */
  compact?: boolean;
  placeholder?: string;
}

export function AddressInput({
  projectId,
  propertyId: propertyIdProp,
  houseNumber,
  streetName,
  building: buildingProp,
  placeId: placeIdProp,
  latitude: latProp,
  longitude: lngProp,
  onSelect,
  required,
  projectLocation,
  compact,
  placeholder,
}: AddressInputProps) {
  const [suggestions, setSuggestions] = useState<AddressResult[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [gpsLocation, setGpsLocation] = useState<{ lat: number; lng: number } | null>(null);
  // When typing, we track the local value; when idle, derive from props
  const [typedInput, setTypedInput] = useState<string | null>(null);
  const inputValue = typedInput ?? [houseNumber, streetName].filter(Boolean).join(" ");
  const setInputValue = (v: string) => setTypedInput(v);
  const [localBuilding, setLocalBuilding] = useState<string | null>(null);
  const displayBuilding = localBuilding ?? buildingProp ?? "";
  const [resolving, setResolving] = useState(false);
  // Manual pin drop mode: separate house/street inputs
  const [manualMode, setManualMode] = useState(false);
  const [manualHouse, setManualHouse] = useState("");
  const [manualStreet, setManualStreet] = useState("");
  const [manualLat, setManualLat] = useState<number | null>(null);
  const [manualLng, setManualLng] = useState<number | null>(null);

  // Verification: green = Places-verified (placeId + coords), blue = manual pin (coords only), amber = unset
  const hasCoords = latProp != null && lngProp != null;
  const hasPlaceId = Boolean(placeIdProp);
  const isVerified = hasPlaceId && hasCoords;
  const isManualPin = hasCoords && !isVerified;

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastCallRef = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);

  // Project-scoped Property cache (local-first address matching). Empty no-op
  // when no provider is mounted, so this component still works standalone.
  const cache = useProjectPropertyCache();

  // Google Places (New) session token — groups the type-ahead autocomplete
  // requests + the final Place Details call into ONE billed session. Generated
  // lazily when a search starts, reused across the session, cleared on commit
  // so the next address gets a fresh token.
  const sessionTokenRef = useRef<string | null>(null);
  const endSession = () => {
    sessionTokenRef.current = null;
  };

  // Cancel any pending (debounced) or in-flight address search so it can't
  // re-open the dropdown AFTER a selection commits. Without this, selecting
  // a suggestion within the 500ms debounce window leaves the scheduled
  // searchAddresses() to fire post-commit and re-show the same list (and a
  // mid-flight Google autocomplete would do the same on resolve).
  const cancelPendingSearch = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
  };

  // Get GPS location on mount. Routes through the shared permissions
  // module so a cache hit (primed by another editor affordance, e.g.
  // the outer camera pill) returns instantly. Low-accuracy is fine
  // for address suggestion ranking — the shared cache will upgrade
  // to high-accuracy the first time photo capture asks for it.
  useEffect(() => {
    void getCurrentPosition({ highAccuracy: false }).then((pos) => {
      if (!pos) return;
      setGpsLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    });
  }, []);

  // Close suggestions on outside click. Don't touch typedInput — the
  // operator's typed value persists until they explicitly clear it
  // or commit via handleSelectResult / handleManualSave. Wiping it
  // here ate work whenever a stray mousedown landed outside the
  // container (taps to dismiss suggestions, scroll on mobile, focus
  // shifts). Data-integrity guarantee that propagating a "fake"
  // address downstream is already enforced in handleInputChange:
  // onSelect only fires on explicit commit (or full-empty clear).
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const searchAddresses = useCallback(
    async (query: string) => {
      if (query.length < 3) {
        setSuggestions([]);
        setShowSuggestions(false);
        return;
      }

      // Local-first: addresses the project already resolved, matched in memory
      // — instant, zero round-trips. Shown immediately at the top so they're
      // pickable before (and regardless of) any Google call.
      const localResults: AddressResult[] = cache.search(query).map((p) => ({
        houseNumber: p.houseNumber,
        streetName: p.streetName,
        fullAddress: `${p.houseNumber} ${shortenStreet(p.streetName)}`.trim(),
        placeId: p.placeId ?? "",
        property: p,
      }));
      const localKeys = new Set(
        localResults.map((r) => `${r.houseNumber} ${normalizeStreet(r.streetName)}`.toLowerCase()),
      );
      setSuggestions(localResults);
      setShowSuggestions(localResults.length > 0);

      // Rate limit: minimum 500ms between Google calls. Local results stay
      // visible when a Google call is skipped.
      const now = Date.now();
      const elapsed = now - lastCallRef.current;
      if (elapsed < 500) return;
      lastCallRef.current = now;

      // Abort any in-flight request
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const biasLocation = projectLocation ?? gpsLocation;

      try {
        const params = new URLSearchParams({
          input: query,
          // One billed session across the type-ahead + the final Details call.
          sessionToken: (sessionTokenRef.current ??= crypto.randomUUID()),
        });
        if (biasLocation) {
          params.set("location", `${biasLocation.lat},${biasLocation.lng}`);
          params.set("radius", String(projectLocation?.radius ?? 804.672));
        }

        const res = await fetch(`/api/places/autocomplete?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;

        const data = (await res.json()) as {
          predictions: {
            place_id: string;
            description: string;
            structured_formatting: {
              main_text: string;
              secondary_text: string;
            };
          }[];
        };

        const googleResults: AddressResult[] = data.predictions.map((p) => {
          const main = p.structured_formatting.main_text;
          const match = main.match(/^(\d+\S*)\s+(.+)$/);
          return {
            houseNumber: match?.[1] ?? "",
            streetName: match?.[2] ?? main,
            fullAddress: p.description,
            placeId: p.place_id,
          };
        });

        // Local matches first; append only Google results we don't already
        // know locally (deduped by normalized house-number + street).
        const merged = [
          ...localResults,
          ...googleResults.filter(
            (g) =>
              !localKeys.has(`${g.houseNumber} ${normalizeStreet(g.streetName)}`.toLowerCase()),
          ),
        ];
        setSuggestions(merged);
        setShowSuggestions(merged.length > 0);
      } catch {
        // Silent — local results (if any) remain shown.
      }
    },
    [projectLocation, gpsLocation, cache],
  );

  /** Resolve the picked address to a Property and emit it. Returns true on a
   *  real propertyId, false on failure — the caller keeps the operator's typed
   *  text visible (form state is propertyId-only, so a failed resolve has no
   *  display to fall back on; the in-progress text is the only repair handle). */
  const resolveAndEmit = async (params: {
    houseNumber: string;
    streetName: string;
    placeId: string | null;
    latitude: number;
    longitude: number;
  }): Promise<boolean> => {
    setResolving(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/properties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      if (!res.ok) {
        // Resolution failed — emit without propertyId so caller can decide.
        onSelect({
          propertyId: null,
          houseNumber: params.houseNumber,
          streetName: params.streetName,
          building: displayBuilding || null,
          placeId: params.placeId,
          latitude: params.latitude,
          longitude: params.longitude,
        });
        return false;
      }
      const property = (await res.json()) as CachedProperty;
      // Seed the cache so this address is now a local-first match for the rest
      // of the session — no Google round-trip if it's entered again.
      cache.add(property);
      onSelect({
        propertyId: property.id,
        houseNumber: property.houseNumber,
        streetName: property.streetName,
        building: displayBuilding || null,
        placeId: property.placeId,
        latitude: property.latitude,
        longitude: property.longitude,
      });
      return true;
    } catch {
      // Network failure — emit unresolved; caller keeps the typed text.
      onSelect({
        propertyId: null,
        houseNumber: params.houseNumber,
        streetName: params.streetName,
        building: displayBuilding || null,
        placeId: params.placeId,
        latitude: params.latitude,
        longitude: params.longitude,
      });
      return false;
    } finally {
      setResolving(false);
    }
  };

  const handleInputChange = (value: string) => {
    setInputValue(value);

    // Only propagate a wipe when the operator explicitly clears the field.
    // Typing in-progress keeps the committed address in outer state until a
    // new value is committed via handleSelectResult or handleManualSave —
    // otherwise a stray keystroke followed by abandoning the field wipes
    // placeId / coords and leaves a half-address downstream.
    if (value === "") {
      endSession();
      onSelect({
        propertyId: null,
        houseNumber: "",
        streetName: "",
        building: displayBuilding || null,
        placeId: null,
        latitude: null,
        longitude: null,
      });
    }

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void searchAddresses(value);
    }, 500);
  };

  const handleSelectResult = async (result: AddressResult) => {
    cancelPendingSearch();
    const shortStreet = shortenStreet(result.streetName);
    setInputValue(`${result.houseNumber} ${shortStreet}`.trim());
    setShowSuggestions(false);
    setSuggestions([]);

    // Known project address (local cache hit): everything is already resolved
    // — id, coords, placeId. Emit directly. No Google Place Details, no
    // find-or-create round-trip.
    if (result.property) {
      const p = result.property;
      endSession();
      onSelect({
        propertyId: p.id,
        houseNumber: p.houseNumber,
        streetName: p.streetName,
        building: displayBuilding || null,
        placeId: p.placeId,
        latitude: p.latitude,
        longitude: p.longitude,
      });
      setTypedInput(null);
      return;
    }

    // Resolve lat/lng from placeId, then find-or-create the Property row.
    setResolving(true);
    let lat: number | null = null;
    let lng: number | null = null;
    try {
      const res = await fetch(
        `/api/places/details?placeId=${encodeURIComponent(result.placeId)}&projectId=${projectId}&sessionToken=${sessionTokenRef.current ?? ""}`,
      );
      if (res.ok) {
        const coords = (await res.json()) as { lat: number; lng: number };
        lat = coords.lat;
        lng = coords.lng;
      }
    } catch {
      // Coords stay null — Property resolution requires coords, so emit
      // without propertyId in that case so the form can flag it.
    }

    // The Details call (above) is the session's converting request — close the
    // session whether or not it yielded coords.
    endSession();

    if (lat == null || lng == null) {
      setResolving(false);
      onSelect({
        propertyId: null,
        houseNumber: result.houseNumber,
        streetName: shortStreet,
        building: displayBuilding || null,
        placeId: result.placeId,
        latitude: lat,
        longitude: lng,
      });
      // Resolution failed (no coords). KEEP the typed text — form state is
      // propertyId-only, so clearing it would blank the cell with nothing to
      // fall back on. The operator sees what they picked and can retry.
      return;
    }

    const resolved = await resolveAndEmit({
      houseNumber: result.houseNumber,
      streetName: shortStreet,
      placeId: result.placeId,
      latitude: lat,
      longitude: lng,
    });
    // Only flip off the optimistic typed value once a real propertyId exists
    // (the cache can now supply the display). On failure, keep it for retry.
    if (resolved) setTypedInput(null);
  };

  const handleBuildingChange = (value: string) => {
    setLocalBuilding(value);
    // Editing the building must preserve the address's verification state —
    // propertyId, placeId, lat, lng all stay. Building is per-row context
    // and never affects Property identity (Rule 5 in
    // docs/pipe-tree/addresses-laterals-branches.md).
    onSelect({
      propertyId: propertyIdProp ?? null,
      houseNumber,
      streetName,
      building: value || null,
      placeId: placeIdProp ?? null,
      latitude: latProp ?? null,
      longitude: lngProp ?? null,
    });
  };

  const [showMapPicker, setShowMapPicker] = useState(false);

  // Show "Set manually" when user has typed something but no suggestions match
  const showManualOption =
    projectLocation &&
    inputValue.length > 2 &&
    suggestions.length === 0 &&
    !isVerified &&
    !resolving;

  // Badge icon
  const renderBadge = () => {
    if (resolving) return <Loader2 className="h-4 w-4 text-gray-400 animate-spin" />;
    if (isVerified) return <Check className="h-4 w-4 text-green-500" />;
    if (isManualPin) return <MapPin className="h-4 w-4 text-blue-500" />;
    if (gpsLocation) return <MapPin className="h-4 w-4 text-blue-400" />;
    return null;
  };

  // Border color
  const borderClass = isVerified
    ? "border-green-300 bg-green-50/30"
    : isManualPin
      ? "border-blue-300 bg-blue-50/30"
      : inputValue.length > 0
        ? "border-amber-300"
        : "border-gray-300";

  const handleManualSave = async () => {
    if (!manualHouse.trim() || !manualStreet.trim()) return;
    if (manualLat == null || manualLng == null) return;
    cancelPendingSearch();
    const normalized = normalizeStreet(manualStreet.trim());
    // Manual pin doesn't touch Google; discard any token from prior typing.
    endSession();
    const resolved = await resolveAndEmit({
      houseNumber: manualHouse.trim(),
      streetName: normalized,
      placeId: null,
      latitude: manualLat,
      longitude: manualLng,
    });
    // Only leave manual mode once resolved — on failure keep the operator's
    // entered house/street + pin so they can retry "Set" instead of re-pinning.
    if (resolved) setManualMode(false);
  };

  // Manual mode: two separate inputs for house number + street
  if (manualMode) {
    return (
      <div ref={containerRef}>
        {!compact && (
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Address (manual) {required && <span className="text-red-500">*</span>}
          </label>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={manualHouse}
            onChange={(e) => setManualHouse(e.target.value)}
            placeholder="#"
            className={`${compact ? "w-16 px-2 py-1.5" : "w-20 px-3 py-2"} border border-blue-300 bg-blue-50/30 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]`}
          />
          <input
            type="text"
            value={manualStreet}
            onChange={(e) => setManualStreet(e.target.value)}
            placeholder="Street name"
            className={`flex-1 ${compact ? "px-2 py-1.5" : "px-3 py-2"} border border-blue-300 bg-blue-50/30 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]`}
          />
          <button
            type="button"
            onClick={() => {
              void handleManualSave();
            }}
            disabled={!manualHouse.trim() || !manualStreet.trim()}
            className={`${compact ? "px-2 py-1.5 text-xs" : "px-3 py-2 text-sm"} bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] disabled:opacity-50`}
          >
            Set
          </button>
          <button
            type="button"
            onClick={() => setManualMode(false)}
            className={`${compact ? "px-2 py-1.5 text-xs" : "px-3 py-2 text-sm"} border border-gray-300 text-gray-600 rounded-md hover:bg-gray-50`}
          >
            Cancel
          </button>
        </div>
        <button
          type="button"
          onClick={() => setShowMapPicker(true)}
          className="mt-1 text-xs text-blue-600 hover:underline flex items-center gap-1"
        >
          <MapPin className="h-3 w-3" />
          {manualLat!.toFixed(6)}, {manualLng!.toFixed(6)}
        </button>

        {/* Building field */}
        {(isVerified || isManualPin) && (
          <input
            type="text"
            value={displayBuilding}
            onChange={(e) => handleBuildingChange(e.target.value)}
            placeholder="Apt, Unit, Bldg, Lot, etc."
            className={`${compact ? "mt-1 px-2 py-1 text-xs" : "mt-1.5 px-3 py-1.5 text-sm"} w-full border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]`}
          />
        )}

        {/* Location picker modal */}
        {projectLocation && (
          <LocationPicker
            open={showMapPicker}
            onClose={() => setShowMapPicker(false)}
            center={projectLocation}
            initialMarker={
              manualLat != null && manualLng != null
                ? { lat: manualLat, lng: manualLng }
                : undefined
            }
            onConfirm={(result) => {
              setShowMapPicker(false);
              setManualLat(result.lat);
              setManualLng(result.lng);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      {!compact && (
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Address {required && <span className="text-red-500">*</span>}
        </label>
      )}
      <div className="relative">
        <input
          type="text"
          value={inputValue}
          onChange={(e) => handleInputChange(e.target.value)}
          onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
          placeholder={placeholder ?? "Start typing an address..."}
          required={required}
          className={`w-full ${compact ? "px-2 py-1.5 pr-6" : "px-3 py-2 pr-8"} border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] ${borderClass}`}
        />
        <div className={`absolute ${compact ? "right-1.5" : "right-2.5"} top-1/2 -translate-y-1/2`}>
          {renderBadge()}
        </div>
      </div>

      {/* Hint text (full mode only) */}
      {!compact && !isVerified && !isManualPin && inputValue.length > 0 && !resolving && (
        <p className="text-xs text-amber-600 mt-0.5">Select an address from the suggestions</p>
      )}

      {/* Manual pin coordinates — clickable to refine */}
      {isManualPin && (
        <button
          type="button"
          onClick={() => setShowMapPicker(true)}
          className={`${compact ? "mt-0.5 text-xs" : "mt-1 text-xs"} text-blue-600 hover:underline flex items-center gap-1`}
        >
          <MapPin className="h-3 w-3" />
          {latProp.toFixed(6)}, {lngProp.toFixed(6)}
        </button>
      )}

      {/* Building field */}
      {(isVerified || isManualPin) && (
        <input
          type="text"
          value={displayBuilding}
          onChange={(e) => handleBuildingChange(e.target.value)}
          placeholder="Apt, Unit, Bldg, Lot, etc."
          className={`${compact ? "mt-1 px-2 py-1 text-xs" : "mt-1.5 px-3 py-1.5 text-sm"} w-full border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]`}
        />
      )}

      {/* Suggestions dropdown */}
      {showSuggestions && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-gray-200 rounded-md shadow-lg max-h-48 overflow-y-auto">
          {suggestions.map((result, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => void handleSelectResult(result)}
              className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-100 last:border-0"
            >
              <div className="font-medium flex items-center gap-1.5">
                <span>
                  {result.houseNumber} {result.streetName}
                </span>
                {result.property && (
                  <Check
                    className="h-3.5 w-3.5 text-green-500 shrink-0"
                    aria-label="Known address"
                  />
                )}
              </div>
              <div className="text-gray-400 text-xs truncate">{result.fullAddress}</div>
            </button>
          ))}
        </div>
      )}

      {/* Manual pin drop link */}
      {showManualOption && (
        <button
          type="button"
          onClick={() => setShowMapPicker(true)}
          className="mt-1 py-1.5 text-sm text-[#1e3a5f] hover:underline flex items-center gap-1.5"
        >
          <MapPin className="h-4 w-4" /> Set location on map
        </button>
      )}

      {/* Location picker modal */}
      {projectLocation && (
        <LocationPicker
          open={showMapPicker}
          onClose={() => setShowMapPicker(false)}
          center={projectLocation}
          initialMarker={
            latProp != null && lngProp != null ? { lat: latProp, lng: lngProp } : undefined
          }
          onConfirm={(result) => {
            setShowMapPicker(false);
            setManualLat(result.lat);
            setManualLng(result.lng);
            setManualMode(true);
            // Pre-fill from typed input if it looks like an address
            const typed = (typedInput ?? "").trim();
            const match = typed.match(/^(\d+\S*)\s+(.+)$/);
            setManualHouse(match?.[1] ?? "");
            setManualStreet(match?.[2] ?? "");
            setTypedInput(null);
          }}
        />
      )}
    </div>
  );
}
