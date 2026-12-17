import { displayDate, priorities, today, type Issue, type Status } from "./domain";
import type { ReportRow } from "./reportData";

export type MaintenanceReportDetail = {
  pending: number;
  completed: number;
  recurrent: number;
};

/** Multi-finding tickets keep one gallery, but each repair has its own outcome. */
export function maintenanceReportDetail(
  issue: Issue, selected: readonly { status: Status; recurrences: number }[],
) {
  const pending = selected.filter(item => item.status !== "resolu").length;
  const maintenance: MaintenanceReportDetail = {
    pending, completed: selected.length - pending,
    recurrent: selected.filter(item => item.recurrences > 0).length,
  };
  const last = issue.history.length > 1 || issue.history[0]?.previous ? issue.history.at(-1) : undefined;
  const reporter = issue.reportedBy?.trim();
  const lines = [
    reporter ? "Signalé par · " + reporter : "",
    pending && last ? "Dernière intervention le " + displayDate(today(new Date(last.at))) + " · " + last.actor : "",
  ].filter(Boolean);
  return { maintenance, lines };
}

export function maintenanceReportSummary(rows: readonly ReportRow[]) {
  const priority = { critique: 0, haute: 0, normale: 0 };
  let pending = 0, completed = 0, recurrent = 0;
  for (const { maintenance, issue } of rows) {
    if (!maintenance) continue;
    pending += maintenance.pending;
    completed += maintenance.completed;
    recurrent += maintenance.recurrent;
    priority[issue.priority] += maintenance.pending;
  }
  return {
    metrics: [
      { label: "Problèmes en attente", count: pending },
      { label: "Résolus sur la période", count: completed },
      { label: "Problèmes récurrents", count: recurrent },
    ],
    notes: [
      "Priorités en attente · " + (Object.keys(priorities) as Issue["priority"][]).map(key => priorities[key] + " " + priority[key]).join(" · "),
    ],
  };
}

export function compareMaintenanceRows(a: ReportRow, b: ReportRow) {
  const priority = { critique: 0, haute: 1, normale: 2 };
  return Number(!a.maintenance!.pending) - Number(!b.maintenance!.pending) ||
    priority[a.issue.priority] - priority[b.issue.priority] ||
    (a.issue.date || "9999").localeCompare(b.issue.date || "9999") || a.issue.location.localeCompare(b.issue.location);
}
