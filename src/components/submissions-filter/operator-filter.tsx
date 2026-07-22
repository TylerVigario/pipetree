"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

interface Operator {
  id: number;
  initials: string;
  name: string;
}

interface OperatorFilterProps {
  operators: Operator[];
  selectedOperators: string[];
  onToggle: (initials: string) => void;
  onClear: () => void;
}

export function OperatorFilter({
  operators,
  selectedOperators,
  onToggle,
  onClear,
}: OperatorFilterProps) {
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
      <label className="block text-sm font-medium text-gray-700 mb-1">Operator</label>
      <button
        type="button"
        onClick={() => setShowDropdown(!showDropdown)}
        className="min-w-45 px-3 py-2 border border-gray-300 rounded-md bg-white text-left focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] flex items-center justify-between"
      >
        <span className={selectedOperators.length === 0 ? "text-gray-500" : "text-gray-900"}>
          {selectedOperators.length === 0
            ? "All operators"
            : selectedOperators.length === 1
              ? selectedOperators[0]
              : `${selectedOperators.length} selected`}
        </span>
        <ChevronDown
          className={cn("w-4 h-4 text-gray-400 transition-transform", showDropdown && "rotate-180")}
        />
      </button>
      {showDropdown && (
        <div className="absolute z-20 w-64 mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-y-auto">
          {selectedOperators.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              className="w-full px-3 py-2 text-left text-sm text-blue-600 hover:bg-blue-50 border-b"
            >
              Clear selection
            </button>
          )}
          {operators.map((op) => {
            const isSelected = selectedOperators.includes(op.initials);
            return (
              <button
                key={op.id}
                type="button"
                onClick={() => onToggle(op.initials)}
                className={cn(
                  "w-full px-3 py-2 text-left text-sm hover:bg-gray-100 flex items-center gap-2",
                  isSelected && "bg-blue-50",
                )}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  readOnly
                  className="rounded border-gray-300 text-blue-600 pointer-events-none"
                />
                <span className="font-medium">{op.initials}</span>
                <span className="text-gray-500">- {op.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
