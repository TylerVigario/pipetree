/**
 * Shared entry-form pickers (`entries/shared.tsx`) — pure value/onChange
 * controls, no providers. Exemplar for the provider-less component pattern.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  DirectionPicker,
  ResultCodePicker,
  SystemPicker,
} from "@/app/(dashboard)/submissions/[id]/entries/shared";
import { Direction, PipeSystem, ResultCode } from "@/lib/enum-metadata";

describe("ResultCodePicker", () => {
  it("renders the three result options", () => {
    render(<ResultCodePicker value={null} onChange={() => {}} />);
    expect(screen.getByRole("button", { name: /Pass/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Review/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Fail/ })).toBeInTheDocument();
  });

  it("calls onChange with the picked result code", () => {
    const onChange = vi.fn();
    render(<ResultCodePicker value={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Review/ }));
    expect(onChange).toHaveBeenCalledWith(ResultCode.questionable);
  });
});

describe("SystemPicker", () => {
  it("calls onChange with the other system when toggled", () => {
    const onChange = vi.fn();
    render(<SystemPicker value={PipeSystem.sewer} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "storm" }));
    expect(onChange).toHaveBeenCalledWith(PipeSystem.storm);
  });
});

describe("DirectionPicker", () => {
  it("calls onChange with the picked direction", () => {
    const onChange = vi.fn();
    render(<DirectionPicker value={Direction.upstream} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "downstream" }));
    expect(onChange).toHaveBeenCalledWith(Direction.downstream);
  });
});
