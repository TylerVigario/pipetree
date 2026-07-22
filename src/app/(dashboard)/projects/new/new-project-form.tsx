"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { ClientCombobox, type ClientOption } from "@/components/ui/client-combobox";
import { LocationPicker } from "@/components/ui/location-picker";

interface NewProjectFormProps {
  clients: ClientOption[];
}

interface ProjectFormValues {
  name: string;
  clientName: string;
  clientId: number | null;
  lat: number | null;
  lng: number | null;
  radius: number;
  city: string;
  state: string;
  houseNumber: string | null;
  streetName: string | null;
  address: string | null;
  placeId: string | null;
}

export function NewProjectForm({ clients }: NewProjectFormProps) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { isSubmitting },
  } = useForm<ProjectFormValues>({
    defaultValues: {
      name: "",
      clientName: "",
      clientId: null,
      lat: null,
      lng: null,
      radius: 804.672,
      city: "",
      state: "",
      houseNumber: null,
      streetName: null,
      address: null,
      placeId: null,
    },
  });
  const [showMap, setShowMap] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, clientName, lat, lng, radius, city, state, houseNumber, streetName, address] =
    useWatch({
      control,
      name: [
        "name",
        "clientName",
        "lat",
        "lng",
        "radius",
        "city",
        "state",
        "houseNumber",
        "streetName",
        "address",
      ],
    });

  const locationSummary = lat
    ? [[houseNumber, streetName].filter(Boolean).join(" "), city, state].filter(Boolean).join(", ")
    : null;

  const onValid = async (values: ProjectFormValues) => {
    setError(null);

    if (!values.name.trim()) {
      setError("Project name is required");
      return;
    }
    if (values.lat === null) {
      setError("Please set the project location on the map");
      return;
    }

    let resolvedCity = values.city;
    let resolvedState = values.state;
    if (!resolvedCity || !resolvedState) {
      try {
        const res = await fetch(`/api/places/reverse-geocode?lat=${values.lat}&lng=${values.lng}`);
        const geo = (await res.json()) as { city: string | null; state: string | null };
        resolvedCity = geo.city ?? "";
        resolvedState = geo.state ?? "";
        setValue("city", resolvedCity);
        setValue("state", resolvedState);
      } catch {
        // silent
      }
      if (!resolvedCity || !resolvedState) {
        setError("Could not determine city from location. Please try again.");
        return;
      }
    }

    try {
      let resolvedClientId = values.clientId;
      if (!resolvedClientId && values.clientName.trim()) {
        const clientRes = await fetch("/api/clients", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: values.clientName.trim() }),
        });
        const clientData = (await clientRes.json()) as { id: number; detail?: string };
        if (clientRes.ok) resolvedClientId = clientData.id;
      }

      if (!resolvedClientId) {
        setError("Client is required");
        return;
      }

      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name.trim().toUpperCase(),
          clientId: resolvedClientId,
          city: resolvedCity,
          state: resolvedState,
          latitude: values.lat,
          longitude: values.lng,
          radius: values.radius,
          houseNumber: values.houseNumber,
          streetName: values.streetName,
          address: values.address,
          placeId: values.placeId,
        }),
      });

      const data = (await res.json()) as { id: number; detail?: string };
      if (!res.ok) {
        setError(data.detail ?? "Failed to create project");
        return;
      }

      router.push(`/projects/${data.id}`);
    } catch {
      setError("Failed to create project");
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(onValid)(e)}
      className="space-y-4 rounded-lg border border-gray-200 bg-white p-6"
    >
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div>
        <label htmlFor="project-name" className="block text-sm font-medium text-gray-700 mb-1">
          Project Name <span className="text-red-500">*</span>
        </label>
        <input
          id="project-name"
          type="text"
          {...register("name")}
          placeholder="e.g. RIVERDALE TIGER BLOCK"
          required
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
        />
      </div>

      <ClientCombobox
        clients={clients}
        value={clientName}
        onChange={(n, id) => {
          setValue("clientName", n);
          setValue("clientId", id);
        }}
        required
      />

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Location <span className="text-red-500">*</span>
        </label>
        <button
          type="button"
          onClick={() => setShowMap(true)}
          className={`w-full px-3 py-2 border rounded-md text-sm text-left flex items-center gap-2 ${
            lat
              ? "border-green-300 bg-green-50/30 text-gray-900"
              : "border-gray-300 text-gray-500 hover:bg-gray-50"
          }`}
        >
          <MapPin className="h-4 w-4 shrink-0" />
          {locationSummary ?? "Set project location on map..."}
        </button>
        <LocationPicker
          open={showMap}
          onClose={() => setShowMap(false)}
          center={lat && lng ? { lat, lng } : undefined}
          initialMarker={lat && lng ? { lat, lng } : undefined}
          initialRadius={radius}
          showRadius
          initialAddress={address ?? undefined}
          onConfirm={(result) => {
            setShowMap(false);
            setValue("lat", result.lat);
            setValue("lng", result.lng);
            setValue("radius", result.radiusMeters);
            setValue("houseNumber", result.houseNumber ?? null);
            setValue("streetName", result.streetName ?? null);
            setValue("address", result.address ?? null);
            setValue("placeId", result.placeId ?? null);
            void fetch(`/api/places/reverse-geocode?lat=${result.lat}&lng=${result.lng}`)
              .then((r) => r.json())
              .then((geo: { city: string | null; state: string | null }) => {
                setValue("city", geo.city ?? "");
                setValue("state", geo.state ?? "");
              });
          }}
        />
      </div>

      <button
        type="submit"
        disabled={isSubmitting || !name.trim() || lat === null}
        className="w-full rounded-md bg-[#1e3a5f] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#2a4d7a] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        {isSubmitting ? "Creating..." : "Create Project"}
      </button>
    </form>
  );
}
