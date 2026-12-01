"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Alert, Box, Button, Chip, Divider, InputAdornment, ListItemButton, Paper,
  Stack, TextField, Typography,
} from "@mui/material";
import Add from "@mui/icons-material/Add";
import ArrowBack from "@mui/icons-material/ArrowBack";
import ChevronRight from "@mui/icons-material/ChevronRight";
import DoorFrontOutlined from "@mui/icons-material/DoorFrontOutlined";
import Inventory2Outlined from "@mui/icons-material/Inventory2Outlined";
import KitchenOutlined from "@mui/icons-material/KitchenOutlined";
import MicrowaveOutlined from "@mui/icons-material/MicrowaveOutlined";
import PlaceOutlined from "@mui/icons-material/PlaceOutlined";
import Refresh from "@mui/icons-material/Refresh";
import Search from "@mui/icons-material/Search";
import { EmptyState, PageTitle } from "@/components/HotelUI";
import { IssuePhoto } from "@/components/IssuePhoto";
import { useAppContext } from "@/context/AppContext";
import { displayDate } from "@/lib/domain";
import { inventoryKindLabels, inventoryLocationLabel, type InventoryItem } from "@/lib/inventory";
import { rooms } from "@/lib/rooms";
import { InventoryDialog, type InventoryDialogAction } from "./InventoryDialog";
import { InventoryLabelsButton } from "./InventoryLabels";

const displayTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris",
});
const itemPath = (id: string) => "/inventaire/" + encodeURIComponent(id);
const normalized = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function BackToInventory() {
  return <Button component={Link} href="/inventaire" startIcon={<ArrowBack />} sx={{ mb: 2 }}>Retour à l’inventaire</Button>;
}

function InventoryDetails({ item, onMove, onEditDate }: { item: InventoryItem; onMove: () => void; onEditDate: () => void }) {
  const title = inventoryKindLabels[item.kind];
  return <>
    <BackToInventory />
    <Typography component="h1" variant="h4" sx={{ mb: 0.5 }}>{title}</Typography>
    <Typography sx={{ mb: 3 }} color="text.secondary">Nº d’inventaire <strong>{item.number}</strong></Typography>
    <Box sx={{ display: "grid", gap: 2, alignItems: "start", gridTemplateColumns: { xs: "1fr", md: "minmax(0, 1fr) minmax(0, 1fr)" } }}>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <IssuePhoto issueId={item.id} index={0} collection="inventory" alt={`${title} · ${item.number}`} lazy={false} />
        <Divider sx={{ my: 1.5 }} />
        <Typography color="text.secondary" variant="body2">Emplacement actuel</Typography>
        <Typography variant="h5" sx={{ mb: 2 }}>{inventoryLocationLabel(item.room)}</Typography>
        <Box sx={{ mb: 2 }}>
          <Typography color="text.secondary" variant="body2">Date de mise en service</Typography>
          <Typography sx={{ fontWeight: 600 }}>
            {item.commissionedOn ? <time dateTime={item.commissionedOn}>{displayDate(item.commissionedOn)}</time>
              : item.commissionedOn === null ? "Pas encore mis en service" : "Non renseignée"}
          </Typography>
          <Button size="small" onClick={onEditDate}>{item.commissionedOn ? "Modifier la date" : "Renseigner la date"}</Button>
        </Box>
        <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1, flexWrap: "wrap" }}>
          <Button startIcon={<PlaceOutlined />} variant="contained" onClick={onMove}>Déplacer l’équipement</Button>
          <InventoryLabelsButton items={[item]} />
        </Stack>
      </Paper>
      <Paper variant="outlined" component="section" sx={{ p: 2.5 }}>
        <Typography component="h2" variant="h6">Historique des emplacements</Typography>
        <Stack component="ol" spacing={2} sx={{ listStyle: "none", pl: 0, mb: 0, mt: 2 }}>
          {item.history.slice().reverse().map((entry, index) => <Box component="li" key={item.history.length - index}
            sx={{ pl: 2, borderLeft: "3px solid", borderColor: index === 0 ? "primary.main" : "divider" }}>
            <Typography sx={{ fontWeight: 700 }}>{inventoryLocationLabel(entry.room)}</Typography>
            <Typography variant="body2" color="text.secondary">{displayTime.format(new Date(entry.at))} · {entry.actor}</Typography>
            {entry.notes && <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{entry.notes}</Typography>}
            {index === item.history.length - 1 && <Typography variant="caption" color="text.secondary">Entrée dans l’inventaire</Typography>}
          </Box>)}
        </Stack>
      </Paper>
    </Box>
  </>;
}

