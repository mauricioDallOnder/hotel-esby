"use client";

import { useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Paper, Snackbar, Stack, TextField, Typography } from "@mui/material";
import AddRounded from "@mui/icons-material/AddRounded";
import ContentCopyRounded from "@mui/icons-material/ContentCopyRounded";
import PictureAsPdfOutlined from "@mui/icons-material/PictureAsPdfOutlined";
import TodayRounded from "@mui/icons-material/TodayRounded";
import DateRangeRounded from "@mui/icons-material/DateRangeRounded";
import { CollectiveExportDialog } from "@/components/CollectiveExportDialog";
import { categoryLabels, type CollectiveData, type CollectiveStatus, type CollectiveStay } from "@/lib/collective";
import { collectiveOverview, collectiveSummary, weekStart, type CollectiveFilters, type CollectiveSummary, type StayScope } from "@/lib/collectiveSummary";
import { displayDate, today } from "@/lib/domain";
import { Filters, statuses } from "./CollectiveFields";
import { ObservationDialog } from "./ObservationDialog";
import { Timeline, type Register } from "./Timeline";
import type { OpenArchive } from "./ArchiveLinks";

type Selection = { room: string; stay: CollectiveStay };
type FormProps = Register & Partial<Selection>;

export function AddObservation({ data, busy, save, stay, room }: FormProps) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  return <>
    <Button startIcon={<AddRounded />} variant="contained" disabled={busy}
      onClick={() => setOpen(true)} sx={{ flexShrink: 0 }}>Ajouter une observation</Button>
    {open && <ObservationDialog {...data} room={room} stay={stay} save={save} busy={busy} onClose={() => setOpen(false)}
      onSaved={message => { setOpen(false); setNotice(message); }} />}
    <Snackbar open={!!notice} message={notice} autoHideDuration={3500} onClose={() => setNotice("")} />
  </>;
}

type Indicator = CollectiveStatus | "today" | "week";
const scopes = {
  all: "Tous les séjours",
  active: "Séjours en cours",
  archived: "Séjours terminés",
};

function StaySelector({ value, counts, onChange }: {
  value: StayScope; counts: Record<StayScope, number>; onChange: (scope: StayScope) => void;
}) {
  return <Box role="group" aria-label="Observations par séjour" sx={{
    display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 0.5,
    bgcolor: "action.hover", p: 0.5, borderRadius: 2, width: { xs: "100%", md: "fit-content" },
  }}>
    {(Object.keys(scopes) as StayScope[]).map(scope => <Button key={scope} color={scope === value ? "primary" : "inherit"}
      aria-pressed={scope === value} onClick={() => onChange(scope)} variant={scope === value ? "contained" : "text"}
      disableElevation sx={{ minWidth: 0, px: { xs: 0.5, sm: 2 }, py: 1, lineHeight: 1.3, gap: 0.75,
        flexDirection: { xs: "column", sm: "row" }, fontSize: { xs: 13, sm: 14 } }}>
      {scopes[scope]}
      <Box component="span" sx={{ fontWeight: 700, minWidth: 24, px: 0.6, py: 0.25, borderRadius: 2, bgcolor: "action.selected" }}>
        {counts[scope]}
      </Box>
    </Button>)}
  </Box>;
}
const indicators = {
  today: { label: "Observations aujourd’hui", icon: TodayRounded, color: "primary" },
  week: { label: "Observations cette semaine", icon: DateRangeRounded, color: "primary" },
  pending: { label: "Situations à suivre", ...statuses.pending },
  ongoing: { label: "Situations en cours", ...statuses.ongoing },
  resolved: { label: "Situations résolues", ...statuses.resolved },
} as const;

