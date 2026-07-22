/**
 * Unit tests for `classifyUploadFailure` — the status→action map that
 * decides whether a failed upload-API response retries (transient),
 * fails immediately (terminal), or parks for re-auth (auth).
 *
 * The auth row is the load-bearing one: 401 used to be terminal,
 * which burned uploads whose chunks were durable server-side whenever
 * the session cookie died mid-shift (iOS standalone PWAs evict
 * aggressively). 403 deliberately stays terminal — an authenticated
 * caller being refused won't change on re-auth.
 */

import { describe, expect, it } from "vitest";
import { classifyUploadFailure } from "@/lib/uploads/queue";

describe("classifyUploadFailure", () => {
  it("parks 401 (session expired — recoverable)", () => {
    expect(classifyUploadFailure(401)).toBe("auth");
  });

  it("keeps 403 terminal (authenticated but refused)", () => {
    expect(classifyUploadFailure(403)).toBe("terminal");
  });

  it("treats 5xx as transient", () => {
    expect(classifyUploadFailure(500)).toBe("transient");
    expect(classifyUploadFailure(502)).toBe("transient");
    expect(classifyUploadFailure(503)).toBe("transient");
  });

  it("treats 408 and 429 as transient", () => {
    // 408 also = a truncated/incomplete chunk body (mid-upload network reset)
    // — the chunk route returns it instead of a bare 400 so the client resends.
    expect(classifyUploadFailure(408)).toBe("transient");
    expect(classifyUploadFailure(429)).toBe("transient");
  });

  // 409 = "upload incomplete" — chunks still missing. The textbook 409: the
  // finalize request conflicts with the resource's current state and is
  // resolvable by re-uploading the missing chunks and re-completing. This is
  // the bug behind uploads dying at "stuck 0%" on a mid-upload network switch:
  // it used to read terminal and the client gave up on the "resume" response.
  // Each upload status now means ONE thing, so this is by status alone — no
  // ProblemDetails type needed.
  it("treats 409 (upload incomplete) as transient — resume the missing chunks", () => {
    expect(classifyUploadFailure(409)).toBe("transient");
  });

  it("treats the remaining 4xx as terminal", () => {
    expect(classifyUploadFailure(400)).toBe("terminal");
    // 404 = no session AND no idempotent attachment (truly not there).
    expect(classifyUploadFailure(404)).toBe("terminal");
    // 410 Gone = session expired / target gone — the upload is lost; fail and
    // keep the operator's file. /complete is idempotent now, so 410 no longer
    // doubles as the finalize-race "done" path (that returns 200 with the real
    // attachment), so it cleanly classifies terminal here.
    expect(classifyUploadFailure(410)).toBe("terminal");
    expect(classifyUploadFailure(422)).toBe("terminal");
  });

  it("treats sub-400 as transient (defensive — callers only pass !res.ok)", () => {
    expect(classifyUploadFailure(302)).toBe("transient");
  });
});
