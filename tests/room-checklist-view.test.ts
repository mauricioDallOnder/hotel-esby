import assert from "node:assert/strict";
import { test } from "node:test";
import { createId, type Issue } from "../lib/domain";
import { roomAvailabilityView } from "../lib/roomAvailabilityView";
import { checklistIssues, checklistView } from "../lib/roomChecklistView";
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
function fixture(): Parameters<typeof checklistView>[0] {
  const states = roomAvailabilityView([availability("101"), availability("102", "works"), availability("103", "available"), availability("201")], new Map());
  const deferred = ["104"];
  return {
    day, states, latest: new Map(), deferred, search: "", group: "all", roomType: "", task: "all", filter: "all",
    rotation: roomRotation([], day, 3, 7, deferred, rooms.filter(n => !states.get(n)?.free)),
    typeFor: n => ["101", "102", "201"].includes(n) ? "Triple" : "Double",
    activeCafards: new Set(["103"]), issues: checklistIssues([issue("101"), { ...issue("102"), priority: "critique" },
      { ...issue("103"), priority: "haute", status: "resolu" }, issue("201")]),
  };
}

test("les compteurs croisent les filtres sans modifier la tournée et les chambres hors tournée restent accessibles", () => {
  const data = fixture();
  const all = checklistView(data);
  assert.equal(all.visibleCount, rooms.length);
  assert.deepEqual(all.outsideTour, ["102", "103"]);
  assert.equal(data.rotation.total, rooms.length - 2);
  assert.deepEqual(data.rotation.plan, ["101", "105", "106"]);
  const targeted = { ...data, roomType: "Triple", group: "1er étage", search: "10", task: "problems" as const };
  const occupied = checklistView({ ...targeted, filter: "occupied" });
  assert.deepEqual(occupied.counts, { all: 2, free: 0, works: 1, occupied: 1, unknown: 0 });
  assert.equal(occupied.visibleCount, 1);
  assert.deepEqual(occupied.visibleGroups[0].rooms, ["101"]);
  assert.deepEqual(occupied.outsideTour, []);
  const works = checklistView({ ...targeted, filter: "works" });
  assert.deepEqual(works.visibleGroups, []);
  assert.deepEqual(works.outsideTour, ["102"]);
  assert.equal(works.taskOptions.find(option => option.key === "priority")?.count, 1);
  assert.equal(works.taskOptions.find(option => option.key === "target")?.count, 0);
  assert.deepEqual(checklistView({ ...data, task: "priority" }).outsideTour, ["102"]);
  assert.deepEqual(checklistView({ ...data, task: "cafards" }).outsideTour, ["103"]);
  assert.deepEqual(checklistView({ ...data, task: "deferred" }).visibleGroups[0].rooms, ["104"]);
  assert.deepEqual(data.rotation.plan, ["101", "105", "106"]);
});

test("seuls les constats techniques encore ouverts apparaissent dans le filtre technique", () => {
  const flags = checklistIssues([{ ...issue("101"), roomFindings: [
    { key: "leaks", label: "Fuite", status: "resolu" }, { key: "room_clutter", label: "Chambre encombrée" },
  ] }]);
  assert.equal(flags.get("101")?.technical, 0);
  assert.equal(flags.get("101")?.room_clutter, 1);
});
