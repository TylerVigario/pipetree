"use client";

import { MapPin, Camera, Image as ImageIcon, Navigation } from "lucide-react";
import { CaptureSource } from "@/lib/enum-metadata";

/**
 * PM-facing capture-metadata chips for a photo.
 *
 * Per docs/entry/photo-capture.md "PM-facing display":
 * - Lat/lng + accuracy → linked map pin; chip color = accuracy band
 *   (green ≤10m, yellow ≤50m, red >50m). Without the accuracy band,
 *   lat/lng is a false-precision claim.
 * - Heading → arrow icon rotated to the bearing + cardinal letter;
 *   dimmer when headingAccuracy > 30°.
 * - Pitch → "looking down 60°" label when present.
 * - Captured at → relative time.
 * - Capture source → camera vs gallery icon.
 *
 * Photos missing a field show no chip for that field — absence is
 * information.
 */

export interface PhotoMetadata {
  latitude: number | null;
  longitude: number | null;
  gpsAccuracy: number | null;
  heading: number | null;
  headingAccuracy: number | null;
  pitch: number | null;
  capturedAt: Date | string;
  captureSource: CaptureSource;
}

interface Props {
  metadata: PhotoMetadata;
  /** Display variant — `dark` for the fullscreen viewer overlay,
   *  `light` for inline cards on light backgrounds. */
  theme?: "dark" | "light";
}

export function PhotoMetadataChips({ metadata, theme = "dark" }: Props) {
  const chips: React.ReactNode[] = [];

  if (metadata.latitude !== null && metadata.longitude !== null) {
    chips.push(
      <LocationChip
        key="loc"
        latitude={metadata.latitude}
        longitude={metadata.longitude}
        accuracy={metadata.gpsAccuracy}
        theme={theme}
      />,
    );
  }

  if (metadata.heading !== null) {
    chips.push(
      <HeadingChip
        key="heading"
        heading={metadata.heading}
        accuracy={metadata.headingAccuracy}
        theme={theme}
      />,
    );
  }

  if (metadata.pitch !== null) {
    chips.push(<PitchChip key="pitch" pitch={metadata.pitch} theme={theme} />);
  }

  chips.push(
    <CaptureSourceChip key="src" source={metadata.captureSource} theme={theme} />,
    <CapturedAtChip key="time" capturedAt={metadata.capturedAt} theme={theme} />,
  );

  if (chips.length === 0) return null;

  return <div className="flex flex-wrap items-center gap-1.5">{chips}</div>;
}

// ============================================================================
// Individual chips
// ============================================================================

function chipBase(theme: "dark" | "light"): string {
  return theme === "dark"
    ? "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-white/10 text-white/90 backdrop-blur-sm"
    : "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-gray-100 text-gray-700";
}

function LocationChip({
  latitude,
  longitude,
  accuracy,
  theme,
}: {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  theme: "dark" | "light";
}) {
  // Accuracy bands per spec: green ≤10m, yellow ≤50m, red >50m.
  // Unknown accuracy → neutral. Without an accuracy band the lat/lng
  // would be a false-precision claim.
  const band =
    accuracy === null ? "neutral" : accuracy <= 10 ? "good" : accuracy <= 50 ? "ok" : "bad";
  const dotClass =
    band === "good"
      ? "bg-green-400"
      : band === "ok"
        ? "bg-yellow-400"
        : band === "bad"
          ? "bg-red-400"
          : "bg-gray-400";
  const url = `https://www.google.com/maps?q=${latitude},${longitude}`;
  const label = accuracy !== null ? `±${Math.round(accuracy)}m` : "GPS";
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${chipBase(theme)} hover:opacity-100 opacity-90`}
      onClick={(e) => e.stopPropagation()}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} aria-hidden />
      <MapPin className="w-3 h-3" aria-hidden />
      {label}
    </a>
  );
}

const CARDINAL = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

function HeadingChip({
  heading,
  accuracy,
  theme,
}: {
  heading: number;
  accuracy: number | null;
  theme: "dark" | "light";
}) {
  const cardinal = CARDINAL[Math.round(heading / 45) % 8];
  // Spec: dim when headingAccuracy > 30°.
  const dimmed = accuracy !== null && accuracy > 30;
  return (
    <span
      className={`${chipBase(theme)} ${dimmed ? "opacity-60" : ""}`}
      title={`Heading ${Math.round(heading)}°${accuracy !== null ? ` (±${Math.round(accuracy)}°)` : ""}`}
    >
      <Navigation className="w-3 h-3" style={{ transform: `rotate(${heading}deg)` }} aria-hidden />
      {cardinal}
    </span>
  );
}

function PitchChip({ pitch, theme }: { pitch: number; theme: "dark" | "light" }) {
  const direction = pitch >= 0 ? "up" : "down";
  return (
    <span className={chipBase(theme)} title={`Pitch ${pitch.toFixed(0)}°`}>
      Looking {direction} {Math.abs(Math.round(pitch))}°
    </span>
  );
}

function CaptureSourceChip({ source, theme }: { source: CaptureSource; theme: "dark" | "light" }) {
  if (source === CaptureSource.camera) {
    return (
      <span className={chipBase(theme)} title="Live camera capture">
        <Camera className="w-3 h-3" aria-hidden />
        Camera
      </span>
    );
  }
  return (
    <span className={chipBase(theme)} title="Imported from library">
      <ImageIcon className="w-3 h-3" aria-hidden />
      Library
    </span>
  );
}

function CapturedAtChip({
  capturedAt,
  theme,
}: {
  capturedAt: Date | string;
  theme: "dark" | "light";
}) {
  const date = capturedAt instanceof Date ? capturedAt : new Date(capturedAt);
  return (
    <span className={chipBase(theme)} title={date.toLocaleString()}>
      {formatRelative(date)}
    </span>
  );
}

function formatRelative(date: Date): string {
  const now = Date.now();
  const ms = now - date.getTime();
  const sec = Math.round(ms / 1000);
  if (sec < 60) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
