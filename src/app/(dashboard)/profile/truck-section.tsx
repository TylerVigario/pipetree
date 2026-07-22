"use client";

import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Check } from "lucide-react";

interface TruckSectionProps {
  initialTruckId: number | null;
  trucks: { id: number; name: string }[];
}

interface TruckForm {
  truckId: number | null;
}

export function TruckSection({ initialTruckId, trucks }: TruckSectionProps) {
  const { control, setValue } = useForm<TruckForm>({
    defaultValues: { truckId: initialTruckId },
  });
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(newId: number | null) {
    setError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ truckId: newId }),
      });
      if (res.ok) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      } else {
        setError("Failed to save");
        setValue("truckId", initialTruckId);
      }
    } catch {
      setError("Failed to save");
      setValue("truckId", initialTruckId);
    }
  }

  return (
    <div className="bg-white p-6 rounded-lg border border-gray-200">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-lg font-medium text-gray-900">Default Truck</h3>
        {saved && <Check className="w-4 h-4 text-green-600" />}
      </div>
      <p className="text-sm text-gray-500 mb-3">Pre-selected when creating new submissions.</p>

      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}

      <Controller
        name="truckId"
        control={control}
        render={({ field }) => (
          <select
            value={field.value ?? ""}
            onChange={(e) => {
              const newId = e.target.value ? Number(e.target.value) : null;
              field.onChange(newId);
              void handleChange(newId);
            }}
            onBlur={field.onBlur}
            name={field.name}
            ref={field.ref}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
          >
            <option value="">None</option>
            {trucks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
      />
    </div>
  );
}
