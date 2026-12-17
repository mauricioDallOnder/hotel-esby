"use client";

import { useMemo } from "react";
import { roomAvailabilityView } from "./roomAvailabilityView";
import { completeRoomInspection, dailyRoomGoal, roomIntervalDays, roomRotation } from "./roomRotation";
import { rooms } from "./rooms";
import { useDeviceDraft } from "./useDeviceDraft";
import { useRoomObservations } from "./useRoomObservations";
import { useWorkEvents } from "./useWorkEvents";

type Deferrals = {
  deferredDay: string;
  deferred: string[];
};

/** One projection for the dashboard and the full checklist, including local pending controls. */
export function useRoomTour() {
  const { day, latest, history: currentHistory, pendingIds } = useRoomObservations();
  const { events: workEvents } = useWorkEvents();
  // Keep the existing storage key so today's deferrals survive the retirement of local goal and interval settings.
  const deferrals = useDeviceDraft<Deferrals>("room-rotation-preferences",
    () => ({ deferredDay: day, deferred: [] }),
    ({ deferredDay, deferred }) => ({ deferredDay, deferred: Array.isArray(deferred) ? deferred : [] }));
  const saved = deferrals.value;
  const deferred = useMemo(() => saved?.deferredDay === day ? saved.deferred : [], [saved, day]);
  function setDeferred(rooms: string[]) {
    if (saved) deferrals.update({ deferredDay: day, deferred: rooms });
  }

  const availabilityStates = useMemo(() => roomAvailabilityView(workEvents, latest), [workEvents, latest]);
  const availability = useMemo(() => new Map([...availabilityStates].map(([room, state]) => [room, state.free])), [availabilityStates]);
  const eligibleRooms = useMemo(() => rooms.filter(n => availability.get(n) !== true), [availability]);
  const eligible = useMemo(() => new Set(eligibleRooms), [eligibleRooms]);
  const rotation = useMemo(() => roomRotation(currentHistory, day, dailyRoomGoal, roomIntervalDays, deferred, eligibleRooms),
    [currentHistory, day, deferred, eligibleRooms]);
  const hasPendingControls = currentHistory.some(record =>
    record.date === day && eligible.has(record.room) && pendingIds.has(record.id) && completeRoomInspection(record)
  );

  return {
    rotation, day, availabilityStates, currentHistory, workEvents, hasPendingControls,
    latest, pendingIds, availability, eligibleRooms, eligible, deferred, setDeferred,
    deferralsReady: !!saved, deferralsError: deferrals.error,
  };
}
