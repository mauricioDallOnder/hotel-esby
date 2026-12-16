"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Box, Button, IconButton, Tooltip, Typography } from "@mui/material";
import { HotelRounded, CheckCircleOutlined, CloudOffOutlined, LogoutRounded, MenuRounded, RefreshRounded, SyncOutlined, WarningAmberRounded } from "@mui/icons-material";
import { useAppContext } from "@/context/AppContext";
import { SyncStatus, useEntries } from "@/context/EntriesContext";
import { ThemeModeToggle } from "@/components/ThemeModeToggle";
import { roles } from "@/lib/roles";
import { syncSummary } from "@/lib/syncStatus";
import { QuickSearch } from "./QuickSearch";

export function Topbar({ drawerWidth, onMenuClick }: { drawerWidth: number; onMenuClick: () => void }) {
  const { mode, error, saveError, clearSaveError, refresh, busy, logout, role, cachedAt } = useAppContext();
  const { pending, ready, online, working, storageError, retry } = useEntries();
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [actionError, setActionError] = useState("");
  const summary = syncSummary({ ready, online, working, pending, storageError, saving: busy, saveError, stale: !!cachedAt || !!error, refreshing });
  const disabled = busy || refreshing || loggingOut;

  async function runAction(action: "refresh" | "logout") {
    const setWorking = action === "refresh" ? setRefreshing : setLoggingOut;
    setWorking(true);
    setActionError("");
    try { await (action === "refresh" ? refresh() : logout()); }
    catch (e) { setActionError(e instanceof Error ? e.message : "Action impossible. Réessayez."); }
    finally { setWorking(false); }
  }


  const StatusIcon = summary.color === "error" ? WarningAmberRounded : !online ? CloudOffOutlined
    : summary.color === "success" ? CheckCircleOutlined : summary.color === "warning" ? WarningAmberRounded : SyncOutlined;
  const refreshLabel = refreshing ? "Actualisation…" : "Actualiser";
  const storage = mode === "sheets" ? "Google Sheets" : "Stockage local";
  return (
    <Box component="section" aria-label="État des enregistrements">
      <Box component="header" role="banner" sx={theme => ({
        bgcolor: "background.paper", borderBottom: "1px solid", borderColor: "divider", display: "flex",
        alignItems: "center", height: 64, gap: { xs: 0, sm: 0.75, lg: 1.25 }, pl: { xs: 0.5, sm: 2, lg: 4 }, pr: { xs: 0.5, sm: 2, lg: 3 },
        position: "fixed", left: { xs: 0, md: drawerWidth }, right: 0, top: 0, zIndex: theme.zIndex.appBar,
      })}>
        <IconButton onClick={onMenuClick} aria-label="Ouvrir le menu" sx={{ display: { md: "none" } }}><MenuRounded /></IconButton>
        <QuickSearch />
        <Button component={Link} href="/checklist" startIcon={<HotelRounded />} sx={{ display: { xs: "none", lg: "inline-flex" } }}>
          Chambres
        </Button>
        <Box sx={{ flexGrow: 1, minWidth: 0, display: "flex", alignItems: "center", justifyContent: { xs: "center", sm: "end" }, gap: { xs: 0.5, sm: 1 } }}>
          <Box sx={{ minWidth: 0 }}>
            <Box role="status" aria-live="polite" aria-atomic="true" title={summary.detail} sx={{ display: "flex", alignItems: "center", gap: 0.75,
              fontSize: { xs: 11.5, sm: 13 }, fontWeight: 600, color: summary.color === "default" ? "text.secondary" : summary.color + ".main",
              lineHeight: 1.25, overflowWrap: "anywhere", maxHeight: 58, overflowY: "auto" }}>
              <StatusIcon sx={{ display: { xs: "none", sm: "block" }, fontSize: 17 }} />
              {summary.label}
            </Box>
            <Typography color="text.secondary" sx={{ display: { xs: "none", sm: "block" }, fontSize: 12, ml: "23px" }}>
              {roles[role]} · {storage}
            </Typography>
          </Box>
        </Box>
        <Tooltip title={refreshLabel}><span>
          <IconButton disabled={disabled || !online} onClick={() => void runAction("refresh")} aria-label={refreshLabel}><RefreshRounded fontSize="small" /></IconButton>
        </span></Tooltip>
        <ThemeModeToggle />
        <Tooltip title="Déconnexion"><span>
          <IconButton disabled={disabled} onClick={() => void runAction("logout")} aria-label="Déconnexion"><LogoutRounded fontSize="small" /></IconButton>
        </span></Tooltip>
      </Box>
      <Box sx={{ height: 64 }} />
      <Box sx={{ px: { xs: 2, sm: 3, lg: 4 }, "&:not(:empty)": { mt: 1.5 } }}>
        {summary.color !== "success" && <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <Typography variant="body2" color="text.secondary">{summary.detail}</Typography>
          {pending.length > 0 && <Button size="small" disabled={working || !online || !ready} onClick={retry}>Réessayer l’envoi</Button>}
        </Box>}
        <SyncStatus />
        {cachedAt && <Alert severity="warning" sx={{ mt: 1.5 }}>Copie enregistrée sur cet appareil le {new Date(cachedAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}. Les données peuvent avoir changé. Actualisez dès que la connexion le permet.{error ? ` ${error}` : ""}</Alert>}
        {!cachedAt && error && <Alert severity="warning" sx={{ mt: 1.5 }}>Actualisation impossible. Les données déjà chargées restent affichées. {error}</Alert>}
        {saveError && <Alert severity="error" onClose={clearSaveError} closeText="Masquer ce message" sx={{ mt: 1.5 }}>Dernier enregistrement non confirmé : {saveError}</Alert>}
        {actionError && <Alert severity="error" sx={{ mt: 1.5 }}>{actionError}</Alert>}
      </Box>
    </Box>
  );
}
