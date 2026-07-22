"use client";

import { useState } from "react";
import { Filter, ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFilterState } from "./use-filter-state";
import { OperatorFilter } from "./operator-filter";
import { ProjectFilter } from "./project-filter";
import { DateRangeFilter } from "./date-range-filter";
import { StatusFilter, type StatusOption } from "./status-filter";

interface SubmissionsFilterProps {
  operators: { id: number; initials: string; name: string }[];
}

const statusOptions: readonly StatusOption[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "submitted", label: "Submitted" },
  { value: "archived", label: "Archived" },
] as const;

export function SubmissionsFilter({ operators }: SubmissionsFilterProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const {
    selectedOperators,
    projectSearch,
    projectSuggestions,
    projectLoading,
    showDatePicker,
    setShowDatePicker,
    status,
    dateRange,
    pushFilters,
    handleProjectSearchChange,
    selectProject,
    toggleOperator,
    clearOperators,
    changeStatus,
    changeDateRange,
    clearDateRange,
    commitDateRange,
    clearFilters,
    hasFilters,
    activeFilterCount,
    getDateRangeDisplay,
  } = useFilterState();

  const dateDisplay = getDateRangeDisplay();

  return (
    <div className="bg-white rounded-lg shadow">
      {/* Mobile: Collapsed header */}
      <div className="lg:hidden p-3 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          className="flex items-center gap-2 text-sm font-medium text-gray-700"
        >
          <Filter className="w-4 h-4" />
          Filters
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 text-xs bg-[#1e3a5f] text-white rounded-full">
              {activeFilterCount}
            </span>
          )}
          <ChevronDown className={cn("w-4 h-4 transition-transform", isExpanded && "rotate-180")} />
        </button>
      </div>

      {/* Mobile: Expanded filter panel */}
      <div className={cn("lg:hidden border-t border-gray-200", !isExpanded && "hidden")}>
        <div className="p-4 space-y-4">
          <StatusFilter
            value={status}
            onChange={changeStatus}
            statusOptions={statusOptions}
            variant="mobile"
          />

          {/* Operators (pm+ only) */}
          {operators.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-gray-700">Operator</label>
                {selectedOperators.length > 0 && (
                  <button
                    type="button"
                    onClick={clearOperators}
                    className="text-xs text-blue-600 hover:text-blue-800"
                  >
                    Clear all
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {operators.map((op) => {
                  const isSelected = selectedOperators.includes(op.initials);
                  return (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => toggleOperator(op.initials)}
                      className={cn(
                        "px-4 py-2.5 text-sm font-medium rounded-full border transition-colors min-h-11",
                        isSelected
                          ? "bg-[#1e3a5f] border-[#1e3a5f] text-white"
                          : "bg-white border-gray-300 text-gray-700 active:bg-gray-100",
                      )}
                    >
                      {op.initials}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <ProjectFilter
            value={projectSearch}
            suggestions={projectSuggestions}
            loading={projectLoading}
            onSearchChange={handleProjectSearchChange}
            onSelect={selectProject}
            inputClassName="w-full"
          />

          <DateRangeFilter
            dateRange={dateRange}
            onChange={changeDateRange}
            onClear={clearDateRange}
            onDone={commitDateRange}
            display={dateDisplay}
            numberOfMonths={1}
            show={showDatePicker}
            onToggle={() => setShowDatePicker(!showDatePicker)}
            buttonClassName="w-full"
            popoverClassName="left-0 right-0"
          />

          {/* Actions */}
          {hasFilters && (
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  clearFilters();
                  setIsExpanded(false);
                }}
                className="flex-1 px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 active:bg-gray-100"
              >
                Clear filters
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Desktop: Always visible */}
      <div className="hidden lg:block p-4">
        <div className="flex flex-wrap gap-4 items-end">
          <StatusFilter
            value={status}
            onChange={changeStatus}
            statusOptions={statusOptions}
            variant="desktop"
          />

          {operators.length > 0 && (
            <OperatorFilter
              operators={operators}
              selectedOperators={selectedOperators}
              onToggle={toggleOperator}
              onClear={clearOperators}
            />
          )}

          <ProjectFilter
            value={projectSearch}
            suggestions={projectSuggestions}
            loading={projectLoading}
            onSearchChange={handleProjectSearchChange}
            onSelect={selectProject}
            onEnter={(value) => pushFilters({ project: value })}
            inputClassName="w-40"
            highlightExactMatch
          />

          <DateRangeFilter
            dateRange={dateRange}
            onChange={changeDateRange}
            onClear={clearDateRange}
            onDone={commitDateRange}
            display={dateDisplay}
            numberOfMonths={2}
            show={showDatePicker}
            onToggle={() => setShowDatePicker(!showDatePicker)}
            buttonClassName="min-w-55 gap-2"
          />

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 active:bg-gray-100 transition-colors"
            >
              Clear
            </button>
          )}
        </div>

        {selectedOperators.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-1">
            {selectedOperators.map((initials) => (
              <span
                key={initials}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-100 text-blue-800 text-xs rounded-full"
              >
                {initials}
                <button
                  type="button"
                  onClick={() => toggleOperator(initials)}
                  className="hover:text-blue-600"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
