"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { isOperatorRole } from "@/lib/auth/guards";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SectionCard, SectionFeedback } from "@/components/ui/section-card";
import { UserRole } from "@/lib/enum-metadata";

interface AccessSectionProps {
  userId: number;
  callerId: number;
  initial: {
    role: string;
    active: boolean;
    truckId: number | null;
  };
  trucks: { id: number; name: string; friendlyName: string | null }[];
  canEditPrivileged: boolean;
}

interface AccessFormValues {
  role: UserRole;
  active: boolean;
  truckId: number | null;
}

const ROLES: { value: UserRole; label: string; description: string }[] = [
  { value: UserRole.admin, label: "Admin", description: "Full access" },
  {
    value: UserRole.manager,
    label: "Manager",
    description: "Manages users, trucks, projects, settings",
  },
  { value: UserRole.operator, label: "Operator", description: "Field crew" },
];

export function AccessSection({
  userId,
  callerId,
  initial,
  trucks,
  canEditPrivileged,
}: AccessSectionProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<AccessFormValues>({
    defaultValues: {
      role: initial.role as UserRole,
      active: initial.active,
      truckId: initial.truckId,
    },
  });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const role = useWatch({ control, name: "role" });
  const active = useWatch({ control, name: "active" });
  const truckId = useWatch({ control, name: "truckId" });
  const dirty = role !== initial.role || active !== initial.active || truckId !== initial.truckId;
  const isOwnRow = userId === callerId;

  async function onValid(data: AccessFormValues) {
    setError(null);
    setSuccess(null);
    try {
      // Trucks only apply to operators. If the caller flipped role away
      // from operator, clear the truck so we don't send stale state.
      const effectiveTruckId = isOperatorRole(data.role) ? data.truckId : null;
      const payload: Record<string, unknown> = { truckId: effectiveTruckId };
      if (canEditPrivileged) {
        payload.role = data.role;
        payload.active = data.active;
      }

      const res = await fetch(`/api/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(body.detail ?? "Failed to save");
      }
      setSuccess("Saved.");
      setTimeout(() => setSuccess(null), 3000);
      startTransition(() => router.refresh());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    }
  }

  return (
    <SectionCard
      title="Access"
      description="Role, active status, and truck assignment for field operators."
    >
      <SectionFeedback error={error} success={success} />

      <form onSubmit={(e) => void handleSubmit(onValid)(e)} className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Role</label>
          <Controller
            control={control}
            name="role"
            render={({ field }) => (
              <div className="space-y-2">
                {ROLES.map((r) => (
                  <label
                    key={r.value}
                    className={`flex items-start gap-3 p-2 rounded-md border ${
                      field.value === r.value
                        ? "border-[#1e3a5f] bg-blue-50"
                        : "border-gray-200 hover:bg-gray-50"
                    } ${canEditPrivileged ? "cursor-pointer" : "opacity-60 cursor-not-allowed"}`}
                  >
                    <input
                      type="radio"
                      name={field.name}
                      value={r.value}
                      checked={field.value === r.value}
                      onChange={() => field.onChange(r.value)}
                      onBlur={field.onBlur}
                      disabled={isSubmitting || !canEditPrivileged}
                      className="mt-1"
                    />
                    <div>
                      <div className="text-sm font-medium text-gray-900 capitalize">{r.label}</div>
                      <div className="text-xs text-gray-500">{r.description}</div>
                    </div>
                  </label>
                ))}
              </div>
            )}
          />
          {!canEditPrivileged && (
            <p className="mt-1 text-xs text-gray-500">Only admins can change role.</p>
          )}
        </div>

        <div>
          <label className="flex items-start gap-3">
            <Controller
              control={control}
              name="active"
              render={({ field }) => (
                <input
                  type="checkbox"
                  name={field.name}
                  checked={!!field.value}
                  onChange={(e) => field.onChange(e.target.checked)}
                  onBlur={field.onBlur}
                  disabled={isSubmitting || !canEditPrivileged || isOwnRow}
                  className="h-4 w-4 mt-0.5 rounded border-gray-300 text-[#1e3a5f] focus:ring-[#1e3a5f]"
                />
              )}
            />
            <div>
              <span className="text-sm text-gray-700 font-medium">Account active</span>
              <p className="text-xs text-gray-500">
                Inactive accounts can&apos;t sign in. Existing sessions aren&apos;t affected until
                their next request.
              </p>
            </div>
          </label>
        </div>

        {isOperatorRole(role) && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Truck</label>
            <Controller
              control={control}
              name="truckId"
              render={({ field }) => (
                <select
                  value={field.value ?? ""}
                  onChange={(e) => field.onChange(e.target.value ? Number(e.target.value) : null)}
                  disabled={isSubmitting}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
                >
                  <option value="">None</option>
                  {trucks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.friendlyName ? ` (${t.friendlyName})` : ""}
                    </option>
                  ))}
                </select>
              )}
            />
          </div>
        )}

        <div className="flex justify-end">
          <Button type="submit" disabled={isSubmitting || !dirty}>
            {isSubmitting ? "Saving..." : "Save access"}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}
