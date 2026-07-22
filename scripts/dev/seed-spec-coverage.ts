/**
 * Spec coverage seed.
 *
 * Builds one project where each address corresponds to a labeled spec
 * branch — foundation connection, full trace, address scope, obligation
 * levels, continuation pairing, election, and PM review. Walking the
 * project page tab by tab is a verification surface for the specs in
 * docs/.
 *
 * Run with:
 *   npm run db:seed:spec-coverage
 */

import dotenv from "dotenv";
// .env.local > .env, mirroring Next.js's env precedence so a
// dev-only DATABASE_URL in the gitignored .env.local is visible
// here (Prisma + the seed scripts share the same env conventions).
dotenv.config({ path: [".env.local", ".env"] });

const { PrismaClient } = await import("../../generated/prisma/client.js");
const { PrismaPg } = await import("@prisma/adapter-pg");
const { ensureDevPersonas } = await import("./personas.js");

import {
  AccessPointType,
  PipeSystem,
  QcStatus,
  ResultCode,
  TapObligationLevel,
} from "../../src/lib/enum-metadata.js";
import { makeSeedHelpers, type ResolvedAddress } from "./helpers.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/pipetree";
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const STREET = "Spec Way";

function specAddr(houseNumber: string, building: string | null = null): ResolvedAddress {
  return {
    houseNumber,
    streetName: STREET,
    building,
    placeId: null,
    latitude: null,
    longitude: null,
  };
}

const MAIN_SEWER = { fromMH: "100", toMH: "101", distance: 1200 };
const MAIN_STORM = { fromMH: "100", toMH: "101", distance: 1200 };

const TODAY = new Date("2026-04-14T07:00:00-07:00");

function daysAgo(n: number, hour = 7): Date {
  const d = new Date(TODAY);
  d.setDate(d.getDate() - n);
  d.setHours(hour, 0, 0, 0);
  return d;
}

function addHours(d: Date, n: number): Date {
  const out = new Date(d);
  out.setHours(out.getHours() + n);
  return out;
}

