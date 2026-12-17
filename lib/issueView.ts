import { issueResponsible, today, type Issue, type Status } from "./domain";
import { findingKind, standaloneIssueKind, type IssueKind } from "./issueCategory";
import { aggregateFindingStatus, findingDetailsText, issueFindingStatus, type IssueFinding } from "./issueFindings";
import { maintenanceDetails, recurrenceIndex } from "./maintenance";
import type { RoomAvailabilityState } from "./roomAvailabilityView";
import { issueRoom, normalizeIssueText } from "./roomIssueMatching";
import { daysSince } from "./roomRotation";
import { roomGroups } from "./rooms";

export const occupancyLabels = { occupied: "Occupée", free: "Libre", works: "En travaux", unknown: "Occupation inconnue" };
export function occupancyOf(state?: RoomAvailabilityState): keyof typeof occupancyLabels {
  return state?.free === undefined ? "unknown" : !state.free ? "occupied" : state.vacancyReason === "works" ? "works" : "free";
}
export type IssueFilters = {
  query: string; status: "all" | "pending" | Status; priority: "all" | Issue["priority"];
  kind: "all" | IssueKind; category: string; unassigned: boolean; from: string; to: string;
  sort: "priority" | "oldest" | "recent" | "updated";
  floor: string; room: string; occupancy: "all" | keyof typeof occupancyLabels;
  deadline: "all" | "overdue" | "today" | "upcoming" | "none" | "queue";
  recurring: boolean; technician: string;
};
export const defaultIssueFilters: IssueFilters = {
  query: "", status: "pending", priority: "all", kind: "all", category: "all", unassigned: false, from: "", to: "",
  sort: "priority", floor: "", room: "", occupancy: "all", deadline: "all", recurring: false, technician: "",
};
const presets = [
  { id: "pending", label: "Non résolues", priority: "all", unassigned: false },
  { id: "critical", label: "Critiques ouvertes", priority: "critique", unassigned: false },
  { id: "unassigned", label: "Sans responsable", priority: "all", unassigned: true },
] as const;
export function issueAge(issue: Pick<Issue, "date">, day: string) {
  const age = daysSince(issue.date, day);
  return Number.isFinite(age) ? Math.max(0, age) : undefined;
}
export function lastIntervention(issue: Issue) { return issue.history.length > 1 || issue.history[0]?.previous ? issue.history.at(-1) : undefined; }

function matchesSearch(issue: Issue, words: string[], finding?: IssueFinding) {
  if (!words.length) return true;
  // A grouped description and its general notes may name every defect. Only
  // search the individual item and shared identifiers when scoping its status.
  const individual = finding && issue.roomFindings!.length > 1;
  const detail = individual ? [finding.label, finding.description] : [issue.title, issue.description, finding?.label, finding?.description];
  const text = normalizeIssueText([issue.room, issue.location, ...detail, issue.category, finding?.inventoryItem?.number,
    issueResponsible(issue), issue.assignee, issue.reportedBy, issue.technician,
    ...issue.history.flatMap(e => [individual ? "" : e.note, e.actor, e.assignee, e.technician])].join(" "));
  const tokens = new Set(text.split(" "));
  return words.every(word => /^\d+$/.test(word) ? tokens.has(word) : text.includes(word));
}

type Context = {
  availability?: ReadonlyMap<string, RoomAvailabilityState>;
  day?: string;
  excludedCafards?: ReadonlySet<string>;
  recurrences?: ReturnType<typeof recurrenceIndex>;
};

function scopeCard(issue: Issue, findings: IssueFinding[], status: Status) {
  if (!findings.length) return issue;
  if (findings.length === issue.roomFindings?.length && status === issue.status) return issue;
  return { ...issue, roomFindings: findings, status, title: findings.map(item => item.label).join(" · "),
    description: findingDetailsText(findings) };
}

function matchesDeadline(issue: Issue, deadline: IssueFilters["deadline"], day: string) {
  const by = issue.repairBy;
  switch (deadline) {
    case "queue": return issue.priority === "critique" || !!by && by <= day;
    case "today": return by === day;
    case "overdue": return !!by && by < day;
    case "upcoming": return !!by && by > day;
    case "none": return !by;
    case "all": return true;
  }
}

