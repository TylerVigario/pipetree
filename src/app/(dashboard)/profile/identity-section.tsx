"use client";

import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SectionCard, SectionFeedback } from "@/components/ui/section-card";

interface IdentitySectionProps {
  initial: {
    username: string;
    role: string;
    firstName: string;
    lastName: string;
    initials: string;
    email: string;
  };
}

interface IdentityForm {
  firstName: string;
  lastName: string;
  initials: string;
}

export function IdentitySection({ initial }: IdentitySectionProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting, isDirty },
  } = useForm<IdentityForm>({
    defaultValues: {
      firstName: initial.firstName,
      lastName: initial.lastName,
      initials: initial.initials,
    },
  });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const onValid = async ({ firstName, lastName, initials }: IdentityForm) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, initials }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(data.detail ?? "Failed to save");
      }
      setSuccess("Saved.");
      setTimeout(() => setSuccess(null), 3000);
      // Re-baseline RHF to the persisted values so isDirty clears and the
      // Save button hides. router.refresh() updates server props but not
      // RHF's defaultValues, so without this the button lingers after save.
      reset({ firstName, lastName, initials });
      startTransition(() => router.refresh());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    }
  };

  return (
    <SectionCard title="Identity" description="Your name and initials shown across the app.">
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm mb-5 pb-4 border-b border-gray-100">
        <div>
          <span className="text-xs text-gray-500 uppercase tracking-wide">Username</span>
          <div className="font-mono font-medium text-gray-900">{initial.username}</div>
        </div>
        <div>
          <span className="text-xs text-gray-500 uppercase tracking-wide">Role</span>
          <div className="font-medium text-gray-900 capitalize">{initial.role}</div>
        </div>
        <div className="col-span-2">
          <span className="text-xs text-gray-500 uppercase tracking-wide">Email</span>
          <div className="font-medium text-gray-900 break-all">{initial.email}</div>
        </div>
      </div>

      <SectionFeedback error={error} success={success} />

      <form onSubmit={(e) => void handleSubmit(onValid)(e)} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              First name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              {...register("firstName")}
              required
              disabled={isSubmitting}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Last name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              {...register("lastName")}
              required
              disabled={isSubmitting}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
            />
          </div>
        </div>

        <div className="w-24">
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Initials <span className="text-red-500">*</span>
          </label>
          <Controller
            name="initials"
            control={control}
            render={({ field }) => (
              <input
                type="text"
                value={field.value}
                onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                onBlur={field.onBlur}
                name={field.name}
                ref={field.ref}
                required
                disabled={isSubmitting}
                maxLength={4}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] uppercase disabled:bg-gray-100"
              />
            )}
          />
        </div>

        {isDirty && (
          <div className="flex justify-end">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving..." : "Save changes"}
            </Button>
          </div>
        )}
      </form>
    </SectionCard>
  );
}
