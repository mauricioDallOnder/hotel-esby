import { today, type Event, type Issue, type Status } from "./domain";
import { findingKind, standaloneIssueKind } from "./issueCategory";
import type { IssueFinding } from "./issueFindings";
import { issueRoom, normalizeIssueText } from "./roomIssueMatching";

export function maintenanceDetails(issue: Issue) {
  return { technician: issue.technician?.trim() || "", repairBy: issue.repairBy || "" };
}

export function eventStatus(event: Event, key?: string): Status {
  return event.status === "resolu" || !key ? event.status :
    event.findingStates?.find(state => state.key === key)?.status || event.status;
}

export function interventionLabel(previous: Event | undefined, event: Event, key?: string) {
  const archived = event.previous && event.previous !== "unchanged" ? event.previous : undefined;
  const before = previous ? eventStatus(previous, key) : archived?.roomFindings?.find(item => item.key === key)?.status ?? archived?.status;
  if (!before) return "Signalement";
  const after = eventStatus(event, key);
  if (before === "resolu" && after !== "resolu") return "Réouverture";
  if (before !== "resolu" && after === "resolu") return "Résolution";
  if (after === "en_cours" && before === "ouvert") return "Prise en charge";
  return event.inspectionId ? "Contrôle" : "Suivi";
}

function technicalItems(issue: Issue): (IssueFinding | undefined)[] {
  return issue.roomFindingsActive !== false && issue.roomFindings?.length
    ? issue.roomFindings.filter(item => findingKind(item) === "technical")
    : standaloneIssueKind(issue) === "technical" ? [undefined] : [];
}

// A type alone cannot distinguish two lamps or taps. Prefer the inventory reference,
// otherwise require the same normalized defect and detail in the same room.
function identity(issue: Issue, item?: IssueFinding) {
  const room = issueRoom(issue);
  if (!room) return;
  const type = item?.problemType || (item ? item.key : issue.problemType) || "other";
  const label = item ? item.label : issue.title;
  const detail = item ? item.description : issue.description;
  const text = normalizeIssueText(label + " " + (detail && !label.includes(detail) ? detail : ""));
  if (!text) return;
  const place = normalizeIssueText(issue.location).replace(/^(?:chambre |ch )?\d{3}\b/, "").trim();
  return JSON.stringify([room, place, type, item?.inventoryItem?.id || "", text]);
}

type Repair = { issue: Issue; day: string; at: string };
export function recurrenceIndex(issues: readonly Issue[]) {
  const repairs = new Map<string, Repair[]>();
  for (const issue of issues) {
    for (const item of technicalItems(issue)) {
      const id = identity(issue, item);
      if (!id) continue;
      const events = repairs.get(id) || [];
      issue.history.forEach((event, index) => {
        if (eventStatus(event, item?.key) !== "resolu" ||
            (index && eventStatus(issue.history[index - 1], item?.key) === "resolu")) return;
        if (event.inspectionDate || Number.isFinite(Date.parse(event.at)))
          events.push({ issue, day: event.inspectionDate || today(new Date(event.at)), at: event.inspectedAt || event.at });
      });
      if (events.length) repairs.set(id, events);
    }
  }
  return (issue: Issue, findingKey?: string) => {
    let count = 0;
    for (const item of technicalItems(issue)) {
      if (findingKey && item?.key !== findingKey) continue;
      issue.history.forEach((event, index) => {
        if (index && eventStatus(issue.history[index - 1], item?.key) === "resolu" && eventStatus(event, item?.key) !== "resolu") count++;
      });
      const recorded = issue.history[0]?.inspectedAt || issue.createdAt;
      for (const repair of repairs.get(identity(issue, item) || "") || []) {
        if (repair.issue.id === issue.id || issue.distinctFromIssueIds?.includes(repair.issue.id) ||
            repair.issue.distinctFromIssueIds?.includes(issue.id)) continue;
        if (repair.day < issue.date) count++;
        else if (repair.day === issue.date && Date.parse(repair.at) < Date.parse(recorded) &&
          today(new Date(repair.at)) === repair.day && today(new Date(recorded)) === issue.date) count++;
      }
    }
    return count;
  };
}

export function issueRecurrenceCount(issue: Issue, issues: readonly Issue[], findingKey?: string) {
  return recurrenceIndex(issues)(issue, findingKey);
}
