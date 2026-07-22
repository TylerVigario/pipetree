import { describe, expect, it } from "vitest";
import { parseKeepLast, pickDropSet, DEFAULT_KEEP_LAST } from "@/cli/shared/retention";

// Filename patterns used by the v2.98 three-section CLI. Each command
// scopes its retention sweep by the matching pattern; the patterns
// are deliberately distinct so the three operator-controlled series
// (db / data / sysconfig) and the RPM-lifecycle pre-upgrade dump
// series never cross-contaminate.
const DB_PATTERN = /^pipetree-\d{4}-\d{2}-\d{2}T[\d-]+Z?\.db\.dump$/;
const DATA_PATTERN = /^pipetree-\d{4}-\d{2}-\d{2}T[\d-]+Z?\.data\.tar\.gz$/;
const SYSCONFIG_PATTERN = /^pipetree-sysconfig-\d{4}-\d{2}-\d{2}T[\d-]+Z?\.env$/;

describe("parseKeepLast", () => {
  it("returns the default when undefined", () => {
    expect(parseKeepLast(undefined)).toBe(DEFAULT_KEEP_LAST);
  });

  it("returns the default for the empty string + whitespace-only", () => {
    expect(parseKeepLast("")).toBe(DEFAULT_KEEP_LAST);
    expect(parseKeepLast("   ")).toBe(DEFAULT_KEEP_LAST);
  });

  it("honors 0 verbatim (disables prune)", () => {
    expect(parseKeepLast("0")).toBe(0);
  });

  it("accepts positive integers", () => {
    expect(parseKeepLast("1")).toBe(1);
    expect(parseKeepLast("7")).toBe(7);
    expect(parseKeepLast("999")).toBe(999);
  });

  it("trims surrounding whitespace before parsing", () => {
    expect(parseKeepLast("  14  ")).toBe(14);
  });

  it("rejects trailing garbage (strict — parseInt would silently truncate)", () => {
    expect(parseKeepLast("7junk")).toBe(DEFAULT_KEEP_LAST);
    expect(parseKeepLast("7 ")).toBe(7); // trailing whitespace gets trimmed first
    expect(parseKeepLast("7.5")).toBe(DEFAULT_KEEP_LAST);
  });

  it("rejects negative + non-numeric", () => {
    expect(parseKeepLast("-1")).toBe(DEFAULT_KEEP_LAST);
    expect(parseKeepLast("abc")).toBe(DEFAULT_KEEP_LAST);
    expect(parseKeepLast("--7")).toBe(DEFAULT_KEEP_LAST);
  });
});

describe("pickDropSet", () => {
  it("returns empty when keepLast is 0 (retention disabled)", () => {
    const entries = [
      "pipetree-2026-05-01T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump",
    ];
    expect(pickDropSet(entries, DB_PATTERN, 0)).toEqual([]);
  });

  it("returns empty when there are fewer entries than keepLast", () => {
    const entries = [
      "pipetree-2026-05-01T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump",
      "pipetree-2026-05-03T10-00-00Z.db.dump",
    ];
    expect(pickDropSet(entries, DB_PATTERN, 7)).toEqual([]);
  });

  it("drops the oldest beyond keepLast (sorted by filename = chronological for ISO timestamps)", () => {
    const entries = [
      "pipetree-2026-05-05T10-00-00Z.db.dump",
      "pipetree-2026-05-01T10-00-00Z.db.dump", // oldest → drop
      "pipetree-2026-05-03T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump", // 2nd oldest → drop with keepLast=2
      "pipetree-2026-05-04T10-00-00Z.db.dump",
    ];
    expect(pickDropSet(entries, DB_PATTERN, 2)).toEqual([
      "pipetree-2026-05-01T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump",
      "pipetree-2026-05-03T10-00-00Z.db.dump",
    ]);
  });

  it("ignores arbitrary operator-named files that don't match the canonical shape", () => {
    const entries = [
      "pipetree-2026-05-01T10-00-00Z.db.dump",
      "manual-backup.db.dump",
      "operator-typed-name.db.dump",
      "pipetree-2026-05-02T10-00-00Z-evil.txt", // has timestamp inside, but anchored pattern still rejects
      "pipetree-2026-05-02T10-00-00Z.db.dump",
    ];
    expect(pickDropSet(entries, DB_PATTERN, 1)).toEqual(["pipetree-2026-05-01T10-00-00Z.db.dump"]);
  });

  it("doesn't cross-contaminate the three operator-controlled series", () => {
    // All three command series can co-exist in the same dir under
    // $BACKUP_PATH. Each pattern matches only its own — pruning the
    // db series leaves data and sysconfig alone, and so on.
    const entries = [
      "pipetree-2026-05-01T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump",
      "pipetree-2026-05-01T10-00-00Z.data.tar.gz",
      "pipetree-2026-05-02T10-00-00Z.data.tar.gz",
      "pipetree-sysconfig-2026-05-01T10-00-00Z.env",
      "pipetree-sysconfig-2026-05-02T10-00-00Z.env",
    ];
    expect(pickDropSet(entries, DB_PATTERN, 1)).toEqual(["pipetree-2026-05-01T10-00-00Z.db.dump"]);
    expect(pickDropSet(entries, DATA_PATTERN, 1)).toEqual([
      "pipetree-2026-05-01T10-00-00Z.data.tar.gz",
    ]);
    expect(pickDropSet(entries, SYSCONFIG_PATTERN, 1)).toEqual([
      "pipetree-sysconfig-2026-05-01T10-00-00Z.env",
    ]);
  });

  it("excludes RPM-lifecycle pre-upgrade dumps from the operator backup:db sweep", () => {
    // The %pre scriptlet writes `pipetree-upgrade-from-<ver>-<ISO>.db.dump`
    // alongside operator dumps. The distinct `upgrade-from-` prefix is
    // load-bearing — the operator series' anchored pattern MUST NOT
    // match these so the RPM's safety-net snapshots aren't pruned by
    // the operator's BACKUP_KEEP_LAST. The %pre scriptlet has its own
    // hardcoded keep-last-5 for that series.
    const entries = [
      "pipetree-2026-05-01T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump",
      "pipetree-upgrade-from-2.97.0-2026-05-25T10-00-00Z.db.dump",
      "pipetree-upgrade-from-2.98.0-2026-05-26T10-00-00Z.db.dump",
    ];
    expect(pickDropSet(entries, DB_PATTERN, 1)).toEqual(["pipetree-2026-05-01T10-00-00Z.db.dump"]);
  });

  it("doesn't touch nested paths — caller scans only the top-level dir", () => {
    // The retention sweep runs on entries from fs.readdir on a single
    // dir, so no path-component-containing names should appear. Verify
    // the pattern is anchored hard enough that even if such names sneak
    // in (e.g. via test-stub or symlink resolution quirks), they don't
    // match.
    const entries = [
      "pipetree-2026-05-01T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump",
      "subdir/pipetree-2026-05-01T10-00-00Z.db.dump",
    ];
    expect(pickDropSet(entries, DB_PATTERN, 1)).toEqual(["pipetree-2026-05-01T10-00-00Z.db.dump"]);
  });
});
