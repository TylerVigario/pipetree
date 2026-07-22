/**
 * StatusFilter — controlled segmented button group. Renders one button per
 * status option, highlights the active value, and fires `onChange` with the
 * picked option's value. Same behavior across both visual variants.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { StatusFilter, type StatusOption } from "@/components/submissions-filter/status-filter";

const options: readonly StatusOption[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "submitted", label: "Submitted" },
  { value: "archived", label: "Archived" },
] as const;

describe("StatusFilter", () => {
  it("renders a button for every status option", () => {
    render(
      <StatusFilter value="all" onChange={() => {}} statusOptions={options} variant="desktop" />,
    );
    for (const opt of options) {
      expect(screen.getByRole("button", { name: opt.label })).toBeInTheDocument();
    }
  });

  it("calls onChange with the picked option value", () => {
    const onChange = vi.fn();
    render(
      <StatusFilter value="all" onChange={onChange} statusOptions={options} variant="desktop" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Submitted" }));
    expect(onChange).toHaveBeenCalledWith("submitted");
  });

  it("marks the active value's button as selected via the accent style", () => {
    render(
      <StatusFilter value="draft" onChange={() => {}} statusOptions={options} variant="desktop" />,
    );
    expect(screen.getByRole("button", { name: "Drafts" }).className).toContain("bg-[#1e3a5f]");
    expect(screen.getByRole("button", { name: "All" }).className).not.toContain("bg-[#1e3a5f]");
  });

  it("fires onChange in the mobile variant too", () => {
    const onChange = vi.fn();
    render(
      <StatusFilter value="all" onChange={onChange} statusOptions={options} variant="mobile" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));
    expect(onChange).toHaveBeenCalledWith("archived");
  });
});
