import {
  Body,
  Container,
  Head,
  Html,
  Preview,
  Section,
  Link,
  Text,
  Font,
} from "@react-email/components";
import * as React from "react";

// Brand colors (WCAG AA compliant contrast ratios)
export const colors = {
  primary: "#1e3a5f",
  success: "#15803d", // Darkened for better contrast (was #16a34a)
  warning: "#b45309", // Darkened for better contrast (was #d97706)
  danger: "#b91c1c", // Darkened for better contrast (was #dc2626)
  gray: "#4b5563", // Darkened for better contrast (was #6b7280)
  grayLight: "#f3f4f6",
  grayBorder: "#e5e7eb",
  white: "#ffffff",
};

interface EmailLayoutProps {
  preview: string;
  children: React.ReactNode;
}

export function EmailLayout({ preview, children }: EmailLayoutProps) {
  return (
    <Html>
      <Head>
        {/* Outlook-specific meta tags */}
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="x-apple-disable-message-reformatting" />
        {/* Fallback font for Outlook */}
        <Font fontFamily="Segoe UI" fallbackFontFamily={["Arial", "Helvetica", "sans-serif"]} />
      </Head>
      <Preview>{preview}</Preview>
      <Body style={main}>
        <Container style={container}>{children}</Container>
      </Body>
    </Html>
  );
}

interface EmailFooterProps {
  appName: string;
  dashboardUrl: string;
  recipientContext?: string; // e.g., "You're receiving this because you're an operator"
  showPreferences?: boolean;
}

export function EmailFooter({
  appName,
  dashboardUrl,
  recipientContext,
  showPreferences = false,
}: EmailFooterProps) {
  return (
    <Section style={footer}>
      <Link href={dashboardUrl} style={footerLink}>
        {appName}
      </Link>
      {recipientContext && <Text style={footerContext}>{recipientContext}</Text>}
      {showPreferences && (
        <Text style={footerPrefsWrapper}>
          <Link href={`${dashboardUrl}/profile`} style={footerPrefsLink}>
            Notification preferences
          </Link>
        </Text>
      )}
    </Section>
  );
}

interface EmailHeaderProps {
  title: string;
  icon?: string;
  color: string;
  subtitle?: string;
}

export function EmailHeader({ title, icon, color, subtitle }: EmailHeaderProps) {
  return (
    <Section style={{ ...header, backgroundColor: color }}>
      {icon && <Text style={headerIcon}>{icon}</Text>}
      <Text style={headerTitle}>{title}</Text>
      {subtitle && <Text style={headerSubtitle}>{subtitle}</Text>}
    </Section>
  );
}

// Styles - optimized for Outlook/M365 compatibility
const main = {
  backgroundColor: colors.grayLight,
  // Segoe UI first for Windows/Outlook, then Apple, then fallbacks
  fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif",
  // Explicit line-height for Outlook consistency
  lineHeight: "1.5",
};

const container = {
  maxWidth: "520px",
  // Outlook needs explicit width, not just max-width
  width: "100%",
  margin: "0 auto",
  padding: "24px 16px",
};

const header = {
  color: colors.white,
  padding: "20px",
  textAlign: "center" as const,
  borderRadius: "8px 8px 0 0",
};

const headerIcon = {
  fontSize: "32px",
  margin: "0 0 8px 0",
};

const headerTitle = {
  margin: "0",
  fontSize: "18px",
  fontWeight: "600",
};

const headerSubtitle = {
  margin: "8px 0 0 0",
  fontSize: "14px",
  opacity: "0.9",
};

const footer = {
  padding: "16px 24px",
  borderTop: `1px solid ${colors.grayBorder}`,
  textAlign: "center" as const,
  backgroundColor: colors.white,
  borderRadius: "0 0 8px 8px",
};

const footerLink = {
  color: colors.primary,
  textDecoration: "none",
  fontSize: "13px",
  fontWeight: "500",
};

const footerContext = {
  margin: "8px 0 0 0",
  fontSize: "11px",
  color: colors.gray,
  lineHeight: "1.4",
};

const footerPrefsWrapper = {
  margin: "8px 0 0 0",
  fontSize: "11px",
};

const footerPrefsLink = {
  color: colors.gray,
  textDecoration: "underline",
  fontSize: "11px",
};
