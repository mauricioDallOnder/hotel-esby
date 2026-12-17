import { rooms, type RoomEntry, type RoomInspection, type WorkEntry, type WorkEvent } from "./rooms";
import { latestWork, roomAvailability } from "./work";

export type RoomAvailabilityState = ReturnType<typeof roomAvailability>;

export function roomOccupancyKey(state?: RoomAvailabilityState) {
  if (state?.free === undefined) return "unknown";
  if (!state.free) return "occupied";
  return state.vacancyReason === "works" ? "works" : "free";
}

export function roomAvailabilityCounts(states: ReadonlyMap<string, RoomAvailabilityState>, selectedRooms: readonly string[] = rooms) {
  const counts = { all: selectedRooms.length, occupied: 0, free: 0, works: 0, unknown: 0 };
  for (const room of selectedRooms) counts[roomOccupancyKey(states.get(room))]++;
  return counts;
}

/** Index shared history once while retaining the canonical availability rule. */
export function roomAvailabilityView(events: (WorkEntry | WorkEvent)[], observations: ReadonlyMap<string, RoomEntry | RoomInspection>) {
  const manual = latestWork(events, "roomAvailability");
  return new Map(rooms.map(room => {
    const source = manual.get(room);
    return [room, roomAvailability(room, source ? [source] : [], observations.get(room))];
  }));
}
