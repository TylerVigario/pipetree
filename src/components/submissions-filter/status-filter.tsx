"use client";

import { cn } from "@/lib/utils";

export interface StatusOption {
  value: string;
  label: string;
}

interface StatusFilterProps {
  value: string;
  onChange: (value: string) => void;
  statusOptions: readonly StatusOption[];
  variant: "mobile" | "desktop";
}

export function StatusFilter({ value, onChange, statusOptions, variant }: StatusFilterProps) {
  if (variant === "mobile") {
    return (
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
        <div className="flex gap-2">
          {statusOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={cn(
                "flex-1 px-3 py-2 border rounded-md text-sm font-medium transition-colors",
                value === opt.value
                  ? "bg-[#1e3a5f] border-[#1e3a5f] text-white"
                  : "bg-white border-gray-300 text-gray-700 active:bg-gray-100",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
      <div className="inline-flex border border-gray-300 rounded-md overflow-hidden h-10">
        {statusOptions.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "px-4 text-sm font-medium transition-colors border-r border-gray-300 last:border-r-0",
              value === opt.value
                ? "bg-[#1e3a5f] text-white"
                : "bg-white text-gray-700 hover:bg-gray-50",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
