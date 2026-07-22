"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive } from "lucide-react";
import { ConfirmModal } from "@/components/ui/modal";

interface ArchiveButtonProps {
  submissionId: number;
  archived: boolean;
}

export function ArchiveButton({ submissionId, archived: initialArchived }: ArchiveButtonProps) {
  const router = useRouter();
  const [archived, setArchived] = useState(initialArchived);
  const [loading, setLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleToggle = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/submissions/${submissionId}/${archived ? "unarchive" : "archive"}`,
        { method: "POST" },
      );
      if (res.ok) {
        setArchived(!archived);
        router.refresh();
      }
    } finally {
      setLoading(false);
      setConfirmOpen(false);
    }
  };

  if (archived) {
    return (
      <button
        onClick={() => void handleToggle()}
        disabled={loading}
        className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 rounded-md transition-colors min-h-11 sm:min-h-0 border border-gray-300 text-gray-400 hover:bg-gray-50"
        title="Archived — click to restore"
      >
        <Archive className="w-5 h-5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">{loading ? "Restoring..." : "Restore"}</span>
      </button>
    );
  }

  return (
    <>
      <button
        onClick={() => setConfirmOpen(true)}
        disabled={loading}
        className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 rounded-md transition-colors min-h-11 sm:min-h-0 border border-gray-300 text-gray-400 hover:bg-gray-50 hover:text-gray-700"
        title="Archive this draft"
      >
        <Archive className="w-5 h-5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">{loading ? "Archiving..." : "Archive"}</span>
      </button>

      <ConfirmModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void handleToggle()}
        title="Archive this draft?"
        message="Archived submissions can be restored later."
        confirmLabel="Archive"
      />
    </>
  );
}
