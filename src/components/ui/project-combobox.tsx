"use client";

import { useState, useRef, useEffect } from "react";
import { getSimilarProjects } from "@/lib/projects/project-utils";

export interface ProjectOption {
  id: number;
  name: string;
}

interface ProjectComboboxProps {
  projects: ProjectOption[];
  value: string; // selected project name
  /** Called when an existing project is selected (name + id) or a new name is typed (name, null) */
  onChange: (name: string, projectId: number | null) => void;
  required?: boolean;
  disabled?: boolean;
  label?: string;
  labelClassName?: string;
  className?: string;
}

export function ProjectCombobox({
  projects,
  value,
  onChange,
  required,
  disabled,
  label = "Project",
  labelClassName,
  className,
}: ProjectComboboxProps) {
  // When open, `typedSearch` holds what the user is typing.
  // When closed, we display the controlled `value` prop.
  const [typedSearch, setTypedSearch] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const search = open ? typedSearch : value;
  const setSearch = (v: string) => setTypedSearch(v);

  // Close on outside click
  useEffect(() => {
    function handle(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  const upperSearch = search.toUpperCase();

  const exactMatches = projects.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));

  const similarMatches = getSimilarProjects(search, projects, exactMatches);

  // Show create option if typed text doesn't exactly match an existing name
  const isExactName = projects.some((p) => p.name === upperSearch);
  const canCreate = search.trim().length > 0 && !isExactName;

  function handleSelectNewName() {
    const name = upperSearch.trim();
    if (!name) return;
    setSearch(name);
    setOpen(false);
    onChange(name, null);
  }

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
          aria-autocomplete="list"
          aria-controls="project-combobox-listbox"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (!disabled) {
              setTypedSearch(value);
              setOpen(true);
            }
          }}
          disabled={disabled}
          placeholder="Search or create project..."
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-50 disabled:text-gray-500"
        />

        {open && (
          <div
            id="project-combobox-listbox"
            className="absolute z-20 w-full mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-72 overflow-auto"
          >
            {/* Exact / substring matches */}
            {exactMatches.length > 0 && (
              <div>
                {exactMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSearch(p.name);
                      setOpen(false);
                      onChange(p.name, p.id);
                    }}
                    className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${value === p.name ? "bg-blue-50" : ""}`}
                  >
                    <span className="font-medium">{p.name}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Similar matches */}
            {similarMatches.length > 0 && (
              <div>
                <div className="px-3 py-1 text-xs font-medium text-gray-400 uppercase tracking-wide border-t border-gray-100">
                  Similar
                </div>
                {similarMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSearch(p.name);
                      setOpen(false);
                      onChange(p.name, p.id);
                    }}
                    className="w-full px-3 py-2 text-left text-sm hover:bg-gray-100 text-gray-600"
                  >
                    <span className="font-medium">{p.name}</span>
                  </button>
                ))}
              </div>
            )}

            {/* No results at all */}
            {exactMatches.length === 0 && similarMatches.length === 0 && !canCreate && (
              <div className="px-3 py-2 text-sm text-gray-500">No matching projects</div>
            )}

            {/* Use new name option */}
            {canCreate && (
              <div className="border-t border-gray-100">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleSelectNewName}
                  className="w-full px-3 py-2 text-left text-sm text-[#1e3a5f] hover:bg-blue-50 font-medium"
                >
                  + Use &quot;{upperSearch}&quot; as new project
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
