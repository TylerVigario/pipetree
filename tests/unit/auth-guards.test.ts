import { describe, expect, it } from "vitest";
import type { ApiContext } from "@/lib/auth/api-auth";
import { canAccessSubmission, submissionAccessFilter } from "@/lib/auth/guards";

// Helpers for building ApiContext fixtures with minimum boilerplate.
// `role` is a free string in the type but PM-vs-not is what matters
// for the guards; the helpers just match the canonical role names.
function sessionCtx(
  userId: number,
  role: "operator" | "manager" | "admin" = "operator",
): ApiContext {
  return { userId, role, source: "session", tokenId: null };
}

function serviceTokenCtx(userId: number | null = null): ApiContext {
  return { userId, role: "service", source: "service_token", tokenId: 42 };
}

const OWNER = 100;
const COLLABORATOR_A = 200;
const COLLABORATOR_B = 201;
const STRANGER = 999;

const submissionWithCollaborators = {
  userId: OWNER,
  collaborators: [{ userId: COLLABORATOR_A }, { userId: COLLABORATOR_B }],
};

const submissionWithoutCollaborators = {
  userId: OWNER,
  collaborators: [],
};

describe("canAccessSubmission", () => {
  describe("session callers", () => {
    it("admits the owner", () => {
      expect(canAccessSubmission(sessionCtx(OWNER), submissionWithCollaborators)).toBe(true);
    });

    it("admits a registered collaborator", () => {
      expect(canAccessSubmission(sessionCtx(COLLABORATOR_A), submissionWithCollaborators)).toBe(
        true,
      );
      expect(canAccessSubmission(sessionCtx(COLLABORATOR_B), submissionWithCollaborators)).toBe(
        true,
      );
    });

    it("rejects a stranger (not owner, not collaborator, not PM)", () => {
      expect(canAccessSubmission(sessionCtx(STRANGER), submissionWithCollaborators)).toBe(false);
    });

    it("admits admin regardless of owner/collaborator status", () => {
      expect(canAccessSubmission(sessionCtx(STRANGER, "admin"), submissionWithCollaborators)).toBe(
        true,
      );
      expect(
        canAccessSubmission(sessionCtx(STRANGER, "admin"), submissionWithoutCollaborators),
      ).toBe(true);
    });

    it("admits manager regardless of owner/collaborator status", () => {
      expect(
        canAccessSubmission(sessionCtx(STRANGER, "manager"), submissionWithCollaborators),
      ).toBe(true);
    });

    it("rejects when collaborator list is empty and caller is not owner or PM", () => {
      expect(canAccessSubmission(sessionCtx(STRANGER), submissionWithoutCollaborators)).toBe(false);
    });
  });

  describe("service-token callers", () => {
    it("rejects when no operator is resolved (userId null)", () => {
      expect(canAccessSubmission(serviceTokenCtx(null), submissionWithCollaborators)).toBe(false);
    });

    it("admits a service token resolved to the owner", () => {
      expect(canAccessSubmission(serviceTokenCtx(OWNER), submissionWithCollaborators)).toBe(true);
    });

    it("admits a service token resolved to a collaborator", () => {
      expect(
        canAccessSubmission(serviceTokenCtx(COLLABORATOR_A), submissionWithCollaborators),
      ).toBe(true);
    });

    it("rejects a service token resolved to an unrelated operator", () => {
      expect(canAccessSubmission(serviceTokenCtx(STRANGER), submissionWithCollaborators)).toBe(
        false,
      );
    });
  });
});

describe("submissionAccessFilter", () => {
  it("returns empty filter for PM+ session — sees everything", () => {
    expect(submissionAccessFilter(sessionCtx(STRANGER, "admin"))).toEqual({});
    expect(submissionAccessFilter(sessionCtx(STRANGER, "manager"))).toEqual({});
  });

  it("returns OR filter for an operator session — owner or collaborator", () => {
    expect(submissionAccessFilter(sessionCtx(OWNER))).toEqual({
      OR: [{ userId: OWNER }, { collaborators: { some: { userId: OWNER } } }],
    });
  });

  it("returns impossible-match filter when ctx has no resolved userId", () => {
    expect(submissionAccessFilter(serviceTokenCtx(null))).toEqual({ id: -1 });
  });

  it("service-token with resolved operator gets the OR filter scoped to that operator", () => {
    expect(submissionAccessFilter(serviceTokenCtx(COLLABORATOR_A))).toEqual({
      OR: [{ userId: COLLABORATOR_A }, { collaborators: { some: { userId: COLLABORATOR_A } } }],
    });
  });
});
