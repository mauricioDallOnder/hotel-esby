"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Paper, Stack, TextField, Typography } from "@mui/material";
import { AddRounded, CalendarTodayRounded, DescriptionOutlined, RestartAltRounded, SortRounded } from "@mui/icons-material";
import { CafardFollowupDialog } from "@/components/CafardFollowupDialog";
import { CafardVisitCard } from "@/components/CafardVisitCard";
import { IssueDialog } from "@/components/IssueDialog";
import { RoomSelect } from "@/components/RoomSelect";
import { useAppContext } from "@/context/AppContext";
import { useEntries } from "@/context/EntriesContext";
import { cafardCases, emptyCafardCase, type CafardCase, type CafardStatus } from "@/lib/cafards";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";
import { cafardVisit, compareVisits, deadlines, matchesVisit, visitFilters, type Deadline, type VisitFilter } from "@/lib/cafardVisits";
import { displayDate, statuses, type Issue } from "@/lib/domain";
import { defaultIssueFilters, selectIssues } from "@/lib/issueView";
import { roomAvailabilityView } from "@/lib/roomAvailabilityView";
import { roomGroups, rooms } from "@/lib/rooms";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { latestRoomTypes } from "@/lib/work";

const shortcuts = [
  ["pending", "En cours", "primary"], ["due", "Retours dus", "warning"],
  ["signale", "Présence", "error"], ["resolu", "Résolus", "success"],
] as const;
const filterKeys = Object.keys(visitFilters) as VisitFilter[];

