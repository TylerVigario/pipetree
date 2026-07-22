"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";

export function NewClientForm() {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    control,
    formState: { isSubmitting },
  } = useForm({ defaultValues: { name: "" } });
  const [error, setError] = useState<string | null>(null);
  const name = useWatch({ control, name: "name" });

  const onValid = async ({ name }: { name: string }) => {
    setError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Client name is required");
      return;
    }

    try {
      const res = await fetch("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });

      const data = (await res.json()) as { id: number; detail?: string };
      if (!res.ok) {
        setError(data.detail ?? "Failed to create client");
        return;
      }

      router.push("/clients");
      router.refresh();
    } catch {
      setError("Failed to create client");
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(onValid)(e)}
      className="space-y-4 rounded-lg border border-gray-200 bg-white p-6"
    >
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div>
        <label htmlFor="client-name" className="block text-sm font-medium text-gray-700 mb-1">
          Client Name <span className="text-red-500">*</span>
        </label>
        <input
          id="client-name"
          type="text"
          {...register("name")}
          placeholder="e.g. City of Riverdale"
          required
          autoFocus
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
        />
      </div>

      <button
        type="submit"
        disabled={isSubmitting || !name.trim()}
        className="w-full rounded-md bg-[#1e3a5f] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#2a4d7a] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        {isSubmitting ? "Creating..." : "Create Client"}
      </button>
    </form>
  );
}
