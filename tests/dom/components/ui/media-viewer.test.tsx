/**
 * MediaViewer wraps react-photo-view. The slider portals its chrome to
 * document.body, so assertions use `screen` (whole document) rather than
 * the render container. These tests pin the cross-kind invariants the
 * component owns: the overlay (caption / category / metadata chips), the
 * counter, and the image-only rotate toolbar gate. The slider's internal
 * pinch/zoom/swipe machinery is react-photo-view's, not ours.
 */

import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { MediaViewer, type ViewerMedia } from "@/components/ui/media-viewer";
import { CaptureSource } from "@/lib/enum-metadata";

function render(media: ViewerMedia[], index = 0) {
  const onClose = vi.fn();
  const onIndexChange = vi.fn();
  renderWithProviders(
    <MediaViewer media={media} index={index} onClose={onClose} onIndexChange={onIndexChange} />,
  );
  return { onClose, onIndexChange };
}

describe("MediaViewer", () => {
  it("renders the caption and category overlay for the active item", () => {
    render([{ kind: "image", src: "/a.jpg", caption: "Manhole 12", category: "before_work" }]);
    expect(screen.getByText("Manhole 12")).toBeInTheDocument();
    expect(screen.getByText("before_work")).toBeInTheDocument();
  });

  it("renders metadata chips in the overlay when the active item carries metadata", () => {
    render([
      {
        kind: "image",
        src: "/a.jpg",
        metadata: {
          latitude: 36.7,
          longitude: -119.8,
          gpsAccuracy: 4,
          heading: null,
          headingAccuracy: null,
          pitch: null,
          capturedAt: new Date(),
          captureSource: CaptureSource.camera,
        },
      },
    ]);
    expect(screen.getByRole("link", { name: /±4m/ })).toBeInTheDocument();
    expect(screen.getByText("Camera")).toBeInTheDocument();
  });

  it("omits the overlay entirely when the active item has no caption/category/metadata", () => {
    render([{ kind: "image", src: "/a.jpg" }]);
    // Nothing to overlay → no map link, no source chip.
    expect(screen.queryByText("Camera")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows the rotate toolbar button when the active item is an image", () => {
    render([{ kind: "image", src: "/a.jpg" }]);
    // The slider's close X also carries the toolbarIcon class on an <svg>;
    // our rotate control is the <button> variant, so scope to that element.
    expect(document.body.querySelector("button.PhotoView-Slider__toolbarIcon")).toBeInTheDocument();
  });

  it("hides the rotate toolbar button when the active item is a pdf", () => {
    render([{ kind: "pdf", src: "/doc.pdf" }], 0);
    expect(
      document.body.querySelector("button.PhotoView-Slider__toolbarIcon"),
    ).not.toBeInTheDocument();
  });
});
