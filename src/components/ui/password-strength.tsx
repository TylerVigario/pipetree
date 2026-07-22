"use client";

import { cn } from "@/lib/utils";
import { Check, Circle } from "lucide-react";

interface PasswordStrengthProps {
  password: string;
  className?: string;
}

interface PasswordRequirement {
  label: string;
  test: (password: string) => boolean;
}

// Must stay in sync with `validatePassword` in src/lib/auth/password.ts —
// that's the server-side source of truth, and a client check showing
// looser rules would just let users type invalid passwords and fail
// at submit. See docs/platform/auth.md "Password policy".
const requirements: PasswordRequirement[] = [
  { label: "At least 12 characters", test: (p) => p.length >= 12 },
  { label: "Uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { label: "Lowercase letter", test: (p) => /[a-z]/.test(p) },
  { label: "Number", test: (p) => /[0-9]/.test(p) },
  { label: "Special character", test: (p) => /[!@#$%^&*()_+\-=\[\]{}|;:,.<>?]/.test(p) },
];

export function PasswordStrength({ password, className }: PasswordStrengthProps) {
  const total = requirements.length;
  const metCount = requirements.filter((req) => req.test(password)).length;
  const strength = password.length === 0 ? 0 : metCount;

  // Color tiers, computed as a fraction of total so the bar ramps
  // red → orange → yellow → green regardless of how many
  // requirements exist. Needed because we have 5 rules now instead
  // of the original 4.
  const getStrengthColor = () => {
    if (strength === 0) return "bg-gray-200";
    const pct = strength / total;
    if (pct <= 0.25) return "bg-red-500";
    if (pct <= 0.5) return "bg-orange-500";
    if (pct < 1) return "bg-yellow-500";
    return "bg-green-500";
  };

  const getStrengthLabel = () => {
    if (strength === 0) return "";
    const pct = strength / total;
    if (pct <= 0.25) return "Weak";
    if (pct <= 0.5) return "Fair";
    if (pct < 1) return "Good";
    return "Strong";
  };

  const allMet = strength === total;

  return (
    <div className={cn("space-y-2", className)}>
      {/* Strength bar */}
      <div className="flex items-center gap-2">
        <div className="flex-1 h-1.5 bg-gray-200 rounded-full overflow-hidden">
          <div
            className={cn("h-full transition-all duration-300", getStrengthColor())}
            style={{ width: `${(strength / total) * 100}%` }}
          />
        </div>
        {password.length > 0 && (
          <span
            className={cn(
              "text-xs font-medium",
              strength / total <= 0.25 && "text-red-600",
              strength / total > 0.25 && strength / total <= 0.5 && "text-orange-600",
              strength / total > 0.5 && !allMet && "text-yellow-600",
              allMet && "text-green-600",
            )}
          >
            {getStrengthLabel()}
          </span>
        )}
      </div>

      {/* Requirements checklist */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
        {requirements.map((req) => {
          const isMet = req.test(password);
          return (
            <div key={req.label} className="flex items-center gap-1.5 text-xs">
              {isMet ? (
                <Check className="w-3.5 h-3.5 text-green-600 shrink-0" strokeWidth={3} />
              ) : (
                <Circle className="w-3.5 h-3.5 text-gray-400 shrink-0" />
              )}
              <span className={isMet ? "text-green-700" : "text-gray-500"}>{req.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Export validation function for use in form submission
export function isPasswordValid(password: string): boolean {
  return requirements.every((req) => req.test(password));
}
