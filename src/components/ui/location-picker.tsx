"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { Map, AdvancedMarker, useMap } from "@vis.gl/react-google-maps";
import { MapAPIProvider } from "@/components/ui/map-api-provider";
import { useMapsApiKey } from "@/components/maps-api-key-context";
import { Search } from "lucide-react";
import { getCurrentPosition } from "@/lib/permissions/permissions";

const METERS_PER_MILE = 1609.344;
const MIN_MILES = 0.1;
const MAX_MILES = 15;
const DEFAULT_MILES = 0.5;
const MAP_HEIGHT_PX = 384; // h-96

// Logarithmic scale for the radius slider so small values (where
// most projects live) get proportionally more thumb travel. A linear
// slider from 0.1–15 mi gives 0.1–0.5 mi only ~3% of the track.
const LOG_MIN = Math.log(MIN_MILES);
const LOG_MAX = Math.log(MAX_MILES);
const milesToSlider = (miles: number): number =>
  ((Math.log(miles) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 100;
const sliderToMiles = (pct: number): number =>
  Math.round(Math.exp(LOG_MIN + (pct / 100) * (LOG_MAX - LOG_MIN)) * 100) / 100;

/** Calculate zoom level to fit a circle of given radius in the map viewport */
function zoomForRadius(radiusMeters: number, lat = 36.7): number {
  const targetZoom = Math.log2(
    (156543.03392 * Math.cos((lat * Math.PI) / 180) * MAP_HEIGHT_PX * 0.4) / radiusMeters,
  );
  return Math.min(Math.max(Math.round(targetZoom * 10) / 10, 1), 20);
}

interface Suggestion {
  place_id: string;
  description: string;
  structured_formatting?: { main_text: string };
}

export interface LocationPickerResult {
  lat: number;
  lng: number;
  radiusMeters: number;
  /** Address text if resolved from Places search */
  address?: string;
  /** Place ID if resolved from Places search */
  placeId?: string;
  /** House number parsed from Places structured_formatting (e.g. "2119") */
  houseNumber?: string;
  /** Street name parsed from Places structured_formatting (e.g. "Floral Avenue") */
  streetName?: string;
}

interface LocationPickerProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (result: LocationPickerResult) => void;
  /** Initial map center */
  center?: { lat: number; lng: number };
  /** Existing marker position if editing */
  initialMarker?: { lat: number; lng: number };
  /** Initial radius in meters */
  initialRadius?: number;
  /** Show radius slider (for project location, not address pin drops) */
  showRadius?: boolean;
  /** Pre-populate the search field (e.g. previously picked address) */
  initialAddress?: string;
}

const DEFAULT_CENTER = { lat: 36.7378, lng: -119.7871 }; // Fresno

function RadiusCircle({
  center,
  radius,
}: {
  center: { lat: number; lng: number };
  radius: number;
}) {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map) return;

    if (!circleRef.current) {
      circleRef.current = new google.maps.Circle({
        map,
        center,
        radius,
        fillColor: "#1e3a5f",
        fillOpacity: 0.08,
        strokeColor: "#1e3a5f",
        strokeOpacity: 0.4,
        strokeWeight: 2,
      });
    } else {
      circleRef.current.setCenter(center);
      circleRef.current.setRadius(radius);
    }

    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, [map, center, radius]);

  return null;
}

