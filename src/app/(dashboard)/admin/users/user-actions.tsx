"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { UserModal } from "./user-modal";

interface UserActionsProps {
  trucks: { id: number; name: string; friendlyName: string | null }[];
  isAdmin: boolean;
}

export function UserActions({ trucks, isAdmin }: UserActionsProps) {
  const [modalOpen, setModalOpen] = useState(false);

  if (!isAdmin) return null;

  return (
    <>
      <button
        onClick={() => setModalOpen(true)}
        className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] transition-colors min-h-11 sm:min-h-0"
        title="Add User"
      >
        <Plus className="w-5 h-5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">Add User</span>
      </button>

      <UserModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        trucks={trucks}
        isAdmin={isAdmin}
      />
    </>
  );
}
