"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SectionCard, SectionFeedback } from "@/components/ui/section-card";
import { isValidEmail } from "@/lib/validation";

interface IdentitySectionProps {
  userId: number;
  initial: {
    username: string;
    firstName: string;
    lastName: string;
    initials: string;
    email: string;
  };
}

interface IdentityFormValues {
  firstName: string;
  lastName: string;
  initials: string;
  email: string;
}

export function IdentitySection({ userId, initial }: IdentitySectionProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    control,
    formState: { isSubmitting },
  } = useForm<IdentityFormValues>({
    defaultValues: {
      firstName: initial.firstName,
      lastName: initial.lastName,
      initials: initial.initials,
      email: initial.email,
    },
  });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const values = useWatch({ control });
  const dirty =
    values.firstName !== initial.firstName ||
    values.lastName !== initial.lastName ||
    values.initials !== initial.initials ||
    values.email !== initial.email;

  const email = values.email ?? "";
  const emailFormatError = email.length > 0 && !isValidEmail(email);

  // Initials force-uppercase: wrap register's onChange so the DOM value and
  // the stored value both upper-case on each keystroke, preserving the old
  // controlled `value={initials}` + `.toUpperCase()` behavior.
  const initialsField = register("initials");

  const onValid = async (data: IdentityFormValues) => {
    if (data.email.length > 0 && !isValidEmail(data.email)) return;
    setError(null);
    setSuccess(null);
    try {
      const payload: Record<string, string> = {};
      if (data.firstName !== initial.firstName) payload.firstName = data.firstName;
      if (data.lastName !== initial.lastName) payload.lastName = data.lastName;
      if (data.initials !== initial.initials) payload.initials = data.initials;
      if (data.email !== initial.email) payload.email = data.email;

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
  };

  return (
    <SectionCard title="Identity">
      <div className="text-sm mb-4 pb-3 border-b border-gray-100">
        <span className="text-xs text-gray-500 uppercase tracking-wide">Username</span>
        <div className="font-mono font-medium text-gray-900">{initial.username}</div>
      </div>

      <SectionFeedback error={error} success={success} />

      <form onSubmit={(e) => void handleSubmit(onValid)(e)} className="space-y-4">
        {/* First + Last */}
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

        {/* Initials — compact own row */}
        <div className="w-24">
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Initials <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            {...initialsField}
            onChange={(e) => {
              e.target.value = e.target.value.toUpperCase();
              void initialsField.onChange(e);
            }}
            required
            disabled={isSubmitting}
            maxLength={4}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] uppercase disabled:bg-gray-100"
          />
        </div>

        {/* Email — full width */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Email <span className="text-red-500">*</span>
          </label>
          <input
            type="email"
            {...register("email")}
            required
            disabled={isSubmitting}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
          />
          {emailFormatError && (
            <p className="mt-1 text-xs text-red-600">Not a valid email format.</p>
          )}
        </div>

        {dirty && (
          <div className="flex justify-end">
            <Button type="submit" disabled={isSubmitting || emailFormatError}>
              {isSubmitting ? "Saving..." : "Save changes"}
            </Button>
          </div>
        )}
      </form>
    </SectionCard>
  );
}
