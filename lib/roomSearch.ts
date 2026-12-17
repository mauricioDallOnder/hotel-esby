import { roomGroups, rooms } from "./rooms";
import { roomAvailabilityCounts, roomOccupancyKey, type RoomAvailabilityState } from "./roomAvailabilityView";

type Availability = ReadonlyMap<string, RoomAvailabilityState>;
const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr").trim();

export function currentStay(state: RoomAvailabilityState | undefined, day: string) {
  const source = state?.source;
  if (state?.free !== false || !source?.guestName || source.date > day ||
      (source.stayUntil && source.stayUntil < day)) return;
  return source;
}

/** Search the latest occupancy revisions only. Names are searchable, never keys.
 * The import ID identifies the roster, not a family, so both links must agree. */
export function searchRooms(states: Availability, day: string, query: string, floor = "all") {
  const text = normalize(query).replace(/^0(?=\d{3}$)/, "");
  const exact = rooms.includes(text) ? text : undefined;
  const related = new Set<string>();
  const stay = exact && currentStay(states.get(exact), day);
  if (stay && "occupancyImportId" in stay && stay.occupancyImportId && Array.isArray(stay.linkedRooms) &&
      stay.linkedRooms.includes(exact)) {
    for (const other of stay.linkedRooms) {
      if (other === exact) continue;
      const peer = currentStay(states.get(other), day);
      if (peer && "occupancyImportId" in peer && peer.occupancyImportId === stay.occupancyImportId &&
          peer.date === stay.date && JSON.stringify(peer.linkedRooms) === JSON.stringify(stay.linkedRooms))
        related.add(other);
    }
  }

  const terms = text.split(/\s+/);
  const first = (a: string, b: string) => Number(b === exact) - Number(a === exact);
  const groups = roomGroups.filter(group => floor === "all" || group.label === floor)
    .map(group => ({ ...group, rooms: group.rooms.filter(room => {
      if (!text) return true;
      if (exact) return room === exact || related.has(room);
      const label = normalize(room + " " + (currentStay(states.get(room), day)?.guestName || ""));
      return terms.every(term => label.includes(term));
    }).sort(first) }))
    .filter(group => group.rooms.length)
    .sort((a, b) => first(a.rooms[0], b.rooms[0]));
  return { groups, exact, related };
}

/** Both room screens list every matching room by floor. Eligibility only affects the daily route. */
export function filterRoomList(states: Availability, day: string, controls: {
  search: string; group: string; roomType: string; filter: keyof ReturnType<typeof roomAvailabilityCounts>;
}, typeFor: (room: string) => string) {
  const { search, group, roomType, filter } = controls;
  const { groups, exact, related } = searchRooms(states, day, search, group);
  const scoped = roomType ? groups.map(floor => ({
    ...floor, rooms: floor.rooms.filter(room => typeFor(room) === roomType),
  })) : groups;
  const counts = roomAvailabilityCounts(states, scoped.flatMap(floor => floor.rooms));
  const visibleGroups = scoped.map(floor => ({
    ...floor, rooms: floor.rooms.filter(room => filter === "all" || roomOccupancyKey(states.get(room)) === filter),
  })).filter(floor => floor.rooms.length);
  return { visibleGroups, counts, visibleCount: counts[filter], exact, related };
}
