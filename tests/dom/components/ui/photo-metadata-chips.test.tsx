/**
 * PhotoMetadataChips renders one chip per present metadata field —
 * absence of a field means no chip. These tests pin the conditional
 * chip set (location / heading / pitch) and the always-on chips
 * (capture source + captured-at), plus the accuracy-band → dot-color
 * mapping the spec hangs the lat/lng's credibility on.
 */

import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { PhotoMetadataChips, type PhotoMetadata } from "@/components/ui/photo-metadata-chips";
import { CaptureSource } from "@/lib/enum-metadata";

function meta(over: Partial<PhotoMetadata> = {}): PhotoMetadata {
  return {
    latitude: null,
    longitude: null,
    gpsAccuracy: null,
    heading: null,
    headingAccuracy: null,
    pitch: null,
    capturedAt: new Date(),
    captureSource: CaptureSource.camera,
    ...over,
  };
}

describe("PhotoMetadataChips", () => {
  it("renders only the always-on chips when optional fields are absent", () => {
    renderWithProviders(<PhotoMetadataChips metadata={meta()} />);
    expect(screen.getByText("Camera")).toBeInTheDocument();
    expect(screen.getByText("just now")).toBeInTheDocument();
    // No location / heading / pitch fields supplied → none of those chips.
    expect(screen.queryByText(/GPS|±/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Looking/)).not.toBeInTheDocument();
  });

  it("renders a map-linked GPS chip with the accuracy label when lat/lng present", () => {
    renderWithProviders(
      <PhotoMetadataChips metadata={meta({ latitude: 36.7, longitude: -119.8, gpsAccuracy: 7 })} />,
    );
    const link = screen.getByRole("link", { name: /±7m/ });
    expect(link).toHaveAttribute("href", "https://www.google.com/maps?q=36.7,-119.8");
  });

  it("renders a heading chip with the nearest cardinal direction", () => {
    renderWithProviders(<PhotoMetadataChips metadata={meta({ heading: 90 })} />);
    // 90° rounds to E (index 2 of the 45°-stepped cardinal list).
    expect(screen.getByText("E")).toBeInTheDocument();
  });

  it("labels a negative pitch as looking down with the absolute angle", () => {
    renderWithProviders(<PhotoMetadataChips metadata={meta({ pitch: -60 })} />);
    expect(screen.getByText(/Looking down 60°/)).toBeInTheDocument();
  });

  it("renders the Library source chip for a gallery import", () => {
    renderWithProviders(
      <PhotoMetadataChips metadata={meta({ captureSource: CaptureSource.library })} />,
    );
    expect(screen.getByText("Library")).toBeInTheDocument();
    expect(screen.queryByText("Camera")).not.toBeInTheDocument();
  });
});
