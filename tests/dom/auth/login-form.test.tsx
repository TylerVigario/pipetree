/**
 * Login form behavior. The form calls `authClient.signIn.username` and
 * navigates via Next's `useRouter` on success; both modules are mocked
 * locally so the pre-network validation, the auth-call contract, and the
 * two failure surfaces (credential error vs network throw) are observable
 * without a real auth backend or router context.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const signInUsername =
  vi.fn<(...args: unknown[]) => Promise<{ error: { status?: number } | null }>>();
const routerPush = vi.fn();
const routerRefresh = vi.fn();

vi.mock("@/lib/auth/client", () => ({
  authClient: { signIn: { username: (...args: unknown[]) => signInUsername(...args) } },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
  useSearchParams: () => new URLSearchParams(""),
}));

import { LoginForm } from "@/app/login/login-form";

function fill(username: string, password: string) {
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
}

function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);
}

afterEach(() => {
  signInUsername.mockReset();
  routerPush.mockReset();
  routerRefresh.mockReset();
});

describe("LoginForm", () => {
  it("calls signIn with the entered credentials and navigates on success", async () => {
    signInUsername.mockResolvedValue({ error: null });
    renderWithProviders(<LoginForm />);

    fill("operator", "hunter2pass!");
    submitForm();
    await vi.waitFor(() => expect(signInUsername).toHaveBeenCalledTimes(1));

    expect(signInUsername).toHaveBeenCalledWith({ username: "operator", password: "hunter2pass!" });
    expect(routerPush).toHaveBeenCalledWith("/");
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("renders the generic invalid-credentials message on a credential error", async () => {
    signInUsername.mockResolvedValue({ error: { status: 401 } });
    renderWithProviders(<LoginForm />);

    fill("operator", "wrongpassword");
    submitForm();

    expect(await screen.findByText("Invalid username or password")).toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("surfaces a distinct rate-limit message on a 429", async () => {
    signInUsername.mockResolvedValue({ error: { status: 429 } });
    renderWithProviders(<LoginForm />);

    fill("operator", "hunter2pass!");
    submitForm();

    expect(
      await screen.findByText("Too many attempts. Try again in a few minutes."),
    ).toBeInTheDocument();
  });

  it("renders the connection-error message when the auth call throws", async () => {
    signInUsername.mockRejectedValue(new Error("Load failed"));
    renderWithProviders(<LoginForm />);

    fill("operator", "hunter2pass!");
    submitForm();

    expect(
      await screen.findByText("Couldn't reach the server. Check your connection and try again."),
    ).toBeInTheDocument();
  });

  it("disables the inputs and shows the pending label while the call is in flight", async () => {
    let resolve!: (v: { error: null }) => void;
    signInUsername.mockReturnValue(new Promise((r) => (resolve = r)));
    renderWithProviders(<LoginForm />);

    fill("operator", "hunter2pass!");
    submitForm();

    const button = await screen.findByRole("button", { name: "Signing in..." });
    expect(button).toBeDisabled();
    expect(screen.getByLabelText("Username")).toBeDisabled();
    expect(screen.getByLabelText("Password")).toBeDisabled();

    resolve({ error: null });
  });
});