export function LocationPicker({
  open,
  onClose,
  onConfirm,
  center,
  initialMarker,
  initialRadius,
  showRadius = false,
  initialAddress,
}: LocationPickerProps) {
  const apiKey = useMapsApiKey();
  // GPS fallback when no center or marker provided
  const [gpsCenter, setGpsCenter] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    if (center || initialMarker || !open) return;
    // Shared permissions cache — a cache hit (e.g. the address input
    // already obtained a fix) returns instantly without prompting.
    void getCurrentPosition({ highAccuracy: false }).then((pos) => {
      if (!pos) return;
      setGpsCenter({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    });
  }, [center, initialMarker, open]);

  const startCenter = initialMarker ?? center ?? gpsCenter ?? DEFAULT_CENTER;
  const [markerPos, setMarkerPos] = useState(startCenter);
  const [mapCenter, setMapCenter] = useState(startCenter);
  const initialMiles = initialRadius ? initialRadius / METERS_PER_MILE : DEFAULT_MILES;
  const [zoom, setZoom] = useState(
    showRadius
      ? zoomForRadius(initialMiles * METERS_PER_MILE, startCenter.lat)
      : initialMarker
        ? 16
        : center
          ? 13
          : 10,
  );
  const [searchValue, setSearchValue] = useState(initialAddress ?? "");
  const [searching, setSearching] = useState(false);
  const [resolvedAddress, setResolvedAddress] = useState<string | undefined>();
  const [resolvedPlaceId, setResolvedPlaceId] = useState<string | undefined>();
  const [resolvedHouseNumber, setResolvedHouseNumber] = useState<string | undefined>();
  const [resolvedStreetName, setResolvedStreetName] = useState<string | undefined>();
  const [radiusMiles, setRadiusMilesRaw] = useState(initialMiles);
  const zoomDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setRadiusMiles = (miles: number) => {
    setRadiusMilesRaw(miles);
    if (showRadius) {
      if (zoomDebounceRef.current) clearTimeout(zoomDebounceRef.current);
      zoomDebounceRef.current = setTimeout(() => {
        setZoom(zoomForRadius(miles * METERS_PER_MILE, markerPos.lat));
      }, 150);
    }
  };
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const radiusMeters = radiusMiles * METERS_PER_MILE;

  const handleDragEnd = useCallback((e: google.maps.MapMouseEvent) => {
    if (e.latLng) {
      setMarkerPos({ lat: e.latLng.lat(), lng: e.latLng.lng() });
      setResolvedAddress(undefined);
      setResolvedPlaceId(undefined);
      setResolvedHouseNumber(undefined);
      setResolvedStreetName(undefined);
    }
  }, []);

  const handleMapClick = useCallback(
    (e: { detail: { latLng: google.maps.LatLngLiteral | null } }) => {
      if (e.detail.latLng) {
        setMarkerPos({ lat: e.detail.latLng.lat, lng: e.detail.latLng.lng });
        setResolvedAddress(undefined);
        setResolvedPlaceId(undefined);
        setResolvedHouseNumber(undefined);
        setResolvedStreetName(undefined);
      }
    },
    [],
  );

  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const fetchSuggestions = useCallback(async (query: string) => {
    if (query.length < 3) {
      setSuggestions([]);
      return;
    }
    setSearching(true);
    try {
      const params = new URLSearchParams({ input: query, type: "any" });
      const res = await fetch(`/api/places/autocomplete?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { predictions: Suggestion[] };
        setSuggestions(data.predictions);
        setShowSuggestions(data.predictions.length > 0);
      }
    } catch {
      // Silent
    }
    setSearching(false);
  }, []);

  const selectSuggestion = useCallback(async (prediction: Suggestion) => {
    setShowSuggestions(false);
    setSearchValue(prediction.description);

    // Parse house number + street from structured_formatting
    const main = prediction.structured_formatting?.main_text ?? "";
    const match = main.match(/^(\d+\S*)\s+(.+)$/);
    setResolvedHouseNumber(match?.[1]);
    setResolvedStreetName(match?.[2] ?? (main || undefined));

    try {
      const detailRes = await fetch(
        `/api/places/details?placeId=${encodeURIComponent(prediction.place_id)}`,
      );
      if (detailRes.ok) {
        const coords = (await detailRes.json()) as { lat: number; lng: number };
        setMarkerPos({ lat: coords.lat, lng: coords.lng });
        setMapCenter({ lat: coords.lat, lng: coords.lng });
        setZoom(16);
        setResolvedAddress(prediction.description);
        setResolvedPlaceId(prediction.place_id);
      }
    } catch {
      // Silent
    }
  }, []);

  const handleSearchInput = (value: string) => {
    setSearchValue(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void fetchSuggestions(value);
    }, 500);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      // Select first suggestion on Enter
      if (suggestions.length > 0) {
        void selectSuggestion(suggestions[0]);
      } else {
        void fetchSuggestions(searchValue);
      }
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="relative bg-white rounded-lg shadow-xl w-full max-w-2xl">
          {/* Search bar with autocomplete */}
          <div className="p-4 border-b border-gray-200">
            <div role="search" onKeyDown={handleSearchKeyDown} className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <input
                type="text"
                value={searchValue}
                onChange={(e) => handleSearchInput(e.target.value)}
                onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                placeholder="Search address, city, cross street..."
                autoFocus
                className="w-full pl-10 pr-3 py-2.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
              />
              {searching && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                  Searching...
                </span>
              )}
              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-md shadow-lg z-10 max-h-48 overflow-y-auto">
                  {suggestions.map((s) => (
                    <button
                      key={s.place_id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void selectSuggestion(s)}
                      className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50 border-b border-gray-100 last:border-0"
                    >
                      {s.description}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Map */}
          <div className="h-96">
            {apiKey ? (
              <MapAPIProvider apiKey={apiKey} componentName="location-picker">
                <Map
                  center={mapCenter}
                  zoom={zoom}
                  onCenterChanged={(e) => setMapCenter(e.detail.center)}
                  onZoomChanged={(e) => setZoom(e.detail.zoom)}
                  mapId="location-picker"
                  onClick={handleMapClick}
                  className="w-full h-full"
                  gestureHandling="greedy"
                  zoomControl
                  streetViewControl={false}
                  fullscreenControl={false}
                >
                  <AdvancedMarker position={markerPos} draggable onDragEnd={handleDragEnd} />
                  {showRadius && <RadiusCircle center={markerPos} radius={radiusMeters} />}
                </Map>
              </MapAPIProvider>
            ) : (
              <div className="flex items-center justify-center h-full text-sm text-gray-500">
                Google Maps API key not configured (GOOGLE_MAPS_API_KEY_CLIENT)
              </div>
            )}
          </div>

          {/* Radius slider */}
          {showRadius && (
            <div className="px-4 pt-3 pb-1 border-t border-gray-200">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-gray-600">Project Area</span>
                <span className="text-xs text-gray-500">
                  {radiusMiles < 1
                    ? `${(radiusMiles * 5280).toFixed(0)} ft`
                    : `${radiusMiles.toFixed(1)} mi`}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={0.5}
                value={milesToSlider(radiusMiles)}
                onChange={(e) => setRadiusMiles(sliderToMiles(Number(e.target.value)))}
                className="w-full h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-[#1e3a5f]"
              />
              <div className="flex justify-between text-[10px] text-gray-400 mt-0.5">
                <span>{MIN_MILES} mi</span>
                <span>{MAX_MILES} mi</span>
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="p-4 border-t border-gray-200 flex items-center justify-between">
            <span className="text-xs text-gray-500">
              {markerPos.lat.toFixed(6)}, {markerPos.lng.toFixed(6)}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  onConfirm({
                    lat: markerPos.lat,
                    lng: markerPos.lng,
                    radiusMeters,
                    address: resolvedAddress,
                    placeId: resolvedPlaceId,
                    houseNumber: resolvedHouseNumber,
                    streetName: resolvedStreetName,
                  })
                }
                className="px-4 py-2 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] text-sm"
              >
                Confirm Location
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
