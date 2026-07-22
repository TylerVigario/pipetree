/**
 * DateRangeFilter — popover wrapping react-day-picker. The trigger shows the
 * `display` string and toggles the popover via `onToggle`; when shown, the
 * popover renders Clear/Done controls (firing `onClear` / `onDone`) and a day
 * grid whose selections flow back through `onChange`. We drive the controlled
 * callbacks and the day grid rather than asserting the picker's internal chrome.
 */

import type { ComponentProps } from "react";
import type { DateRange } from "react-day-picker";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DateRangeFilter } from "@/components/submissions-filter/date-range-filter";

function renderFilter(over: Partial<ComponentProps<typeof DateRangeFilter>> = {}) {
  const props = {
    dateRange: undefined as DateRange | undefined,
    onChange: vi.fn(),
    onClear: vi.fn(),
    onDone: vi.fn(),
    display: "Select dates",
    numberOfMonths: 1,
    show: false,
    onToggle: vi.fn(),
    ...over,
  };
  render(<DateRangeFilter {...props} />);
  return props;
}

describe("DateRangeFilter", () => {
  it("renders the display string on the trigger", () => {
    renderFilter({ display: "Jun 1 - Jun 30, 2026" });
    expect(screen.getByText("Jun 1 - Jun 30, 2026")).toBeInTheDocument();
  });

  it("fires onToggle when the trigger is clicked", () => {
    const props = renderFilter();
    fireEvent.click(screen.getByText("Select dates").closest("button")!);
    expect(props.onToggle).toHaveBeenCalledTimes(1);
  });

  it("does not render the popover controls while collapsed", () => {
    renderFilter({ show: false });
    expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
  });

  it("fires onClear and onDone from the open popover", () => {
    const props = renderFilter({ show: true });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(props.onClear).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(props.onDone).toHaveBeenCalledTimes(1);
  });

  it("flows a day-grid selection back through onChange", () => {
    const props = renderFilter({ show: true });
    // react-day-picker renders one gridcell button per visible day; clicking
    // one triggers range selection, which the component forwards via onChange.
    const dayButtons = screen
      .getAllByRole("button")
      .filter((b) => /^\d+$/.test(b.textContent ?? ""));
    fireEvent.click(dayButtons[10]);
    expect(props.onChange).toHaveBeenCalledTimes(1);
    const firstArg = vi.mocked(props.onChange).mock.calls[0]?.[0] as DateRange | undefined;
    expect(firstArg?.from).toBeInstanceOf(Date);
  });
});
