"use client";

import { useState } from "react";
import { MapPin } from "lucide-react";
import { SubmissionMap } from "./submission-map";
import type { MapPin as SubmissionMapPin } from "@/lib/submissions/submission-map-pins";

interface MapButtonProps {
  pins: SubmissionMapPin[];
  projectCenter: { lat: number; lng: number } | null;
}

/**
 * Submission map trigger + modal, self-contained for the page-header
 * actions cluster (alongside Lock / Archive). The map is a view action,
 * not part of the editor's draft/edit state, so it owns its own open
 * state and renders the SubmissionMap modal directly — keeping both out
 * of submission-editor.
 */
export function MapButton({ pins, projectCenter }: MapButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="View map"
        title="View map"
        className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 rounded-md transition-colors min-h-11 sm:min-h-0 border border-gray-300 text-gray-400 hover:bg-gray-50"
      >
        <MapPin className="w-5 h-5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">Map</span>
      </button>
      <SubmissionMap
        open={open}
        onClose={() => setOpen(false)}
        pins={pins}
        projectCenter={projectCenter}
      />
    </>
  );
}
