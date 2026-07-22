/**
 * Effective-state truth table.
 *
 * Pins every row of the (resultCode × qcStatus) → effective-state
 * matrix in docs/pipe-tree/pm-review-process.md. Integration coverage
 * through the query layer lives in election-and-pm-review.test.ts;
 * this file exhaustively pins the pure function so a silent
 * regression in one of the less-exercised rows (QcStatus.flagged variants,
 * QcStatus.accepted on unsuccessful, etc.) can't slip through.
 *
 * No DB or tx needed — effectiveState is a pure derivation.
 */

import { test, expect } from "vitest";
import {
  effectiveState,
  ENTRY_ACCEPTED,
  ENTRY_REJECTED,
  ENTRY_PENDING,
  type EffectiveState,
} from "@/lib/infrastructure/pipe-tree/helpers";

import { QcStatus, ResultCode } from "@/lib/enum-metadata";

interface Row {
  resultCode: ResultCode | null;
  qcStatus: QcStatus | null;
  expected: EffectiveState;
  label: string;
}

// Full cross-product. 3 result codes × 4 qcStatus values
// (null + the three QC_* constants) = 12 spec rows + 2 defensive
// null-resultCode rows.
const ROWS: Row[] = [
  // resultCode = success
  {
    resultCode: ResultCode.success,
    qcStatus: null,
    expected: ENTRY_ACCEPTED,
    label: "success + null → accepted",
  },
  {
    resultCode: ResultCode.success,
    qcStatus: QcStatus.accepted,
    expected: ENTRY_ACCEPTED,
    label: "success + QcStatus.accepted → accepted",
  },
  {
    resultCode: ResultCode.success,
    qcStatus: QcStatus.rejected,
    expected: ENTRY_REJECTED,
    label: "success + QcStatus.rejected → rejected",
  },
  {
    resultCode: ResultCode.success,
    qcStatus: QcStatus.flagged,
    expected: ENTRY_ACCEPTED,
    label: "success + QcStatus.flagged → accepted (flag is marker only)",
  },

  // resultCode = unsuccessful
  {
    resultCode: ResultCode.unsuccessful,
    qcStatus: null,
    expected: ENTRY_REJECTED,
    label: "unsuccessful + null → rejected",
  },
  {
    resultCode: ResultCode.unsuccessful,
    qcStatus: QcStatus.accepted,
    expected: ENTRY_ACCEPTED,
    label: "unsuccessful + QcStatus.accepted → accepted (PM override)",
  },
  {
    resultCode: ResultCode.unsuccessful,
    qcStatus: QcStatus.rejected,
    expected: ENTRY_REJECTED,
    label: "unsuccessful + QcStatus.rejected → rejected",
  },
  {
    resultCode: ResultCode.unsuccessful,
    qcStatus: QcStatus.flagged,
    expected: ENTRY_REJECTED,
    label: "unsuccessful + QcStatus.flagged → rejected (flag is marker only)",
  },

  // resultCode = questionable
  {
    resultCode: ResultCode.questionable,
    qcStatus: null,
    expected: ENTRY_PENDING,
    label: "questionable + null → pending",
  },
  {
    resultCode: ResultCode.questionable,
    qcStatus: QcStatus.accepted,
    expected: ENTRY_ACCEPTED,
    label: "questionable + QcStatus.accepted → accepted (PM override)",
  },
  {
    resultCode: ResultCode.questionable,
    qcStatus: QcStatus.rejected,
    expected: ENTRY_REJECTED,
    label: "questionable + QcStatus.rejected → rejected",
  },
  {
    resultCode: ResultCode.questionable,
    qcStatus: QcStatus.flagged,
    expected: ENTRY_PENDING,
    label: "questionable + QcStatus.flagged → pending (flag is marker only)",
  },

  // Defensive — null resultCode is reachable in practice (base
  // row without a child typed inspection) but not part of the spec
  // matrix. Pin its behavior so a future refactor can't silently
  // flip it.
  {
    resultCode: null,
    qcStatus: null,
    expected: ENTRY_REJECTED,
    label: "null + null → rejected (no signal)",
  },
  {
    resultCode: null,
    qcStatus: QcStatus.accepted,
    expected: ENTRY_ACCEPTED,
    label: "null + QcStatus.accepted → accepted (PM override even with no operator signal)",
  },
];

for (const row of ROWS) {
  test(`effective-state: ${row.label}`, () => {
    expect(effectiveState({ resultCode: row.resultCode, qcStatus: row.qcStatus })).toBe(
      row.expected,
    );
  });
}
