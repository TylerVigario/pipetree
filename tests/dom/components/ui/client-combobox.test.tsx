/**
 * ClientCombobox — search-or-create combobox over a client list passed in as a
 * prop (no network). Typing filters the list case-insensitively; picking an
 * existing client fires `onChange(name, id)`; typing a non-existent name reveals
 * a "+ Create" affordance that fires `onChange(name, null)`. The selected value
 * is shown below the input when the dropdown is closed.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ClientCombobox, type ClientOption } from "@/components/ui/client-combobox";

const clients: ClientOption[] = [
  { id: 1, name: "Acme Water" },
  { id: 2, name: "Borough Sewer Dept" },
  { id: 3, name: "City Utilities" },
];

describe("ClientCombobox", () => {
  it("opens on focus and lists every client", () => {
    render(<ClientCombobox clients={clients} value="" onChange={() => {}} />);
    fireEvent.focus(screen.getByRole("combobox"));
    for (const c of clients) {
      expect(screen.getByRole("button", { name: c.name })).toBeInTheDocument();
    }
  });

  it("filters the options case-insensitively as the user types", () => {
    render(<ClientCombobox clients={clients} value="" onChange={() => {}} />);
    fireEvent.focus(screen.getByRole("combobox"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "sewer" } });
    expect(screen.getByRole("button", { name: "Borough Sewer Dept" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Acme Water" })).not.toBeInTheDocument();
  });

  it("fires onChange with name + id when an existing client is picked", () => {
    const onChange = vi.fn();
    render(<ClientCombobox clients={clients} value="" onChange={onChange} />);
    fireEvent.focus(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("button", { name: "City Utilities" }));
    expect(onChange).toHaveBeenCalledWith("City Utilities", 3);
  });

  it("offers a create affordance for a novel name, firing onChange(name, null)", () => {
    const onChange = vi.fn();
    render(<ClientCombobox clients={clients} value="" onChange={onChange} />);
    fireEvent.focus(screen.getByRole("combobox"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "New Client Co" } });
    fireEvent.click(screen.getByRole("button", { name: /Create .*New Client Co/ }));
    expect(onChange).toHaveBeenCalledWith("New Client Co", null);
  });

  it("shows the selected value summary when closed", () => {
    render(<ClientCombobox clients={clients} value="Acme Water" onChange={() => {}} />);
    expect(screen.getByText("Acme Water")).toBeInTheDocument();
    expect(screen.getByText(/Selected:/)).toBeInTheDocument();
  });
});
