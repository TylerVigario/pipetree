"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Unlock } from "lucide-react";

interface LockButtonProps {
  submissionId: number;
  locked: boolean;
}

export function LockButton({ submissionId, locked: initialLocked }: LockButtonProps) {
  const router = useRouter();
  const [locked, setLocked] = useState(initialLocked);
  const [loading, setLoading] = useState(false);

  const handleToggle = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/${locked ? "unlock" : "lock"}`, {
        method: "POST",
      });
      if (res.ok) {
        setLocked(!locked);
        router.refresh();
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      onClick={() => void handleToggle()}
      disabled={loading}
      className={`inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 rounded-md transition-colors min-h-11 sm:min-h-0 border ${
        locked
          ? "border-amber-300 bg-amber-50 text-amber-600 hover:bg-amber-100"
          : "border-gray-300 text-gray-400 hover:bg-gray-50"
      }`}
      title={locked ? "Locked — click to unlock" : "Unlocked — click to lock"}
    >
      {locked ? (
        <Lock className="w-5 h-5 sm:w-4 sm:h-4" />
      ) : (
        <Unlock className="w-5 h-5 sm:w-4 sm:h-4" />
      )}
      <span className="hidden sm:inline">{locked ? "Locked" : "Unlocked"}</span>
    </button>
  );
}
