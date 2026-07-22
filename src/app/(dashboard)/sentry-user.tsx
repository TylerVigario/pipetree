"use client";

/**
 * Sentry user identification for the dashboard subtree. Mounted once
 * at the top of the (dashboard) layout — server resolves the user via
 * `requireSessionUser`, passes the id+role here, and we attach them
 * to the Sentry scope so client-side errors carry operator context.
 *
 * Internal id only — no name, email, or other PII. Cleared on
 * unmount so a logout-without-reload doesn't leak the previous
 * operator's id onto subsequent anonymous events.
 */

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

export function SentryUser({ id, role }: { id: number; role: string }) {
  useEffect(() => {
    Sentry.setUser({ id: String(id) });
    Sentry.setTag("auth.role", role);
    return () => {
      Sentry.setUser(null);
    };
  }, [id, role]);
  return null;
}
