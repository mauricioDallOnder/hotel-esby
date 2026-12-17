"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Box, Button, Chip, InputAdornment, Paper, Stack, TextField, Typography } from "@mui/material";
import SearchRounded from "@mui/icons-material/SearchRounded";
import RestartAltRounded from "@mui/icons-material/RestartAltRounded";
import { roomGroups } from "@/lib/rooms";

const occupancy = {
  all: { label: "Toutes", color: "primary" },
  occupied: { label: "Occupées", color: "info" },
  free: { label: "Libres", color: "success" },
  works: { label: "En travaux", color: "warning" },
  unknown: { label: "Non renseignées", color: "inherit" },
} as const;
export type OccupancyFilter = keyof typeof occupancy;

function showResults() {
  const results = document.getElementById("room-results");
  if (!results) return;
  const top = results.getBoundingClientRect().top;
  if (top < 68 || top > window.innerHeight * 0.6) results.scrollIntoView({ block: "start" });
}

export function useRoomFilters<T extends string = never>(roomTypes?: string[]) {
  const raw = useSearchParams().get("chambre")?.trim() || "";
  const requested = /^0?\d{3}$/.test(raw) ? raw.slice(-3) : "";
  const [previous, setPrevious] = useState(requested);
  const [typed, setTyped] = useState("");
  const [group, setGroup] = useState("all");
  const [roomType, setRoomType] = useState("");
  const [filter, setFilter] = useState<OccupancyFilter>("all");
  const [task, setTask] = useState<T | "all">("all");

  // A new roster may remove the selected type, including the untyped group.
  if (roomType && !roomTypes?.includes(roomType)) setRoomType("");
  // A new room from the header must not inherit the previous filters.
  if (requested !== previous) {
    setPrevious(requested);
    if (requested) {
      setGroup("all");
      setRoomType("");
      setFilter("all");
      setTask("all");
      setTyped("");
    }
  }
  useEffect(() => {
    if (!requested) return;
    const frame = requestAnimationFrame(showResults);
    return () => cancelAnimationFrame(frame);
  }, [requested]);

  function setSearch(value: string) {
    setTyped(value);
    if (requested) {
      // Remove only the preselection, without a navigation on each keystroke.
      const url = new URL(window.location.href);
      url.searchParams.delete("chambre");
      window.history.replaceState(null, "", url);
    }
  }
  function reset(next: T | "all" = "all") {
    setSearch("");
    setGroup("all");
    setRoomType("");
    setFilter("all");
    setTask(next);
  }
  return { search: requested || typed, setSearch, group, setGroup, roomTypes, roomType, setRoomType, filter, setFilter, task, setTask, reset };
}

type Props = {
  search: string;
  setSearch: (value: string) => void;
  group: string;
  setGroup: (value: string) => void;
  roomTypes?: string[];
  roomType: string;
  setRoomType: (value: string) => void;
  filter: OccupancyFilter;
  task?: string;
  separateSearch?: boolean;
  outsideTourCount?: number;
  setFilter: (value: OccupancyFilter) => void;
  reset: () => void;
  counts: Partial<Record<OccupancyFilter, number>>;
  total: number;
  visible: number;
  children?: ReactNode;
};

export function RoomSearchField({ search, setSearch }: Pick<Props, "search" | "setSearch">) {
  return <TextField id="room-number" label="Rechercher une chambre" placeholder="Numéro de chambre ou nom de l’occupant" type="search"
    onKeyDown={event => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
        document.getElementById("room-number")?.blur();
        showResults();
      }
    }}
    value={search} onChange={event => setSearch(event.target.value)} sx={{ flex: "1 1 270px", minWidth: 0 }}
    slotProps={{
      htmlInput: { enterKeyHint: "search" },
      input: { startAdornment: <InputAdornment position="start"><SearchRounded /></InputAdornment> },
    }} />;
}

export function RoomFilters({ search, setSearch, group, setGroup, roomTypes, roomType, setRoomType, filter, setFilter, task = "all", separateSearch, outsideTourCount, reset, counts, total, visible, children }: Props) {
  const keys = Object.keys(occupancy).filter(key => key in counts) as OccupancyFilter[];
  return <Paper variant="outlined" id="room-checklist-filters" sx={{ p: { xs: 1.5, sm: 2 }, scrollMarginTop: 88 }}>
    <Stack spacing={1.5}>
      <Stack direction="row" useFlexGap sx={{ gap: 1.5, flexWrap: "wrap", alignItems: "center" }}>
        {!separateSearch && <RoomSearchField search={search} setSearch={setSearch} />}
        {roomTypes && <TextField select label="Type de chambre" value={roomType} onChange={event => setRoomType(event.target.value)}
          slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
          sx={{ flex: { xs: "1 1 190px", sm: "0 1 200px" }, minWidth: 0 }}>
          <option value="">Tous les types</option>
          {roomTypes.map(type => <option key={type} value={type}>{type}</option>)}
        </TextField>}
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.75 }} role="group" aria-label="Filtrer par étage">
          {["all", ...roomGroups.map(g => g.label)].map(value =>
            <Chip key={value} label={value === "all" ? "Tous les étages" : value}
              onClick={() => setGroup(value)} aria-pressed={group === value} color={group === value ? "primary" : "default"}
              variant={group === value ? "filled" : "outlined"} sx={{ borderRadius: "10px", "& .MuiChip-label": { px: 1 } }} />)}
        </Stack>
      </Stack>
      <Box role="group" aria-label="Filtrer par occupation" sx={{
        display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 140px), 1fr))",
      }}>
        {keys.map(key => <Button key={key} onClick={() => setFilter(key)}
          aria-label={`${occupancy[key].label} : ${counts[key]}`} aria-pressed={filter === key}
          color={occupancy[key].color} variant={filter === key ? "contained" : "outlined"}
          sx={{ minHeight: 48, px: 1.25, gap: 0.75, lineHeight: 1.25, justifyContent: "space-between", textAlign: "left",
            ...(filter !== key && { borderColor: "divider" }) }}>
          <span>{occupancy[key].label}</span>
          <Typography component="span" variant="h6" sx={{ fontVariantNumeric: "tabular-nums" }}>{counts[key]}</Typography>
        </Button>)}
      </Box>
      {children}
      <Stack id="room-results" direction="row" useFlexGap sx={{ gap: 1, alignItems: "center", justifyContent: "space-between", borderTop: "1px solid", borderColor: "divider", pt: 1, scrollMarginTop: 88 }}>
        <Typography variant="body2" role="status" color="text.secondary">
          <strong>{visible}</strong> {visible === 1 ? "chambre" : "chambres"} sur {total}
          {!!outsideTourCount && <> · {outsideTourCount} hors tournée</>}
        </Typography>
        <Button size="small" startIcon={<RestartAltRounded />} disabled={!search && group === "all" && !roomType && filter === "all" && task === "all"}
          onClick={() => reset()} aria-label="Réinitialiser les filtres">Réinitialiser</Button>
      </Stack>
    </Stack>
  </Paper>;
}
