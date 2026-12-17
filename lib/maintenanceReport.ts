import { displayDate, priorities, today, type Issue, type Status } from "./domain";
import { maintenanceDetails } from "./maintenance";
import type { ReportRow } from "./reportData";

type Deadline = "overdue" | "today" | "upcoming" | "unscheduled" | "resolved";
export type MaintenanceReportDetail = {
  pending: number;
  completed: number;
  recurrent: number;
  deadline: Deadline;
  repairBy: string;
};

/** Multi-finding tickets keep one gallery, but each repair has its own outcome. */
export function maintenanceReportDetail(
  issue: Issue, selected: readonly { status: Status; recurrences: number }[], end: string,
) {
  const { technician, repairBy } = maintenanceDetails(issue);
  const pending = selected.filter(item => item.status !== "resolu").length;
  const deadline: Deadline = !pending ? "resolved" : !repairBy ? "unscheduled"
    : repairBy < end ? "overdue" : repairBy === end ? "today" : "upcoming";
  const maintenance: MaintenanceReportDetail = {
    pending, completed: selected.length - pending, repairBy, deadline,
    recurrent: selected.filter(item => item.recurrences > 0).length,
  };
  const date = displayDate(repairBy);
  const labels = {
    overdue: `En retard · Échéance du ${date}`,
    today: `À traiter le ${date}`,
    upcoming: `Échéance à venir le ${date}`,
    unscheduled: "Sans échéance",
    resolved: repairBy ? `Échéance fixée au ${date}` : "",
  };
  const last = issue.history.length > 1 || issue.history[0]?.previous ? issue.history.at(-1) : undefined;
  const lines = [
    technician ? `Technicien · ${technician}` : "Technicien non renseigné",
    labels[deadline],
    pending && last ? `Dernière intervention le ${displayDate(today(new Date(last.at)))} · ${last.actor}` : "",
  ].filter(Boolean);
  return { maintenance, lines };
}

export function maintenanceReportSummary(rows: readonly ReportRow[]) {
  const priority = { critique: 0, haute: 0, normale: 0 };
  const due = { overdue: 0, today: 0, upcoming: 0, unscheduled: 0, resolved: 0 };
  let pending = 0, completed = 0, recurrent = 0;
  for (const { maintenance, issue } of rows) {
    if (!maintenance) continue;
    pending += maintenance.pending;
    completed += maintenance.completed;
    recurrent += maintenance.recurrent;
    priority[issue.priority] += maintenance.pending;
    due[maintenance.deadline] += maintenance.pending;
  }
  return {
    metrics: [
      { label: "Problèmes en attente", count: pending },
      { label: "En retard", count: due.overdue },
      { label: "Échéances à venir", count: due.upcoming },
      { label: "Résolus sur la période", count: completed },
    ],
    notes: [
      "Priorités en attente · " + (Object.keys(priorities) as Issue["priority"][]).map(key => `${priorities[key]} ${priority[key]}`).join(" · "),
      `Échéance du jour ${due.today} · Sans échéance ${due.unscheduled} · Problèmes récurrents ${recurrent}`,
    ],
  };
}

export function compareMaintenanceRows(a: ReportRow, b: ReportRow) {
  const priority = { critique: 0, haute: 1, normale: 2 };
  const deadline = { overdue: 0, today: 1, upcoming: 2, unscheduled: 3, resolved: 4 };
  const left = a.maintenance!, right = b.maintenance!;
  return Number(!left.pending) - Number(!right.pending) ||
    priority[a.issue.priority] - priority[b.issue.priority] ||
    deadline[left.deadline] - deadline[right.deadline] ||
    left.repairBy.localeCompare(right.repairBy) || a.issue.date.localeCompare(b.issue.date) ||
    a.issue.location.localeCompare(b.issue.location);
}
