"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { SectionCard, SectionFeedback } from "@/components/ui/section-card";

interface SecuritySectionProps {
  userId: number;
  callerId: number;
  email: string;
  active: boolean;
  onboardedAt: Date | string | null;
}

export function SecuritySection({
  userId,
  callerId,
  email,
  active,
  onboardedAt,
}: SecuritySectionProps) {
  // No editable fields here — the form only owns the in-flight lifecycle
  // (`formState.isSubmitting`) for whichever single action button renders.
  const {
    handleSubmit,
    formState: { isSubmitting },
  } = useForm();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const isPending = !onboardedAt;

  async function resetPassword() {
    if (
      !confirm(
        `Send a password reset link to ${email}? Active sessions for this user will be signed out when they click through.`,
      )
    ) {
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/users/${userId}/reset-password`, { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(data.detail ?? "Failed to send reset link");
      }
      setSuccess(`Reset link sent to ${email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    }
  }

  async function resendInvite() {
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/users/${userId}/invite/resend`, { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(data.detail ?? "Failed to resend invite");
      }
      setSuccess(`Invite resent to ${email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    }
  }

  return (
    <SectionCard title="Security">
      <SectionFeedback error={error} success={success} />

      {isPending ? (
        <form
          onSubmit={(e) => void handleSubmit(resendInvite)(e)}
          className="flex items-center justify-between gap-4"
        >
          <p className="text-sm text-gray-600">
            Hasn&apos;t set a password yet. Resend to mint a fresh invite link.
          </p>
          <Button type="submit" variant="secondary" disabled={isSubmitting}>
            {isSubmitting ? "Sending..." : "Resend invite"}
          </Button>
        </form>
      ) : !active ? (
        <p className="text-sm text-gray-600">
          Reactivate this account before resetting the password.
        </p>
      ) : userId === callerId ? (
        <p className="text-sm text-gray-600">Change your own password from the profile page.</p>
      ) : (
        <form
          onSubmit={(e) => void handleSubmit(resetPassword)(e)}
          className="flex items-center justify-between gap-4"
        >
          <p className="text-sm text-gray-600">
            Sends a reset link to {email}. All active sessions are wiped on use.
          </p>
          <Button type="submit" variant="secondary" disabled={isSubmitting}>
            {isSubmitting ? "Sending..." : "Reset password"}
          </Button>
        </form>
      )}
    </SectionCard>
  );
}
