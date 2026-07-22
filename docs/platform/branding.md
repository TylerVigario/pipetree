---
implementedBy:
  - src/lib/brand.ts
  - src/app/api/branding/logo/route.ts
  - src/app/manifest.ts
  - src/lib/runtime-config.ts
stability: current
---

# Branding

The codebase identity is `pipetree` (package, binary, repo, systemd units, file paths, dev/maintainer artifacts). The **brand the operator's users see** — manifest name, page titles, nav heading, email subjects, login page, chrome logo — is per-deployment configuration stored in the database. A different operator running the same RPM on a different host sets a different brand without touching the build.

This contract covers four operator-controlled surfaces:

- **`appName`** — full product name (browser title, login chrome, nav, emails, manifest `name`)
- **`appShortName`** — constrained-space variant (manifest `short_name`, iOS home-screen pin title, email subject `[xxx]` prefix). Falls back to `appName` when null.
- **`appOwner`** — entity providing the service (login subtitle / company byline). Null hides the subtitle DOM entirely.
- **`logoFile`** — basename under `STORAGE_PATH/branding/` for an operator-uploaded chrome logo. Null falls back to the bundled PWA icon.

`appName` / `appShortName` mirror the W3C Web App Manifest's `name` / `short_name` pair directly. `appOwner` and `logoFile` cover surfaces the manifest doesn't speak to.

## Storage

Singleton `Settings` row (id = 1, enforced by `CHECK (id = 1)` in the migration). Defined alongside cutoff times + future per-deployment knobs in `prisma/schema.prisma`:

```prisma
model Settings {
  id              Int      @id
  softCutoffTime  String   @default("15:30")
  hardCutoffTime  String   @default("19:30")
  appName         String   @default("Pipetree")
  appShortName    String?
  appOwner        String?
  logoFile        String?
  updatedAt       DateTime @updatedAt
}
```

DB-layer defaults apply at row creation. Nullable columns are real `string | null` — no empty-string sentinel translation layer.

## Read path: `src/lib/brand.ts`

```ts
import { getBrand } from "@/lib/brand";

// In a server component / route handler / server action:
const brand = await getBrand();
//   brand.appName        : string
//   brand.appShortName   : string  (falls back to appName when DB column is null)
//   brand.appOwner       : string | null
//   brand.logoFile       : string | null
//   brand.chromeLogoSrc  : string  ("/api/branding/logo" or "/branding/icon-192.png")
```

`getBrand()` does three things at once:

1. **`await connection()`** opts the calling route out of static prerender. Every chrome page that reads brand is automatically dynamic — no per-route `export const dynamic = "force-dynamic"` needed.
2. **`unstable_cache`** with tag `"brand"` + 60s revalidate. First page render hits Postgres; subsequent renders return the cached value until an admin write calls `revalidateTag("brand")` or the TTL expires.
3. **Null/fallback translation.** Empty `appShortName` in the DB → returns `appName` for that field. Empty `logoFile` → `chromeLogoSrc` resolves to the bundled icon URL.

For non-request contexts (CLI subcommands, scheduled email rendering — where `connection()` would throw "outside of a request"), use `readBrand()` instead. Same data, same cache, no prerender opt-out.

## Write path

Three entry points, all converge on `setBrand()` in `src/lib/brand.ts`:

| Surface | Path | Cache invalidation |
|---|---|---|
| Admin UI | `PATCH /api/settings` with brand fields in the body | Calls `invalidateBrandCache()` after write — chrome re-renders immediately |
| CLI | `sudo pipetree brand:set --owner="Acme Inspections" --app-name="Pipetree"` | No revalidate primitive available outside a request context. 60s cache TTL covers it. |
| Direct DB | `psql` UPDATE | Same — 60s cache TTL |

`setBrand()` takes a partial — pass `undefined` to leave a field alone, `null` to clear (where the column is nullable). `appName` is non-nullable; you can change it but you can't clear it.

## Consumers

| Surface | Source file | Field |
|---|---|---|
| PWA manifest `name` | `src/app/manifest.ts` | `appName` |
| PWA manifest `short_name` | `src/app/manifest.ts` | `appShortName` |
| Apple home-screen pin title | `src/app/layout.tsx` — `metadata.appleWebApp.title` | `appShortName` |
| Browser tab / OS window title | `src/app/layout.tsx` — `metadata.title` | `appName` |
| Login page brand title | `src/app/login/page.tsx` | `appName` |
| Login page subtitle / byline | `src/app/login/page.tsx` | `appOwner` (DOM conditionally rendered) |
| Chrome logo (login, forgot, invite, reset) | `src/app/{login,forgot,invite/[token],reset/[token]}/page.tsx` | `chromeLogoSrc` |
| Dashboard nav heading | `src/app/(dashboard)/nav.tsx` (prop from server parent) | `appName` |
| Dashboard nav logo image | `src/app/(dashboard)/nav.tsx` (prop) | `chromeLogoSrc` |
| Offline-page brand | `src/app/~offline/page.tsx` | `appName` |
| Email subject body text | `src/lib/email/mailer.ts` + `src/emails/*.tsx` (threaded as `appName` prop) | `appName` |
| Email subject `[xxx]` inbox-scan prefix | `src/lib/email/mailer.ts` (success/warning/late notifications) | `appShortName` |
| SMTP `From` display name | `src/lib/email/mailer.ts` | `appName` (override via `SMTP_FROM_NAME` env) |

