"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { Project } from "@/types/api";

interface ProjectFilterProps {
  value: string;
  suggestions: Project[];
  loading: boolean;
  onSearchChange: (value: string) => void;
  onSelect: (name: string) => void;
  onEnter?: (value: string) => void;
  inputClassName?: string;
  highlightExactMatch?: boolean;
}

export function ProjectFilter({
  value,
  suggestions,
  loading,
  onSearchChange,
  onSelect,
  onEnter,
  inputClassName,
  highlightExactMatch = false,
}: ProjectFilterProps) {
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="relative" ref={dropdownRef}>
      <label className="block text-sm font-medium text-gray-700 mb-1">Project</label>
      <input
        type="text"
        value={value}
        onChange={(e) => {
          onSearchChange(e.target.value);
          setShowDropdown(e.target.value.trim().length > 0);
        }}
        onFocus={() => {
          if (value.trim() && suggestions.length > 0) setShowDropdown(true);
        }}
        onKeyDown={
          onEnter
            ? (e) => {
                if (e.key === "Enter") {
                  setShowDropdown(false);
                  onEnter(value);
                }
                if (e.key === "Escape") setShowDropdown(false);
              }
            : undefined
        }
        placeholder="Search project..."
        className={cn(
          "px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]",
          inputClassName,
        )}
      />
      {showDropdown && (suggestions.length > 0 || loading) && (
        <div className="absolute z-20 w-full mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-48 overflow-y-auto">
          {loading && suggestions.length === 0 ? (
            <div className="px-3 py-2 text-sm text-gray-500">Searching...</div>
          ) : (
            suggestions.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelect(p.name);
                  setShowDropdown(false);
                }}
                className={cn(
                  "w-full px-3 py-2 text-left text-sm hover:bg-gray-100",
                  highlightExactMatch &&
                    p.name.toLowerCase() === value.toLowerCase() &&
                    "bg-blue-50",
                )}
              >
                <span className="font-medium">{p.name}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
