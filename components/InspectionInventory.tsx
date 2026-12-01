"use client";

import { useEffect, useState } from "react";
import { Alert, Box, Stack, TextField, Typography } from "@mui/material";
import { useAppContext } from "@/context/AppContext";
import { deviceStore } from "@/lib/deviceStore";
import { today } from "@/lib/domain";
import { inventoryKindLabels, type InventoryItem, type InventoryKind } from "@/lib/inventory";
import { wasInRoomOnDate } from "@/lib/roomIssueMatching";
import type { RoomEntry } from "@/lib/rooms";
import { QuickChoice } from "./QuickChoice";

type Item = Pick<InventoryItem, "id" | "number" | "kind">;
type Equipment = NonNullable<RoomEntry["inventoryEquipment"]>;
export type InspectionInventorySnapshot = { room: string; date: string; items: Item[]; cached?: boolean };
export const applianceKinds = Object.keys(inventoryKindLabels) as InventoryKind[];

export function useInspectionInventory(room: string, date?: string) {
  const { request } = useAppContext();
  const [lookup, setLookup] = useState<{ key: string; snapshot?: InspectionInventorySnapshot }>();
  const key = `inventory-checklist:${room}:${date}`;
  useEffect(() => {
    if (!date) return;
    let active = true;
    let revision = 0;
    async function read(visitDate: string) {
      const current = ++revision;
      try {
        const { items } = await request("/api/inventory", { signal: AbortSignal.timeout(12_000) }) as { items: InventoryItem[] };
        const candidates = items.filter(item => visitDate === today() ? item.room === room : wasInRoomOnDate(item, room, visitDate));
        const snapshot = { room, date: visitDate, items: candidates.map(({ id, number, kind }) => ({ id, number, kind })) };
        if (active && current === revision) {
          setLookup({ key, snapshot });
          void deviceStore("put", `last-inspection-inventory:${room}`, snapshot).catch(() => {});
        }
      } catch {
        const cached = await deviceStore<InspectionInventorySnapshot | undefined>("get", `last-inspection-inventory:${room}`).catch(() => undefined);
        if (active && current === revision) setLookup({ key, snapshot: cached?.date === visitDate ? { ...cached, cached: true } : undefined });
      }
    }
    const refresh = () => { void read(date); };
    refresh();
    window.addEventListener("online", refresh);
    return () => { active = false; window.removeEventListener("online", refresh); };
  }, [date, key, request, room]);
  return lookup?.key === key ? lookup : undefined;
}

export function inspectionEquipment(snapshot: InspectionInventorySnapshot, chosen?: Equipment) {
  const equipment: Equipment = {};
  for (const kind of applianceKinds) {
    const candidates = snapshot.items.filter(item => item.kind === kind);
    const item = candidates.find(item => item.id === chosen?.[kind]?.id) ||
      (!snapshot.cached && candidates.length === 1 ? candidates[0] : undefined);
    if (item) equipment[kind] = { id: item.id, number: item.number };
  }
  return Object.keys(equipment).length ? equipment : undefined;
}

export function InspectionInventory({ snapshot, selected, loading, onChoose, onMicrowaveCheck, microwaveCheck }: {
  snapshot?: InspectionInventorySnapshot;
  selected?: Equipment;
  loading: boolean;
  onChoose: (kind: InventoryKind, item?: Item) => void;
  onMicrowaveCheck: (result: "ok" | "probleme") => void;
  microwaveCheck?: string;
}) {
  return <Stack component="section" aria-label="Inventaire de la chambre" spacing={1.5} sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 1.5 }}>
    <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700 }}>Inventaire de la chambre</Typography>
    {!snapshot && <Typography variant="body2" role="status">{loading ? "Recherche des équipements…" : "Inventaire indisponible. Vous pouvez poursuivre le contrôle sans numéro."}</Typography>}
    {snapshot?.cached && <Alert severity="warning">Inventaire mémorisé sur cet appareil. Vérifiez le numéro sur l’étiquette avant de l’associer.</Alert>}
    {snapshot && !snapshot.items.length && <Typography variant="body2">Aucun appareil inventorié pour cette chambre à la date du contrôle.</Typography>}
    {snapshot && applianceKinds.map(kind => {
      const options = snapshot.items.filter(item => item.kind === kind);
      if (!options.length) return null;
      return <Box key={kind}>
        {options.length === 1 && !snapshot.cached
          ? <Typography>{inventoryKindLabels[kind]} · <strong>{options[0].number}</strong></Typography>
          : <TextField select fullWidth label={`${inventoryKindLabels[kind]} contrôlé`} value={selected?.[kind]?.id || ""}
            onChange={event => onChoose(kind, options.find(item => item.id === event.target.value))}
            slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
            <option value="">Choisir le numéro de l’étiquette</option>
            {options.map(item => <option key={item.id} value={item.id}>{item.number}</option>)}
          </TextField>}
        {kind === "microwave" && <QuickChoice label="Micro-ondes fonctionnel" value={microwaveCheck}
          options={[{ value: "ok", label: "OK", color: "success" }, { value: "probleme", label: "Problème", color: "error" }]}
          onChange={onMicrowaveCheck} />}
      </Box>;
    })}
  </Stack>;
}
