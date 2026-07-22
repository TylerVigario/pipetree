import { Section, Text, Link, Row, Column, Button } from "@react-email/components";
import { EmailLayout, colors } from "./components/layout";
import type { SubmissionStats } from "@/lib/submissions/submission-stats";
import { ResultCode } from "@/lib/enum-metadata";

interface SubmissionReceivedEmailProps {
  appName: string;
  stats: SubmissionStats;
  dashboardUrl: string;
}

function formatFt(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function SubmissionReceivedEmail({
  appName,
  stats,
  dashboardUrl,
}: SubmissionReceivedEmailProps) {
  const {
    submissionId,
    operatorInitials,
    operatorName,
    project,
    dateStr,
    submittedTimeStr,
    truckName,
    isLate,
    footage,
    counts,
    results,
    actionItems,
    flaggedEntries,
  } = stats;

  const headerColor = isLate ? colors.warning : colors.primary;
  const headerIcon = isLate ? "⏰" : "✓";
  const headerTitle = isLate ? "Late Submission" : "Submission Received";
  const previewText = isLate
    ? `${operatorInitials} submitted late · ${project} · ${formatFt(footage.totalFt)} ft`
    : `${operatorInitials} submitted · ${project} · ${formatFt(footage.totalFt)} ft`;

  return (
    <EmailLayout preview={previewText}>
      {/* Header */}
      <Section style={{ ...header, backgroundColor: headerColor }}>
        <Text style={headerIconStyle}>{headerIcon}</Text>
        <Text style={headerTitleStyle}>
          {headerTitle}
          {isLate && <span style={lateBadge}>LATE</span>}
        </Text>
        <Text style={headerSubtitle}>
          <strong>{operatorName}</strong> ({operatorInitials}) · {project}
        </Text>
        <Text style={headerMeta}>
          {dateStr} · submitted {submittedTimeStr}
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
          {stats.addressesTouched != null && stats.addressesTouched > 0 && (
            <Column style={statColumn}>
              <Text style={statNumber}>{stats.addressesTouched}</Text>
              <Text style={statLabel}>addresses</Text>
            </Column>
          )}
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

      {/* Project Progress */}
      {stats.projectCompletion && (
        <Section style={progressBar}>
          <Row>
            <Column style={{ textAlign: "left" }}>
              <Text style={progressLabel}>Project progress</Text>
            </Column>
            <Column style={{ textAlign: "right" }}>
              <Text style={progressPct}>{stats.projectCompletion.completionPct}%</Text>
            </Column>
          </Row>
          <Section
            style={{
              height: "6px",
              backgroundColor: colors.grayLight,
              borderRadius: "3px",
              overflow: "hidden",
              marginTop: "6px",
            }}
          >
            <Section
              style={{
                height: "6px",
                backgroundColor:
                  stats.projectCompletion.completionPct >= 80 ? colors.success : colors.primary,
                borderRadius: "3px",
                width: `${stats.projectCompletion.completionPct}%`,
              }}
            />
          </Section>
          <Text style={progressDetail}>
            {stats.projectCompletion.addressesDone}/{stats.projectCompletion.addressesTotal}{" "}
            addresses · {stats.projectCompletion.mainlineComplete}/
            {stats.projectCompletion.mainlineTotal} mainline
          </Text>
        </Section>
      )}

      <Section style={contentWrapper}>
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

        {/* Results Card */}
        {counts.inspections > 0 && (
          <Section style={card}>
            <Text style={cardTitle}>RESULTS</Text>
            <Row>
              <Column style={resultColumn}>
                <Text style={{ ...resultNumber, color: colors.success }}>{results.success}</Text>
                <Text style={resultLabel}>✓ success</Text>
              </Column>
              <Column style={resultColumn}>
                <Text style={{ ...resultNumber, color: colors.warning }}>
                  {results.questionable}
                </Text>
                <Text style={resultLabel}>⚠ questionable</Text>
              </Column>
              <Column style={resultColumn}>
                <Text style={{ ...resultNumber, color: colors.danger }}>
                  {results.unsuccessful}
                </Text>
                <Text style={resultLabel}>✗ unsuccessful</Text>
              </Column>
            </Row>
          </Section>
        )}

        {/* Action Items Card */}
        {actionItems.length > 0 && (
          <Section style={{ ...card, borderLeft: `3px solid ${colors.warning}` }}>
            <Text style={{ ...cardTitle, color: colors.warning }}>
              ACTION ITEMS ({actionItems.length})
            </Text>
            {actionItems.map((item, i) => (
              <Section key={i} style={actionItemRow}>
                <Text style={actionItemLabel}>
                  <span style={actionIcon}>{item.icon}</span> {item.label}
                </Text>
                {item.description && <Text style={actionItemDesc}>{item.description}</Text>}
              </Section>
            ))}
          </Section>
        )}

        {/* Flagged Entries Card */}
        {flaggedEntries.length > 0 && (
          <Section style={{ ...card, borderLeft: `3px solid ${colors.danger}` }}>
            <Text style={{ ...cardTitle, color: colors.danger }}>
              NEEDS REVIEW ({flaggedEntries.length})
            </Text>
            {flaggedEntries.map((entry, i) => {
              const isQuestionable = entry.resultCode === ResultCode.questionable;
              return (
                <Section key={i} style={flaggedRow}>
                  <Text style={flaggedLabel}>
                    <span
                      style={{
                        ...flagIcon,
                        color: isQuestionable ? colors.warning : colors.danger,
                      }}
                    >
                      {isQuestionable ? "⚠" : "✗"}
                    </span>{" "}
                    {entry.label}
                  </Text>
                  <Text style={flaggedNotes}>&ldquo;{entry.notes}&rdquo;</Text>
                </Section>
              );
            })}
          </Section>
        )}

        {/* Action Button */}
        <Section style={buttonWrapper}>
          <Button href={`${dashboardUrl}/submissions/${submissionId}`} style={button}>
            View Submission
          </Button>
        </Section>
      </Section>

      {/* Footer */}
      <Section style={footer}>
        <Link href={dashboardUrl} style={footerLink}>
          {appName}
        </Link>
        <Text style={footerContext}>You have new submission notifications enabled.</Text>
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

const lateBadge = {
  display: "inline-block",
  marginLeft: "8px",
  padding: "2px 8px",
  fontSize: "11px",
  fontWeight: "700" as const,
  backgroundColor: "rgba(255,255,255,0.25)",
  borderRadius: "4px",
  verticalAlign: "middle" as const,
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

const progressBar = {
  backgroundColor: colors.white,
  padding: "12px 20px",
  borderBottom: `1px solid ${colors.grayBorder}`,
};

const progressLabel = {
  margin: "0",
  fontSize: "11px",
  color: colors.gray,
  textTransform: "uppercase" as const,
  letterSpacing: "0.5px",
  fontWeight: "600" as const,
};

const progressPct = {
  margin: "0",
  fontSize: "14px",
  fontWeight: "700" as const,
  color: colors.primary,
};

const progressDetail = {
  margin: "6px 0 0 0",
  fontSize: "11px",
  color: colors.gray,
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

const resultColumn = {
  textAlign: "center" as const,
  padding: "4px 0",
};

const resultNumber = {
  fontSize: "24px",
  fontWeight: "700" as const,
  margin: "0",
};

const resultLabel = {
  fontSize: "11px",
  color: colors.gray,
  margin: "2px 0 0 0",
};

const actionItemRow = {
  padding: "8px 0",
  borderBottom: `1px solid ${colors.grayLight}`,
};

const actionItemLabel = {
  margin: "0",
  fontSize: "13px",
  fontWeight: "600" as const,
  color: "#111827",
};

const actionIcon = {
  fontSize: "14px",
  marginRight: "4px",
};

const actionItemDesc = {
  margin: "2px 0 0 22px",
  fontSize: "12px",
  color: colors.gray,
  lineHeight: "1.4",
};

const flaggedRow = {
  padding: "8px 0",
  borderBottom: `1px solid ${colors.grayLight}`,
};

const flaggedLabel = {
  margin: "0",
  fontSize: "13px",
  fontWeight: "600" as const,
  color: "#111827",
};

const flagIcon = {
  fontSize: "14px",
  marginRight: "4px",
  fontWeight: "700" as const,
};

const flaggedNotes = {
  margin: "2px 0 0 22px",
  fontSize: "12px",
  color: colors.gray,
  fontStyle: "italic" as const,
  lineHeight: "1.4",
};

const buttonWrapper = {
  textAlign: "center" as const,
  padding: "8px 0 4px 0",
};

const button = {
  backgroundColor: colors.primary,
  color: colors.white,
  padding: "10px 24px",
  borderRadius: "6px",
  textDecoration: "none",
  fontSize: "14px",
  fontWeight: "600" as const,
  display: "inline-block",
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
// Preview (for `npm run email:dev`)
// =============================================================================

const SAMPLE_STATS: SubmissionStats = {
  submissionId: 1,
  operatorInitials: "TV",
  operatorName: "Tyler Vigario",
  project: "35133416-MWCZ-CN29-POST",
  dateStr: "Mon, Apr 6",
  submittedTimeStr: "4:32 PM PDT",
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
  counts: { inspections: 18, tapsDiscovered: 12, actionItems: 3 },
  results: { success: 13, questionable: 3, unsuccessful: 2 },
  actionItems: [
    {
      type: "jetting_request",
      label: "Jetting request",
      icon: "🚛",
      description: 'MH 42 → MH 43 · "blockage at 85 ft, needs jet cleaning before re-inspection"',
    },
    {
      type: "cleanout_request",
      label: "Cleanout request",
      icon: "🚽",
      description: '1234 S Main St · "lateral cap needs install, dirt surface"',
    },
    {
      type: "repair_request",
      label: "Repair request",
      icon: "🔧",
      description: "Rear camera on Truck 42 intermittent",
    },
  ],
  flaggedEntries: [
    {
      label: "Lateral 1245 S Elm Ave",
      resultCode: ResultCode.questionable,
      notes: "Heavy roots at 45 ft, may need re-run with cutter",
    },
    {
      label: "MH 88 → MH 89",
      resultCode: ResultCode.unsuccessful,
      notes: "Collapsed pipe at 120 ft, cannot continue",
    },
  ],
  addressesTouched: 8,
  projectCompletion: {
    completionPct: 42,
    addressesDone: 56,
    addressesTotal: 135,
    mainlineComplete: 18,
    mainlineTotal: 44,
  },
};

// Sample brand name for react-email previews. Production renders
// pull the live brand via mailer.ts's readBrand() + thread `appName`
// as a prop; preview/dev only needs a placeholder.
const PREVIEW_APP_NAME = "Pipetree";

export default function SubmissionReceivedPreview() {
  return (
    <SubmissionReceivedEmail
      appName={PREVIEW_APP_NAME}
      stats={SAMPLE_STATS}
      dashboardUrl="https://example.com"
    />
  );
}

export function LateSubmissionPreview() {
  return (
    <SubmissionReceivedEmail
      appName={PREVIEW_APP_NAME}
      stats={{ ...SAMPLE_STATS, isLate: true, submittedTimeStr: "7:15 PM PDT" }}
      dashboardUrl="https://example.com"
    />
  );
}

export function MinimalSubmissionPreview() {
  return (
    <SubmissionReceivedEmail
      appName={PREVIEW_APP_NAME}
      stats={{
        ...SAMPLE_STATS,
        footage: {
          mainlineStormFt: 0,
          mainlineSewerFt: 620,
          lateralFt: 0,
          branchFt: 0,
          totalFt: 620,
        },
        counts: { inspections: 4, tapsDiscovered: 0, actionItems: 0 },
        results: { success: 4, questionable: 0, unsuccessful: 0 },
        actionItems: [],
        flaggedEntries: [],
        addressesTouched: 4,
        projectCompletion: {
          completionPct: 30,
          addressesDone: 40,
          addressesTotal: 135,
          mainlineComplete: 12,
          mainlineTotal: 44,
        },
      }}
      dashboardUrl="https://example.com"
    />
  );
}
