import { cafardStatusLabels, cafardTreatmentReminder, type CafardCase } from "./cafards";
import { daysSince } from "./roomRotation";
import { roomGroups } from "./rooms";

export const visitFilters = {
  pending: "En cours", all: "Tous les états", due: "Retours dus",
  ...cafardStatusLabels, review: "Historique à confirmer", recurrent: "Récidives fréquentes",
} as const;
export type VisitFilter = keyof typeof visitFilters;
export const deadlines = {
  all: "Toutes", overdue: "En retard", today: "Aujourd’hui", upcoming: "À venir", none: "Sans rappel",
} as const;
export type Deadline = keyof typeof deadlines;

const floors = new Map<string, string>(roomGroups.flatMap(group => group.rooms.map(room => [room, group.label] as const)));

export function cafardVisit(record: CafardCase, day: string) {
  const reminder = cafardTreatmentReminder(record, day);
  const delay = reminder ? daysSince(reminder.dueOn, day) : null;
  const deadline = delay === null ? "none" : delay > 0 ? "overdue" : delay === 0 ? "today" : "upcoming";
  const priority = deadline === "overdue" ? 0 : deadline === "today" ? 1 : record.status === "signale" ? 2
    : record.status === "resolu" ? 5 : !reminder || record.needsReview ? 3 : 4;
  const color = (["error", "warning", "error", "warning", "info", "success"] as const)[priority];
  const repeated = (record.recurrenceCount ?? 0) >= 2;
  return { record, floor: floors.get(record.room), reminder, deadline, delay, priority, color, repeated };
}
export type CafardVisit = ReturnType<typeof cafardVisit>;

export function compareVisits(a: CafardVisit, b: CafardVisit) {
  return a.priority - b.priority || (a.reminder?.dueOn || "").localeCompare(b.reminder?.dueOn || "") ||
    a.record.room.localeCompare(b.record.room);
}

export function matchesVisit({ record, reminder, repeated }: CafardVisit, filter: VisitFilter): boolean {
  switch (filter) {
    case "all": return true;
    case "pending": return record.status !== "resolu";
    case "due": return !!reminder?.due;
    case "review": return !!record.needsReview;
    case "recurrent": return repeated;
    default: return record.status === filter;
  }
}
