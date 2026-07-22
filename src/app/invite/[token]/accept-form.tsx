"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { PasswordStrength, isPasswordValid } from "@/components/ui/password-strength";

interface AcceptInviteFormProps {
  token: string;
  username: string;
  firstName: string;
}

export function AcceptInviteForm({ token, username, firstName }: AcceptInviteFormProps) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!isPasswordValid(password)) {
      setError("Password doesn't meet the requirements shown below.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/invites/accept", {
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
        setError(data.detail ?? "Failed to set password");
        setLoading(false);
        return;
      }

      // Two success paths. If auto-sign-in worked, the response
      // carried a session cookie — go straight to the dashboard.
      // If it didn't (autoSignIn === false), the password is set
      // but we don't have a session, so we bounce to /login with
      // a message; the user types their brand-new password once.
      if (data.autoSignIn === false) {
        window.location.href = "/login?reason=invite_accepted";
        return;
      }
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set password");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <p className="text-sm text-gray-600">
        Hi {firstName}, set a password below and you&apos;ll be signed in.
      </p>

      {error && <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md">{error}</div>}

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Username</label>
        <input
          type="text"
          value={username}
          disabled
          className="w-full px-3 py-2 border border-gray-300 rounded-md bg-gray-50 text-gray-500 font-mono"
        />
      </div>

      <div>
        <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-1">
          Password
        </label>
        <input
          id="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          disabled={loading}
          autoComplete="new-password"
          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
        />
        <PasswordStrength password={password} className="mt-2" />
      </div>

      <div>
        <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700 mb-1">
          Confirm password
        </label>
        <input
          id="confirmPassword"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          disabled={loading}
          autoComplete="new-password"
          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100"
        />
      </div>

      <button
        type="submit"
        disabled={loading}
        aria-busy={loading}
        className="w-full py-2 px-4 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] active:bg-[#0f2540] disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {loading && <Loader2 className="animate-spin h-4 w-4" />}
        {loading ? "Setting password..." : "Set password and sign in"}
      </button>
    </form>
  );
}
