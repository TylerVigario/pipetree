/**
 * Batch-fetch typed child locator labels for a list of SubmissionEntry
 * ids, grouped by entryType. One targeted `findMany` per populated
 * type — no 20-way JOIN, no generic locator helper. Each type's branch
 * fetches only the fields its own label renderer needs.
 *
 * Output shape: `Map<entryId, displayLabel>`. Labels:
 *
 *   - mainline_inspection / mainline_jetting* → "MH-12 → MH-13"
 *   - lateral_inspection / lateral_*          → "123 Main · L1"
 *   - branch_inspection / branch_*            → "123 Main (Bldg A) · L1/B2"
 *   - customer_access / address_note          → "123 Main"
 *   - traffic_control_request                 → "MH-12"
 *   - repair_request                          → "Pump 2"
 *
 * Used by both the admin audit feed and the per-submission history
 * view; same batch shape, same label format.
 */

import prisma from "@/lib/db";
import { AccessPointType, EntryType } from "@/lib/enum-metadata";
import { formatAccessPointById } from "@/lib/access-points/access-points";

export async function loadEntryLabels(
  entries: { id: number; entryType: EntryType }[],
): Promise<Map<number, string>> {
  const byType = new Map<EntryType, number[]>();
  for (const e of entries) {
    if (!byType.has(e.entryType)) byType.set(e.entryType, []);
    byType.get(e.entryType)!.push(e.id);
  }

  const labelById = new Map<number, string>();
  const fromTo = (c: {
    fromType: AccessPointType;
    fromId: string;
    toType: AccessPointType;
    toId: string;
  }) =>
    `${formatAccessPointById(c.fromType, c.fromId)} → ${formatAccessPointById(c.toType, c.toId)}`;
  const addr = (p: { houseNumber: string; streetName: string }, building: string | null = null) =>
    building && building.trim()
      ? `${p.houseNumber} ${p.streetName} (${building})`
      : `${p.houseNumber} ${p.streetName}`;

  const mainlineInspIds = byType.get(EntryType.mainline_inspection) ?? [];
  const lateralInspIds = byType.get(EntryType.lateral_inspection) ?? [];
  const branchInspIds = byType.get(EntryType.branch_inspection) ?? [];
  const customerAccessIds = byType.get(EntryType.customer_access) ?? [];
  const mlJetReqIds = byType.get(EntryType.mainline_jetting_request) ?? [];
  const latJetReqIds = byType.get(EntryType.lateral_jetting_request) ?? [];
  const brJetReqIds = byType.get(EntryType.branch_jetting_request) ?? [];
  const mlJetIds = byType.get(EntryType.mainline_jetting) ?? [];
  const latJetIds = byType.get(EntryType.lateral_jetting) ?? [];
  const brJetIds = byType.get(EntryType.branch_jetting) ?? [];
  const latCleanIds = byType.get(EntryType.lateral_cleaning) ?? [];
  const brCleanIds = byType.get(EntryType.branch_cleaning) ?? [];
  const latCoReqIds = byType.get(EntryType.lateral_cleanout_request) ?? [];
  const brCoReqIds = byType.get(EntryType.branch_cleanout_request) ?? [];
  const latCoInsIds = byType.get(EntryType.lateral_cleanout_install) ?? [];
  const brCoInsIds = byType.get(EntryType.branch_cleanout_install) ?? [];
  const tcReqIds = byType.get(EntryType.traffic_control_request) ?? [];
  const repairIds = byType.get(EntryType.repair_request) ?? [];
  const addressNoteIds = byType.get(EntryType.address_note) ?? [];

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
    addrNote,
  ] = await Promise.all([
    mainlineInspIds.length
      ? prisma.mainlineInspection.findMany({
          where: { id: { in: mainlineInspIds } },
          select: { id: true, fromType: true, fromId: true, toType: true, toId: true },
        })
      : [],
    lateralInspIds.length
      ? prisma.lateralInspection.findMany({
          where: { id: { in: lateralInspIds } },
          select: {
            id: true,
            lateralId: true,
            building: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    branchInspIds.length
      ? prisma.branchInspection.findMany({
          where: { id: { in: branchInspIds } },
          select: {
            id: true,
            lateralId: true,
            branchId: true,
            building: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    customerAccessIds.length
      ? prisma.customerAccess.findMany({
          where: { id: { in: customerAccessIds } },
          select: {
            id: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    mlJetReqIds.length
      ? prisma.mainlineJettingRequest.findMany({
          where: { id: { in: mlJetReqIds } },
          select: { id: true, fromType: true, fromId: true, toType: true, toId: true },
        })
      : [],
    latJetReqIds.length
      ? prisma.lateralJettingRequest.findMany({
          where: { id: { in: latJetReqIds } },
          select: {
            id: true,
            lateralId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    brJetReqIds.length
      ? prisma.branchJettingRequest.findMany({
          where: { id: { in: brJetReqIds } },
          select: {
            id: true,
            lateralId: true,
            branchId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    mlJetIds.length
      ? prisma.mainlineJetting.findMany({
          where: { id: { in: mlJetIds } },
          select: { id: true, fromType: true, fromId: true, toType: true, toId: true },
        })
      : [],
    latJetIds.length
      ? prisma.lateralJetting.findMany({
          where: { id: { in: latJetIds } },
          select: {
            id: true,
            lateralId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    brJetIds.length
      ? prisma.branchJetting.findMany({
          where: { id: { in: brJetIds } },
          select: {
            id: true,
            lateralId: true,
            branchId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    latCleanIds.length
      ? prisma.lateralCleaning.findMany({
          where: { id: { in: latCleanIds } },
          select: {
            id: true,
            lateralId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    brCleanIds.length
      ? prisma.branchCleaning.findMany({
          where: { id: { in: brCleanIds } },
          select: {
            id: true,
            lateralId: true,
            branchId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    latCoReqIds.length
      ? prisma.lateralCleanoutRequest.findMany({
          where: { id: { in: latCoReqIds } },
          select: {
            id: true,
            lateralId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    brCoReqIds.length
      ? prisma.branchCleanoutRequest.findMany({
          where: { id: { in: brCoReqIds } },
          select: {
            id: true,
            lateralId: true,
            branchId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    latCoInsIds.length
      ? prisma.lateralCleanoutInstall.findMany({
          where: { id: { in: latCoInsIds } },
          select: {
            id: true,
            lateralId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    brCoInsIds.length
      ? prisma.branchCleanoutInstall.findMany({
          where: { id: { in: brCoInsIds } },
          select: {
            id: true,
            lateralId: true,
            branchId: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
    tcReqIds.length
      ? prisma.trafficControlRequest.findMany({
          where: { id: { in: tcReqIds } },
          select: { id: true, accessType: true, accessId: true },
        })
      : [],
    repairIds.length
      ? prisma.repairRequest.findMany({
          where: { id: { in: repairIds } },
          select: { id: true, equipmentAffected: true },
        })
      : [],
    addressNoteIds.length
      ? prisma.addressNote.findMany({
          where: { id: { in: addressNoteIds } },
          select: {
            id: true,
            property: { select: { houseNumber: true, streetName: true } },
          },
        })
      : [],
  ]);

  for (const r of mlInsp) labelById.set(r.id, fromTo(r));
  for (const r of latInsp) labelById.set(r.id, `${addr(r.property, r.building)} · ${r.lateralId}`);
  for (const r of brInsp)
    labelById.set(r.id, `${addr(r.property, r.building)} · ${r.lateralId}/${r.branchId}`);
  for (const r of ca) labelById.set(r.id, addr(r.property));
  for (const r of mlJetReq) labelById.set(r.id, fromTo(r));
  for (const r of latJetReq) labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}`);
  for (const r of brJetReq)
    labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}/${r.branchId}`);
  for (const r of mlJet) labelById.set(r.id, fromTo(r));
  for (const r of latJet) labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}`);
  for (const r of brJet) labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}/${r.branchId}`);
  for (const r of latClean) labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}`);
  for (const r of brClean)
    labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}/${r.branchId}`);
  for (const r of latCoReq) labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}`);
  for (const r of brCoReq)
    labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}/${r.branchId}`);
  for (const r of latCoIns) labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}`);
  for (const r of brCoIns)
    labelById.set(r.id, `${addr(r.property)} · ${r.lateralId}/${r.branchId}`);
  for (const r of tcReq) labelById.set(r.id, formatAccessPointById(r.accessType, r.accessId));
  for (const r of repair) labelById.set(r.id, r.equipmentAffected);
  for (const r of addrNote) labelById.set(r.id, addr(r.property));

  return labelById;
}
