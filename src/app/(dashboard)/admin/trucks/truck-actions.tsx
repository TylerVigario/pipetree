"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { Plus, Pencil, AlertTriangle } from "lucide-react";

interface TruckData {
  id: number;
  name: string;
  friendlyName: string | null;
  active: boolean;
  operatorCount?: number;
}

interface TruckActionsProps {
  mode: "add" | "edit";
  truck?: TruckData;
}

interface TruckFormValues {
  name: string;
  friendlyName: string;
}

export function TruckActions({ mode, truck }: TruckActionsProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [isDeactivating, setIsDeactivating] = useState(false);
  // `loading` covers the (de)activate toggle only; the add/edit save flow
  // tracks its in-flight state via react-hook-form's isSubmitting.
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { isSubmitting },
  } = useForm<TruckFormValues>({
    defaultValues: { name: truck?.name || "", friendlyName: truck?.friendlyName || "" },
  });
  const name = useWatch({ control, name: "name" });

  const isEditing = mode === "edit" && truck;
  const currentActive = truck?.active ?? true;

  const resetForm = () => {
    reset({ name: truck?.name || "", friendlyName: truck?.friendlyName || "" });
    setError(null);
  };

  const onValidSave = async (values: TruckFormValues) => {
    setError(null);

    try {
      const url = isEditing ? `/api/trucks/${truck.id}` : "/api/trucks";
      const method = isEditing ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name.trim(),
          friendlyName: values.friendlyName.trim() || null,
        }),
      });

      const data = (await res.json()) as { detail?: string; id?: number };

      if (!res.ok) {
        throw new Error(data.detail ?? "Failed to save");
      }

      setIsOpen(false);
      resetForm();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  };

  const handleToggleActive = async () => {
    if (!truck) return;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/trucks/${truck.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !currentActive }),
      });

      const data = (await res.json()) as { detail?: string };

      if (!res.ok) {
        throw new Error(data.detail ?? "Failed to update");
      }

      setIsDeactivating(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {isEditing ? (
        <button
          onClick={() => {
            resetForm();
            setIsOpen(true);
          }}
          className="p-1 text-gray-400 hover:text-[#1e3a5f] rounded hover:bg-gray-100 transition-colors"
          title="Edit"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
      ) : (
        <button
          onClick={() => {
            resetForm();
            setIsOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add Truck
        </button>
      )}

      {/* Add/Edit Modal */}
      {isOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => {
              setIsOpen(false);
              resetForm();
            }}
          />
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="relative bg-white rounded-lg shadow-xl max-w-md w-full p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">
                {isEditing ? "Edit Truck" : "Add Truck"}
              </h3>
              {error && (
                <div className="mb-4 p-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md">
                  {error}
                </div>
              )}
              <div className="space-y-4">
                {/* Truck Name */}
                <div>
                  <label
                    htmlFor="truck-name"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Truck Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    id="truck-name"
                    {...register("name")}
                    placeholder="e.g., T-101"
                    required
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] min-h-11"
                  />
                </div>

                {/* Friendly Name */}
                <div>
                  <label
                    htmlFor="truck-friendly-name"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Friendly Name (Optional)
                  </label>
                  <input
                    type="text"
                    id="truck-friendly-name"
                    {...register("friendlyName")}
                    placeholder="e.g., Big Blue"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] min-h-11"
                  />
                </div>

                {/* Deactivate section (only for edit mode) */}
                {isEditing && (
                  <div className="pt-4 border-t border-gray-200">
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        setIsDeactivating(true);
                      }}
                      disabled={isSubmitting}
                      className={`w-full text-sm font-medium px-3 py-2 rounded-md border transition-colors ${
                        currentActive
                          ? "text-red-700 bg-red-50 border-red-200 hover:bg-red-100"
                          : "text-green-700 bg-green-50 border-green-200 hover:bg-green-100"
                      }`}
                    >
                      {currentActive ? "Deactivate Truck" : "Reactivate Truck"}
                    </button>
                    <p className="mt-1 text-xs text-gray-500 text-center">
                      {currentActive
                        ? "Deactivated trucks can't be assigned to new submissions."
                        : "Reactivating will make this truck available again."}
                    </p>
                  </div>
                )}
              </div>
              <div className="flex gap-2 mt-6">
                <button
                  onClick={() => void handleSubmit(onValidSave)()}
                  disabled={isSubmitting || !name.trim()}
                  className="flex-1 px-4 py-2 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] disabled:opacity-50 min-h-11"
                >
                  {isSubmitting ? "Saving..." : isEditing ? "Save Changes" : "Add Truck"}
                </button>
                <button
                  onClick={() => {
                    setIsOpen(false);
                    resetForm();
                  }}
                  disabled={isSubmitting}
                  className="px-4 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 min-h-11"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Deactivate/Reactivate Confirmation Modal */}
      {isDeactivating && truck && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <div className="fixed inset-0 bg-black/50" onClick={() => setIsDeactivating(false)} />
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="relative bg-white rounded-lg shadow-xl max-w-sm w-full p-6">
              <div className="flex items-start gap-4">
                <div
                  className={`flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center ${
                    currentActive ? "bg-red-100" : "bg-green-100"
                  }`}
                >
                  <AlertTriangle
                    className={`w-5 h-5 ${currentActive ? "text-red-600" : "text-green-600"}`}
                  />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">
                    {currentActive ? "Deactivate Truck?" : "Reactivate Truck?"}
                  </h3>
                  <p className="mt-2 text-sm text-gray-500">
                    {currentActive
                      ? `Deactivating "${truck.name}" will unassign ${truck.operatorCount ?? 0} operator${(truck.operatorCount ?? 0) !== 1 ? "s" : ""} from this truck. Existing submissions will keep their truck assignment.`
                      : `Reactivating "${truck.name}" will make it available for new submissions again.`}
                  </p>
                </div>
              </div>
              {error && (
                <div className="mt-4 p-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md">
                  {error}
                </div>
              )}
              <div className="flex flex-col-reverse sm:flex-row gap-2 mt-6">
                <button
                  onClick={() => setIsDeactivating(false)}
                  disabled={loading}
                  className="w-full sm:w-auto px-4 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 min-h-11"
                >
                  Cancel
                </button>
                <button
                  onClick={() => void handleToggleActive()}
                  disabled={loading}
                  className={`w-full sm:w-auto flex-1 sm:flex-none px-4 py-2 text-white rounded-md disabled:opacity-50 min-h-11 ${
                    currentActive
                      ? "bg-red-600 hover:bg-red-700"
                      : "bg-green-600 hover:bg-green-700"
                  }`}
                >
                  {loading ? "Please wait..." : currentActive ? "Deactivate" : "Reactivate"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
