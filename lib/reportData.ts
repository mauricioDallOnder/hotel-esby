import { displayDate, priorities, statuses, today, type Event, type Issue, type State, type Status } from "./domain";
import { findingKind, standaloneIssueKind } from "./issueCategory";
import { aggregateFindingStatus, findingDetailsText, issueFindingStatus, type IssueFinding } from "./issueFindings";
import { issueSnapshotAt } from "./issueSnapshot";
import { eventStatus, recurrenceIndex } from "./maintenance";
import { compareMaintenanceRows, maintenanceReportDetail, maintenanceReportSummary, type MaintenanceReportDetail } from "./maintenanceReport";
import { cafardReportRows, cafardReportSummary, type CafardReportDetail } from "./cafardReport";
import { cafardStatusLabels } from "./cafards";
import type { ReportPhoto } from "./reportPhotos";
export { reportPhotos, indexReportPhotos, type ReportPhoto } from "./reportPhotos";

export type ReportScope = keyof typeof reportScopes;
export type ReportKind = "daily" | "monthly";
export const cafardReportFilters = { all: "Tous les suivis", open: "En cours (non résolus)" } as const;
export type CafardReportFilter = keyof typeof cafardReportFilters;

export const reportScopes = {
  all: { label: "Tous les problèmes à traiter", heading: "Problèmes à traiter", empty: "Aucun problème en attente." },
  technical: { label: "Problèmes techniques", heading: "Problèmes techniques à traiter", empty: "Aucun problème technique en attente." },
  maintenance: { label: "Suivi de la maintenance", heading: "Suivi de la maintenance", empty: "Aucun problème technique en attente ou résolu sur la période." },
  room_clutter: { label: "Chambres encombrées", heading: "Chambres encombrées", empty: "Aucune chambre encombrée en attente." },
  cafards: { label: "Suivi des cafards", heading: "Suivi des cafards", empty: "Aucun historique de cafards à cette date." },
  resolved: { label: "Problèmes résolus", heading: "Problèmes résolus sur la période", empty: "Aucun problème résolu sur la période." },
  complete: { label: "Rapport complet", heading: "Rapport complet des problèmes", empty: "Aucun problème en attente ou résolu sur la période." },
} as const;

export function dailyIssues(state: State, date: string): Issue[] {
  const linked = new Set(state.inspections.filter(inspection => inspection.date === date)
    .flatMap(inspection => inspection.checks.map(check => check.issueId)));
  return state.issues.filter(issue => issue.date <= date).map(issue => issueSnapshotAt(issue, date).issue)
    .filter(issue => issue.date === date || issue.status !== "resolu" || linked.has(issue.id) ||
      issue.history.some(event => today(new Date(event.at)) === date));
}

export function reportPeriodEnd(kind: ReportKind, period: string, currentDay = today()): string {
  if (kind === "daily") return period;
  // A monthly report in progress must not label a future verification as overdue.
  if (period === currentDay.slice(0, 7)) return currentDay;
  const [year, month] = period.split("-").map(Number);
  return `${period}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`;
}

type DatedEvent = { event: Event; day: string };
type Resolution = { event?: Event; day: string };
export type ReportRow = {
  issue: Issue;
  title: string;
  description: string;
  status: Status;
  photos?: ReportPhoto[];
  cafard?: CafardReportDetail;
  maintenance?: MaintenanceReportDetail;
  unavailable?: boolean;
};

export function reportSummary(rows: readonly ReportRow[], scope: ReportScope, end: string, cafardFilter: CafardReportFilter = "all") {
  if (scope === "maintenance") {
    return { title: `Situation des réparations au ${displayDate(end)}`, ...maintenanceReportSummary(rows) };
  }
  if (scope === "cafards") return cafardOverview(rows, end, cafardFilter);
  return null;
}

