"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { DatePicker } from "@/components/ui/date-picker";
import { ProjectCombobox } from "@/components/ui/project-combobox";
import { LocationPicker } from "@/components/ui/location-picker";
import { ClientCombobox } from "@/components/ui/client-combobox";
import { MapPin } from "lucide-react";
import { parse } from "date-fns";
import type { CachedProject, CachedTruck, CachedClient } from "@/lib/cached-data";
import { OperatorsSelector } from "@/components/ui/operators-selector";

const DRAFT_STORAGE_KEY = "pipetree:new-submission-draft";

interface DraftState {
  workDate?: string;
  projectName?: string;
  projectId?: number | null;
  truckId?: number;
  selectedUserId?: number;
  collaboratorUserIds?: number[];
  newProjectCity?: string;
  newProjectState?: string;
  newProjectLat?: number | null;
  newProjectLng?: number | null;
  newProjectRadius?: number;
  newProjectHouseNumber?: string | null;
  newProjectStreetName?: string | null;
  newProjectAddress?: string | null;
  newProjectPlaceId?: string | null;
  newClientName?: string;
  newClientId?: number | null;
}

// Form field state — mirrors DraftState plus the always-present fields.
interface DailyFormValues {
  workDate: string;
  projectName: string;
  projectId: number | null;
  truckId: number;
  selectedUserId: number | undefined;
  collaboratorUserIds: number[];
  newProjectCity: string;
  newProjectState: string;
  newProjectLat: number | null;
  newProjectLng: number | null;
  newProjectRadius: number;
  newProjectHouseNumber: string | null;
  newProjectStreetName: string | null;
  newProjectAddress: string | null;
  newProjectPlaceId: string | null;
  newClientName: string;
  newClientId: number | null;
}

function readDraft(): DraftState {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as DraftState) : {};
  } catch {
    return {};
  }
}

function clearDraft() {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(DRAFT_STORAGE_KEY);
}

interface Operator {
  id: number;
  name: string;
}

interface NewDailyFormProps {
  projects: CachedProject[];
  clients: CachedClient[];
  trucks: CachedTruck[];
  initialDate: string;
  operators?: Operator[];
  isPmPlus?: boolean;
  currentUserId?: number;
  defaultTruckId?: number;
}

