/**
 * Ambient types for the Background Fetch API.
 *
 * Shipped on Chromium-based browsers since 2018, but TypeScript's
 * `lib.dom.d.ts` doesn't include it (the spec is still
 * non-normative). Declare just the surface we use here so callers
 * don't have to scatter `as never` casts. Chromium's actual runtime
 * matches; iOS/Firefox treat `'backgroundFetch' in registration` as
 * false and the page falls through to the in-page chunk loop.
 *
 * See docs/platform/resumable-uploads.md "Background Fetch (Android
 * upgrade)".
 */

interface BackgroundFetchRecord {
  readonly request: Request;
  /** Resolves with the server's Response once available; rejects when
   *  the fetch never produced one (network error, abort). */
  readonly responseReady: Promise<Response>;
}

interface BackgroundFetchRegistration extends EventTarget {
  readonly id: string;
  readonly uploadTotal: number;
  readonly uploaded: number;
  readonly downloadTotal: number;
  readonly downloaded: number;
  readonly result: "" | "success" | "failure";
  readonly failureReason: string;
  readonly recordsAvailable: boolean;
  abort(): Promise<boolean>;
  match(request: RequestInfo): Promise<BackgroundFetchRecord | undefined>;
  matchAll(): Promise<BackgroundFetchRecord[]>;
  addEventListener(type: "progress", listener: () => void): void;
  removeEventListener(type: "progress", listener: () => void): void;
}

interface BackgroundFetchOptions {
  title?: string;
  icons?: { src: string; sizes?: string; type?: string }[];
  downloadTotal?: number;
}

interface BackgroundFetchManager {
  fetch(
    id: string,
    requests: Request[] | string[],
    options?: BackgroundFetchOptions,
  ): Promise<BackgroundFetchRegistration>;
  get(id: string): Promise<BackgroundFetchRegistration | undefined>;
  getIds(): Promise<string[]>;
}

interface ServiceWorkerRegistration {
  readonly backgroundFetch: BackgroundFetchManager;
}

interface BackgroundFetchEvent extends ExtendableEvent {
  readonly registration: BackgroundFetchRegistration;
}

interface ServiceWorkerGlobalScopeEventMap {
  backgroundfetchsuccess: BackgroundFetchEvent;
  backgroundfetchfail: BackgroundFetchEvent;
  backgroundfetchabort: BackgroundFetchEvent;
  backgroundfetchclick: BackgroundFetchEvent;
}
