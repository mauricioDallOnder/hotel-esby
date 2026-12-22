"use client";

import { useId, useState } from "react";
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Paper, Stack, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import GroupsOutlined from "@mui/icons-material/GroupsOutlined";
import PictureAsPdfOutlined from "@mui/icons-material/PictureAsPdfOutlined";
import { AddObservation, CollectiveView } from "@/features/collective/CollectiveView";
import { dateTime } from "@/features/collective/CollectiveFields";
import { collectiveSummary } from "@/lib/collectiveSummary";
import { today } from "@/lib/domain";
import { useCollective } from "@/lib/useCollective";
import { CollectiveExportDialog } from "./CollectiveExportDialog";
import CollectiveVerification from "./CollectiveVerification";

export default function RoomCollectiveSection({ room }: { room: string }) {
  const title = useId();
  const mobile = useMediaQuery(useTheme().breakpoints.down("sm"));
  const [dialog, setDialog] = useState<"summary" | "history" | "pdf">();
  const { data, busy, save, refresh, loading, error } = useCollective(room);
  const stay = data?.stays.find(s => s.rooms.includes(room));
  const day = today();
  const selection = stay && { room, stay };
  const summary = data && selection && collectiveSummary(data.observations, {}, day, selection);

  return <Paper variant="outlined" component="section" sx={{ p: 2 }}>
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <GroupsOutlined color="primary" />
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>Vie collective · Chambre {room}</Typography>
      </Stack>
      {loading && <LinearProgress aria-label="Chargement des observations" />}
      {error && <Alert severity="error" action={<Button color="inherit" disabled={loading} onClick={() => void refresh()}>Actualiser</Button>}>{error}</Alert>}
      {data && !selection && <Typography variant="body2" color="text.secondary">
        {data.vacant.includes(room) ? "Cette chambre est actuellement inoccupée." : "Occupation à vérifier par la direction avant toute saisie."}
      </Typography>}
      {data && selection && summary && <Stack spacing={1} key={selection.stay.id}>
        <Typography variant="body2">
          <strong>{summary.total}</strong> {summary.total === 1 ? "observation" : "observations"} · <strong>{summary.pending}</strong> à suivre
          {summary.last && ` · Dernière observation le ${dateTime(summary.last)}`}
        </Typography>
        <Stack direction="row" useFlexGap sx={{ gap: 1, flexWrap: "wrap" }}>
          <AddObservation data={data} busy={busy} save={save} {...selection} />
          <Button onClick={() => setDialog("summary")}>Voir la synthèse</Button>
          <Button onClick={() => setDialog("history")}>Voir l’historique</Button>
          <Button startIcon={<PictureAsPdfOutlined />} onClick={() => setDialog("pdf")}>Exporter en PDF</Button>
        </Stack>
        {(dialog === "summary" || dialog === "history") && <Dialog open fullWidth fullScreen={mobile} maxWidth="md" aria-labelledby={title}
          onClose={() => setDialog(undefined)}>
          <DialogTitle id={title}>Vie collective · Chambre {room}</DialogTitle>
          <DialogContent dividers sx={{ px: { xs: 1.5, sm: 3 } }}>
            <CollectiveView data={data} busy={busy} save={save} selection={selection} historyOnly={dialog === "history"} />
          </DialogContent>
          <DialogActions><Button onClick={() => setDialog(undefined)}>Fermer</Button></DialogActions>
        </Dialog>}
        {dialog === "pdf" && <CollectiveExportDialog {...selection} day={day} observations={data.observations} onClose={() => setDialog(undefined)} />}
      </Stack>}
      {data?.direction && <CollectiveVerification room={room} refresh={refresh} />}
    </Stack>
  </Paper>;
}
