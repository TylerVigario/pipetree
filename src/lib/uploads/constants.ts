/**
 * Upload constants shared between the page-side queue runner
 * (queue.ts) and the service worker's background chain step
 * (sw-chain.ts). Lives in its own module because sw-chain must not
 * import queue.ts (it would drag the page bundle — @sentry/nextjs,
 * black-box DOM shell — into the service worker build).
 */

/** Default chunk size client-side; the server may downgrade. 1 MB
 *  fits comfortably inside iOS's ~30s background grace on LTE. */
export const CLIENT_CHUNK_SIZE = 1 * 1024 * 1024;
