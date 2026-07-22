"use client";

import { useState } from "react";
import { Download } from "lucide-react";

interface ExportButtonProps {
  endpoint: string;
  filename?: string;
}

export default function ExportButton({ endpoint, filename = "export.zip" }: ExportButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleExport = async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(endpoint);

      if (!response.ok) {
        const errorData = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errorData.error ?? `Export failed with status ${response.status}`);
      }

      // Get filename from Content-Disposition header or use provided default
      const contentDisposition = response.headers.get("Content-Disposition");
      let downloadFilename = filename;
      if (contentDisposition) {
        const match = contentDisposition.match(/filename="?([^"]+)"?/);
        if (match) {
          downloadFilename = match[1];
        }
      }

      // Download the file
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = downloadFilename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      console.error("Export error:", err);
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex gap-2 items-center">
      {error && <span className="text-sm text-red-600 hidden sm:inline">{error}</span>}

      <button
        onClick={() => void handleExport()}
        disabled={loading}
        className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a] transition-colors disabled:opacity-50 disabled:cursor-not-allowed min-h-11 sm:min-h-0"
        title="Export ZIP"
      >
        <Download className="w-5 h-5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">{loading ? "Exporting..." : "Export ZIP"}</span>
      </button>
    </div>
  );
}
