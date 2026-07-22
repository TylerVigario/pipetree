"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { isOperatorRole, isPmPlusRole } from "@/lib/auth/guards";
import { Check } from "lucide-react";

interface NotificationsSectionProps {
  initial: {
    role: string;
    notifyNewSubmissions: boolean;
    notifyReminders: boolean;
  };
}

interface NotificationsForm {
  notifyNewSubmissions: boolean;
  notifyReminders: boolean;
}

/**
 * Auto-save notification toggle. No card wrapper, no save button —
 * just a row with a checkbox that PATCHes on change and shows a
 * brief checkmark on success.
 */
export function NotificationsSection({ initial }: NotificationsSectionProps) {
  const { register, setValue } = useForm<NotificationsForm>({
    defaultValues: {
      notifyNewSubmissions: initial.notifyNewSubmissions,
      notifyReminders: initial.notifyReminders,
    },
  });
  const [saved, setSaved] = useState(false);

  const isOperator = isOperatorRole(initial.role);
  const isPmPlus = isPmPlusRole(initial.role);

  const remindersField = register("notifyReminders");
  const newSubmissionsField = register("notifyNewSubmissions");

  async function toggle(field: keyof NotificationsForm, value: boolean) {
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      });
      // fetch only throws on a network error, so a non-2xx (rejected
      // update) must be treated as a failure here or the checkbox stays
      // flipped against the server's actual state.
      if (!res.ok) {
        setValue(field, !value);
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      // Revert on network failure
      setValue(field, !value);
    }
  }

  return (
    <div className="bg-white p-6 rounded-lg border border-gray-200">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-lg font-medium text-gray-900">Notifications</h3>
        {saved && <Check className="w-4 h-4 text-green-600" />}
      </div>
      <p className="text-sm text-gray-500 mb-4">
        Emails the system sends you about your own work and your team&apos;s.
      </p>

      <div className="space-y-3">
        {isOperator && (
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              {...remindersField}
              onChange={(e) => {
                void remindersField.onChange(e);
                void toggle("notifyReminders", e.target.checked);
              }}
              className="h-4 w-4 mt-0.5 rounded border-gray-300 text-[#1e3a5f] focus:ring-[#1e3a5f]"
            />
            <div>
              <span className="text-sm text-gray-700 font-medium">Submission reminders</span>
              <p className="text-xs text-gray-500">
                Warning at soft cutoff and late notification at hard cutoff, but only on days you
                have an open draft.
              </p>
            </div>
          </label>
        )}

        {isPmPlus && (
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              {...newSubmissionsField}
              onChange={(e) => {
                void newSubmissionsField.onChange(e);
                void toggle("notifyNewSubmissions", e.target.checked);
              }}
              className="h-4 w-4 mt-0.5 rounded border-gray-300 text-[#1e3a5f] focus:ring-[#1e3a5f]"
            />
            <div>
              <span className="text-sm text-gray-700 font-medium">New submissions</span>
              <p className="text-xs text-gray-500">
                Real-time alerts when operators submit their daily logs.
              </p>
            </div>
          </label>
        )}
      </div>
    </div>
  );
}
