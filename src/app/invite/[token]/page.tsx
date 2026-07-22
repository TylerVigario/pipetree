import Image from "next/image";
import prisma from "@/lib/db";
import { hashToken, parseIdentifier } from "@/lib/auth/invite-token";
import { getBrand } from "@/lib/brand";
import { AcceptInviteForm } from "./accept-form";

interface PageProps {
  params: Promise<{ token: string }>;
}

/**
 * Public invite acceptance page. Gets a one-time token from the
 * URL, looks up the matching Verification row, and if it's valid
 * renders the set-password form alongside the invitee's username.
 *
 * Server-side validation serves two purposes: it lets us show a
 * clear error page for expired/missing tokens without bouncing
 * through a client request, and it means a scraping bot hitting
 * an invite URL only ever sees the password form if the token is
 * currently live (which is still a fine assumption given the 256
 * bits of token entropy — no real-world guessing).
 */
export default async function InvitePage({ params }: PageProps) {
  const { token } = await params;
  const [invite, brand] = await Promise.all([lookupInvite(token), getBrand()]);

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
          <h1 className="text-xl font-bold text-[#1e3a5f]">Welcome</h1>
          <p className="text-sm text-gray-500">Set up your account</p>
        </div>

        {invite.kind === "ok" ? (
          <AcceptInviteForm token={token} username={invite.username} firstName={invite.firstName} />
        ) : (
          <div className="space-y-3">
            <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md border border-red-200">
              {invite.kind === "expired"
                ? "This invite link has expired. Ask your admin to resend it."
                : "This invite link is no longer valid. Ask your admin to resend it."}
            </div>
            <a
              href="/login"
              className="block w-full py-2 px-4 bg-[#1e3a5f] text-white rounded-md text-center hover:bg-[#2d5a8a] transition-colors"
            >
              Return to sign-in
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

type InviteLookupResult =
  { kind: "ok"; username: string; firstName: string } | { kind: "invalid" } | { kind: "expired" };

async function lookupInvite(rawToken: string): Promise<InviteLookupResult> {
  if (!rawToken || !/^[0-9a-f]{64}$/.test(rawToken)) {
    return { kind: "invalid" };
  }

  const invite = await prisma.verification.findFirst({
    where: {
      value: hashToken(rawToken),
      identifier: { startsWith: "invite:" },
    },
    select: { identifier: true, expiresAt: true },
  });

  if (!invite) return { kind: "invalid" };
  if (invite.expiresAt < new Date()) return { kind: "expired" };

  const parsed = parseIdentifier(invite.identifier);
  if (!parsed || parsed.kind !== "invite") return { kind: "invalid" };

  const user = await prisma.user.findUnique({
    where: { id: parsed.userId },
    select: { username: true, firstName: true },
  });

  if (!user) return { kind: "invalid" };

  return { kind: "ok", username: user.username, firstName: user.firstName };
}
