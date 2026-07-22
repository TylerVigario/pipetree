"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Loader2, Eye, EyeOff } from "lucide-react";
import { authClient } from "@/lib/auth/client";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/";
  const reason = searchParams.get("reason");
  const [message, setMessage] = useState<string | null>(() => {
    if (reason === "session_expired") return "Your session has expired. Please sign in again.";
    if (reason === "device_mismatch")
      return "For your security, please sign in again on this device.";
    if (reason === "invite_accepted")
      return "Your password is set. Sign in with your new credentials.";
    if (reason === "password_reset")
      return "Your password has been reset. Sign in with your new password.";
    return null;
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    // Clear URL parameters if present (e.g., from session expiration redirect)
    if (reason) {
      setMessage(null);
      window.history.replaceState({}, "", "/login");
    }

    const formData = new FormData(e.currentTarget);
    const username = formData.get("username") as string;
    const password = formData.get("password") as string;

    // Two distinct failure surfaces:
    //   1. The server replied with an error → better-auth returns
    //      { error: { status, ... } } and we map that to a message.
    //   2. The fetch itself threw (DNS, TLS, mobile signal drop —
    //      Safari surfaces all of these as "Load failed"). The await
    //      re-throws, which without a catch escapes as an unhandled
    //      rejection. Without the catch the button stays stuck on
    //      "Signing in…" with no error shown and the user has no
    //      idea what happened. Observed in prod via Sentry.
    try {
      const { error } = await authClient.signIn.username({
        username,
        password,
      });

      if (error) {
        // Rate-limit responses are keyed on IP, not on credentials, so
        // they don't leak any information about whether the username
        // exists — it's safe to surface distinctly. The generic-error
        // invariant (docs/platform/auth.md) applies to credential-
        // validity responses, not to infrastructure layers.
        if (error.status === 429) {
          setError("Too many attempts. Try again in a few minutes.");
          return;
        }
        // Collapse all other error shapes to a single generic message —
        // login must never distinguish which field was wrong or whether
        // the user exists. See docs/platform/auth.md "Login error
        // invariant".
        setError("Invalid username or password");
        return;
      }

      router.push(callbackUrl);
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form name="login" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {message && <div className="p-3 text-sm text-blue-700 bg-blue-50 rounded-md">{message}</div>}
      {error && <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md">{error}</div>}

      <div>
        <label htmlFor="username" className="block text-sm font-medium text-gray-700 mb-1">
          Username
        </label>
        <input
          ref={usernameRef}
          id="username"
          name="username"
          type="text"
          required
          disabled={loading}
          autoComplete="username"
          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100 disabled:cursor-not-allowed"
        />
      </div>

      <div>
        <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-1">
          Password
        </label>
        <div className="relative">
          <input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            required
            disabled={loading}
            autoComplete="current-password"
            className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-100 disabled:cursor-not-allowed"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            disabled={loading}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gray-600 disabled:cursor-not-allowed"
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        aria-busy={loading}
        className="w-full py-2 px-4 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] active:bg-[#0f2540] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
      >
        {loading && <Loader2 className="animate-spin h-4 w-4" />}
        {loading ? "Signing in..." : "Sign in"}
      </button>

      <div className="text-center">
        <button
          type="button"
          onClick={() => {
            const val = usernameRef.current?.value?.trim();
            router.push(val ? `/forgot?identifier=${encodeURIComponent(val)}` : "/forgot");
          }}
          className="text-sm text-gray-500 hover:text-[#1e3a5f] transition-colors"
        >
          Forgot password?
        </button>
      </div>
    </form>
  );
}
