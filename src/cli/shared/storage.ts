import path from "node:path";

export function requireStoragePath(): string {
  const p = process.env.STORAGE_PATH;
  if (!p) {
    process.stderr.write("STORAGE_PATH is not set. See .env.example.\n");
    process.exit(1);
  }
  if (!path.isAbsolute(p)) {
    process.stderr.write(
      `STORAGE_PATH must be an absolute path (got "${p}"). Relative paths depend on cwd.\n`,
    );
    process.exit(1);
  }
  return p;
}
