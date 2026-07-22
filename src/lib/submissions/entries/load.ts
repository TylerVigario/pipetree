/**
 * Cross-type reader for mixed-entry views (submission editor, audit
 * log, history). Issues one targeted typed `findMany` per child
 * table, merges into a single list sorted by base `sortOrder`, tags
 * each row with its `kind` discriminator.
 *
 * Consumers that want a single type (pipe-tree, dashboards) should
 * call `prisma.<child>.findMany(...)` directly with that type's
 * per-file read include — not this loader.
 *
 * This file is the ONLY place that imports from every per-type
 * module. Per-type modules never import from here — prevents
 * initialization cycles.
 */

import prisma from "@/lib/db";

import { MainlineInspectionRead, mainlineInspectionReadInclude } from "./mainline-inspection";
import { LateralInspectionRead, lateralInspectionReadInclude } from "./lateral-inspection";
import { BranchInspectionRead, branchInspectionReadInclude } from "./branch-inspection";
import { CustomerAccessRead, customerAccessReadInclude } from "./customer-access";
import {
  MainlineJettingRequestRead,
  mainlineJettingRequestReadInclude,
} from "./mainline-jetting-request";
import {
  LateralJettingRequestRead,
  lateralJettingRequestReadInclude,
} from "./lateral-jetting-request";
import {
  BranchJettingRequestRead,
  branchJettingRequestReadInclude,
} from "./branch-jetting-request";
import { MainlineJettingRead, mainlineJettingReadInclude } from "./mainline-jetting";
import { LateralJettingRead, lateralJettingReadInclude } from "./lateral-jetting";
import { BranchJettingRead, branchJettingReadInclude } from "./branch-jetting";
import { LateralCleaningRead, lateralCleaningReadInclude } from "./lateral-cleaning";
import { BranchCleaningRead, branchCleaningReadInclude } from "./branch-cleaning";
import {
  LateralCleanoutRequestRead,
  lateralCleanoutRequestReadInclude,
} from "./lateral-cleanout-request";
import {
  BranchCleanoutRequestRead,
  branchCleanoutRequestReadInclude,
} from "./branch-cleanout-request";
import {
  LateralCleanoutInstallRead,
  lateralCleanoutInstallReadInclude,
} from "./lateral-cleanout-install";
import {
  BranchCleanoutInstallRead,
  branchCleanoutInstallReadInclude,
} from "./branch-cleanout-install";
import {
  TrafficControlRequestRead,
  trafficControlRequestReadInclude,
} from "./traffic-control-request";
import { RepairRequestRead, repairRequestReadInclude } from "./repair-request";
import { NoteRead, noteReadInclude } from "./note";
import { AddressNoteRead, addressNoteReadInclude } from "./address-note";

/**
 * Discriminated union — every row from `loadSubmissionEntries` has
 * an explicit `kind` tag + its typed child fields. Client renders
 * by narrowing on `kind`.
 */
export type LoadedEntry =
  | ({ kind: "mainlineInspection" } & MainlineInspectionRead)
  | ({ kind: "lateralInspection" } & LateralInspectionRead)
  | ({ kind: "branchInspection" } & BranchInspectionRead)
  | ({ kind: "customerAccess" } & CustomerAccessRead)
  | ({ kind: "mainlineJettingRequest" } & MainlineJettingRequestRead)
  | ({ kind: "lateralJettingRequest" } & LateralJettingRequestRead)
  | ({ kind: "branchJettingRequest" } & BranchJettingRequestRead)
  | ({ kind: "mainlineJetting" } & MainlineJettingRead)
  | ({ kind: "lateralJetting" } & LateralJettingRead)
  | ({ kind: "branchJetting" } & BranchJettingRead)
  | ({ kind: "lateralCleaning" } & LateralCleaningRead)
  | ({ kind: "branchCleaning" } & BranchCleaningRead)
  | ({ kind: "lateralCleanoutRequest" } & LateralCleanoutRequestRead)
  | ({ kind: "branchCleanoutRequest" } & BranchCleanoutRequestRead)
  | ({ kind: "lateralCleanoutInstall" } & LateralCleanoutInstallRead)
  | ({ kind: "branchCleanoutInstall" } & BranchCleanoutInstallRead)
  | ({ kind: "trafficControlRequest" } & TrafficControlRequestRead)
  | ({ kind: "repairRequest" } & RepairRequestRead)
  | ({ kind: "note" } & NoteRead)
  | ({ kind: "addressNote" } & AddressNoteRead);

/** Narrow `LoadedEntry` to a single variant by its `kind` tag. Used
 *  by per-kind render components that take an already-narrowed entry
 *  from a switch in the consumer (no union accessor functions). */
export type LoadedEntryByKind<K extends LoadedEntry["kind"]> = Extract<LoadedEntry, { kind: K }>;

