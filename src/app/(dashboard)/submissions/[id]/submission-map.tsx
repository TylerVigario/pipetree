"use client";

import { useMemo } from "react";
import { Map, AdvancedMarker } from "@vis.gl/react-google-maps";
import { MapAPIProvider } from "@/components/ui/map-api-provider";
import { Modal } from "@/components/ui/modal";
import { X } from "lucide-react";
import { useMapsApiKey } from "@/components/maps-api-key-context";
import type { MapPin, MapPinState } from "@/lib/submissions/submission-map-pins";

interface SubmissionMapProps {
  open: boolean;
  onClose: () => void;
  pins: MapPin[];
  projectCenter: { lat: number; lng: number } | null;
}

/**
 * Pin color + size per state. Precedence lives on the server
 * (submission-map-pins.ts); this module just renders the chosen state.
 * See docs/ if/when that spec lands — for now the rationale is in
 * submission-map-pins.ts.
 */
const PIN_STYLE: Record<
  MapPinState,
  { bg: string; border: string; text: string; size: number; zIndex: number }
> = {
  target: { bg: "#2563eb", border: "#ffffff", text: "#ffffff", size: 44, zIndex: 5 },
  blocker: { bg: "#dc2626", border: "#ffffff", text: "#ffffff", size: 36, zIndex: 4 },
  today: { bg: "#ffffff", border: "#1e3a5f", text: "#1e3a5f", size: 36, zIndex: 3 },
  prior_complete: { bg: "#16a34a", border: "#ffffff", text: "#ffffff", size: 32, zIndex: 2 },
  incomplete: { bg: "#9ca3af", border: "#ffffff", text: "#ffffff", size: 32, zIndex: 1 },
};

export function SubmissionMap({ open, onClose, pins, projectCenter }: SubmissionMapProps) {
  const apiKey = useMapsApiKey();
  const target = useMemo(() => pins.find((p) => p.state === "target") ?? null, [pins]);

  const center = target
    ? { lat: target.lat, lng: target.lng }
    : (projectCenter ?? { lat: 36.7, lng: -119.8 });

  if (!open) return null;

  if (!apiKey) {
    return (
      <Modal open={open} onClose={onClose} className="max-w-lg">
        <p className="text-sm text-gray-500 text-center">Google Maps API key not configured</p>
      </Modal>
    );
  }

  return (
    <div className="fixed inset-0 z-50">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <div className="fixed inset-3 sm:inset-6 lg:inset-12 z-50 flex flex-col rounded-lg overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between bg-white px-4 py-2 border-b border-gray-200">
          <span className="text-sm font-medium text-gray-700">
            {target ? target.address : "Project area"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-gray-100 transition-colors"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>
        <div className="flex-1 min-h-0 relative">
          <MapAPIProvider apiKey={apiKey} componentName="submission-map">
            <Map
              defaultCenter={center}
              defaultZoom={19}
              // Hybrid keeps house-number labels overlaid on satellite,
              // which is the whole point on the submission editor. Clamp
              // the user past the satellite-tile cliff — past zoom 20
              // many rural areas have no aerial coverage and Google
              // renders "Sorry, we have no imagery here." in place of
              // the tiles.
              maxZoom={20}
              mapTypeId="hybrid"
              mapId="location-picker"
              className="w-full h-full"
              gestureHandling="greedy"
              zoomControl
              streetViewControl
              fullscreenControl={false}
              mapTypeControl
            >
              {pins.map((pin) => {
                const style = PIN_STYLE[pin.state];
                return (
                  <AdvancedMarker
                    key={pin.propertyId}
                    position={{ lat: pin.lat, lng: pin.lng }}
                    zIndex={style.zIndex}
                    title={`${pin.address} — ${pin.doneCount}/${pin.totalCount}`}
                  >
                    <div
                      className="flex items-center justify-center rounded-full shadow-lg"
                      style={{
                        backgroundColor: style.bg,
                        color: style.text,
                        width: style.size,
                        height: style.size,
                        border: `2px solid ${style.border}`,
                        fontSize: pin.totalCount >= 10 ? "10px" : "12px",
                        fontWeight: 700,
                        lineHeight: 1,
                      }}
                    >
                      {pin.totalCount > 0 ? `${pin.doneCount}/${pin.totalCount}` : ""}
                    </div>
                  </AdvancedMarker>
                );
              })}
            </Map>
          </MapAPIProvider>

          {/* Legend */}
          <div className="absolute bottom-3 left-3 bg-white/95 rounded-md shadow-md px-3 py-2 text-xs space-y-1 max-w-40">
            <LegendRow color="#2563eb" label="Current address" />
            <LegendRow color="#dc2626" label="Has blocker" />
            <LegendRow color="#ffffff" borderColor="#1e3a5f" textColor="#1e3a5f" label="Today" />
            <LegendRow color="#16a34a" label="Done prior" />
            <LegendRow color="#9ca3af" label="Incomplete" />
          </div>
        </div>
      </div>
    </div>
  );
}

function LegendRow({
  color,
  label,
  borderColor,
  textColor,
}: {
  color: string;
  label: string;
  borderColor?: string;
  textColor?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span
        className="inline-block rounded-full"
        style={{
          width: 12,
          height: 12,
          backgroundColor: color,
          border: `1.5px solid ${borderColor ?? color}`,
        }}
      />
      <span className="text-gray-700" style={{ color: textColor }}>
        {label}
      </span>
    </div>
  );
}
