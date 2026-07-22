import { describe, expect, it } from "vitest";
import { isRpmInvocationUrl } from "@/cli/shared/runtime-mode";

describe("isRpmInvocationUrl", () => {
  it("returns true for the canonical RPM bundle path", () => {
    expect(isRpmInvocationUrl("file:///usr/share/pipetree/bin/pipetree.js")).toBe(true);
  });

  it("returns true for any module nested under the RPM bundle prefix", () => {
    expect(isRpmInvocationUrl("file:///usr/share/pipetree/bin/some/nested/module.js")).toBe(true);
  });

  it("returns false for a dev source-tree path", () => {
    expect(isRpmInvocationUrl("file:///home/dev/src/pipetree/src/cli/index.ts")).toBe(false);
  });

  it("returns false when only the RPM's env template path is present (the old check)", () => {
    // /usr/lib/pipetree/default.env exists as a sibling path the old
    // `existsSync(RPM_TEMPLATE_PATH)` would match. The new
    // classifier checks the running script's location, not whether
    // the RPM is installed somewhere on the host.
    expect(isRpmInvocationUrl("file:///usr/lib/pipetree/default.env")).toBe(false);
  });

  it("returns false for an arbitrary system path that isn't /usr/share/pipetree", () => {
    expect(isRpmInvocationUrl("file:///usr/local/bin/pipetree")).toBe(false);
  });

  it("returns false for the empty string", () => {
    expect(isRpmInvocationUrl("")).toBe(false);
  });

  it("returns false for a path that contains but doesn't start with the prefix", () => {
    expect(isRpmInvocationUrl("file:///tmp/file:///usr/share/pipetree/foo.js")).toBe(false);
  });
});
