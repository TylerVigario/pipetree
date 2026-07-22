"use client";

import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import type { Settings, ApiError } from "@/types/api";

const DEFAULT_SETTINGS: Settings = {
  id: 1,
  softCutoffTime: "16:00",
  hardCutoffTime: "18:00",
  appName: "Pipetree",
  appShortName: null,
  appOwner: null,
  logoFile: null,
  updatedAt: "",
};

/** Editable fields held in react-hook-form. Nullable brand fields surface as
 *  "" in the form and convert back to null on the wire. */
interface SettingsFormValues {
  softCutoffTime: string;
  hardCutoffTime: string;
  appName: string;
  appShortName: string;
  appOwner: string;
}

function toFormValues(s: Settings): SettingsFormValues {
  return {
    softCutoffTime: s.softCutoffTime,
    hardCutoffTime: s.hardCutoffTime,
    appName: s.appName,
    appShortName: s.appShortName ?? "",
    appOwner: s.appOwner ?? "",
  };
}

export function SettingsForm() {
  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<SettingsFormValues>({ defaultValues: toFormValues(DEFAULT_SETTINGS) });
  // logoFile has no input — carried through from the server payload.
  const [logoFile, setLogoFile] = useState<string | null>(DEFAULT_SETTINGS.logoFile);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/settings");
        if (!res.ok) throw new Error("Failed to fetch settings");
        const data = (await res.json()) as Partial<Settings>;
        const merged = { ...DEFAULT_SETTINGS, ...data };
        reset(toFormValues(merged));
        setLogoFile(merged.logoFile);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load settings");
      } finally {
        setLoading(false);
      }
    })();
  }, [reset]);

  const onValid = async (values: SettingsFormValues) => {
    setError(null);
    setSuccess(false);

    try {
      // Send only the editable fields — id/updatedAt are server-owned.
      // Empty strings on nullable brand fields become null on the wire
      // so the operator can clear them via the form.
      const payload = {
        softCutoffTime: values.softCutoffTime,
        hardCutoffTime: values.hardCutoffTime,
        appName: values.appName,
        appShortName: values.appShortName || null,
        appOwner: values.appOwner || null,
        logoFile: logoFile || null,
      };

      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errorData = (await res.json()) as ApiError;
        throw new Error(errorData.detail ?? "Failed to save settings");
      }

      const data = (await res.json()) as Partial<Settings>;
      const merged = { ...DEFAULT_SETTINGS, ...data };
      reset(toFormValues(merged));
      setLogoFile(merged.logoFile);
      setSuccess(true);

      // Clear success message after 3 seconds
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    }
  };

  if (loading) {
    return <div className="p-4">Loading settings...</div>;
  }

  return (
    <div>
      {error && (
        <div className="mb-4 p-3 text-sm text-red-600 bg-red-50 rounded-md border border-red-200">
          {error}
        </div>
      )}

      {success && (
        <div className="mb-4 p-3 text-sm text-green-600 bg-green-50 rounded-md border border-green-200">
          Settings saved — changes take effect immediately.
        </div>
      )}

      <form
        onSubmit={(e) => void handleSubmit(onValid)(e)}
        className="bg-white p-6 rounded-lg border border-gray-200"
      >
        <div className="space-y-8">
          {/* Submission Cutoff Times */}
          <div>
            <h3 className="text-lg font-medium text-gray-900 mb-4">Submission Cutoff Times</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Reminder Time
                </label>
                <input
                  type="time"
                  inputMode="numeric"
                  {...register("softCutoffTime")}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                />
                <p className="mt-1 text-xs text-gray-500">
                  Sends a reminder to operators with an open draft log that hasn&apos;t been
                  submitted
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Late Deadline
                </label>
                <input
                  type="time"
                  inputMode="numeric"
                  {...register("hardCutoffTime")}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                />
                <p className="mt-1 text-xs text-gray-500">
                  Operators with an open draft past this time are notified and flagged as late
                </p>
              </div>
            </div>
          </div>

          {/* Brand */}
          <div>
            <h3 className="text-lg font-medium text-gray-900 mb-4">Brand</h3>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">App name</label>
                <input
                  type="text"
                  {...register("appName")}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                />
                <p className="mt-1 text-xs text-gray-500">
                  Shown in the browser tab, login chrome, dashboard nav, and email subjects.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Short name <span className="text-gray-400">(optional)</span>
                </label>
                <input
                  type="text"
                  {...register("appShortName")}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                  maxLength={40}
                />
                <p className="mt-1 text-xs text-gray-500">
                  Constrained-space variant — home-screen icon label, inbox-scan subject prefix.
                  Falls back to the app name when empty.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Owner / company <span className="text-gray-400">(optional)</span>
                </label>
                <input
                  type="text"
                  {...register("appOwner")}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                />
                <p className="mt-1 text-xs text-gray-500">
                  Shown as a subtitle under the brand on the login page. Empty hides it entirely.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Saving..." : "Save Settings"}
          </Button>
        </div>
      </form>

      <div className="mt-6 p-4 bg-gray-50 rounded-lg border border-gray-200">
        <h3 className="text-sm font-medium text-gray-700 mb-2">How Notifications Work</h3>
        <ul className="text-sm text-gray-500 space-y-2">
          <li>
            <strong>No draft log:</strong> Operator is assumed not working today — no notifications
            sent. Creating a draft opts them in.
          </li>
          <li>
            <strong>Draft exists, not submitted:</strong> Operator is notified at the reminder time
            and again at the late deadline if still unsubmitted.
          </li>
          <li>
            <strong>Submitted:</strong> No notifications — they&apos;re done for the day.
          </li>
        </ul>
      </div>
    </div>
  );
}
