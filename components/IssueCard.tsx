"use client";

import { useState } from "react";
import { Box, Button, Chip, Collapse, Paper, Stack, Typography } from "@mui/material";
import { displayDate, issueResponsible, statuses, type Issue } from "@/lib/domain";
import { findingDetailsText, issueFindingProgress, issueFindingStatus } from "@/lib/issueFindings";
import { issueAge, lastIntervention, occupancyLabels, occupancyOf } from "@/lib/issueView";
import { maintenanceDetails } from "@/lib/maintenance";
import type { ReportPhoto } from "@/lib/reportPhotos";
import type { RoomAvailabilityState } from "@/lib/roomAvailabilityView";
import { issueRoom } from "@/lib/roomIssueMatching";
import { IssueBadges } from "./HotelUI";
import { InventoryItemLink } from "./InventoryItemLink";
import { IssuePhoto } from "./IssuePhoto";

type Props = {
  issue: Issue; onOpen: () => void; direction: boolean; photos: ReportPhoto[];
  roomType?: string; availability?: RoomAvailabilityState; day: string; recurrences: number; technical: boolean;
};

export function IssueCard({ issue, onOpen, direction, photos, roomType, availability, day, recurrences, technical }: Props) {
  const [photosOpen, setPhotosOpen] = useState(false);
  const last = lastIntervention(issue), age = issueAge(issue, day), responsible = issueResponsible(issue);
  const room = issueRoom(issue), progress = issueFindingProgress(issue);
  const { technician, repairBy } = maintenanceDetails(issue);
  const done = issue.status === "resolu", overdue = !done && !!repairBy && repairBy < day;
  const urgent = !done && issue.priority === "critique";
  const border = done ? "success.main" : urgent ? "error.main" : issue.priority === "haute" ? "warning.main" : "info.main";
  const ageLabel = age === undefined ? "Date inconnue" : age === 0 ? "Signalée aujourd’hui" : "Signalée il y a " + age + " j";
  const deadline = overdue ? "En retard depuis le " + displayDate(repairBy) : !done && repairBy === day
    ? "Échéance aujourd’hui" : repairBy ? "Échéance du " + displayDate(repairBy) : "Sans échéance";
  const next = !technician ? "Désigner un technicien" : issue.status === "en_cours" ? "Vérifier l’avancement" : "Intervenir";
  const grouped = issue.roomFindingsActive !== false && progress.total > 1;
  return <Paper component="article" aria-label={issue.location + " · " + issue.title} variant="outlined"
    sx={{ p: { xs: 1.5, sm: 2 }, minWidth: 0, borderLeft: "4px solid", borderLeftColor: border, overflowWrap: "anywhere" }}>
    <Stack spacing={1.25}>
      <Stack direction="row" spacing={1.5}>
        {room && <Box sx={{ flexShrink: 0, width: { xs: 84, sm: 104 }, borderRight: "1px solid", borderColor: "divider", pr: 1 }}>
          <Typography variant="h5" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
            <Typography component="span" variant="caption" color="text.secondary" sx={{ display: "block" }}>Chambre </Typography>{room}
          </Typography>
          {roomType && <Typography variant="body2" sx={{ fontWeight: 700 }}>{roomType}</Typography>}
          <Typography variant="caption" color="text.secondary">{occupancyLabels[occupancyOf(availability)]}</Typography>
        </Box>}
        <Box sx={{ minWidth: 0 }}>
          <IssueBadges issue={issue} />
          <Typography variant="subtitle1" component="h2" sx={{ mt: 0.75, fontWeight: 750, lineHeight: 1.25 }}>{issue.title}</Typography>
          {(!room || ![room, "Chambre " + room].includes(issue.location)) && <Typography variant="body2" color="primary">{issue.location}</Typography>}
          <Typography variant="caption" color="text.secondary">{issue.category} · {done ? displayDate(issue.date) : ageLabel}
            {!done && !!age && " · " + displayDate(issue.date)}
          </Typography>
        </Box>
      </Stack>
      {recurrences > 0 && <Chip size="small" sx={{ alignSelf: "flex-start" }} color="warning" variant="outlined" label={"Récidive · " + recurrences + " retour(s) après réparation"} />}
      {grouped ? <Box>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>{progress.pending} / {progress.total} problème(s) restant(s) · {progress.resolved} résolu(s)</Typography>
        {issue.roomFindings?.map(item => <Typography key={item.key} variant="body2">
          {findingDetailsText([item])}<InventoryItemLink item={item.inventoryItem} /> · {statuses[issueFindingStatus(issue, item)]}
        </Typography>)}
      </Box> : <>
        {issue.roomFindingsActive !== false && issue.roomFindings?.filter(item => item.inventoryItem).map(item =>
          <Typography variant="body2" key={item.key}>{item.label}<InventoryItemLink item={item.inventoryItem} /></Typography>)}
        {issue.description !== issue.title && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{issue.description}</Typography>}
      </>}
      <Box sx={{ bgcolor: "action.hover", borderRadius: 1.5, py: 0.75, px: 1.25 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{responsible ? "Responsable : " + responsible : "Responsable non renseigné"}</Typography>
        {technical && <Typography variant="body2">{technician ? "Technicien · " + technician : "Technicien non renseigné"}</Typography>}
        {technical && !done && <Typography variant="body2" color={overdue ? "error" : "text.primary"} sx={{ fontWeight: 600 }}>
          {deadline} · {next}
        </Typography>}
        <Typography variant="caption" color="text.secondary">
          {last ? "Dernier suivi · " + new Date(last.at).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) + " · " + last.actor
            : "Aucune intervention enregistrée"}
        </Typography>
        {last && <Typography variant="body2" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{last.note}</Typography>}
      </Box>
      <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1 }}>
        {photos.length > 0 && <Button size="small" onClick={() => setPhotosOpen(!photosOpen)} aria-expanded={photosOpen}>
          {photosOpen ? "Masquer les photos" : "Voir les photos (" + photos.length + ")"}
        </Button>}
        <Button variant={urgent ? "contained" : "outlined"} onClick={onOpen} sx={{ flex: "1 0 auto", minHeight: 42 }}>{direction ? "Ouvrir le suivi" : "Consulter"}</Button>
      </Stack>
      <Collapse in={photosOpen} unmountOnExit><Stack spacing={1}>{photos.map((photo, index) => <IssuePhoto key={photo.photoId}
        issueId={photo.sourceId} collection={photo.collection} index={photo.index}
        photoCount={photos.filter(item => item.sourceId === photo.sourceId && item.collection === photo.collection).length}
        alt={issue.title + " · photo " + (index + 1)} />)}</Stack></Collapse>
    </Stack>
  </Paper>;
}
