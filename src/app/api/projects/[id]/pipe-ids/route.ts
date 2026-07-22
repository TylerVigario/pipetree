import { badRequest, notFound } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import prisma from "@/lib/db";
import { PipeType } from "@/lib/enum-metadata";
import { parsePipeSystem } from "@/lib/api/query-params";
import { parseId } from "@/lib/validation";
import { respond } from "@/lib/api/respond";
import { idSuggestionsResponseSchema } from "@/lib/schemas/project";

export const GET = withApiContext<{ id: string }>(policies.session, async ({ request, params }) => {
  const projectId = parseId(params.id);
  if (!projectId) return notFound("Project");

  const url = new URL(request.url);
  const pipeParam = url.searchParams.get("pipe");
  const pipeSystem = parsePipeSystem(url.searchParams.get("pipeSystem"));
  const propertyId = parseId(url.searchParams.get("propertyId"));

  if (!pipeParam) return badRequest("pipe is required");
  // `in` walks the prototype chain — "toString" / "hasOwnProperty"
  // would pass it and hand Prisma a value that errors at runtime as
  // 500 instead of returning a clean 400 here. Strict membership only.
  if (pipeParam !== PipeType.lateral && pipeParam !== PipeType.branch) {
    return badRequest("pipe must be lateral or branch");
  }
  const pipe = pipeParam as PipeType;
  if (!propertyId) {
    return badRequest("propertyId is required");
  }

  // `building` is intentionally not part of the scope. L / B numbering is flat
  // per address (regardless of which structure on that address each one
  // serves), so narrowing by building would hide legitimate suggestions.
  const propertyFilter = { propertyId };
  // MainlineTap + BranchTap rows touching this address — either anchored
  // here directly (tap.propertyId) or discovered during a parent
  // inspection at this address (parent's propertyId). The OR keeps
  // cross-address branches bidirectionally visible — see
  // access-point-scoping.md.
  const tapWhere = {
    projectId,

    OR: [
      { propertyId },
      { entry: { lateralInspection: { propertyId } } },
      { entry: { branchInspection: { propertyId } } },
    ],
  };

  const idSet = new Set<string>();

  if (pipe === PipeType.lateral) {
    // Every typed child at this address that carries `lateralId` is a
    // meaningful source. Branch children also know their parent lateral.
    const systemFilter = pipeSystem ? { pipeSystem } : {};
    const [
      latIns,
      brIns,
      latJetReq,
      brJetReq,
      latJet,
      brJet,
      latClean,
      brClean,
      latCoReq,
      brCoReq,
      latCoIns,
      brCoIns,
      mainlineTaps,
      branchTapRows,
    ] = await Promise.all([
      prisma.lateralInspection.findMany({
        where: { ...propertyFilter, ...systemFilter },
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.branchInspection.findMany({
        where: { ...propertyFilter, ...systemFilter },
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.lateralJettingRequest.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.branchJettingRequest.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.lateralJetting.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.branchJetting.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.lateralCleaning.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.branchCleaning.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.lateralCleanoutRequest.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.branchCleanoutRequest.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.lateralCleanoutInstall.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.branchCleanoutInstall.findMany({
        where: propertyFilter,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.mainlineTap.findMany({
        where: tapWhere,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
      prisma.branchTap.findMany({
        where: tapWhere,
        select: { lateralId: true },
        distinct: ["lateralId"],
      }),
    ]);
    for (const e of latIns) idSet.add(e.lateralId);
    for (const e of brIns) idSet.add(e.lateralId);
    for (const e of latJetReq) idSet.add(e.lateralId);
    for (const e of brJetReq) idSet.add(e.lateralId);
    for (const e of latJet) idSet.add(e.lateralId);
    for (const e of brJet) idSet.add(e.lateralId);
    for (const e of latClean) idSet.add(e.lateralId);
    for (const e of brClean) idSet.add(e.lateralId);
    for (const e of latCoReq) idSet.add(e.lateralId);
    for (const e of brCoReq) idSet.add(e.lateralId);
    for (const e of latCoIns) idSet.add(e.lateralId);
    for (const e of brCoIns) idSet.add(e.lateralId);
    for (const t of mainlineTaps) idSet.add(t.lateralId);
    for (const t of branchTapRows) idSet.add(t.lateralId);
  } else {
    // Branch-only children + taps that carry a branchId.
    const systemFilter = pipeSystem ? { pipeSystem } : {};
    const [brIns, brJetReq, brJet, brClean, brCoReq, brCoIns, taps] = await Promise.all([
      prisma.branchInspection.findMany({
        where: { ...propertyFilter, ...systemFilter },
        select: { branchId: true },
        distinct: ["branchId"],
      }),
      prisma.branchJettingRequest.findMany({
        where: propertyFilter,
        select: { branchId: true },
        distinct: ["branchId"],
      }),
      prisma.branchJetting.findMany({
        where: propertyFilter,
        select: { branchId: true },
        distinct: ["branchId"],
      }),
      prisma.branchCleaning.findMany({
        where: propertyFilter,
        select: { branchId: true },
        distinct: ["branchId"],
      }),
      prisma.branchCleanoutRequest.findMany({
        where: propertyFilter,
        select: { branchId: true },
        distinct: ["branchId"],
      }),
      prisma.branchCleanoutInstall.findMany({
        where: propertyFilter,
        select: { branchId: true },
        distinct: ["branchId"],
      }),
      prisma.branchTap.findMany({
        where: tapWhere,
        select: { branchId: true },
        distinct: ["branchId"],
      }),
    ]);
    for (const e of brIns) idSet.add(e.branchId);
    for (const e of brJetReq) idSet.add(e.branchId);
    for (const e of brJet) idSet.add(e.branchId);
    for (const e of brClean) idSet.add(e.branchId);
    for (const e of brCoReq) idSet.add(e.branchId);
    for (const e of brCoIns) idSet.add(e.branchId);
    for (const t of taps) idSet.add(t.branchId);
  }

  const ids = [...idSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return respond(idSuggestionsResponseSchema, { ids });
});
