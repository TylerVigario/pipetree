import { Section, Text, Button } from "@react-email/components";
import { EmailLayout, colors } from "./components/layout";

interface InviteEmailProps {
  appName: string;
  firstName: string;
  username: string;
  inviteUrl: string;
}

/**
 * New-user onboarding email. Sent by admin-initiated invite from
 * `POST /api/users`. Gives the invitee their assigned username
 * (which the system generated — they don't know it yet) and a
 * one-time link to set their initial password. Deliberately sparse:
 * no branding chrome beyond the shared EmailLayout, no marketing
 * copy, because spam filters hate long plaintext-light emails from
 * a new sending domain and we'd rather ship consistently than make
 * the design team happy.
 */
export function InviteEmail({ appName, firstName, username, inviteUrl }: InviteEmailProps) {
  return (
    <EmailLayout preview={`Welcome, ${firstName} — set up your ${appName} account`}>
      <Section style={header}>
        <Text style={headerTitle}>Welcome to {appName}</Text>
      </Section>

      <Section style={body}>
        <Text style={greeting}>Hi {firstName},</Text>
        <Text style={paragraph}>
          Your account has been created. Click the link below to set your password and sign in for
          the first time.
        </Text>

        <Section style={usernameBox}>
          <Text style={usernameLabel}>Your username</Text>
          <Text style={usernameValue}>{username}</Text>
        </Section>

        <Section style={buttonContainer}>
          <Button href={inviteUrl} style={button}>
            Set your password
          </Button>
        </Section>

        <Text style={fineprint}>
          This link expires in 72 hours. If it&apos;s no longer valid by the time you open this
          email, ask your admin to resend the invite.
        </Text>
      </Section>
    </EmailLayout>
  );
}

const header = {
  backgroundColor: colors.primary,
  padding: "24px",
  textAlign: "center" as const,
};

const headerTitle = {
  color: colors.white,
  fontSize: "20px",
  fontWeight: "bold" as const,
  margin: 0,
};

const body = {
  padding: "24px",
};

const greeting = {
  color: colors.gray,
  fontSize: "16px",
  margin: "0 0 16px 0",
};

const paragraph = {
  color: colors.gray,
  fontSize: "14px",
  lineHeight: "22px",
  margin: "0 0 24px 0",
};

const usernameBox = {
  backgroundColor: colors.grayLight,
  border: `1px solid ${colors.grayBorder}`,
  borderRadius: "6px",
  padding: "16px",
  margin: "0 0 24px 0",
};

const usernameLabel = {
  color: colors.gray,
  fontSize: "11px",
  fontWeight: "bold" as const,
  textTransform: "uppercase" as const,
  letterSpacing: "0.5px",
  margin: "0 0 4px 0",
};

const usernameValue = {
  color: colors.primary,
  fontSize: "18px",
  fontWeight: "bold" as const,
  fontFamily: "monospace",
  margin: 0,
};

const buttonContainer = {
  textAlign: "center" as const,
  margin: "24px 0",
};

const button = {
  backgroundColor: colors.primary,
  color: colors.white,
  fontSize: "14px",
  fontWeight: "bold" as const,
  textDecoration: "none",
  padding: "12px 24px",
  borderRadius: "6px",
  display: "inline-block" as const,
};

const fineprint = {
  color: colors.gray,
  fontSize: "12px",
  lineHeight: "18px",
  margin: "24px 0 0 0",
  fontStyle: "italic" as const,
};
