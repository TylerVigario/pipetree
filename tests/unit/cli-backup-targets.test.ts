import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveBackupFilePath, listBackups } from "@/cli/shared/backup-targets";

// Realistic epoch-ms base so utimes-set mtimes sort sanely.
const BASE = 1_700_000_000_000;

describe("resolveBackupFilePath", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-bt-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("auto-names inside an existing directory", () => {
    expect(resolveBackupFilePath(dir, "pipetree-X.db.dump")).toBe(
      path.join(dir, "pipetree-X.db.dump"),
    );
  });

  it("auto-names on a trailing separator even if the dir doesn't exist yet", () => {
    const target = path.join(dir, "nested") + path.sep;
    expect(resolveBackupFilePath(target, "pipetree-X.db.dump")).toBe(
      path.join(dir, "nested", "pipetree-X.db.dump"),
    );
  });

  it("uses a file path verbatim", () => {
    const file = path.join(dir, "explicit.db.dump");
    expect(resolveBackupFilePath(file, "pipetree-X.db.dump")).toBe(file);
  });
});

describe("listBackups", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-bl-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, mtimeMs: number): void {
    const p = path.join(dir, name);
    fs.writeFileSync(p, name);
    const sec = mtimeMs / 1000;
    fs.utimesSync(p, sec, sec);
  }

  it("returns matching files newest-first, ignoring non-matches", async () => {
    write("pipetree-2026-05-01T10-00-00Z.db.dump", BASE + 1000);
    write("pipetree-2026-05-03T10-00-00Z.db.dump", BASE + 3000);
    write("pipetree-2026-05-02T10-00-00Z.db.dump", BASE + 2000);
    write("pipetree-2026-05-02T10-00-00Z.data.tar.gz", BASE + 9000); // wrong suffix
    write("notes.txt", BASE + 9999); // wrong suffix

    const entries = await listBackups(dir, (n) => n.endsWith(".db.dump"));
    expect(entries.map((e) => e.name)).toEqual([
      "pipetree-2026-05-03T10-00-00Z.db.dump",
      "pipetree-2026-05-02T10-00-00Z.db.dump",
      "pipetree-2026-05-01T10-00-00Z.db.dump",
    ]);
    expect(entries[0].size).toBeGreaterThan(0);
  });

  it("surfaces RPM upgrade snapshots too (suffix match, not the canonical series pattern)", async () => {
    write("pipetree-2026-05-01T10-00-00Z.db.dump", BASE + 1000);
    write("pipetree-upgrade-from-2.97.0-2026-05-25T10-00-00Z.db.dump", BASE + 5000);

    const entries = await listBackups(dir, (n) => n.endsWith(".db.dump"));
    expect(entries.map((e) => e.name)).toEqual([
      "pipetree-upgrade-from-2.97.0-2026-05-25T10-00-00Z.db.dump",
      "pipetree-2026-05-01T10-00-00Z.db.dump",
    ]);
  });

  it("matches the sysconfig predicate without over-matching bare .env files", async () => {
    write("pipetree-sysconfig-2026-05-01T10-00-00Z.env", BASE + 1000);
    write(".env", BASE + 2000); // a stray env file should not match

    const entries = await listBackups(
      dir,
      (n) => n.startsWith("pipetree-sysconfig-") && n.endsWith(".env"),
    );
    expect(entries.map((e) => e.name)).toEqual(["pipetree-sysconfig-2026-05-01T10-00-00Z.env"]);
  });

  it("returns [] for a missing dir", async () => {
    expect(await listBackups(path.join(dir, "does-not-exist"), () => true)).toEqual([]);
  });
});