export default function CafardsPage({ onOpenLegacyIssue }: { onOpenLegacyIssue?: (issue: Issue) => void }) {
  const params = useSearchParams();
  const { issues } = useAppContext();
  const { history, latest, pendingIds, day } = useRoomObservations();
  const { events, queued, isPending } = useWorkEvents();
  const { ready, reviewPending } = useEntries();
  const seeds = useMemo(() => cafardSeedsFromIssues(issues), [issues]);
  const records = useMemo(() => cafardCases(history, events, seeds), [history, events, seeds]);
  const visits = useMemo(() => records.map(record => cafardVisit(record, day)), [records, day]);
  const roomTypes = useMemo(() => latestRoomTypes(events), [events]);
  const availability = useMemo(() => roomAvailabilityView(events, latest), [events, latest]);
  const [search, setSearch] = useState(() => rooms.find(room => room === params.get("chambre")) || "");
  const [filter, setFilter] = useState<VisitFilter>(params.get("etat") === "due" ? "due" : "pending");
  const [floor, setFloor] = useState("");
  const [deadline, setDeadline] = useState<Deadline>("all");
  const [byFloor, setByFloor] = useState(false);
  const [editing, setEditing] = useState<CafardCase | null>(null);
  const [adding, setAdding] = useState(false);
  const [room, setRoom] = useState("");
  const [legacyIssue, setLegacyIssue] = useState<Issue | null>(null);
  const [saved, setSaved] = useState<{ room: string; id: string; status: CafardStatus } | null>(null);
  const current = saved && records.find(record => record.room === saved.room);
  const blocked = new Map<string, string>();
  for (const { entry, blocked: conflict } of queued) {
    if (conflict && entry.type === "createWorkEvent" && entry.kind === "cafardFollowup" && !blocked.has(entry.room))
      blocked.set(entry.room, entry.id);
  }

  const scoped = visits.filter(visit => visit.record.room.includes(search.trim()) && (!floor || floor === visit.floor)
    && (deadline === "all" || deadline === visit.deadline));
  const due = visits.filter(visit => visit.reminder?.due).length;
  const counts = Object.fromEntries(filterKeys.map(key => [key, scoped.filter(visit => matchesVisit(visit, key)).length]));
  const visible = scoped.filter(visit => matchesVisit(visit, filter));
  if (!byFloor) visible.sort(compareVisits);
  const existing = records.find(record => record.room === room);
  const legacy = useMemo(() => {
    if (floor || deadline !== "all" || !["pending", "all", "resolu"].includes(filter)) return [];
    const linked = new Set(seeds.flatMap(seed => seed.sourceIssueIds));
    return selectIssues(issues.filter(issue => !linked.has(issue.id)), {
      ...defaultIssueFilters, kind: "cafards", status: filter === "all" || filter === "resolu" ? filter : "pending", query: search,
    });
  }, [issues, seeds, filter, search, floor, deadline]);

  function clearShortcut() {
    if (!onOpenLegacyIssue && (params.has("etat") || params.has("chambre")))
      window.history.replaceState(null, "", "/cafards");
  }
  function changeFilter(next: VisitFilter) {
    clearShortcut();
    setFilter(next);
  }
  function reset(next: VisitFilter = "pending") {
    changeFilter(next);
    setSearch("");
    setFloor("");
    setDeadline("all");
    setByFloor(false);
  }
  function openRoom(room: string, record?: CafardCase) {
    setAdding(false);
    const conflict = blocked.get(room);
    if (conflict) reviewPending(conflict);
    else setEditing(record || emptyCafardCase(room));
  }

  return <>
    <Stack spacing={{ xs: 1.25, sm: 2 }}>
      <Stack direction={{ xs: "column", sm: "row" }} sx={{ justifyContent: "space-between", alignItems: { sm: "center" }, gap: 1.5 }}>
        <Box>
          <Typography component={onOpenLegacyIssue ? "h2" : "h1"} variant={onOpenLegacyIssue ? "h5" : "h4"}
            sx={{ fontSize: { xs: 26, sm: onOpenLegacyIssue ? 24 : 32 } }}>Suivi des cafards</Typography>
          {due > 0 ? <Button aria-label="Voir les chambres à vérifier" color="inherit" startIcon={<CalendarTodayRounded color="warning" />}
            sx={{ textAlign: "left", px: 0.5, minHeight: 40 }} onClick={() => reset("due")}>
            <span>{due} {due === 1 ? "chambre à vérifier" : "chambres à vérifier"} après traitement</span>
          </Button> : <Typography variant="body2" color="text.secondary">Vérification 7 jours après chaque application.</Typography>}
        </Box>
        <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
          <Button component={Link} href="/relatorios?scope=cafards" variant="outlined" startIcon={<DescriptionOutlined />} sx={{ minHeight: 44, flexGrow: 1 }}>Rapport</Button>
          <Button variant="contained" startIcon={<AddRounded />} disabled={!ready} onClick={() => { setRoom(""); setAdding(true); }} sx={{ minHeight: 44, flexGrow: 1 }}>Ajouter une chambre</Button>
        </Stack>
      </Stack>
      {saved && !blocked.has(saved.room) && <Alert severity={isPending(saved.id) || !current ? "info" : "success"}
        onClose={() => setSaved(null)} closeText="Masquer ce message">
        Suivi de la chambre {saved.room} conservé.{isPending(saved.id) ? " En attente d’envoi." : ""}
        {current?.status === "resolu" ? " Retrouvez-le dans les suivis résolus."
          : current && saved.status === "resolu" ? " La chambre reste en suivi. Vérifiez la dernière détection." : ""}
      </Alert>}
      {[...blocked].map(([number, id]) => <Alert key={id} severity="warning">
        Chambre {number} · Un envoi est à vérifier avant de poursuivre.
        <Button color="inherit" onClick={() => reviewPending(id)}>Comparer les versions</Button>
      </Alert>)}
      <Box role="group" aria-label="Choisir les suivis" sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "repeat(2, 1fr)", sm: "repeat(4, 1fr)" } }}>
        {shortcuts.map(([key, label, color]) => <Button key={key} aria-pressed={filter === key} color={color}
          variant={filter === key ? "contained" : "outlined"} onClick={() => changeFilter(key)}
          sx={{ justifyContent: "space-between", px: { xs: 1.25, sm: 2 }, py: 1, gap: 0.5, lineHeight: 1.2, bgcolor: filter === key ? undefined : "background.paper" }}>
          {label}<Box component="span" sx={{ fontSize: 23, fontWeight: 800 }}>{counts[key]}</Box>
        </Button>)}
      </Box>
      <Paper variant="outlined" sx={{ p: 1.5, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "1.1fr 0.9fr 1.3fr 1fr" } }}>
        <TextField size="small" type="search" label="Chambre" value={search} onChange={event => { clearShortcut(); setSearch(event.target.value); }}
          slotProps={{ htmlInput: { inputMode: "numeric", "aria-label": "Rechercher une chambre" } }} />
        <TextField size="small" select label="Étage" value={floor} onChange={event => setFloor(event.target.value)} slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
          <option value="">Tous les étages</option>
          {roomGroups.map(group => <option key={group.label}>{group.label}</option>)}
        </TextField>
        <TextField size="small" select label="État du suivi" value={filter} onChange={event => changeFilter(event.target.value as VisitFilter)} slotProps={{ select: { native: true } }}>
          {filterKeys.map(key => <option key={key} value={key}>{visitFilters[key]} · {counts[key]}</option>)}
        </TextField>
        <TextField size="small" select label="Échéance" value={deadline} onChange={event => setDeadline(event.target.value as Deadline)} slotProps={{ select: { native: true } }}>
          {Object.entries(deadlines).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </TextField>
      </Paper>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 0.5 }}>
        <Typography variant="body2" color="text.secondary" role="status">{visible.length} {visible.length === 1 ? "chambre" : "chambres"}
          <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}> · {displayDate(day)}</Box>
        </Typography>
        <Stack direction="row" sx={{ alignItems: "center" }}>
          {(search || floor || deadline !== "all" || filter !== "pending") && <IconButton title="Réinitialiser les filtres" aria-label="Réinitialiser les filtres" onClick={() => reset()}><RestartAltRounded /></IconButton>}
          <Button size="small" startIcon={<SortRounded />} onClick={() => setByFloor(!byFloor)}>{byFloor ? "Par étage" : "Par priorité"}</Button>
        </Stack>
      </Stack>
      {!visible.length && !legacy.length && <Alert severity="info">{filter === "due" && !due ? "Toutes les vérifications après traitement sont à jour." : "Aucun suivi ne correspond à cette recherche."}</Alert>}
      {visible.map(visit => <CafardVisitCard key={visit.record.room} visit={visit} roomType={roomTypes.get(visit.record.room)?.roomType}
        availability={availability.get(visit.record.room)} pending={isPending(visit.record.lastFollowupEventId || undefined) || pendingIds.has(visit.record.observationId || "")}
        onEdit={() => openRoom(visit.record.room, visit.record)} />)}
      {!!legacy.length && <Stack spacing={1}>
        <Typography component="h3" variant="h6">Signalements sans suivi de chambre</Typography>
        {legacy.map(issue => <Button key={issue.id} variant="outlined" onClick={() => (onOpenLegacyIssue || setLegacyIssue)(issue)}>
          {issue.location} · {issue.title} · {statuses[issue.status]}
        </Button>)}
      </Stack>}
    </Stack>
    {adding && <Dialog open fullWidth maxWidth="xs" onClose={() => setAdding(false)} aria-labelledby="add-cafard-title">
      <DialogTitle id="add-cafard-title">Ajouter une chambre au suivi</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
        <RoomSelect value={room} onChange={setRoom} />
        {existing && <Alert severity="info">Un suivi existe déjà pour cette chambre. Vous pouvez le mettre à jour.</Alert>}
      </Stack></DialogContent>
      <DialogActions><Button onClick={() => setAdding(false)}>Annuler</Button><Button variant="contained" disabled={!room} onClick={() => openRoom(room, existing)}>{existing ? "Ouvrir le suivi" : "Continuer"}</Button></DialogActions>
    </Dialog>}
    {editing && <CafardFollowupDialog key={editing.room + ":" + editing.revision} record={editing} onClose={() => setEditing(null)}
      onSaved={(status, id) => { setSaved({ room: editing.room, status, id }); setEditing(null); }} />}
    {legacyIssue && <IssueDialog issue={legacyIssue} onClose={() => setLegacyIssue(null)} onSaved={() => setLegacyIssue(null)} />}
  </>;
}
