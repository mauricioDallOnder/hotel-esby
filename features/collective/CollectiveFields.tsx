"use client";

import { useId, useState } from "react";
import { Box, Button, Chip, InputAdornment, Stack, TextField, Typography } from "@mui/material";
import SearchRounded from "@mui/icons-material/SearchRounded";
import FilterListRounded from "@mui/icons-material/FilterListRounded";
import RestartAltRounded from "@mui/icons-material/RestartAltRounded";
import ScheduleRounded from "@mui/icons-material/ScheduleRounded";
import PendingActionsRounded from "@mui/icons-material/PendingActionsRounded";
import CheckCircleOutlineRounded from "@mui/icons-material/CheckCircleOutlineRounded";
import { activeCategoryLabels, categoryLabels, interventionLabels, originLabels, statusLabels, type CollectiveStatus, type CollectiveStay } from "@/lib/collective";
import { periodLabels, type CollectiveFilters, type CollectivePeriod } from "@/lib/collectiveSummary";
import { displayDate, today } from "@/lib/domain";
import { roomGroups, rooms } from "@/lib/rooms";

export function dateTime(value: string) {
  return `${displayDate(value)} à ${value.slice(11, 16).replace(":", " h ")}`;
}

export const statuses = {
  pending: { icon: ScheduleRounded, color: "warning" },
  ongoing: { icon: PendingActionsRounded, color: "info" },
  resolved: { icon: CheckCircleOutlineRounded, color: "success" },
} as const;

export function StatusChip({ status }: { status: CollectiveStatus }) {
  const { icon: Icon, color } = statuses[status];
  return <Chip variant="outlined" size="small" color={color} icon={<Icon />} label={statusLabels[status]} />;
}

export function RoomField({ value, onChange, stays, search, options }: {
  value: string; onChange: (value: string) => void; stays: CollectiveStay[]; search?: boolean; options?: string[];
}) {
  const list = useId();
  const occupied = new Set(stays.flatMap(s => s.rooms));
  const unknown = value.length === 3 && !rooms.includes(value);
  return <>
    <TextField fullWidth required={!search} label={search ? "Rechercher une chambre" : "Chambre"}
      type="search" autoComplete="off" placeholder="N° de chambre" value={value}
      onChange={event => onChange(event.target.value.replace(/\D/g, "").replace(/^0/, "").slice(0, 3))}
      error={unknown} helperText={unknown ? "Chambre inconnue." : undefined}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.querySelector("input")?.blur(); } }}
      slotProps={{
        htmlInput: { list, enterKeyHint: "search", inputMode: "numeric", maxLength: 4 },
        input: { startAdornment: <InputAdornment position="start"><SearchRounded /></InputAdornment> },
      }} />
    <datalist id={list}>
      {(options || [...rooms].sort((a, b) => Number(occupied.has(b)) - Number(occupied.has(a)))).map(room =>
        <option key={room} value={room}>{occupied.has(room) ? "Occupée" : ""}</option>)}
    </datalist>
  </>;
}

export function SelectField<K extends string>({ label, all, value, onChange, choices }: {
  label: string; all?: string; value?: K; onChange: (value: K) => void; choices: Partial<Record<K, string>>;
}) {
  return <TextField fullWidth select label={label} value={value || ""} onChange={event => onChange(event.target.value as K)}
    slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
    {all && <option value="">{all}</option>}
    {(Object.keys(choices) as K[]).map(key => <option value={key} key={key}>{choices[key]}</option>)}
  </TextField>;
}

export function Filters({ stay, filters, change, hasImprovements, scopeSelector }: {
  scopeSelector?: React.ReactNode;
  stay?: CollectiveStay; filters: CollectiveFilters; change: (value: CollectiveFilters) => void; hasImprovements: boolean;
}) {
  const [more, setMore] = useState(false);
  const fields = useId();
  const count = [filters.floor, filters.room, filters.category, filters.status, filters.origin, filters.intervention].filter(Boolean).length;
  const roomOptions = [...new Set((stay?.segments || []).map(s => s.room))];
  const periods = stay ? periodLabels : { ...periodLabels, arrival: "Toutes les dates" };
  const filter = (key: keyof CollectiveFilters) => (value: string) => change({ ...filters, [key]: value || undefined });
  function period(value: CollectivePeriod) {
    const dates = value === "custom" ? { start: stay?.from.slice(0, 10) || today(), end: today() } : { start: undefined, end: undefined };
    change({ ...filters, period: value, ...dates });
  }
  return <Stack spacing={1.5}>
    <Stack direction="row" useFlexGap sx={{ gap: 1, flexWrap: "wrap", alignItems: "center" }}>
      {scopeSelector}
      <Box sx={{ flex: "1 1 190px", minWidth: 0, maxWidth: { sm: 300 } }}>
        <SelectField label="Période" value={filters.period || "arrival"} choices={periods} onChange={period} />
      </Box>
      <Button variant="outlined" startIcon={<FilterListRounded />} aria-expanded={more} aria-controls={fields}
        onClick={() => setMore(!more)}>Filtres{count > 0 && ` (${count})`}</Button>
      {(!!count || (filters.period && filters.period !== "arrival")) && <Button onClick={() => change({})}
        aria-label="Réinitialiser" title="Réinitialiser" sx={{ minWidth: 40, px: 1 }}>
        <RestartAltRounded sx={{ display: { sm: "none" } }} />
        <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>Réinitialiser</Box>
      </Button>}
    </Stack>
    {filters.period === "custom" && <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", maxWidth: 500 }}>
      <TextField label="Du" required type="date" value={filters.start || ""} onChange={e => filter("start")(e.target.value)}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: filters.end || today() } }} />
      <TextField label="Au" required type="date" value={filters.end || ""} onChange={e => filter("end")(e.target.value)}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: filters.start, max: today() } }} />
    </Box>}
    <Box id={fields} hidden={!more} sx={{ display: more ? "grid" : "none", gridTemplateColumns: "repeat(auto-fit, minmax(min(225px, 100%), 1fr))", gap: 1.5 }}>
      {roomOptions.length > 1 && <SelectField label="Chambre au moment des faits" all="Toutes les chambres du séjour" value={filters.room}
        choices={Object.fromEntries(roomOptions.map(room => [room, room]))} onChange={filter("room")} />}
      <SelectField label="Étage" all="Tous les étages" value={filters.floor}
        choices={Object.fromEntries(roomGroups.map(group => [group.rooms[0][0], group.label]))} onChange={filter("floor")} />
      <SelectField label="Type d’observation" all="Tous les types" value={filters.category}
        choices={hasImprovements || filters.category === "improvement" ? categoryLabels : activeCategoryLabels} onChange={filter("category")} />
      <SelectField label="Origine" all="Toutes les origines" value={filters.origin} choices={originLabels} onChange={filter("origin")} />
      <SelectField label="Intervention effectuée" all="Toutes les interventions" value={filters.intervention} choices={interventionLabels} onChange={filter("intervention")} />
      <SelectField label="Statut" all="Tous les statuts" value={filters.status} choices={statusLabels} onChange={filter("status")} />
    </Box>
    {count > 0 && !more && <Typography variant="body2" color="text.secondary">
      {[filters.room && `Chambre ${filters.room}`, filters.floor && roomGroups.find(g => g.rooms[0][0] === filters.floor)?.label,
        filters.category && categoryLabels[filters.category], filters.origin && originLabels[filters.origin],
        filters.intervention && interventionLabels[filters.intervention], filters.status && statusLabels[filters.status]].filter(Boolean).join(" · ")}
    </Typography>}
  </Stack>;
}
