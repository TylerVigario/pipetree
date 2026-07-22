/**
 * PayloadView renders a pre-computed `PayloadDisplay` (the structured
 * output of describeEventPayload). It's a pure presentational switch on
 * `display.kind`, so these tests feed minimal hand-built fixtures of each
 * variant and pin the per-kind rendering: state line, snapshot rows,
 * diff before→after pairs, and the two "render nothing" guards.
 */

import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { PayloadView } from "@/components/audit/payload-view";
import type { PayloadDisplay } from "@/lib/audit/format-event";

describe("PayloadView", () => {
  it("renders nothing for the empty kind", () => {
    const { container } = renderWithProviders(<PayloadView display={{ kind: "empty" }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the single text line for the state kind", () => {
    const display: PayloadDisplay = { kind: "state", text: "1 entry moved" };
    renderWithProviders(<PayloadView display={display} />);
    expect(screen.getByText("1 entry moved")).toBeInTheDocument();
  });

  it("renders nothing for a state kind with empty text", () => {
    const { container } = renderWithProviders(
      <PayloadView display={{ kind: "state", text: "" }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a label/value row per entry for the snapshot kind", () => {
    const display: PayloadDisplay = {
      kind: "snapshot",
      entries: [
        { field: "resultCode", label: "Result", value: "success", isLong: false },
        { field: "distance", label: "Distance", value: "50", isLong: false },
      ],
    };
    renderWithProviders(<PayloadView display={display} />);
    expect(screen.getByText("Result")).toBeInTheDocument();
    expect(screen.getByText("success")).toBeInTheDocument();
    expect(screen.getByText("Distance")).toBeInTheDocument();
    expect(screen.getByText("50")).toBeInTheDocument();
  });

  it("renders the before and after halves of each diff entry", () => {
    const display: PayloadDisplay = {
      kind: "diff",
      entries: [{ field: "distance", label: "Distance", before: "40", after: "60", isLong: false }],
    };
    renderWithProviders(<PayloadView display={display} />);
    expect(screen.getByText("Distance")).toBeInTheDocument();
    expect(screen.getByText("40")).toBeInTheDocument();
    expect(screen.getByText("60")).toBeInTheDocument();
  });
});
