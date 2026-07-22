import { Section, Text, Link, Row, Column, Button } from "@react-email/components";
import { EmailLayout, colors } from "./components/layout";
import type { SubmissionStats } from "@/lib/submissions/submission-stats";

type Variant = "warning" | "late";

interface SubmissionLateEmailProps {
  appName: string;
  stats: SubmissionStats;
  dashboardUrl: string;
  deadlineFormatted: string; // e.g., "6:00 PM PDT"
  variant: Variant;
}

function formatFt(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function SubmissionLateEmail({
  appName,
  stats,
  dashboardUrl,
  deadlineFormatted,
  variant,
}: SubmissionLateEmailProps) {
  const { submissionId, operatorInitials, operatorName, project, truckName, footage, counts } =
    stats;

  const isLate = variant === "late";
  const headerColor = isLate ? colors.danger : colors.warning;
  const headerIcon = isLate ? "⚠" : "⏰";
  const headerTitle = isLate ? "Submission Now Late" : "Don't Forget to Submit";
  const deadlinePrefix = isLate ? "Deadline was" : "Deadline at";

  const previewText = isLate
    ? `Your ${project} log is now marked late — don't lose ${formatFt(footage.totalFt)} ft of work`
    : `${deadlineFormatted} deadline approaching · ${formatFt(footage.totalFt)} ft unsaved`;

  const progressMessage =
    counts.inspections > 0 || footage.totalFt > 0
      ? isLate
        ? `You've already captured ${formatFt(footage.totalFt)} ft across ${counts.inspections} ${counts.inspections === 1 ? "entry" : "entries"}. Submit now so you don't lose the work.`
        : `You've got ${formatFt(footage.totalFt)} ft across ${counts.inspections} ${counts.inspections === 1 ? "entry" : "entries"} saved. Submit before the deadline to stay on time.`
      : isLate
        ? "Your draft has no entries yet — submit an empty log or delete it to stop these reminders."
        : "Your draft has no entries yet. Add your work and submit before the deadline.";

  const footerHelp = isLate
    ? "A late submission is still better than no submission. Submit as soon as you can."
    : `Submitted after ${deadlineFormatted} gets the late stamp.`;

  return (
    <EmailLayout preview={previewText}>
      {/* Header */}
      <Section style={{ ...header, backgroundColor: headerColor }}>
        <Text style={headerIconStyle}>{headerIcon}</Text>
        <Text style={headerTitleStyle}>{headerTitle}</Text>
        <Text style={headerSubtitle}>
          <strong>{operatorName}</strong> ({operatorInitials}) · {project}
        </Text>
        <Text style={headerMeta}>
          {deadlinePrefix} {deadlineFormatted}
          {truckName && <> · Truck {truckName}</>}
        </Text>
      </Section>

      {/* Stats Bar */}
      <Section style={statsBar}>
        <Row>
          <Column style={statColumn}>
            <Text style={statNumber}>{formatFt(footage.totalFt)}</Text>
            <Text style={statLabel}>feet</Text>
          </Column>
          <Column style={statColumn}>
            <Text style={statNumber}>{counts.inspections}</Text>
            <Text style={statLabel}>inspections</Text>
          </Column>
          <Column style={statColumn}>
            <Text style={statNumber}>{counts.tapsDiscovered}</Text>
            <Text style={statLabel}>taps</Text>
          </Column>
          <Column style={statColumn}>
            <Text
              style={{
                ...statNumber,
                color: counts.actionItems > 0 ? colors.warning : colors.gray,
              }}
            >
              {counts.actionItems}
            </Text>
            <Text style={statLabel}>actions</Text>
          </Column>
        </Row>
      </Section>

      <Section style={contentWrapper}>
        {/* Progress / Motivation Card */}
        <Section style={{ ...card, borderLeft: `3px solid ${headerColor}` }}>
          <Text style={{ ...progressTitle, color: headerColor }}>
            {isLate ? "YOUR WORK SO FAR" : "PROGRESS"}
          </Text>
          <Text style={progressText}>{progressMessage}</Text>
        </Section>

        {/* Footage Card */}
        {footage.totalFt > 0 && (
          <Section style={card}>
            <Text style={cardTitle}>FOOTAGE</Text>
            {footage.mainlineStormFt > 0 && (
              <FootageRow label="Mainline · Storm" ft={footage.mainlineStormFt} />
            )}
            {footage.mainlineSewerFt > 0 && (
              <FootageRow label="Mainline · Sewer" ft={footage.mainlineSewerFt} />
            )}
            {footage.lateralFt > 0 && <FootageRow label="Laterals" ft={footage.lateralFt} />}
            {footage.branchFt > 0 && <FootageRow label="Branches" ft={footage.branchFt} />}
            <Section style={totalRow}>
              <Row>
                <Column style={{ textAlign: "left" }}>
                  <Text style={totalLabel}>Total</Text>
                </Column>
                <Column style={{ textAlign: "right" }}>
                  <Text style={totalValue}>{formatFt(footage.totalFt)} ft</Text>
                </Column>
              </Row>
            </Section>
          </Section>
        )}

        {/* Action Button */}
        <Section style={buttonWrapper}>
          <Button
            href={`${dashboardUrl}/submissions/${submissionId}`}
            style={{ ...button, backgroundColor: headerColor }}
          >
            Submit Now
          </Button>
        </Section>

        {/* Footer help text */}
        <Text style={footerHelpText}>{footerHelp}</Text>
      </Section>

      {/* Footer */}
      <Section style={footer}>
        <Link href={dashboardUrl} style={footerLink}>
          {appName}
        </Link>
        <Text style={footerContext}>
          Sent because you have an open draft that hasn&rsquo;t been submitted.
        </Text>
        <Text style={footerPrefsWrapper}>
          <Link href={`${dashboardUrl}/profile`} style={footerPrefsLink}>
            Notification preferences
          </Link>
        </Text>
      </Section>
    </EmailLayout>
  );
}

function FootageRow({ label, ft }: { label: string; ft: number }) {
  return (
    <Row style={footageRowStyle}>
      <Column style={{ textAlign: "left" }}>
        <Text style={footageLabel}>{label}</Text>
      </Column>
      <Column style={{ textAlign: "right" }}>
        <Text style={footageValue}>{formatFt(ft)} ft</Text>
      </Column>
    </Row>
  );
}

// =============================================================================
// Styles
// =============================================================================

const header = {
  color: colors.white,
  padding: "24px 20px",
  textAlign: "center" as const,
  borderRadius: "8px 8px 0 0",
};

const headerIconStyle = {
  fontSize: "32px",
  margin: "0 0 8px 0",
};

const headerTitleStyle = {
  margin: "0",
  fontSize: "20px",
  fontWeight: "600" as const,
};

const headerSubtitle = {
  margin: "10px 0 0 0",
  fontSize: "14px",
  opacity: "0.95",
};

const headerMeta = {
  margin: "4px 0 0 0",
  fontSize: "12px",
  opacity: "0.85",
};

const statsBar = {
  backgroundColor: colors.white,
  padding: "16px 20px",
  borderBottom: `1px solid ${colors.grayBorder}`,
};

const statColumn = {
  textAlign: "center" as const,
};

const statNumber = {
  fontSize: "22px",
  fontWeight: "700" as const,
  margin: "0",
  color: colors.primary,
};

const statLabel = {
  fontSize: "10px",
  color: colors.gray,
  textTransform: "uppercase" as const,
  margin: "2px 0 0 0",
  letterSpacing: "0.5px",
};

const contentWrapper = {
  backgroundColor: "#f9fafb",
  padding: "16px",
};

const card = {
  backgroundColor: colors.white,
  borderRadius: "6px",
  padding: "14px 18px",
  marginBottom: "12px",
  border: `1px solid ${colors.grayBorder}`,
};

const cardTitle = {
  margin: "0 0 10px 0",
  fontSize: "11px",
  fontWeight: "700" as const,
  color: colors.gray,
  letterSpacing: "0.8px",
};

const progressTitle = {
  margin: "0 0 8px 0",
  fontSize: "11px",
  fontWeight: "700" as const,
  letterSpacing: "0.8px",
};

const progressText = {
  margin: "0",
  fontSize: "14px",
  color: "#111827",
  lineHeight: "1.5",
};

const footageRowStyle = {
  borderBottom: `1px solid ${colors.grayLight}`,
  padding: "6px 0",
};

const footageLabel = {
  margin: "0",
  fontSize: "13px",
  color: colors.gray,
};

const footageValue = {
  margin: "0",
  fontSize: "13px",
  fontWeight: "600" as const,
  color: colors.primary,
};

const totalRow = {
  paddingTop: "8px",
  marginTop: "4px",
};

const totalLabel = {
  margin: "0",
  fontSize: "13px",
  fontWeight: "600" as const,
  color: colors.primary,
};

const totalValue = {
  margin: "0",
  fontSize: "15px",
  fontWeight: "700" as const,
  color: colors.primary,
};

const buttonWrapper = {
  textAlign: "center" as const,
  padding: "8px 0 12px 0",
};

const button = {
  color: colors.white,
  padding: "12px 28px",
  borderRadius: "6px",
  textDecoration: "none",
  fontSize: "15px",
  fontWeight: "600" as const,
  display: "inline-block",
};

const footerHelpText = {
  textAlign: "center" as const,
  fontSize: "12px",
  color: colors.gray,
  fontStyle: "italic" as const,
  margin: "0",
  lineHeight: "1.5",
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
  fontWeight: "500" as const,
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

// =============================================================================
// Previews
// =============================================================================

const SAMPLE_STATS: SubmissionStats = {
  submissionId: 1,
  operatorInitials: "TV",
  operatorName: "Tyler Vigario",
  project: "35133416-MWCZ-CN29-POST",
  dateStr: "Mon, Apr 6",
  submittedTimeStr: "",
  truckName: "42",
  secondaryOperators: [],
  isLate: false,
  footage: {
    mainlineStormFt: 1240,
    mainlineSewerFt: 380,
    lateralFt: 440,
    branchFt: 85,
    totalFt: 2145,
  },
  counts: { inspections: 18, tapsDiscovered: 12, actionItems: 0 },
  results: { success: 16, questionable: 1, unsuccessful: 1 },
  actionItems: [],
  flaggedEntries: [],
};

// Sample brand name for react-email previews. Production renders
// pull the live brand via mailer.ts's readBrand() + thread `appName`
// as a prop; preview/dev only needs a placeholder.
const PREVIEW_APP_NAME = "Pipetree";

export default function LatePreview() {
  return (
    <SubmissionLateEmail
      appName={PREVIEW_APP_NAME}
      stats={SAMPLE_STATS}
      dashboardUrl="https://example.com"
      deadlineFormatted="6:00 PM PDT"
      variant="late"
    />
  );
}

export function WarningPreview() {
  return (
    <SubmissionLateEmail
      appName={PREVIEW_APP_NAME}
      stats={SAMPLE_STATS}
      dashboardUrl="https://example.com"
      deadlineFormatted="6:00 PM PDT"
      variant="warning"
    />
  );
}

export function EmptyDraftLatePreview() {
  return (
    <SubmissionLateEmail
      appName={PREVIEW_APP_NAME}
      stats={{
        ...SAMPLE_STATS,
        footage: { mainlineStormFt: 0, mainlineSewerFt: 0, lateralFt: 0, branchFt: 0, totalFt: 0 },
        counts: { inspections: 0, tapsDiscovered: 0, actionItems: 0 },
        results: { success: 0, questionable: 0, unsuccessful: 0 },
      }}
      dashboardUrl="https://example.com"
      deadlineFormatted="6:00 PM PDT"
      variant="late"
    />
  );
}
