"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { PasswordStrength, isPasswordValid } from "@/components/ui/password-strength";
import { SectionCard, SectionFeedback } from "@/components/ui/section-card";

interface PasswordForm {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/**
 * Profile: change password section. Standalone — doesn't share
 * state with Identity/Notifications. Posts to /api/profile with a
 * password-only payload; the PUT handler special-cases the empty-
 * data case so only the changePassword call runs.
 *
 * On success, other devices are signed out by better-auth's
 * `revokeOtherSessions: true` option. The current device keeps
 * its session (better-auth preserves the caller's session by
 * design when that flag is set).
 */
export function PasswordSection() {
  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { isSubmitting },
  } = useForm<PasswordForm>({
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
  });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const newPassword = useWatch({ control, name: "newPassword" });

  const onValid = async ({ currentPassword, newPassword, confirmPassword }: PasswordForm) => {
    setError(null);
    setSuccess(null);

    if (!isPasswordValid(newPassword)) {
      setError("New password does not meet requirements");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match");
      return;
    }
    if (!currentPassword) {
      setError("Current password is required");
      return;
    }

    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(data.detail ?? "Failed to change password");
      }
      setSuccess("Password updated. Other devices have been signed out.");
      reset({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setTimeout(() => setSuccess(null), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change password");
    }
  };

  return (
    <SectionCard
      title="Password"
      description="Changing your password signs out every other device you're on."
    >
      <SectionFeedback error={error} success={success} />

      <form onSubmit={(e) => void handleSubmit(onValid)(e)} className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Current password</label>
          <input
            type="password"
            {...register("currentPassword")}
            disabled={isSubmitting}
            autoComplete="current-password"
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">New password</label>
          <input
            type="password"
            {...register("newPassword")}
            disabled={isSubmitting}
            autoComplete="new-password"
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
          />
          {newPassword && <PasswordStrength password={newPassword} className="mt-2" />}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Confirm new password
          </label>
          <input
            type="password"
            {...register("confirmPassword")}
            disabled={isSubmitting}
            autoComplete="new-password"
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
          />
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={isSubmitting || !newPassword}>
            {isSubmitting ? "Saving..." : "Update password"}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}
