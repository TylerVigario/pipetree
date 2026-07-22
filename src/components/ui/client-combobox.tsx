"use client";

import { useState, useRef, useEffect } from "react";

export interface ClientOption {
  id: number;
  name: string;
}

interface ClientComboboxProps {
  clients: ClientOption[];
  value: string;
  onChange: (name: string, clientId: number | null) => void;
  required?: boolean;
  disabled?: boolean;
  label?: string;
  labelClassName?: string;
  className?: string;
}

export function ClientCombobox({
  clients,
  value,
  onChange,
  required,
  disabled,
  label = "Client",
  labelClassName,
  className,
}: ClientComboboxProps) {
  const [typedSearch, setTypedSearch] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const search = open ? typedSearch : value;

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  const filtered = clients.filter((c) => c.name.toLowerCase().includes(search.toLowerCase()));

  const isExact = clients.some((c) => c.name.toLowerCase() === search.toLowerCase());
  const canCreate = search.trim().length > 0 && !isExact;

  return (
    <div ref={containerRef} className={className}>
      {label && (
        <label className={labelClassName ?? "block text-sm font-medium text-gray-700 mb-1"}>
          {label} {required && <span className="text-red-500">*</span>}
        </label>
      )}
      <div className="relative">
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls="client-combobox-listbox"
          aria-autocomplete="list"
          value={search}
          onChange={(e) => {
            setTypedSearch(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (!disabled) {
              setTypedSearch(value);
              setOpen(true);
            }
          }}
          disabled={disabled}
          placeholder="Search or create client..."
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-50 disabled:text-gray-500"
        />
        {open && (
          <div className="absolute z-20 w-full mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-48 overflow-auto">
            {filtered.map((c) => (
              <button
                key={c.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setOpen(false);
                  onChange(c.name, c.id);
                }}
                className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${value === c.name ? "bg-blue-50" : ""}`}
              >
                {c.name}
              </button>
            ))}
            {filtered.length === 0 && !canCreate && (
              <div className="px-3 py-2 text-sm text-gray-500">No matching clients</div>
            )}
            {canCreate && (
              <div className="border-t border-gray-100">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setOpen(false);
                    onChange(search.trim(), null);
                  }}
                  className="w-full px-3 py-2 text-left text-sm text-[#1e3a5f] hover:bg-blue-50 font-medium"
                >
                  + Create &quot;{search.trim()}&quot;
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      {value && !open && (
        <div className="mt-1 text-xs text-gray-500">
          Selected: <span className="font-medium text-gray-700">{value}</span>
        </div>
      )}
    </div>
  );
}
