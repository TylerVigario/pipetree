"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";

export interface OperatorOption {
  id: number;
  name: string;
}

interface OperatorsSelectorProps {
  operators: OperatorOption[];
  ownerId: number;
  collaboratorIds: number[];
  currentUserId?: number;
  /** PMs (and admins) can change the owner. Non-PMs cannot. */
  canPickOwner: boolean;
  /** Owner + PMs can add/remove anyone. Plain collaborators can
   *  still self-remove (the chip's X shows for them on their own
   *  row even when this is false). */
  canManageCollaborators: boolean;
  /** When true, all controls are read-only — used for locked /
   *  submitted submissions in the editor. */
  disabled?: boolean;
  /** Id with an in-flight mutation — that chip's controls go
   *  into a disabled/pending state until the mutation resolves. */
  pendingId?: number | null;
  onChangeOwner: (id: number) => void;
  onAddCollaborator: (id: number) => void;
  onRemoveCollaborator: (id: number) => void;
}

/**
 * Multi-operator selector — owner + collaborators in one chip
 * row. Owner is the first chip (filled, with an "owner" badge);
 * collaborators follow as bordered chips with X to remove. The
 * "+ Add operator" button at the end opens a custom dropdown
 * popover. PMs can click the owner chip to reassign ownership.
 *
 * Styled to match the rest of the form controls (rounded-md,
 * border-gray-300, text-sm) — no native <select> chrome, since
 * the chip layout makes the OS-drawn dropdown look out of place.
 */
export function OperatorsSelector({
  operators,
  ownerId,
  collaboratorIds,
  currentUserId,
  canPickOwner,
  canManageCollaborators,
  disabled,
  pendingId,
  onChangeOwner,
  onAddCollaborator,
  onRemoveCollaborator,
}: OperatorsSelectorProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  const ownerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (addRef.current && !addRef.current.contains(e.target as Node)) setAddOpen(false);
      if (ownerRef.current && !ownerRef.current.contains(e.target as Node)) setOwnerOpen(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  const nameById = new Map(operators.map((op) => [op.id, op.name]));
  const collabSet = new Set(collaboratorIds);
  const ownerName = nameById.get(ownerId) ?? "Owner";
  const addable = operators.filter((op) => op.id !== ownerId && !collabSet.has(op.id));

  const ownerInteractive = canPickOwner && !disabled;
  const showAdd = !disabled && canManageCollaborators && addable.length > 0;

  return (
    <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      {/* Owner chip */}
      <div ref={ownerRef} className="relative">
        <button
          type="button"
          onClick={ownerInteractive ? () => setOwnerOpen((o) => !o) : undefined}
          disabled={!ownerInteractive}
          className={`flex w-full min-h-11 items-center gap-2 rounded-md border border-[#1e3a5f] bg-[#1e3a5f] text-white text-sm font-medium px-3 py-2 sm:inline-flex sm:w-auto ${ownerInteractive ? "hover:bg-[#15293f]" : "cursor-default disabled:opacity-100"}`}
          aria-haspopup={ownerInteractive ? "listbox" : undefined}
          aria-expanded={ownerInteractive ? ownerOpen : undefined}
        >
          <span className="flex-1 text-left sm:flex-none">
            {ownerName}
            {currentUserId === ownerId ? " (myself)" : ""}
          </span>
          <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] uppercase tracking-wide">
            owner
          </span>
          {ownerInteractive && <ChevronDown className="h-3.5 w-3.5 opacity-80" />}
        </button>
        {ownerOpen && (
          <div
            role="listbox"
            aria-label="Set as owner"
            className="absolute z-20 mt-1 w-full overflow-auto rounded-md border border-gray-300 bg-white shadow-lg max-h-60 sm:w-auto sm:min-w-[220px]"
          >
            <div className="border-b border-gray-100 px-3 py-2 text-xs text-gray-500">
              Set as owner
            </div>
            {operators.map((op) => (
              <button
                key={op.id}
                type="button"
                role="option"
                aria-selected={op.id === ownerId}
                onClick={() => {
                  setOwnerOpen(false);
                  if (op.id !== ownerId) onChangeOwner(op.id);
                }}
                className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${op.id === ownerId ? "bg-blue-50 font-medium" : ""}`}
              >
                {op.name}
                {currentUserId === op.id ? " (myself)" : ""}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Collaborator chips */}
      {collaboratorIds.map((id) => {
        const name = nameById.get(id) ?? `User ${id}`;
        const removable = !disabled && (canManageCollaborators || id === currentUserId);
        return (
          <span
            key={id}
            className="flex w-full min-h-11 items-center gap-1.5 rounded-md border border-gray-300 bg-white text-gray-800 text-sm font-medium px-3 py-2 sm:inline-flex sm:w-auto"
          >
            <span className="flex-1 text-left sm:flex-none">
              {name}
              {currentUserId === id ? " (myself)" : ""}
            </span>
            {removable && (
              <button
                type="button"
                onClick={() => onRemoveCollaborator(id)}
                disabled={pendingId != null}
                className="-mr-1 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-red-600 disabled:opacity-50"
                aria-label={`Remove ${name}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </span>
        );
      })}

      {/* Add control */}
      {showAdd && (
        <div ref={addRef} className="relative">
          <button
            type="button"
            onClick={() => setAddOpen((o) => !o)}
            disabled={pendingId != null}
            className="flex w-full min-h-11 items-center gap-1.5 rounded-md border border-dashed border-gray-300 bg-white text-gray-700 text-sm font-medium px-3 py-2 hover:bg-gray-50 disabled:opacity-50 sm:inline-flex sm:w-auto"
            aria-haspopup="listbox"
            aria-expanded={addOpen}
          >
            <span className="flex-1 text-left sm:flex-none">+ Add operator</span>
            <ChevronDown className="h-3.5 w-3.5 opacity-80" />
          </button>
          {addOpen && (
            <div
              role="listbox"
              aria-label="Add operator"
              className="absolute z-20 mt-1 w-full overflow-auto rounded-md border border-gray-300 bg-white shadow-lg max-h-60 sm:w-auto sm:min-w-[220px]"
            >
              {addable.map((op) => (
                <button
                  key={op.id}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => {
                    setAddOpen(false);
                    onAddCollaborator(op.id);
                  }}
                  className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-100"
                >
                  {op.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