## Chrome logo asset

`Settings.logoFile` holds a basename. Files live under `STORAGE_PATH/branding/` (pre-created by tmpfiles at the same perms as `STORAGE_PATH` itself). The public `/api/branding/logo` route reads `Settings.logoFile`, validates the resolved path stays under the branding subdir (defense in depth against a malicious DB row pointing at `../../../etc/shadow`), and serves the file with `Cache-Control: public, max-age=31536000, immutable`.

Bundled fallback: when `logoFile` is null, `chromeLogoSrc` resolves to `/branding/icon-192.png` (served from `public/branding/` by Next's static handler — no route handler needed). Every deploy renders something sensible even before an operator has uploaded a logo.

### Operator workflow

```bash
# Text fields via admin UI:
#   open /admin/settings, fill in the Brand section, Save.
#
# Or via CLI (headless):
sudo pipetree brand:set --owner="Acme Inspections"
sudo pipetree brand:set --app-name="Pipetree" --short-name="Pipe"
sudo pipetree brand:set --clear-owner   # remove the subtitle

# Custom chrome logo (until the upload admin UI ships, manual):
sudo install -m 0644 -o pipetree -g pipetree /path/to/logo.png \
    /var/lib/pipetree/storage/branding/logo.png
sudo pipetree brand:set --logo-file=logo.png

# Verify what's set:
sudo -u pipetree psql -c 'SELECT * FROM "Settings";'
```

Running service picks up changes within 60 seconds (the unstable_cache revalidate window). Admin-UI saves invalidate the cache for immediate effect.

## Out of scope (codebase identity, not brand)

These stay `pipetree` regardless of operator brand setting — they're dev/maintainer-facing:

- `package.json` `name` field
- `README.md`, `CHANGELOG.md`
- `docs/**` spec content (this file included)
- Source-code comments referencing the package
- `/usr/bin/pipetree` binary name
- systemd unit names (`pipetree.service`, `pipetree-migrate.service`, etc.)
- File paths (`/usr/share/pipetree/`, `/var/lib/pipetree/`, `/etc/sysconfig/pipetree`)
- Database name (operator-chosen via `DATABASE_URL`, conventionally still `pipetree`)
- RPM package name, repository identifier, GitHub repo name
- Sentry release identifier (`pipetree@${version}`)
- OpenAPI spec title (`Pipetree API` — developer-facing, not operator-facing)
- Commit messages, git tags, release notes

Two different audiences:

- **Codebase identity** (`pipetree`) is what developers, the package manager, sysadmins, and the Sentry dashboard see. Stable across deploys; never operator-configurable.
- **Brand** (`appName` / etc.) is what end-users see in the browser and in email. Operator-configurable per deployment.

Conflating them — e.g., letting an operator change `package.json#name` — breaks dnf, breaks Sentry release tracking, breaks the deploy contract. They are not the same axis.

## Pre-history (do not recreate)

Earlier shape (pre-v2.85): per-deployment branding lived in env vars (`APP_NAME` / `APP_SHORT_NAME` / `APP_OWNER` / `BRANDING_DIR`) read at module load in `src/lib/runtime-config.ts`, surfaced as `const` exports.

That contract failed in production. Next.js's App Router prerenders pages that have no dynamic data dependency at **build time**, not at process boot. The chrome routes (`/login`, `/forgot`, `/invite/[token]`, `/reset/[token]`, `/~offline`, `/manifest.webmanifest`) read the brand consts → static HTML gets generated during `next build` on the GitHub Actions runner → the runner has no operator branding env set, so the build-time fallbacks (`"Pipetree"`, `null`, `null`, `/branding/icon-192.png`) get baked into the prerendered HTML → the RPM ships those frozen values → the running operator sets `APP_OWNER` in `/etc/sysconfig/pipetree` and restarts, but the HTML on disk in `.next/server/app/login.html` doesn't re-render and the env var never reaches the user.

The fix is structural: brand data must be **request-time** so it can't be baked at build time. DB reads via `getBrand()` + `await connection()` are request-time by construction. Restoring an env-based contract is the wrong direction; any future "settings should be env-driven" argument needs to confront this prerender constraint first.
