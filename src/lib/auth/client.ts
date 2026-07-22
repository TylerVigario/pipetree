/**
 * better-auth React client — used from client components for sign-in,
 * sign-out, and reactive session subscriptions (`useSession`). The
 * server-side counterpart is `./server.ts`; together they form the
 * session-strategy halves documented in the spec.
 *
 * Spec: docs/platform/auth.md § "Session strategy" (the better-auth
 * cookie + reactive session model used here).
 */

import { createAuthClient } from "better-auth/react";
import { usernameClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  plugins: [usernameClient()],
});

export const { signIn, signOut, useSession } = authClient;
