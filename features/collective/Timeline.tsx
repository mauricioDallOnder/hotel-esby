"use client";

import { useRef, useState } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Snackbar, Stack, Typography } from "@mui/material";
import EditOutlined from "@mui/icons-material/EditOutlined";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import TaskAltRounded from "@mui/icons-material/TaskAltRounded";
import AddCommentOutlined from "@mui/icons-material/AddCommentOutlined";
import {
  categoryLabels, interventionLabels, originLabels, type CollectiveCommand, type CollectiveData,
  type Intervention, type Observation,
} from "@/lib/collective";
import { dateTime, StatusChip } from "./CollectiveFields";
import { ObservationDialog } from "./ObservationDialog";

const interventions = (actions: Intervention[]) => actions.map(action => interventionLabels[action]).join(" · ");
const categories = (row: Observation) => row.categories.map(key => categoryLabels[key]).join(" · ");

export type Register = {
  data: CollectiveData;
  busy: boolean;
  save: (command: CollectiveCommand) => Promise<void>;
};

function HistoryRow({ row, onAction, busy, direction }: {
  row: Observation; onAction: (action: Action) => void; busy: boolean; direction: boolean;
}) {
  return <Paper variant="outlined" component="article" aria-label={`Chambre ${row.room} · ${dateTime(row.occurredAt)}`}
    sx={{ p: { xs: 1.5, sm: 2 }, minWidth: 0, scrollMarginTop: 16, overflowWrap: "anywhere" }}>
    <Stack spacing={1}>
      <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", gap: 1, justifyContent: "space-between" }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>
          Chambre {row.room} · <time dateTime={row.occurredAt}>{dateTime(row.occurredAt)}</time>
        </Typography>
        <StatusChip status={row.status} />
      </Stack>
      <Typography variant="subtitle1" component="h3" sx={{ lineHeight: 1.35, fontWeight: 700 }}>{categories(row)}</Typography>
      <Typography variant="body2" color={row.origin === "direct" ? "text.secondary" : "info.main"} sx={{ fontWeight: 600 }}>
        {originLabels[row.origin]}
      </Typography>
      {row.description && <Typography sx={{ whiteSpace: "pre-wrap" }}>{row.description}</Typography>}
      <Typography variant="body2">{interventions(row.interventions)}</Typography>
      <Typography variant="body2" color="text.secondary">Enregistré par {row.actor}</Typography>
      {row.followUps.map(f => <Box key={f.id} sx={{ borderLeft: "3px solid", borderColor: "divider", pl: 1.5 }}>
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", gap: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }}>Suivi du {dateTime(f.at)} · {f.actor}</Typography>
          <StatusChip status={f.status} />
        </Stack>
        <Typography sx={{ whiteSpace: "pre-wrap" }}>{f.notes}</Typography>
        <Typography variant="body2" color="text.secondary">{interventions(f.interventions)}</Typography>
      </Box>)}
      <Stack direction="row" useFlexGap sx={{ pt: 0.5, borderTop: "1px solid", borderColor: "divider", gap: 0.5, flexWrap: "wrap" }}>
        <Button size="small" disabled={busy} startIcon={<AddCommentOutlined />} onClick={() => onAction("follow")}>Ajouter un suivi</Button>
        {row.status !== "resolved" && <Button size="small" disabled={busy} color="success" startIcon={<TaskAltRounded />}
          onClick={() => onAction("resolve")}>Marquer comme résolu</Button>}
        {direction && <Button size="small" disabled={busy} color="inherit" startIcon={<EditOutlined />} onClick={() => onAction("edit")}>Modifier</Button>}
        {direction && <Button size="small" disabled={busy} color="error" startIcon={<DeleteOutlineRounded />}
          onClick={() => onAction("delete")}>Supprimer</Button>}
      </Stack>
    </Stack>
  </Paper>;
}

type Action = "edit" | "follow" | "resolve" | "delete";
type OpenAction = { row: Observation; action: Action };

