import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { roomAvailabilityView } from "../lib/roomAvailabilityView";
import { searchRooms } from "../lib/roomSearch";
import type { WorkEvent } from "../lib/rooms";

const day = "2026-11-20";
const now = day + "T12:00:00Z";
const linkedRooms = ["108", "110", "202"];
const occupancyImportId = randomUUID();
function stay(room: string, patch: Partial<WorkEvent> = {}): WorkEvent {
  return {
    type: "createWorkEvent", id: randomUUID(), kind: "roomAvailability", targetId: room, room,
    date: day, actor: "Test", notes: "", occurredAt: now, expectedRevision: 0, version: 1, updatedAt: now,
    submissionHash: "test", free: false, guestName: "Famille Démo", stayUntil: day,
    occupancyImportId, linkedRooms, ...patch,
  };
}
const roster = linkedRooms.map(n => stay(n));
function search(events: WorkEvent[], text: string, floor?: string) {
  const states = roomAvailabilityView(events, new Map());
  return searchRooms(states, day, text, floor).groups.flatMap(g => g.rooms);
}

test("rechercher chaque chambre en premier, même à un autre étage, sans doublons ni homonymes", () => {
  const events = [...roster, stay("203", { linkedRooms: undefined }),
    stay("204", { occupancyImportId: undefined, linkedRooms: undefined, guestName: "Famille Démos" })];
  for (const n of linkedRooms)
    assert.deepEqual(search(events, n), [n, ...linkedRooms.filter(other => other !== n)]);
  assert.deepEqual(search(events, " 0202 "), ["202", "108", "110"]);
  assert.deepEqual(search(events, "203"), ["203"]);
  assert.deepEqual(search(events, "204"), ["204"]);
  assert.deepEqual(search(events, "110", "1er étage"), ["110", "108"]);
  assert.deepEqual(search(events, "DEMO famille"), ["108", "110", "202", "203", "204"]);
  assert.deepEqual(search(events, "démos"), ["204"]);
  assert.deepEqual(search(events, "108 démo"), ["108"]);
});

test("une nouvelle occupation, un départ ou un séjour hors période annule uniquement le lien concerné", () => {
  const changes = [
    { free: true }, { free: true, vacancyReason: "works" as const },
    { date: "2026-11-21" }, { stayUntil: "2026-11-19" },
    { occupancyImportId: randomUUID() }, { linkedRooms: ["108", "110"] },
    { occupancyImportId: undefined, linkedRooms: undefined },
  ];
  for (const patch of changes) {
    const updated = stay("108", { expectedRevision: 1, ...patch });
    const events = [updated, ...roster];
    assert.deepEqual(search(events, "108"), ["108"]);
    assert.deepEqual(search(events, "110"), ["110", "202"]);
    if ("free" in patch || "date" in patch || "stayUntil" in patch)
      assert.deepEqual(search(events, "demo"), ["110", "202"]);
  }
});
