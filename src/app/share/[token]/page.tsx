/**
 * Public shared-submission view — the anonymous read surface behind a
 * capability URL (docs/platform/share-links.md).
 *
 * What the outsider sees is THE LOG AS SUBMITTED: every entry the
 * operator recorded (including unsuccessful/questionable results —
 * they're the truthful record), photos, and submission attachments.
 * What they never see is the internal review layer: no qcStatus, no
 * PM actions, no audit trail, no edit affordances, no drafts.
 *
 * Posture: noindex + no-referrer (capability URLs must not leak via
 * search or Referer), per-IP rate limit on lookups, and 404 for
 * malformed / unknown / revoked / expired tokens alike.
 */

import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import Image from "next/image";
import prisma from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { loadSubmissionEntries } from "@/lib/submissions/entries/load";
import { recordShareView, resolveShareToken } from "@/lib/share/share-links";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { TIMEZONE, formatCalendarDate } from "@/lib/timezone";
import { ShareView } from "./share-view";

export const metadata: Metadata = {
  title: "Shared submission",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const SHARE_VIEWS_PER_MIN_PER_IP = 30;

interface PageProps {
  params: Promise<{ token: string }>;
}

export default async function SharePage({ params }: PageProps) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const limit = checkRateLimit(`share-view:${ip}`, SHARE_VIEWS_PER_MIN_PER_IP, 60);
  if (!limit.allowed) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-sm text-gray-600">
        Too many requests — try again shortly.
      </div>
    );
  }

  const { token } = await params;
  const link = await resolveShareToken(token);
  if (!link) notFound();

  const [submission, entries, brand] = await Promise.all([
    prisma.submission.findUnique({
      where: { id: link.submissionId },
      include: {
        project: { select: { name: true, client: { select: { name: true } } } },
        truck: { select: { name: true, friendlyName: true } },
        user: { select: { firstName: true, lastName: true } },
        attachments: {
          // Submission-scope only (Map / JSA / Documents) — entry
          // photos ride on their entries; drafts never appear here.
          where: { entryId: null, draftId: null },
          orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          include: { imageMetadata: true, pdfMetadata: true },
        },
      },
    }),
    loadSubmissionEntries(link.submissionId),
    getBrand(),
  ]);
  // Cascade-deleted submission with a surviving link row can't happen
  // (FK cascade removes the link), but belt-and-suspenders.
  if (!submission) notFound();

  await recordShareView(link.id);

  const operator = `${submission.user.firstName} ${submission.user.lastName}`;
  const truckLabel = submission.truck.friendlyName ?? submission.truck.name;
  const dateStr = formatCalendarDate(submission.workDate, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center gap-3">
          <Image
            src={brand.chromeLogoSrc}
            alt={brand.appOwner ?? brand.appName}
            width={32}
            height={32}
            className="rounded"
          />
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-gray-900 truncate">
              {submission.project.name}
            </h1>
            <p className="text-xs text-gray-500 truncate">
              {submission.project.client.name} · shared read-only view
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        <section className="bg-white rounded-lg border border-gray-200 p-4">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-gray-500">Work date</dt>
              <dd className="text-gray-900">{dateStr}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Operator</dt>
              <dd className="text-gray-900">{operator}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Truck</dt>
              <dd className="text-gray-900">{truckLabel}</dd>
            </div>
          </dl>
          {submission.notes && (
            <p className="mt-3 pt-3 border-t border-gray-100 text-sm text-gray-700 whitespace-pre-wrap">
              {submission.notes}
            </p>
          )}
        </section>

        <ShareView
          token={token}
          entries={entries}
          attachments={submission.attachments}
          timeZone={TIMEZONE}
        />

        <footer className="pb-8 text-center text-xs text-gray-400">
          Read-only view shared via {brand.appName}. Contact {brand.appOwner ?? brand.appName} for
          questions about this work.
        </footer>
      </main>
    </div>
  );
}
