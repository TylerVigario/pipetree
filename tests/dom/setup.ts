/**
 * Global setup for the `dom` (React Testing Library) project.
 *
 *  - jest-dom matchers (`toBeInTheDocument`, `toHaveValue`, ...) on `expect`.
 *  - DOM teardown after every test (RTL leaks mounted trees otherwise).
 *  - A default no-network `fetch` so components that fetch on mount (the
 *    project-property cache, address autocomplete) resolve to an empty
 *    200 instead of hitting a real server. A test that needs specific
 *    data stubs `fetch` itself; this just keeps the default render quiet
 *    and deterministic.
 */

import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response("[]", { status: 200, headers: { "content-type": "application/json" } }),
      ),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
