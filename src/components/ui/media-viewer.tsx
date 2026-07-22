"use client";

import { useState, useCallback, useEffect } from "react";
import { createPortal } from "react-dom";
import { PhotoSlider } from "react-photo-view";
import { RotateCw, FileText } from "lucide-react";
import "react-photo-view/dist/react-photo-view.css";
import { PhotoMetadataChips, type PhotoMetadata } from "./photo-metadata-chips";

interface MediaCommon {
  caption?: string | null;
  category?: string | null;
  /** Capture metadata for the chip overlay. Optional — items
   *  without metadata (PDFs, attachments, legacy uploads) just
   *  don't render chips. */
  metadata?: PhotoMetadata | null;
}

export type ViewerMedia =
  | (MediaCommon & { kind: "image"; src: string; alt?: string })
  | (MediaCommon & { kind: "pdf"; src: string })
  | (MediaCommon & { kind: "video"; src: string; poster?: string });

interface MediaViewerProps {
  media: ViewerMedia[];
  index: number;
  onClose: () => void;
  onIndexChange?: (index: number) => void;
}

/**
 * Fullscreen viewer for mixed media. Images get pinch-zoom, pan,
 * rotation, and swipe (via react-photo-view). PDFs render via
 * react-pdf as a vertical scroll of all pages. Videos render with
 * native HTML5 controls. Navigation chrome (prev/next, close,
 * overlay chips) is uniform across all three.
 */
export function MediaViewer({ media, index, onClose, onIndexChange }: MediaViewerProps) {
  const [currentIndex, setCurrentIndex] = useState(index);

  const handleIndexChange = useCallback(
    (i: number) => {
      setCurrentIndex(i);
      onIndexChange?.(i);
    },
    [onIndexChange],
  );

  // Map ViewerMedia → react-photo-view DataType. Images use the
  // native `src` path so the slider's pinch-zoom / rotate apply.
  // Non-image kinds use the per-item `render` prop, which bypasses
  // the slider's photo machinery and lets us drop in arbitrary JSX.
  // Non-image slides only render when active — they portal to body,
  // and PhotoSlider keeps adjacent slides mounted for preload, so
  // without this gate stale PDFs / videos linger after navigating.
  const images = media.map((m, i) => {
    if (m.kind === "image") {
      return { key: i, src: m.src };
    }
    const isActive = i === currentIndex;
    if (m.kind === "pdf") {
      return { key: i, render: () => (isActive ? <PdfSlide src={m.src} /> : null) };
    }
    return {
      key: i,
      render: () => (isActive ? <VideoSlide src={m.src} poster={m.poster} /> : null),
    };
  });

  const currentKind = media[currentIndex]?.kind ?? "image";

  return (
    <PhotoSlider
      images={images}
      visible
      index={currentIndex}
      onIndexChange={handleIndexChange}
      onClose={onClose}
      maskClosable
      pullClosable
      toolbarRender={({ rotate, onRotate }) =>
        currentKind === "image" ? (
          <button
            type="button"
            className="PhotoView-Slider__toolbarIcon"
            onClick={() => onRotate(rotate + 90)}
          >
            <RotateCw className="w-5 h-5" />
          </button>
        ) : null
      }
      overlayRender={({ index: overlayIndex }) => {
        const item = media[overlayIndex];
        if (!item) return null;
        const hasContent =
          item.caption || item.category || (item.metadata && Object.keys(item.metadata).length > 0);
        if (!hasContent) return null;
        return (
          <div className="fixed bottom-0 left-0 right-0 z-2001 py-3 px-4 bg-linear-to-t from-black/60 to-transparent">
            <div className="flex flex-col items-center gap-2 text-center">
              {item.category && (
                <div className="text-xs text-white/50 font-medium uppercase tracking-wide pointer-events-none">
                  {item.category}
                </div>
              )}
              {item.caption && (
                <div className="text-sm text-white/80 pointer-events-none">{item.caption}</div>
              )}
              {item.metadata && <PhotoMetadataChips metadata={item.metadata} theme="dark" />}
            </div>
          </div>
        );
      }}
    />
  );
}

