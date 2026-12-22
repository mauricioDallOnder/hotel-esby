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
import { collectiveSummary, weekStart, type CollectiveFilters, type CollectiveSummary } from "@/lib/collectiveSummary";
import { displayDate, today } from "@/lib/domain";
import { Filters, statuses } from "./CollectiveFields";
import { ObservationDialog } from "./ObservationDialog";
import { Timeline, type Register } from "./Timeline";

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
const indicators = {
  today: { label: "Observations aujourd’hui", icon: TodayRounded, color: "primary" },
  week: { label: "Observations cette semaine", icon: DateRangeRounded, color: "primary" },
  pending: { label: "Situations à suivre", ...statuses.pending },
  ongoing: { label: "Situations en cours", ...statuses.ongoing },
  resolved: { label: "Situations résolues", ...statuses.resolved },
} as const;

function HotelIndicators({ summary, filters, change, day }: {
  summary: CollectiveSummary; filters: CollectiveFilters; change: (value: CollectiveFilters) => void; day: string;
}) {
  function choose(key: Indicator) {
    if (key === "today") change({ ...filters, period: "today" });
    else if (key === "week") {
      // Keep the intersection when a custom selection covers only part of this week.
      if (filters.period === "custom" && filters.start) {
        const first = weekStart(day);
        change({ ...filters, start: first > filters.start ? first : filters.start });
      } else if (filters.period !== "today") change({ ...filters, period: "week" });
    } else change({ ...filters, status: key });
  }
  return <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(5, minmax(0, 1fr))" } }}>
    {(Object.keys(indicators) as Indicator[]).map(key => {
      const { icon: Icon, color, label } = indicators[key];
      return <Paper key={key} variant="outlined" sx={{ gridColumn: { xs: key === "resolved" ? "1 / -1" : undefined, md: "auto" } }}>
        <Button fullWidth onClick={() => choose(key)} color={color} disabled={!summary[key]}
          sx={{ height: "100%", flexDirection: "column", p: 1.5, alignItems: "flex-start", gap: 0.5, textAlign: "left", justifyContent: "flex-start" }}>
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

export function CollectiveView({ data, busy, save, selection, historyOnly }: Register & {
  selection?: Selection; historyOnly?: boolean;
}) {
  const [filters, setFilters] = useState<CollectiveFilters>({});
  const [exporting, setExporting] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  const day = today();
  const summary = useMemo(() => collectiveSummary(data.observations, filters, day, selection), [data.observations, filters, day, selection]);
  const invalid = filters.period === "custom" && (!filters.start || !filters.end || filters.start > filters.end || filters.end > day);
  const filtered = !!summary.filterLabels.length || !!filters.period && filters.period !== "arrival";
  return <Stack spacing={2}>
    <Filters stay={selection?.stay} filters={filters} change={setFilters} hasImprovements={data.observations.some(row =>
      (!selection || row.stayId === selection.stay.id) && row.categories.includes("improvement"))} />
    {invalid ? <Alert severity="warning">Vérifiez les deux dates. La période doit se terminer au plus tard aujourd’hui.</Alert> : <>
      {!selection && <HotelIndicators summary={summary} filters={filters} day={day} change={value => {
        setFilters(value);
        requestAnimationFrame(() => history.current?.scrollIntoView({ block: "start" }));
      }} />}
      {selection && !historyOnly && <Summary value={summary} room={selection.room} onExport={() => setExporting(true)} />}
      <Box ref={history}>
        {selection && historyOnly && !summary.total && <Typography>{summary.text}</Typography>}
        <Timeline key={JSON.stringify(filters)} data={data} busy={busy} save={save} overview={!selection} rows={summary.rows} filtered={filtered} />
      </Box>
      {selection && exporting && <CollectiveExportDialog {...selection} observations={data.observations}
        day={day} filters={filters} onClose={() => setExporting(false)} />}
    </>}
  </Stack>;
}

// Archived details receive just the explicitly authorised stay, never the active room list.
export function CollectiveDetail({ room, stay, observations, actor, direction, busy, save }:
  Selection & Pick<CollectiveData, "observations" | "actor" | "direction"> & Pick<Register, "busy" | "save">) {
  const data = { stays: [stay], observations, actor, direction, vacant: [], unverified: [] };
  return <Stack spacing={2} key={stay.id}>
    <AddObservation data={data} room={room} stay={stay} save={save} busy={busy} />
    <CollectiveView data={data} selection={{ room, stay }} save={save} busy={busy} />
  </Stack>;
}
