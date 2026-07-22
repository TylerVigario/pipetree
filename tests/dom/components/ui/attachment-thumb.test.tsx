/**
 * AttachmentThumb branches on `fileType`: images render their generated
 * `_thumb.jpg` via next/image; every other kind renders a Lucide icon in
 * a kind-coded backplate. These tests pin the image vs non-image fork and
 * the alt/caption fallback chain.
 */

import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { AttachmentThumb } from "@/components/ui/attachment-thumb";
import { FileType } from "@/lib/enum-metadata";

type Attachment = {
  id: number;
  fileName?: string | null;
  caption?: string | null;
  fileType: FileType;
};

function render(attachment: Attachment) {
  return renderWithProviders(<AttachmentThumb attachment={attachment} size={56} />);
}

describe("AttachmentThumb", () => {
  it("renders an img pointing at the thumb variant for an image attachment", () => {
    render({ id: 42, fileType: FileType.image, caption: "Manhole cover" });
    const img = screen.getByRole("img", { name: "Manhole cover" });
    // next/image rewrites the src but preserves the underlying path query.
    expect(img.getAttribute("src")).toContain("/api/attachments/42");
    expect(img.getAttribute("src")).toContain("variant=thumb");
  });

  it("falls back to the file name for alt text when no caption is set", () => {
    render({ id: 7, fileType: FileType.image, fileName: "site-map.png" });
    expect(screen.getByRole("img", { name: "site-map.png" })).toBeInTheDocument();
  });

  it("renders an icon backplate (no img) for a pdf attachment", () => {
    const { container } = render({ id: 9, fileType: FileType.pdf, fileName: "jsa.pdf" });
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    // The backplate carries the file name as its title for hover identity.
    expect(container.querySelector('[title="jsa.pdf"]')).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("renders an icon backplate for a video attachment", () => {
    render({ id: 11, fileType: FileType.video, fileName: "run.mp4" });
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTitle("run.mp4")).toBeInTheDocument();
  });
});
