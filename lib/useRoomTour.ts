"use client";

import { useMemo } from "react";
import { useAppContext } from "@/context/AppContext";
import { useEntries } from "@/context/EntriesContext";
import { roomAvailabilityView } from "./roomAvailabilityView";
import { dailyRoomGoal, roomIntervalDays, roomRotation } from "./roomRotation";
import { roomTourDeliveries, roomTourStatus } from "./roomTourSync";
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
  const { cachedAt, error } = useAppContext();
  const { pending, ready, storageError, online } = useEntries();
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
  const { tourLoading, tourStale } = roomTourStatus({ ready, storageError, online, cachedAt, error, deferralsReady: !!saved });
  const { blockedControls, pendingControls } = useMemo(() =>
    roomTourDeliveries(pending, pendingIds, currentHistory, day, roomIntervalDays), [pending, pendingIds, currentHistory, day]);
  // Keep the hold out of saved deferrals: resolving the request must immediately release it.
  const tourExclusions = useMemo(() => [...new Set([...deferred, ...blockedControls.keys()])], [deferred, blockedControls]);
  const rotation = useMemo(() => roomRotation(currentHistory, day, dailyRoomGoal, roomIntervalDays, tourExclusions, eligibleRooms),
    [currentHistory, day, tourExclusions, eligibleRooms]);
  const hasPendingControls = rotation.done.some(room => pendingControls.has(room));

  return {
    rotation, day, availabilityStates, currentHistory, workEvents, hasPendingControls,
    tourLoading, tourStale, tourExclusions, blockedControls, pendingControls,
    latest, pendingIds, availability, eligibleRooms, eligible, deferred, setDeferred,
    deferralsReady: !!saved, deferralsError: deferrals.error,
  };
}
