"use client";

import { useState } from "react";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import Inventory2Outlined from "@mui/icons-material/Inventory2Outlined";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import type { CollectiveArchiveEntry } from "@/lib/collective";
import { displayDate } from "@/lib/domain";

export type OpenArchive = (stayId: string, room: string, observationId?: string) => void;

export function ArchiveLink({ entry, room, open, observationId }: {
  entry: CollectiveArchiveEntry; room: string; open: OpenArchive; observationId?: string;
}) {
  return <Button variant="outlined" size="small" endIcon={<ArrowForwardRounded />}
    aria-label={`Consulter l’archive · Chambre ${room} · ${displayDate(entry.from.slice(0, 10))}`}
    onClick={() => open(entry.stayId, room, observationId)}>Consulter l’archive</Button>;
}

export function RoomArchives({ entries, room, open }: {
  entries: CollectiveArchiveEntry[]; room: string; open: OpenArchive;
}) {
  const [expanded, setExpanded] = useState(false);
  const groups = new Map<string, { entry: CollectiveArchiveEntry; count: number; pending: number }>();
  for (const entry of entries) {
    if (!entry.rooms.includes(room)) continue;
    const group = groups.get(entry.stayId) ?? { entry, count: 0, pending: 0 };
    group.count++;
    if (entry.status !== "resolved") group.pending++;
    groups.set(entry.stayId, group);
  }
  if (!groups.size) return null;
  const stays = [...groups.values()].sort((a, b) => b.entry.until.localeCompare(a.entry.until));
  return <Paper variant="outlined" component="section" sx={{ p: 2 }}>
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <Inventory2Outlined color="primary" fontSize="small" />
        <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700 }}>Séjours précédents · Chambre {room}</Typography>
      </Stack>
      {stays.slice(0, expanded ? stays.length : 2).map(({ entry, count, pending }) =>
        <Stack key={entry.stayId} direction="row" useFlexGap sx={{ gap: 1, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              Du {displayDate(entry.from.slice(0, 10))} au {displayDate(entry.until.slice(0, 10))}
              {entry.rooms.length > 1 && " · Ch. " + entry.rooms.join(", ")}
            </Typography>
            <Typography color="text.secondary" variant="body2">
              {count} observation{count > 1 ? "s" : ""} · {pending ? pending + " à suivre ou en cours" : "Suivi terminé"}
            </Typography>
          </Box>
          <ArchiveLink entry={entry} room={room} open={open} />
        </Stack>)}
      {stays.length > 2 && <Button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        {expanded ? "Réduire" : "Afficher tous les séjours précédents"}
      </Button>}
    </Stack>
  </Paper>;
}