export function cafardOverview(rows: readonly ReportRow[], end: string, filter: CafardReportFilter) {
  const { metrics, other } = cafardReportSummary(rows, filter);
  const dueRooms = rows.filter(row => row.cafard?.due).map(row => row.issue.room);
  return {
    title: `Situation des chambres au ${displayDate(end)}`, metrics,
    selection: cafardReportFilters[filter],
    empty: filter === "open" ? "Aucun suivi en cours à cette date." : reportScopes.cafards.empty,
    dueRooms: dueRooms.length ? (dueRooms.length === 1 ? "Chambre à vérifier" : "Chambres à vérifier") + " · " + dueRooms.join(", ") : "",
    notes: other ? [`Signalements sans suivi de chambre · ${other}`] : [],
  };
}

/** Same room heading and intervention log in the preview and the text-only PDF. */
export function cafardSection({ issue, title, description, status, cafard, unavailable }: ReportRow) {
  const reminder = cafard?.dueOn && ((cafard.due ? "Vérification à faire depuis le " : "Vérification prévue le ") + displayDate(cafard.dueOn));
  const state = cafard ? cafardStatusLabels[cafard.status] : statuses[status];
  const flags = [
    cafard?.recurrent && "Récidive",
    (cafard?.needsReview || unavailable) && "Historique à confirmer",
  ].filter(Boolean).join(" · ");
  const events = cafard?.history?.length ? cafard.history : [{
    date: issue.date,
    action: title,
    actor: issue.reportedBy,
    notes: description === title ? "" : description,
  }];
  return { location: issue.location, state, reminder, flags, events };
}

export function reportRowCaption({ issue, status, cafard, unavailable }: ReportRow, scope: ReportScope) {
  const withStatus = scope === "complete" || scope === "resolved" || scope === "cafards" || scope === "maintenance";
  const date = issue.date ? "Constat du " + displayDate(issue.date) : "Date du constat inconnue";
  const caption = cafard ? issue.date ? "Détection du " + displayDate(issue.date) : "Date de détection inconnue"
    : [issue.location, date, withStatus && statuses[status], scope === "maintenance" && `Priorité ${priorities[issue.priority].toLowerCase()}`]
      .filter(Boolean).join(" · ");
  return unavailable ? caption + " · Version historique incomplète. Les champs non archivés reprennent la fiche actuelle." : caption;
}

// A later note on a closed item is not another resolution. A reopening
// starts a new interval, independently for each finding in a grouped issue.
function resolutionSince(history: DatedEvent[], start: string, key?: string) {
  let resolution: DatedEvent | undefined;
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (eventStatus(entry.event, key) !== "resolu") break;
    if (entry.day < start) return;
    resolution = entry;
  }
  return resolution;
}