// ============================================================================
// Per-kind renderers
// ============================================================================

interface PdfModule {
  Document: React.ComponentType<{
    file: string;
    onLoadSuccess: (data: { numPages: number }) => void;
    onLoadError: (err: Error) => void;
    loading: React.ReactNode;
    children: React.ReactNode;
    options?: { verbosity?: number };
  }>;
  Page: React.ComponentType<{
    pageNumber: number;
    width?: number;
    loading: React.ReactNode;
  }>;
  verbosityLevel: number;
}

/**
 * Lifts non-image renderers out of PhotoBox's image-fit positioning.
 * PhotoBox computes absolute placement from intrinsic image size and
 * wraps children in a CSS-transformed container — which both lands
 * the content off-screen AND breaks `position: fixed` (a transformed
 * ancestor becomes the containing block). Portaling to document.body
 * escapes both. Z-index sits below PhotoSlider's chrome
 * (counter / close / overlay) at z-2001.
 */
function SlideOverlay({ children }: { children: React.ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center p-4 sm:p-12 pointer-events-none z-2001">
      <div className="pointer-events-auto" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function PdfSlide({ src }: { src: string }) {
  const [mod, setMod] = useState<PdfModule | null>(null);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [pageWidth, setPageWidth] = useState<number>(() =>
    typeof window === "undefined" ? 800 : Math.min(window.innerWidth - 96, 900),
  );

  useEffect(() => {
    void import("react-pdf").then((m) => {
      m.pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      setMod({
        Document: m.Document,
        Page: m.Page,
        verbosityLevel: m.pdfjs.VerbosityLevel.WARNINGS,
      });
    });
    void import("react-pdf/dist/Page/AnnotationLayer.css");
    void import("react-pdf/dist/Page/TextLayer.css");
  }, []);

  useEffect(() => {
    function onResize() {
      setPageWidth(Math.min(window.innerWidth - 96, 900));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (!mod) {
    return (
      <SlideOverlay>
        <div className="flex flex-col items-center justify-center text-white p-8">
          <FileText className="w-10 h-10 mb-3 animate-pulse" />
          <span className="text-sm">Loading PDF…</span>
        </div>
      </SlideOverlay>
    );
  }

  const { Document, Page } = mod;

  return (
    <SlideOverlay>
      <div
        className="bg-white rounded-md shadow-2xl overflow-auto"
        style={{ maxHeight: "calc(100vh - 8rem)" }}
      >
        <Document
          file={src}
          onLoadSuccess={({ numPages: n }) => setNumPages(n)}
          onLoadError={(err) => console.error("PDF load error", err)}
          loading={
            <div
              className="p-8 flex flex-col items-center justify-center"
              style={{ minHeight: 400, width: pageWidth }}
            >
              <FileText className="w-10 h-10 mb-3 text-gray-400 animate-pulse" />
              <span className="text-gray-500 text-sm">Loading PDF…</span>
            </div>
          }
        >
          {numPages != null
            ? Array.from({ length: numPages }, (_, i) => (
                <Page
                  key={i}
                  pageNumber={i + 1}
                  width={pageWidth}
                  loading={
                    <div
                      className="p-8 flex items-center justify-center"
                      style={{ minHeight: 400, width: pageWidth }}
                    >
                      <span className="text-gray-500 text-sm">Loading page…</span>
                    </div>
                  }
                />
              ))
            : null}
        </Document>
      </div>
    </SlideOverlay>
  );
}

function VideoSlide({ src, poster }: { src: string; poster?: string }) {
  return (
    <SlideOverlay>
      <video
        controls
        preload="metadata"
        src={src}
        poster={poster}
        className="max-w-[95vw] max-h-[calc(100vh-8rem)] rounded-md shadow-2xl bg-black"
      />
    </SlideOverlay>
  );
}
