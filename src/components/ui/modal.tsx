"use client";

import { useEffect, useCallback, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}

export function Modal({ open, onClose, children, className }: ModalProps) {
  // Handle Escape key
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    },
    [onClose],
  );

  useEffect(() => {
    if (open) {
      document.addEventListener("keydown", handleKeyDown);
      // Prevent body scroll when modal is open
      document.body.style.overflow = "hidden";
    }
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [open, handleKeyDown]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      {/* Modal container */}
      <div className="flex min-h-full items-center justify-center p-4">
        <div
          className={cn("relative bg-white rounded-lg shadow-xl max-w-md w-full p-6", className)}
          role="dialog"
          aria-modal="true"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

interface ModalHeaderProps {
  children: ReactNode;
  className?: string;
}

export function ModalHeader({ children, className }: ModalHeaderProps) {
  return <h3 className={cn("text-lg font-semibold text-gray-900 mb-4", className)}>{children}</h3>;
}

interface ModalBodyProps {
  children: ReactNode;
  className?: string;
}

export function ModalBody({ children, className }: ModalBodyProps) {
  return <div className={cn("space-y-4", className)}>{children}</div>;
}

interface ModalFooterProps {
  children: ReactNode;
  className?: string;
}

export function ModalFooter({ children, className }: ModalFooterProps) {
  return <div className={cn("flex gap-2 mt-6", className)}>{children}</div>;
}

interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "warning" | "default";
  loading?: boolean;
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "default",
  loading = false,
}: ConfirmModalProps) {
  const confirmButtonStyles = {
    danger: "bg-red-600 hover:bg-red-700 active:bg-red-800 text-white",
    warning: "bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white",
    default: "bg-[#1e3a5f] hover:bg-[#2d5a8a] active:bg-[#0f2540] text-white",
  };

  return (
    <Modal open={open} onClose={onClose} className="max-w-sm">
      <ModalHeader>{title}</ModalHeader>
      <ModalBody>
        <p className="text-sm text-gray-600 whitespace-pre-line">{message}</p>
      </ModalBody>
      <ModalFooter className="flex-col-reverse sm:flex-row">
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          className="w-full sm:w-auto px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 active:bg-gray-100 disabled:opacity-50 transition-colors"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={loading}
          className={cn(
            "w-full sm:w-auto px-4 py-2 text-sm font-medium rounded-md disabled:opacity-50 transition-colors",
            confirmButtonStyles[variant],
          )}
        >
          {loading ? "Please wait..." : confirmLabel}
        </button>
      </ModalFooter>
    </Modal>
  );
}
