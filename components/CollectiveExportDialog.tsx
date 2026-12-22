"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, FormControlLabel, FormLabel,
  Radio, RadioGroup, Stack, TextField, Typography,
} from "@mui/material";
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import IosShareRounded from "@mui/icons-material/IosShareRounded";
import VisibilityOutlined from "@mui/icons-material/VisibilityOutlined";
import { parisNow, type CollectiveStay, type Observation } from "@/lib/collective";
import { periodLabels, type CollectiveFilters, type CollectivePeriod } from "@/lib/collectiveSummary";
import type { CollectiveContent } from "@/lib/collectivePdf";
import { today } from "@/lib/domain";
import { authorizeCollectiveExport } from "@/lib/useCollective";

type Props = {
  stay: CollectiveStay;
  room: string;
  observations: readonly Observation[];
  filters?: CollectiveFilters;
  day?: string;
  onClose: () => void;
};

const contents = {
  summary: "Synthèse uniquement", complete: "Synthèse et historique complet", history: "Historique uniquement",
} as const;
const periods: CollectivePeriod[] = ["arrival", "today", "week", "7", "30", "90", "custom"];

export function CollectiveExportDialog({ stay, room, observations, filters, day = today(), onClose }: Props) {
  const [period, setPeriod] = useState<CollectivePeriod>(filters?.period ?? "arrival");
  const [start, setStart] = useState(filters?.period === "custom" ? filters.start || "" : stay.from.slice(0, 10));
  const [end, setEnd] = useState(filters?.period === "custom" ? filters.end || "" : day);
  const [content, setContent] = useState<CollectiveContent>("complete");
  const invalid = period === "custom" && (!start || !end || start > end || end > day);
  const source = useMemo(() => ({
    stay, room, day, observations: observations.filter(row => row.stayId === stay.id),
  }), [stay, room, day, observations]);
  const request = useMemo(() => ({ ...source, content, filters: { ...filters, period, start, end } }),
    [source, content, filters, period, start, end]);
  const [prepared, setPrepared] = useState<{ request: typeof request; file: File; url: string; share: boolean }>();
  const previous = useRef<{ key: string; file: File } | null>(null);
  const [failed, setFailed] = useState<typeof request>();
  const [shareError, setShareError] = useState(false);
  const report = prepared?.request === request ? prepared : undefined;

  useEffect(() => {
    if (invalid) return;
    let cancelled = false;
    let url = "";
    // Prepare the same file for preview, download and sharing. Safari needs a direct gesture for share().
    async function prepare() {
      const [pdf] = await Promise.all([
        import("@/lib/collectivePdf"),
        authorizeCollectiveExport(request.stay.id, request.observations),
      ]);
      if (cancelled) return;
      // Returning from the preview refreshes the register. Keep the exact bytes for an unchanged selection.
      const { observations, ...selection } = request;
      const key = JSON.stringify([selection, observations.map(row => [row.id, row.version])]);
      if (previous.current?.key !== key) {
        const generatedAt = parisNow();
        const doc = pdf.buildCollectivePdf({ ...request, generatedAt });
        const file = new File([doc.output("blob")], pdf.collectiveFilename(request.room, generatedAt), { type: "application/pdf" });
        previous.current = { key, file };
      }
      const { file } = previous.current;
      url = URL.createObjectURL(file);
      const share = typeof navigator.share === "function" && !!navigator.canShare?.({ files: [file] });
      setPrepared({ request, file, url, share });
      setShareError(false);
    }
    const timer = window.setTimeout(() => {
      prepare().catch(() => { if (!cancelled) setFailed(request); });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [invalid, request]);

  async function shareFile() {
    if (!report?.share) return;
    try {
      await navigator.share({ files: [report.file] });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setShareError(true);
    }
  }

  return <Dialog open fullWidth maxWidth="sm" onClose={onClose} aria-labelledby="collective-export-title"
    sx={{ "& .MuiDialog-paper": { m: { xs: 1.5, sm: 4 }, width: { xs: "calc(100% - 24px)", sm: "100%" } } }}>
    <DialogTitle id="collective-export-title">Exporter en PDF · Chambre {room}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        <TextField select label="Période" value={period} slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
          onChange={event => setPeriod(event.target.value as CollectivePeriod)}>
          {periods.map(value => <option key={value} value={value}>{periodLabels[value]}</option>)}
        </TextField>
        {period === "custom" && <Stack spacing={1.5} direction={{ xs: "column", sm: "row" }}>
          <TextField type="date" fullWidth label="Du" value={start} onChange={event => setStart(event.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: end || day } }} />
          <TextField type="date" fullWidth label="Au" value={end} onChange={event => setEnd(event.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: start, max: day } }} />
        </Stack>}
        <FormControl>
          <FormLabel id="collective-content">Contenu du rapport</FormLabel>
          <RadioGroup aria-labelledby="collective-content" value={content}
            onChange={event => setContent(event.target.value as CollectiveContent)}>
            {Object.entries(contents).map(([key, value]) => <FormControlLabel key={key} value={key} control={<Radio />} label={value} />)}
          </RadioGroup>
        </FormControl>
        <Typography variant="body2" color="text.secondary">
          Document confidentiel – Usage interne. Les autres filtres de la fiche sont conservés.
        </Typography>
        {invalid ? <Alert severity="warning">Vérifiez les dates de la période. La fin ne peut pas dépasser aujourd’hui.</Alert>
          : failed === request ? <Alert severity="error">Export indisponible. Actualisez la fiche et vérifiez votre accès.</Alert>
          : !report ? <Typography role="status" variant="body2">Préparation du PDF…</Typography>
          : shareError && <Alert severity="warning">Partage indisponible. Téléchargez le PDF pour le partager manuellement.</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions disableSpacing sx={{ p: 2, gap: 1, flexWrap: "wrap", flexDirection: { xs: "column-reverse", sm: "row" }, alignItems: "stretch" }}>
      <Button onClick={onClose}>Annuler</Button>
      <Button component="a" variant="outlined" startIcon={<VisibilityOutlined />} disabled={!report}
        href={report?.url} target="_blank" rel="noopener noreferrer">Aperçu</Button>
      <Button component="a" variant={report?.share ? "outlined" : "contained"} startIcon={<DownloadRounded />}
        disabled={!report} href={report?.url} download={report?.file.name}>Télécharger le PDF</Button>
      {report?.share && <Button variant="contained" startIcon={<IosShareRounded />} onClick={shareFile}>Partager le PDF</Button>}
    </DialogActions>
  </Dialog>;
}
