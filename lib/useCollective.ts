"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEntries } from "@/context/EntriesContext";
import { useAppContext } from "@/context/AppContext";
import { parisNow, type CollectiveCommand, type CollectiveData, type CollectiveRequest, type Observation } from "./collective";

export async function registerRequest<T>(command: CollectiveRequest): Promise<T> {
  const response = await fetch("/api/collective", {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(command),
    cache:"no-store", signal:AbortSignal.timeout(60000),
  }).catch(() => { throw new Error("Connexion indisponible. Actualisez le registre avant de réessayer."); });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "Impossible de consulter le registre.");
  return result;
}

export async function authorizeCollectiveExport(stayId: string, observations: readonly Observation[]) {
  const versions = observations.filter(row => row.stayId === stayId).map(({id, version}) => ({id, version}));
  const result = await registerRequest<{authorized:true}>({type:"export", stayId, versions});
  if (!result.authorized) throw new Error("Export non autorisé.");
}

export function useCollective(room?: string) {
  const {pending, ready} = useEntries();
  const {workEvents, familyEvents, role} = useAppContext();
  const [snapshot, setSnapshot] = useState<CollectiveData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const includeArchives = !room && role === "direction";
  const requestId = useRef(0);
  const invalidate = useCallback(() => ++requestId.current, []);
  // Only occupancy changes (not other hotel updates) invalidate the current stay.
  const key = (workEvents || []).filter(e => e.kind === "roomAvailability").map(e => e.id).join() +
    (familyEvents || []).filter(e => e.kind === "depart").map(e => e.id).join();
  const refresh = useCallback(async () => {
    if (writing.current) return;
    const seq = invalidate();
    setLoading(true);
    try {
      const current = await registerRequest<CollectiveData>(includeArchives
        ? { type: "list", includeArchives: true } : { type: "list", room });
      if (requestId.current === seq) { setSnapshot(current); setError(""); }
    } catch (e) {
      if (requestId.current === seq) { setSnapshot(null); setError((e as Error).message); }
    } finally { if (requestId.current === seq) setLoading(false); }
  }, [includeArchives, invalidate, room]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    const visible = () => { if (!document.hidden) void refresh(); };
    let day = parisNow().slice(0, 10);
    const rollover = window.setInterval(() => {
      const current = parisNow().slice(0, 10);
      if (current !== day && !writing.current) {
        day = current;
        void refresh();
      }
    }, 30000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      invalidate();
      window.clearTimeout(timer);
      window.clearInterval(rollover);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh, key, role, invalidate]);

  const save = useCallback(async (command: CollectiveCommand) => {
    if (writing.current) throw new Error("Enregistrement en cours.");
    writing.current = true;
    invalidate();
    setBusy(true);
    setLoading(false);
    try {
      const result = await registerRequest<CollectiveData>(command);
      if (result.stays.some(stay => !stay.rooms.length)) {
        setSnapshot(null);
        setError("Occupation terminée. Actualisez la liste des chambres.");
      } else {
        // An active-stay write returns only active data. Never copy an archive into a room snapshot.
        setSnapshot(current => includeArchives && result.direction && current?.archiveIndex
          ? { ...result, archiveIndex: current.archiveIndex.filter(entry => !result.stays.some(stay => stay.id === entry.stayId)) }
          : result);
        setError("");
      }
    } finally { writing.current = false; setBusy(false); }
    // Refresh separately so a read failure never prompts a duplicate submission.
    if (includeArchives) void refresh();
  }, [includeArchives, invalidate, refresh]);
  const data = useMemo(() => {
    if (!ready || !snapshot || snapshot.direction !== (role === "direction")) return null;
    const waiting = new Set(pending.flatMap(({entry}) =>
      (entry.type === "createWorkEvent" && entry.kind === "roomAvailability") ||
      (entry.type === "createFamilyEvent" && entry.kind === "depart") ? [entry.room] : []));
    if (!waiting.size) return snapshot;
    const stays = snapshot.stays.filter(stay => !stay.rooms.some(room => waiting.has(room)));
    const allowed = new Set(stays.map(stay => stay.id));
    return {...snapshot, stays, vacant:snapshot.vacant.filter(room => !waiting.has(room)),
      archiveIndex: snapshot.archiveIndex?.filter(entry => !entry.rooms.some(room => waiting.has(room))),
      unverified:[...snapshot.unverified, ...waiting], observations:snapshot.observations.filter(o => allowed.has(o.stayId))};
  }, [snapshot, pending, ready, role]);
  return {data, loading, busy, error, refresh, save};
}
