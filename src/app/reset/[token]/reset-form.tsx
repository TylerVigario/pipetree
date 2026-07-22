"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Loader2 } from "lucide-react";
import { PasswordStrength, isPasswordValid } from "@/components/ui/password-strength";

interface ResetFormProps {
  token: string;
}

interface ResetFormValues {
  password: string;
  confirmPassword: string;
}

export function ResetForm({ token }: ResetFormProps) {
  const {
    register,
    handleSubmit,
    control,
    formState: { isSubmitting },
  } = useForm<ResetFormValues>({ defaultValues: { password: "", confirmPassword: "" } });
  const [error, setError] = useState<string | null>(null);
  const password = useWatch({ control, name: "password" });

  const onValid = async ({ password, confirmPassword }: ResetFormValues) => {
    setError(null);

    if (!isPasswordValid(password)) {
      setError("Password doesn't meet the requirements shown below.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    try {
      const res = await fetch("/api/password-reset/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        detail?: string;
        autoSignIn?: boolean;
      };

      if (!res.ok) {
        setError(data.detail ?? "Failed to reset password");
        return;
      }

      // If auto-sign-in worked, jump straight to the dashboard —
      // every other session for this user was wiped in the same
      // transaction, so only the current device holds a live
      // cookie. If it didn't (autoSignIn === false), the password
      // is set but we don't have a session; bounce to /login and
      // let the user type the brand-new password once.
      if (data.autoSignIn === false) {
        window.location.href = "/login?reason=password_reset";
        return;
      }
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset password");
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(onValid)(e)} className="space-y-4">
      {error && <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md">{error}</div>}

      <div>
        <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-1">
          New password
        </label>
        <input
          id="password"
          type="password"
          {...register("password")}
          required
          disabled={isSubmitting}
          autoComplete="new-password"
          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
        />
        <PasswordStrength password={password} className="mt-2" />
      </div>

      <div>
        <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700 mb-1">
          Confirm new password
        </label>
        <input
          id="confirmPassword"
          type="password"
          {...register("confirmPassword")}
          required
          disabled={isSubmitting}
          autoComplete="new-password"
          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
        />
      </div>

      <button
        type="submit"
        disabled={isSubmitting}
        aria-busy={isSubmitting}
        className="w-full py-2 px-4 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] active:bg-[#0f2540] disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {isSubmitting && <Loader2 className="animate-spin h-4 w-4" />}
        {isSubmitting ? "Resetting..." : "Reset password"}
      </button>
    </form>
  );
}
