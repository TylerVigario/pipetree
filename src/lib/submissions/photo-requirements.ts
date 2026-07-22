/**
 * Shared attachment-requirement validation used by both the per-entry
 * finalize path (drafts/[draftId] POST) and the full-submission
 * submit path. See docs/platform/attachments.md.
 *
 * The required-category policy lives as code-side maps in
 * `src/lib/enum-metadata.ts` (`EntryAttachmentRequirements` per
 * entry type, `SubmissionAttachmentRequirements` for submission
 * scope) — closed dev-controlled set, no DB rows. This module just
 * counts attached photos against the static policy.
 */

import type { Prisma } from "@generated/prisma/client";
import prisma from "@/lib/db";
import {
  AttachmentCategory,
  AttachmentCategoryMeta,
  type AttachmentRequirement,
  EntryAttachmentRequirements,
  EntryType,
  SubmissionAttachmentRequirements,
} from "@/lib/enum-metadata";

export interface UnsatisfiedCategory {
  category: AttachmentCategory;
  categoryLabel: string;
  minCount: number;
  have: number;
}

async function checkAgainst(
  client: Prisma.TransactionClient | typeof prisma,
  rules: readonly AttachmentRequirement[],
  attachmentWhere: Prisma.AttachmentWhereInput,
): Promise<UnsatisfiedCategory[]> {
  const required = rules.filter((r) => r.required);
  if (required.length === 0) return [];

  const attachments = await client.attachment.findMany({
    where: attachmentWhere,
    select: { category: true },
  });
  const countByCategory = new Map<AttachmentCategory, number>();
  for (const a of attachments) {
    countByCategory.set(a.category, (countByCategory.get(a.category) ?? 0) + 1);
  }

  const unsatisfied: UnsatisfiedCategory[] = [];
  for (const rule of required) {
    const have = countByCategory.get(rule.category) ?? 0;
    if (have < rule.minCount) {
      unsatisfied.push({
        category: rule.category,
        categoryLabel: AttachmentCategoryMeta[rule.category].label,
        minCount: rule.minCount,
        have,
      });
    }
  }
  return unsatisfied;
}

export function checkDraftRequirements(
  client: Prisma.TransactionClient | typeof prisma,
  draftId: number,
  entryType: EntryType,
): Promise<UnsatisfiedCategory[]> {
  return checkAgainst(client, EntryAttachmentRequirements[entryType], { draftId });
}

export function checkEntryRequirements(
  client: Prisma.TransactionClient | typeof prisma,
  entryId: number,
  entryType: EntryType,
): Promise<UnsatisfiedCategory[]> {
  return checkAgainst(client, EntryAttachmentRequirements[entryType], { entryId });
}

/**
 * Check submission-scope requirements (the `SubmissionAttachmentRequirements`
 * list — currently just "Map required"). Used by the submit gate to verify
 * the Map is present before accepting the submission.
 */
export function checkSubmissionRequirements(
  client: Prisma.TransactionClient | typeof prisma,
  submissionId: number,
): Promise<UnsatisfiedCategory[]> {
  return checkAgainst(client, SubmissionAttachmentRequirements, {
    submissionId,
    entryId: null,
    draftId: null,
  });
}
