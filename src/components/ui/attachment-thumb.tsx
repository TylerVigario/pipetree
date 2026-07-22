import type { FileType } from "@/lib/enum-metadata";
/**
 * Universal thumb cell for any `Attachment`. Image-kind attachments
 * render their generated `_thumb.jpg`; everything else renders a
 * kind-coded Lucide icon in a colored backplate.
 *
 * Kind-specific real thumbnails (PDF first-page render, video frame,
 * audio waveform) are deferred — when they land, this component
 * extends with one branch per kind that prefers the generated thumb
 * and falls back to the icon if generation failed. The icon set is
 * the permanent backstop for "we don't have a real preview for this
 * kind yet" and for "generation failed."
 */

import NextImage from "next/image";
import { File, FileText, Video } from "lucide-react";
import { cn } from "@/lib/utils";

interface AttachmentThumbProps {
  /** Minimum shape — `EntryAttachment` and `SubmissionAttachment` both satisfy this. */
  attachment: {
    id: number;
    fileName?: string | null;
    caption?: string | null;
    fileType: FileType;
  };
  /** Pixel dimension. Renders as a square. Common values: 32 (file
   *  list rows), 56 (entry-attachments thumb strip). */
  size: number;
  /** Additional classes applied to the outer element. */
  className?: string;
}

/** FileType → icon + backplate color. The "image" branch isn't here
 *  because images render their real thumb upstream and never hit this
 *  function — but the default catches it as a defense-in-depth. */
function kindStyle(code: FileType): { Icon: typeof File; bg: string; fg: string } {
  switch (code) {
    case "pdf":
      return { Icon: FileText, bg: "bg-red-100", fg: "text-red-600" };
    case "video":
      return { Icon: Video, bg: "bg-purple-100", fg: "text-purple-600" };
    default:
      return { Icon: File, bg: "bg-gray-100", fg: "text-gray-500" };
  }
}

export function AttachmentThumb({ attachment, size, className }: AttachmentThumbProps) {
  const dim = `${size}px`;
  const baseClass = cn("rounded border border-gray-200 shrink-0", className);

  if (attachment.fileType === "image") {
    return (
      <NextImage
        src={`/api/attachments/${attachment.id}?variant=thumb`}
        alt={attachment.caption ?? attachment.fileName ?? "Attachment"}
        width={size}
        height={size}
        unoptimized
        className={cn(baseClass, "object-cover")}
        style={{ width: dim, height: dim }}
      />
    );
  }

  const { Icon, bg, fg } = kindStyle(attachment.fileType);
  // Icon ~= half the cell size, bounded so 32px cells stay legible
  // and 56px cells don't waste real estate.
  const iconSize = Math.max(14, Math.floor(size * 0.45));
  return (
    <div
      className={cn(baseClass, bg, fg, "flex items-center justify-center")}
      style={{ width: dim, height: dim }}
      title={attachment.fileName ?? undefined}
    >
      <Icon style={{ width: iconSize, height: iconSize }} />
    </div>
  );
}
