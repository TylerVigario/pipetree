/**
 * DatePicker — calendar dropdown over a YYYY-MM-DD string value.
 *
 * Behavior under test: the trigger shows a humanized value (or the
 * placeholder when empty), the calendar opens/closes on the trigger,
 * and selecting a day fires onChange with a YYYY-MM-DD string in the
 * month the seeded value pins.
 */

import { describe, expect, it, vi } from "vitest";
import { format } from "date-fns";
import { fireEvent, screen, within } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { DatePicker } from "@/components/ui/date-picker";

describe("DatePicker", () => {
  it("shows the placeholder when there is no value", () => {
    renderWithProviders(<DatePicker value="" onChange={vi.fn()} placeholder="Pick a day" />);
    expect(screen.getByRole("button", { name: "Pick a day" })).toBeInTheDocument();
  });

  it("renders a humanized display for a YYYY-MM-DD value", () => {
    renderWithProviders(<DatePicker value="2026-03-15" onChange={vi.fn()} />);
    expect(screen.getByText("Mar 15, 2026")).toBeInTheDocument();
  });

  it("toggles the calendar dialog open and closed via the trigger", () => {
    renderWithProviders(<DatePicker value="2026-03-15" onChange={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: /Selected date/ });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("fires onChange with a YYYY-MM-DD string when a day is selected", () => {
    const onChange = vi.fn();
    renderWithProviders(<DatePicker value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Select date" }));
    const dialog = screen.getByRole("dialog", { name: "Choose date" });
    // The calendar opens to the current month; the 10th always exists.
    // Derive the expected ISO date from `now` so the assertion holds on
    // any run date, then match the day cell by its full date label.
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dayLabel = format(new Date(yyyy, now.getMonth(), 10), "EEEE, MMMM do, yyyy");
    fireEvent.click(within(dialog).getByRole("button", { name: dayLabel }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe(`${yyyy}-${mm}-10`);
    // Selecting a day closes the dialog.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
