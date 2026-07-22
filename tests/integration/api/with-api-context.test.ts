/**
 * The shared route wrapper (`withApiContext`) — proves the auth/policy gate
 * in isolation: 401 when unauthenticated, the policy's verdict otherwise,
 * and a clean { request, ctx, params } handed to the handler with ctx
 * resolved and params awaited. The individual routes' tests cover their
 * bodies; this covers the wrapper once.
 */

import { describe, expect, it } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { loginAs } from "../../helpers/auth";

type Wrapped = (
  req: NextRequest,
  segment: { params: Promise<{ id: string }> },
) => Promise<Response>;

function call(handler: Wrapped, cookie?: string, id = "7"): Promise<Response> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const req = new NextRequest(`http://localhost/x/${id}`, { headers });
  return handler(req, { params: Promise.resolve({ id }) });
}

describe("withApiContext — policies.pmOnly", () => {
  const pmEcho: Wrapped = withApiContext<{ id: string }>(policies.pmOnly, ({ ctx, params }) =>
    NextResponse.json({ source: ctx.source, id: params.id }),
  );

  it("rejects an unauthenticated request with 401", async () => {
    expect((await call(pmEcho)).status).toBe(401);
  });

  it("rejects a non-PM session (operator) with 403", async () => {
    const { cookie } = await loginAs("operator");
    expect((await call(pmEcho, cookie)).status).toBe(403);
  });

  it("passes a PM session through, with ctx resolved and params awaited", async () => {
    const { cookie } = await loginAs("manager");
    const res = await call(pmEcho, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; id: string };
    expect(body).toMatchObject({ source: "session", id: "7" });
  });
});

describe("withApiContext — policies.session", () => {
  const sessionEcho: Wrapped = withApiContext<{ id: string }>(policies.session, ({ ctx }) =>
    NextResponse.json({ source: ctx.source }),
  );

  it("allows a non-PM operator session (it isn't PM-gated)", async () => {
    const { cookie } = await loginAs("operator");
    expect((await call(sessionEcho, cookie)).status).toBe(200);
  });

  it("rejects an unauthenticated request with 401", async () => {
    expect((await call(sessionEcho)).status).toBe(401);
  });
});