export function Timeline({ rows, data, busy, save, overview, filtered }: Register & {
  rows: Observation[]; overview: boolean; filtered: boolean;
}) {
  const initial = overview && !filtered ? 5 : 20;
  const [limit, setLimit] = useState(initial);
  const [item, setItem] = useState<OpenAction>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const saving = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const pending = overview ? rows.filter(row => row.status !== "resolved") : [];
  function showRow(row: Observation) {
    const index = rows.indexOf(row);
    setLimit(current => Math.max(current, index + 1));
    requestAnimationFrame(() => list.current?.children[index]?.scrollIntoView({ block: "start" }));
  }
  function saved(message: string) {
    setNotice(message);
    setItem(undefined);
  }
  async function change({ action, row }: OpenAction) {
    if (busy || saving.current || (action !== "resolve" && action !== "delete")) return;
    saving.current = true;
    setError("");
    try {
      await save({ type: action, id: row.id, version: row.version });
      saved(action === "resolve" ? "Situation marquée comme résolue." : "Observation supprimée.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "La modification n’a pas pu être enregistrée.");
    } finally { saving.current = false; }
  }
  return <Box sx={{ display: "grid", gap: 2, alignItems: "start", gridTemplateColumns: {
    xs: "minmax(0, 1fr)", lg: overview ? "minmax(0, 2fr) minmax(0, 1fr)" : "minmax(0, 1fr)",
  } }}>
    {overview && <Paper component="aside" variant="outlined" sx={{ p: 2, gridArea: { lg: "1 / 2" } }}>
      <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 700 }}>Situations nécessitant un suivi · {pending.length}</Typography>
      {!pending.length && <Typography color="text.secondary" variant="body2">Aucune dans cette sélection.</Typography>}
      {pending.slice(0, 3).map(row => <Button key={row.id} fullWidth onClick={() => showRow(row)}
        sx={{ display: "block", textAlign: "left", borderBottom: "1px solid", borderColor: "divider", py: 1, lineHeight: 1.4 }}>
        <Typography component="span" variant="body2" sx={{ fontWeight: 700 }}>Ch. {row.room} · {dateTime(row.occurredAt)}</Typography>
        <Typography component="span" variant="body2" sx={{ display: "block", color: "text.primary" }}>{categories(row)}</Typography>
      </Button>)}
    </Paper>}
    <Stack component="section" spacing={1.5} sx={{ minWidth: 0 }}>
      <Typography variant="h6" component="h2">
        {overview && !filtered && limit === initial ? "Dernières observations" : "Historique des observations"} · {rows.length}
      </Typography>
      {!rows.length && overview && <Typography color="text.secondary">Aucune observation enregistrée sur la période sélectionnée.</Typography>}
      {error && !item && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
      <Stack ref={list} spacing={1.5}>
        {rows.slice(0, limit).map(row => <HistoryRow key={row.id} row={row} direction={data.direction} busy={busy} onAction={action => {
          setError("");
          if (action === "resolve") void change({ action, row });
          else setItem({ action, row });
        }} />)}
      </Stack>
      {limit < rows.length && <Button variant="outlined" onClick={() => setLimit(n => n + 20)}>
        {limit === 5 ? "Voir l’historique des observations" : "Afficher plus"} · {limit} sur {rows.length}
      </Button>}
    </Stack>
    {item && (item.action === "delete" ?
      <Dialog open fullWidth maxWidth="xs" onClose={busy ? undefined : () => setItem(undefined)}>
        <DialogTitle>Supprimer cette observation ?</DialogTitle>
        <DialogContent>
          <Typography>Chambre {item.row.room} · {dateTime(item.row.occurredAt)}</Typography>
          <Typography color="text.secondary">Cette opération supprimera aussi les suivis associés.</Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => { setItem(undefined); setError(""); }}>Annuler</Button>
          <Button variant="contained" disabled={busy} color="error" onClick={() => void change(item)}>Supprimer</Button>
        </DialogActions>
      </Dialog> :
      <ObservationDialog {...data} record={item.row} follow={item.action === "follow"} busy={busy} save={save}
        onClose={() => setItem(undefined)} onSaved={saved} />)}
    <Snackbar open={!!notice} autoHideDuration={3500} onClose={() => setNotice("")} message={notice} />
  </Box>;
}
