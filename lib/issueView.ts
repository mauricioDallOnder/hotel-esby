import type { Issue, Status } from "./domain";
import { findingKind, standaloneIssueKind, type IssueKind } from "./issueCategory";
import { aggregateFindingStatus, findingDetailsText, issueFindingStatus, type IssueFinding } from "./issueFindings";
import { recurrenceIndex } from "./maintenance";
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
  kind: "all" | IssueKind; category: string; from: string; to: string;
  sort: "recent" | "priority" | "oldest" | "updated";
  floor: string; room: string; occupancy: "all" | keyof typeof occupancyLabels;
  recurring: boolean;
};
export function issueSortOrder(kind: IssueFilters["kind"]) {
  return kind === "technical"
    ? ["recent", "priority", "oldest", "updated"] as const
    : ["priority", "oldest", "recent", "updated"] as const;
}

export function issueFiltersFor(kind: IssueFilters["kind"]): IssueFilters {
  return {
    query: "", status: "pending", priority: "all", kind, category: "all", from: "", to: "",
    sort: issueSortOrder(kind)[0], floor: "", room: "", occupancy: "all", recurring: false,
  };
}
export const defaultIssueFilters = issueFiltersFor("all");
const presets = [
  { id: "pending", label: "Non résolues", priority: "all", status: "pending" },
  { id: "critical", label: "Critiques ouvertes", priority: "critique", status: "pending" },
  { id: "ongoing", label: "En cours", priority: "all", status: "en_cours" },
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
    issue.reportedBy, ...issue.history.flatMap(e => [individual ? "" : e.note, e.actor])].join(" "));
  const tokens = new Set(text.split(" "));
  return words.every(word => /^\d+$/.test(word) ? tokens.has(word) : text.includes(word));
}

type Context = {
  availability?: ReadonlyMap<string, RoomAvailabilityState>;
  excludedCafards?: ReadonlySet<string>;
  recurrences?: ReturnType<typeof recurrenceIndex>;
};

function scopeCard(issue: Issue, findings: IssueFinding[], status: Status) {
  if (!findings.length) return issue;
  if (findings.length === issue.roomFindings?.length && status === issue.status) return issue;
  return { ...issue, roomFindings: findings, status, title: findings.map(item => item.label).join(" · "),
    description: findingDetailsText(findings) };
}

export type IssueGroup = {
  key: string;
  room?: string;
  items: { original: Issue; card: Issue }[];
};

// Keep the first matching issue's sort position and never split a room across pages.
// The filtered card is for display only. Edits always target its complete original.
function groupCards(filtered: Issue[], cards: Map<string, Issue>, kind: IssueFilters["kind"]) {
  const groups = new Map<string, IssueGroup>();
  for (const original of filtered) {
    const room = issueRoom(original);
    const key = kind === "technical" && room ? "room:" + room : original.id;
    const group = groups.get(key) || { key, room, items: [] };
    group.items.push({ original, card: cards.get(original.id)! });
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function issueView(issues: readonly Issue[], filters: IssueFilters, context: Context = {}) {
  const words = normalizeIssueText(filters.query).split(" ").filter(Boolean);
  const floor = roomGroups.find(group => group.label === filters.floor);
  const recurring = filters.recurring ? context.recurrences || recurrenceIndex(issues) : undefined;
  const rank = { critique: 0, haute: 1, normale: 2 };
  const counts = { pending: 0, critical: 0, ongoing: 0 };
  const cards = new Map<string, Issue>();
  const filtered = issues.filter(issue => {
    if (filters.category !== "all" && issue.category !== filters.category) return false;
    if (filters.from && issue.date < filters.from || filters.to && issue.date > filters.to) return false;
    const room = issueRoom(issue);
    if (filters.room && room !== filters.room || filters.floor === "shared" && room || floor && !floor.rooms.some(n => n === room)) return false;
    if (filters.occupancy !== "all" && (!room || occupancyOf(context.availability?.get(room)) !== filters.occupancy)) return false;

    const accepts = (kind: IssueKind) => (filters.kind === "all" || kind === filters.kind)
      && !(kind === "cafards" && context.excludedCafards?.has(issue.id));
    const structured = issue.roomFindingsActive !== false && !!issue.roomFindings?.length;
    const findings = structured ? issue.roomFindings!.filter(item => accepts(findingKind(item)) &&
      matchesSearch(issue, words, item) && (!recurring || recurring(issue, item.key))) : [];
    if (structured ? !findings.length : !accepts(standaloneIssueKind(issue)) || !matchesSearch(issue, words) || recurring && !recurring(issue)) return false;
    const states = findings.map(item => ({ status: issueFindingStatus(issue, item) }));
    const status = aggregateFindingStatus(states, issue.status);
    const pending = status !== "resolu";
    if (pending) {
      counts.pending++;
      if (issue.priority === "critique") counts.critical++;
      if (status === "en_cours") counts.ongoing++;
    }
    if (filters.priority !== "all" && issue.priority !== filters.priority) return false;
    const requested = filters.status;
    if (requested === "pending" && !pending) return false;
    if (requested !== "all" && requested !== "pending" && requested !== status) {
      const exact = findings.filter((_, index) => states[index].status === requested);
      if (!exact.length) return false;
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
    const next: IssueFilters = { ...filters, status: preset.status, priority: preset.priority };
    return { id: preset.id, label: preset.label, filters: next, count: counts[preset.id],
      selected: filters.status === next.status && filters.priority === next.priority };
  });
  return { filtered, shortcuts, cards, groups: groupCards(filtered, cards, filters.kind) };
}

export function selectIssues(issues: readonly Issue[], filters: IssueFilters) { return issueView(issues, filters).filtered; }
export function issueShortcuts(issues: readonly Issue[], filters: IssueFilters) { return issueView(issues, filters).shortcuts; }