async function main() {
  const existing = await prisma.project.findFirst({ where: { name: "Spec Coverage" } });
  if (existing) {
    console.error("❌ Spec Coverage project already exists (id %d).", existing.id);
    process.exit(1);
  }

  const { operator, truck1 } = await ensureDevPersonas(prisma);

  console.log("🌱 Seeding Spec Coverage project...");

  const client = await prisma.client.upsert({
    where: { name: "Spec Coverage" },
    update: {},
    create: { name: "Spec Coverage" },
  });

  const project = await prisma.project.create({
    data: {
      name: "Spec Coverage",
      clientId: client.id,
      latitude: 0,
      longitude: 0,
      city: "Specland",
      state: "CA",
      address: "Spec Way Test Bed",
      locationLocked: false,
    },
  });

  const h = makeSeedHelpers({ prisma, projectId: project.id });

  // ============================================================================
  // SUBMISSION 1 — Mainline setup. Sewer + storm carrying every test address.
  // ============================================================================

  const subMain = await h.createSubmission({
    date: daysAgo(7),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Sewer + storm mainlines. Taps anchor the test addresses below.",
  });

  await h.addMainlineInspection({
    submission: subMain,
    sortOrder: 0,
    mainline: MAIN_SEWER,
    notes: "Sewer mainline carrying every Spec Way lateral tap.",
    createdAt: addHours(subMain.workDate, 1),
    taps: [
      { address: specAddr("100"), location: 50 },
      { address: specAddr("101"), location: 100 },
      { address: specAddr("102"), location: 150 },
      { address: specAddr("103"), location: 200 },
      { address: specAddr("104"), location: 250 },
      { address: specAddr("105"), location: 300 },
      { address: specAddr("110"), location: 350 },
      { address: specAddr("111"), location: 400 },
      { address: specAddr("112"), location: 450 },
      // 120 deliberately MISSING — exercises "No mainline tap" error state.
      // 121 reached via cross-address branch from 122 only.
      { address: specAddr("122"), location: 550 },
      { address: specAddr("130"), location: 600 },
      { address: specAddr("131"), location: 650, obligationLevel: TapObligationLevel.pl },
      { address: specAddr("132"), location: 700, obligationLevel: TapObligationLevel.nr },
      { address: specAddr("133"), location: 750, obligationLevel: TapObligationLevel.pl },
      { address: specAddr("133"), location: 752, obligationLevel: TapObligationLevel.full }, // strictest wins
      { address: specAddr("140"), location: 800 },
      { address: specAddr("141"), location: 850 },
      { address: specAddr("142"), location: 900 },
      { address: specAddr("143"), location: 950 },
      { address: specAddr("144"), location: 1000 },
      { address: specAddr("150"), location: 1050 },
      { address: specAddr("151"), location: 1080 },
      { address: specAddr("152"), location: 1100 },
      { address: specAddr("153"), location: 1130 },
      { address: specAddr("154"), location: 1160 },
      { address: specAddr("160"), location: 1180, lateralId: "L1" },
      { address: specAddr("160"), location: 1182, lateralId: "L2" },
      { address: specAddr("170"), location: 1190 },
    ],
  });

  await h.addMainlineInspection({
    submission: subMain,
    sortOrder: 1,
    mainline: MAIN_STORM,
    pipeSystem: PipeSystem.storm,
    notes: "Storm mainline sharing MH IDs with sewer — must not collide.",
    createdAt: addHours(subMain.workDate, 2),
    taps: [],
  });

  // ============================================================================
  // SUBMISSION 2 — Foundation connection (100–105)
  // ============================================================================

  const subFoundation = await h.createSubmission({
    date: daysAgo(6),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Foundation-connection spec cases.",
  });

  // 100 — single building, simple M→F.
  await h.addLateralInspection({
    submission: subFoundation,
    sortOrder: 0,
    address: specAddr("100"),
    toType: AccessPointType.F,
    distance: 35,
    createdAt: addHours(subFoundation.workDate, 1),
  });

  // 101 — multi-building, both reach F (lateral + ADU branch).
  await h.addLateralInspection({
    submission: subFoundation,
    sortOrder: 1,
    address: specAddr("101"),
    building: "Main House",
    toType: AccessPointType.F,
    distance: 40,
    branchTaps: [{ branchId: "B1", location: 22, destinationBuilding: "ADU" }],
    createdAt: addHours(subFoundation.workDate, 2),
  });
  await h.addBranchInspection({
    submission: subFoundation,
    sortOrder: 2,
    address: specAddr("101"),
    building: "ADU",
    lateralId: "L1",
    branchId: "B1",
    fromType: AccessPointType.F,
    toType: AccessPointType.B,
    toId: "1",
    distance: 15,
    createdAt: addHours(subFoundation.workDate, 3),
  });

  // 102 — multi-building, ADU branch ends at CAP (no F). ADU fails F check.
  await h.addLateralInspection({
    submission: subFoundation,
    sortOrder: 3,
    address: specAddr("102"),
    building: "Main House",
    toType: AccessPointType.F,
    distance: 38,
    branchTaps: [{ branchId: "B1", location: 20, destinationBuilding: "ADU" }],
    createdAt: addHours(subFoundation.workDate, 4),
  });
  await h.addBranchInspection({
    submission: subFoundation,
    sortOrder: 4,
    address: specAddr("102"),
    building: "ADU",
    lateralId: "L1",
    branchId: "B1",
    fromType: AccessPointType.B,
    fromId: "1",
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 12,
    notes: "Branch ends at CAP — ADU's foundation check fails.",
    createdAt: addHours(subFoundation.workDate, 5),
  });

  // 103 — composite proof: M→CO 1 + CO 1→F.
  await h.addLateralInspection({
    submission: subFoundation,
    sortOrder: 5,
    address: specAddr("103"),
    fromType: AccessPointType.M,
    toType: AccessPointType.CO,
    toId: "1",
    distance: 18,
    notes: "Composite proof leg 1 of 2.",
    createdAt: addHours(subFoundation.workDate, 6),
  });
  await h.addLateralInspection({
    submission: subFoundation,
    sortOrder: 6,
    address: specAddr("103"),
    fromType: AccessPointType.CO,
    fromId: "1",
    toType: AccessPointType.F,
    distance: 22,
    notes: "Composite proof leg 2 of 2 — stitches to F via CO 1.",
    createdAt: addHours(subFoundation.workDate, 7),
  });

  // 104 — branch-cap pattern: lateral ends at CAP, branch reaches F.
  await h.addLateralInspection({
    submission: subFoundation,
    sortOrder: 7,
    address: specAddr("104"),
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 32,
    branchTaps: [{ branchId: "B1", location: 18 }],
    notes: "Branch-cap pattern: lateral ends at CAP, branch reaches F.",
    createdAt: addHours(subFoundation.workDate, 8),
  });
  await h.addBranchInspection({
    submission: subFoundation,
    sortOrder: 8,
    address: specAddr("104"),
    lateralId: "L1",
    branchId: "B1",
    fromType: AccessPointType.F,
    toType: AccessPointType.B,
    toId: "1",
    distance: 14,
    createdAt: addHours(subFoundation.workDate, 9),
  });

  // 105 — building "" on lateral, null on branch tap. Rule 6 normalization.
  await h.addLateralInspection({
    submission: subFoundation,
    sortOrder: 9,
    address: specAddr("105"),
    building: "",
    toType: AccessPointType.F,
    distance: 30,
    branchTaps: [{ branchId: "B1", location: 16, destinationBuilding: null }],
    notes: "Building='' on lateral, null on tap — must normalize equal.",
    createdAt: addHours(subFoundation.workDate, 10),
  });

  // ============================================================================
  // SUBMISSION 3 — Full trace (110–112)
  // ============================================================================

  const subTrace = await h.createSubmission({
    date: daysAgo(5),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Full-trace spec cases.",
  });

  // 110 — complete lateral, no branches.
  await h.addLateralInspection({
    submission: subTrace,
    sortOrder: 0,
    address: specAddr("110"),
    toType: AccessPointType.F,
    distance: 36,
    createdAt: addHours(subTrace.workDate, 1),
  });

  // 111 — declared B1 tap but no B1 inspection. "Not inspected" branch.
  await h.addLateralInspection({
    submission: subTrace,
    sortOrder: 1,
    address: specAddr("111"),
    toType: AccessPointType.F,
    distance: 32,
    branchTaps: [{ branchId: "B1", location: 18 }],
    notes: "B1 tap declared but never inspected.",
    createdAt: addHours(subTrace.workDate, 2),
  });

  // 112 — lateral got partway, no terminal. "Endpoint not reached".
  await h.addLateralInspection({
    submission: subTrace,
    sortOrder: 2,
    address: specAddr("112"),
    toType: AccessPointType.CO,
    toId: "1",
    distance: 14,
    notes: "Stopped at CO 1 — no follow-up to F or CAP.",
    createdAt: addHours(subTrace.workDate, 3),
  });

  // ============================================================================
  // SUBMISSION 4 — Address scope (120–122)
  // ============================================================================

  const subScope = await h.createSubmission({
    date: daysAgo(4),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Address-scope spec cases.",
  });

  // 120 — orphaned lateral. No mainline tap. "No mainline tap" error.
  await h.addLateralInspection({
    submission: subScope,
    sortOrder: 0,
    address: specAddr("120"),
    toType: AccessPointType.F,
    distance: 28,
    notes: "No mainline tap declares 120 — orphaned lateral.",
    createdAt: addHours(subScope.workDate, 1),
  });

  // 121 — cross-address destination via branch from 122.
  await h.addLateralInspection({
    submission: subScope,
    sortOrder: 1,
    address: specAddr("122"),
    toType: AccessPointType.F,
    distance: 30,
    branchTaps: [{ branchId: "B1", location: 18, destinationAddress: specAddr("121") }],
    notes: "Cross-address branch from 122's L1 lights up 121 as destination.",
    createdAt: addHours(subScope.workDate, 2),
  });
  await h.addBranchInspection({
    submission: subScope,
    sortOrder: 2,
    address: specAddr("121"),
    lateralId: "L1",
    branchId: "B1",
    fromType: AccessPointType.F,
    toType: AccessPointType.B,
    toId: "1",
    distance: 16,
    notes: "Branch lives at the destination address (121).",
    createdAt: addHours(subScope.workDate, 3),
  });

  // ============================================================================
  // SUBMISSION 5 — Obligation levels (130–133)
  // ============================================================================

  const subObligation = await h.createSubmission({
    date: daysAgo(3),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Obligation level spec cases.",
  });

  // 130 — Full obligation, reaches F.
  await h.addLateralInspection({
    submission: subObligation,
    sortOrder: 0,
    address: specAddr("130"),
    toType: AccessPointType.F,
    distance: 34,
    createdAt: addHours(subObligation.workDate, 1),
  });

  // 131 — PL obligation, reaches PL only. Counts as complete.
  await h.addLateralInspection({
    submission: subObligation,
    sortOrder: 1,
    address: specAddr("131"),
    toType: AccessPointType.PL,
    distance: 22,
    notes: "Stops at PL — full-trace passes at PL obligation.",
    createdAt: addHours(subObligation.workDate, 2),
  });

  // 132 — NR obligation. Excluded from denominator. Operator drops a note.
  await h.addNote(
    subObligation,
    2,
    "132 Spec Way — opposite side of street, NR. No inspection obligation.",
    addHours(subObligation.workDate, 3),
  );

  // 133 — mixed PL+Full taps. Strictest wins (Full). Lateral only got to PL → fails.
  await h.addLateralInspection({
    submission: subObligation,
    sortOrder: 3,
    address: specAddr("133"),
    toType: AccessPointType.PL,
    distance: 24,
    notes: "Mixed PL + Full obligation taps — strictest (Full) wins, F required.",
    createdAt: addHours(subObligation.workDate, 4),
  });

  // ============================================================================
  // SUBMISSION 6 — Continuation pairing (140–144)
  // ============================================================================

  const subContinuation = await h.createSubmission({
    date: daysAgo(2),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Continuation pairing spec cases.",
  });

  // 140 — original success, no continuation.
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 0,
    address: specAddr("140"),
    toType: AccessPointType.F,
    distance: 35,
    createdAt: addHours(subContinuation.workDate, 1),
  });

  // 141 — original M→F fail + opposite-end F→M continuation success.
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 1,
    address: specAddr("141"),
    fromType: AccessPointType.M,
    toType: AccessPointType.F,
    distance: 18,
    resultCode: ResultCode.unsuccessful,
    notes: "Original attempt failed at 18 ft.",
    createdAt: addHours(subContinuation.workDate, 2),
  });
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 2,
    address: specAddr("141"),
    fromType: AccessPointType.F,
    toType: AccessPointType.M,
    distance: 22,
    isContinuation: true,
    notes: "Opposite-end continuation from F. Pair closes.",
    createdAt: addHours(subContinuation.workDate, 3),
  });

  // 142 — original M→F fail + same-end M→F continuation success.
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 3,
    address: specAddr("142"),
    fromType: AccessPointType.M,
    toType: AccessPointType.F,
    distance: 20,
    resultCode: ResultCode.unsuccessful,
    notes: "Original attempt failed at 20 ft.",
    createdAt: addHours(subContinuation.workDate, 4),
  });
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 4,
    address: specAddr("142"),
    fromType: AccessPointType.M,
    toType: AccessPointType.F,
    distance: 35,
    isContinuation: true,
    notes: "Same-end continuation: drove to footage 20, zeroed, pushed to F.",
    createdAt: addHours(subContinuation.workDate, 5),
  });

  // 143 — continuation only, no original. Unpaired continuation.
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 5,
    address: specAddr("143"),
    fromType: AccessPointType.F,
    toType: AccessPointType.M,
    distance: 25,
    isContinuation: true,
    notes: "Continuation with no original partner — unpaired.",
    createdAt: addHours(subContinuation.workDate, 6),
  });

  // 144 — two original failures, no continuation. All attempts failed.
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 6,
    address: specAddr("144"),
    toType: AccessPointType.F,
    distance: 16,
    resultCode: ResultCode.unsuccessful,
    notes: "First attempt failed at 16 ft.",
    createdAt: addHours(subContinuation.workDate, 7),
  });
  await h.addLateralInspection({
    submission: subContinuation,
    sortOrder: 7,
    address: specAddr("144"),
    toType: AccessPointType.F,
    distance: 19,
    resultCode: ResultCode.unsuccessful,
    notes: "Second attempt failed at 19 ft. All attempts failed.",
    createdAt: addHours(subContinuation.workDate, 8),
  });

  // ============================================================================
  // SUBMISSION 7 — Election + PM review (150–154)
  // ============================================================================

  const subElection = await h.createSubmission({
    date: daysAgo(1),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Election + PM review spec cases.",
  });

  // 150 — two successes, newest elects.
  await h.addLateralInspection({
    submission: subElection,
    sortOrder: 0,
    address: specAddr("150"),
    toType: AccessPointType.F,
    distance: 30,
    notes: "First successful inspection — older.",
    createdAt: addHours(subElection.workDate, 1),
  });
  await h.addLateralInspection({
    submission: subElection,
    sortOrder: 1,
    address: specAddr("150"),
    toType: AccessPointType.F,
    distance: 32,
    notes: "Second successful inspection — newest, elects.",
    createdAt: addHours(subElection.workDate, 4),
  });

  // 151 — questionable elected, no PM determination. Pending PM review.
  await h.addLateralInspection({
    submission: subElection,
    sortOrder: 2,
    address: specAddr("151"),
    toType: AccessPointType.F,
    distance: 28,
    resultCode: ResultCode.questionable,
    notes: "Operator unsure about run quality — needs PM review.",
    createdAt: addHours(subElection.workDate, 5),
  });

  // 152 — questionable + QC accepted.
  await h.addLateralInspection({
    submission: subElection,
    sortOrder: 3,
    address: specAddr("152"),
    toType: AccessPointType.F,
    distance: 27,
    resultCode: ResultCode.questionable,
    qcStatus: QcStatus.accepted,
    qcNotes: "PM reviewed video — clean run.",
    notes: "Questionable upgraded to accepted by PM.",
    createdAt: addHours(subElection.workDate, 6),
  });

  // 153 — older success + newer questionable QC-rejected. Older elects.
  await h.addLateralInspection({
    submission: subElection,
    sortOrder: 4,
    address: specAddr("153"),
    toType: AccessPointType.F,
    distance: 30,
    notes: "Earlier successful run — should elect after newer is rejected.",
    createdAt: addHours(subElection.workDate, 7),
  });
  await h.addLateralInspection({
    submission: subElection,
    sortOrder: 5,
    address: specAddr("153"),
    toType: AccessPointType.F,
    distance: 26,
    resultCode: ResultCode.questionable,
    qcStatus: QcStatus.rejected,
    qcNotes: "PM rejected — video unwatchable.",
    notes: "Newer run rejected — older elects.",
    createdAt: addHours(subElection.workDate, 8),
  });

  // 154 — success + QC flagged. Flag is marker only.
  await h.addLateralInspection({
    submission: subElection,
    sortOrder: 6,
    address: specAddr("154"),
    toType: AccessPointType.F,
    distance: 31,
    qcStatus: QcStatus.flagged,
    qcNotes: "PM flagged for follow-up review — not blocking.",
    notes: "Success with QC flag — still complete.",
    createdAt: addHours(subElection.workDate, 9),
  });

  // ============================================================================
  // SUBMISSION 8 — Multi-lateral + orphan branch (160, 170)
  // ============================================================================

  const subMisc = await h.createSubmission({
    date: daysAgo(0),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
    notes: "Multi-lateral + orphaned branch.",
  });

  // 160 — L1 reaches F; L2 declared by mainline tap, never inspected.
  await h.addLateralInspection({
    submission: subMisc,
    sortOrder: 0,
    address: specAddr("160"),
    lateralId: "L1",
    toType: AccessPointType.F,
    distance: 33,
    notes: "L1 complete; L2 declared by mainline tap but uninspected.",
    createdAt: addHours(subMisc.workDate, 1),
  });

  // 170 — branch inspection with no parent tap declaring it.
  await h.addLateralInspection({
    submission: subMisc,
    sortOrder: 1,
    address: specAddr("170"),
    toType: AccessPointType.F,
    distance: 30,
    notes: "Lateral has no B1 tap declared — orphans the branch below.",
    createdAt: addHours(subMisc.workDate, 2),
  });
  await h.addBranchInspection({
    submission: subMisc,
    sortOrder: 2,
    address: specAddr("170"),
    lateralId: "L1",
    branchId: "B1",
    fromType: AccessPointType.F,
    toType: AccessPointType.B,
    toId: "1",
    distance: 14,
    notes: "Branch inspection with no parent tap — orphaned branch.",
    createdAt: addHours(subMisc.workDate, 3),
  });

  const counts = {
    submissions: await prisma.submission.count({ where: { projectId: project.id } }),
    entries: await prisma.submissionEntry.count({
      where: { submission: { projectId: project.id } },
    }),
    taps:
      (await prisma.mainlineTap.count({ where: { projectId: project.id } })) +
      (await prisma.branchTap.count({ where: { projectId: project.id } })),
  };

  console.log("\n✅ Spec coverage seed complete:");
  console.log(`   Project:     ${project.name} (id ${project.id})`);
  console.log(`   Submissions: ${counts.submissions}`);
  console.log(`   Entries:     ${counts.entries}`);
  console.log(`   Taps:        ${counts.taps}`);
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
