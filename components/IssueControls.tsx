"use client";

import { useState } from "react";
import { Alert, Box, Button, Chip, Collapse, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { categories, priorities, statuses } from "@/lib/domain";
import { issueSortOrder, occupancyLabels, type IssueFilters, type issueView } from "@/lib/issueView";
import { roomGroups, rooms } from "@/lib/rooms";

type Props = {
  filters: IssueFilters; view: ReturnType<typeof issueView>; changed: boolean;
  onChange: (patch: Partial<IssueFilters>) => void; onReset: () => void;
};
const native = { select: { native: true }, inputLabel: { shrink: true } } as const;
const grid = { display: "grid", gap: 1.25, gridTemplateColumns: { xs: "repeat(2,minmax(0,1fr))", md: "repeat(4,minmax(0,1fr))" } };
const statusChoices = { ouvert: statuses.ouvert, en_cours: statuses.en_cours, resolu: statuses.resolu, all: "Toutes" };
const sortLabels = {
  recent: "Plus récentes d’abord", priority: "Priorité, puis ancienneté",
  oldest: "Plus anciennes d’abord", updated: "Dernières interventions",
};
export function IssueControls({ filters, view, changed, onChange, onReset }: Props) {
  const [advanced, setAdvanced] = useState(false);
  const { shortcuts, filtered } = view;
  const invalidRange = !!(filters.from && filters.to && filters.from > filters.to);
  const extraCount = [filters.category !== "all", filters.room, filters.from, filters.to,
    filters.priority !== "all" && !shortcuts.some(item => item.selected)].filter(Boolean).length;
  return <Stack spacing={1.25}>
    <Box role="group" aria-label="Vues rapides des anomalies" sx={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 0.75 }}>
      {shortcuts.map(shortcut => {
        const selected = shortcut.selected;
        return <Button key={shortcut.id} variant={selected ? "contained" : "outlined"} aria-pressed={selected}
          color={shortcut.id === "critical" && shortcut.count ? "error" : "primary"}
          onClick={() => onChange(shortcut.filters)}
          sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: { xs: "flex-start", sm: "center" }, justifyContent: "space-between", px: 1.25, py: 0.75,
            textTransform: "none", textAlign: "left", minWidth: 0, lineHeight: 1.2, gap: 0.25, bgcolor: !selected ? "background.paper" : undefined }}>
          <Typography component="span" sx={{ fontWeight: 600, fontSize: { xs: 12, sm: 14 }, lineHeight: 1.2 }}>{shortcut.label}</Typography>
          <Typography component="span" sx={{ fontWeight: 800, fontSize: 19 }}>{shortcut.count}</Typography>
        </Button>;
      })}
    </Box>
    <Stack direction="row" useFlexGap role="group" aria-label="Filtrer par état" sx={{ flexWrap: "wrap", gap: 0.75 }}>
      {Object.entries(statusChoices).map(([value, label]) => <Chip key={value} label={label}
        onClick={() => onChange({ status: filters.status === value ? "pending" : value as IssueFilters["status"] })}
        color={filters.status === value ? "primary" : "default"} variant={filters.status === value ? "filled" : "outlined"} aria-pressed={filters.status === value} />)}
    </Stack>
    <Paper variant="outlined" sx={{ p: 1.25 }}>
      <Stack spacing={1.25}>
        <Box sx={grid}>
          <TextField fullWidth size="small" type="search" label="Rechercher une anomalie" placeholder="Chambre, problème, nom, inventaire…"
            sx={{ gridColumn: "span 2" }} value={filters.query} onChange={event => onChange({ query: event.target.value })} />
          <TextField size="small" select label="Étage" value={filters.floor} onChange={event => onChange({ floor: event.target.value })} slotProps={native}>
            <option value="">Tous les étages</option>
            {roomGroups.map(group => <option key={group.label}>{group.label}</option>)}
            <option value="shared">Espaces communs</option>
          </TextField>
          <TextField size="small" select label="Occupation" value={filters.occupancy} onChange={event => onChange({ occupancy: event.target.value as IssueFilters["occupancy"] })} slotProps={native}>
            <option value="all">Toutes</option>
            {Object.entries(occupancyLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
          </TextField>
        </Box>
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5, alignItems: "center" }}>
          <Button size="small" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}>Filtres avancés{extraCount ? " (" + extraCount + ")" : ""}</Button>
          {filters.kind !== "room_clutter" && <Chip label="Récidives" size="small" onClick={() => onChange({ recurring: !filters.recurring })}
            color={filters.recurring ? "primary" : "default"} aria-pressed={filters.recurring} />}
          {filters.room && <Chip size="small" label={"Ch. " + filters.room} onDelete={() => onChange({ room: "" })} />}
          {changed && <Button size="small" onClick={onReset} sx={{ ml: "auto" }}>Réinitialiser les filtres</Button>}
        </Stack>
        <Collapse in={advanced}>
          <Stack spacing={1.5} sx={{ pt: 0.75 }}>
            <Stack direction="row" useFlexGap role="group" aria-label="Filtrer par priorité" sx={{ flexWrap: "wrap", gap: 0.75 }}>
              {Object.entries({ all: "Toutes priorités", ...priorities }).map(([value, label]) => <Chip key={value} label={label} onClick={() => onChange({ priority: value as IssueFilters["priority"] })} color={filters.priority === value ? "primary" : "default"} variant={filters.priority === value ? "filled" : "outlined"} aria-pressed={filters.priority === value} />)}
            </Stack>
            <Box sx={grid}>
              <TextField select size="small" label="Chambre" value={filters.room} onChange={event => onChange({ room: event.target.value })} slotProps={native}>
                <option value="">Toutes</option>{rooms.map(room => <option key={room}>{room}</option>)}
              </TextField>
              <TextField select size="small" label="Catégorie" value={filters.category} onChange={event => onChange({ category: event.target.value })}>
                <MenuItem value="all">Toutes les catégories</MenuItem>{categories.map(category => <MenuItem key={category} value={category}>{category}</MenuItem>)}
              </TextField>
              <Box role="group" aria-label="Filtrer par date du constat" sx={{ display: "grid", gridColumn: "span 2", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 1.25, "& input": { minWidth: 0 } }}>
                <TextField size="small" type="date" label="Constat à partir du" value={filters.from} onChange={event => onChange({ from: event.target.value })} error={invalidRange} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: filters.to || undefined } }} />
                <TextField size="small" type="date" label="Constat jusqu’au" value={filters.to} onChange={event => onChange({ to: event.target.value })} error={invalidRange} slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: filters.from || undefined } }} />
              </Box>
            </Box>
            {invalidRange && <Alert severity="warning">La date de fin doit être postérieure ou égale à la date de début.</Alert>}
          </Stack>
        </Collapse>
      </Stack>
    </Paper>
    <Stack direction="row" spacing={1} sx={{ justifyContent: "space-between", alignItems: "center", py: 0.5 }}>
      <Typography variant="body2" role="status">{filtered.length} {filtered.length === 1 ? "anomalie" : "anomalies"}</Typography>
      <TextField select size="small" label="Trier par" value={filters.sort} onChange={event => onChange({ sort: event.target.value as IssueFilters["sort"] })} sx={{ minWidth: 0, maxWidth: { xs: "62%", sm: "100%" } }}>
        {issueSortOrder(filters.kind).map(sort => <MenuItem key={sort} value={sort}>{sortLabels[sort]}</MenuItem>)}
      </TextField>
    </Stack>
  </Stack>;
}
