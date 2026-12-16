"use client";

import { useMemo } from "react";
import { roomAvailabilityView } from "./roomAvailabilityView";
import { completeRoomInspection, dailyRoomGoal, roomRotation } from "./roomRotation";
import { rooms } from "./rooms";
import { useDeviceDraft } from "./useDeviceDraft";
import { useRoomObservations } from "./useRoomObservations";
import { useWorkEvents } from "./useWorkEvents";

type Preferences = {
  version?: 2;
  dailyGoal: number;
  intervalDays: number;
  deferredDay: string;
  deferred: string[];
  extendedDay?: string;
  extendedGoal?: number;
};

/** One projection for the dashboard and the full checklist, including local pending controls. */
export function useRoomTour() {
  const { day, latest, history: currentHistory, pendingIds } = useRoomObservations();
  const { events: workEvents } = useWorkEvents();
  const preferences = useDeviceDraft<Preferences>("room-rotation-preferences",
    () => ({ version: 2, dailyGoal: dailyRoomGoal, intervalDays: 7, deferredDay: day, deferred: [] }),
    saved => saved.version === 2 ? saved : { ...saved, version: 2, dailyGoal: saved.dailyGoal === 15 ? dailyRoomGoal : saved.dailyGoal });
  const config = preferences.value;
  const usualGoal = Math.max(1, Math.floor(config?.dailyGoal || dailyRoomGoal));
  const dailyTarget = config?.extendedDay === day ? Math.max(usualGoal, config.extendedGoal || usualGoal) : usualGoal;
  const deferred = useMemo(() => config?.deferredDay === day ? config.deferred : [], [config, day]);
  function changePreference(patch: Partial<Preferences>) {
    if (config) preferences.update({ ...config, ...patch });
  }

  const availabilityStates = useMemo(() => roomAvailabilityView(workEvents, latest), [workEvents, latest]);
  const availability = useMemo(() => new Map([...availabilityStates].map(([room, state]) => [room, state.free])), [availabilityStates]);
  const eligibleRooms = useMemo(() => rooms.filter(n => availability.get(n) !== true), [availability]);
  const eligible = useMemo(() => new Set(eligibleRooms), [eligibleRooms]);
  const rotation = useMemo(() => roomRotation(currentHistory, day, dailyTarget, config?.intervalDays, deferred, eligibleRooms),
    [currentHistory, day, dailyTarget, config?.intervalDays, deferred, eligibleRooms]);
  const hasPendingControls = currentHistory.some(record =>
    record.date === day && eligible.has(record.room) && pendingIds.has(record.id) && completeRoomInspection(record)
  );

  return {
    rotation, day, availabilityStates, currentHistory, workEvents, hasPendingControls,
    latest, pendingIds, availability, eligibleRooms, eligible, deferred, usualGoal,
    config, dailyTarget, changePreference, preferencesError: preferences.error,
  };
}