export function reportRows(state: State, kind: ReportKind, period: string, scope: ReportScope, cafardFilter: CafardReportFilter = "all"): ReportRow[] {
  const end = reportPeriodEnd(kind, period);
  const start = kind === "daily" ? period : period + "-01";
  const rows: ReportRow[] = [];
  const snapshots = state.issues.filter(issue => issue.date <= end).map(issue => issueSnapshotAt(issue, end));
  const recurrence = scope === "maintenance" ? recurrenceIndex(snapshots.map(snapshot => snapshot.issue)) : undefined;
  const openCafards = scope === "cafards" && cafardFilter === "open";
  const cafards = cafardReportRows(state, start, end, scope, snapshots, cafardFilter);
  for (const { issue, unavailable } of snapshots) {
    if (cafards.replacedIssueIds.has(issue.id)) continue;
    const history = issue.history.map(event => ({ event, day: today(new Date(event.at)) }));
    const updated = new Date(issue.updatedAt);
    const updatedDay = Number.isFinite(updated.getTime()) ? today(updated) : undefined;
    const currentByEnd = !!updatedDay && updatedDay <= end;
    const last = history.at(-1)?.event;
    const status = last?.status ?? issue.status;
    const findings = issue.roomFindingsActive === false ? [] : issue.roomFindings ?? [];
    const row: ReportRow = { issue, title: issue.title, description: issue.description, status, unavailable };
    const mixedCafards = cafards.mixedIssueIds.has(issue.id);

    const categoryOnly = scope === "technical" || scope === "room_clutter";
    const category = scope === "maintenance" ? "technical" : categoryOnly || scope === "cafards" ? scope : null;
    if ((categoryOnly || scope === "all") && status === "resolu") continue;
    const sections: string[] = [];
    const selectedStates: { status: Status; recurrences: number }[] = [];
    const resolutions = new Map<Resolution, string[]>();
    const legacyResolution = !issue.history.length && updatedDay && currentByEnd && updatedDay >= start
      ? { day: updatedDay } : undefined;
    // Manual reports have one item. Structured checklists can contain
    // several distinct categories and resolution dates under one issue ID.
    const items: (IssueFinding | undefined)[] = findings.length ? findings : [undefined];
    for (const finding of items) {
      if (mixedCafards && finding && findingKind(finding) === "cafards") continue;
      // Cafards without a known room (for example a common area) cannot
      // become a room case. Retain the original finding and its own status.
      if (category && (finding ? findingKind(finding) : standaloneIssueKind(issue)) !== category) continue;
      const itemStatus = finding ? last?.findingStates ? eventStatus(last, finding.key) : issueFindingStatus({ status }, finding) : status;
      if (itemStatus === "resolu" && (categoryOnly || scope === "all" || openCafards)) continue;
      if (itemStatus !== "resolu" && scope === "resolved") continue;
      const resolution = itemStatus === "resolu" ? resolutionSince(history, start, finding?.key) ?? legacyResolution : undefined;
      if (itemStatus === "resolu" && !resolution) continue;
      const recurrences = recurrence?.(issue, finding?.key) ?? 0;
      const text = finding ? findingDetailsText([finding]) : issue.description;
      const detail = recurrences ? `${text} · ${recurrences} récidive${recurrences > 1 ? "s" : ""}` : text;
      if (resolution) {
        const details = resolutions.get(resolution);
        if (details) details.push(detail);
        else resolutions.set(resolution, [detail]);
      } else {
        sections.push((scope === "complete" || scope === "maintenance") && finding ? `${statuses[itemStatus]} · ${detail}` : detail);
      }
      selectedStates.push({ status: itemStatus, recurrences });
    }
    if (!selectedStates.length) continue;
    const partial = selectedStates.length < items.length;
    const useHistoricalDetails = findings.length > 0 && unavailable;
    if (partial || useHistoricalDetails) row.title = `Constat · ${issue.location}`;
    for (const [{ day, event }, details] of resolutions) {
      const heading = event ? `Résolu le ${displayDate(day)} · ${event.actor}`
        : `Fiche résolue · Dernière mise à jour le ${displayDate(day)} (date de résolution inconnue)`;
      sections.push([heading, ...details, event?.note].filter(Boolean).join("\n"));
    }
    if ((scope === "complete" || (scope === "maintenance" && !partial)) && !unavailable && findings.length) {
      // Checklist descriptions start with generated finding labels. Keep the
      // inspector's additional observations without repeating those labels.
      const findingLines = new Set(findings.flatMap(finding =>
        [finding.label, finding.description || "", findingDetailsText([finding])].flatMap(text => text.split("\n").map(line => line.trim()))));
      const notes = issue.description.split("\n").filter(line => line.trim() && !findingLines.has(line.trim()));
      if (notes.length) sections.push(notes.join("\n"));
    }
    if (scope === "maintenance") {
      const { maintenance, lines } = maintenanceReportDetail(issue, selectedStates);
      row.maintenance = maintenance;
      sections.unshift(...lines);
    }
    if ((scope !== "all" && !categoryOnly) || partial || useHistoricalDetails) row.description = sections.join("\n");
    row.status = aggregateFindingStatus(selectedStates, status);
    if (scope === "cafards") row.photos = [];
    rows.push(row);
  }
  if (scope === "maintenance") return rows.sort(compareMaintenanceRows);
  return scope === "cafards" ? cafards.rows.concat(rows) : rows.concat(cafards.rows);
}

export function reportPendingIssues(state: State, kind: ReportKind, period: string, scope: "all" | "technical" | "room_clutter" = "all"): Issue[] {
  return reportRows(state, kind, period, scope).map(row => row.issue);
}
