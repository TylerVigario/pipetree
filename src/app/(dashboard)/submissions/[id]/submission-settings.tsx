"use client";

import { useState, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Settings } from "lucide-react";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";
import { ProjectCombobox, type ProjectOption } from "@/components/ui/project-combobox";
import { OperatorsSelector } from "@/components/ui/operators-selector";
import { ConflictModal, type ConflictPick } from "./conflict-modal";
import type { FieldConflict, Patches } from "@/lib/submissions/patches";

interface CollaboratorRow {
  userId: number;
  user: { id: number; initials: string; firstName: string; lastName: string };
}

interface SubmissionSettingsProps {
  submissionId: number;
  initialWorkDate: string;
  initialProjectId: number;
  initialTruckId: number;
  ownerId: number;
  initialCollaborators: CollaboratorRow[];
  projects: ProjectOption[];
  trucks: { id: number; name: string; friendlyName: string | null }[];
  operators: { id: number; name: string }[];
  currentUserId: number;
  isPmPlus: boolean;
  /** Header is editable while draft, or submitted-and-unlocked. */
  editable: boolean;
}

interface SubmissionConflict {
  conflicts: FieldConflict[];
  pendingPatches: Patches;
  serverCurrent: Record<string, unknown>;
}

/**
 * Submission-level settings (date / project / truck / operator +
 * collaborators), a peer of SubmissionEditor rather than a section
 * inside it. The submission is a separate concern from its entries —
 * the editor's store is 100% entries; this component owns the
 * submission's state with plain local state.
 *
 * Fresh-on-open: GETs the current submission when the modal opens, so
 * the form never carries stale mount-state and reflects another
 * device's changes immediately. Saves use the same field-level
 * optimistic `{from,to}` primitive as the entries side (a 409 → its
 * own ConflictModal) — lower-stakes than entry edits, but two people
 * touching the header at once still get caught rather than clobbered.
 */
