/**
 * Unit tests for `loadSessionForCtx` — the auth gate on every
 * session-scoped upload route (probe, chunk PUT, complete, DELETE).
 *
 * Regression coverage for the collaborator-rejected bug: collaborators were
 * added to `canAccessSubmission`, but the upload
 * session helpers kept calling the older `canAccessOwn` (owner-or-PM+
 * only). A collaborator could pass `/init` and then get 403 on probe,
 * surfacing as "probe failed (403)" in the upload queue.
 *
 * Mocks `@/lib/db` so the test exercises the auth helper choice
 * + the query include shape without standing up Postgres.
 */

import { vi, describe, expect, it, beforeEach } from "vitest";
import type { ApiContext } from "@/lib/auth/api-auth";

const findUnique = vi.fn();

vi.mock("@/lib/db", () => ({
  default: {
    uploadSession: {
      get findUnique() {
        return findUnique;
      },
    },
  },
}));

import { loadSessionForCtx } from "@/lib/uploads/session";

const OWNER = 100;
const COLLABORATOR = 200;
const STRANGER = 999;
const PM = 50;

function sessionCtx(
  userId: number,
  role: "operator" | "manager" | "admin" = "operator",
): ApiContext {
  return { userId, role, source: "session", tokenId: null };
}

function fakeSession(overrides: { ownerId: number; collaboratorIds?: number[] }) {
  return {
    uploadId: "u_test",
    submissionId: 1,
    expiresAt: new Date(Date.now() + 60_000),
    submission: {
      userId: overrides.ownerId,
      collaborators: (overrides.collaboratorIds ?? []).map((userId) => ({ userId })),
    },
  };
}

describe("loadSessionForCtx", () => {
  beforeEach(() => {
    findUnique.mockReset();
  });

  it("admits the submission owner", async () => {
    findUnique.mockResolvedValue(fakeSession({ ownerId: OWNER }));
    const result = await loadSessionForCtx(sessionCtx(OWNER), "u_test");
    expect(result.kind).toBe("ok");
  });

  it("admits a registered collaborator (regression)", async () => {
    findUnique.mockResolvedValue(fakeSession({ ownerId: OWNER, collaboratorIds: [COLLABORATOR] }));
    const result = await loadSessionForCtx(sessionCtx(COLLABORATOR), "u_test");
    expect(result.kind).toBe("ok");
  });

  it("admits PM+ (admin / manager) regardless of ownership", async () => {
    findUnique.mockResolvedValue(fakeSession({ ownerId: OWNER }));
    expect((await loadSessionForCtx(sessionCtx(PM, "admin"), "u_test")).kind).toBe("ok");
    expect((await loadSessionForCtx(sessionCtx(PM, "manager"), "u_test")).kind).toBe("ok");
  });

  it("rejects a stranger (not owner, not collaborator, not PM+)", async () => {
    findUnique.mockResolvedValue(fakeSession({ ownerId: OWNER, collaboratorIds: [COLLABORATOR] }));
    const result = await loadSessionForCtx(sessionCtx(STRANGER), "u_test");
    expect(result.kind).toBe("forbidden");
  });

  it("returns not_found when the session row is missing", async () => {
    findUnique.mockResolvedValue(null);
    const result = await loadSessionForCtx(sessionCtx(OWNER), "u_test");
    expect(result.kind).toBe("not_found");
  });

  it("queries the collaborators relation on the submission include", async () => {
    findUnique.mockResolvedValue(fakeSession({ ownerId: OWNER }));
    await loadSessionForCtx(sessionCtx(OWNER), "u_test");
    expect(findUnique).toHaveBeenCalledWith({
      where: { uploadId: "u_test" },
      include: {
        submission: {
          select: {
            userId: true,
            collaborators: { select: { userId: true } },
          },
        },
      },
    });
  });
});