function InventoryList({ items, onCreate, onRefresh }: { items: InventoryItem[]; onCreate: () => void; onRefresh: () => void }) {
  const [query, setQuery] = useState("");
  const search = normalized(query.trim());
  const roomSearch = rooms.includes(search);
  const filtered = items.filter(item => roomSearch ? item.room === search :
    normalized([inventoryLocationLabel(item.room), item.number, inventoryKindLabels[item.kind]].join(" ")).includes(search));
  const groups = new Map<string, InventoryItem[]>();
  for (const item of filtered) {
    const key = item.room ?? "";
    const entries = groups.get(key);
    if (entries) entries.push(item);
    else groups.set(key, [item]);
  }
  return <>
    <PageTitle title="Inventaire des équipements" description="Retrouvez les appareils par chambre ou scannez leur étiquette avec l’appareil photo du téléphone."
      action={<Button variant="contained" onClick={onCreate} startIcon={<Add />} sx={{ flexShrink: 0, minHeight: 48 }}>Ajouter un équipement</Button>} />
    {items.length > 0 && <TextField fullWidth type="search" label="Rechercher par chambre ou numéro" placeholder="Ex. 204, INV-0001, Réserve…"
      value={query} onChange={event => setQuery(event.target.value)} slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search /></InputAdornment> } }} />}
    <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", my: 2, gap: 1 }}>
      <Typography role="status" variant="body2">{filtered.length} équipement{filtered.length > 1 ? "s" : ""}</Typography>
      <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
        <Button onClick={onRefresh} startIcon={<Refresh />}>Actualiser</Button>
        {filtered.length > 0 && <InventoryLabelsButton items={filtered} />}
      </Stack>
    </Stack>
    {!groups.size && <EmptyState title={items.length ? "Aucun équipement trouvé" : "Aucun équipement enregistré"}
      detail={items.length ? "Essayez un autre numéro de chambre, d’inventaire ou un type d’appareil." : "Ajoutez le premier appareil pour lui attribuer un numéro et imprimer son étiquette."} />}
    <Box sx={{ display: "grid", gap: 2, alignItems: "start", gridTemplateColumns: { xs: "1fr", md: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" } }}>
      {Array.from(groups).sort(([a], [b]) => a.localeCompare(b, "fr", { numeric: true })).map(([room, entries]) =>
        <Paper component="section" key={room} aria-label={inventoryLocationLabel(room)} variant="outlined" sx={{ overflow: "hidden" }}>
          <Stack direction="row" sx={{ alignItems: "center", gap: 1, p: 1.75, bgcolor: "action.hover" }}>
            {rooms.includes(room) ? <DoorFrontOutlined color="primary" /> : <Inventory2Outlined color="primary" />}
            <Typography component="h2" variant="h6" sx={{ flexGrow: 1 }}>{inventoryLocationLabel(room)}</Typography>
            <Chip size="small" label={entries.length} />
          </Stack>
          {entries.sort((a, b) => a.number.localeCompare(b.number, "fr", { numeric: true })).map(item =>
            <ListItemButton component={Link} href={itemPath(item.id)} key={item.id}
              sx={{ gap: 1.5, py: 1.25, minHeight: 64, borderTop: "1px solid", borderColor: "divider" }}>
              {item.kind === "fridge" ? <KitchenOutlined color="action" /> : <MicrowaveOutlined color="action" />}
              <Box sx={{ flexGrow: 1 }}>
                <Typography sx={{ fontWeight: 600 }}>{inventoryKindLabels[item.kind]}</Typography>
                <Typography variant="body2" color="text.secondary">{item.number}</Typography>
                <Typography variant="body2" color="text.secondary">{item.commissionedOn ? `Mis en service le ${displayDate(item.commissionedOn)}`
                  : item.commissionedOn === null ? "Pas encore mis en service" : "Mise en service à renseigner"}</Typography>
              </Box>
              <ChevronRight color="action" />
            </ListItemButton>)}
        </Paper>)}
    </Box>
  </>;
}

export function InventoryPage({ itemId }: { itemId?: string }) {
  const { request, authenticated } = useAppContext();
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [dialog, setDialog] = useState<InventoryDialogAction | null>(null);
  const sequence = useRef(0);
  const router = useRouter();
  const invalidateReads = useCallback(() => { ++sequence.current; }, []);
  const refresh = useCallback(async () => {
    if (!authenticated) return;
    const token = ++sequence.current;
    try {
      const result = await request("/api/inventory") as { items: InventoryItem[] };
      if (token !== sequence.current) return;
      setItems(result.items);
      setError("");
    } catch (e) {
      if (token === sequence.current) setError(e instanceof Error ? e.message : "Chargement impossible.");
    }
  }, [authenticated, request]);
  useEffect(() => {
    const timer = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.clearTimeout(timer);
      invalidateReads();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [refresh, invalidateReads]);
  const item = itemId && items?.find(candidate => candidate.id === itemId);
  return <>
    {error && <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" onClick={refresh}>Réessayer</Button>}>{error}</Alert>}
    {saved && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved("")} closeText="Fermer">{saved}</Alert>}
    {!items ? !error && <Typography role="status">Chargement de l’inventaire…</Typography> :
      !itemId ? <InventoryList items={items} onCreate={() => setDialog({ action: "create" })} onRefresh={refresh} /> :
      item ? <InventoryDetails item={item} onMove={() => setDialog({ action: "move", item })}
        onEditDate={() => setDialog({ action: "setCommissionedOn", item })} /> :
      <><BackToInventory /><Alert severity="warning">Équipement introuvable. Vérifiez le numéro imprimé sur l’étiquette dans l’inventaire.</Alert></>}
    {dialog && <InventoryDialog {...dialog} onClose={() => setDialog(null)}
      onConflict={() => { setDialog(null); void refresh(); }}
      onSaved={updated => {
        invalidateReads();
        setItems(current => [...(current ?? []).filter(entry => entry.id !== updated.id), updated]);
        setDialog(null);
        setError("");
        if (dialog.action === "create") router.push(itemPath(updated.id));
        else if (dialog.action === "setCommissionedOn") setSaved("Mise en service mise à jour.");
        else setSaved(`Déplacement enregistré · ${inventoryLocationLabel(updated.room)}.`);
      }} />}
  </>;
}
