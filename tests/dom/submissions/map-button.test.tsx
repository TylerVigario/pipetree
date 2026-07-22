/**
 * MapButton owns the open state for the SubmissionMap modal. With no
 * Maps API key in context (the test default is ""), SubmissionMap renders
 * its "not configured" fallback modal instead of loading Google Maps —
 * which lets us exercise the open/close toggle deterministically without
 * stubbing the maps SDK. The pin-rendering itself is SubmissionMap's job.
 */

import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { MapButton } from "@/app/(dashboard)/submissions/[id]/map-button";

describe("MapButton", () => {
  it("renders the trigger collapsed with no modal mounted initially", () => {
    renderWithProviders(<MapButton pins={[]} projectCenter={null} />);
    const trigger = screen.getByRole("button", { name: "View map" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Google Maps API key not configured")).not.toBeInTheDocument();
  });

  it("opens the map modal on click and flips aria-expanded", () => {
    renderWithProviders(<MapButton pins={[]} projectCenter={null} />);
    const trigger = screen.getByRole("button", { name: "View map" });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Google Maps API key not configured")).toBeInTheDocument();
  });

  it("closes the modal when Escape is pressed", () => {
    renderWithProviders(<MapButton pins={[]} projectCenter={null} />);
    fireEvent.click(screen.getByRole("button", { name: "View map" }));
    expect(screen.getByText("Google Maps API key not configured")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("Google Maps API key not configured")).not.toBeInTheDocument();
  });
});
