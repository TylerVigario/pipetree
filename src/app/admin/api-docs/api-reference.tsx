"use client";

import { useMemo } from "react";
import { ApiReferenceReact } from "@scalar/api-reference-react";
import "@scalar/api-reference-react/style.css";

export function ApiReference({ spec }: { spec: string }) {
  const parsed = useMemo(() => JSON.parse(spec) as Record<string, unknown>, [spec]);

  return (
    <ApiReferenceReact
      configuration={{
        content: parsed,
        documentDownloadType: "none",
        withDefaultFonts: false,
        defaultHttpClient: { targetKey: "js", clientKey: "fetch" },
        authentication: {
          preferredSecurityScheme: "session",
        },
        agent: { disabled: true },
      }}
    />
  );
}
