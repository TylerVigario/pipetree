// Eruda plugins ship without .d.ts. They're only loaded behind the
// ?debug=1 flag in src/components/debug-console.tsx and passed to
// `eruda.add()` as opaque values, so a minimal ambient module
// declaration is enough — we don't need to model the plugin shape.

declare module "eruda-orientation" {
  const plugin: unknown;
  export default plugin;
}