function HotelIndicators({ summary, filters, change, day }: {
  summary: Record<Indicator, number>; filters: CollectiveFilters; change: (value: CollectiveFilters) => void; day: string;
}) {
  function choose(key: Indicator) {
    if (key === "today") change({ ...filters, period: "today" });
    else if (key === "week") {
      // Keep the intersection when a custom selection covers only part of this week.
      if (filters.period === "custom" && filters.start) {
        const first = weekStart(day);
        change({ ...filters, start: first > filters.start ? first : filters.start });
      } else if (filters.period !== "today") change({ ...filters, period: "week" });
    } else change({ ...filters, status: filters.status === key ? undefined : key });
  }
  return <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(5, minmax(0, 1fr))" } }}>
    {(Object.keys(indicators) as Indicator[]).map(key => {
      const { icon: Icon, color, label } = indicators[key];
      const selected = filters.status === key || filters.period === key;
      return <Paper key={key} variant="outlined" sx={{ borderColor: selected ? "primary.main" : "divider",
        gridColumn: { xs: key === "resolved" ? "1 / -1" : undefined, md: "auto" } }}>
        <Button fullWidth onClick={() => choose(key)} color={color} disabled={!summary[key] && !selected}
          sx={{ height: "100%", flexDirection: "column", p: 1.5, alignItems: "flex-start", gap: 0.5, textAlign: "left",
            justifyContent: "flex-start", "&.Mui-disabled": { color: "text.secondary" } }}>
          <Stack component="span" direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <Icon fontSize="small" />
            <Typography component="span" variant="h5" color={summary[key] ? "inherit" : "text.secondary"}>{summary[key]}</Typography>
          </Stack>
          <Typography component="span" variant="body2" color="text.secondary">{label}</Typography>
        </Button>
      </Paper>;
    })}
  </Box>;
}

function Summary({ value, room, onExport }: { value: CollectiveSummary; room: string; onExport: () => void }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value.text);
      setManual(false);
      setCopied(true);
    } catch { setManual(true); }
  }
  return <Paper component="section" variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
    <Stack spacing={2}>
      <Stack direction="row" useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", gap: 1 }}>
        <Box>
          <Typography variant="h6" component="h2">Synthèse · Chambre {room}</Typography>
          <Typography variant="body2" color="text.secondary">{value.periodLabel}</Typography>
        </Box>
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1 }}>
          <Button variant="outlined" startIcon={<ContentCopyRounded />} onClick={() => void copy()}>Copier la synthèse</Button>
          <Button variant="outlined" startIcon={<PictureAsPdfOutlined />} onClick={onExport}>Exporter en PDF</Button>
        </Stack>
      </Stack>
      {manual && <TextField fullWidth multiline label="Copie manuelle" value={value.text} onFocus={e => e.target.select()}
        helperText="Sélectionnez le texte et utilisez la commande Copier de votre appareil." slotProps={{ input: { readOnly: true } }} />}
      {value.total > 0 && <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(5, minmax(0, 1fr))" } }}>
        {[
          [value.total, value.total === 1 ? "Observation" : "Observations", "primary"],
          [value.verbal, value.verbal === 1 ? "Rappel verbal" : "Rappels verbaux", "primary"],
          [value.pending, "À suivre", "warning"], [value.ongoing, "En cours", "info"],
          [value.resolved, value.resolved === 1 ? "Situation résolue" : "Situations résolues", "success"],
        ].map(([count, label, color]) => <Box key={label} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Typography variant="h5" component="span" sx={{ color: `${color}.main` }}>{count}</Typography>
          <Typography variant="body2">{label}</Typography>
        </Box>)}
      </Box>}
      <Typography sx={{ whiteSpace: "pre-line" }}>{value.text}</Typography>
      {!!value.breakdown.length && <Box>
        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>Répartition des observations</Typography>
        {value.breakdown.map(item => <Stack key={item.category} direction="row" spacing={2}
          sx={{ borderTop: "1px solid", borderColor: "divider", alignItems: "center", py: 0.75 }}>
          <Typography variant="body2" sx={{ flex: 1 }}>{categoryLabels[item.category]}</Typography>
          <Typography variant="body2" color="text.secondary">{displayDate(item.last)}</Typography>
          <Typography sx={{ minWidth: "3ch", textAlign: "right", fontWeight: 700 }}>{item.count}</Typography>
        </Stack>)}
        <Typography variant="caption" color="text.secondary">Date la plus récente et nombre par type.{value.multipleCategories && " Une observation peut relever de plusieurs types."}</Typography>
      </Box>}
    </Stack>
    <Snackbar open={copied} onClose={() => setCopied(false)} autoHideDuration={3000} message="Synthèse copiée avec succès." />
  </Paper>;
}