export function NewDailyForm({
  projects,
  clients,
  trucks,
  initialDate,
  operators,
  isPmPlus,
  currentUserId,
  defaultTruckId,
}: NewDailyFormProps) {
  const router = useRouter();
  // Rehydrate from sessionStorage so OS-level app switches / tab swaps
  // don't wipe typed progress. Read once at mount and seed RHF's
  // defaultValues — SSR guard lives in readDraft.
  const draft = readDraft();
  const defaultTruckInList =
    defaultTruckId && trucks.some((t) => t.id === defaultTruckId) ? defaultTruckId : undefined;

  const {
    handleSubmit,
    control,
    setValue,
    getValues,
    formState: { isSubmitting },
  } = useForm<DailyFormValues>({
    defaultValues: {
      workDate: draft.workDate ?? initialDate,
      projectName: draft.projectName ?? "",
      projectId: draft.projectId ?? null,
      truckId: draft.truckId ?? defaultTruckInList ?? trucks[0]?.id ?? 0,
      selectedUserId: draft.selectedUserId ?? currentUserId,
      collaboratorUserIds: draft.collaboratorUserIds ?? [],
      newProjectCity: draft.newProjectCity ?? "",
      newProjectState: draft.newProjectState ?? "",
      newProjectLat: draft.newProjectLat ?? null,
      newProjectLng: draft.newProjectLng ?? null,
      newProjectRadius: draft.newProjectRadius ?? 804.672,
      newProjectHouseNumber: draft.newProjectHouseNumber ?? null,
      newProjectStreetName: draft.newProjectStreetName ?? null,
      newProjectAddress: draft.newProjectAddress ?? null,
      newProjectPlaceId: draft.newProjectPlaceId ?? null,
      newClientName: draft.newClientName ?? "",
      newClientId: draft.newClientId ?? null,
    },
  });

  const [error, setError] = useState<string | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  const [
    workDate,
    projectName,
    projectId,
    truckId,
    selectedUserId,
    collaboratorUserIds,
    newProjectCity,
    newProjectState,
    newProjectLat,
    newProjectLng,
    newProjectRadius,
    newProjectHouseNumber,
    newProjectStreetName,
    newProjectAddress,
    newProjectPlaceId,
    newClientName,
    newClientId,
  ] = useWatch({
    control,
    name: [
      "workDate",
      "projectName",
      "projectId",
      "truckId",
      "selectedUserId",
      "collaboratorUserIds",
      "newProjectCity",
      "newProjectState",
      "newProjectLat",
      "newProjectLng",
      "newProjectRadius",
      "newProjectHouseNumber",
      "newProjectStreetName",
      "newProjectAddress",
      "newProjectPlaceId",
      "newClientName",
      "newClientId",
    ],
  });

  // Persist on every field change. One write per change batch — cheap
  // and the whole draft is small. No debounce needed.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const payload: DraftState = {
      workDate,
      projectName,
      projectId,
      truckId,
      selectedUserId,
      collaboratorUserIds,
      newProjectCity,
      newProjectState,
      newProjectLat,
      newProjectLng,
      newProjectRadius,
      newProjectHouseNumber,
      newProjectStreetName,
      newProjectAddress,
      newProjectPlaceId,
      newClientName,
      newClientId,
    };
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
  }, [
    workDate,
    projectName,
    projectId,
    truckId,
    selectedUserId,
    collaboratorUserIds,
    newProjectCity,
    newProjectState,
    newProjectLat,
    newProjectLng,
    newProjectRadius,
    newProjectHouseNumber,
    newProjectStreetName,
    newProjectAddress,
    newProjectPlaceId,
    newClientName,
    newClientId,
  ]);

  const isNewProject = projectName.trim().length > 0 && projectId === null;

  // Owner change handler — also prunes the new owner from the
  // collaborator list if they were previously selected as a
  // collaborator. Otherwise the hidden id persists in the session
  // draft and confuses re-edits, even though the POST body filters
  // it out.
  function changeOwner(next: number | undefined) {
    setValue("selectedUserId", next);
    if (next != null) {
      const current = getValues("collaboratorUserIds");
      if (current.includes(next)) {
        setValue(
          "collaboratorUserIds",
          current.filter((id) => id !== next),
        );
      }
    }
  }

  async function onValid(values: DailyFormValues) {
    if (!values.workDate || !values.projectName.trim()) return;

    const newProject = values.projectName.trim().length > 0 && values.projectId === null;

    // If new project, require location (pin must be set)
    if (newProject && values.newProjectLat === null) {
      setError("Please set the project location on the map");
      return;
    }

    // Ensure city/state are resolved from the pin location
    let city = values.newProjectCity;
    let state = values.newProjectState;
    if (newProject && values.newProjectLat !== null && (!city || !state)) {
      try {
        const geoRes = await fetch(
          `/api/places/reverse-geocode?lat=${values.newProjectLat}&lng=${values.newProjectLng}`,
        );
        const geo = (await geoRes.json()) as { city: string | null; state: string | null };
        city = geo.city ?? "";
        state = geo.state ?? "";
        setValue("newProjectCity", city);
        setValue("newProjectState", state);
      } catch {
        // silent
      }
      if (!city || !state) {
        setError("Could not determine city from location. Please try again.");
        return;
      }
    }

    setError(null);

    try {
      // If new project, create client if needed, then project
      let resolvedProjectId = values.projectId;
      if (newProject) {
        let resolvedClientId = values.newClientId;
        if (!resolvedClientId && values.newClientName.trim()) {
          const clientRes = await fetch("/api/clients", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: values.newClientName.trim() }),
          });
          const clientData = (await clientRes.json()) as { id: number; detail?: string };
          if (clientRes.ok) resolvedClientId = clientData.id;
        }

        const projRes = await fetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: values.projectName,
            clientId: resolvedClientId,
            city,
            state,
            latitude: values.newProjectLat,
            longitude: values.newProjectLng,
            radius: values.newProjectRadius,
            houseNumber: values.newProjectHouseNumber,
            streetName: values.newProjectStreetName,
            address: values.newProjectAddress,
            placeId: values.newProjectPlaceId,
          }),
        });

        const projData = (await projRes.json()) as { id: number; detail?: string };
        if (!projRes.ok) {
          setError(projData.detail ?? "Failed to create project");
          return;
        }
        resolvedProjectId = projData.id;
      }

      // Exclude the owner from collaboratorUserIds defensively — the
      // backend rejects "owner as collaborator" but stripping here
      // keeps the wire payload truthful even if the UI lets a weird
      // state slip through.
      const ownerId = values.selectedUserId ?? currentUserId;
      const filteredCollaborators = values.collaboratorUserIds.filter((id) => id !== ownerId);

      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workDate: values.workDate,
          ...(resolvedProjectId
            ? { projectId: resolvedProjectId }
            : { projectName: values.projectName }),
          truckId: values.truckId,
          ...(values.selectedUserId ? { userId: values.selectedUserId } : {}),
          ...(filteredCollaborators.length > 0
            ? { collaboratorUserIds: filteredCollaborators }
            : {}),
        }),
      });

      if (!res.ok) {
        const data = (await res.json()) as { detail?: string; id?: number };
        if (res.status === 409 && data.id) {
          clearDraft();
          router.push(`/submissions/${data.id}`);
          return;
        }
        setError(data.detail ?? "Failed to create submission");
        return;
      }

      const log = (await res.json()) as { id: number };
      clearDraft();
      router.push(`/submissions/${log.id}`);
    } catch {
      setError("Failed to create submission");
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(onValid)(e)}
      className="space-y-4 rounded-lg border border-gray-200 bg-white p-6"
    >
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {/* Operators — one multi-operator selector. Owner is the first
          chip (PM picks; non-PM is locked to themselves). Collaborators
          (additional operators with edit access) are added
          via the dropdown at the end. */}
      {operators && operators.length > 0 && (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Operators</label>
          <p className="text-xs text-gray-500 mb-2">
            Owner is the primary operator; collaborators have edit access.
          </p>
          <OperatorsSelector
            operators={operators}
            ownerId={selectedUserId ?? currentUserId ?? 0}
            collaboratorIds={collaboratorUserIds}
            currentUserId={currentUserId}
            canPickOwner={!!isPmPlus}
            canManageCollaborators={true}
            onChangeOwner={(id) => changeOwner(id)}
            onAddCollaborator={(id) => {
              const current = getValues("collaboratorUserIds");
              if (!current.includes(id)) setValue("collaboratorUserIds", [...current, id]);
            }}
            onRemoveCollaborator={(id) =>
              setValue(
                "collaboratorUserIds",
                getValues("collaboratorUserIds").filter((x) => x !== id),
              )
            }
          />
        </div>
      )}

      {/* Date */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Work Date <span className="text-red-500">*</span>
        </label>
        <DatePicker
          value={workDate}
          onChange={(v) => setValue("workDate", v)}
          maxDate={parse(initialDate, "yyyy-MM-dd", new Date())}
          placeholder="Select work date"
        />
      </div>

      {/* Truck */}
      <div>
        <label htmlFor="truck" className="block text-sm font-medium text-gray-700 mb-1">
          Truck
        </label>
        <select
          id="truck"
          value={truckId}
          onChange={(e) => setValue("truckId", Number(e.target.value))}
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
        >
          {trucks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>

      {/* Project */}
      <ProjectCombobox
        projects={projects.filter((p) => p.active)}
        value={projectName}
        onChange={(name, id) => {
          setValue("projectName", name);
          setValue("projectId", id);
          // Reset new project fields when switching to an existing project
          if (id !== null) {
            setValue("newClientName", "");
            setValue("newClientId", null);
            setValue("newProjectCity", "");
            setValue("newProjectState", "");
            setValue("newProjectLat", null);
            setValue("newProjectLng", null);
            setValue("newProjectRadius", 804.672);
            setValue("newProjectAddress", null);
            setValue("newProjectPlaceId", null);
          }
        }}
        required
      />

      {/* Client picker for new projects */}
      {isNewProject && (
        <ClientCombobox
          clients={clients}
          value={newClientName}
          onChange={(name, id) => {
            setValue("newClientName", name);
            setValue("newClientId", id);
          }}
        />
      )}

      {/* Location for new projects */}
      {isNewProject && (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Location <span className="text-red-500">*</span>
          </label>
          <button
            type="button"
            onClick={() => setShowLocationPicker(true)}
            className={`w-full px-3 py-2 border rounded-md text-sm text-left flex items-center gap-2 ${
              newProjectLat
                ? "border-green-300 bg-green-50/30 text-gray-900"
                : "border-gray-300 text-gray-500 hover:bg-gray-50"
            }`}
          >
            <MapPin className="h-4 w-4 shrink-0" />
            {newProjectLat
              ? [
                  [newProjectHouseNumber, newProjectStreetName].filter(Boolean).join(" "),
                  newProjectCity,
                  newProjectState,
                ]
                  .filter(Boolean)
                  .join(", ")
              : "Set project location on map..."}
          </button>
          <LocationPicker
            open={showLocationPicker}
            onClose={() => setShowLocationPicker(false)}
            center={
              newProjectLat && newProjectLng
                ? { lat: newProjectLat, lng: newProjectLng }
                : undefined
            }
            initialMarker={
              newProjectLat && newProjectLng
                ? { lat: newProjectLat, lng: newProjectLng }
                : undefined
            }
            initialRadius={newProjectRadius}
            showRadius
            initialAddress={newProjectAddress ?? undefined}
            onConfirm={(result) => {
              setShowLocationPicker(false);
              setValue("newProjectLat", result.lat);
              setValue("newProjectLng", result.lng);
              setValue("newProjectRadius", result.radiusMeters);
              setValue("newProjectHouseNumber", result.houseNumber ?? null);
              setValue("newProjectStreetName", result.streetName ?? null);
              setValue("newProjectAddress", result.address ?? null);
              setValue("newProjectPlaceId", result.placeId ?? null);
              void fetch(`/api/places/reverse-geocode?lat=${result.lat}&lng=${result.lng}`)
                .then((r) => r.json())
                .then((geo: { city: string | null; state: string | null }) => {
                  setValue("newProjectCity", geo.city ?? "");
                  setValue("newProjectState", geo.state ?? "");
                });
            }}
          />
        </div>
      )}

      <button
        type="submit"
        disabled={
          isSubmitting ||
          !workDate ||
          !projectName.trim() ||
          (isNewProject && newProjectLat === null)
        }
        className="w-full rounded-md bg-[#1e3a5f] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#2a4d7a] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        {isSubmitting ? "Creating..." : "Start Submission"}
      </button>
    </form>
  );
}
