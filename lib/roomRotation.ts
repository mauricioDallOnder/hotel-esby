import { latestRoomRecords, roomChecks, roomGroups, rooms, type RoomEntry, type RoomInspection } from "./rooms";

type Record = RoomEntry | RoomInspection;
export const dailyRoomGoal = 20;
export const poorConditionFollowUpDays = 4;
export const roomFloor: ReadonlyMap<string, string> = new Map(roomGroups.flatMap(floor =>
  floor.rooms.map(room => [room, floor.label] as const)));
export type RoomRotationDetail = {
  room: string;
  /** Date of the last complete inspection; partial observations never reset it. */
  lastComplete?: string;
  dueOn?: string;
  regularDueOn?: string;
  followUpOn?: string;
  /** The bad-condition follow-up is waiting; a missing full inspection may still be due. */
  waitingUntil?: string;
  reason: "never" | "overdue" | "followup" | "scheduled" | "done";
};
export function daysSince(date: string, day: string) {
  return Math.floor((Date.parse(day + "T12:00:00Z") - Date.parse(date + "T12:00:00Z")) / 86_400_000);
}

function addCalendarDays(date: string, days: number) {
  return new Date(Date.parse(date + "T12:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

export function completeRoomInspection(record: Record) {
  const version = record.schemaVersion ?? 1;
  const required = roomChecks.filter(c => c.key !== "room_clutter" || version >= 6)
    .filter(c => c.key !== "radiator_clear" || version >= 5)
    .filter(c => c.key !== "door_closer" || version >= 4)
    .filter(c => c.key !== "door_handle_clear" || version >= 2);
  return required.every(c => record.checks.some(check => check.key === c.key && check.result !== "non_verifie" &&
    (!["radiator_clear", "room_clutter"].includes(check.key) || check.result === "ok" || check.result === "probleme"))) &&
    record.microwave !== "non_verifie" && (version < 4 || (typeof record.occupied === "boolean" && !!record.bugs && record.bugs !== "non_verifie"));
}

export function nextPlannedRoom(plan: string[], partialToday: string[], currentRoom?: string) {
  return plan.find(room => room !== currentRoom && !partialToday.includes(room)) ?? plan.find(room => room !== currentRoom);
}

export function roomRotation(history: Record[], day: string, dailyGoal = dailyRoomGoal, intervalDays = 7, deferred: string[] = [], eligibleRooms: readonly string[] = rooms) {
  const selected = new Set(eligibleRooms);
  const eligible = rooms.filter(room => selected.has(room));
  const goal = Math.min(eligible.length, Math.max(1, Math.floor(dailyGoal) || dailyRoomGoal));
  const interval = Math.max(1, Math.min(60, Math.floor(intervalDays) || 7));
  const current = history.filter(r => r.date <= day);
  const complete = current.filter(completeRoomInspection);
  const latestComplete = latestRoomRecords(complete);
  // A newer partial visit can report deterioration or improvement without completing the rotation.
  const latest = latestRoomRecords(current);
  const completedToday = new Set(complete.filter(record => record.date === day).map(record => record.room));
  const done = eligible.filter(room => completedToday.has(room));
  const partialToday = eligible.filter(room => latest.get(room)?.date === day && !completedToday.has(room));
  const attempted = new Set(partialToday);
  const byRoom = new Map<string, RoomRotationDetail>(eligible.map(room => {
    const lastComplete = latestComplete.get(room)?.date;
    const observation = latest.get(room);
    const regularDueOn = lastComplete ? addCalendarDays(lastComplete, interval) : undefined;
    const followUpOn = observation?.condition === "mauvais" ? addCalendarDays(observation.date, poorConditionFollowUpDays) : undefined;
    const dueOn = regularDueOn && followUpOn && followUpOn < regularDueOn ? followUpOn : regularDueOn;
    const waitingUntil = followUpOn && followUpOn > day ? followUpOn : undefined;
    const reason: RoomRotationDetail["reason"] = completedToday.has(room) ? "done" : !lastComplete ? "never"
      : regularDueOn! <= day ? "overdue" : followUpOn && followUpOn <= day ? "followup" : "scheduled";
    return [room, { room, lastComplete, dueOn, regularDueOn, followUpOn, waitingUntil, reason }];
  }));
  const priorityRooms = eligible.filter(room => {
    const followUpOn = byRoom.get(room)!.followUpOn;
    return !!followUpOn && followUpOn <= day && !completedToday.has(room);
  });
  const priority = new Set(priorityRooms);
  const neverRooms = eligible.filter(room => byRoom.get(room)!.reason === "never");
  const overdueRooms = eligible.filter(room => byRoom.get(room)!.reason === "overdue");
  const waitingPoorRooms = eligible.filter(room => !!byRoom.get(room)!.waitingUntil);
  const due = eligible.filter(room => ["never", "overdue", "followup"].includes(byRoom.get(room)!.reason))
    .sort((a, b) => {
      const left = byRoom.get(a)!, right = byRoom.get(b)!;
      // Give other rooms a first pass before retrying today's partial visits.
      return Number(attempted.has(a)) - Number(attempted.has(b)) ||
        Number(!!left.lastComplete) - Number(!!right.lastComplete) ||
        (left.dueOn || "").localeCompare(right.dueOn || "") ||
        Number(priority.has(b)) - Number(priority.has(a)) ||
        (left.lastComplete || "").localeCompare(right.lastComplete || "") || Number(a) - Number(b);
    });
  const deferredRooms = new Set(deferred);
  const candidates = due.filter(room => !deferredRooms.has(room));
  const selectedToday = candidates.slice(0, Math.max(0, goal - done.length));
  const planByFloor = roomGroups.map(({ label }) => ({ label, rooms: selectedToday.filter(room => roomFloor.get(room) === label) }))
    .filter(floor => floor.rooms.length);
  const plan = planByFloor.flatMap(floor => floor.rooms);
  const covered = eligible.filter(room => latestComplete.has(room) && daysSince(latestComplete.get(room)!.date, day) < interval).length;
  const poorCount = eligible.filter(room => latest.get(room)?.condition === "mauvais").length;
  const suggestedGoal = Math.max(0, Math.ceil(poorCount / Math.min(interval, poorConditionFollowUpDays) + (eligible.length - poorCount) / interval - 1e-9));
  return { total: eligible.length, goal, interval, done, partialToday, due, covered, priorityRooms,
    candidates, latestComplete, byRoom, waitingPoorRooms, neverRooms, overdueRooms, suggestedGoal,
    planByFloor, plan, next: nextPlannedRoom(plan, partialToday) ?? candidates[0], cycleWorkDays: goal ? Math.ceil(eligible.length / goal) : 0 };
}
