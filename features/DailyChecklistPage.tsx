"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Paper, Stack, TextField, Typography } from "@mui/material";
import AddRounded from "@mui/icons-material/AddRounded";
import PrintOutlined from "@mui/icons-material/PrintOutlined";
import EditOutlined from "@mui/icons-material/EditOutlined";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import { PageTitle } from "@/components/HotelUI";
import { WorkEntryEditor } from "@/components/WorkEntryEditor";
import { useAppContext } from "@/context/AppContext";
import { createId, displayDate, today } from "@/lib/domain";
import type { WorkEntry } from "@/lib/rooms";
import { useDeviceDraft } from "@/lib/useDeviceDraft";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { dailyTasks } from "@/lib/work";

function TaskList({ date }: { date: string }) {
  const { hotelName, cachedAt } = useAppContext();
  const { events, queued, enqueue, actor, isPending } = useWorkEvents();
  const tasks = dailyTasks(events, date);
  const done = tasks.filter(t => t.done).length;
  const [filter, setFilter] = useState<"all" | "todo" | "done">("all");
  const visible = tasks.filter(task => filter === "all" || Boolean(task.done) === (filter === "done"));
  const filters = [
    { key: "all", label: "Toutes", count: tasks.length },
    { key: "todo", label: "À faire", count: tasks.length - done },
    { key: "done", label: "Terminées", count: done },
  ] as const;
  const draft = useDeviceDraft<WorkEntry>(`draft:daily-task:${date}`, () => ({ type: "createWorkEvent", id: createId(), kind: "dailyTask", targetId: createId(), expectedRevision: 0, expectedPreviousEventId: null,
    date, room: "", actor, notes: "", occurredAt: new Date().toISOString(), done: false, deleted: false }));
  const [editing, setEditing] = useState<WorkEntry | null>(null);
  const [deleting, setDeleting] = useState<WorkEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const generating = useRef(false);
  const [exportError, setExportError] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  async function save(entry: WorkEntry, added = false) {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError("");
    try {
      await enqueue(entry);
      if (added) {
        await draft.clear();
        if (filter === "done") setFilter("all");
      }
      setDeleting(null);
    } catch (e) { setError((e as Error).message); }
    finally { saving.current = false; setBusy(false); }
  }
  function revision(task: WorkEntry, patch: Partial<WorkEntry> = {}): WorkEntry {
    return { ...task, ...patch, id: createId(), actor, expectedRevision: task.expectedRevision + 1, expectedPreviousEventId: task.id, occurredAt: new Date().toISOString() };
  }
  async function exportTasks() {
    if (saving.current || generating.current) return;
    generating.current = true;
    setExporting(true); setExportError(""); setExportMessage("");
    try {
      const { downloadDailyTasksPdf } = await import("@/lib/dailyTasksPdf");
      await downloadDailyTasksPdf({ mode: "day", hotelName, date, events,
        pendingIds: queued.filter(item => !item.blocked).map(item => item.entry.id), cachedAt: cachedAt || undefined });
      setExportMessage(`Téléchargement lancé pour le ${displayDate(date)}. Ouvrez le PDF et imprimez-le en A4, à 100 %.`);
    } catch {
      setExportError("Le PDF n’a pas pu être préparé. Veuillez réessayer.");
    } finally {
      generating.current = false;
      setExporting(false);
    }
  }
  return <Stack spacing={2}>
    {error && <Alert severity="error">{error}</Alert>}
    {draft.error && <Alert severity="error">{draft.error}</Alert>}
    <Paper component="form" variant="outlined" sx={{ p: 2 }} onSubmit={(e: React.FormEvent) => { e.preventDefault(); if (draft.value?.notes.trim()) void save(draft.value, true); }}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
        <TextField fullWidth label="Que faut-il faire ?" placeholder="Ex. Préparer la chambre 102" required disabled={busy || !draft.value} value={draft.value?.notes || ""} onChange={e => { if (draft.value) draft.update({ ...draft.value, notes: e.target.value }); }} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <Button type="submit" variant="contained" startIcon={<AddRounded />} disabled={busy || !draft.value?.notes.trim()} sx={{ minWidth: 120 }}>Ajouter</Button>
      </Stack>
    </Paper>
    <Paper variant="outlined" component="section" aria-label="Suivi des tâches">
      <Stack spacing={1.5} sx={{ p: 2 }}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "center" } }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" sx={{ gap: 1, alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap" }}>
              <Typography component="h2" sx={{ fontWeight: 700 }}>Progression du {displayDate(date)}</Typography>
              <Typography color="primary" variant="body2" role="status" sx={{ fontWeight: 700 }}>
                {done} tâche{done > 1 ? "s" : ""} terminée{done > 1 ? "s" : ""} sur {tasks.length}
              </Typography>
            </Stack>
            <LinearProgress variant="determinate" value={tasks.length ? done / tasks.length * 100 : 0} aria-label="Tâches terminées" sx={{ mt: 1, height: 8, borderRadius: 1 }} />
          </Box>
          <Button variant="outlined" startIcon={<PrintOutlined />} disabled={busy || exporting} onClick={() => void exportTasks()}>
            {exporting ? "Préparation du PDF…" : "Imprimer les tâches (PDF)"}
          </Button>
        </Stack>
        {exportError && <Alert severity="error">{exportError}</Alert>}
        {exportMessage && <Alert severity="success" role="status">{exportMessage}</Alert>}
        {tasks.length > 0 && (
          <Stack direction="row" role="group" aria-label="Filtrer les tâches" sx={{ gap: 0.75, flexWrap: "wrap" }}>
            {filters.map(({ key, label, count }) => (
              <Button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}
                variant={filter === key ? "contained" : "outlined"}
                sx={{ px: { xs: 1, sm: 2 }, gap: 0.75, fontSize: { xs: 13, sm: 14 }, flexGrow: { xs: 1, sm: 0 } }}>
                {label} <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>{count}</Box>
              </Button>
            ))}
          </Stack>
        )}
        {tasks.length > 0 && filter !== "all" && <Typography variant="caption" color="text.secondary">Le PDF contient toutes les tâches de la journée.</Typography>}
      </Stack>
      {!visible.length && (
        <Box sx={{ p: 3, borderTop: 1, borderColor: "divider", textAlign: "center" }}>
          <Typography sx={{ fontWeight: 700 }}>
            {!tasks.length ? "Aucune tâche pour cette date." : filter === "todo" ? "Toutes les tâches sont terminées." : "Aucune tâche terminée pour le moment."}
          </Typography>
          {!tasks.length ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Ajoutez une tâche ou imprimez une feuille vierge à remplir.</Typography>
          ) : <Button onClick={() => setFilter("all")}>Voir toutes les tâches</Button>}
        </Box>
      )}
      {visible.map(task => (
        <Box key={task.targetId} sx={{ p: 1.5, borderTop: 1, borderColor: "divider", bgcolor: task.done ? "action.hover" : undefined }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
            <Checkbox checked={!!task.done} disabled={busy} onChange={(_, checked) => void save(revision(task, { done: checked }))} slotProps={{ input: { "aria-label": `Terminer : ${task.notes}` } }} />
            <Stack direction={{ xs: "column", sm: "row" }} sx={{ flex: 1, minWidth: 0, gap: 0.5 }}>
              <Box sx={{ flex: 1, minWidth: 0, pt: 1.25 }}>
                <Typography color={task.done ? "text.secondary" : "text.primary"} sx={{ textDecoration: task.done ? "line-through" : "none", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{task.notes}</Typography>
                {isPending(task.id) && <Typography variant="caption" color="text.secondary">En attente d’envoi</Typography>}
              </Box>
              <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
                <Button size="small" startIcon={<EditOutlined />} disabled={busy} onClick={() => setEditing(revision(task))}>Modifier</Button>
                <Button size="small" startIcon={<DeleteOutlineRounded />} color="error" disabled={busy} onClick={() => setDeleting(task)}>Supprimer</Button>
              </Stack>
            </Stack>
          </Stack>
        </Box>
      ))}
    </Paper>
    {editing && <WorkEntryEditor key={editing.targetId} initial={editing} draftKey={`draft:task:edit:${editing.targetId}`} title="Modifier la tâche" onClose={() => setEditing(null)} />}
    <Dialog open={!!deleting} onClose={busy ? undefined : () => setDeleting(null)} fullWidth maxWidth="xs">
      <DialogTitle>Supprimer cette tâche ?</DialogTitle>
      <DialogContent><Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{deleting?.notes}</Typography>{error && <Alert severity="error">{error}</Alert>}</DialogContent>
      <DialogActions><Button disabled={busy} onClick={() => setDeleting(null)}>Annuler</Button><Button color="error" disabled={busy} onClick={() => { if (deleting) void save(revision(deleting, { deleted: true })); }}>Supprimer</Button></DialogActions>
    </Dialog>
  </Stack>;
}

export default function DailyChecklistPage() {
  const [day, setDay] = useState(today);
  const [selected, setSelected] = useState("");
  useEffect(() => {
    const update = () => setDay(today());
    const timer = window.setInterval(update, 30_000);
    window.addEventListener("focus", update);
    return () => { clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);
  const date = selected || day;
  return <>
    <PageTitle title="Tâches du jour" description="Ajoutez les tâches de l’équipe, puis cochez celles qui sont terminées." />
    <Stack spacing={2}>
      <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", alignItems: "center" }}>
        <TextField label="Jour à afficher" type="date" value={date} onChange={e => setSelected(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <Button onClick={() => setSelected("")} aria-pressed={date === day} variant={date === day ? "outlined" : "text"}>Aujourd’hui</Button>
        <Button component={Link} href="/anomalies" endIcon={<ArrowForwardRounded />} sx={{ ml: { sm: "auto" } }}>Signaler un problème</Button>
      </Stack>
      <TaskList key={date} date={date} />
      <Typography variant="body2" color="text.secondary">Les tâches sont partagées entre les appareils après synchronisation.</Typography>
    </Stack>
  </>;
}
