"use client";

import { Alert, Box, Button, LinearProgress, Paper, Stack } from "@mui/material";
import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import { useState } from "react";
import CollectiveVerification from "@/components/CollectiveVerification";
import { PageTitle } from "@/components/HotelUI";
import { rooms } from "@/lib/rooms";
import { useCollective } from "@/lib/useCollective";
import { RoomField } from "./collective/CollectiveFields";
import { AddObservation, CollectiveView } from "./collective/CollectiveView";
import { RoomArchives } from "./collective/ArchiveLinks";

export default function CollectivePage() {
  const { data, loading, error, busy, save, refresh } = useCollective();
  const [room, setRoom] = useState("");
  const [archive, setArchive] = useState<{ stayId: string; room: string; observationId?: string }>();
  const openArchive = (stayId: string, room: string, observationId?: string) => setArchive({ stayId, room, observationId });
  const valid = rooms.includes(room);
  const stay = data?.stays.find(s => s.rooms.includes(room));
  const selected = stay && { room, stay };
  const register = data && { data, busy, save };

  return <>
    <PageTitle title="Vie collective" description={data?.direction && data.archiveIndex
      ? "Retrouvez les observations par chambre, par période ou par séjour."
      : "Recherchez une chambre pour consulter la synthèse du séjour en cours."}
      action={register && (!room || selected) ? <AddObservation key={selected?.stay.id || "hotel"} {...register} {...selected} /> : undefined} />
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Stack direction="row" useFlexGap sx={{ gap: 1, flexWrap: "wrap", alignItems: "center" }}>
          <Box sx={{ flex: "1 1 190px", minWidth: 0 }}>
            <RoomField search value={room} onChange={setRoom} stays={data?.stays || []} />
          </Box>
          {!!room && <Button onClick={() => setRoom("")} startIcon={<ArrowBackRounded />}>Toutes les chambres</Button>}
        </Stack>
      </Paper>
      {loading && <LinearProgress aria-label="Chargement des observations" />}
      {error && <Alert severity="error" action={<Button color="inherit" disabled={loading} onClick={() => void refresh()}>Actualiser</Button>}>{error}</Alert>}
      {data && valid && !selected && <Alert severity={data.vacant.includes(room) ? "info" : "warning"}>
        {data.vacant.includes(room) ? "Cette chambre est actuellement inoccupée." :
          "Occupation à vérifier. La direction doit confirmer le séjour avant toute saisie."}
      </Alert>}
      {data?.direction && !data.archiveIndex && <Alert severity="warning">
        Seuls les séjours en cours sont affichés. Pour consulter une archive, recherchez la chambre puis ouvrez
        « Vérifier l’occupation et consulter les archives ». La vue d’ensemble nécessite la mise à jour du script Google.
      </Alert>}
      {data?.direction && data.archiveIndex && valid &&
        <RoomArchives key={"previous-" + room} entries={data.archiveIndex} room={room} open={openArchive} />}
      {register && (!room || selected) && <CollectiveView key={room + (stay?.id || "")} {...register} selection={selected}
        openArchive={data?.direction && data.archiveIndex ? openArchive : undefined} />}
      {data?.direction && valid && <CollectiveVerification key={room} room={room} refresh={refresh} />}
      {data?.direction && archive && <CollectiveVerification key={archive.stayId} room={archive.room} refresh={refresh}
        shortcut={{ ...archive, close: () => setArchive(undefined) }} />}
    </Stack>
  </>;
}
