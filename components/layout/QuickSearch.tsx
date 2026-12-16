"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Box, Button, Dialog, DialogContent, DialogTitle, IconButton, InputAdornment, ListItemButton, TextField, Typography } from "@mui/material";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import { rooms } from "@/lib/rooms";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { roomAvailabilityView } from "@/lib/roomAvailabilityView";
import { useAppContext } from "@/context/AppContext";
import { hasObstructedHeater, issueRoom } from "@/lib/roomIssueMatching";
import { searchPages } from "./navigation";

const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const title = "Rechercher une chambre ou une page";

function SearchResults({ close }: { close: () => void }) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    // Let the modal establish its focus trap before focusing the keyboard input.
    const frame = requestAnimationFrame(() => document.getElementById("quick-search-field")?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const { latest } = useRoomObservations();
  const { issues } = useAppContext();
  const { events } = useWorkEvents();
  const needle = normalize(query);
  const number = needle.match(/^(?:ch(?:ambre)?\.?\s*)?0?(\d{1,3})$/)?.[1];
  const matches = number ? rooms.filter(room => room.startsWith(number)) : [];
  const results = searchPages.filter(item => needle.split(/\s+/).every(word => normalize(item.label + " " + item.keywords).includes(word)));
  const statuses = number ? roomAvailabilityView(events, latest) : null;
  const urgent = number ? new Set(issues.filter(hasObstructedHeater).map(issueRoom)) : null;
  return <>
    <DialogTitle id="quick-search-title" sx={{ display: "flex", gap: 1, alignItems: "center", justifyContent: "space-between", fontSize: 18, py: 1.5 }}>
      Recherche rapide
      <IconButton onClick={close} aria-label="Fermer la recherche" edge="end"><CloseRounded /></IconButton>
    </DialogTitle>
    <Box sx={{ px: 2.5, pb: 1.5 }}>
      <TextField id="quick-search-field" fullWidth type="search" placeholder="107, occupation, rapports…" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && (matches.length === 1 || results.length === 1)) {
            document.querySelector<HTMLAnchorElement>("#quick-results a")?.click();
          }
        }}
        slotProps={{ htmlInput: { "aria-label": "Numéro de chambre ou nom de page" }, input: { startAdornment: <InputAdornment position="start"><SearchRounded /></InputAdornment> } }} />
    </Box>
    <DialogContent id="quick-results" dividers sx={{ p: 1.5 }}>
      {matches.map(room => {
        const state = statuses!.get(room)!;
        const status = state.vacancyReason === "works" ? "En travaux" : state.free === true ? "Libre" : state.free === false ? "Occupée" : "Occupation non renseignée";
        return <Box key={room} sx={{ p: 1.5, "&:not(:last-child)": { borderBottom: "1px solid", borderColor: "divider" } }}>
          <Typography sx={{ fontWeight: 700 }}>Chambre {room}</Typography>
          <Typography variant="body2" color="text.secondary">{status}</Typography>
          {urgent?.has(room) && <Typography variant="body2" color="error.main">Radiateur encombré · contrôle urgent</Typography>}
          <Box sx={{ mt: 1.25, display: "flex", flexWrap: "wrap", gap: 1 }}>
            <Button component={Link} href={`/occupation?chambre=${room}`} onClick={close} variant="contained" aria-label={`Voir l’occupation de la chambre ${room}`}>Occupation</Button>
            <Button component={Link} href={`/checklist?chambre=${room}`} onClick={close} variant="outlined" aria-label={`Voir le contrôle de la chambre ${room}`}>
              {state.free ? "Contrôle manuel" : "Contrôle"}
            </Button>
          </Box>
        </Box>;
      })}
      {results.map(({ path, label, icon: Icon }) => <ListItemButton component={Link} href={path} key={path} onClick={close} sx={{ borderRadius: "8px", gap: 1.5, minHeight: 48 }}>
        <Icon color="primary" fontSize="small" />{label}<ChevronRightRounded sx={{ ml: "auto", color: "text.secondary" }} />
      </ListItemButton>)}
      {!matches.length && !results.length && <Typography role="status" color="text.secondary" sx={{ p: 2 }}>Aucun résultat. Vérifiez le numéro de chambre ou le nom de la page.</Typography>}
    </DialogContent>
  </>;
}

export function QuickSearch() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      setOpen(true);
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, []);
  return <>
    <Button aria-label={title} aria-haspopup="dialog" title={title} onClick={() => setOpen(true)} sx={{
      flex: { xs: "0 0 44px", sm: "1 1 270px" }, minWidth: 44, maxWidth: 440, gap: 1.25,
      color: "text.secondary", bgcolor: { sm: "background.default" }, px: { xs: 0, sm: 1.5 },
      fontWeight: 400, justifyContent: { sm: "flex-start" }, overflow: "hidden",
    }}>
      <SearchRounded />
      <Box component="span" sx={{ display: { xs: "none", sm: "block" }, whiteSpace: "nowrap", textOverflow: "ellipsis", overflow: "hidden" }}>Rechercher une chambre ou une page</Box>
      <Box component="kbd" sx={{ ml: "auto", whiteSpace: "nowrap", display: { xs: "none", xl: "block" }, fontFamily: "inherit", fontSize: 12, bgcolor: "background.paper", border: "1px solid", borderColor: "divider", borderRadius: "5px", px: 0.75 }}>Ctrl K</Box>
    </Button>
    <Dialog open={open} onClose={() => setOpen(false)} aria-labelledby="quick-search-title" fullWidth maxWidth="sm"
      slotProps={{
        container: { sx: { alignItems: "flex-start" } },
        paper: { sx: { m: 1.5, mt: "min(9dvh, 84px)", width: "calc(100% - 24px)", maxHeight: "84dvh" } },
      }}>
      {open && <SearchResults close={() => setOpen(false)} />}
    </Dialog>
  </>;
}
