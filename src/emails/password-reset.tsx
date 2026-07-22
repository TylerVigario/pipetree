import { Section, Text, Button } from "@react-email/components";
import { EmailLayout, colors } from "./components/layout";

interface PasswordResetEmailProps {
  appName: string;
  firstName: string;
  username: string;
  resetUrl: string;
}

/**
 * Self-serve password reset email. Sent from /api/password-reset/request
 * when the user clicks "Forgot password" on the login page.
 *
 * The spec calls out that the username is deliberately included in
 * this email — login itself never reveals a username, but the reset
 * flow does, because the threat model assumption is that an attacker
 * who can read the victim's inbox already has everything. The escape
 * hatch is for legitimate users who remember their email but not
 * which username they registered with (tv / tyler / tylerv).
 */
export function PasswordResetEmail({
  appName,
  firstName,
  username,
  resetUrl,
}: PasswordResetEmailProps) {
  return (
    <EmailLayout preview={`Reset your ${appName} password`}>
      <Section style={header}>
        <Text style={headerTitle}>Password Reset</Text>
      </Section>

      <Section style={body}>
        <Text style={greeting}>Hi {firstName},</Text>
        <Text style={paragraph}>
          Someone requested a password reset for your {appName} account. If that was you, click the
          link below to set a new password. If it wasn&apos;t, you can ignore this email — nothing
          will change.
        </Text>

        <Section style={usernameBox}>
          <Text style={usernameLabel}>Your username</Text>
          <Text style={usernameValue}>{username}</Text>
        </Section>

        <Section style={buttonContainer}>
          <Button href={resetUrl} style={button}>
            Reset password
          </Button>
        </Section>

        <Text style={fineprint}>
          This link expires in 1 hour. Any devices currently signed in under your account will be
          signed out as soon as the new password is set.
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
