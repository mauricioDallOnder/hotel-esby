"use client";

import { useState, type ReactNode } from "react";
import { Box, Button, Chip, Collapse, Divider, Paper, Stack, Typography } from "@mui/material";
import { displayDate, statuses, type Issue } from "@/lib/domain";
import { findingDetailsText, issueFindingProgress, issueFindingStatus } from "@/lib/issueFindings";
import { issueAge, lastIntervention, occupancyLabels, occupancyOf, type IssueGroup } from "@/lib/issueView";
import { photoSource } from "@/lib/photos";
import type { ReportPhoto } from "@/lib/reportPhotos";
import type { RoomAvailabilityState } from "@/lib/roomAvailabilityView";
import { IssueBadges } from "./HotelUI";
import { InventoryItemLink } from "./InventoryItemLink";
import { GalleryPhoto } from "./IssuePhoto";

type Props = {
  group: IssueGroup; onOpen: (issue: Issue) => void; direction: boolean; photos: ReportPhoto[];
  roomType?: string; availability?: RoomAvailabilityState; day: string; recurrences: (issue: Issue) => number;
};

export function IssueCard({ group, onOpen, direction, photos, roomType, availability, day, recurrences }: Props) {
  const [photosOpen, setPhotosOpen] = useState(false);
  const { room, items } = group;
  const multiple = items.length > 1;
  const first = items[0].card;
  const label = multiple ? `Chambre ${room} · ${items.length} signalements` : first.location + " · " + first.title;
  const pending = items.filter(({ card }) => card.status !== "resolu");
  const border = !pending.length ? "success.main" : pending.some(({ card }) => card.priority === "critique") ? "error.main"
    : pending.some(({ card }) => card.priority === "haute") ? "warning.main" : "info.main";
  const roomInfo = room && <Box sx={{ flexShrink: 0, width: { xs: 84, sm: 104 }, borderRight: "1px solid", borderColor: "divider", pr: 1 }}>
    <Typography variant="h5" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
      <Typography component="span" variant="caption" color="text.secondary" sx={{ display: "block" }}>Chambre </Typography>{room}
    </Typography>
    {roomType && <Typography variant="body2" sx={{ fontWeight: 700 }}>{roomType}</Typography>}
    <Typography variant="caption" color="text.secondary">{occupancyLabels[occupancyOf(availability)]}</Typography>
  </Box>;
  const sources = photos.map(photo => photoSource(photo.sourceId, photo.index, photo.collection));
  const toggle = sources.length > 0 && <Button size="small" onClick={() => setPhotosOpen(!photosOpen)} aria-expanded={photosOpen}>
    {photosOpen ? "Masquer les photos" : "Voir les photos (" + sources.length + ")"}
  </Button>;
  const gallery = <Collapse in={photosOpen} unmountOnExit>
    <Stack key={sources.join("|")} spacing={1}>{sources.map((source, index) => <GalleryPhoto key={source}
      sourceAt={selected => sources[selected]} index={index} photoCount={sources.length}
      alt={(multiple ? "Chambre " + room : first.title) + " · photo " + (index + 1)} />)}</Stack>
  </Collapse>;
  return <Paper component="article" aria-label={label} variant="outlined"
    sx={{ p: { xs: 1.5, sm: 2 }, minWidth: 0, borderLeft: "4px solid", borderLeftColor: border, overflowWrap: "anywhere" }}>
    <Stack spacing={1.5} divider={<Divider />}>
      {multiple && <Box>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
          {roomInfo}
          <Box>
            <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 750 }}>{items.length} signalements</Typography>
            {toggle}
          </Box>
        </Stack>
        {gallery}
      </Box>}
      {items.map(({ original, card }) => <IssueEntry key={original.id} issue={card} room={room} direction={direction}
        day={day} recurrences={recurrences(card)} onOpen={() => onOpen(original)}
        roomInfo={!multiple && roomInfo} toggle={!multiple && toggle} />)}
    </Stack>
    {!multiple && gallery}
  </Paper>;
}

function IssueEntry({ issue, room, direction, day, recurrences, onOpen, roomInfo, toggle }: {
  issue: Issue; room?: string; direction: boolean; day: string; recurrences: number;
  onOpen: () => void; roomInfo: ReactNode; toggle: ReactNode;
}) {
  const last = lastIntervention(issue), age = issueAge(issue, day);
  const progress = issueFindingProgress(issue);
  const done = issue.status === "resolu";
  const urgent = !done && issue.priority === "critique";
  const ageLabel = age === undefined ? "Date inconnue" : age === 0 ? "Signalée aujourd’hui" : "Signalée il y a " + age + " j";
  const grouped = issue.roomFindingsActive !== false && progress.total > 1;
  return <Stack role="group" aria-label={issue.title} spacing={1.25}>
      <Stack direction="row" spacing={1.5}>
        {roomInfo}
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
        {issue.reportedBy?.trim() && <Typography variant="body2" sx={{ fontWeight: 600 }}>Signalé par · {issue.reportedBy.trim()}</Typography>}
        <Typography variant="caption" color="text.secondary">
          {last ? "Dernier suivi · " + new Date(last.at).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) + " · " + last.actor
            : "Aucune intervention enregistrée"}
        </Typography>
        {last && <Typography variant="body2" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{last.note}</Typography>}
      </Box>
      <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1 }}>
        {toggle}
        <Button variant={urgent ? "contained" : "outlined"} onClick={onOpen} sx={{ flex: "1 0 auto", minHeight: 42 }}>{direction ? "Ouvrir le suivi" : "Consulter"}</Button>
      </Stack>
  </Stack>;
}
