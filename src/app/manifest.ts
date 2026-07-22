import type { MetadataRoute } from "next";
import { getBrand } from "@/lib/brand";

/**
 * PWA manifest served at /manifest.webmanifest by the App Router.
 *
 * Why a route, not /public/manifest.json: brand fields (`name`,
 * `short_name`, `description`) are per-deployment DB-backed config
 * (see docs/platform/branding.md), so the manifest can't be static.
 * Each request hits getBrand() which is unstable_cache-backed —
 * sub-ms after the first request, negligible against the
 * once-per-install browser cache for manifest fetches.
 *
 * `description`, `theme_color`, `background_color`, `display`, `id`,
 * `categories`, `lang`, `dir`, `launch_handler`, `scope`, and the
 * icon set are app-design constants. If an operator argues otherwise
 * for any of them, that's a separate spec discussion — not currently
 * configurable.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const brand = await getBrand();
  return {
    name: brand.appName,
    short_name: brand.appShortName,
    description: `${brand.appName} field operations platform`,
    id: "pipetree",
    lang: "en-US",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    launch_handler: {
      client_mode: "navigate-existing",
    },
    background_color: "#ffffff",
    theme_color: "#1e3a5f",
    categories: ["business", "productivity"],
    // Two entries per maskable size (one purpose: "any", one
    // purpose: "maskable"). The legacy "any maskable" combined form
    // is deprecated in the W3C spec and Next's MetadataRoute.Manifest
    // type rejects it. Splitting tells PWA-aware browsers exactly
    // which icon to use in each context.
    icons: [
      {
        src: "/branding/favicon-16x16.png",
        sizes: "16x16",
        type: "image/png",
      },
      {
        src: "/branding/favicon-32x32.png",
        sizes: "32x32",
        type: "image/png",
      },
      { src: "/branding/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/branding/icon-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/branding/icon-384.png", sizes: "384x384", type: "image/png", purpose: "any" },
      { src: "/branding/icon-384.png", sizes: "384x384", type: "image/png", purpose: "maskable" },
      { src: "/branding/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/branding/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
