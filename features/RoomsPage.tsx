"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, TextField, Typography } from "@mui/material";
import { useAppContext } from "@/context/AppContext";
import { useEntries } from "@/context/EntriesContext";
import { PageTitle } from "@/components/HotelUI";
import { RoomFilters, RoomSearchField, useRoomFilters } from "@/components/RoomFilters";
import TuneRounded from "@mui/icons-material/TuneRounded";
import HistoryRounded from "@mui/icons-material/HistoryRounded";
import PrintOutlined from "@mui/icons-material/PrintOutlined";
import PictureAsPdfOutlined from "@mui/icons-material/PictureAsPdfOutlined";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import { RoomHistoryDialog } from "@/components/RoomHistoryDialog";
import { RoomPriorities } from "@/components/RoomPriorities";
import { RoomInspectionDialog } from "@/components/RoomInspectionDialog";
import { RoomChecklistPrintDialog } from "@/components/RoomChecklistPrintDialog";
import { displayDate } from "@/lib/domain";
import { cafardCases } from "@/lib/cafards";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";
import { cleaningText, rooms, type RoomEntry } from "@/lib/rooms";
import { completeRoomInspection, nextAfterVisit, roomRotation } from "@/lib/roomRotation";
import { checklistIssues, checklistView, type ChecklistTask } from "@/lib/roomChecklistView";
import { RoomAvailabilityCheckbox } from "@/components/RoomAvailabilityCheckbox";
import { useRoomTour } from "@/lib/useRoomTour";
import { latestRoomTypes } from "@/lib/work";

const rotationReasons = { never: "À compléter", overdue: "En retard", today: "Aujourd’hui", followup: "Suivi dû", scheduled: "Planifié", done: "Fait" } as const;

function FollowUpLinks({ room, vacancy, flags, cafards }: {
  room: string; vacancy?: string; flags: { technical: number; room_clutter: number }; cafards: boolean;
}) {
  const count = flags.technical;
  const label = count === 1 ? "1 problème technique" : `${count} problèmes techniques`;
  return <>
    {count > 0 && <Button component={Link} href={`/anomalies?chambre=${room}`} aria-label={`${label} · chambre ${room}`}
      color="warning" variant="outlined" size="small" sx={{ minHeight: 44 }}>{label}</Button>}
    {flags.room_clutter > 0 && <Button component={Link} href={`/etat-general-de-chambre?chambre=${room}`}
      color="warning" variant="outlined" size="small" sx={{ minHeight: 44 }}>Chambre encombrée</Button>}
    {cafards && <Stack spacing={0.25}>
      {vacancy && <Typography variant="caption" color="warning.main" sx={{ fontWeight: 700 }}>Suivi cafards</Typography>}
      <Button component={Link} href={`/cafards?chambre=${room}`} aria-label={`Suivi cafards · chambre ${room}`}
        variant="outlined" color="warning" size="small" sx={{ minHeight: 44 }}>
        {vacancy ? `${room} · ${vacancy}` : "Suivi cafards"}
      </Button>
    </Stack>}
  </>;
}

