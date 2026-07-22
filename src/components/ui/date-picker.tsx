"use client";

import { useState, useRef, useEffect } from "react";
import { DayPicker } from "react-day-picker";
import { format, parse } from "date-fns";
import "react-day-picker/style.css";
import { cn } from "@/lib/utils";
import { Calendar, ChevronDown } from "lucide-react";

interface DatePickerProps {
  value: string; // YYYY-MM-DD format
  onChange: (value: string) => void;
  maxDate?: Date;
  placeholder?: string;
  className?: string;
}

// Shared styles for react-day-picker - optimized for small mobile screens
const dayPickerStyles = `
  .rdp-root {
    --rdp-accent-color: #1e3a5f;
    --rdp-accent-background-color: #e0f2fe;
    font-size: 13px;
    width: 100%;
  }
  .rdp-month {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    width: 100%;
  }
  .rdp-month_caption {
    display: flex;
    justify-content: center;
    padding: 0.25rem 0;
    font-weight: 600;
    font-size: 14px;
    color: #111827;
  }
  .rdp-nav {
    display: flex;
    gap: 0.25rem;
  }
  .rdp-button_previous,
  .rdp-button_next {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 6px;
    cursor: pointer;
  }
  .rdp-button_previous:hover,
  .rdp-button_next:hover {
    background-color: #f3f4f6;
  }
  .rdp-weekdays {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    font-size: 11px;
    color: #6b7280;
    font-weight: 500;
    text-align: center;
    margin-bottom: 0;
  }
  .rdp-weekday {
    padding: 0.25rem 0;
  }
  .rdp-weeks {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .rdp-week {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
  }
  .rdp-day {
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 1;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
  }
  .rdp-day:hover:not(.rdp-selected):not(.rdp-outside) {
    background-color: #f3f4f6;
  }
  .rdp-day_button {
    width: 100%;
    height: 100%;
    min-height: 28px;
    min-width: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    cursor: pointer;
    border-radius: 4px;
  }
  .rdp-today .rdp-day_button {
    font-weight: 600;
    background-color: #f3f4f6;
  }
  .rdp-selected .rdp-day_button {
    background-color: var(--rdp-accent-color);
    color: white;
  }
  .rdp-outside .rdp-day_button {
    color: #d1d5db;
  }
  .rdp-disabled .rdp-day_button {
    color: #e5e7eb;
    cursor: not-allowed;
  }
`;

export function DatePicker({
  value,
  onChange,
  maxDate,
  placeholder = "Select date",
  className,
}: DatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Parse the string value to a Date object
  const selectedDate = value ? parse(value, "yyyy-MM-dd", new Date()) : undefined;

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSelect = (date: Date | undefined) => {
    if (date) {
      onChange(format(date, "yyyy-MM-dd"));
    }
    setIsOpen(false);
  };

  const displayValue =
    selectedDate && !isNaN(selectedDate.getTime())
      ? format(selectedDate, "MMM d, yyyy")
      : placeholder;

  return (
    <div className={cn("relative", className)} ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={selectedDate ? `Selected date: ${displayValue}. Click to change` : placeholder}
        className="w-full px-3 py-2 border border-gray-300 rounded-md bg-white text-left focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] flex items-center justify-between gap-2"
      >
        <Calendar className="w-4 h-4 text-gray-400" />
        <span className={cn("flex-1 text-gray-900", !selectedDate && "text-gray-500")}>
          {displayValue}
        </span>
        <ChevronDown
          className={cn("w-4 h-4 text-gray-400 transition-transform", isOpen && "rotate-180")}
        />
      </button>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Choose date"
          className="absolute z-30 mt-1 bg-white border border-gray-300 rounded-lg shadow-lg p-2 left-0 min-w-63"
        >
          <style>{dayPickerStyles}</style>
          <DayPicker
            mode="single"
            selected={selectedDate}
            onSelect={handleSelect}
            disabled={maxDate ? { after: maxDate } : undefined}
            showOutsideDays
            labels={{
              labelMonthDropdown: () => "Select month",
              labelYearDropdown: () => "Select year",
              labelNext: () => "Go to next month",
              labelPrevious: () => "Go to previous month",
            }}
          />
        </div>
      )}
    </div>
  );
}