export function SubmissionSettings({
  submissionId,
  initialWorkDate,
  initialProjectId,
  initialTruckId,
  ownerId,
  initialCollaborators,
  projects,
  trucks,
  operators,
  currentUserId,
  isPmPlus,
  editable,
}: SubmissionSettingsProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const [workDate, setWorkDate] = useState(initialWorkDate);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [projectName, setProjectName] = useState(
    () => projects.find((p) => p.id === initialProjectId)?.name ?? "",
  );
  const [truckId, setTruckId] = useState(initialTruckId);
  const [userId, setUserId] = useState(ownerId);
  const [collaborators, setCollaborators] = useState<CollaboratorRow[]>(initialCollaborators);

  const [collabPendingId, setCollabPendingId] = useState<number | null>(null);
  const [collabError, setCollabError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeConflict, setActiveConflict] = useState<SubmissionConflict | null>(null);

  const isOwner = currentUserId === userId;
  const canManageCollaborators = isOwner || isPmPlus;

  const operatorNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const op of operators) m.set(op.id, op.name);
    return m;
  }, [operators]);

  // Reload the whole header (incl. collaborators) from the server, which
  // is authoritative. Used on open AND after conflict resolution — this
  // is what re-syncs collaborators after an owner swap, since
  // router.refresh() can't re-seed the useState-backed state. Falls back
  // silently to the current state on failure.
  const syncFromServer = useCallback(async () => {
    try {
      const res = await fetch(`/api/submissions/${submissionId}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        workDate: string;
        projectId: number;
        truckId: number;
        userId: number;
        project?: { name?: string } | null;
        collaborators?: CollaboratorRow[];
      };
      // The API serializes workDate as a calendar-day string (YYYY-MM-DD,
      // via the `calendarDay` contract), which is exactly the date-input
      // value — pass it through, no Date round-trip.
      setWorkDate(data.workDate);
      setProjectId(data.projectId);
      setProjectName(
        data.project?.name ?? projects.find((p) => p.id === data.projectId)?.name ?? "",
      );
      setTruckId(data.truckId);
      setUserId(data.userId);
      if (Array.isArray(data.collaborators)) {
        setCollaborators(data.collaborators.map((c) => ({ userId: c.userId, user: c.user })));
      }
    } catch {
      // Keep current state on failure.
    }
  }, [submissionId, projects]);

  const openSettings = useCallback(() => {
    setOpen(true);
    setError(null);
    setCollabError(null);
    void syncFromServer();
  }, [syncFromServer]);

  const saveHeader = useCallback(
    async (field: string, from: string | number | null, to: string | number) => {
      setError(null);
      try {
        const res = await fetch(`/api/submissions/${submissionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patches: { [field]: { from, to } } }),
        });
        if (res.status === 409) {
          const body = (await res.json().catch(() => null)) as {
            conflicts?: FieldConflict[];
            current?: Record<string, unknown>;
          } | null;
          setActiveConflict({
            conflicts: body?.conflicts ?? [],
            pendingPatches: { [field]: { from, to } },
            serverCurrent: body?.current ?? {},
          });
          return;
        }
        router.refresh();
      } catch {
        setError("Failed to update submission details");
      }
    },
    [submissionId, router],
  );

  const resolveConflict = useCallback(
    async (picks: Record<string, ConflictPick>) => {
      if (!activeConflict) return;
      const { conflicts, pendingPatches } = activeConflict;

      // Re-send non-conflicting fields verbatim + "mine" picks with
      // their `from` swapped to the server's current value so the
      // optimistic-lock check passes. "Theirs" picks are dropped — the
      // server already has that value.
      const conflictFields = new Set(conflicts.map((c) => c.field));
      const minePatches: Patches = {};
      for (const [field, patch] of Object.entries(pendingPatches)) {
        if (!conflictFields.has(field)) minePatches[field] = patch;
      }
      for (const c of conflicts) {
        if (picks[c.field] === "mine") {
          minePatches[c.field] = { from: c.serverNow, to: pendingPatches[c.field]?.to };
        }
      }

      if (Object.keys(minePatches).length > 0) {
        const res = await fetch(`/api/submissions/${submissionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patches: minePatches }),
        });
        if (!res.ok) {
          setError("Could not save your selection. Please refresh.");
          return;
        }
      }

      // The server is authoritative once the resolving PATCH lands —
      // re-sync the whole header from it rather than reconstructing
      // per-field. This is what fixes the post-conflict collaborator row:
      // a `userId` resolution swaps collaborators server-side, which the
      // per-field reconstruction couldn't reproduce. router.refresh()
      // updates the rest of the page.
      setActiveConflict(null);
      void syncFromServer();
      router.refresh();
    },
    [activeConflict, submissionId, router, syncFromServer],
  );

  const handleChangeOwner = useCallback(
    (id: number) => {
      const prevOwnerId = userId;
      if (id === prevOwnerId) return;
      void saveHeader("userId", prevOwnerId, id);
      setUserId(id);
      // Mirror the server's symmetric owner swap (submission PATCH route):
      // the new owner leaves the collaborator list, the previous owner
      // joins it. router.refresh() can't re-seed the useState-backed
      // collaborators, so this optimistic update is the only thing that
      // keeps the chip row correct — without it the new owner shows as
      // both owner AND collaborator and the old owner vanishes.
      setCollaborators((prev) => {
        const withoutNew = prev.filter((c) => c.userId !== id);
        if (withoutNew.some((c) => c.userId === prevOwnerId)) return withoutNew;
        const name = operatorNameById.get(prevOwnerId) ?? "";
        const [firstName, ...rest] = name.split(/\s+/);
        return [
          ...withoutNew,
          {
            userId: prevOwnerId,
            user: {
              id: prevOwnerId,
              initials: "",
              firstName: firstName ?? "",
              lastName: rest.join(" "),
            },
          },
        ];
      });
    },
    [userId, saveHeader, operatorNameById],
  );

  const handleAddCollaborator = useCallback(
    async (uid: number) => {
      if (!Number.isFinite(uid) || uid <= 0) return;
      let alreadyPresent = false;
      setCollaborators((prev) => {
        if (prev.some((c) => c.userId === uid)) {
          alreadyPresent = true;
          return prev;
        }
        const name = operatorNameById.get(uid) ?? "";
        const [firstName, ...rest] = name.split(/\s+/);
        return [
          ...prev,
          {
            userId: uid,
            user: { id: uid, initials: "", firstName: firstName ?? "", lastName: rest.join(" ") },
          },
        ];
      });
      if (alreadyPresent) return;
      setCollabPendingId(uid);
      setCollabError(null);
      try {
        const res = await fetch(`/api/submissions/${submissionId}/collaborators`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: uid }),
        });
        if (!res.ok) {
          setCollaborators((prev) => prev.filter((c) => c.userId !== uid));
          const body = (await res.json().catch(() => null)) as { detail?: string } | null;
          setCollabError(body?.detail ?? "Failed to add collaborator");
          return;
        }
        router.refresh();
      } finally {
        setCollabPendingId(null);
      }
    },
    [operatorNameById, submissionId, router],
  );

  const handleRemoveCollaborator = useCallback(
    async (uid: number) => {
      let removedRow: CollaboratorRow | null = null;
      setCollaborators((prev) => {
        const row = prev.find((c) => c.userId === uid) ?? null;
        if (!row) return prev;
        removedRow = row;
        return prev.filter((c) => c.userId !== uid);
      });
      if (!removedRow) return;
      setCollabPendingId(uid);
      setCollabError(null);
      try {
        const res = await fetch(`/api/submissions/${submissionId}/collaborators/${uid}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          const rolled = removedRow;
          if (rolled) setCollaborators((prev) => [...prev, rolled]);
          const body = (await res.json().catch(() => null)) as { detail?: string } | null;
          setCollabError(body?.detail ?? "Failed to remove collaborator");
          return;
        }
        router.refresh();
      } finally {
        setCollabPendingId(null);
      }
    },
    [submissionId, router],
  );

  const inputClass =
    "w-full px-2 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] disabled:bg-gray-50 disabled:text-gray-500";

  return (
    <>
      <button
        type="button"
        onClick={openSettings}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Submission details"
        title="Submission details"
        className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 rounded-md transition-colors min-h-11 sm:min-h-0 border border-gray-300 text-gray-400 hover:bg-gray-50"
      >
        <Settings className="w-5 h-5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">Details</span>
      </button>

      <Modal open={open} onClose={() => setOpen(false)} className="max-w-lg">
        <ModalHeader>Submission Details</ModalHeader>
        <ModalBody>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Work Date</label>
              <input
                type="date"
                value={workDate}
                onChange={(e) => {
                  const next = e.target.value;
                  void saveHeader("workDate", workDate, next);
                  setWorkDate(next);
                }}
                disabled={!editable}
                className={inputClass}
              />
            </div>
            <div>
              <ProjectCombobox
                projects={projects}
                value={projectName}
                onChange={(name, id) => {
                  setProjectName(name);
                  if (id !== null) {
                    void saveHeader("projectId", projectId, id);
                    setProjectId(id);
                  }
                }}
                disabled={!editable}
                label="Project"
                labelClassName="block text-xs font-medium text-gray-500 mb-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Truck</label>
              <select
                value={truckId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  void saveHeader("truckId", truckId, id);
                  setTruckId(id);
                }}
                disabled={!editable}
                className={inputClass}
              >
                {trucks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            {operators.length > 0 && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-gray-500 mb-1">Operators</label>
                <OperatorsSelector
                  operators={operators}
                  ownerId={userId}
                  collaboratorIds={collaborators.map((c) => c.userId)}
                  currentUserId={currentUserId}
                  canPickOwner={isPmPlus}
                  canManageCollaborators={canManageCollaborators}
                  disabled={!editable}
                  pendingId={collabPendingId}
                  onChangeOwner={handleChangeOwner}
                  onAddCollaborator={(id) => void handleAddCollaborator(id)}
                  onRemoveCollaborator={(id) => void handleRemoveCollaborator(id)}
                />
                {collabError && <p className="mt-1 text-xs text-red-600">{collabError}</p>}
              </div>
            )}
          </div>
        </ModalBody>
      </Modal>

      <ConflictModal
        open={activeConflict !== null}
        conflicts={activeConflict?.conflicts ?? []}
        pendingPatches={activeConflict?.pendingPatches ?? {}}
        onResolve={(picks) => void resolveConflict(picks)}
      />
    </>
  );
}
