"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Lock, Unlock, MapPin, Archive, ArchiveRestore } from "lucide-react";
import { LocationPicker } from "@/components/ui/location-picker";
import { ClientCombobox, type ClientOption } from "@/components/ui/client-combobox";

interface ProjectActionsProps {
  projectId: number;
  currentName: string;
  currentClientId: number | null;
  currentClientName: string;
  currentLat: number;
  currentLng: number;
  currentCity: string;
  currentState: string;
  currentHouseNumber: string | null;
  currentStreetName: string | null;
  currentAddress: string | null;
  currentPlaceId: string | null;
  currentRadius: number;
  locationLocked: boolean;
  active: boolean;
}

export function ProjectActions({
  projectId,
  currentName,
  currentClientId,
  currentClientName,
  currentLat,
  currentLng,
  currentCity,
  currentState,
  currentHouseNumber,
  currentStreetName,
  currentAddress,
  currentPlaceId,
  currentRadius,
  locationLocked: initialLocationLocked,
  active: initialActive,
}: ProjectActionsProps) {
  const router = useRouter();
  const [isEditing, setIsEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isActive, setIsActive] = useState(initialActive);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Fetch clients for the combobox
  const [clients, setClients] = useState<ClientOption[]>([]);
  useEffect(() => {
    if (isEditing) {
      void fetch("/api/clients")
        .then((r) => r.json())
        .then((data: ClientOption[]) => setClients(data));
    }
  }, [isEditing]);

  // Form state
  const [name, setName] = useState(currentName);
  const [clientName, setClientName] = useState(currentClientName);
  const [clientId, setClientId] = useState(currentClientId);
  const [city, setCity] = useState(currentCity);
  const [state, setState] = useState(currentState);
  const [lat, setLat] = useState<number>(currentLat);
  const [lng, setLng] = useState<number>(currentLng);
  const [radius, setRadius] = useState<number>(currentRadius);
  const [houseNumber, setHouseNumber] = useState<string | null>(currentHouseNumber);
  const [streetName, setStreetName] = useState<string | null>(currentStreetName);
  const [address, setAddress] = useState<string | null>(currentAddress);
  const [placeId, setPlaceId] = useState<string | null>(currentPlaceId);
  const [locationLocked, setLocationLocked] = useState(initialLocationLocked);
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  const resetForm = () => {
    setName(currentName);
    setClientName(currentClientName);
    setClientId(currentClientId);
    setCity(currentCity);
    setState(currentState);
    setHouseNumber(currentHouseNumber);
    setStreetName(currentStreetName);
    setAddress(currentAddress);
    setPlaceId(currentPlaceId);
    setRadius(currentRadius);
    setLocationLocked(initialLocationLocked);
    setError(null);
  };

  const handleSave = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          clientId,
          city: city.trim(),
          state: state.trim(),
          latitude: lat,
          longitude: lng,
          houseNumber: houseNumber || null,
          streetName: streetName || null,
          address: address || null,
          placeId: placeId || null,
          radius,
          locationLocked,
        }),
      });

      const data = (await res.json()) as { detail?: string };

      if (!res.ok) {
        throw new Error(data.detail ?? "Failed to update");
      }

      setSuccess("Saved");
      setIsEditing(false);

      router.refresh();
      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Action buttons */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        {success && <span className="text-sm text-green-600 hidden sm:inline">{success}</span>}
        <button
          onClick={() => {
            const next = !isActive;
            setIsActive(next);
            void fetch(`/api/projects/${projectId}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ active: next }),
            }).then(() => router.refresh());
          }}
          className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 transition-colors min-h-11 sm:min-h-0"
          title={isActive ? "Archive project" : "Unarchive project"}
        >
          {isActive ? (
            <Archive className="w-5 h-5 sm:w-4 sm:h-4" />
          ) : (
            <ArchiveRestore className="w-5 h-5 sm:w-4 sm:h-4" />
          )}
          <span className="hidden sm:inline">{isActive ? "Archive" : "Unarchive"}</span>
        </button>
        <button
          onClick={() => {
            resetForm();
            setIsEditing(true);
            setSuccess(null);
          }}
          className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] transition-colors min-h-11 sm:min-h-0"
          title="Edit"
        >
          <Pencil className="w-5 h-5 sm:w-4 sm:h-4" />
          <span className="hidden sm:inline">Edit</span>
        </button>
      </div>

      {/* Edit Modal */}
      {isEditing && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => {
              setIsEditing(false);
              resetForm();
            }}
          />
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="relative bg-white rounded-lg shadow-xl max-w-md w-full p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Edit Project</h3>
              {error && (
                <div className="mb-4 p-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md">
                  {error}
                </div>
              )}
              <div className="space-y-4">
                {/* Name */}
                <div>
                  <label
                    htmlFor="edit-name"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    id="edit-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                  />
                </div>

                {/* Client */}
                <ClientCombobox
                  clients={clients}
                  value={clientName}
                  onChange={(cName, cId) => {
                    setClientName(cName);
                    if (cId) {
                      setClientId(cId);
                    } else if (cName.trim()) {
                      void fetch("/api/clients", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ name: cName.trim() }),
                      })
                        .then((r) => r.json())
                        .then((data: { id: number }) => setClientId(data.id));
                    }
                  }}
                />

                {/* Location */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Location <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowLocationPicker(true)}
                    className="w-full px-3 py-2 border border-green-300 bg-green-50/30 rounded-md text-sm text-left flex items-center gap-2"
                  >
                    <MapPin className="h-4 w-4 shrink-0" />
                    {[[houseNumber, streetName].filter(Boolean).join(" "), city, state]
                      .filter(Boolean)
                      .join(", ")}
                  </button>
                  <LocationPicker
                    open={showLocationPicker}
                    onClose={() => setShowLocationPicker(false)}
                    center={{ lat, lng }}
                    initialMarker={{ lat, lng }}
                    initialRadius={radius}
                    showRadius
                    initialAddress={address ?? undefined}
                    onConfirm={(result) => {
                      setShowLocationPicker(false);
                      setLat(result.lat);
                      setLng(result.lng);
                      setRadius(result.radiusMeters);
                      setHouseNumber(result.houseNumber ?? null);
                      setStreetName(result.streetName ?? null);
                      setAddress(result.address ?? null);
                      setPlaceId(result.placeId ?? null);
                      void fetch(`/api/places/reverse-geocode?lat=${result.lat}&lng=${result.lng}`)
                        .then((r) => r.json())
                        .then((geo: { city: string | null; state: string | null }) => {
                          if (geo.city) setCity(geo.city);
                          if (geo.state) setState(geo.state);
                        });
                    }}
                  />
                </div>

                {/* Lock location toggle */}
                <button
                  type="button"
                  onClick={() => setLocationLocked(!locationLocked)}
                  className={`flex items-center gap-2 text-sm font-medium ${
                    locationLocked
                      ? "text-amber-600 hover:text-amber-700"
                      : "text-gray-500 hover:text-gray-700"
                  }`}
                >
                  {locationLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                  {locationLocked ? "Location locked" : "Location unlocked"}
                </button>
                <p className="text-xs text-gray-500 -mt-3">
                  {locationLocked
                    ? "Operators cannot change this project's location."
                    : "Operators can suggest a different location."}
                </p>
              </div>
              <div className="flex gap-2 mt-6">
                <button
                  onClick={() => void handleSave()}
                  disabled={loading || !name.trim()}
                  className="flex-1 px-4 py-2 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] disabled:opacity-50"
                >
                  {loading ? "Saving..." : "Save Changes"}
                </button>
                <button
                  onClick={() => {
                    setIsEditing(false);
                    resetForm();
                  }}
                  disabled={loading}
                  className="px-4 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
