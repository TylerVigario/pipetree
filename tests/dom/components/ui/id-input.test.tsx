/**
 * IdInput — suggestion-aware free-text input for pipe identifiers
 * (lateralId / branchId). Mirrors the ID-half of AccessPointInput.
 *
 * Behavior under test: typing opens the dropdown and reports raw text
 * via onChange (commit paths), clicking a suggestion commits it, the
 * "Use ..." create option appears for non-matching text, and Enter
 * commits the first filtered match.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { IdInput } from "@/components/ui/id-input";

describe("IdInput", () => {
  it("displays the current value in the input", () => {
    renderWithProviders(<IdInput label="Lateral ID" value="L-9" onChange={vi.fn()} />);
    expect(screen.getByRole("textbox")).toHaveValue("L-9");
  });

  it("opens the dropdown on focus and commits a clicked suggestion", () => {
    const onChange = vi.fn();
    renderWithProviders(
      <IdInput label="Lateral ID" value="" onChange={onChange} suggestions={["L-1", "L-2"]} />,
    );
    fireEvent.focus(screen.getByRole("textbox"));
    fireEvent.click(screen.getByRole("button", { name: "L-1" }));
    expect(onChange).toHaveBeenCalledWith("L-1");
  });

  it("filters suggestions to the typed search", () => {
    renderWithProviders(
      <IdInput
        label="Lateral ID"
        value=""
        onChange={vi.fn()}
        suggestions={["L-1", "L-10", "B-3"]}
      />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "L-1" } });
    expect(screen.getByRole("button", { name: "L-10" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "B-3" })).not.toBeInTheDocument();
  });

  it("offers a create option and commits free text that matches no suggestion", () => {
    const onChange = vi.fn();
    renderWithProviders(
      <IdInput label="Lateral ID" value="" onChange={onChange} suggestions={["L-1"]} />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "L-99" } });
    fireEvent.click(screen.getByRole("button", { name: 'Use "L-99"' }));
    expect(onChange).toHaveBeenCalledWith("L-99");
  });

  it("commits the first filtered match on Enter", () => {
    const onChange = vi.fn();
    renderWithProviders(
      <IdInput label="Lateral ID" value="" onChange={onChange} suggestions={["L-1", "L-10"]} />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "L-1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("L-1");
  });
});
