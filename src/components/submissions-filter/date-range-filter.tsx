"use client";

import { useEffect, useRef } from "react";
import { DayPicker, DateRange } from "react-day-picker";
import { Calendar, ChevronDown } from "lucide-react";
import "react-day-picker/style.css";
import { cn } from "@/lib/utils";

export const datePickerStyles = `
  .rdp-root {
    --rdp-accent-color: #1e3a5f;
    --rdp-accent-background-color: #e0f2fe;
    --rdp-day-width: 36px;
    --rdp-day-height: 36px;
    font-size: 14px;
  }
  .rdp-months { display: flex; gap: 1.5rem; }
  .rdp-month { display: flex; flex-direction: column; gap: 0.5rem; }
  .rdp-month_caption { display: flex; justify-content: center; padding: 0.25rem 0; font-weight: 600; color: #111827; }
  .rdp-nav { display: flex; gap: 0.25rem; }
  .rdp-button_previous, .rdp-button_next { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; cursor: pointer; }
  .rdp-button_previous:hover, .rdp-button_next:hover { background-color: #f3f4f6; }
  .rdp-weekdays { display: grid; grid-template-columns: repeat(7, 1fr); font-size: 12px; color: #6b7280; font-weight: 500; text-align: center; margin-bottom: 0.25rem; }
  .rdp-weekday { padding: 0.25rem; }
  .rdp-weeks { display: flex; flex-direction: column; }
  .rdp-week { display: grid; grid-template-columns: repeat(7, 1fr); }
  .rdp-day { display: flex; align-items: center; justify-content: center; width: var(--rdp-day-width); height: var(--rdp-day-height); border-radius: 6px; cursor: pointer; font-size: 14px; }
  .rdp-day:hover:not(.rdp-selected):not(.rdp-outside) { background-color: #f3f4f6; }
  .rdp-day_button { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; border: none; background: transparent; cursor: pointer; border-radius: 6px; }
  .rdp-today .rdp-day_button { font-weight: 600; background-color: #f3f4f6; }
  .rdp-selected .rdp-day_button { background-color: var(--rdp-accent-color); color: white; }
  .rdp-range_middle .rdp-day_button { background-color: var(--rdp-accent-background-color); color: #1e3a5f; border-radius: 0; }
  .rdp-range_start .rdp-day_button { border-top-right-radius: 0; border-bottom-right-radius: 0; }
  .rdp-range_end .rdp-day_button { border-top-left-radius: 0; border-bottom-left-radius: 0; }
  .rdp-outside .rdp-day_button { color: #d1d5db; }
  .rdp-disabled .rdp-day_button { color: #e5e7eb; cursor: not-allowed; }
`;

interface DateRangeFilterProps {
  dateRange: DateRange | undefined;
  onChange: (range: DateRange | undefined) => void;
  onClear: () => void;
  onDone: () => void;
  display: string;
  numberOfMonths: number;
  show: boolean;
  onToggle: () => void;
  buttonClassName?: string;
  popoverClassName?: string;
}

export function DateRangeFilter({
  dateRange,
  onChange,
  onClear,
  onDone,
  display,
  numberOfMonths,
  show,
  onToggle,
  buttonClassName,
  popoverClassName,
}: DateRangeFilterProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (containerRef.current && !containerRef.current.contains(target)) {
        if (show) onDone();
      }
    }
    if (!show) return;
    document.addEventListener("mouseup", handleClickOutside);
    return () => document.removeEventListener("mouseup", handleClickOutside);
  }, [show, onDone]);

  return (
    <div className="relative" ref={containerRef}>
      <label className="block text-sm font-medium text-gray-700 mb-1">Work Date Range</label>
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          "px-3 py-2 border border-gray-300 rounded-md bg-white text-left focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] flex items-center justify-between",
          buttonClassName,
        )}
      >
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-gray-400" />
          <span className={!dateRange?.from ? "text-gray-500" : "text-gray-900"}>{display}</span>
        </div>
        <ChevronDown
          className={cn("w-4 h-4 text-gray-400 transition-transform", show && "rotate-180")}
        />
      </button>
      {show && (
        <div
          className={cn(
            "absolute z-30 mt-1 bg-white border border-gray-300 rounded-lg shadow-lg p-3",
            popoverClassName,
          )}
          onMouseUp={(e) => e.stopPropagation()}
        >
          <style>{datePickerStyles}</style>
          <DayPicker
            mode="range"
            selected={dateRange}
            onSelect={onChange}
            numberOfMonths={numberOfMonths}
            showOutsideDays
          />
          <div className="flex justify-between items-center pt-3 border-t mt-3">
            <button
              type="button"
              onClick={onClear}
              className="text-sm text-gray-600 hover:text-gray-900"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={onDone}
              className="px-3 py-1.5 text-sm bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a]"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