export function issueView(issues: readonly Issue[], filters: IssueFilters, context: Context = {}) {
  const words = normalizeIssueText(filters.query).split(" ").filter(Boolean);
  const day = context.day || today();
  const floor = roomGroups.find(group => group.label === filters.floor);
  const recurring = filters.recurring ? context.recurrences || recurrenceIndex(issues) : undefined;
  const rank = { critique: 0, haute: 1, normale: 2 };
  const counts = { pending: 0, critical: 0, unassigned: 0, queue: 0 };
  const cards = new Map<string, Issue>();
  const filtered = issues.filter(issue => {
    if (filters.category !== "all" && issue.category !== filters.category) return false;
    if (filters.from && issue.date < filters.from || filters.to && issue.date > filters.to) return false;
    const room = issueRoom(issue);
    if (filters.room && room !== filters.room || filters.floor === "shared" && room || floor && !floor.rooms.some(n => n === room)) return false;
    if (filters.occupancy !== "all" && (!room || occupancyOf(context.availability?.get(room)) !== filters.occupancy)) return false;
    const { technician } = maintenanceDetails(issue);
    if (filters.technician && (filters.technician === "missing" ? !!technician : technician !== filters.technician)) return false;

    const accepts = (kind: IssueKind) => (filters.kind === "all" || kind === filters.kind)
      && !(kind === "cafards" && context.excludedCafards?.has(issue.id));
    const structured = issue.roomFindingsActive !== false && !!issue.roomFindings?.length;
    const findings = structured ? issue.roomFindings!.filter(item => accepts(findingKind(item)) &&
      matchesSearch(issue, words, item) && (!recurring || recurring(issue, item.key))) : [];
    if (structured ? !findings.length : !accepts(standaloneIssueKind(issue)) || !matchesSearch(issue, words) || recurring && !recurring(issue)) return false;
    const states = findings.map(item => ({ status: issueFindingStatus(issue, item) }));
    const status = aggregateFindingStatus(states, issue.status);
    const pending = status !== "resolu";
    const unassigned = !issueResponsible(issue);
    if (pending && matchesDeadline(issue, "queue", day)) counts.queue++;
    if (filters.deadline !== "all" && filters.deadline !== "queue" && (!pending || !matchesDeadline(issue, filters.deadline, day))) return false;
    if (pending) {
      counts.pending++;
      if (issue.priority === "critique") counts.critical++;
      if (unassigned) counts.unassigned++;
    }
    if (filters.deadline === "queue" && (!pending || !matchesDeadline(issue, "queue", day))) return false;
    if (filters.priority !== "all" && issue.priority !== filters.priority || filters.unassigned && !unassigned) return false;
    const requested = filters.status;
    if (requested === "pending" && !pending) return false;
    if (requested !== "all" && requested !== "pending" && requested !== status) {
      const exact = findings.filter((_, index) => states[index].status === requested);
      if (!exact.length || filters.deadline !== "all" && requested === "resolu") return false;
      cards.set(issue.id, scopeCard(issue, exact, requested));
    } else cards.set(issue.id, scopeCard(issue, findings, status));
    return true;
  }).sort((a, b) => {
    if (filters.sort === "recent") return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
    if (filters.sort === "updated") return Number(!!lastIntervention(b)) - Number(!!lastIntervention(a)) ||
      (lastIntervention(b)?.at || b.updatedAt).localeCompare(lastIntervention(a)?.at || a.updatedAt) || a.id.localeCompare(b.id);
    const byAge = (a.date || "9999").localeCompare(b.date || "9999") || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    if (filters.sort === "oldest") return byAge;
    return Number(cards.get(a.id)?.status === "resolu") - Number(cards.get(b.id)?.status === "resolu") ||
      rank[a.priority] - rank[b.priority] || byAge;
  });
  const shortcuts = presets.map(preset => {
    const next: IssueFilters = { ...filters, status: "pending", priority: preset.priority, unassigned: preset.unassigned,
      deadline: filters.deadline === "queue" ? "all" : filters.deadline };
    return { id: preset.id, label: preset.label, filters: next, count: counts[preset.id],
      selected: filters.deadline === next.deadline && filters.status === next.status && filters.priority === next.priority && filters.unassigned === next.unassigned };
  });
  return { filtered, shortcuts, cards, queueCount: counts.queue };
}

export function selectIssues(issues: readonly Issue[], filters: IssueFilters) { return issueView(issues, filters).filtered; }
export function issueShortcuts(issues: readonly Issue[], filters: IssueFilters) { return issueView(issues, filters).shortcuts; }
