import { fixupPluginRules } from "@eslint/compat";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import nextVitals from "eslint-config-next/core-web-vitals";
import prettier from "eslint-config-prettier";

// ESLint 10 compat for eslint-config-next's bundled plugins:
// eslint-plugin-react (and friends) still call context methods removed
// in ESLint 10 (getFilename et al.) and crash at rule-load time.
// fixupPluginRules is the ESLint team's official bridge for
// not-yet-migrated plugins. @typescript-eslint is deliberately left
// unwrapped — the root config registers the same plugin object via
// tseslint.configs.recommendedTypeChecked, and wrapping one but not
// the other gives the name two object identities, which ESLint 10
// rejects ("Cannot redefine plugin"). Drop this whole shim when
// eslint-config-next ships an ESLint-10-compatible plugin set.
const nextVitalsCompat = nextVitals.map((config) =>
  config.plugins
    ? {
        ...config,
        plugins: Object.fromEntries(
          Object.entries(config.plugins).map(([name, plugin]) =>
            name === "@typescript-eslint" ? [name, plugin] : [name, fixupPluginRules(plugin)],
          ),
        ),
      }
    : config,
);

const eslintConfig = defineConfig([
  // TypeScript type-aware rules for all TS/JS files
  // Includes: no-floating-promises, no-misused-promises, await-thenable, no-unused-vars, etc.
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // Next.js + React rules only for src/ and emails/ (React, hooks, a11y, Next.js specific)
  // Does NOT include typescript rules - we handle those above for all code
  {
    files: ["src/**/*.{ts,tsx,js,jsx}", "emails/**/*.{ts,tsx,js,jsx}"],
    extends: [...nextVitalsCompat],
  },

  // Prettier must come last to override formatting rules
  prettier,

  // Rule customizations
  {
    rules: {
      // Allow underscore-prefixed variables to be unused (common convention)
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },

  // Global ignores
  globalIgnores([
    // Build outputs
    ".next/**",
    "out/**",
    "build/**",
    "bin/**",
    "worker/dist/**",
    "server.js",
    // Generated files
    "generated/**",
    "next-env.d.ts",
    // Root config files (not in tsconfig)
    ".commitlintrc.js",
    "commitlint.title.js",
    "eslint.config.js",
    "postcss.config.js",
    "prisma.config.ts",
    "scripts/**",
    // Vendored/minified files
    "public/pdf.worker.min.mjs",
    "public/sw.js",
    "public/workbox-*.js",
  ]),
]);

export default eslintConfig;
