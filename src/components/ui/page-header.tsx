import { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";

interface PageHeaderProps {
  /** Page title - optional when using navigation-only mode with backHref */
  title?: string;
  subtitle?: ReactNode;
  count?: number;
  countLabel?: string;
  actions?: ReactNode;
  /** When provided, renders as a detail page with back navigation */
  backHref?: string;
  /** Label for back link (default: "Back") */
  backLabel?: string;
  /** Optional badge/status indicator displayed after the title */
  badge?: ReactNode;
  /** When provided, the title becomes a link */
  titleHref?: string;
}

export function PageHeader({
  title,
  subtitle,
  count,
  countLabel = "total",
  actions,
  backHref,
  backLabel = "Back",
  badge,
  titleHref,
}: PageHeaderProps) {
  // Detail page layout (with back navigation)
  if (backHref) {
    // Navigation-only mode (no title - title is in card header)
    if (!title) {
      return (
        <div className="flex items-center justify-between">
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 text-sm text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </Link>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      );
    }

    // Full detail page layout (back + title + actions)
    return (
      <div className="space-y-3">
        {/* Top row: back button left, actions right */}
        <div className="flex items-center justify-between">
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 text-sm text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </Link>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>

        {/* Title row */}
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
              {titleHref ? (
                <Link href={titleHref} className="hover:text-[#1e3a5f] transition-colors">
                  {title}
                </Link>
              ) : (
                title
              )}
            </h1>
            {badge}
          </div>
          {subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}
        </div>
      </div>
    );
  }

  // List page layout (original behavior)
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="flex items-baseline gap-2 sm:gap-3">
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          {count !== undefined && (
            <span className="text-sm text-gray-500">
              {count} <span className="hidden sm:inline">{countLabel}</span>
            </span>
          )}
        </div>
        {subtitle && <p className="text-sm text-gray-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 sm:gap-4">{actions}</div>}
    </div>
  );
}
