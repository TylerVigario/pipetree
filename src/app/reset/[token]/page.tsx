import Image from "next/image";
import prisma from "@/lib/db";
import { hashToken, parseIdentifier } from "@/lib/auth/invite-token";
import { getBrand } from "@/lib/brand";
import { ResetForm } from "./reset-form";

interface PageProps {
  params: Promise<{ token: string }>;
}

/**
 * Public password reset page. Mirrors the /invite/[token] flow
 * structure: server-side validate the token up-front, show the
 * set-password form if it's valid, or a "link no longer valid"
 * panel otherwise. The form does NOT display the user's username
 * or email — only the token holder can land here, and we don't
 * want to turn a leaked reset URL into an identity disclosure
 * side channel.
 */
export default async function ResetPage({ params }: PageProps) {
  const { token } = await params;
  const [state, brand] = await Promise.all([lookupReset(token), getBrand()]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#1e3a5f] to-[#0f2540]">
      <div className="w-full max-w-sm mx-4 sm:mx-0 p-6 sm:p-8 bg-white rounded-xl shadow-2xl">
        <div className="flex flex-col items-center mb-6">
          <Image
            src={brand.chromeLogoSrc}
            alt={brand.appOwner ?? brand.appName}
            width={80}
            height={80}
            className="rounded-full mb-4"
            priority
          />
          <h1 className="text-xl font-bold text-[#1e3a5f]">Reset password</h1>
          <p className="text-sm text-gray-500">Choose a new password below</p>
        </div>

        {state === "ok" ? (
          <ResetForm token={token} />
        ) : (
          <div className="space-y-3">
            <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md border border-red-200">
              {state === "expired"
                ? "This reset link has expired. Request a new one from the forgot-password page."
                : "This reset link is no longer valid. Request a new one from the forgot-password page."}
            </div>
            <a
              href="/forgot"
              className="block w-full py-2 px-4 bg-[#1e3a5f] text-white rounded-md text-center hover:bg-[#2d5a8a] transition-colors"
            >
              Request a new link
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

type ResetLookupResult = "ok" | "invalid" | "expired";

async function lookupReset(rawToken: string): Promise<ResetLookupResult> {
  if (!rawToken || !/^[0-9a-f]{64}$/.test(rawToken)) {
    return "invalid";
  }

  const row = await prisma.verification.findFirst({
    where: {
      value: hashToken(rawToken),
      identifier: { startsWith: "reset:" },
    },
    select: { identifier: true, expiresAt: true },
  });

  if (!row) return "invalid";
  if (row.expiresAt < new Date()) return "expired";

  const parsed = parseIdentifier(row.identifier);
  if (!parsed || parsed.kind !== "reset") return "invalid";

  return "ok";
}
