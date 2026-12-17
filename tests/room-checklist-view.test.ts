import assert from "node:assert/strict";
import { test } from "node:test";
import { createId, type Issue } from "../lib/domain";
import { roomAvailabilityView } from "../lib/roomAvailabilityView";
import { checklistIssues } from "../lib/roomChecklistView";
import { filterRoomList } from "../lib/roomSearch";
import { roomRotation } from "../lib/roomRotation";
import { rooms, type WorkEntry } from "../lib/rooms";

const day = "2026-12-17";
const date = "2026-12-10";
const at = date + "T12:00:00Z";
function issue(room: string): Issue {
  return { id: createId(), room, location: "Chambre " + room, title: "Fuite", description: "Fuite de la douche",
    category: "Plomberie", status: "ouvert", priority: "normale", assignee: "", reportedBy: "Test", history: [],
    date, createdAt: at, updatedAt: at, version: 1, photoId: null };
}
function availability(room: string, vacancyReason?: "available" | "works"): WorkEntry {
  return { type: "createWorkEvent", id: createId(), kind: "roomAvailability", targetId: room, room,
    expectedRevision: 0, expectedPreviousEventId: null, date, actor: "Test", notes: "", free: !!vacancyReason, vacancyReason, occurredAt: at };
}
test("la liste par étage inclut toutes les chambres sans modifier la tournée", () => {
  const states = roomAvailabilityView([availability("101"), availability("102", "works"), availability("103", "available"), availability("201")], new Map());
  const rotation = roomRotation([], day, 3, 7, ["104"], rooms.filter(n => !states.get(n)?.free));
  const typeFor = (n: string) => ["101", "102", "201"].includes(n) ? "Triple" : "Double";
  const controls = { search: "", group: "all", roomType: "", filter: "all" } as const;
  const all = filterRoomList(states, day, controls, typeFor);
  assert.equal(all.visibleCount, rooms.length);
  assert.deepEqual(all.visibleGroups.flatMap(floor => floor.rooms), rooms);
  assert.equal(rotation.total, rooms.length - 2);
  assert.deepEqual(rotation.plan, ["101", "105", "106"]);
  assert.ok(!rotation.byRoom.has("102") && !rotation.byRoom.has("103"));

  const targeted = { ...controls, roomType: "Triple", group: "1er étage", search: "10" };
  const occupied = filterRoomList(states, day, { ...targeted, filter: "occupied" }, typeFor);
  assert.deepEqual(occupied.counts, { all: 2, free: 0, works: 1, occupied: 1, unknown: 0 });
  assert.equal(occupied.visibleCount, 1);
  assert.deepEqual(occupied.visibleGroups[0].rooms, ["101"]);
  const works = filterRoomList(states, day, { ...targeted, filter: "works" }, typeFor);
  assert.deepEqual(works.visibleGroups[0].rooms, ["102"]);
  const free = filterRoomList(states, day, { ...controls, filter: "free" }, typeFor);
  assert.deepEqual(free.visibleGroups[0].rooms, ["103"]);
  for (const filter of ["all", "occupied", "free", "works", "unknown"] as const) {
    const list = filterRoomList(states, day, { ...controls, filter }, typeFor);
    assert.deepEqual(list.counts, all.counts);
    assert.equal(list.visibleGroups.flatMap(floor => floor.rooms).length, list.visibleCount);
  }
  assert.deepEqual(rotation.plan, ["101", "105", "106"]);
});

test("seuls les constats techniques encore ouverts apparaissent sur la carte de la chambre", () => {
  const flags = checklistIssues([{ ...issue("101"), roomFindings: [
    { key: "leaks", label: "Fuite", status: "resolu" }, { key: "room_clutter", label: "Chambre encombrée" },
  ] }]);
  assert.equal(flags.get("101")?.technical, 0);
  assert.equal(flags.get("101")?.room_clutter, 1);
});
