/**
 * Dev seed for pipetree.
 *
 * Builds one expansive project on a real Riverdale, CA block (anchored
 * at 3304 W Tiger Ave) with hand-curated real placeIds, four mainline
 * segments forming a closed rectangle around the block, and a week's
 * worth of submissions that exercise the major surfaces:
 *
 *  - Mainline + lateral inspection flow
 *  - Mixed result codes (success / questionable / unsuccessful)
 *  - Customer-access escalation (3+ attempts)
 *  - Jetting request → completion pair
 *  - Re-inspection of a failed lateral (election: newer wins)
 *  - Cleanout request → install resolution loop
 *  - Repair request, traffic control request, free-form note
 *  - Reversal entry (F→M direction)
 *  - F→M orphan: a lateral whose mainline tap was missed by the
 *    original mainline run, exercising the future "find likely parent
 *    mainlines" feature
 *  - One bad-pin tap dropped far from its address
 *  - One open in-progress draft on today's submission
 *
 * Lookup tables (UserRole, EntryType, PipeType, etc.) are seeded by
 * migrations and assumed to exist. This file only handles entity data.
 *
 * Run with:
 *   npm run db:seed:riverdale            # fails if DB has data
 *   npm run db:seed:riverdale -- --force # wipes and reseeds
 */

import * as path from "path";
import * as fs from "fs";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

// Must run before any import that reads process.env at module
// load time. ESM hoists static imports, so env-dependent modules
// (password.ts reads AUTH_PASSWORD_PEPPER at load) use dynamic
// import() below after config() has run.
//
// Path: .env.local > .env, mirroring Next.js's precedence so a
// dev-only DATABASE_URL in the gitignored .env.local is visible
// here (Prisma + the seed scripts share the same env conventions).
dotenv.config({ path: [".env.local", ".env"] });

const { PrismaClient } = await import("../../generated/prisma/client.js");
const { PrismaPg } = await import("@prisma/adapter-pg");
const { ensureDevPersonas } = await import("./personas.js");
import {
  AccessPointType,
  Direction,
  EntryType,
  PipeSystem,
  QcStatus,
  ResultCode,
} from "../../src/lib/enum-metadata.js";
import { makeSeedHelpers } from "./helpers.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const connectionString =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/pipetree";
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

// ============================================================================
// Address pool (real Riverdale block, hand-curated and resolved via Google)
// ============================================================================

interface ResolvedAddress {
  houseNumber: string;
  streetName: string;
  building: string | null;
  formatted: string;
  placeId: string;
  latitude: number;
  longitude: number;
}

const addressJsonPath = path.join(__dirname, "seed-data", "riverdale-addresses.json");
const addresses = JSON.parse(fs.readFileSync(addressJsonPath, "utf-8")) as ResolvedAddress[];

/** Find an address by house number + street substring. Throws if not found. */
function addr(houseNumber: string, streetSubstring: string): ResolvedAddress {
  const found = addresses.find(
    (a) =>
      a.houseNumber === houseNumber &&
      a.streetName.toLowerCase().includes(streetSubstring.toLowerCase()),
  );
  if (!found) {
    throw new Error(`Address not found in seed data: ${houseNumber} ${streetSubstring}`);
  }
  return found;
}

// ============================================================================
// Date helpers — anchor everything off "today" (2026-04-08) for repeatability.
// ============================================================================

const TODAY = new Date("2026-04-08T07:00:00-07:00");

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

// ============================================================================
// Topology — 4 manholes at the corners, 4 mainline segments around the block
// ============================================================================
//
//        MH 100 ──────── W Tiger Ave ──────── MH 101
//          │                                    │
//      S Haslam Ave                         S Feland Ave
//          │                                    │
//        MH 102 ──────── W Luna Dr   ──────── MH 103
//
// Sewer mainlines run along each street between the corner manholes.
// Each segment carries lateral taps for the houses on that street.

const MAINLINES = [
  {
    label: "TIG", // Tiger
    fromMH: "100",
    toMH: "101",
    distance: 832.5, // ft, ~Tiger length between corners
  },
  {
    label: "LUN", // Luna
    fromMH: "102",
    toMH: "103",
    distance: 671.2,
  },
  {
    label: "HAS", // Haslam
    fromMH: "100",
    toMH: "102",
    distance: 564.8,
  },
  {
    label: "FEL", // Feland
    fromMH: "101",
    toMH: "103",
    distance: 558.4,
  },
  // School feeder — dedicated MH-to-MH connection from public Feland
  // mainline into the school's private MH 200. From there, multiple
  // laterals fan out to individual buildings on the campus.
  {
    label: "SCH", // School feeder
    fromMH: "103",
    toMH: "200",
    distance: 248.6,
  },
] as const;

// ============================================================================
// Main
// ============================================================================

