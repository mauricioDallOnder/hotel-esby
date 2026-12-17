"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, TextField, Typography } from "@mui/material";
import { useAppContext } from "@/context/AppContext";
import { useEntries } from "@/context/EntriesContext";
import { PageTitle } from "@/components/HotelUI";
import { RoomFilters, useRoomFilters, type OccupancyFilter } from "@/components/RoomFilters";
import SearchRounded from "@mui/icons-material/SearchRounded";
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
import { completeRoomInspection, daysSince, nextPlannedRoom, roomRotation } from "@/lib/roomRotation";
import { issueRoom } from "@/lib/roomIssueMatching";
import { defaultIssueFilters, selectIssues } from "@/lib/issueView";
import { RoomAvailabilityCheckbox } from "@/components/RoomAvailabilityCheckbox";
import { useRoomTour } from "@/lib/useRoomTour";
import { searchRooms } from "@/lib/roomSearch";

const filters = { target: "Tournée du jour", due: "À contrôler", uncovered: "Contrôle complet à prévoir", partial: "Visites partielles du jour", never: "Sans contrôle complet", overdue: "En retard", problems: "Problèmes techniques" };
const workflowFilters = Object.keys(filters) as (keyof typeof filters)[];
const rotationReasons = { never: "À compléter", overdue: "En retard", followup: "Suivi · 4 j", scheduled: "Planifié", done: "Fait" } as const;

function CafardLink({ room, vacancy }: { room: string; vacancy?: string }) {
  const label = vacancy ? `${room} · ${vacancy}` : room;
  return <Button component={Link} href={`/cafards?chambre=${room}`} aria-label={`Suivi cafards · chambre ${label}`}
    variant="outlined" color="warning" size="small" sx={{ minHeight: 44 }}>{vacancy ? label : "Suivi cafards"}</Button>;
}