export default function RoomsPage() {
  const { roomInspections = [], issues, hotelName } = useAppContext();
  const { pending, reviewPending } = useEntries();
  const {
    rotation, day, availabilityStates, currentHistory, workEvents, hasPendingControls,
    latest, pendingIds, eligibleRooms, eligible, deferred, usualGoal,
    config, dailyTarget, changePreference, preferencesError,
  } = useRoomTour();
  const [room, setRoom] = useState<string | null>(null);
  const [historyRoom, setHistoryRoom] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const roomTypes = useMemo(() => latestRoomTypes(workEvents), [workEvents]);
  const typeFor = (n: string) => roomTypes.get(n)?.roomType || "Non renseigné";
  const typeOptions = [...new Set(rooms.map(typeFor))].sort((a, b) => a.localeCompare(b, "fr"));
  const controls = useRoomFilters<ChecklistTask>(typeOptions);
  const { search, task, setTask, filter } = controls;
  const [settings, setSettings] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState("");
  const [exportError, setExportError] = useState("");
  const queued = useMemo(() => pending.filter(p => p.entry.type === "createRoomInspection").map(p => p.entry as RoomEntry), [pending]);
  const history = useMemo(() => {
    const savedIds = new Set(roomInspections.map(record => record.id));
    return [...roomInspections, ...queued.filter(record => !savedIds.has(record.id))];
  }, [queued, roomInspections]);
  const confirmedToday = useMemo(() => new Set(roomInspections.filter(record => record.date === day && completeRoomInspection(record)).map(record => record.room)), [roomInspections, day]);
  const blockedToday = new Map<string, string>();
  const pendingStatus = new Map<string, string>();
  for (const { entry, blocked } of pending) {
    if (entry.type !== "createRoomInspection") continue;
    if (blocked) {
      pendingStatus.set(entry.room, "Contrôle à vérifier dans les envois");
      if (entry.date === day && !blockedToday.has(entry.room)) blockedToday.set(entry.room, entry.id);
    } else if (pendingIds.has(entry.id) && !pendingStatus.has(entry.room)) {
      pendingStatus.set(entry.room, "Contrôle en attente d’envoi");
    }
  }
  const activeCafards = useMemo(() => new Set(cafardCases(currentHistory, workEvents, cafardSeedsFromIssues(issues))
    .filter(record => record.status !== "resolu").map(record => record.room)), [currentHistory, workEvents, issues]);
  const openByRoom = useMemo(() => checklistIssues(issues), [issues]);
  const visibleDeferred = deferred.filter(n => eligible.has(n) && !rotation.done.includes(n));
  const free = rooms.filter(n => availabilityStates.get(n)?.vacancyReason === "available");
  const hasWorks = rooms.some(n => availabilityStates.get(n)?.vacancyReason === "works");
  const emptyRotationMessage = hasWorks ? "Les chambres sont libres ou en travaux. Aucune tournée à prévoir." : "Toutes les chambres sont marquées libres. Aucune tournée à prévoir.";
  const { visibleGroups, outsideTour, taskOptions, tasks, counts, visibleCount, exact, related, followUps } = checklistView({
    ...controls, typeFor, day, latest, rotation, states: availabilityStates, issues: openByRoom, deferred: visibleDeferred, activeCafards,
  });
  const selectedOffTour = filter === "free" || filter === "works" || !!search.trim() || !!controls.roomType || controls.group !== "all" || task !== "all";
  const manualAlerts = outsideTour.filter(n => {
    const flags = openByRoom.get(n)!;
    return flags.technical || flags.room_clutter || activeCafards.has(n) || followUps.has(n) || pendingStatus.has(n);
  });
  const manualOthers = outsideTour.filter(n => !manualAlerts.includes(n));
  const printSelection = visibleGroups.flatMap(g => g.rooms).concat(selectedOffTour ? outsideTour : []);
  function nextRoom(complete: boolean, visitDate: string, occupied?: boolean | null) {
    if (!room || visitDate !== day) return;
    // Occupancy revisions take precedence over a visit's observation.
    return nextAfterVisit(rotation, room, complete, occupied === false && !availabilityStates.get(room)?.source);
  }
  const extraCount = Math.min(5, rotation.candidates.length);
  const cycleWorkDays = rotation.total ? Math.ceil(rotation.total / Math.min(rotation.total, usualGoal)) : 0;
  function openControl(n: string | null) {
    const blockedId = n && blockedToday.get(n);
    if (blockedId) {
      setRoom(null);
      reviewPending(blockedId);
    } else setRoom(n);
  }
  function extendTour() {
    if (!config || !extraCount) return;
    changePreference({ extendedDay: day, extendedGoal: Math.min(rotation.total, Math.max(rotation.goal, rotation.done.length) + extraCount) });
    setMessage(`${extraCount} chambre(s) ajoutée(s) à la tournée d’aujourd’hui. Votre objectif habituel reste ${usualGoal} par jour.`);
  }
  function showRooms(nextFilter: ChecklistTask) {
    controls.reset(nextFilter);
    requestAnimationFrame(() => document.getElementById("room-checklist-filters")?.scrollIntoView({ block: "start" }));
  }
  function deferRoom() {
    if (!room || !config) return;
    const updatedDeferred = [...new Set([...deferred, room])];
    changePreference({ deferredDay: day, deferred: updatedDeferred });
    setMessage(`Chambre ${room} reportée à demain. Le brouillon est conservé. Le report ne compte pas comme un contrôle.`);
    const updatedTour = roomRotation(currentHistory, day, dailyTarget, config.intervalDays, updatedDeferred, eligibleRooms);
    openControl(updatedTour.next ?? null);
  }
  async function exportFreeRooms() {
    setExporting(true); setExportError("");
    try { const { downloadFreeRoomsReport } = await import("@/lib/roomPdfExport"); await downloadFreeRoomsReport({ hotelName, history: currentHistory, workEvents }); }
    catch (error) { setExportError((error as Error).message); }
    finally { setExporting(false); }
  }
  function manualRow(n: string) {
    const vacancy = availabilityStates.get(n)?.vacancyReason === "works" ? "En travaux" : "Libre";
    const flags = openByRoom.get(n)!;
    return <Stack component="li" key={n} direction="row" useFlexGap sx={{ gap: 1, flexWrap: "wrap", alignItems: "center",
      borderTop: "1px solid", borderColor: "divider", pt: 1, minWidth: 0, overflowWrap: "anywhere" }}>
      <Box sx={{ flex: "1 1 124px", minWidth: 0 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>{n} · {vacancy}</Typography>
        {roomTypes.has(n) && <Typography variant="body2" color="text.secondary">{typeFor(n)}</Typography>}
        {flags.urgency && <Typography variant="body2" color={flags.urgency === "Haute" ? "warning.main" : "error.main"} sx={{ fontWeight: 700 }}>
          {flags.urgency === "Incendie" ? "Risque d’incendie" : `Priorité ${flags.urgency.toLowerCase()}`}
        </Typography>}
        {followUps.has(n) && <Typography variant="body2" color="warning.main">Mauvais état · suivi à faire</Typography>}
        {pendingStatus.has(n) && <Typography variant="caption" color="warning.main">{pendingStatus.get(n)}</Typography>}
      </Box>
      <FollowUpLinks flags={flags} room={n} vacancy={vacancy} cafards={activeCafards.has(n)} />
      <Button size="small" aria-label={`Historique de la chambre ${n}`} onClick={() => setHistoryRoom(n)}>Historique</Button>
      <Button size="small" variant="outlined" sx={{ minHeight: 44 }} onClick={() => openControl(n)}
        aria-label={`Contrôle manuel de la chambre ${n}`}>Contrôle manuel · {n}</Button>
    </Stack>;
  }
  const next = rotation.next;
  const progress = rotation.goal ? Math.min(100, rotation.done.length / rotation.goal * 100) : 0;
  return <>
    <PageTitle title="Contrôle des chambres" description="Suivez la tournée ou retrouvez une chambre par numéro ou par occupant."
      action={<Box sx={{ display: "flex", width: { xs: "100%", sm: 340 }, minWidth: 0 }}><RoomSearchField {...controls} /></Box>} />
    <Stack spacing={2}>
      {message && <Alert severity="info" onClose={() => setMessage("")}>{message}</Alert>}
      {preferencesError && <Alert severity="error">{preferencesError}</Alert>}
      <RoomPriorities issues={issues} />
      <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 }, borderTop: "3px solid", borderTopColor: "primary.main" }}>
        <Stack spacing={1.5}>
          <Stack direction="row" useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <Typography component="h2" variant="h6">Votre tournée du jour</Typography>
            <Typography variant="caption" color="text.secondary">{displayDate(day)}</Typography>
            <Button size="small" sx={{ ml: "auto" }} startIcon={<TuneRounded />} onClick={() => setSettings(!settings)} aria-expanded={settings}>Régler</Button>
          </Stack>
          <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: { xs: "1fr", md: "1fr minmax(320px, 42%)" }, alignItems: "center" }}>
            <Box>
              <Typography variant="body2"><strong>{rotation.done.length} / {rotation.goal}</strong> contrôles complets aujourd’hui{hasPendingControls ? " · dont des envois en attente" : ""}</Typography>
              <LinearProgress aria-label="Objectif du jour" variant="determinate" value={progress} sx={{ height: 8, borderRadius: 4, my: 0.75 }} />
              <Typography variant="caption" color="text.secondary">
                {rotation.covered} sur {rotation.total} chambres contrôlées en {rotation.interval} j · {rotation.plan.length} à visiter dans la tournée
              </Typography>
            </Box>
            {next ? <Button variant="contained" endIcon={<ArrowForwardRounded />} onClick={() => openControl(next)} disabled={!config} sx={{ minHeight: 50 }}>
              {blockedToday.has(next) ? "Vérifier l’envoi" : tasks.partial.has(next) ? "Reprendre la visite" : "Continuer la tournée"} · chambre {next}
            </Button> : <Alert severity={rotation.total && !hasPendingControls ? "success" : "info"}>
              {!rotation.total ? emptyRotationMessage
                : hasPendingControls ? "Des contrôles de la tournée attendent la confirmation du serveur."
                : rotation.candidates.length && rotation.done.length >= rotation.goal ? "Objectif du jour atteint. Vous pouvez prolonger la tournée."
                : rotation.due.length ? "Les chambres restantes ont été reportées. Vous pouvez les reprendre ci-dessous."
                : "Tous les contrôles prévus sont à jour. Les prochains suivis restent programmés."}
            </Alert>}
          </Box>
          {dailyTarget > usualGoal && <Typography variant="caption" color="text.secondary">Tournée prolongée pour aujourd’hui · objectif habituel de {Math.min(rotation.total, usualGoal)} chambres.</Typography>}
          {rotation.done.length >= rotation.goal && extraCount > 0 && <Button variant="contained" disabled={!config} onClick={extendTour} sx={{ minHeight: 48 }}>Ajouter {extraCount} chambre{extraCount > 1 ? "s" : ""} à la tournée</Button>}
          <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.75 }}>
            <Chip label={`${rotation.done.length} fait${rotation.done.length === 1 ? "" : "s"}`} onClick={() => showRooms("done")} color="success" variant="outlined" />
            <Chip label={`${rotation.neverRooms.length} sans contrôle complet`} onClick={() => showRooms("never")} variant="outlined" />
            <Chip label={`${rotation.overdueRooms.length} en retard`} onClick={() => showRooms("overdue")} color={rotation.overdueRooms.length ? "warning" : "default"} variant="outlined" />
            {tasks.priority.size > 0 && <Chip label={`${tasks.priority.size} prioritaire${tasks.priority.size > 1 ? "s" : ""}`} onClick={() => showRooms("priority")} color="error" variant="outlined" />}
            {rotation.partialToday.length > 0 && <Chip label={`${rotation.partialToday.length} à reprendre`} onClick={() => showRooms("partial")} color="warning" variant="outlined" />}
          </Stack>
          {settings && <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">La tournée regroupe les chambres par étage. Les chambres sans contrôle complet et les échéances les plus anciennes sont prioritaires. Une chambre visitée partiellement aujourd’hui est proposée après les autres.</Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField label="Objectif quotidien" type="number" value={usualGoal} onChange={e => changePreference({ dailyGoal: Math.max(1, Math.min(rooms.length, Math.floor(Number(e.target.value)) || 1)), extendedDay: undefined, extendedGoal: undefined })} slotProps={{ htmlInput: { min: 1, max: rooms.length, step: 1 } }} helperText="Votre objectif habituel, limité au nombre de chambres à suivre." />
              <TextField label="Intervalle cible (jours)" type="number" value={config?.intervalDays || 7} onChange={e => changePreference({ intervalDays: Math.max(1, Math.min(60, Math.floor(Number(e.target.value)) || 1)) })} slotProps={{ htmlInput: { min: 1, max: 60, step: 1 } }} />
            </Stack>
            <Typography variant="caption">Un tour sans visites supplémentaires demande environ {cycleWorkDays} jours de travail à votre rythme habituel. Les délais comptent les jours calendaires, y compris les week-ends. Réglages et reports sont mémorisés sur cet appareil.</Typography>
            {rotation.suggestedGoal > Math.min(rotation.total, usualGoal) && <Alert severity="warning" sx={{ "& .MuiAlert-message": { minWidth: 0 } }}>
              <Typography variant="body2">Rythme conseillé : {rotation.suggestedGoal} contrôles par jour calendaire en moyenne, pour la couverture régulière et les suivis à 4 jours. Prévoyez davantage les jours travaillés si vous ne passez pas chaque jour.</Typography>
              <Button disabled={!config} onClick={() => changePreference({ dailyGoal: rotation.suggestedGoal, extendedDay: undefined, extendedGoal: undefined })} sx={{ mt: 1, minHeight: 44 }}>Adopter {rotation.suggestedGoal} par jour</Button>
            </Alert>}
          </Stack>}
          {next && <details key={search.trim() ? "search" : "tour"} open={search.trim() ? undefined : true}>
            <summary style={{ cursor: "pointer", fontWeight: 700 }}>Ordre de passage · {rotation.plan.length}</summary>
            <Stack role="group" aria-label="Chambres de la tournée" spacing={1.5} sx={{ mt: 1 }}>
              {rotation.planByFloor.map(floor => {
                const retry = tasks.partial.has(floor.rooms[0]);
                const title = retry ? `À reprendre · ${floor.label}` : floor.label;
                return <Box key={title} role="group" aria-label={title}>
                  <Typography variant="subtitle2" component="h3" color={retry ? "warning.main" : "text.secondary"} sx={{ mb: 0.75, fontWeight: 700 }}>
                    {title} · {floor.rooms.length} chambre{floor.rooms.length > 1 ? "s" : ""}
                  </Typography>
                  <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(3, minmax(0, 1fr))", sm: "repeat(5, minmax(0, 1fr))", lg: "repeat(8, minmax(0, 1fr))" }, gap: 1 }}>
                    {floor.rooms.map(n => {
                      const urgency = openByRoom.get(n)?.urgency;
                      const reason = rotation.byRoom.get(n)!.reason;
                      const color = urgency === "Incendie" || urgency === "Critique" ? "error"
                        : urgency || retry || followUps.has(n) || reason === "overdue" ? "warning" : "primary";
                      const status = blockedToday.has(n) ? "Envoi bloqué" : urgency === "Incendie" ? "Risque feu" : urgency === "Haute" ? "Priorité haute" : urgency ||
                        (retry ? "À reprendre" : followUps.has(n) ? "Suivi dû" : n === next ? "Suivante" : rotationReasons[reason]);
                      return <Button key={n} variant="outlined" color={color} onClick={() => openControl(n)}
                        aria-label={`Ouvrir la chambre ${n} dans la tournée`} aria-describedby={`rotation-status-${n}`}
                        sx={{ minWidth: 0, height: 90, width: "100%", p: 0.5, borderColor: color === "primary" && n !== next ? "divider" : undefined,
                          ...(n === next && { bgcolor: "action.selected", borderWidth: 2 }) }}>
                        <Stack spacing={0.25} sx={{ alignItems: "center", width: "100%", minWidth: 0 }}>
                          <Typography component="strong" sx={{ fontWeight: 800, fontSize: 20, lineHeight: 1.15 }}>{n}</Typography>
                          {roomTypes.has(n) && <Typography variant="caption" noWrap sx={{ maxWidth: "100%", lineHeight: 1.3 }} title={typeFor(n)}>{typeFor(n)}</Typography>}
                          <Typography id={`rotation-status-${n}`} variant="caption" sx={{ fontWeight: 700, lineHeight: 1.3, overflowWrap: "anywhere" }}>{status}</Typography>
                        </Stack>
                      </Button>;
                    })}
                  </Box>
                </Box>;
              })}
            </Stack>
          </details>}
          {rotation.candidates.length > rotation.plan.length && <Typography variant="body2" color="text.secondary">{rotation.candidates.length - rotation.plan.length} chambre(s) à contrôler restent après cette tournée. Elles gardent leur place dans la file.</Typography>}
          {rotation.due.length > 0 && <Button variant="text" onClick={() => showRooms("due")} sx={{ alignSelf: "flex-start", minHeight: 44 }}>Voir toutes les chambres à contrôler ({rotation.due.length})</Button>}
          {visibleDeferred.length > 0 && <details><summary style={{ cursor: "pointer" }}>{visibleDeferred.length} chambre(s) reportée(s) aujourd’hui</summary><Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1, mt: 1 }}>{visibleDeferred.map(n => <Button key={n} onClick={() => { changePreference({ deferred: deferred.filter(item => item !== n) }); openControl(n); }}>Reprendre {n}</Button>)}</Stack></details>}
          {rotation.waitingPoorRooms.length > 0 && <details>
            <summary style={{ cursor: "pointer" }}>Suivis de mauvais état à venir ({rotation.waitingPoorRooms.length})</summary>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Le suivi attend 4 jours après la dernière visite. Un contrôle complet manquant ou en retard reste à faire.</Typography>
            <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1, mt: 1 }}>{rotation.waitingPoorRooms.map(n => <Button key={n} variant="outlined" onClick={() => openControl(n)} sx={{ minHeight: 44 }}>Ch. {n} · {displayDate(rotation.byRoom.get(n)!.waitingUntil!)}</Button>)}</Stack>
          </details>}
        </Stack>
      </Paper>
      <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1 }}>
        <Button startIcon={<HistoryRounded />} onClick={() => setHistoryRoom("all")}>Historique de tous les contrôles</Button>
        <Button startIcon={<PrintOutlined />} onClick={() => setPrinting(true)}>Imprimer le checklist (PDF)</Button>
        <Button startIcon={<PictureAsPdfOutlined />} disabled={exporting || !free.length} onClick={() => void exportFreeRooms()}>{exporting ? "Préparation du PDF…" : `Exporter en PDF · Chambres libres (${free.length})`}</Button>
      </Stack>
      {exportError && <Alert severity="error">{exportError}</Alert>}
      <Stack direction="row" useFlexGap sx={{ gap: 1, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <Typography variant="h6" component="h2">Liste des chambres</Typography>
        <Button component={Link} href={exact ? `/occupation?chambre=${exact}` : "/occupation"} endIcon={<ArrowForwardRounded />}>Occupation des chambres</Button>
      </Stack>
      <RoomFilters {...controls} separateSearch counts={counts} total={rooms.length} visible={visibleCount} outsideTourCount={outsideTour.length}>
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.75 }} role="group" aria-label="Filtrer les contrôles">
          {taskOptions.map(({ key, label, count }) => <Chip key={key} aria-label={label} label={`${label} · ${count}`}
            onClick={() => setTask(task === key ? "all" : key)} aria-pressed={task === key}
            color={task === key ? "primary" : "default"} variant={task === key ? "filled" : "outlined"}
            sx={{ maxWidth: "100%", minHeight: 34, height: "auto", "& .MuiChip-label": { whiteSpace: "normal", py: 0.5 } }} />)}
        </Stack>
      </RoomFilters>
      {!!outsideTour.length && <Paper component="section" aria-label="Hors tournée" variant="outlined" sx={{ p: 1.5 }}>
        <Stack spacing={1}>
          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700 }}>Hors tournée · {outsideTour.length}</Typography>
          <Typography variant="body2" color="text.secondary">
            Les chambres libres ou en travaux restent accessibles en contrôle manuel. Elles ne comptent pas dans l’objectif du jour.
          </Typography>
          {!!manualAlerts.length && <>
            <Typography variant="subtitle2" color="warning.main" sx={{ fontWeight: 700 }}>Suivis à vérifier · {manualAlerts.length}</Typography>
            <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }}>{manualAlerts.map(manualRow)}</Stack>
          </>}
          {!!manualOthers.length && <details key={selectedOffTour ? "filtered" : "all"} open={selectedOffTour || undefined}>
            <summary style={{ cursor: "pointer" }}>Contrôle manuel · chambres libres ou en travaux ({manualOthers.length})</summary>
            <Stack component="ul" spacing={1} sx={{ p: 0, m: 0, mt: 1 }}>{manualOthers.map(manualRow)}</Stack>
          </details>}
        </Stack>
      </Paper>}
      {!visibleCount && <Alert severity="info" action={<Button onClick={() => controls.reset()}>Tout afficher</Button>}>Aucune chambre ne correspond à ces filtres.</Alert>}
      {visibleGroups.map(g => <Box component="section" key={g.label} aria-label={g.label}>
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>{g.label} · {g.rooms.length}</Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: visibleCount === 1 ? "minmax(0, 360px)" : "repeat(auto-fill, minmax(min(100%, 172px), 1fr))", gap: 1.5 }}>
          {g.rooms.map(n => {
            const record = latest.get(n), open = openByRoom.get(n)!, done = tasks.done.has(n), target = tasks.target.has(n), partial = tasks.partial.has(n);
            const detail = rotation.byRoom.get(n)!;
            const borderColor = open.urgency === "Incendie" || open.urgency === "Critique" ? "error.main"
              : tasks.priority.has(n) || partial || tasks.overdue.has(n) ? "warning.main"
              : done ? "success.main" : target ? "primary.main" : "divider";
            return <Paper component="article" key={n} aria-label={`Chambre ${n}`} variant="outlined" sx={{ p: 1.5, minWidth: 0, height: "100%", display: "flex", flexDirection: "column", borderTop: "3px solid", borderTopColor: borderColor, overflowWrap: "anywhere" }}>
              <Stack spacing={0.75} sx={{ flex: 1 }}>
                <Stack direction="row" useFlexGap sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h4" component="h3" sx={{ fontSize: 32, lineHeight: 1.2, fontWeight: 800 }}>{n}</Typography>
                    {roomTypes.has(n) && <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>{typeFor(n)}</Typography>}
                  </Box>
                  {done ? <Chip label={confirmedToday.has(n) ? "Fait" : "À envoyer"} color={confirmedToday.has(n) ? "success" : "warning"} size="small" />
                    : partial ? <Chip label="À reprendre" color="warning" size="small" />
                    : target && <Chip label="Tournée" color="primary" size="small" variant="outlined" />}
                </Stack>
                {open.urgency && <Typography variant="caption" sx={{ fontWeight: 700 }} color={open.urgency === "Haute" ? "warning.main" : "error.main"}>
                  {open.urgency === "Incendie" ? "Risque d’incendie" : `Priorité ${open.urgency.toLowerCase()}`}
                </Typography>}
                {related.has(n) && <Chip label={"Liée à la " + exact} color="info" size="small" variant="outlined" />}
                <Typography variant="caption">{detail.lastComplete ? `Contrôle complet · ${displayDate(detail.lastComplete)}` : "Sans contrôle complet"}</Typography>
                {record && !completeRoomInspection(record) && <Typography variant="caption" color="text.secondary">Visite partielle · {displayDate(record.date)}</Typography>}
                {detail.reason === "overdue" && <Typography variant="caption" color="warning.main">Contrôle complet en retard</Typography>}
                {detail.reason === "today" && <Typography variant="caption" color="primary">Contrôle prévu aujourd’hui</Typography>}
                {followUps.has(n) && <Typography variant="caption" color="warning.main" sx={{ fontWeight: 700 }}>Mauvais état · suivi à faire</Typography>}
                {detail.waitingUntil && <Typography variant="caption" color="text.secondary">Mauvais état · suivi le {displayDate(detail.waitingUntil)}</Typography>}
                {(detail.reason === "scheduled" || done) && detail.regularDueOn && (!detail.waitingUntil || detail.regularDueOn < detail.waitingUntil) &&
                  <Typography variant="caption" color="text.secondary">Prochain contrôle · {displayDate(detail.regularDueOn)}</Typography>}
                <RoomAvailabilityCheckbox room={n} day={day} availability={availabilityStates.get(n)!} inspection={record} inspectionPending={!!record && pendingIds.has(record.id)} />
                {record?.occupied === false && <Typography variant="caption">Dernier contrôle · Ménage {cleaningText(record).toLowerCase()}</Typography>}
                <FollowUpLinks flags={open} room={n} cafards={activeCafards.has(n)} />
                {pendingStatus.has(n) && <Typography variant="caption" color="warning.main">{pendingStatus.get(n)}</Typography>}
                {tasks.deferred.has(n) && <Typography variant="caption">Reportée à demain</Typography>}
                <Box sx={{ flex: 1 }} />
                <Button variant={target || partial ? "contained" : "outlined"} onClick={() => openControl(n)}
                  aria-label={`${blockedToday.has(n) ? "Reprendre le contrôle de" : "Contrôler"} la chambre ${n}`} sx={{ minHeight: 48 }}>
                  {blockedToday.has(n) ? "Reprendre le contrôle" : done ? "Recontrôler" : partial ? "Reprendre" : "Contrôler"}
                </Button>
                <Button aria-label={`Historique de la chambre ${n}`} onClick={() => setHistoryRoom(n)}>Historique</Button>
              </Stack>
            </Paper>;
          })}
        </Box>
      </Box>)}
    </Stack>
    {room && <RoomInspectionDialog key={room} room={room} nextRoom={eligible.has(room) ? nextRoom : undefined} onClose={() => setRoom(null)}
      onDefer={eligible.has(room) && !tasks.done.has(room) ? deferRoom : undefined}
      onSaved={(advance, visitDate, destination) => {
        setMessage(`Contrôle de la chambre ${room} du ${displayDate(visitDate)} conservé. Le statut d’envoi reste visible jusqu’à la confirmation du serveur.`);
        openControl(advance ? destination ?? null : null);
      }} />}
    {historyRoom && <RoomHistoryDialog key={historyRoom} room={historyRoom === "all" ? undefined : historyRoom} history={history} issues={issues} onClose={() => setHistoryRoom(null)} />}
    {printing && <RoomChecklistPrintDialog hotelName={hotelName} selectedRooms={printSelection} tour={rotation.plan.map(n => rotation.byRoom.get(n)!)} history={history} date={day} blockedIds={pending.filter(p => p.blocked).map(p => p.entry.id)} onClose={() => setPrinting(false)} />}
  </>;
}
