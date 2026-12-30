import type { PendingEntry } from "./entryQueue";
import { completeRoomInspection, daysSince } from "./roomRotation";
import { latestRoomRecords, type RoomEntry, type RoomInspection } from "./rooms";

type Visit = { id: string; date: string };

// The app can render a saved copy before the live read and the local queue
// have finished. Do not propose visits from that intermediate snapshot.
export function roomTourStatus(input: {
  ready: boolean; storageError: string; online: boolean;
  cachedAt: string; error: string; deferralsReady: boolean;
}) {
  const tourLoading = !input.deferralsReady || (!input.ready && !input.storageError) ||
    (!!input.cachedAt && input.online && !input.error);
  const tourStale = !tourLoading && (!input.online || !!input.cachedAt || !!input.error || !!input.storageError);
  return { tourLoading, tourStale };
}

/** A refused visit still requires review, not another inspection. Once the
 * regular interval has elapsed, the old request remains in the sync panel
 * without preventing a genuinely due visit. No blocked record earns coverage. */
export function roomTourDeliveries(
  pending: readonly PendingEntry[], pendingIds: ReadonlySet<string>,
  history: readonly (RoomEntry | RoomInspection)[], day: string, interval: number,
) {
  const blockedControls = new Map<string, Visit>();
  const pendingControls = new Map<string, Visit>();
  const recent = pending.flatMap(({ entry, blocked }) => {
    if (entry.type !== "createRoomInspection") return [];
    const age = daysSince(entry.date, day);
    return age >= 0 && age < interval ? [{ entry, blocked }] : [];
  });
  if (!recent.length) return { blockedControls, pendingControls };
  const affected = new Set(recent.map(({ entry }) => entry.room));
  const latestComplete = latestRoomRecords(history.filter(record =>
    affected.has(record.room) && record.date <= day && completeRoomInspection(record)));
  for (const { entry, blocked } of recent) {
    const { id, room, date } = entry;
    const complete = latestComplete.get(room);
    if (blocked) {
      // Another control on the same day may be a separate follow-up.
      if (complete && (complete.id === id || complete.date > date)) continue;
      const previous = blockedControls.get(room);
      if (!previous || previous.date < date) blockedControls.set(room, { id, date });
    } else if (pendingIds.has(id) && complete?.id === id) {
      pendingControls.set(room, { id, date });
    }
  }
  return { blockedControls, pendingControls };
}
