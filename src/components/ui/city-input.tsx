"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { MapPin, Check } from "lucide-react";

interface CityResult {
  city: string;
  state: string;
  fullText: string;
  placeId: string;
  lat: number;
  lng: number;
}

interface CityInputProps {
  value: string; // "City, ST" display
  onChange: (city: string, state: string, lat: number, lng: number) => void;
  required?: boolean;
}

export function CityInput({ value, onChange, required }: CityInputProps) {
  const [inputValue, setInputValue] = useState(value);
  const [isVerified, setIsVerified] = useState(Boolean(value));
  const [suggestions, setSuggestions] = useState<CityResult[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const searchCities = useCallback(async (query: string) => {
    if (query.length < 2) {
      setSuggestions([]);
      return;
    }

    try {
      const params = new URLSearchParams({
        input: query,
        type: "city",
      });

      const res = await fetch(`/api/places/autocomplete?${params.toString()}`);
      if (!res.ok) return;

      const data = (await res.json()) as {
        predictions: {
          place_id: string;
          description: string;
          structured_formatting: {
            main_text: string;
            secondary_text: string;
          };
        }[];
      };

      // Parse city/state from predictions
      const results: CityResult[] = data.predictions
        .map((p) => {
          const parts = p.description.split(", ");
          const city = parts[0] ?? "";
          const state = parts[1]?.replace(/ USA$/, "").trim() ?? "";
          return {
            city,
            state,
            fullText: p.description,
            placeId: p.place_id,
            lat: 0,
            lng: 0,
          };
        })
        .filter((r) => r.city && r.state);

      setSuggestions(results);
      setShowSuggestions(results.length > 0);
    } catch {
      // Silent
    }
  }, []);

  const handleSelect = async (result: CityResult) => {
    // Get lat/lng from Place Details
    try {
      const res = await fetch(`/api/places/details?placeId=${result.placeId}`);
      if (res.ok) {
        const data = (await res.json()) as { lat: number; lng: number };
        result.lat = data.lat;
        result.lng = data.lng;
      }
    } catch {
      // Fall back to Fresno coords
      result.lat = 36.7378;
      result.lng = -119.7871;
    }

    setInputValue(`${result.city}, ${result.state}`);
    setIsVerified(true);
    setShowSuggestions(false);
    onChange(result.city, result.state, result.lat, result.lng);
  };

  return (
    <div ref={containerRef} className="relative">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Location {required && <span className="text-red-500">*</span>}
      </label>
      <div className="relative">
        <input
          type="text"
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            setIsVerified(false);
            if (debounceRef.current) clearTimeout(debounceRef.current);
            debounceRef.current = setTimeout(() => {
              void searchCities(e.target.value);
            }, 300);
          }}
          onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
          placeholder="Search city..."
          required={required}
          className={`w-full px-3 py-2 pr-8 border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] ${
            isVerified ? "border-green-300 bg-green-50/30" : "border-gray-300"
          }`}
        />
        {isVerified ? (
          <Check className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-green-500" />
        ) : (
          <MapPin className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
        )}
      </div>

      {showSuggestions && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-gray-200 rounded-md shadow-lg max-h-48 overflow-y-auto">
          {suggestions.map((result, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => void handleSelect(result)}
              className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-100 last:border-0"
            >
              <span className="font-medium">{result.city}</span>
              <span className="text-gray-400 ml-1">{result.state}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
