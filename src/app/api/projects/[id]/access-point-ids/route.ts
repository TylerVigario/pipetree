import { badRequest, notFound } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import prisma from "@/lib/db";
import { AccessPointType } from "@/lib/enum-metadata";
import { parsePipeSystem } from "@/lib/api/query-params";
import { parseId } from "@/lib/validation";
import { respond } from "@/lib/api/respond";
import { idSuggestionsResponseSchema } from "@/lib/schemas/project";

export const GET = withApiContext<{ id: string }>(policies.session, async ({ request, params }) => {
  const projectId = parseId(params.id);
  if (!projectId) return notFound("Project");

  const url = new URL(request.url);
  const typeParam = url.searchParams.get("type");
  const pipeSystem = parsePipeSystem(url.searchParams.get("pipeSystem"));
  const propertyId = parseId(url.searchParams.get("propertyId"));

  if (!typeParam) return badRequest("type is required");
  // `in` walks the prototype chain — "toString" / "hasOwnProperty"
  // would pass it and hand Prisma a value that errors at runtime as
  // 500 instead of returning a clean 400 here. Strict membership only.
  if (!(Object.values(AccessPointType) as string[]).includes(typeParam)) {
    return badRequest("Invalid type");
  }
  const type = typeParam as AccessPointType;

  const idSet = new Set<string>();

  // Address-scoped: walk only the address-bearing inspection children
  // (lateral + branch). Their propertyId matches the requested address.
  // Mainline doesn't have an address.
  if (propertyId) {
    const propertyFilter = { propertyId };
    const systemFilter = pipeSystem ? { pipeSystem } : {};

    const [latFrom, latTo, brFrom, brTo, brIds] = await Promise.all([
      prisma.lateralInspection.findMany({
        where: { ...propertyFilter, ...systemFilter, fromType: type },
        select: { fromId: true },
        distinct: ["fromId"],
      }),
      prisma.lateralInspection.findMany({
        where: { ...propertyFilter, ...systemFilter, toType: type },
        select: { toId: true },
        distinct: ["toId"],
      }),
      prisma.branchInspection.findMany({
        where: { ...propertyFilter, ...systemFilter, fromType: type },
        select: { fromId: true },
        distinct: ["fromId"],
      }),
      prisma.branchInspection.findMany({
        where: { ...propertyFilter, ...systemFilter, toType: type },
        select: { toId: true },
        distinct: ["toId"],
      }),
      type === AccessPointType.B
        ? prisma.branchInspection.findMany({
            where: { ...propertyFilter, ...systemFilter },
            select: { branchId: true },
            distinct: ["branchId"],
          })
        : Promise.resolve([] as { branchId: string }[]),
    ]);
    for (const e of latFrom) idSet.add(e.fromId);
    for (const e of latTo) idSet.add(e.toId);
    for (const e of brFrom) idSet.add(e.fromId);
    for (const e of brTo) idSet.add(e.toId);
    for (const e of brIds) idSet.add(e.branchId);

    // Connection-point IDs the operator likely needs in scope at this
    // address are the from/to ports of the inspection that declared
    // each tap visible here. Each split table constrains its parent
    // shape — exploit that, no union-shape adapter.
    const [mainlineConnectionTaps, branchConnectionTaps] = await Promise.all([
      // Mainline taps are declared by mainline inspections (which carry
      // no address), so the cross-address branch case doesn't apply
      // here — match strictly by the tap's own destination address.
      prisma.mainlineTap.findMany({
        where: { projectId, propertyId },
        select: {
          entry: {
            select: {
              mainlineInspection: {
                select: { fromType: true, fromId: true, toType: true, toId: true },
              },
            },
          },
        },
      }),
      // Branch taps are declared by lateral or branch inspections —
      // both address-bearing — so a tap whose destination lives here
      // (own propertyId) OR whose parent lateral/branch inspection
      // lives here (cross-address branch) is in scope.
      prisma.branchTap.findMany({
        where: {
          projectId,

          OR: [
            { propertyId },
            { entry: { lateralInspection: { propertyId } } },
            { entry: { branchInspection: { propertyId } } },
          ],
        },
        select: {
          branchId: true,
          entry: {
            select: {
              lateralInspection: {
                select: { fromType: true, fromId: true, toType: true, toId: true },
              },
              branchInspection: {
                select: { fromType: true, fromId: true, toType: true, toId: true },
              },
            },
          },
        },
      }),
    ]);
    for (const tap of mainlineConnectionTaps) {
      const child = tap.entry.mainlineInspection;
      if (!child) continue;
      if (child.fromType === type) idSet.add(child.fromId);
      if (child.toType === type) idSet.add(child.toId);
    }
    for (const tap of branchConnectionTaps) {
      if (type === AccessPointType.B) idSet.add(tap.branchId);
      const child = tap.entry.lateralInspection ?? tap.entry.branchInspection;
      if (!child) continue;
      if (child.fromType === type) idSet.add(child.fromId);
      if (child.toType === type) idSet.add(child.toId);
    }
  } else {
    // Project-scoped (no address) — walk the mainline-shaped children
    // since address-less suggestions only make sense for mainline scope.
    const projectFilter = { entry: { projectId } };
    const systemFilter = pipeSystem ? { pipeSystem } : {};
    const [mlInsFrom, mlInsTo, mlReqFrom, mlReqTo, mlJetFrom, mlJetTo, tcReq] = await Promise.all([
      prisma.mainlineInspection.findMany({
        where: { ...projectFilter, ...systemFilter, fromType: type },
        select: { fromId: true },
        distinct: ["fromId"],
      }),
      prisma.mainlineInspection.findMany({
        where: { ...projectFilter, ...systemFilter, toType: type },
        select: { toId: true },
        distinct: ["toId"],
      }),
      prisma.mainlineJettingRequest.findMany({
        where: { ...projectFilter, ...systemFilter, fromType: type },
        select: { fromId: true },
        distinct: ["fromId"],
      }),
      prisma.mainlineJettingRequest.findMany({
        where: { ...projectFilter, ...systemFilter, toType: type },
        select: { toId: true },
        distinct: ["toId"],
      }),
      prisma.mainlineJetting.findMany({
        where: { ...projectFilter, ...systemFilter, fromType: type },
        select: { fromId: true },
        distinct: ["fromId"],
      }),
      prisma.mainlineJetting.findMany({
        where: { ...projectFilter, ...systemFilter, toType: type },
        select: { toId: true },
        distinct: ["toId"],
      }),
      prisma.trafficControlRequest.findMany({
        where: { ...projectFilter, ...systemFilter, accessType: type },
        select: { accessId: true },
        distinct: ["accessId"],
      }),
    ]);
    for (const e of [...mlInsFrom, ...mlReqFrom, ...mlJetFrom]) idSet.add(e.fromId);
    for (const e of [...mlInsTo, ...mlReqTo, ...mlJetTo]) idSet.add(e.toId);
    for (const e of tcReq) idSet.add(e.accessId);
  }

  const ids = [...idSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return respond(idSuggestionsResponseSchema, { ids });
});
