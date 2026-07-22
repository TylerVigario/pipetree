"use client";

import { useState, useMemo } from "react";
import { Map, AdvancedMarker } from "@vis.gl/react-google-maps";
import { MapAPIProvider } from "@/components/ui/map-api-provider";
import { useMapsApiKey } from "@/components/maps-api-key-context";
import type { LateralStatus } from "@/lib/infrastructure/pipe-tree";

interface CompletionMapProps {
  center: { lat: number; lng: number };
  laterals: LateralStatus[];
}

interface AddressPin {
  key: string;
  address: string;
  lat: number;
  lng: number;
  status: "complete" | "incomplete" | "not_started";
  lateralCount: number;
  completeCount: number;
}

const PIN_COLORS: Record<string, string> = {
  complete: "#16a34a",
  incomplete: "#f59e0b",
  not_started: "#9ca3af",
};

function zoomForRadius(radiusMeters: number, lat = 36.7): number {
  return Math.min(
    Math.max(
      Math.round(
        Math.log2((156543.03392 * Math.cos((lat * Math.PI) / 180) * 384 * 0.4) / radiusMeters) * 10,
      ) / 10,
      1,
    ),
    20,
  );
}

export function CompletionMap({ center, laterals }: CompletionMapProps) {
  const apiKey = useMapsApiKey();
  const [selectedPin, setSelectedPin] = useState<AddressPin | null>(null);

  const pins = useMemo(() => {
    const pinMap: Record<string, AddressPin> = {};

    for (const lat of laterals) {
      if (!lat.property.houseNumber || !lat.property.streetName) continue;
      const key = `${lat.property.id}|${lat.building ?? ""}`;

      if (!pinMap[key]) {
        pinMap[key] = {
          key,
          address:
            [lat.property.houseNumber, lat.property.streetName].filter(Boolean).join(" ") +
            (lat.building ? ` (${lat.building})` : ""),
          lat: lat.property.latitude ?? 0,
          lng: lat.property.longitude ?? 0,
          status: "complete",
          lateralCount: 0,
          completeCount: 0,
        };
      }

      const pin = pinMap[key];
      if (pin.lat === 0 && lat.property.latitude) {
        pin.lat = lat.property.latitude;
        pin.lng = lat.property.longitude ?? 0;
      }
      pin.lateralCount++;
      if (lat.status === "complete") pin.completeCount++;
    }

    // Derive status
    for (const pin of Object.values(pinMap)) {
      if (pin.completeCount === pin.lateralCount) {
        pin.status = "complete";
      } else if (pin.completeCount > 0) {
        pin.status = "incomplete";
      } else {
        pin.status = "not_started";
      }
    }

    return Object.values(pinMap).filter((p) => p.lat !== 0 && p.lng !== 0);
  }, [laterals]);

  // Zoom to fit all pins
  let mapCenter = center;
  let zoom = 17;
  if (pins.length > 0) {
    let minLat = Infinity,
      maxLat = -Infinity,
      minLng = Infinity,
      maxLng = -Infinity;
    for (const p of pins) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    mapCenter = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
    const latSpread = (maxLat - minLat) * 111320;
    const lngSpread = (maxLng - minLng) * 111320 * Math.cos((mapCenter.lat * Math.PI) / 180);
    const spread = Math.max(latSpread, lngSpread, 50);
    zoom = Math.min(zoomForRadius(spread / 2, mapCenter.lat) + 1, 18);
  }

  if (!apiKey) {
    return (
      <div className="bg-white rounded-lg shadow p-8 text-center text-sm text-gray-500">
        Google Maps API key not configured
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg shadow overflow-hidden">
      <div className="h-150">
        <MapAPIProvider apiKey={apiKey} componentName="completion-map">
          <Map
            defaultCenter={mapCenter}
            defaultZoom={zoom}
            mapId="location-picker"
            className="w-full h-full"
            gestureHandling="cooperative"
            zoomControl
            streetViewControl={false}
            fullscreenControl={false}
          >
            {pins.map((pin) => (
              <AdvancedMarker
                key={pin.key}
                position={{ lat: pin.lat, lng: pin.lng }}
                onClick={() => setSelectedPin(pin)}
              >
                <div
                  className="flex items-center justify-center rounded-full border-2 border-white shadow-md text-white text-[10px] font-bold cursor-pointer"
                  style={{
                    backgroundColor: PIN_COLORS[pin.status] ?? "#9ca3af",
                    width: 28,
                    height: 28,
                  }}
                >
                  {pin.completeCount}/{pin.lateralCount}
                </div>
              </AdvancedMarker>
            ))}
          </Map>
        </MapAPIProvider>
      </div>

      {/* Selected pin info */}
      {selectedPin && (
        <div className="px-4 py-3 border-t border-gray-200 flex items-center justify-between">
          <div>
            <div className="font-medium text-gray-900">{selectedPin.address}</div>
            <div className="text-sm text-gray-500">
              {selectedPin.completeCount}/{selectedPin.lateralCount} lateral
              {selectedPin.lateralCount > 1 ? "s" : ""} complete
            </div>
          </div>
          <button
            onClick={() => setSelectedPin(null)}
            className="text-sm text-gray-400 hover:text-gray-600"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}
