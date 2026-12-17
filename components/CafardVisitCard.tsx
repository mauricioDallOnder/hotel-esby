import { useState } from "react";
import { Box, Button, Chip, Collapse, Paper, Stack, Typography } from "@mui/material";
import { ExpandLessRounded, ExpandMoreRounded, HistoryRounded, ScheduleRounded } from "@mui/icons-material";
import { cafardStatusLabels, type CafardCase } from "@/lib/cafards";
import type { CafardVisit } from "@/lib/cafardVisits";
import { displayDate } from "@/lib/domain";
import type { RoomAvailabilityState } from "@/lib/roomAvailabilityView";

const statusColors = { a_verifier: "warning", signale: "error", traite: "info", resolu: "success" } as const;
const dateText = (date?: string | null) => date ? displayDate(date) : "Non renseignée";

function Timeline({ record }: { record: CafardCase }) {
  return <Stack component="ol" spacing={2} sx={{ m: 0, mt: 2, pl: 2, listStyle: "none", borderLeft: "2px solid", borderColor: "divider" }}>
    {record.history.map(event => <Box component="li" key={event.id} sx={{ position: "relative",
      "&::before": { content: '""', position: "absolute", top: 6, left: -22, width: 10, height: 10, borderRadius: "50%", bgcolor: statusColors[event.status] + ".main" } }}>
      <Typography variant="subtitle2">{dateText(event.date)} · {cafardStatusLabels[event.status]}</Typography>
      <Typography variant="body2" color="text.secondary">
        {event.kind === "inspection" ? "Contrôle de chambre" : event.kind === "initial" ? "Historique initial" : "Suivi"}
        {event.actor ? " · " + event.actor : ""}
      </Typography>
      {event.notes && <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: "pre-wrap" }}>{event.notes}</Typography>}
      {event.treatedOn && <Typography variant="caption" component="p" sx={{ mt: 0.5 }}>
        Application du {dateText(event.treatedOn)}{event.product ? " · " + event.product : ""}
      </Typography>}
      {event.resolvedOn && <Typography variant="caption" component="p">Résolution du {dateText(event.resolvedOn)}</Typography>}
    </Box>)}
  </Stack>;
}

type VisitCardProps = {
  visit: CafardVisit;
  roomType?: string;
  availability?: RoomAvailabilityState;
  pending: boolean;
  onEdit: () => void;
};

export function CafardVisitCard({ visit, roomType, availability, pending, onEdit }: VisitCardProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const { record, floor, reminder, delay, color, repeated } = visit;
  const occupied = availability?.free === undefined ? "Occupation inconnue" : !availability.free ? "Occupée"
    : availability.vacancyReason === "works" ? "En travaux" : "Libre";
  const newDetection = reminder && record.history.find(event => event.id === record.lastEventId && event.kind === "inspection");
  const dates: [string, string | null | undefined][] = [
    ["Dernière détection", record.lastDetectedOn ?? record.detectedOn],
    ["Mise à jour", record.updatedOn],
  ];
  if (record.treatedOn) dates.push([record.historicalTreatedOn ? "Ancien traitement" : "Dernière application", record.treatedOn]);
  if (reminder) dates.push(["Vérification prévue", reminder.dueOn]);
  if (record.status === "resolu") dates.push(["Résolution", record.resolvedOn]);
  return <Paper component="article" aria-label={"Chambre " + record.room} variant="outlined"
    sx={{ p: { xs: 1.5, sm: 2 }, minWidth: 0, borderLeft: "5px solid", borderLeftColor: color + ".main", overflowWrap: "anywhere" }}>
    <Box sx={{ display: "grid", gap: { xs: 1.25, md: 2 }, gridTemplateColumns: { xs: "1fr", md: "158px minmax(0, 1fr) 165px" }, alignItems: "center" }}>
      <Stack direction={{ xs: "row", md: "column" }} sx={{ gap: 1, alignItems: { xs: "center", md: "flex-start" }, flexWrap: "wrap" }}>
        <Typography component="h3" variant="h4" sx={{ fontWeight: 800, lineHeight: 1 }}>{record.room}</Typography>
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{[floor, roomType].filter(Boolean).join(" · ")}</Typography>
          <Typography variant="body2" color="text.secondary">{occupied}</Typography>
        </Box>
      </Stack>
      <Stack spacing={1} sx={{ minWidth: 0 }}>
        <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 0.75 }}>
          {delay !== null && <Chip color={color} icon={<ScheduleRounded />} size="small"
            label={delay > 0 ? "Retard de " + delay + " j" : delay === 0 ? "Retour aujourd’hui" : "Retour dans " + -delay + " j"} />}
          <Chip color={statusColors[record.status]} size="small" variant={reminder ? "outlined" : "filled"} label={cafardStatusLabels[record.status]} />
          {!!record.recurrenceCount && <Chip color="warning" size="small" variant="outlined"
            label={repeated ? "Récidives fréquentes · " + record.recurrenceCount : "1 récidive"} />}
        </Stack>
        {record.needsReview && <Typography variant="body2" color="warning.main" sx={{ fontWeight: 700 }}>Historique à confirmer · vérifiez les observations avant de choisir un état.</Typography>}
        {newDetection && <Typography variant="body2" color="error.main" sx={{ fontWeight: 700 }}>Cafards encore observés le {dateText(newDetection.date)}</Typography>}
        <Box component="dl" sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(126px, 100%), 1fr))", gap: 0.75 }}>
          {dates.map(([label, date]) => <Box key={label}>
            <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: date ? 600 : 400 }}>{dateText(date)}</Typography>
          </Box>)}
        </Box>
        {record.product && <Typography variant="body2">{record.historicalTreatedOn ? "Ancien produit" : "Produit"} : {record.product}</Typography>}
        {record.notes && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "pre-wrap", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{record.notes}</Typography>}
        {pending && <Typography role="status" variant="body2" color="warning.main">En attente d’envoi</Typography>}
      </Stack>
      <Stack direction={{ xs: "row", md: "column" }} sx={{ gap: 0.75, flexWrap: "wrap" }}>
        <Button color={reminder?.due ? color : "primary"} variant={reminder?.due || record.status === "signale" ? "contained" : "outlined"}
          onClick={onEdit} sx={{ minHeight: 44, flex: "1 0 auto" }}>{reminder?.due ? "Vérifier" : "Mettre à jour"}</Button>
        {!!record.history.length && <Button onClick={() => setHistoryOpen(!historyOpen)} aria-expanded={historyOpen}
          startIcon={<HistoryRounded />} endIcon={historyOpen ? <ExpandLessRounded /> : <ExpandMoreRounded />}
          sx={{ minHeight: 44, flex: "1 0 auto", px: 1 }}>Historique ({record.history.length})</Button>}
      </Stack>
    </Box>
    <Collapse in={historyOpen} unmountOnExit><Timeline record={record} /></Collapse>
  </Paper>;
}