async function main() {
  const existing = await prisma.project.findFirst({
    where: { name: "Riverdale Tiger/Luna Block" },
  });
  if (existing) {
    console.error("❌ Riverdale project already exists (id %d).", existing.id);
    process.exit(1);
  }

  const { admin, manager, operator, truck1, truck2 } = await ensureDevPersonas(prisma);

  console.log("🌱 Seeding Riverdale Tiger/Luna block project...");

  const client = await prisma.client.upsert({
    where: { name: "City of Riverdale" },
    update: {},
    create: { name: "City of Riverdale" },
  });

  const project = await prisma.project.create({
    data: {
      name: "Riverdale Tiger/Luna Block",
      clientId: client.id,
      latitude: 36.4257158,
      longitude: -119.8568387,
      city: "Riverdale",
      state: "CA",
      address: "3304 W Tiger Ave, Riverdale, CA 93656, USA",
      placeId: "ChIJtxc2FYuTlIARLfqn1I2qCR4",
      radius: 482.8032,
      locationLocked: false,
    },
  });
  const h = makeSeedHelpers({ prisma, projectId: project.id });

  // ============================================================
  // DAY 1 — operator inspects Tiger mainline + first batch of laterals
  //   (locked, oldest)
  // ============================================================
  console.log("  Day 1: Tiger mainline + first 6 laterals...");
  const sub1 = await h.createSubmission({
    date: daysAgo(13),
    userId: operator.id,
    truckId: truck1.id,
    status: "locked",
  });

  // The Tiger mainline carries 11 of the 12 Tiger lateral taps.
  // INTENTIONAL QUIRK: 3318 W Tiger is omitted — operator missed it.
  // The lateral at 3318 will still get inspected later (F→M direction)
  // but with no mainline tap to anchor it. Future feature work will
  // identify "this lateral has no parent mainline" and let PMs force
  // re-inspection of the likely Tiger run.
  await h.addMainlineInspection({
    submission: sub1,
    sortOrder: 0,
    mainline: MAINLINES[0], // TIG
    resultCode: ResultCode.questionable,
    notes:
      "Completed the run but debris pocket around 220 ft made the video hard to review. Recommend jetting before the next CCTV pass.",
    createdAt: addHours(sub1.workDate, 1),
    taps: [
      { address: addr("3253", "Tiger"), location: 42.5 },
      { address: addr("3266", "Tiger"), location: 118.3 },
      { address: addr("3280", "Tiger"), location: 215.8 },
      { address: addr("3281", "Tiger"), location: 222.4 },
      { address: addr("3292", "Tiger"), location: 318.6 },
      { address: addr("3293", "Tiger"), location: 325.0 },
      { address: addr("3304", "Tiger"), location: 425.2 },
      { address: addr("3305", "Tiger"), location: 432.0 },
      // 3318 INTENTIONALLY MISSING
      { address: addr("3319", "Tiger"), location: 540.5 },
      // 3334 has two buildings (Main House + Back Unit) — only the
      // main lateral taps off the main here; the Back Unit is reached
      // via a branch off the main lateral, see Day 2 below.
      { address: addr("3334", "Tiger"), building: "Main House", location: 645.8 },
      { address: addr("3335", "Tiger"), location: 652.4 },
    ],
  });

  // First batch of Tiger laterals — varied toTypes reflecting real
  // operator decisions about where the run terminated.
  // 3253: M → F (foundation reached) BUT operator discovered a branch
  // tap along the way and never traced it. The foundation check passes;
  // the full-trace check fails because B1 has no inspection. This is
  // the "found a branch, didn't trace it" boring-hazard case — see
  // docs/pipe-tree/addresses-topology-completeness.md.
  await h.addLateralInspection({
    submission: sub1,
    sortOrder: 1,
    address: addr("3253", "Tiger"),
    toType: AccessPointType.F,
    distance: 32.4,
    branchTaps: [{ branchId: "B1", location: 18.5 }],
    createdAt: addHours(sub1.workDate, 2),
  });
  // 3266: M → CAP (terminal cap at end of lateral) — but the building
  // is reached via branch B1 instead of the lateral run. This is the
  // residential branch-cap pattern: lateral ends at a real terminal
  // (CAP), and a branch tee'd off along the way carries the actual
  // building connection. Foundation check satisfied via B1 → F;
  // full-trace check satisfied because every pipe in the tree
  // resolves to a terminal.
  //
  // Also tees off cross-address branch B2 that physically crosses to
  // 3253 W Tiger next door (shared utility line / easement). The B2
  // entry lives at 3253's address with 3266's L1 as its parent — the
  // branch tap on 3266's L1 is the bridge.
  await h.addLateralInspection({
    submission: sub1,
    sortOrder: 2,
    address: addr("3266", "Tiger"),
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 28.7,
    branchTaps: [
      { branchId: "B1", location: 14.2 },
      { branchId: "B2", location: 21.6, destinationAddress: addr("3253", "Tiger") },
    ],
    createdAt: addHours(sub1.workDate, 2),
  });
  // B1 at 3266 — residential branch reaching the foundation. Together
  // with the M→CAP lateral above, this is the branch-cap pattern at
  // residential scale. F→B direction (operator pushed from foundation
  // back to the branch tap on L1).
  await h.addBranchInspection({
    submission: sub1,
    sortOrder: 21,
    address: addr("3266", "Tiger"),
    lateralId: "L1",
    branchId: "B1",
    distance: 16.8,
    notes: "Branch reaches the residential foundation. Lateral itself caps off downstream.",
    createdAt: addHours(sub1.workDate, 2),
  });
  // B2 lives at 3253 — the cross-address branch hosted on 3266's L1.
  // This is the shared utility line / easement case: a branch tap on
  // one property's lateral physically resolves at a different
  // property's foundation. The branch entry is scoped to 3253's
  // address (its branchId namespace), but its parent lateral is
  // L1 over at 3266.
  //
  // Note: 3253 already has its own un-traced B1 ("found-but-untraced"
  // boring-hazard quirk above), so this cross-address branch must be
  // B2 to stay unique within 3253's address-wide namespace.
  await h.addBranchInspection({
    submission: sub1,
    sortOrder: 22,
    address: addr("3253", "Tiger"),
    lateralId: "L1",
    branchId: "B2",
    distance: 24.6,
    notes: "Shared utility line — 3253 reached via a branch tap on the neighbor's (3266) lateral.",
    createdAt: addHours(sub1.workDate, 2),
  });
  // 3280: M → PL (standard property-line termination)
  await h.addLateralInspection({
    submission: sub1,
    sortOrder: 3,
    address: addr("3280", "Tiger"),
    distance: 31.2,
    createdAt: addHours(sub1.workDate, 3),
  });
  // 3281: questionable inspection — roots at 18 ft, will trigger
  // cleanout request later in the week.
  await h.addLateralInspection({
    submission: sub1,
    sortOrder: 4,
    address: addr("3281", "Tiger"),
    toType: AccessPointType.F,
    distance: 22.5,
    resultCode: ResultCode.questionable,
    notes: "Roots at 18 ft, may need cutter on second pass. Recommend cleanout install.",
    createdAt: addHours(sub1.workDate, 3),
  });
  // 3292: intermediate-cleanout split — M → CO 1, then continuation
  // CO 1 → F. Two runs joined at the cleanout, together proving the
  // path from main to foundation (composite proof — see
  // docs/pipe-tree/addresses-topology-completeness.md).
  await h.addLateralInspection({
    submission: sub1,
    sortOrder: 5,
    address: addr("3292", "Tiger"),
    toType: AccessPointType.CO,
    toId: "1",
    distance: 18.4,
    createdAt: addHours(sub1.workDate, 4),
  });
  await h.addLateralInspection({
    submission: sub1,
    sortOrder: 6,
    address: addr("3292", "Tiger"),
    fromType: AccessPointType.CO,
    fromId: "1",
    toType: AccessPointType.F,
    distance: 14.6,
    createdAt: addHours(sub1.workDate, 4),
  });
  // 3293: M → F — but operator flagged the entry for QC review.
  // Distance + result are clean but the video had a sketchy moment
  // around the 12 ft mark that the operator wants a second set of
  // eyes on. Tests the QC-flagged entry surface: PM should see this
  // in the QC queue and be able to review/clear it.
  await h.addLateralInspection({
    submission: sub1,
    sortOrder: 7,
    address: addr("3293", "Tiger"),
    toType: AccessPointType.F,
    distance: 28.9,
    qcStatus: QcStatus.flagged,
    qcNotes:
      "Saw something around 12 ft I want a second look at — possible bellied section or shadow.",
    createdAt: addHours(sub1.workDate, 4),
  });

  // ============================================================
  // DAY 2 — operator finishes Tiger laterals (one fails)
  // ============================================================
  console.log("  Day 2: remaining Tiger laterals...");
  const sub2 = await h.createSubmission({
    date: daysAgo(12),
    userId: operator.id,
    truckId: truck1.id,
    status: "locked",
  });

  // 3304: intermediate-cleanout split (M → CO 1, then CO 1 → F)
  await h.addLateralInspection({
    submission: sub2,
    sortOrder: 0,
    address: addr("3304", "Tiger"),
    toType: AccessPointType.CO,
    toId: "1",
    distance: 24.6,
    createdAt: addHours(sub2.workDate, 1),
  });
  await h.addLateralInspection({
    submission: sub2,
    sortOrder: 1,
    address: addr("3304", "Tiger"),
    fromType: AccessPointType.CO,
    fromId: "1",
    toType: AccessPointType.F,
    distance: 18.2,
    createdAt: addHours(sub2.workDate, 1),
  });
  // 3305 fails — Cannot pass bend. Triggers the jetting loop later
  // in the week.
  await h.addLateralInspection({
    submission: sub2,
    sortOrder: 2,
    address: addr("3305", "Tiger"),
    distance: 22.4,
    resultCode: ResultCode.unsuccessful,
    notes: "Cannot pass bend at 22 ft. Heavy debris suspected — recommend jetting.",
    createdAt: addHours(sub2.workDate, 2),
  });
  // 3318 is the orphan — NOT inspected here. Will be done later in F→M direction.
  // 3319: M → F
  await h.addLateralInspection({
    submission: sub2,
    sortOrder: 3,
    address: addr("3319", "Tiger"),
    toType: AccessPointType.F,
    distance: 31.5,
    createdAt: addHours(sub2.workDate, 3),
  });
  // 3334: multi-building case. Main lateral L1 reaches the Main House
  // foundation. Operator finds a branch tap along L1 tagged with
  // building "Back Unit" — that tag REGISTERS the back unit as a
  // second building at this address, which triggers the
  // foundation check for it. The branch is then inspected from the
  // Back Unit's foundation, satisfying both checks. See
  // docs/pipe-tree/addresses-topology-completeness.md → "Branch building tags — the
  // 'another building' signal".
  await h.addLateralInspection({
    submission: sub2,
    sortOrder: 4,
    address: addr("3334", "Tiger"),
    building: "Main House",
    lateralId: "L1",
    toType: AccessPointType.F,
    distance: 34.2,
    notes: "Main house lateral. Discovered B1 along the way feeding the back unit.",
    branchTaps: [
      // Branch tap with a building tag — this is the "another building
      // exists" signal that registers the Back Unit as a building
      // requiring its own F.
      { branchId: "B1", location: 21.6, destinationBuilding: "Back Unit" },
    ],
    createdAt: addHours(sub2.workDate, 4),
  });
  // Branch inspection at the back unit — operator pushed F → B1 from
  // the back unit's foundation back to where B1 connects on L1.
  await h.addBranchInspection({
    submission: sub2,
    sortOrder: 5,
    address: addr("3334", "Tiger"),
    building: "Back Unit",
    lateralId: "L1",
    branchId: "B1",
    distance: 17.2,
    notes: "Back unit lateral — single-room ADU with kitchenette + bathroom.",
    createdAt: addHours(sub2.workDate, 5),
  });
  // 3335: M → CAP
  await h.addLateralInspection({
    submission: sub2,
    sortOrder: 6,
    address: addr("3335", "Tiger"),
    toType: AccessPointType.CAP,
    toId: "2",
    distance: 29.7,
    createdAt: addHours(sub2.workDate, 4),
  });

  // ============================================================
  // DAY 3 — Luna mainline + first half of Luna laterals
  // ============================================================
  console.log("  Day 3: Luna mainline + first 6 laterals...");
  const sub3 = await h.createSubmission({
    date: daysAgo(10),
    userId: operator.id,
    truckId: truck1.id,
    status: "locked",
  });

  await h.addMainlineInspection({
    submission: sub3,
    sortOrder: 0,
    mainline: MAINLINES[1], // LUN
    resultCode: ResultCode.questionable,
    notes:
      "Made it through but debris pocket around 280 ft obscured the video. Recommend jetting before the next CCTV pass.",
    createdAt: addHours(sub3.workDate, 1),
    taps: [
      { address: addr("3262", "Luna"), location: 38.2 },
      { address: addr("3265", "Luna"), location: 44.6 },
      { address: addr("3279", "Luna"), location: 138.5 },
      { address: addr("3286", "Luna"), location: 198.3 },
      { address: addr("3291", "Luna"), location: 240.7 },
      { address: addr("3296", "Luna"), location: 285.4 },
      { address: addr("3303", "Luna"), location: 342.8 },
      { address: addr("3306", "Luna"), location: 365.1 },
      { address: addr("3316", "Luna"), location: 430.6 },
      { address: addr("3317", "Luna"), location: 437.0 },
      { address: addr("3328", "Luna"), location: 525.9 },
    ],
  });

  // 3262: M → EWZ 1 (end of work zone — operator hit the project
  // boundary, didn't visually verify a real terminal). Always
  // inferential per the spec. EWZ is NOT in TERMINAL_TYPE_IDS today,
  // so the lateral's derived status is `incomplete` — no F, no CAP,
  // no PL reached. A dedicated "needs review" bucket for inferential
  // endpoints isn't implemented yet; for now it renders alongside the
  // other incomplete laterals without a distinguishing tag.
  await h.addLateralInspection({
    submission: sub3,
    sortOrder: 1,
    address: addr("3262", "Luna"),
    toType: AccessPointType.EWZ,
    toId: "1",
    distance: 26.4,
    notes: "Lost camera signal at 26 ft, walked the rest with sonde to property line.",
    createdAt: addHours(sub3.workDate, 2),
  });
  // 3265: M → F
  await h.addLateralInspection({
    submission: sub3,
    sortOrder: 2,
    address: addr("3265", "Luna"),
    toType: AccessPointType.F,
    distance: 28.1,
    createdAt: addHours(sub3.workDate, 2),
  });
  // 3279: M → CO 1 standalone — no continuation pushed past the
  // cleanout. CO is intermediate, never an endpoint, so the lateral
  // doesn't reach a real terminal. The lateral's derived status is
  // `incomplete` — its elected segments don't reach F, PL, or CAP.
  // The operator stopped halfway and never came back to push
  // CO 1 → F or CO 1 → CAP.
  await h.addLateralInspection({
    submission: sub3,
    sortOrder: 3,
    address: addr("3279", "Luna"),
    toType: AccessPointType.CO,
    toId: "1",
    distance: 14.2,
    notes: "Pushed to CO 1 from main side, never continued from cleanout. Run is half-done.",
    createdAt: addHours(sub3.workDate, 3),
  });
  // 3286: failed lateral — debris pocket the camera couldn't pass.
  // Triggers an unresolved jetting request later in the week (no
  // completion within the seed window — tests the pending lateral
  // jetting surface, the counterpart to 3305's resolved loop).
  await h.addLateralInspection({
    submission: sub3,
    sortOrder: 4,
    address: addr("3286", "Luna"),
    distance: 19.8,
    resultCode: ResultCode.unsuccessful,
    notes: "Cannot pass debris pocket at 19 ft. Recommend jetting before re-attempt.",
    createdAt: addHours(sub3.workDate, 3),
  });
  // 3291: M → F happy path, PLUS an untagged "just pipe" branch.
  //
  // Along the M → F run the operator spotted a branch tap — looked
  // like an old kitchen remodel leftover or a sealed yard drain
  // stub, nothing serving a separate building. Operator left the
  // branch tap UNTAGGED (no `destinationBuilding`), which per spec
  // means the branch is "just pipe": it must be traced to a real
  // terminal, but it does NOT add a building to the address roster
  // and does NOT demand F.
  //
  // The branch was then inspected B → CAP and reaches a physical
  // sealed cap at 7.4 ft — a real terminal, not an inferential one.
  // Building roster at this address stays at `[null]` (the implicit
  // default for the main house). Main House has F via L1.
  // Foundation check passes. Full-trace check passes because both
  // L1 and the branch reach real terminals (F and CAP respectively).
  //
  // This is the seed's only explicit "untagged branch = sub-pipe
  // reaching CAP" case, exercising the `B1 tap (no bldg tag) +
  // B1 → CAP` row from docs/pipe-tree/addresses-topology-completeness.md's worked-examples
  // table, where the address is done because CAP is enough for an
  // untagged branch.
  await h.addLateralInspection({
    submission: sub3,
    sortOrder: 5,
    address: addr("3291", "Luna"),
    toType: AccessPointType.F,
    distance: 30.2,
    notes:
      "Main house reached cleanly at 30.2 ft. Found an untagged branch tap at ~12 ft — looks like an old sealed sub-line, inspected separately.",
    branchTaps: [{ branchId: "B1", location: 12.4 }],
    createdAt: addHours(sub3.workDate, 4),
  });
  // 3291 B1 — untagged sub-line branch. Operator pushed B → CAP
  // and reached a real sealed cap. No building tag = no F demand.
  await h.addBranchInspection({
    submission: sub3,
    sortOrder: 13,
    address: addr("3291", "Luna"),
    lateralId: "L1",
    branchId: "B1",
    fromType: AccessPointType.B,
    fromId: "1",
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 7.4,
    notes:
      "Pushed from B1 outward. Real sealed cap at 7.4 ft — looks like an old yard drain or sub-line from a historical remodel. Just pipe, no building.",
    createdAt: addHours(sub3.workDate, 4),
  });
  // 3296 needs customer access — first attempt logged here
  await h.addCustomerAccess({
    submission: sub3,
    sortOrder: 6,
    address: addr("3296", "Luna"),
    attemptTime: "10:15",
    notes: "No answer at front door, knocked twice. Left card.",
    createdAt: addHours(sub3.workDate, 5),
  });

  // ============================================================
  // DAY 4 — second half of Luna laterals + 2nd customer access
  // ============================================================
  console.log("  Day 4: remaining Luna laterals + repair request...");
  const sub4 = await h.createSubmission({
    date: daysAgo(9),
    userId: operator.id,
    truckId: truck1.id,
    status: "locked",
  });

  // 3303: M → CO "P-Trap" — operator stopped at the p-trap (couldn't
  // push further). The CO id is a non-numeric label, exercising any
  // UI assumption that CO ids are numeric. Like 3279, the lateral's
  // derived status is `incomplete` — CO is never a terminal on its
  // own, and no follow-up inspection pushes past it. The
  // "meaningfully-designated CO as terminal claim" case is exercised
  // separately at 21325 S Feland (see CO RVDUMP in Day 6 below).
  await h.addLateralInspection({
    submission: sub4,
    sortOrder: 0,
    address: addr("3303", "Luna"),
    toType: AccessPointType.CO,
    toId: "P-Trap",
    distance: 27.6,
    notes:
      "Stopped at p-trap, no further push possible. Recommend cleanout install upstream of trap.",
    createdAt: addHours(sub4.workDate, 1),
  });
  // 3306: intermediate-cleanout split (M → CO 1, then CO 1 → F).
  // Composite proof — two runs joined at the cleanout reach foundation.
  await h.addLateralInspection({
    submission: sub4,
    sortOrder: 1,
    address: addr("3306", "Luna"),
    toType: AccessPointType.CO,
    toId: "1",
    distance: 16.8,
    createdAt: addHours(sub4.workDate, 1),
  });
  await h.addLateralInspection({
    submission: sub4,
    sortOrder: 2,
    address: addr("3306", "Luna"),
    fromType: AccessPointType.CO,
    fromId: "1",
    toType: AccessPointType.F,
    distance: 12.6,
    createdAt: addHours(sub4.workDate, 1),
  });
  // 3316: M → PL
  await h.addLateralInspection({
    submission: sub4,
    sortOrder: 3,
    address: addr("3316", "Luna"),
    distance: 24.8,
    createdAt: addHours(sub4.workDate, 2),
  });
  // 3317: M → F
  await h.addLateralInspection({
    submission: sub4,
    sortOrder: 4,
    address: addr("3317", "Luna"),
    toType: AccessPointType.F,
    distance: 33.1,
    createdAt: addHours(sub4.workDate, 2),
  });
  // 3328: M → PL
  await h.addLateralInspection({
    submission: sub4,
    sortOrder: 5,
    address: addr("3328", "Luna"),
    distance: 28.8,
    createdAt: addHours(sub4.workDate, 3),
  });
  // 2nd customer access attempt at 3296
  await h.addCustomerAccess({
    submission: sub4,
    sortOrder: 5,
    address: addr("3296", "Luna"),
    attemptTime: "14:30",
    notes: "No answer. Dog barking inside. Left another card.",
    createdAt: addHours(sub4.workDate, 4),
  });
  // Equipment repair request on truck 1
  await h.addRepairRequest(
    sub4,
    6,
    "Aries Pathfinder",
    "ML cable acting up — intermittent signal at depths > 200 ft. Needs inspection.",
    addHours(sub4.workDate, 6),
  );

  // ============================================================
  // DAY 5 — Haslam mainline + Haslam laterals + 3rd CA + jetting request
  // ============================================================
  console.log("  Day 5: Haslam + escalation + jetting request...");
  const sub5 = await h.createSubmission({
    date: daysAgo(7),
    userId: operator.id,
    truckId: truck1.id,
    status: "locked",
  });

  await h.addMainlineInspection({
    submission: sub5,
    sortOrder: 0,
    mainline: MAINLINES[2], // HAS
    createdAt: addHours(sub5.workDate, 1),
    taps: [
      { address: addr("21305", "Haslam"), location: 45.2 },
      { address: addr("21320", "Haslam"), location: 95.8 },
      { address: addr("21321", "Haslam"), location: 102.4 },
      { address: addr("21333", "Haslam"), location: 245.7 },
      { address: addr("21347", "Haslam"), location: 380.5 },
      { address: addr("21361", "Haslam"), location: 510.3 },
    ],
  });
  // 21305: M → F
  await h.addLateralInspection({
    submission: sub5,
    sortOrder: 1,
    address: addr("21305", "Haslam"),
    toType: AccessPointType.F,
    distance: 31.4,
    createdAt: addHours(sub5.workDate, 2),
  });
  // 21320: M → PL
  await h.addLateralInspection({
    submission: sub5,
    sortOrder: 2,
    address: addr("21320", "Haslam"),
    distance: 27.9,
    createdAt: addHours(sub5.workDate, 2),
  });
  // 21321: M → CAP
  await h.addLateralInspection({
    submission: sub5,
    sortOrder: 3,
    address: addr("21321", "Haslam"),
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 30.6,
    createdAt: addHours(sub5.workDate, 3),
  });
  // 21333: M → PL
  await h.addLateralInspection({
    submission: sub5,
    sortOrder: 4,
    address: addr("21333", "Haslam"),
    distance: 29.3,
    createdAt: addHours(sub5.workDate, 3),
  });
  // 21347: multi-building FAILURE case.
  //
  // Main lateral L1 reaches the Main House foundation (M → F,
  // distance 33.7 ft). Along the way the operator discovered a
  // branch tap the homeowner said serves a detached granny flat
  // out back, so they tagged it with building "Granny Flat". The
  // tag REGISTERS Granny Flat as a second building at this address
  // (rule: branch building tag is the "another building" signal),
  // which immediately demands F for it.
  //
  // When the operator inspected the branch itself, they couldn't
  // reach the granny flat — the branch dead-ends at a sealed CAP
  // about 6 ft from the tap point. Either (a) the branch was
  // capped off historically and the granny flat is plumbed
  // separately now, or (b) the homeowner is wrong about what
  // this branch serves. Either way the branch inspection
  // physically reaches a real terminal (CAP), so the full-trace
  // check PASSES. But Granny Flat has no F evidence, so the
  // foundation check FAILS.
  //
  // This is the seed's only "foundation fails, full-trace
  // passes" case — exercises the strict per-building F rule by
  // having one building (Main House) satisfied and the other
  // (Granny Flat) unsatisfied. Also doubles as the canonical
  // "over-tagged branch" failure mode from
  // docs/pipe-tree/addresses-topology-completeness.md: PM review would remove the
  // tag if the granny flat genuinely isn't connected here, or
  // escalate to a field visit if the tag is correct and the
  // connection needs further investigation.
  await h.addLateralInspection({
    submission: sub5,
    sortOrder: 5,
    address: addr("21347", "Haslam"),
    toType: AccessPointType.F,
    distance: 33.7,
    notes:
      "Main house reached cleanly at 33.7 ft. Found a branch tap at ~18 ft the owner says goes to the granny flat — tagged as such and inspected separately below.",
    branchTaps: [{ branchId: "B1", location: 18.4, destinationBuilding: "Granny Flat" }],
    createdAt: addHours(sub5.workDate, 4),
  });
  // 21347 B1 — branch inspection pushed B → CAP direction. The
  // operator couldn't access the granny flat interior to do an
  // F → B run, so they pushed from the tap point outward and hit
  // a sealed cap about 6 ft in. Granny Flat has no F.
  await h.addBranchInspection({
    submission: sub5,
    sortOrder: 13,
    address: addr("21347", "Haslam"),
    building: "Granny Flat",
    lateralId: "L1",
    branchId: "B1",
    fromType: AccessPointType.B,
    fromId: "1",
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 6.2,
    notes:
      "Pushed from B1 toward the granny flat. Branch dead-ends at a sealed CAP about 6 ft in — either historically capped or the granny flat is plumbed elsewhere. No F reached.",
    createdAt: addHours(sub5.workDate, 4),
  });
  // 21361: M → PL
  await h.addLateralInspection({
    submission: sub5,
    sortOrder: 6,
    address: addr("21361", "Haslam"),
    distance: 28.1,
    createdAt: addHours(sub5.workDate, 4),
  });

  // 3rd customer access attempt at 3296 → escalation triggered
  await h.addCustomerAccess({
    submission: sub5,
    sortOrder: 7,
    address: addr("3296", "Luna"),
    attemptTime: "09:00",
    notes: "Third attempt — no answer. Owner unreachable. Recommend access escalation.",
    createdAt: addHours(sub5.workDate, 5),
  });

  // Jetting request for 3305 W Tiger (the failed lateral from Day 2)
  await h.addLateralJettingRequest({
    submission: sub5,
    sortOrder: 8,
    address: addr("3305", "Tiger"),
    reason: "Cannot pass bend at 22 ft from D2 inspection. Heavy debris suspected.",
    createdAt: addHours(sub5.workDate, 6),
  });

  // PENDING cleanout request at 3280 W Tiger — operator flagged this
  // for cleanout install but it never gets resolved within the seed
  // window (no matching cleanout install pair). Tests the unresolved
  // action item surface: PMs see this as outstanding work that's been
  // sitting since Day 5.
  await h.addLateralCleanoutRequest({
    submission: sub5,
    sortOrder: 9,
    address: addr("3280", "Tiger"),
    reason:
      "Lateral pulls hard at 25 ft. No direct access — recommend cleanout install for future inspections.",
    lateralDepth: 30,
    createdAt: addHours(sub5.workDate, 6),
  });

  // PENDING (unresolved) mainline jetting request — scoped to the
  // Tiger main (MH 100 → MH 101). Day 1 hit a heavy debris pocket the
  // camera couldn't clear; operator wants the jetter on the public
  // main itself. No completion pair — stays unresolved through the
  // seed window. Tests the mainline-tab "needs jetting" tag.
  await h.addMainlineJettingRequest({
    submission: sub5,
    sortOrder: 10,
    mainline: MAINLINES[0], // TIG
    reason:
      "Heavy debris on Tiger main between MH 100 and MH 101 around the 220 ft mark. Camera couldn't clear it on the D1 run — needs jetter on the public main before re-inspection.",
    createdAt: addHours(sub5.workDate, 6),
  });

  // RESOLVED mainline jetting request — Luna main (MH 102 → MH 103).
  // Pairs with addMainlineJettingDone in sub7 below. Together they
  // exercise the mainline jetting request → completion loop, the
  // counterpart to TIG's still-pending case above.
  await h.addMainlineJettingRequest({
    submission: sub5,
    sortOrder: 11,
    mainline: MAINLINES[1], // LUN
    reason:
      "Operator flagged a debris pocket on Luna main around 280 ft during the D3 run. Recommend jetting before any further CCTV passes on this segment.",
    createdAt: addHours(sub5.workDate, 6),
  });

  // PENDING (unresolved) lateral jetting request — 3286 W Luna failed
  // on Day 3 (debris at 19 ft). No completion pair — stays unresolved
  // through the seed window. The counterpart to 3305 W Tiger's
  // resolved loop. Tests the addresses-tab "needs jetting" tag in its
  // pending state.
  await h.addLateralJettingRequest({
    submission: sub5,
    sortOrder: 12,
    address: addr("3286", "Luna"),
    reason: "Debris pocket at 19 ft from D3 inspection. Lateral can't be cleared until jetted.",
    createdAt: addHours(sub5.workDate, 6),
  });

  // ============================================================
  // DAY 6 — F→M ORPHAN: 3318 W Tiger lateral inspected via reversal
  //   (no parent mainline tap exists for this address)
  // ============================================================
  console.log("  Day 6: orphan F→M lateral + bad-pin tap quirk...");
  const sub6 = await h.createSubmission({
    date: daysAgo(6),
    userId: operator.id,
    truckId: truck1.id,
    status: "locked",
  });

  // F→M reversal at 3318 W Tiger. The original Tiger mainline run on
  // Day 1 missed this address — there's no Tap row for 3318 on the
  // TIG mainline entry. Future feature: identify orphaned laterals
  // and let PMs force re-inspection of the likely parent mainline.
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 0,
    address: addr("3318", "Tiger"),
    fromType: AccessPointType.F,
    toType: AccessPointType.M,
    isContinuation: true,
    distance: 28.4,
    notes: "Pushed F→M after operator realized the mainline tap was missed in D1.",
    createdAt: addHours(sub6.workDate, 1),
  });

  // Public Feland mainline + the 4 residential laterals on Feland.
  // The school at 21304 is intentionally NOT a lateral tap on this
  // public main — it has its own dedicated MH-to-MH feeder (next
  // mainline below).
  await h.addMainlineInspection({
    submission: sub6,
    sortOrder: 1,
    mainline: MAINLINES[3], // FEL
    createdAt: addHours(sub6.workDate, 2),
    taps: [
      { address: addr("21285", "Feland"), location: 35.8 },
      { address: addr("21295", "Feland"), location: 142.6 },
      { address: addr("21325", "Feland"), location: 360.4 },
      { address: addr("21341", "Feland"), location: 478.9 },
    ],
  });
  // 21285: M → PL
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 2,
    address: addr("21285", "Feland"),
    distance: 31.2,
    createdAt: addHours(sub6.workDate, 3),
  });
  // 21295: M → F
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 3,
    address: addr("21295", "Feland"),
    toType: AccessPointType.F,
    distance: 28.6,
    createdAt: addHours(sub6.workDate, 3),
  });
  // 21325: M → CO "RVDUMP" — meaningfully-designated CO terminal
  // claim. The owner has an RV dump station on the property and
  // the operator reached a cleanout clearly labeled "RVDUMP" on
  // the lid, with piping consistent with an RV waste dump setup
  // (oversized diameter, vent stack visible at surface). Operator
  // marked the `toId` as "RVDUMP" to flag the CO as meaningfully
  // designated, not just "CO 1".
  //
  // Per docs/pipe-tree/addresses-topology-completeness.md, a meaningfully-designated
  // CO is a PM-validation case: the operator is claiming this
  // cleanout is the functional terminal for what this lateral
  // serves (no building past it — the pipe dead-ends at the dump
  // station). PM watches the video and either accepts the claim
  // or sends it back.
  //
  // Today: the PM-validation bucket doesn't exist yet. The lateral's
  // derived status is `incomplete` — identical rendering to 3279 and
  // 3303 above, because CO is never a terminal on its own in the
  // current code. When a dedicated "needs review" bucket lands, this
  // case should split from the plain-incomplete bucket based on the
  // non-numeric CO id and PM adjudication.
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 4,
    address: addr("21325", "Feland"),
    toType: AccessPointType.CO,
    toId: "RVDUMP",
    distance: 27.8,
    notes:
      "Reached a cleanout labeled 'RVDUMP' at the end of the run. Owner confirms it's the RV dump station. No building past here — the lateral serves the dump exclusively. PM validation recommended.",
    createdAt: addHours(sub6.workDate, 4),
  });
  // 21341: M → CAP
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 5,
    address: addr("21341", "Feland"),
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 30.5,
    createdAt: addHours(sub6.workDate, 5),
  });

  // ============================================================
  // SCHOOL — expansive property with dedicated MH feeder, multiple
  // buildings each with their own lateral, and dozens of branches.
  //
  // Topology: public Feland MH 103 connects via a direct MH-to-MH
  // feeder mainline into MH 200 (the school's private manhole inside
  // their property). From MH 200, separate laterals fan out to each
  // building on the campus. Each building's lateral has its own
  // branches feeding individual rooms / wings.
  //
  // The bad-pin tap that exercises the "very far from siblings"
  // warning is the school's dedicated MH 200 tap on the SCH feeder —
  // operator dropped the pin while standing in the staff parking lot
  // ~80m off the actual MH location.
  // ============================================================

  await h.addMainlineInspection({
    submission: sub6,
    sortOrder: 6,
    mainline: MAINLINES[4], // SCH — dedicated school feeder
    notes:
      "Direct MH-to-MH feeder into the elementary school's private MH 200. Five distinct lateral runs off this main, one per campus building, all sharing the same USPS address.",
    createdAt: addHours(sub6.workDate, 6),
    // The school is one USPS address (21304 S Feland Ave) with five
    // physical lateral runs, each serving a different building. They
    // share the same address but have unique lateralIds (L1-L5) — the
    // building field is the human-readable label for which lateral
    // goes where. INTENTIONAL BAD PIN on L5 (Portables) — operator
    // dropped the pin while standing in the staff parking lot.
    // Each tap matches the corresponding lateral inspection on
    // (houseNumber, streetName, building, lateralId). Building MUST
    // match — see docs/pipe-tree/addresses-laterals-branches.md for the rule.
    taps: [
      { address: addr("21304", "Feland"), building: "Main Bldg", lateralId: "L1", location: 38.4 },
      { address: addr("21304", "Feland"), building: "Cafeteria", lateralId: "L2", location: 78.6 },
      { address: addr("21304", "Feland"), building: "Gymnasium", lateralId: "L3", location: 132.8 },
      {
        address: addr("21304", "Feland"),
        building: "Maintenance",
        lateralId: "L4",
        location: 184.2,
      },
      {
        address: addr("21304", "Feland"),
        building: "Portables",
        lateralId: "L5",
        location: 228.5,
        latitudeOverride: addr("21304", "Feland").latitude + 0.0008,
        longitudeOverride: addr("21304", "Feland").longitude - 0.0008,
      },
    ],
  });

  // School laterals — same USPS address (21304), unique lateralIds
  // L1-L5, building tag is the human-readable label for which run goes
  // where. Each lateral has 1-3 branches feeding individual rooms.
  const school = addr("21304", "Feland");

  // Branch IDs are address-wide unique — B1..B11 across all 5
  // school laterals. Each parent lateral has branch tap rows so the
  // pipe-tree knows the branches exist; each branch is a separate
  // EntryType.branch_inspection entry matching on
  // (houseNumber, streetName, building, lateralId, branchId).

  // --- L1: Main Bldg (admin + east classrooms) — B1, B2, B3 ---
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 7,
    address: school,
    building: "Main Bldg",
    lateralId: "L1",
    toType: AccessPointType.F,
    distance: 68.4,
    notes: "Main building lateral. Tees off to admin wing and east classrooms.",
    branchTaps: [
      { branchId: "B1", location: 18.2 },
      { branchId: "B2", location: 32.6 },
      { branchId: "B3", location: 48.4 },
    ],
    createdAt: addHours(sub6.workDate, 7),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 8,
    address: school,
    building: "Main Bldg",
    lateralId: "L1",
    branchId: "B1",
    distance: 22.4,
    notes: "Admin wing restrooms",
    createdAt: addHours(sub6.workDate, 7),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 9,
    address: school,
    building: "Main Bldg",
    lateralId: "L1",
    branchId: "B2",
    distance: 31.7,
    notes: "East classroom block 1-4",
    createdAt: addHours(sub6.workDate, 7),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 10,
    address: school,
    building: "Main Bldg",
    lateralId: "L1",
    branchId: "B3",
    toType: AccessPointType.F,
    distance: 28.5,
    notes: "East classroom block 5-8",
    createdAt: addHours(sub6.workDate, 7),
  });

  // --- L2: Cafeteria — B4, B5 ---
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 11,
    address: school,
    building: "Cafeteria",
    lateralId: "L2",
    toType: AccessPointType.F,
    distance: 48.2,
    notes: "Cafeteria lateral reaches kitchen building foundation. Grease interceptor on B4.",
    branchTaps: [
      { branchId: "B4", location: 12.4 },
      { branchId: "B5", location: 26.8 },
    ],
    createdAt: addHours(sub6.workDate, 8),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 12,
    address: school,
    building: "Cafeteria",
    lateralId: "L2",
    branchId: "B4",
    toType: AccessPointType.CAP,
    toId: "GT",
    distance: 14.8,
    notes: "Grease interceptor — terminal cap at GT outlet",
    createdAt: addHours(sub6.workDate, 8),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 13,
    address: school,
    building: "Cafeteria",
    lateralId: "L2",
    branchId: "B5",
    distance: 18.6,
    notes: "Dishwashing station drain",
    createdAt: addHours(sub6.workDate, 8),
  });

  // --- L3: Gymnasium — B6, B7 ---
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 14,
    address: school,
    building: "Gymnasium",
    lateralId: "L3",
    toType: AccessPointType.CAP,
    toId: "1",
    distance: 82.6,
    notes: "Gym lateral terminates at sealed cap behind west bleachers.",
    branchTaps: [
      { branchId: "B6", location: 28.5 },
      { branchId: "B7", location: 54.2 },
    ],
    createdAt: addHours(sub6.workDate, 9),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 15,
    address: school,
    building: "Gymnasium",
    lateralId: "L3",
    branchId: "B6",
    distance: 26.4,
    notes: "Boys locker room — showers + restroom",
    createdAt: addHours(sub6.workDate, 9),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 16,
    address: school,
    building: "Gymnasium",
    lateralId: "L3",
    branchId: "B7",
    distance: 25.8,
    notes: "Girls locker room — showers + restroom",
    createdAt: addHours(sub6.workDate, 9),
  });

  // --- L4: Maintenance — B8 ---
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 17,
    address: school,
    building: "Maintenance",
    lateralId: "L4",
    toType: AccessPointType.F,
    distance: 35.2,
    branchTaps: [{ branchId: "B8", location: 16.4 }],
    createdAt: addHours(sub6.workDate, 9),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 18,
    address: school,
    building: "Maintenance",
    lateralId: "L4",
    branchId: "B8",
    distance: 12.4,
    notes: "Workshop slop sink",
    createdAt: addHours(sub6.workDate, 9),
  });

  // --- L5: Portables — B9, B10 ---
  await h.addLateralInspection({
    submission: sub6,
    sortOrder: 19,
    address: school,
    building: "Portables",
    lateralId: "L5",
    toType: AccessPointType.F,
    distance: 55.8,
    resultCode: ResultCode.questionable,
    notes:
      "Reached portables foundation, but roots intruding from old eucalyptus near portable 3. Recommend monitoring.",
    branchTaps: [
      { branchId: "B9", location: 18.6 },
      { branchId: "B10", location: 38.2 },
    ],
    createdAt: addHours(sub6.workDate, 10),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 20,
    address: school,
    building: "Portables",
    lateralId: "L5",
    branchId: "B9",
    distance: 14.2,
    notes: "Portable 1 + 2 shared restroom",
    createdAt: addHours(sub6.workDate, 10),
  });
  await h.addBranchInspection({
    submission: sub6,
    sortOrder: 21,
    address: school,
    building: "Portables",
    lateralId: "L5",
    branchId: "B10",
    distance: 16.8,
    notes: "Portable 3 + 4 shared restroom",
    createdAt: addHours(sub6.workDate, 10),
  });

  // ============================================================
  // DAY 7 — Jetting completion + RE-ELECTION of 3305 W Tiger lateral
  //   + cleanout request for 3281 (the questionable from D1)
  // ============================================================
  console.log("  Day 7: jetting done + re-inspection (election) + cleanout request...");
  const sub7 = await h.createSubmission({
    date: daysAgo(4),
    userId: operator.id,
    truckId: truck1.id,
    status: "locked",
  });

  // Lateral jetting completion — paired with the 3305 request from D5
  await h.addLateralJetting({
    submission: sub7,
    sortOrder: 0,
    address: addr("3305", "Tiger"),
    passes: 3,
    createdAt: addHours(sub7.workDate, 1),
  });

  // Mainline jetting completion — paired with the LUN main request
  // from D5. Resolves the mainline-scoped jetting loop.
  await h.addMainlineJetting({
    submission: sub7,
    sortOrder: 4,
    mainline: MAINLINES[1], // LUN
    passes: 4,
    createdAt: addHours(sub7.workDate, 1),
  });

  // Re-inspection of 3305 W Tiger lateral. Under the dynamic
  // election model this is just a new lateral inspection with a
  // later `createdAt` — the pipe-tree
  // query layer automatically picks it as the canonical run for its
  // scope, and the failed D2 attempt survives as a non-canonical
  // sibling that still shows up in the audit log + history surface
  // for the failure → recovery story. No explicit demotion needed;
  // no updateMany hack.
  await h.addLateralInspection({
    submission: sub7,
    sortOrder: 1,
    address: addr("3305", "Tiger"),
    distance: 30.8,
    notes: "Re-inspection after jetting cleared the bend. Run completed to PL with no obstruction.",
    createdAt: addHours(sub7.workDate, 2),
  });

  // Cleanout request for 3281 W Tiger (the questionable one from D1)
  await h.addLateralCleanoutRequest({
    submission: sub7,
    sortOrder: 2,
    address: addr("3281", "Tiger"),
    reason: "Roots at 18 ft from D1 inspection. Cleanout needed for direct access.",
    lateralDepth: 36,
    createdAt: addHours(sub7.workDate, 3),
  });

  // Orphaned branch at 3317 W Luna — homeowner called operator back
  // to look at a cleanout they found in the side yard that nobody
  // had looked at during the D4 inspection. Operator pushed F→B1
  // from that cleanout and reached the house, but the original D4
  // L1 inspection of 3317 never captured a branch tap for B1 —
  // either the operator missed it on video, the tap IS there but
  // unannotated, or the branch tees off the lateral in a stretch
  // that was never traced. Either way, this branch inspection has
  // no lateral declaring it.
  //
  // This is the canonical "orphaned branch" case from
  // docs/pipe-tree/addresses-topology-completeness.md — no parent lateral has a branch tap
  // pointing at this branch's identity. The reverse-lookup over
  // Tap rows comes up empty, so the branch surfaces in PM review
  // territory. PM resolution paths:
  //   (a) re-watch the D4 L1 video, find the missed tap, add it
  //       retroactively on the D4 3317 L1 entry
  //   (b) re-inspect 3317 L1 to capture the tap properly
  //   (c) PM override if B1 genuinely doesn't connect to L1 (sealed
  //       sub-line from a prior plumbing reroute)
  await h.addBranchInspection({
    submission: sub7,
    sortOrder: 5,
    address: addr("3317", "Luna"),
    lateralId: "L1",
    branchId: "B1",
    distance: 19.4,
    notes:
      "Homeowner callback — surprise side-yard cleanout. Pushed F→B1, reached the house. No tap for B1 exists on the D4 L1 entry — check the video or re-inspect.",
    createdAt: addHours(sub7.workDate, 4),
  });

  // Note about gate code change
  await h.addNote(
    sub7,
    3,
    "Project access changed: gate code at south Feland entrance is now 1234. Previous code retired.",
    addHours(sub7.workDate, 4),
  );

  // ============================================================
  // DAY 8 — Cleanout install (resolves D7 request) + traffic control
  //   submitted but NOT yet locked by PM
  // ============================================================
  console.log("  Day 8: cleanout install + traffic control (submitted, not locked)...");
  const sub8 = await h.createSubmission({
    date: daysAgo(2),
    userId: operator.id,
    truckId: truck1.id,
    status: "submitted",
  });

  // Cleanout install at 3281 W Tiger (resolves the request from D7)
  await h.addLateralCleanoutInstall({
    submission: sub8,
    sortOrder: 0,
    address: addr("3281", "Tiger"),
    installLocation: "Front yard, 4 ft east of front porch",
    depth: 36,
    materials: "4 in PVC SCH40 cleanout, 2x 4 in CI-PL Fernco couplings, brass cap",
    createdAt: addHours(sub8.workDate, 1),
  });

  // Traffic control request for tree trimming around an access point
  await h.addTrafficControl(
    sub8,
    1,
    "Tree branches obstructing CO 1 at 3304 W Tiger Ave. Need lane closure for trimming.",
    addHours(sub8.workDate, 2),
  );

  // Cleanout install follow-up at 3281 W Tiger — completes the
  // request → install → re-inspection chain. The original D1 lateral
  // was M → F questionable (roots at 18 ft). After the new CO 1 was
  // installed earlier today, operator pushed both halves through the
  // new access: M → CO 1 (clean) and CO 1 → F (clean past where the
  // roots were). Together this is composite proof — the address is
  // now done via the newly-installed cleanout.
  //
  // The original D1 questionable M → F is preserved unchanged; it
  // still represents the prior state but is no longer load-bearing
  // for completion now that the composite proof exists.
  await h.addLateralInspection({
    submission: sub8,
    sortOrder: 2,
    address: addr("3281", "Tiger"),
    toType: AccessPointType.CO,
    toId: "1",
    distance: 8.4,
    notes: "Re-inspection through newly-installed cleanout. Main side runs clean to CO 1.",
    createdAt: addHours(sub8.workDate, 4),
  });
  await h.addLateralInspection({
    submission: sub8,
    sortOrder: 3,
    address: addr("3281", "Tiger"),
    fromType: AccessPointType.CO,
    fromId: "1",
    toType: AccessPointType.F,
    distance: 14.2,
    notes: "Pushed past where the roots were on D1. Run reaches foundation cleanly.",
    createdAt: addHours(sub8.workDate, 4),
  });

  // ============================================================
  // DAY 9 (today) — open in-progress draft on truck 2
  // ============================================================
  console.log("  Day 9 (today): open draft submission...");
  const sub9 = await h.createSubmission({
    date: TODAY,
    userId: operator.id,
    truckId: truck2.id,
    status: "draft",
  });

  // One open draft entry — operator started a Tiger mainline re-inspection
  // (e.g. spot-checking the orphan area) but hasn't finalized yet.
  // DraftEntry.entryType lives on the row post-CTI; `data` holds the
  // typed partial form state under the matching typed child key.
  await prisma.draftEntry.create({
    data: {
      submissionId: sub9.id,
      entryType: EntryType.mainline_inspection,
      sortOrder: 0,
      data: {
        mainlineInspection: {
          pipeSystem: PipeSystem.sewer,
          fromType: AccessPointType.MH,
          fromId: "100",
          toType: AccessPointType.MH,
          toId: "101",
          direction: Direction.upstream,
          isContinuation: false,
          distance: null,
          resultCode: null,
          depthFrom: null,
          depthTo: null,
          visualOnly: false,
          taps: [],
        },
        notes: null,
      },
      createdAt: addHours(TODAY, 1),
    },
  });

  // ============================================================
  // Summary
  // ============================================================
  const counts = {
    submissions: await prisma.submission.count(),
    entries: await prisma.submissionEntry.count(),
    drafts: await prisma.draftEntry.count(),
    taps: (await prisma.mainlineTap.count()) + (await prisma.branchTap.count()),
    audits: await prisma.event.count(),
  };

  console.log("\n✅ Seed complete:");
  console.log(`   Users:       3 (admin, manager, operator — password: "password")`);
  console.log(`   Project:     ${project.name} (id ${project.id})`);
  console.log(`   Submissions: ${counts.submissions}`);
  console.log(`   Entries:     ${counts.entries}`);
  console.log(`   Drafts:      ${counts.drafts}`);
  console.log(`   Taps:        ${counts.taps}`);
  console.log(`   Audit rows:  ${counts.audits}`);
  void admin;
  void manager;
  void operator;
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
