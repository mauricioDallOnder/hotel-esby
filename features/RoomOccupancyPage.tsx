"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import FactCheckOutlined from "@mui/icons-material/FactCheckOutlined";
import { RoomFilters, useRoomFilters, type OccupancyFilter } from "@/components/RoomFilters";
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import { PageTitle } from "@/components/HotelUI";
import { RoomAvailabilityCheckbox } from "@/components/RoomAvailabilityCheckbox";
import { OccupancyImportDialog } from "@/components/OccupancyImportDialog";
import { rooms } from "@/lib/rooms";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { roomAvailabilityCounts, roomAvailabilityView } from "@/lib/roomAvailabilityView";
import { searchRooms } from "@/lib/roomSearch";
import { latestRoomTypes } from "@/lib/work";

export default function RoomOccupancyPage() {
  const { latest, pendingIds, day } = useRoomObservations();
  const { events } = useWorkEvents();
  const roomTypes = useMemo(() => latestRoomTypes(events), [events]);
  const typeFor = (room: string) => roomTypes.get(room)?.roomType || "Non renseigné";
  const typeOptions = [...new Set(rooms.map(typeFor))].sort((a, b) => a.localeCompare(b, "fr"));
  const controls = useRoomFilters<OccupancyFilter>(typeOptions);
  const { search, group, filter, roomType: selectedType } = controls;
  const [importOpen, setImportOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const availabilityStates = useMemo(() => roomAvailabilityView(events, latest), [events, latest]);
  const availability = useMemo(() => new Map([...availabilityStates].map(([room, state]) => [room, state.free])), [availabilityStates]);
  const { groups: matchingGroups, exact, related } = searchRooms(availabilityStates, day, search, group);
  const scopedGroups = selectedType ? matchingGroups.map(g => ({
    ...g, rooms: g.rooms.filter(room => typeFor(room) === selectedType),
  })) : matchingGroups;
  const scopedRooms = scopedGroups.flatMap(g => g.rooms);
  const counts = roomAvailabilityCounts(availabilityStates, scopedRooms);
  const visibleGroups = scopedGroups.map(g => ({ ...g, rooms: g.rooms.filter(room => {
    const value = availability.get(room);
    const works = availabilityStates.get(room)?.vacancyReason === "works";
    return filter === "all" || (filter === "occupied" && value === false) || (filter === "free" && value === true && !works) || (filter === "works" && works) || (filter === "unknown" && value === undefined);
  }) })).filter(g => g.rooms.length);
  const visibleCount = visibleGroups.reduce((count, g) => count + g.rooms.length, 0);
  return <>
    <PageTitle title="Occupation des chambres" description="Cochez une chambre occupée. Décochez-la pour la déclarer libre ou en travaux."
      action={<Button variant="contained" onClick={() => { setNotice(""); setImportOpen(true); }}>Importer la fiche de séjours</Button>} />
    <Stack spacing={2}>
      {notice && <Alert severity="success" onClose={() => setNotice("")}>{notice}</Alert>}
      <RoomFilters {...controls} counts={counts} total={rooms.length} visible={visibleCount} />
      {!visibleGroups.length && <Alert severity="info">Aucune chambre ne correspond à ces filtres.</Alert>}
      {visibleGroups.map(g => <Box component="section" key={g.label} aria-label={g.label}>
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>{g.label} · {g.rooms.length}</Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: visibleCount === 1 ? "minmax(0, 360px)" : "repeat(auto-fill, minmax(min(100%, 164px), 1fr))", gap: 1.5 }}>
          {g.rooms.map(room => {
            const inspection = latest.get(room);
            const roomType = roomTypes.get(room)?.roomType;
            const borderColor = availability.get(room) === false ? "info.main" : availability.get(room) === true ? availabilityStates.get(room)?.vacancyReason === "works" ? "warning.main" : "success.main" : "grey.400";
            return <Paper component="article" key={room} aria-label={`Chambre ${room}`} variant="outlined" sx={{ p: 1.5, minWidth: 0, borderTop: "3px solid", borderTopColor: borderColor, overflowWrap: "anywhere" }}>
              <Typography variant="h4" component="h3" sx={{ mb: roomType ? 0 : 1, fontSize: 36, lineHeight: 1.2, fontWeight: 800 }}>{room}</Typography>
              {roomType && <Typography variant="body2" color="text.secondary" sx={{ mb: 1, fontWeight: 600 }}>{roomType}</Typography>}
              {related.has(room) && <Chip label={"Liée à la " + exact} color="info" size="small" variant="outlined" />}
              <RoomAvailabilityCheckbox room={room} day={day} availability={availabilityStates.get(room)!} inspection={inspection} inspectionPending={!!inspection && pendingIds.has(inspection.id)} />
              {room === exact && <Button component={Link} href={`/checklist?chambre=${room}`} startIcon={<FactCheckOutlined />} variant="outlined" sx={{ mt: 1 }}>Contrôle · {room}</Button>}
            </Paper>;
          })}
        </Box>
      </Box>)}
    </Stack>
    {importOpen && <OccupancyImportDialog onClose={() => setImportOpen(false)} onImported={message => { setImportOpen(false); setNotice(message); }} />}
  </>;
}