export default function RoomsPage() {
  const { roomInspections = [], issues, hotelName } = useAppContext();
  const { pending, reviewPending } = useEntries();
  const {
    rotation, day, availabilityStates, currentHistory, workEvents, hasPendingControls,
    latest, pendingIds, availability, eligibleRooms, eligible, deferred, usualGoal,
    config, dailyTarget, changePreference, preferencesError,
  } = useRoomTour();
  const [room, setRoom] = useState<string | null>(null);
  const [historyRoom, setHistoryRoom] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const controls = useRoomFilters<OccupancyFilter | keyof typeof filters>();
  const { search, group, filter, setFilter } = controls;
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
  const openByRoom = useMemo(() => {
    const counts = new Map(rooms.map(n => [n, { technical: 0, room_clutter: 0 }]));
    for (const kind of ["technical", "room_clutter"] as const) {
      for (const issue of selectIssues(issues, { ...defaultIssueFilters, kind })) {
        const roomCounts = counts.get(issueRoom(issue) || "");
        if (roomCounts) roomCounts[kind]++;
      }
    }
    return counts;
  }, [issues]);
  const visibleDeferred = deferred.filter(n => eligible.has(n) && !rotation.done.includes(n));
  const free = rooms.filter(n => availabilityStates.get(n)?.vacancyReason === "available");
  const hasWorks = rooms.some(n => availabilityStates.get(n)?.vacancyReason === "works");
  const emptyRotationMessage = hasWorks ? "Les chambres sont libres ou en travaux. Aucune tournée à prévoir." : "Toutes les chambres sont marquées libres. Aucune tournée à prévoir.";
  const nextRoom = room && eligible.has(room) ? nextPlannedRoom(rotation.plan, rotation.partialToday, room) : undefined;
  const uncovered = new Set([...rotation.neverRooms, ...rotation.overdueRooms]);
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
  function showRooms(nextFilter: keyof typeof filters) {
    controls.reset(nextFilter);
    document.getElementById("room-checklist-filters")?.scrollIntoView({ block: "start" });
  }
  function deferRoom() {
    if (!room || !config) return;
    const updatedDeferred = [...new Set([...deferred, room])];
    changePreference({ deferredDay: day, deferred: updatedDeferred });
    setMessage(`Chambre ${room} reportée à demain. Son brouillon est conservé ; elle n’est pas comptée comme contrôlée.`);
    const updatedTour = roomRotation(currentHistory, day, dailyTarget, config.intervalDays, updatedDeferred, eligibleRooms);
    openControl(updatedTour.plan.length ? updatedTour.next : null);
  }
  async function exportFreeRooms() {
    setExporting(true); setExportError("");
    try { const { downloadFreeRoomsReport } = await import("@/lib/roomPdfExport"); await downloadFreeRoomsReport({ hotelName, history: currentHistory, workEvents }); }
    catch (error) { setExportError((error as Error).message); }
    finally { setExporting(false); }
  }
  const { groups: matchingGroups, exact, related } = searchRooms(availabilityStates, day, search, group);
  const scopedGroups = matchingGroups.map(g => ({ ...g, rooms: g.rooms.filter(n => eligible.has(n)) }));
  const outsideTour = filter === "all" ? matchingGroups.flatMap(g => g.rooms.filter(n => !eligible.has(n))) : [];
  const cafardsOutsideTour = outsideTour.filter(n => activeCafards.has(n));
  const scopedRooms = scopedGroups.flatMap(g => g.rooms);
  const counts = {
    all: scopedRooms.length,
    occupied: scopedRooms.filter(n => availability.get(n) === false).length,
    unknown: scopedRooms.filter(n => availability.get(n) === undefined).length,
  };
  const visibleGroups = scopedGroups.map(g => ({ ...g, rooms: g.rooms.filter(n => {
    if (filter === "uncovered") return uncovered.has(n);
    if (filter === "partial") return rotation.partialToday.includes(n);
    if (filter === "target") return rotation.plan.includes(n);
    if (filter === "due") return rotation.due.includes(n);
    if (filter === "overdue") return rotation.overdueRooms.includes(n);
    if (filter === "never") return rotation.neverRooms.includes(n);
    if (filter === "problems") return !!openByRoom.get(n)?.technical;
    if (filter === "occupied") return availability.get(n) === false;
    if (filter === "unknown") return availability.get(n) === undefined;
    return true;
  }) })).filter(g => g.rooms.length);
  const visibleCount = visibleGroups.reduce((count, g) => count + g.rooms.length, 0);
  return <>
    <PageTitle title="Contrôle des chambres" description="Suivez la tournée proposée ou recherchez une chambre par numéro ou nom de l’occupant."
      action={<Button variant="outlined" startIcon={<SearchRounded />} sx={{ flexShrink: 0 }} onClick={() => {
        document.getElementById("room-checklist-filters")?.scrollIntoView({ block: "start" });
        document.getElementById("room-number")?.focus({ preventScroll: true });
      }}>Trouver une chambre</Button>} />
    <Stack spacing={2}>
      {message && <Alert severity="info" onClose={() => setMessage("")}>{message}</Alert>}
      {preferencesError && <Alert severity="error">{preferencesError}</Alert>}
      <RoomPriorities issues={issues} />
      <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 } }}>
        <Stack spacing={1.5}>
          <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", gap: 1 }}>
            <Box>
              <Typography variant="caption" color="text.secondary">{displayDate(day)}</Typography>
              <Typography component="h2" variant="h6">Votre tournée du jour</Typography>
            </Box>
            <Button startIcon={<TuneRounded />} onClick={() => setSettings(!settings)} aria-expanded={settings}>Régler</Button>
          </Stack>
          <Box>
            <Typography variant="body2"><strong>{rotation.done.length} / {rotation.goal}</strong> contrôles complets aujourd’hui{hasPendingControls ? " · dont des envois en attente" : ""}</Typography>
            <LinearProgress aria-label="Objectif du jour" variant="determinate" value={rotation.goal ? Math.min(100, rotation.done.length / rotation.goal * 100) : 0} sx={{ height: 8, borderRadius: 4, mt: 1 }} />
          </Box>
          {dailyTarget > usualGoal && <Typography variant="caption" color="text.secondary">Tournée prolongée pour aujourd’hui · objectif habituel de {Math.min(rotation.total, usualGoal)} chambres.</Typography>}
          <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1 }}>
            <Chip label={`${rotation.due.length} à contrôler`} onClick={() => showRooms("due")} color={rotation.due.length ? "primary" : "default"} variant="outlined" />
            <Chip label={`${rotation.neverRooms.length} sans contrôle complet`} onClick={() => showRooms("never")} variant="outlined" />
            <Chip label={`${rotation.overdueRooms.length} en retard`} onClick={() => showRooms("overdue")} color={rotation.overdueRooms.length ? "warning" : "default"} variant="outlined" />
            {rotation.partialToday.length > 0 && <Chip label={`${rotation.partialToday.length} visite(s) partielle(s) aujourd’hui`} onClick={() => showRooms("partial")} variant="outlined" />}
          </Stack>
          {settings && <Stack spacing={2}>
            <Typography variant="body2"><strong>{rotation.covered} / {rotation.total}</strong> chambres avec un contrôle complet dans les {rotation.interval} derniers jours.</Typography>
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
          {rotation.plan.length ? <>
            <Button variant="contained" endIcon={<ArrowForwardRounded />} onClick={() => openControl(rotation.next)} disabled={!config} sx={{ minHeight: 48 }}>Continuer la tournée · chambre {rotation.next}</Button>
            <Stack role="group" aria-label="Chambres de la tournée" spacing={2}>
              {rotation.planByFloor.map(floor => <Box key={floor.label} role="group" aria-label={floor.label}>
                <Typography variant="subtitle1" component="h3" sx={{ mb: 1, fontWeight: 700 }}>
                  {floor.label} · {floor.rooms.length} chambre{floor.rooms.length > 1 ? "s" : ""}
                </Typography>
                <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(3, minmax(0, 1fr))", sm: "repeat(5, minmax(0, 1fr))" }, gridAutoRows: "1fr", gap: 1 }}>
                  {floor.rooms.map(n => {
                    const priority = rotation.priorityRooms.includes(n);
                    const detail = rotation.byRoom.get(n)!;
                    return <Button key={n} variant="outlined" color={priority ? "warning" : "primary"} onClick={() => openControl(n)}
                      aria-label={`Ouvrir la chambre ${n} dans la tournée`} aria-describedby={`rotation-status-${n}`}
                      sx={{ minWidth: 0, minHeight: 70, height: "100%", width: "100%", p: 0.5,
                        ...(!priority && { borderColor: "divider", bgcolor: n === rotation.next ? "action.selected" : "background.paper" }) }}>
                      <Stack spacing={0.25} sx={{ alignItems: "center", width: "100%", minWidth: 0 }}>
                        <Typography component="strong" sx={{ fontWeight: 800, fontSize: 20, lineHeight: 1.3 }}>{n}</Typography>
                        <Typography id={`rotation-status-${n}`} variant="caption" sx={{ fontWeight: priority ? 700 : 400, lineHeight: 1.3, overflowWrap: "anywhere" }}>
                          {blockedToday.has(n) ? "Envoi à vérifier" : n === rotation.next && !priority ? "Suivante" : rotationReasons[detail.reason]}
                          {detail.lastComplete && !priority && ` · ${daysSince(detail.lastComplete, day)} j`}
                        </Typography>
                      </Stack>
                    </Button>;
                  })}
                </Box>
              </Box>)}
            </Stack>
          </> : <Alert severity={rotation.total && !hasPendingControls ? "success" : "info"}>{!rotation.total ? emptyRotationMessage : hasPendingControls ? "Des contrôles de la tournée attendent la confirmation du serveur." : rotation.candidates.length && rotation.done.length >= rotation.goal ? "Objectif du jour atteint. Vous pouvez poursuivre si vous avez encore du temps." : rotation.due.length ? "Les chambres restantes ont été reportées. Vous pouvez les reprendre ci-dessous." : "Tous les contrôles prévus sont à jour. Les prochains suivis restent programmés."}</Alert>}
          {rotation.done.length >= rotation.goal && extraCount > 0 && <Button variant="contained" disabled={!config} onClick={extendTour} sx={{ minHeight: 48 }}>Ajouter {extraCount} chambre{extraCount > 1 ? "s" : ""} à la tournée</Button>}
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
      <RoomFilters {...controls} counts={counts} total={rotation.total} visible={visibleCount}>
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.75 }} role="group" aria-label="Filtrer les contrôles">
          {workflowFilters.map(key => <Chip key={key} label={filters[key]} onClick={() => setFilter(filter === key ? "all" : key)} aria-pressed={filter === key}
            color={filter === key ? "primary" : "default"} variant={filter === key ? "filled" : "outlined"} />)}
        </Stack>
      </RoomFilters>
      {cafardsOutsideTour.length > 0 && <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", gap: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>Suivi des cafards hors tournée</Typography>
        {cafardsOutsideTour.map(n => <CafardLink key={n} room={n} vacancy={availabilityStates.get(n)?.vacancyReason === "works" ? "En travaux" : "Libre"} />)}
      </Stack>}
      {outsideTour.length > 0 && <details key={search.trim() ? "search" : "browse"} open={search.trim() ? true : undefined}>
        <summary style={{ cursor: "pointer" }}>Contrôle manuel · chambres libres ou en travaux ({outsideTour.length})</summary>
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1, mt: 1 }}>
          {outsideTour.map(n => <Button key={n} variant="outlined" onClick={() => openControl(n)} aria-label={`Contrôle manuel de la chambre ${n}`}>
            {n} · {availabilityStates.get(n)?.vacancyReason === "works" ? "En travaux" : "Libre"}</Button>)}
        </Stack>
      </details>}
      {rotation.total > 0 && !visibleGroups.length && !outsideTour.length && <Alert severity="info">Aucune chambre ne correspond à ces filtres.</Alert>}
      {visibleGroups.map(g => <Box component="section" key={g.label} aria-label={g.label}>
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>{g.label} · {g.rooms.length}</Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: visibleCount === 1 ? "minmax(0, 360px)" : "repeat(auto-fill, minmax(min(100%, 164px), 1fr))", gridAutoRows: "1fr", gap: 1.5 }}>
          {g.rooms.map(n => {
            const record = latest.get(n), open = openByRoom.get(n)!, done = rotation.done.includes(n), target = rotation.plan.includes(n), priority = rotation.priorityRooms.includes(n);
            const detail = rotation.byRoom.get(n)!;
            const borderColor = availability.get(n) === false ? "info.main" : "grey.400";
            return <Paper component="article" key={n} aria-label={`Chambre ${n}`} variant="outlined" sx={{ p: 1.5, minWidth: 0, height: "100%", display: "flex", flexDirection: "column", borderTop: "3px solid", borderTopColor: borderColor, overflowWrap: "anywhere" }}>
              <Stack spacing={1} sx={{ flex: 1 }}>
                <Stack direction="row" useFlexGap sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}><Typography variant="h4" component="h3" sx={{ fontSize: 36, lineHeight: 1.2, fontWeight: 800 }}>{n}</Typography>{confirmedToday.has(n) && <Chip label="Fait" color="success" size="small" />}</Stack>
                {related.has(n) && <Chip label={"Liée à la " + exact} color="info" size="small" variant="outlined" />}
                <Typography variant="caption">{detail.lastComplete ? `Contrôle complet : ${displayDate(detail.lastComplete)}` : "Sans contrôle complet"}</Typography>
                {record && !completeRoomInspection(record) && <Typography variant="caption" color="text.secondary">Visite partielle : {displayDate(record.date)}</Typography>}
                {detail.reason === "overdue" && <Typography variant="caption" color="warning.main">Contrôle complet en retard</Typography>}
                {priority && <Typography variant="caption" color="warning.main" sx={{ fontWeight: 700 }}>Mauvais état · suivi à faire</Typography>}
                {detail.waitingUntil && <Typography variant="caption" color="text.secondary">Mauvais état · suivi le {displayDate(detail.waitingUntil)}</Typography>}
                {detail.reason === "scheduled" && detail.dueOn && !detail.waitingUntil && <Typography variant="caption" color="text.secondary">Prochain contrôle : {displayDate(detail.dueOn)}</Typography>}
                <RoomAvailabilityCheckbox room={n} day={day} availability={availabilityStates.get(n)!} inspection={record} inspectionPending={!!record && pendingIds.has(record.id)} />
                {record?.occupied === false && <Typography variant="caption">Dernier contrôle · Ménage {cleaningText(record).toLowerCase()}</Typography>}
                {open.technical > 0 && <Chip label={`${open.technical} problème${open.technical > 1 ? "s" : ""} technique${open.technical > 1 ? "s" : ""}`} color="warning" size="small" variant="outlined" sx={{ maxWidth: "100%", height: "auto", minHeight: 24, "& .MuiChip-label": { whiteSpace: "normal", lineHeight: 1.4, py: 0.25 } }} />}
                {open.room_clutter > 0 && <Chip label="Chambre encombrée" color="warning" size="small" variant="outlined" />}
                {activeCafards.has(n) && <CafardLink room={n} />}
                {pendingStatus.has(n) && <Typography variant="caption" color="warning.main">{pendingStatus.get(n)}</Typography>}
                {visibleDeferred.includes(n) && <Typography variant="caption">Reportée à demain</Typography>}
                <Box sx={{ flex: 1 }} />
                <Button variant={target ? "contained" : "outlined"} onClick={() => openControl(n)} aria-label={`${blockedToday.has(n) ? "Reprendre le contrôle de" : "Contrôler"} la chambre ${n}`} sx={{ minHeight: 48 }}>{blockedToday.has(n) ? "Reprendre le contrôle" : done ? "Recontrôler" : "Contrôler"}</Button>
                <Button aria-label={`Historique de la chambre ${n}`} onClick={() => setHistoryRoom(n)}>Historique</Button>
              </Stack>
            </Paper>;
          })}
        </Box>
      </Box>)}
    </Stack>
    {room && <RoomInspectionDialog key={room} room={room} nextRoom={nextRoom} onClose={() => setRoom(null)} onDefer={eligible.has(room) ? deferRoom : undefined} onSaved={(next, visitDate) => { setMessage(`Contrôle de la chambre ${room} du ${displayDate(visitDate)} conservé. Le statut d’envoi reste visible jusqu’à la confirmation du serveur.`); openControl(next ? nextRoom || null : null); }} />}
    {historyRoom && <RoomHistoryDialog key={historyRoom} room={historyRoom === "all" ? undefined : historyRoom} history={history} issues={issues} onClose={() => setHistoryRoom(null)} />}
    {printing && <RoomChecklistPrintDialog hotelName={hotelName} selectedRooms={visibleGroups.flatMap(g => g.rooms)} tour={rotation.plan.map(n => rotation.byRoom.get(n)!)} history={history} date={day} blockedIds={pending.filter(p => p.blocked).map(p => p.entry.id)} onClose={() => setPrinting(false)} />}
  </>;
}