/**
 * Parallel-fetch every entry in the submission, one targeted query
 * per typed child. Returns a single list sorted by base.sortOrder
 * with an explicit `kind` discriminator for client-side narrowing.
 *
 * Pass `since` to scope the read to "rows whose entry.updatedAt has
 * advanced past `since`" — used by the delta endpoint at
 * `/api/submissions/{id}/changes` to return only what changed since
 * the client's last cursor. Deletions don't surface here (entries
 * are hard-deleted post-sub-PR-10) — the delta endpoint's separate
 * `deleted` channel queries `Event` for `submission_entry_deleted`
 * events with `recordedAt > since` instead.
 */
export async function loadSubmissionEntries(
  submissionId: number,
  options: { since?: Date } = {},
): Promise<LoadedEntry[]> {
  const where = {
    entry: {
      submissionId,
      ...(options.since ? { updatedAt: { gt: options.since } } : {}),
    },
  };
  const [
    mlInsp,
    latInsp,
    brInsp,
    ca,
    mlJetReq,
    latJetReq,
    brJetReq,
    mlJet,
    latJet,
    brJet,
    latClean,
    brClean,
    latCoReq,
    brCoReq,
    latCoIns,
    brCoIns,
    tcReq,
    repair,
    note,
    addrNote,
  ] = await Promise.all([
    prisma.mainlineInspection.findMany({ where, include: mainlineInspectionReadInclude }),
    prisma.lateralInspection.findMany({ where, include: lateralInspectionReadInclude }),
    prisma.branchInspection.findMany({ where, include: branchInspectionReadInclude }),
    prisma.customerAccess.findMany({ where, include: customerAccessReadInclude }),
    prisma.mainlineJettingRequest.findMany({ where, include: mainlineJettingRequestReadInclude }),
    prisma.lateralJettingRequest.findMany({ where, include: lateralJettingRequestReadInclude }),
    prisma.branchJettingRequest.findMany({ where, include: branchJettingRequestReadInclude }),
    prisma.mainlineJetting.findMany({ where, include: mainlineJettingReadInclude }),
    prisma.lateralJetting.findMany({ where, include: lateralJettingReadInclude }),
    prisma.branchJetting.findMany({ where, include: branchJettingReadInclude }),
    prisma.lateralCleaning.findMany({ where, include: lateralCleaningReadInclude }),
    prisma.branchCleaning.findMany({ where, include: branchCleaningReadInclude }),
    prisma.lateralCleanoutRequest.findMany({ where, include: lateralCleanoutRequestReadInclude }),
    prisma.branchCleanoutRequest.findMany({ where, include: branchCleanoutRequestReadInclude }),
    prisma.lateralCleanoutInstall.findMany({ where, include: lateralCleanoutInstallReadInclude }),
    prisma.branchCleanoutInstall.findMany({ where, include: branchCleanoutInstallReadInclude }),
    prisma.trafficControlRequest.findMany({ where, include: trafficControlRequestReadInclude }),
    prisma.repairRequest.findMany({ where, include: repairRequestReadInclude }),
    prisma.note.findMany({ where, include: noteReadInclude }),
    prisma.addressNote.findMany({ where, include: addressNoteReadInclude }),
  ]);

  const merged: LoadedEntry[] = [
    ...mlInsp.map((r) => ({ kind: "mainlineInspection" as const, ...r })),
    ...latInsp.map((r) => ({ kind: "lateralInspection" as const, ...r })),
    ...brInsp.map((r) => ({ kind: "branchInspection" as const, ...r })),
    ...ca.map((r) => ({ kind: "customerAccess" as const, ...r })),
    ...mlJetReq.map((r) => ({ kind: "mainlineJettingRequest" as const, ...r })),
    ...latJetReq.map((r) => ({ kind: "lateralJettingRequest" as const, ...r })),
    ...brJetReq.map((r) => ({ kind: "branchJettingRequest" as const, ...r })),
    ...mlJet.map((r) => ({ kind: "mainlineJetting" as const, ...r })),
    ...latJet.map((r) => ({ kind: "lateralJetting" as const, ...r })),
    ...brJet.map((r) => ({ kind: "branchJetting" as const, ...r })),
    ...latClean.map((r) => ({ kind: "lateralCleaning" as const, ...r })),
    ...brClean.map((r) => ({ kind: "branchCleaning" as const, ...r })),
    ...latCoReq.map((r) => ({ kind: "lateralCleanoutRequest" as const, ...r })),
    ...brCoReq.map((r) => ({ kind: "branchCleanoutRequest" as const, ...r })),
    ...latCoIns.map((r) => ({ kind: "lateralCleanoutInstall" as const, ...r })),
    ...brCoIns.map((r) => ({ kind: "branchCleanoutInstall" as const, ...r })),
    ...tcReq.map((r) => ({ kind: "trafficControlRequest" as const, ...r })),
    ...repair.map((r) => ({ kind: "repairRequest" as const, ...r })),
    ...note.map((r) => ({ kind: "note" as const, ...r })),
    ...addrNote.map((r) => ({ kind: "addressNote" as const, ...r })),
  ];

  merged.sort((a, b) => a.entry.sortOrder - b.entry.sortOrder);
  return merged;
}
