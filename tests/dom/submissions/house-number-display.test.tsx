/**
 * HouseNumberDisplay — fullscreen overlay shown to identify the address
 * on video. Verifies it gates on `open` + a non-empty house number,
 * renders the number plus the joined lateral/branch subtitle, and fires
 * `onClose` on tap and on the Escape / Space keys.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { HouseNumberDisplay } from "@/app/(dashboard)/submissions/[id]/house-number-display";

describe("HouseNumberDisplay", () => {
  it("renders nothing while closed", () => {
    const { container } = renderWithProviders(
      <HouseNumberDisplay open={false} onClose={vi.fn()} houseNumber="1420" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the house number is empty even if open", () => {
    const { container } = renderWithProviders(
      <HouseNumberDisplay open onClose={vi.fn()} houseNumber="" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the house number and a joined subtitle when open", () => {
    renderWithProviders(
      <HouseNumberDisplay
        open
        onClose={vi.fn()}
        houseNumber="1420"
        streetName="Oak St"
        lateralId="L1"
        branchId="B2"
      />,
    );
    expect(screen.getByText("1420")).toBeInTheDocument();
    expect(screen.getByText("Oak St · L1 · B2")).toBeInTheDocument();
    expect(screen.getByText("Tap anywhere to close")).toBeInTheDocument();
  });

  it("omits the subtitle entirely when no street/lateral/branch is given", () => {
    renderWithProviders(<HouseNumberDisplay open onClose={vi.fn()} houseNumber="55" />);
    expect(screen.getByText("55")).toBeInTheDocument();
    // The middle-dot separator only appears inside a populated subtitle.
    expect(screen.queryByText(/·/)).not.toBeInTheDocument();
  });

  it("fires onClose on tap and on the Escape and Space keys", () => {
    const onClose = vi.fn();
    renderWithProviders(<HouseNumberDisplay open onClose={onClose} houseNumber="1420" />);
    const overlay = screen.getByRole("button");

    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(overlay, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(overlay, { key: " " });
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
