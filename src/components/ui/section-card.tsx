"use client";

import type { ReactNode } from "react";

interface SectionCardProps {
  title: string;
  description?: string;
  children: ReactNode;
  /** Optional slot rendered in the header's right edge (e.g. a small action button). */
  headerAction?: ReactNode;
}

/**
 * Shared visual wrapper for per-section cards. Used by the profile
 * page and the admin user detail page — both have the same "stack
 * of independently-saved cards" layout, and extracting this keeps
 * the chrome consistent across both surfaces.
 *
 * Scope stays minimal on purpose: title + description + body +
 * optional header slot. Each section still owns its own form,
 * state, save handler, and feedback banner.
 */
export function SectionCard({ title, description, children, headerAction }: SectionCardProps) {
  return (
    <div className="bg-white p-6 rounded-lg border border-gray-200">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h3 className="text-lg font-medium text-gray-900">{title}</h3>
          {description && <p className="text-sm text-gray-500 mt-0.5">{description}</p>}
        </div>
        {headerAction}
      </div>
      {children}
    </div>
  );
}

/**
 * Shared inline feedback block. Renders nothing when both error
 * and success are null. Used by every section's save handler so
 * the banners are visually consistent across cards on both the
 * profile page and the admin user detail page.
 */
export function SectionFeedback({
  error,
  success,
}: {
  error: string | null;
  success: string | null;
}) {
  if (!error && !success) return null;
  return (
    <div className="mb-4">
      {error && (
        <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md border border-red-200">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 text-sm text-green-700 bg-green-50 rounded-md border border-green-200">
          {success}
        </div>
      )}
    </div>
  );
}
