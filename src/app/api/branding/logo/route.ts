/**
 * Public logo serve. Renders the `logoFile` column of the singleton
 * Settings row from `STORAGE_PATH/branding/`. No auth — the chrome
 * logo appears on unauthenticated routes (login, forgot, invite,
 * reset) by design.
 *
 * Logo files are PNG, hash-named on upload. When an admin replaces
 * the logo, the prior file is deleted and the new file has a
 * different hash; chrome re-renders the <Image> with the same URL
 * (/api/branding/logo) but the underlying bytes are different,
 * forcing the browser to re-fetch.
 *
 * 404 paths:
 *   - Settings.logoFile is null → 404 (chrome should be reading
 *     getBrand().chromeLogoSrc which falls through to the bundled
 *     icon-192 URL, so this route never gets called in that case).
 *   - logoFile is set but the file on disk is missing → 404.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import prisma from "@/lib/db";
import { STORAGE_PATH } from "@/lib/settings";

const BRANDING_SUBDIR = "branding";

export async function GET() {
  const row = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { logoFile: true },
  });
  const logoFile = row?.logoFile;
  if (!logoFile) {
    return new NextResponse(null, { status: 404 });
  }

  // Defense in depth: even though the admin UI writes a hash-named
  // basename, validate that the resolved path stays under the
  // branding directory. Path-traversal via a malicious Setting row
  // would otherwise let an attacker who got DB write access serve
  // arbitrary host files through this endpoint.
  const brandingDir = path.join(STORAGE_PATH, BRANDING_SUBDIR);
  const resolved = path.resolve(brandingDir, logoFile);
  if (!resolved.startsWith(brandingDir + path.sep) && resolved !== brandingDir) {
    return new NextResponse(null, { status: 404 });
  }
  if (!existsSync(resolved)) {
    return new NextResponse(null, { status: 404 });
  }

  const bytes = await readFile(resolved);
  return new NextResponse(bytes, {
    headers: {
      "Content-Type": "image/png",
      // Immutable cache: hash-named files don't change in place.
      // When the operator uploads a new logo, the previous file is
      // deleted and the new one has a different hash; chrome
      // re-renders the <Image> with the same URL but the underlying
      // bytes are different. Browsers refresh because the ETag /
      // Last-Modified change anyway.
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
