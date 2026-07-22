/**
 * Minimal User-Agent parsing. Produces a short human label like
 * "Chrome on Windows" or "Safari on iPhone" for display in the
 * active-sessions list. Not a full UA parser — the goal is a
 * glance-value label that helps a user recognize which browser
 * + device a row refers to, not comprehensive device analytics.
 *
 * Spec: docs/platform/auth.md § "Active sessions visible to the user"
 * (the per-session metadata shown on the user's profile page — device
 * label, last-seen time, "current device" marker, revoke action — that
 * this label feeds).
 *
 * Kept inline instead of pulling in `ua-parser-js` (34kb) because
 * this surface is a single label on one profile page — the
 * dependency cost would dwarf the value.
 *
 * Returns "Unknown device" if the UA is empty or doesn't match any
 * known browser/os pair — that's fine as a fallback, since the row
 * also carries a "current device" indicator and a last-seen
 * timestamp that give the user enough to identify it.
 */

interface UaComponents {
  browser: string | null;
  os: string | null;
}

function detectBrowser(ua: string): string | null {
  // Order matters: Edge before Chrome (Edge UA contains "Chrome/"),
  // Chrome before Safari (iOS Chrome UA contains "Safari/"),
  // Firefox before everything else since its UA is unambiguous.
  if (/Edg\//.test(ua)) return "Edge";
  if (/OPR\/|Opera\//.test(ua)) return "Opera";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return null;
}

function detectOs(ua: string): string | null {
  // iOS/iPadOS first — iPhone and iPad have "Mac OS X" in their UA,
  // so the Mac branch below would match them otherwise.
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Windows NT/.test(ua)) return "Windows";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return null;
}

function parseUa(ua: string | null | undefined): UaComponents {
  if (!ua) return { browser: null, os: null };
  return { browser: detectBrowser(ua), os: detectOs(ua) };
}

export function describeUserAgent(ua: string | null | undefined): string {
  const { browser, os } = parseUa(ua);
  if (browser && os) return `${browser} on ${os}`;
  if (browser) return browser;
  if (os) return os;
  return "Unknown device";
}
