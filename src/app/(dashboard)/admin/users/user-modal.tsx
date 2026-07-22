"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { isOperatorRole, isPmPlusRole } from "@/lib/auth/guards";
import { useRouter } from "next/navigation";
import { Check, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/modal";
import { UserRole } from "@/types/api";
import { computeInitials } from "@/lib/name-utils";
import { isValidEmail } from "@/lib/validation";

// Cached fetch results — null = unknown / cleared, true = available,
// false = taken. The "checking" UI state derives from "field is valid
// AND result is null" (see availability useMemo below).
type ResultsState = {
  username: boolean | null;
  email: boolean | null;
  initials: boolean | null;
};

const emptyResults: ResultsState = {
  username: null,
  email: null,
  initials: null,
};

function isProbablyEmail(value: string): boolean {
  const at = value.indexOf("@");
  return at > 0 && at < value.length - 1;
}

function AvailabilityIndicator({ state }: { state: boolean | null | "checking" }) {
  if (state === null) return null;
  if (state === "checking") return <Loader2 className="w-4 h-4 text-gray-400 animate-spin" />;
  if (state === true) return <Check className="w-4 h-4 text-green-600" />;
  return <X className="w-4 h-4 text-red-600" />;
}

function FieldError({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 text-xs text-red-600">{children}</p>;
}

interface UserModalProps {
  open: boolean;
  onClose: () => void;
  trucks: { id: number; name: string; friendlyName: string | null }[];
  isAdmin: boolean;
}

const ROLES: { value: UserRole; label: string }[] = [
  { value: UserRole.admin, label: "Admin" },
  { value: UserRole.manager, label: "Manager" },
  { value: UserRole.operator, label: "Operator" },
];

type FormValues = {
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  role: UserRole;
  initials: string;
  truckId: number | null;
  notifyNewSubmissions: boolean;
};

const initialFormValues: FormValues = {
  username: "",
  firstName: "",
  lastName: "",
  email: "",
  role: UserRole.operator,
  initials: "",
  truckId: null,
  notifyNewSubmissions: true,
};

export function UserModal({ open, onClose, trucks, isAdmin }: UserModalProps) {
  // `Modal` unmounts its children while closed, so `UserModalForm` mounts
  // fresh on every open — react-hook-form (seeded from initialFormValues)
  // and the error / availability UI state all start clean each time, with
  // no manual reset.
  return (
    <Modal open={open} onClose={onClose} className="max-w-lg">
      <UserModalForm onClose={onClose} trucks={trucks} isAdmin={isAdmin} />
    </Modal>
  );
}

function UserModalForm({ onClose, trucks, isAdmin }: Omit<UserModalProps, "open">) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { isSubmitting },
  } = useForm<FormValues>({ defaultValues: initialFormValues });

  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ResultsState>(emptyResults);
  const [initialsManuallyEdited, setInitialsManuallyEdited] = useState(false);

  const availabilityAbortRef = useRef<AbortController | null>(null);

  // Watched field values drive the availability machinery, the auto-initials
  // derivation, and the role-conditional sections below.
  const usernameValue = useWatch({ control, name: "username" });
  const emailValue = useWatch({ control, name: "email" });
  const initialsValue = useWatch({ control, name: "initials" });
  const firstNameValue = useWatch({ control, name: "firstName" });
  const lastNameValue = useWatch({ control, name: "lastName" });
  const roleValue = useWatch({ control, name: "role" });

  // Clear a stale availability result for a checkable field that just
  // changed, so the indicator flips back to "checking" immediately.
  const clearResult = (key: keyof ResultsState) => setResults((prev) => ({ ...prev, [key]: null }));

  const emailFormatError = isProbablyEmail(emailValue) && !isValidEmail(emailValue);

  // Derived availability — "checking" means "field is valid AND no cached
  // result yet" (debounce in flight or fetch not returned). Field-change
  // handlers clear stale results synchronously so the UI flips back to
  // "checking" the moment a value changes, without any setState-in-effect.
  type FieldState = boolean | null | "checking";
  const availability: { username: FieldState; email: FieldState; initials: FieldState } = useMemo(
    () => ({
      username:
        usernameValue.length >= 3 && results.username === null
          ? ("checking" as const)
          : results.username,
      email:
        isValidEmail(emailValue) && results.email === null ? ("checking" as const) : results.email,
      initials:
        initialsValue.length >= 2 && results.initials === null
          ? ("checking" as const)
          : results.initials,
    }),
    [usernameValue, emailValue, initialsValue, results],
  );

  useEffect(() => {
    const toCheck: Partial<Record<"username" | "email" | "initials", string>> = {};
    if (usernameValue.length >= 3 && results.username === null) toCheck.username = usernameValue;
    if (isValidEmail(emailValue) && results.email === null) toCheck.email = emailValue;
    if (initialsValue.length >= 2 && results.initials === null) toCheck.initials = initialsValue;

    if (Object.keys(toCheck).length === 0) return;

    const timer = setTimeout(() => {
      availabilityAbortRef.current?.abort();
      const controller = new AbortController();
      availabilityAbortRef.current = controller;

      const params = new URLSearchParams();
      if (toCheck.username) params.set("username", toCheck.username);
      if (toCheck.email) params.set("email", toCheck.email);
      if (toCheck.initials) params.set("initials", toCheck.initials);

      fetch(`/api/users/check-availability?${params.toString()}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error("check failed"))))
        .then((data: Record<string, { available: boolean }>) => {
          setResults((prev) => ({
            username: "username" in data ? data.username.available : prev.username,
            email: "email" in data ? data.email.available : prev.email,
            initials: "initials" in data ? data.initials.available : prev.initials,
          }));
        })
        .catch((err) => {
          if (err instanceof Error && err.name === "AbortError") return;
          setResults(emptyResults);
        });
    }, 400);

    return () => clearTimeout(timer);
  }, [usernameValue, emailValue, initialsValue, results]);

  const hasKnownCollision =
    availability.username === false ||
    availability.email === false ||
    availability.initials === false ||
    emailFormatError;

  const emailIndicatorState: boolean | null | "checking" = emailFormatError
    ? false
    : availability.email;

  const handleClose = () => {
    setError(null);
    onClose();
  };

  const onValid = async (data: FormValues) => {
    setError(null);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const body = (await res.json()) as { detail?: string };
        throw new Error(body.detail ?? "Failed to create user");
      }
      handleClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  };

  const showNotifications = isPmPlusRole(roleValue);

  // Compose RHF's field registrations with the side effects each input
  // owns (availability-cache clears, the auto-initials derivation, the
  // manual-edit latch, the role-dependent resets).
  const usernameField = register("username");
  const emailField = register("email");
  const initialsField = register("initials");
  const firstNameField = register("firstName");
  const lastNameField = register("lastName");
  const roleField = register("role");

  return (
    <form onSubmit={(e) => void handleSubmit(onValid)(e)}>
      <ModalHeader>Add New User</ModalHeader>

      {error && (
        <div className="mb-4 p-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      )}

      <ModalBody className="space-y-4">
        {/* Username */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Username <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              type="text"
              {...usernameField}
              onChange={(e) => {
                void usernameField.onChange(e);
                clearResult("username");
              }}
              required
              className="w-full px-3 py-2 pr-9 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
              placeholder="jsmith"
            />
            <div className="absolute inset-y-0 right-3 flex items-center">
              <AvailabilityIndicator state={availability.username} />
            </div>
          </div>
          {availability.username === false ? (
            <FieldError>That username is already taken.</FieldError>
          ) : (
            <p className="mt-1 text-xs text-gray-500">
              User will receive an invite email to set their password.
            </p>
          )}
        </div>

        {/* First + Last on one row, Initials tucked next to Last on desktop */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              First name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              {...firstNameField}
              onChange={(e) => {
                const v = e.target.value;
                void firstNameField.onChange(e);
                if (!initialsManuallyEdited && lastNameValue) {
                  const auto = computeInitials({ firstName: v, lastName: lastNameValue });
                  if (auto !== initialsValue) {
                    setValue("initials", auto);
                    clearResult("initials");
                  }
                }
              }}
              required
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
              placeholder="John"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Last name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              {...lastNameField}
              onChange={(e) => {
                const v = e.target.value;
                void lastNameField.onChange(e);
                if (!initialsManuallyEdited && firstNameValue) {
                  const auto = computeInitials({ firstName: firstNameValue, lastName: v });
                  if (auto !== initialsValue) {
                    setValue("initials", auto);
                    clearResult("initials");
                  }
                }
              }}
              required
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
              placeholder="Smith"
            />
          </div>
        </div>

        {/* Initials — own row, compact */}
        <div className="w-24">
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Initials <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              type="text"
              {...initialsField}
              onChange={(e) => {
                setInitialsManuallyEdited(true);
                e.target.value = e.target.value.toUpperCase();
                void initialsField.onChange(e);
                clearResult("initials");
              }}
              required
              maxLength={4}
              className="w-full px-3 py-2 pr-8 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] uppercase"
              placeholder="JS"
            />
            <div className="absolute inset-y-0 right-2 flex items-center">
              <AvailabilityIndicator state={availability.initials} />
            </div>
          </div>
          {availability.initials === false && <FieldError>Taken.</FieldError>}
        </div>

        {/* Email + Role */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Email <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <input
                type="email"
                {...emailField}
                onChange={(e) => {
                  void emailField.onChange(e);
                  clearResult("email");
                }}
                required
                className="w-full px-3 py-2 pr-9 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                placeholder="jsmith@example.com"
              />
              <div className="absolute inset-y-0 right-3 flex items-center">
                <AvailabilityIndicator state={emailIndicatorState} />
              </div>
            </div>
            {emailFormatError ? (
              <FieldError>Not a valid email format.</FieldError>
            ) : availability.email === false ? (
              <FieldError>That email is already in use.</FieldError>
            ) : null}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Role</label>
            {isAdmin ? (
              <select
                {...roleField}
                onChange={(e) => {
                  const newRole = e.target.value as UserRole;
                  void roleField.onChange(e);
                  if (isOperatorRole(newRole)) setValue("notifyNewSubmissions", false);
                  else setValue("truckId", null);
                }}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
              >
                {ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={ROLES.find((r) => r.value === roleValue)?.label ?? roleValue}
                disabled
                className="w-full px-3 py-2 border border-gray-300 rounded-md bg-gray-100 text-gray-500"
              />
            )}
          </div>
        </div>

        {/* Truck (operator only) */}
        {isOperatorRole(roleValue) && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Truck</label>
            <Controller
              control={control}
              name="truckId"
              render={({ field }) => (
                <select
                  name={field.name}
                  ref={field.ref}
                  value={field.value ?? ""}
                  onBlur={field.onBlur}
                  onChange={(e) => field.onChange(e.target.value ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
                >
                  <option value="">None</option>
                  {trucks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            />
            <p className="mt-1 text-xs text-gray-500">Pre-selected when creating submissions</p>
          </div>
        )}

        {/* Notifications (PM+ only) */}
        {showNotifications && (
          <label className="flex items-center gap-2 cursor-pointer pt-1">
            <input
              type="checkbox"
              {...register("notifyNewSubmissions")}
              className="w-4 h-4 rounded border-gray-300 text-[#1e3a5f] focus:ring-[#1e3a5f]"
            />
            <span className="text-sm text-gray-700">Email on new submissions</span>
          </label>
        )}
      </ModalBody>

      <ModalFooter>
        <Button type="submit" disabled={isSubmitting || hasKnownCollision} className="flex-1">
          {isSubmitting ? "Creating..." : "Add User"}
        </Button>
        <Button type="button" variant="secondary" onClick={handleClose} disabled={isSubmitting}>
          Cancel
        </Button>
      </ModalFooter>
    </form>
  );
}
