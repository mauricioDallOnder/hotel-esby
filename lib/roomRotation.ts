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
  reason: "never" | "overdue" | "today" | "followup" | "scheduled" | "done";
};
export function daysSince(date: string, day: string) {
  return Math.floor((Date.parse(day + "T12:00:00Z") - Date.parse(date + "T12:00:00Z")) / 86_400_000);
}

function addCalendarDays(date: string, days: number) {
  return new Date(Date.parse(date + "T12:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

export function completeRoomInspection(record: Pick<Record, "schemaVersion" | "checks" | "microwave" | "occupied" | "bugs">) {
  const version = record.schemaVersion ?? 1;
  const required = roomChecks.filter(c => c.key !== "room_clutter" || version >= 6)
    .filter(c => c.key !== "radiator_clear" || version >= 5)
    .filter(c => c.key !== "door_closer" || version >= 4)
    .filter(c => c.key !== "door_handle_clear" || version >= 2);
  return required.every(c => record.checks.some(check => check.key === c.key && check.result !== "non_verifie" &&
    (!["radiator_clear", "room_clutter"].includes(check.key) || check.result === "ok" || check.result === "probleme"))) &&
    record.microwave !== "non_verifie" && (version < 4 || (typeof record.occupied === "boolean" && !!record.bugs && record.bugs !== "non_verifie"));
}

/** Choose by urgency first, then group the first pass and the return visits separately.
 * The screen, next action and printed route all use this exact order. */
function tourByFloor(candidates: string[], remaining: number, attempted: Set<string>) {
  const selected = candidates.slice(0, Math.max(0, remaining));
  return [false, true].flatMap(retry => roomGroups.map(({ label }) => ({
    label, rooms: selected.filter(room => attempted.has(room) === retry && roomFloor.get(room) === label),
  }))).filter(floor => floor.rooms.length);
}

/** Project the remaining slots before offering "Enregistrer et passer à".
 * A manual completion can displace a planned room even on a different floor. */
export function nextAfterVisit(rotation: ReturnType<typeof roomRotation>, room: string, complete: boolean, leavesTour = false) {
  const detail = rotation.byRoom.get(room);
  if (!detail) return;
  const alreadyDone = rotation.done.includes(room);
  const goal = Math.min(rotation.goal, rotation.total - Number(leavesTour));
  const done = rotation.done.length - Number(alreadyDone) + Number(!leavesTour && (alreadyDone || complete));
  const candidates = rotation.candidates.filter(n => n !== room);
  const attempted = new Set(rotation.partialToday);
  // A partial visit still needs its regular control. When only return visits remain,
  // don't offer an extra room just because the current one cannot be its own successor.
  if (!complete && !leavesTour && detail.reason !== "followup" && rotation.plan.includes(room) &&
      candidates.every(n => attempted.has(n))) return rotation.plan.find(n => n !== room);
  const route = tourByFloor(candidates, goal - done, attempted);
  return route[0]?.rooms[0];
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
      : regularDueOn! < day ? "overdue" : regularDueOn === day ? "today" : followUpOn && followUpOn <= day ? "followup" : "scheduled";
    return [room, { room, lastComplete, dueOn, regularDueOn, followUpOn, waitingUntil, reason }];
  }));
  const priorityRooms = eligible.filter(room => {
    const followUpOn = byRoom.get(room)!.followUpOn;
    return !!followUpOn && followUpOn <= day && !completedToday.has(room);
  });
  const priority = new Set(priorityRooms);
  const neverRooms = eligible.filter(room => byRoom.get(room)!.reason === "never");
  const overdueRooms = eligible.filter(room => byRoom.get(room)!.reason === "overdue");
  const dueToday = eligible.filter(room => byRoom.get(room)!.reason === "today");
  const waitingPoorRooms = eligible.filter(room => !!byRoom.get(room)!.waitingUntil);
  const due = eligible.filter(room => ["never", "overdue", "today", "followup"].includes(byRoom.get(room)!.reason))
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
  const planByFloor = tourByFloor(candidates, goal - done.length, attempted);
  const plan = planByFloor.flatMap(floor => floor.rooms);
  const covered = eligible.filter(room => latestComplete.has(room) && daysSince(latestComplete.get(room)!.date, day) < interval).length;
  const poorCount = eligible.filter(room => latest.get(room)?.condition === "mauvais").length;
  const suggestedGoal = Math.max(0, Math.ceil(poorCount / Math.min(interval, poorConditionFollowUpDays) + (eligible.length - poorCount) / interval - 1e-9));
  return { total: eligible.length, goal, interval, done, partialToday, due, covered, priorityRooms,
    candidates, latestComplete, byRoom, waitingPoorRooms, neverRooms, overdueRooms, dueToday, suggestedGoal,
    planByFloor, plan, next: plan.at(0), cycleWorkDays: goal ? Math.ceil(eligible.length / goal) : 0 };
}
