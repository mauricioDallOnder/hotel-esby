import type { Issue } from "./domain";
import { defaultIssueFilters, selectIssues } from "./issueView";
import { roomAvailabilityCounts, type RoomAvailabilityState } from "./roomAvailabilityView";
import { hasObstructedHeater, issueRoom } from "./roomIssueMatching";
import { daysSince, poorConditionFollowUpDays, type roomRotation } from "./roomRotation";
import { searchRooms } from "./roomSearch";
import { rooms, type RoomEntry, type RoomInspection } from "./rooms";

type Rotation = ReturnType<typeof roomRotation>;
type Flags = { technical: number; room_clutter: number; urgency?: "Incendie" | "Critique" | "Haute" };

/** Match the active findings of each maintenance view, including mixed issues. */
export function checklistIssues(issues: Issue[]) {
  const flags = new Map<string, Flags>(rooms.map(room => [room, { technical: 0, room_clutter: 0 }]));
  for (const kind of ["technical", "room_clutter"] as const) {
    for (const issue of selectIssues(issues, { ...defaultIssueFilters, kind })) {
      const state = flags.get(issueRoom(issue) || "");
      if (!state) continue;
      state[kind]++;
      if (hasObstructedHeater(issue)) state.urgency = "Incendie";
      else if (issue.priority === "critique" && state.urgency !== "Incendie") state.urgency = "Critique";
      else if (issue.priority === "haute" && !state.urgency) state.urgency = "Haute";
    }
  }
  return flags;
}

export const checklistTasks = {
  target: "Tournée du jour", due: "À contrôler", priority: "Prioritaires", partial: "Visites partielles du jour",
  done: "Faits aujourd’hui", deferred: "Reportées", problems: "Problèmes techniques", cafards: "Suivi des cafards",
  uncovered: "Contrôle complet à prévoir", never: "Sans contrôle complet", overdue: "En retard",
} as const;
export type ChecklistTask = keyof typeof checklistTasks;

export function checklistView(input: {
  day: string; states: ReadonlyMap<string, RoomAvailabilityState>;
  latest: ReadonlyMap<string, RoomInspection | RoomEntry>;
  rotation: Rotation; deferred: string[]; activeCafards: Set<string>; issues: ReturnType<typeof checklistIssues>;
  typeFor: (room: string) => string; search: string; group: string; roomType: string;
  task: ChecklistTask | "all"; filter: keyof ReturnType<typeof roomAvailabilityCounts>;
}) {
  const { states, day, latest, rotation, issues, task, filter, roomType, typeFor } = input;
  const { groups, exact, related } = searchRooms(states, day, input.search, input.group);
  // Keep the alerts of vacant rooms visible without adding them to the progress or quota.
  const followUps = new Set(rotation.priorityRooms);
  for (const [room, observation] of latest) {
    if (states.get(room)?.free && observation.condition === "mauvais" && daysSince(observation.date, day) >= poorConditionFollowUpDays)
      followUps.add(room);
  }
  const tasks: Record<ChecklistTask, Set<string>> = {
    target: new Set(rotation.plan), due: new Set(rotation.due), partial: new Set(rotation.partialToday),
    done: new Set(rotation.done), deferred: new Set(input.deferred), cafards: input.activeCafards,
    priority: new Set(rooms.filter(n => issues.get(n)?.urgency || followUps.has(n))),
    problems: new Set(rooms.filter(n => issues.get(n)?.technical)),
    never: new Set(rotation.neverRooms), overdue: new Set(rotation.overdueRooms),
    uncovered: new Set([...rotation.neverRooms, ...rotation.overdueRooms, ...rotation.dueToday]),
  };
  const scoped = groups.flatMap(group => group.rooms).filter(n => !roomType || typeFor(n) === roomType);
  const matchesTask = (n: string) => task === "all" || tasks[task].has(n);
  const counts = roomAvailabilityCounts(states, scoped.filter(matchesTask));
  const byOccupation = scoped.filter(n => {
    const state = states.get(n);
    if (filter === "occupied") return state?.free === false;
    if (filter === "unknown") return state?.free === undefined;
    if (filter === "free") return state?.vacancyReason === "available";
    if (filter === "works") return state?.vacancyReason === "works";
    return true;
  });
  const taskOptions = (Object.keys(checklistTasks) as ChecklistTask[]).map(key => ({
    key, label: checklistTasks[key], count: byOccupation.filter(n => tasks[key].has(n)).length,
  }));
  const visible = new Set(byOccupation.filter(matchesTask));
  const outsideTour = [...visible].filter(n => states.get(n)?.free);
  const visibleGroups = groups.map(group => ({ ...group, rooms: group.rooms.filter(n => visible.has(n) && !states.get(n)?.free) }))
    .filter(group => group.rooms.length);
  return { visibleGroups, outsideTour, taskOptions, tasks, counts, visibleCount: visible.size, exact, related, followUps };
}
