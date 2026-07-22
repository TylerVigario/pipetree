/**
 * AccessPointInput — the type select + suggestion-aware ID input pair.
 *
 * Behavior under test: selecting a type fires onChange with the
 * `{ type, id }` shape, the ID input shows only for `requiresId` types
 * (and selecting a no-id type clears the id), and the suggestion
 * dropdown filters / commits free text via click.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { AccessPointInput } from "@/components/ui/access-point-input";
import { AccessPointType } from "@/lib/enum-metadata";

const MAINLINE_TYPES = [AccessPointType.MH, AccessPointType.CO, AccessPointType.M] as const;

describe("AccessPointInput", () => {
  it("fires onChange with the selected type and a cleared id for no-id types", () => {
    const onChange = vi.fn();
    renderWithProviders(
      <AccessPointInput
        label="From"
        types={MAINLINE_TYPES}
        type={null}
        id=""
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: AccessPointType.M } });
    expect(onChange).toHaveBeenCalledWith({ type: AccessPointType.M, id: "" });
  });

  it("clears the id when switching from a requiresId type to a no-id type", () => {
    const onChange = vi.fn();
    renderWithProviders(
      <AccessPointInput
        label="From"
        types={MAINLINE_TYPES}
        type={AccessPointType.MH}
        id="MH-7"
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: AccessPointType.M } });
    expect(onChange).toHaveBeenCalledWith({ type: AccessPointType.M, id: "" });
  });

  it("renders the ID text input only for requiresId types", () => {
    const { rerender } = renderWithProviders(
      <AccessPointInput
        label="From"
        types={MAINLINE_TYPES}
        type={AccessPointType.M}
        id=""
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByPlaceholderText("ID")).not.toBeInTheDocument();
    rerender(
      <AccessPointInput
        label="From"
        types={MAINLINE_TYPES}
        type={AccessPointType.MH}
        id=""
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByPlaceholderText("ID")).toBeInTheDocument();
  });

  it("opens the suggestion dropdown on focus and commits a click selection", () => {
    const onChange = vi.fn();
    renderWithProviders(
      <AccessPointInput
        label="From"
        types={MAINLINE_TYPES}
        type={AccessPointType.MH}
        id=""
        onChange={onChange}
        suggestions={["MH-1", "MH-2"]}
      />,
    );
    fireEvent.focus(screen.getByPlaceholderText("ID"));
    fireEvent.click(screen.getByRole("button", { name: "MH-2" }));
    expect(onChange).toHaveBeenCalledWith({ type: AccessPointType.MH, id: "MH-2" });
  });

  it("filters suggestions by the typed search and offers a create option", () => {
    const onChange = vi.fn();
    renderWithProviders(
      <AccessPointInput
        label="From"
        types={MAINLINE_TYPES}
        type={AccessPointType.MH}
        id=""
        onChange={onChange}
        suggestions={["MH-1", "MH-20", "CO-3"]}
      />,
    );
    const input = screen.getByPlaceholderText("ID");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "MH-2" } });
    expect(screen.getByRole("button", { name: "MH-20" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "CO-3" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: 'Use "MH-2"' }));
    expect(onChange).toHaveBeenCalledWith({ type: AccessPointType.MH, id: "MH-2" });
  });
});
