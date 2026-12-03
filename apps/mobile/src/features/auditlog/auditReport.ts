/**
 * The audit report for a period: money decisions (posted, released,
 * approved), rejections with reasons, corrections, and members' disputes — as
 * a PDF (lib/simplePdf, pure JS via pdf-lib). The Export screen loads the
 * sections once (useAuditReport) to show the counts, then hands the same
 * sections to exportAuditReport.
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '../../hooks/useApi';
import { exportAuditLog, type AuditLogEntry } from '../../api/auditLog';
import { buildSimplePdf, sharePdf, pdfFilename } from '../../lib/simplePdf';
import { describe, roleLabel, isPostingSignoff } from './describe';

export type ReportSection = 'decisions' | 'rejected' | 'corrections' | 'disputes';
/** Local ISO dates, both inclusive. */
export type ReportPeriod = { label: string; from: string; to: string };

export type AuditReportData = Record<ReportSection, AuditLogEntry[]> & { truncated: boolean };

export const SECTION_LABEL: Record<ReportSection, string> = {
  decisions: 'Posted and approved records',
  rejected: 'Rejected records and reasons',
  corrections: 'Corrections (reversals)',
  disputes: 'Disputes raised by members',
};

const startOf = (iso: string) => new Date(`${iso}T00:00:00`).toISOString();
const endOf = (iso: string) => new Date(new Date(`${iso}T00:00:00`).getTime() + 86400000).toISOString();

function stamp(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Everything the report can include for the period, loaded once. An empty groupId loads nothing (callers who can't see the audit report). */
export function useAuditReport(groupId: string, period: ReportPeriod) {
  const from = startOf(period.from);
  const to = endOf(period.to);
  const fn = useCallback(async (): Promise<AuditReportData> => {
    if (!groupId) return { decisions: [], rejected: [], corrections: [], disputes: [], truncated: false };
    const { entries, truncated } = await exportAuditLog(groupId, { from, to });
    const byDate = (a: AuditLogEntry, b: AuditLogEntry) => (a.created_at < b.created_at ? -1 : 1);
    return {
      decisions: entries.filter((e) => e.entity_type !== 'reversal_request' && isPostingSignoff(e)).sort(byDate),
      rejected: entries.filter((e) => e.action === 'rejected' && e.entity_type !== 'reversal_request').sort(byDate),
      corrections: entries.filter((e) => e.entity_type === 'reversal_request').sort(byDate),
      disputes: entries.filter((e) => e.action === 'disputed').sort(byDate),
      truncated,
    };
  }, [groupId, from, to]);
  const q = useQuery(fn, [groupId, from, to]);
  const counts = useMemo(() => (q.data ? {
    decisions: q.data.decisions.length,
    rejected: q.data.rejected.length,
    corrections: q.data.corrections.length,
    disputes: q.data.disputes.length,
  } : null), [q.data]);
  return { ...q, counts };
}

/* ---------------- One table per section ---------------- */
type Table = { title: string; head: string[]; rows: string[][]; widths: number[] };

function tables(data: AuditReportData, include: ReportSection[]): Table[] {
  const who = (e: AuditLogEntry) => `${e.actor?.full_name ?? ''}${e.actor_role ? ` (${roleLabel(e.actor_role)})` : ''}`;
  const withReason = (e: AuditLogEntry) => {
    const d = describe(e);
    return [stamp(e.created_at), d.title, who(e), d.reason ?? ''];
  };
  const all: Record<ReportSection, Table> = {
    decisions: {
      title: SECTION_LABEL.decisions,
      head: ['Date', 'Record', 'By'],
      widths: [1.2, 2.6, 1.6],
      rows: data.decisions.map((e) => [stamp(e.created_at), describe(e).title, who(e)]),
    },
    rejected: { title: SECTION_LABEL.rejected, head: ['Date', 'Record', 'Rejected by', 'Reason'], widths: [1.2, 2, 1.4, 2], rows: data.rejected.map(withReason) },
    corrections: { title: SECTION_LABEL.corrections, head: ['Date', 'What happened', 'By', 'Reason'], widths: [1.2, 2, 1.4, 2], rows: data.corrections.map(withReason) },
    disputes: {
      title: SECTION_LABEL.disputes,
      head: ['Date', 'Record', 'Raised by', 'Note'],
      widths: [1.2, 2, 1.4, 2],
      rows: data.disputes.map((e) => [stamp(e.created_at), describe(e).title, who(e), String((e.after_data as Record<string, unknown> | null)?.note ?? '')]),
    },
  };
  return include.map((k) => all[k]);
}

/** Builds the report PDF from already-loaded sections and opens the share sheet. */
export async function exportAuditReport({ groupName, period, data, include }: {
  groupName: string;
  period: ReportPeriod;
  data: AuditReportData;
  include: ReportSection[];
}) {
  const bytes = await buildSimplePdf({
    title: 'Audit report',
    subtitle: groupName,
    meta: [`${period.label} (${period.from} to ${period.to})`],
    blocks: tables(data, include).flatMap((t) => [
      { kind: 'heading' as const, text: t.title, count: t.rows.length },
      { kind: 'table' as const, head: t.head, rows: t.rows, widths: t.widths },
    ]),
  });
  await sharePdf(pdfFilename(`${groupName}-audit-report-${period.from}-to-${period.to}`), bytes);
}
