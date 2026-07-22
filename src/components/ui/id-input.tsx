"use client";

import { useState, useRef, useEffect } from "react";

interface IdInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
  /** Existing IDs at scope — shown as suggestions, free-text still accepted */
  suggestions?: string[];
  /** Per-field validation message; rendered below the control when set. */
  error?: string;
}

/**
 * Suggestion-aware text input for pipe identifiers (lateralId, branchId).
 * Mirrors the ID-half of `AccessPointInput`: dropdown of existing values,
 * free-text always accepted, Enter commits, Escape reverts.
 */
export function IdInput({
  label,
  value,
  onChange,
  required,
  placeholder,
  suggestions = [],
  error,
}: IdInputProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (search.trim() && search !== value) {
          onChange(search.trim());
        }
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, search, value, onChange]);

  const select = (id: string) => {
    onChange(id);
    setSearch(id);
    setOpen(false);
  };

  const filtered = suggestions.filter(
    (id) => !search || id.toLowerCase().includes(search.toLowerCase()),
  );
  const exactMatch = suggestions.some((id) => id.toLowerCase() === search.toLowerCase());
  const canCreate = search.trim().length > 0 && !exactMatch;

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <div className="relative" ref={containerRef}>
        <input
          type="text"
          value={open ? search : value}
          onChange={(e) => {
            setSearch(e.target.value);
            if (!open) setOpen(true);
          }}
          onFocus={() => {
            setSearch(value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (filtered.length >= 1) {
                select(filtered[0]);
              } else if (search.trim()) {
                select(search.trim());
              }
            }
            if (e.key === "Escape") {
              setSearch(value);
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          required={required}
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
        />
        {open && (filtered.length > 0 || canCreate) && (
          <div className="absolute z-20 w-full mt-1 bg-white border border-gray-200 rounded-md shadow-lg max-h-48 overflow-y-auto">
            {filtered.map((id) => (
              <button
                key={id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(id)}
                className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 ${
                  id === value ? "bg-blue-50 font-medium text-[#1e3a5f]" : ""
                }`}
              >
                {id}
              </button>
            ))}
            {canCreate && (
              <div className="border-t border-gray-100">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => select(search.trim())}
                  className="w-full px-3 py-2 text-left text-sm text-[#1e3a5f] hover:bg-blue-50 font-medium"
                >
                  Use &quot;{search.trim()}&quot;
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
