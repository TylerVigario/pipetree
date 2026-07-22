/**
 * profile + settings response contracts. Both GET + PUT run through
 * respond() with one schema per resource (PUT re-reads the same select/row),
 * so these GET tests exercise the schemas; PUT is the same shape + would
 * mutate the shared Settings singleton / memoized users, so it's left to the
 * compile-time SameShape proof. The profile shape is curated (own notify
 * prefs, no account-status columns).
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { loginAs } from "../../helpers/auth";
import { GET as settingsGet } from "@/app/api/settings/route";
import { GET as profileGet } from "@/app/api/profile/route";

function get(url: string, cookie: string): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    headers: { "x-request-id": "req_test0000000000000000000000", cookie },
  });
}

describe("profile + settings response contracts", () => {
  it("GET /api/settings returns the full Settings singleton", async () => {
    const { cookie } = await loginAs("admin");
    const res = await settingsGet(get("/api/settings", cookie), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const b = (await res.json()) as Record<string, unknown>;
    expect(typeof b.appName).toBe("string");
    expect(typeof b.softCutoffTime).toBe("string");
    expect(typeof b.hardCutoffTime).toBe("string");
    expect(b.updatedAt).toBeTruthy();
  });

  it("GET /api/profile returns the curated profile — no account-status leak", async () => {
    const { cookie } = await loginAs("manager");
    const res = await profileGet(get("/api/profile", cookie), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const b = (await res.json()) as Record<string, unknown>;
    expect(b.username).toBeTruthy();
    expect(typeof b.notifyReminders).toBe("boolean");
    expect(typeof b.notifyNewSubmissions).toBe("boolean");
    // Own-preferences view — account-status / auth-plugin columns stay off the wire.
    for (const k of ["active", "onboardedAt", "createdAt", "banned", "emailVerified"]) {
      expect(b[k]).toBeUndefined();
    }
  });
});