export function CollectiveView({ data, busy, save, selection, historyOnly, openArchive, focusId }: Register & {
  selection?: Selection; historyOnly?: boolean; openArchive?: OpenArchive; focusId?: string;
}) {
  const [filters, setFilters] = useState<CollectiveFilters>({});
  const [scope, setScope] = useState<StayScope>("all");
  const [exporting, setExporting] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  const day = today();
  const summary = useMemo(() => selection && collectiveSummary(data.observations, filters, day, selection),
    [data.observations, filters, day, selection]);
  const index = !selection && openArchive && data.direction ? data.archiveIndex : undefined;
  const overview = useMemo(() => selection ? undefined : collectiveOverview(data.observations, index || [], index ? scope : "active", filters, day),
    [selection, data.observations, index, scope, filters, day]);
  const invalid = filters.period === "custom" && (!filters.start || !filters.end || filters.start > filters.end || filters.end > day);
  const filtered = Object.entries(filters).some(([key, value]) => value && !(key === "period" && value === "arrival"));
  return <Stack spacing={2}>
    <Filters stay={selection?.stay} filters={filters} change={setFilters}
      scopeSelector={overview && index && <StaySelector value={scope} counts={overview.counts} onChange={setScope} />}
      hasImprovements={!!index?.some(row => row.categories.includes("improvement")) || data.observations.some(row =>
        (!selection || row.stayId === selection.stay.id) && row.categories.includes("improvement"))} />
    {invalid ? <Alert severity="warning">Vérifiez les deux dates. La période doit se terminer au plus tard aujourd’hui.</Alert> : <>
      {index && scope === "archived" && <Typography variant="body2" color="text.secondary">
        Pour ajouter une observation à un séjour terminé, ouvrez son archive.
      </Typography>}
      {overview && <HotelIndicators summary={overview} filters={filters} day={day} change={value => {
        setFilters(value);
        requestAnimationFrame(() => history.current?.scrollIntoView({ block: "start" }));
      }} />}
      {selection && summary && !historyOnly && <Summary value={summary} room={selection.room} onExport={() => setExporting(true)} />}
      <Box ref={history}>
        {summary && historyOnly && !summary.total && <Typography>{summary.text}</Typography>}
        <Timeline key={scope + JSON.stringify(filters)} data={data} busy={busy} save={save} overview={!selection}
          rows={summary?.rows ?? overview?.rows ?? []} filtered={filtered} openArchive={openArchive}
          focusId={historyOnly && !filtered ? focusId : undefined} />
      </Box>
      {selection && exporting && <CollectiveExportDialog {...selection} observations={data.observations}
        day={day} filters={filters} onClose={() => setExporting(false)} />}
    </>}
  </Stack>;
}

// Archived details receive just the explicitly authorised stay, never the active room list.
export function CollectiveDetail({ room, stay, observations, actor, direction, busy, save, historyFirst, focusId }:
  Selection & Pick<CollectiveData, "observations" | "actor" | "direction"> & Pick<Register, "busy" | "save"> &
  { historyFirst?: boolean; focusId?: string }) {
  const [showSummary, setShowSummary] = useState(!historyFirst);
  const data = { stays: [stay], observations, actor, direction, vacant: [], unverified: [] };
  return <Stack spacing={2} key={stay.id}>
    <Stack direction="row" useFlexGap sx={{ gap: 1, flexWrap: "wrap" }}>
      {historyFirst && <Button onClick={() => setShowSummary(!showSummary)} aria-expanded={showSummary}>
        {showSummary ? "Masquer la synthèse" : "Afficher la synthèse"}
      </Button>}
      <AddObservation data={data} room={room} stay={stay} save={save} busy={busy} />
    </Stack>
    <CollectiveView data={data} selection={{ room, stay }} save={save} busy={busy} historyOnly={!showSummary} focusId={focusId} />
  </Stack>;
}
