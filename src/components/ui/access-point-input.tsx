"use client";

import { useCallback, useState, useRef, useEffect } from "react";
import { AccessPointType, AccessPointTypeMeta } from "@/lib/enum-metadata";

interface AccessPointInputProps {
  label: string;
  required?: boolean;
  types: readonly AccessPointType[];
  type: AccessPointType | null;
  id: string;
  onChange: (next: { type: AccessPointType | null; id: string }) => void;
  /** Existing IDs for the current type — shown as suggestions */
  suggestions?: string[];
  /** Per-field validation message; rendered below the control when set. */
  error?: string;
}

export function AccessPointInput({
  label,
  required,
  types,
  type,
  id,
  onChange,
  suggestions = [],
  error,
}: AccessPointInputProps) {
  const needsId = type ? AccessPointTypeMeta[type].requiresId : false;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleTypeChange = useCallback(
    (rawCode: string) => {
      const newType = rawCode === "" ? null : (rawCode as AccessPointType);
      const newRequiresId = newType ? AccessPointTypeMeta[newType].requiresId : false;
      onChange({
        type: newType,
        id: newRequiresId ? id : "",
      });
    },
    [id, onChange],
  );

  const selectId = useCallback(
    (newId: string) => {
      onChange({ type, id: newId });
      setSearch(newId);
      setOpen(false);
    },
    [type, onChange],
  );

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        // On close, commit whatever is typed
        if (search.trim() && search !== id) {
          onChange({ type, id: search.trim() });
        }
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, search, type, id, onChange]);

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
      <div className="flex gap-1.5">
        <select
          value={type ?? ""}
          onChange={(e) => handleTypeChange(e.target.value)}
          required={required}
          className={`px-2 py-2 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] ${needsId ? "min-w-18" : "flex-1"}`}
        >
          <option value="">--</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {needsId && (
          <div className="relative flex-1 min-w-0" ref={containerRef}>
            <input
              ref={inputRef}
              type="text"
              value={open ? search : id}
              onChange={(e) => {
                setSearch(e.target.value);
                if (!open) setOpen(true);
              }}
              onFocus={() => {
                setSearch(id);
                setOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (filtered.length >= 1) {
                    selectId(filtered[0]);
                  } else if (search.trim()) {
                    selectId(search.trim());
                  }
                }
                if (e.key === "Escape") {
                  setSearch(id);
                  setOpen(false);
                }
              }}
              placeholder="ID"
              required={required}
              className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
            />
            {open && (filtered.length > 0 || canCreate) && (
              <div className="absolute z-20 w-full mt-1 bg-white border border-gray-200 rounded-md shadow-lg max-h-48 overflow-y-auto">
                {filtered.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectId(suggestion)}
                    className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 ${
                      suggestion === id ? "bg-blue-50 font-medium text-[#1e3a5f]" : ""
                    }`}
                  >
                    {suggestion}
                  </button>
                ))}
                {canCreate && (
                  <div className="border-t border-gray-100">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectId(search.trim())}
                      className="w-full px-3 py-2 text-left text-sm text-[#1e3a5f] hover:bg-blue-50 font-medium"
                    >
                      Use &quot;{search.trim()}&quot;
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
