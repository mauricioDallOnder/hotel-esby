import { latestRoomRecords, roomChecks, roomGroups, rooms, type RoomEntry, type RoomInspection } from "./rooms";

type Visit = RoomEntry | RoomInspection;
export const dailyRoomGoal = 25;
export const roomIntervalDays = 7;
export const longWaitDays = 30;
export const roomFloor: ReadonlyMap<string, string> = new Map(roomGroups.flatMap(floor =>
  floor.rooms.map(room => [room, floor.label] as const)));
export type RoomRotationDetail = {
  room: string;
  /** Date of the last complete inspection; partial observations never reset it. */
  lastComplete?: string;
  dueOn?: string;
  regularDueOn?: string;
  reason: "never" | "overdue" | "today" | "scheduled" | "done";
};
export function daysSince(date: string, day: string) {
  return Math.floor((Date.parse(day + "T12:00:00Z") - Date.parse(date + "T12:00:00Z")) / 86_400_000);
}

function addCalendarDays(date: string, days: number) {
  return new Date(Date.parse(date + "T12:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

// A new item on the form must declare its first version. Never add it
// retroactively to the controls already completed with an older form.
const requiredFrom: Record<typeof roomChecks[number]["key"], number> = {
  taps: 1, switches: 1, leaks: 1, lights: 1, smoke: 1, damage: 1, window: 1,
  bed: 1, mattress: 1, fridge: 1, door_handle_clear: 2, door_closer: 4,
  radiator_clear: 5, room_clutter: 6,
};

export function completeRoomInspection(record: Pick<Visit, "schemaVersion" | "checks" | "microwave" | "occupied" | "bugs">) {
  const version = record.schemaVersion ?? 1;
  return roomChecks.every(c => version < requiredFrom[c.key] || record.checks.some(check => check.key === c.key && check.result !== "non_verifie" &&
    (!["radiator_clear", "room_clutter"].includes(check.key) || check.result === "ok" || check.result === "probleme"))) &&
    record.microwave !== "non_verifie" && (version < 4 || (typeof record.occupied === "boolean" && !!record.bugs && record.bugs !== "non_verifie"));
}

/** Floor headings describe consecutive stops only. Regrouping all rooms by floor
 * would push older visits to the end every morning on short working days. */
function tourByFloor(plan: string[], attempted: Set<string>) {
  const groups: { label: string; rooms: string[] }[] = [];
  for (const room of plan) {
    const label = roomFloor.get(room)!;
    const previous = groups.at(-1);
    if (previous?.label === label && attempted.has(previous.rooms[0]) === attempted.has(room)) {
      previous.rooms.push(room);
    } else groups.push({ label, rooms: [room] });
  }
  return groups;
}

/** Project the remaining slots before offering "Enregistrer et passer à".
 * A manual completion can displace a planned room even on a different floor. */
export function nextAfterVisit(rotation: ReturnType<typeof roomRotation>, room: string, complete: boolean, leavesTour = false) {
  if (!rotation.byRoom.has(room)) return;
  const alreadyDone = rotation.done.includes(room);
  const goal = Math.min(rotation.goal, rotation.total - Number(leavesTour));
  const done = rotation.done.length - Number(alreadyDone) + Number(!leavesTour && (alreadyDone || complete));
  const candidates = rotation.candidates.filter(n => n !== room);
  const attempted = new Set(rotation.partialToday);
  // A partial visit still needs its regular control. When only return visits remain,
  // don't offer an extra room just because the current one cannot be its own successor.
  if (!complete && !leavesTour && rotation.plan.includes(room) &&
      candidates.every(n => attempted.has(n))) return rotation.plan.find(n => n !== room);
  return done < goal ? candidates[0] : undefined;
}

export function roomRotation(history: Visit[], day: string, dailyGoal = dailyRoomGoal, intervalDays = roomIntervalDays, deferred: string[] = [], eligibleRooms: readonly string[] = rooms) {
  const selected = new Set(eligibleRooms);
  const eligible = rooms.filter(room => selected.has(room));
  const goal = Math.min(eligible.length, Math.max(1, Math.floor(dailyGoal) || dailyRoomGoal));
  const interval = Math.max(1, Math.min(60, Math.floor(intervalDays) || roomIntervalDays));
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
    const dueOn = lastComplete ? addCalendarDays(lastComplete, interval) : undefined;
    const reason: RoomRotationDetail["reason"] = completedToday.has(room) ? "done" : !dueOn ? "never"
      : dueOn < day ? "overdue" : dueOn === day ? "today" : "scheduled";
    return [room, { room, lastComplete, dueOn, regularDueOn: dueOn, reason }];
  }));
  // Poor condition remains visible and breaks ties between due rooms without moving the next inspection date.
  const priorityRooms = eligible.filter(room => latest.get(room)?.condition === "mauvais");
  const priority = new Set(priorityRooms);
  const neverRooms = eligible.filter(room => byRoom.get(room)!.reason === "never");
  const overdueRooms = eligible.filter(room => byRoom.get(room)!.reason === "overdue");
  const dueToday = eligible.filter(room => byRoom.get(room)!.reason === "today");
  const due = eligible.filter(room => ["never", "overdue", "today"].includes(byRoom.get(room)!.reason))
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
  const plan = candidates.slice(0, Math.max(0, goal - done.length));
  const planByFloor = tourByFloor(plan, attempted);
  const longWait = due.filter(room => {
    const date = byRoom.get(room)!.lastComplete;
    return date && daysSince(date, day) >= longWaitDays;
  });
  const covered = eligible.filter(room => latestComplete.has(room) && daysSince(latestComplete.get(room)!.date, day) < interval).length;
  const suggestedGoal = Math.ceil(eligible.length / interval);
  return { total: eligible.length, goal, interval, done, partialToday, due, covered, priorityRooms,
    candidates, latestComplete, byRoom, neverRooms, overdueRooms, dueToday, suggestedGoal, longWait,
    planByFloor, plan, next: plan.at(0), cycleWorkDays: goal ? Math.ceil(eligible.length / goal) : 0 };
}
