"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useRef, useMemo, useCallback } from "react";
import { DateRange } from "react-day-picker";
import { format, parse } from "date-fns";
import type { Project } from "@/types/api";

/**
 * Filter state for the submissions list.
 *
 * URL is the source of truth for the applied filter set —
 * `useSearchParams` re-renders on URL change, so deriving the applied
 * values via `useMemo` gives us back-button sync without a setState-in-
 * effect mirror layer (which the new react-hooks/set-state-in-effect
 * rule rejects).
 *
 * Two pieces of genuinely-local state remain:
 *
 * - `projectSearch`: the input is debounced before pushing to URL, so
 *   during typing the input value diverges from the URL.
 * - `pickerEdit`: the date picker fires onChange on every click; the
 *   in-progress range needs somewhere to live until the user commits.
 */
export function useFilterState() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const currentOperatorsRaw = searchParams.get("operators") || "";
  const currentProject = searchParams.get("project") || "";
  const currentStartDate = searchParams.get("startDate") || "";
  const currentEndDate = searchParams.get("endDate") || "";
  const status = searchParams.get("status") || "all"; // "all" | "draft" | "submitted" | "archived"

  const selectedOperators = useMemo(
    () => currentOperatorsRaw.split(",").filter(Boolean),
    [currentOperatorsRaw],
  );
  const appliedDateRange = useMemo<DateRange | undefined>(() => {
    const from = currentStartDate ? parse(currentStartDate, "yyyy-MM-dd", new Date()) : undefined;
    const to = currentEndDate ? parse(currentEndDate, "yyyy-MM-dd", new Date()) : undefined;
    return from || to ? { from, to } : undefined;
  }, [currentStartDate, currentEndDate]);

  // Picker-session state. Wrapped in `{ value }` so we can distinguish
  // "no edit in progress" (null) from "user explicitly selected empty"
  // (`{ value: undefined }`).
  const [pickerEdit, setPickerEdit] = useState<{ value: DateRange | undefined } | null>(null);
  const dateRange = pickerEdit ? pickerEdit.value : appliedDateRange;

  const [projectSearch, setProjectSearch] = useState(currentProject);
  const [projectSuggestions, setProjectSuggestions] = useState<Project[]>([]);
  const [projectLoading, setProjectLoading] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);

  const fetchProjectSuggestions = useCallback(async (query: string) => {
    if (!query.trim()) {
      setProjectSuggestions([]);
      return;
    }
    setProjectLoading(true);
    try {
      const res = await fetch(`/api/projects?q=${encodeURIComponent(query)}`);
      if (res.ok) {
        const data = (await res.json()) as Project[];
        setProjectSuggestions(data);
      }
    } catch {
      setProjectSuggestions([]);
    } finally {
      setProjectLoading(false);
    }
  }, []);

  const startDate = dateRange?.from ? format(dateRange.from, "yyyy-MM-dd") : "";
  const endDate = dateRange?.to ? format(dateRange.to, "yyyy-MM-dd") : "";

  const pushFilters = useCallback(
    (overrides: {
      operators?: string[];
      project?: string;
      startDate?: string;
      endDate?: string;
      status?: string;
      range?: DateRange | undefined;
    }) => {
      const ops = overrides.operators ?? selectedOperators;
      const proj = overrides.project ?? projectSearch;
      const sd =
        overrides.startDate ??
        (overrides.range !== undefined
          ? overrides.range?.from
            ? format(overrides.range.from, "yyyy-MM-dd")
            : ""
          : startDate);
      const ed =
        overrides.endDate ??
        (overrides.range !== undefined
          ? overrides.range?.to
            ? format(overrides.range.to, "yyyy-MM-dd")
            : ""
          : endDate);
      const st = overrides.status ?? status;

      const params = new URLSearchParams();
      if (ops.length > 0) params.set("operators", ops.join(","));
      if (proj.trim()) params.set("project", proj.trim());
      if (sd) params.set("startDate", sd);
      if (ed) params.set("endDate", ed);
      if (st !== "all") params.set("status", st);
      const qs = params.toString();
      router.push(`/submissions${qs ? `?${qs}` : ""}`);
    },
    [selectedOperators, projectSearch, startDate, endDate, status, router],
  );

  const handleProjectSearchChange = (value: string) => {
    setProjectSearch(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void fetchProjectSuggestions(value);
      pushFilters({ project: value });
    }, 400);
  };

  const toggleOperator = (initials: string) => {
    const next = selectedOperators.includes(initials)
      ? selectedOperators.filter((op) => op !== initials)
      : [...selectedOperators, initials];
    pushFilters({ operators: next });
  };

  const clearOperators = () => {
    pushFilters({ operators: [] });
  };

  const selectProject = (name: string) => {
    setProjectSearch(name);
    pushFilters({ project: name });
  };

  const changeStatus = (value: string) => {
    pushFilters({ status: value });
  };

  const changeDateRange = (range: DateRange | undefined) => {
    setPickerEdit({ value: range });
  };

  const clearDateRange = () => {
    setPickerEdit(null);
    pushFilters({ range: undefined });
  };

  const commitDateRange = () => {
    setShowDatePicker(false);
    if (pickerEdit) {
      pushFilters({ range: pickerEdit.value });
      setPickerEdit(null);
    }
  };

  const clearFilters = () => {
    setProjectSearch("");
    setPickerEdit(null);
    router.push("/submissions");
  };

  const hasFilters = Boolean(
    selectedOperators.length > 0 ||
    projectSearch ||
    appliedDateRange?.from ||
    appliedDateRange?.to ||
    status !== "all",
  );

  const activeFilterCount =
    (selectedOperators.length > 0 ? 1 : 0) +
    (projectSearch ? 1 : 0) +
    (appliedDateRange?.from ? 1 : 0) +
    (status !== "all" ? 1 : 0);

  const getDateRangeDisplay = () => {
    const r = appliedDateRange;
    if (!r?.from && !r?.to) return "Select dates";
    if (r.from && r.to) return `${format(r.from, "MMM d")} - ${format(r.to, "MMM d, yyyy")}`;
    if (r.from) return `${format(r.from, "MMM d, yyyy")} -`;
    return "Select dates";
  };

  return {
    // state
    selectedOperators,
    projectSearch,
    projectSuggestions,
    projectLoading,
    showDatePicker,
    setShowDatePicker,
    status,
    dateRange,
    // handlers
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
    // computed
    hasFilters,
    activeFilterCount,
    getDateRangeDisplay,
  };
}
