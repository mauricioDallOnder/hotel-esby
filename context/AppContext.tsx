"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { Command, Issue, State } from "@/lib/domain";
import { mergeHotel, mergeHotelRead } from "@/lib/mergeHotel";
import { deviceStore } from "@/lib/deviceStore";
import { EntriesProvider } from "./EntriesContext";
import { LaundryNotificationsProvider } from "./LaundryNotificationsContext";
import type { EntryChange, WorkEvent } from "@/lib/rooms";
import type { OccupancyImport } from "@/lib/occupancyImport";
import { roles, type Role } from "@/lib/roles";
import { ThemeModeToggle } from "@/components/ThemeModeToggle";

type Data = State & { mode: "local" | "sheets" };
type Context = Data & {
  hotelName: string;
  role: Role;
  authenticated: boolean;
  busy: boolean;
  error: string;
  saveError: string;
  clearSaveError: () => void;
  cachedAt: string;
  request: (url: string, options?: RequestInit) => Promise<unknown>;
  refresh: (fresh?: boolean) => Promise<void>;
  readRecoveryState: () => Promise<State>;
  verifyIssue: (id: string) => Promise<Issue | undefined>;
  importOccupancy: (batch: OccupancyImport) => Promise<void>;
  mutate: (command: Command) => Promise<Data>;
  logout: () => Promise<void>;
};

const AppContext = createContext<Context | null>(null);

export function useAppContext() {
  const value = useContext(AppContext);
  if (!value) throw new Error("AppProvider manquant");
  return value;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<Data>({
    issues: [],
    inspections: [],
    mode: "local",
  });
  const [session, setSession] = useState<{
    authenticated: boolean;
    configured: boolean;
    hotelName: string;
    role: Role | null;
    availableRoles: Role[];
  } | null>(null);
  
  const [loaded, setLoaded] = useState(false);
  const [cachedAt, setCachedAt] = useState("");
  const hasLoaded = useRef(false);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [loginRole, setLoginRole] = useState<Role>("employe");
  const inFlight = useRef(false);
  const saving = useRef(false);
  const visibleIssues = useRef(data.issues);
  useLayoutEffect(() => { visibleIssues.current = data.issues; }, [data.issues]);

  const request = useCallback(async (url: string, options?: RequestInit) => {
    let response: Response;
    try {
      response = await fetch(url, { ...options, cache: "no-store", signal: options?.signal || AbortSignal.timeout(65_000) });
    } catch {
      throw new Error("Connexion interrompue. Vérifiez votre réseau puis réessayez.");
    }
    if (response.status === 401)
      setSession((s) => (s ? { ...s, authenticated: false } : s));
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Le serveur n’a pas pu répondre. Réessayez dans quelques instants.");
    }
    if (!response.ok) throw Object.assign(new Error(result.error || "Erreur de connexion."), { status: response.status, reason: result.reason });
    return result;
  }, []);

  const refresh = useCallback(async (fresh = true) => {
    if (inFlight.current) return;
    inFlight.current = true;
    
    // Background refreshes keep the current screen interactive.
    const firstRead = !hasLoaded.current;
    if (firstRead) {
      setBusy(true);
    }

    try {
      if (firstRead) {
        try {
          const snapshot = await deviceStore<{ data: Data; at: string } | undefined>("get", "snapshot");
          if (snapshot?.data && Array.isArray(snapshot.data.issues) && Array.isArray(snapshot.data.inspections)) {
            setData(snapshot.data); 
            setCachedAt(snapshot.at); 
            setLoaded(true); 
            hasLoaded.current = true;
            if (!saving.current) setBusy(false);
          }
        } catch { /* A cache failure must not prevent a live read. */ }
      }
      
      const before = visibleIssues.current;
      // On startup, confirm the local snapshot against the source before planning
      // visits. A server instance can still cache a read from before a recent save.
      const result: Data = await request(fresh || firstRead ? "/api/hotel?fresh=1" : "/api/hotel");
      setData(current => mergeHotelRead(current, result, before));
      setLoaded(true);
      hasLoaded.current = true;
      setCachedAt("");
      setError("");
    } catch (e) {
      // Keep the current records visible, but never present a failed refresh as up to date.
      setError(e instanceof Error ? e.message : "Connexion impossible.");
    } finally {
      inFlight.current = false;
      if (!saving.current) setBusy(false);
    }
  }, [request]);

  // Retry a cached snapshot without blocking the room being inspected.
  useEffect(() => {
    if (!loaded || !cachedAt || !session?.authenticated) return;
    
    const interval = window.setInterval(() => {
      if (navigator.onLine && !inFlight.current) {
        void refresh(false); 
      }
    }, 20_000);
    
    return () => window.clearInterval(interval);
  }, [loaded, cachedAt, session?.authenticated, refresh]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    // Keep the session deadline without requiring the newer AbortSignal.any API.
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    fetch("/api/session", { cache: "no-store", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Session inaccessible.");
        return response.json();
      })
      .then(async (result) => {
        if (cancelled) return;
        setSession(result);
        if (result.availableRoles?.length)
          setLoginRole(result.authenticated && result.role ? result.role : result.availableRoles.includes("employe") ? "employe" : result.availableRoles[0]);
        if (result.authenticated) await refresh(false);
      })
      .catch(() => {
        if (!cancelled) setError("Serveur inaccessible. Rechargez la page.");
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [request, refresh]);

  useEffect(() => {
    if (!loaded || cachedAt || !session?.authenticated) return;
    // Records only; photo bytes are downloaded on demand and never included here.
    void deviceStore("put", "snapshot", { data, at: new Date().toISOString() }).catch(() => {});
  }, [data, loaded, cachedAt, session?.authenticated]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, role: loginRole }),
      });
      setPassword("");
      setSaveError("");
      setSession(await request("/api/session"));
      await refresh(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function mutate(command: Command): Promise<Data> {
    if (saving.current)
      throw new Error("Un enregistrement est déjà en cours.");
    saving.current = true;
    setBusy(true);
    setSaveError("");
    try {
      const before = visibleIssues.current;
      const result: Data = await request("/api/hotel", {
        method: command.type === "updateIssue" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(command),
      });
      setData(current => mergeHotelRead(current, result, before, undefined, command.type === "saveInspection" ? undefined : command.id));
      return result;
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Enregistrement non confirmé.");
      throw e;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const mergeEntry = useCallback((change: EntryChange) => {
    setData(current => mergeHotel(current, change.collection === "workEvents"
      ? { ...current, workEvents: [change.record] }
      : change.collection === "familyEvents"
      ? { ...current, familyEvents: [change.record] }
      : { ...current, roomInspections: [change.record], issues: [...(change.updatedIssues || []), ...(change.createdIssues || []), ...(change.issue ? [change.issue] : [])] }));
  }, []);

  const importOccupancy = useCallback(async (batch: OccupancyImport) => {
    const result = await request("/api/occupancy/import", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch),
    });
    const records: WorkEvent[] = result.records;
    const expected = new Set(batch.rows.map(row => row.room));
    if (!Array.isArray(records) || records.length !== expected.size ||
        records.some(event => event.kind !== "roomAvailability" || event.occupancyImportId !== batch.id || !event.room || !expected.delete(event.room)))
      throw new Error("Confirmation de l’import incomplète. Réessayez pour vérifier la même opération.");
    setData(current => mergeHotel(current, { ...current, workEvents: records }));
  }, [request]);

  // Recovery needs a successful live read, never the last cached snapshot or a
  // refresh that swallowed its error. Merge it for the machine cards as well.
  const readRecoveryState = useCallback(async (verifiedId?: string): Promise<State> => {
    const before = visibleIssues.current;
    const result: Data = await request("/api/hotel?fresh=1");
    if (!result || (result.mode !== "sheets" && result.mode !== "local") ||
      !Array.isArray(result.issues) || !Array.isArray(result.inspections) ||
      result.workEvents !== undefined && !Array.isArray(result.workEvents) ||
      result.roomInspections !== undefined && !Array.isArray(result.roomInspections) ||
      result.familyEvents !== undefined && !Array.isArray(result.familyEvents))
      throw new Error("L’état actuel n’a pas pu être vérifié. La demande est conservée.");
    setData(current => mergeHotelRead(current, result, before, verifiedId));
    setCachedAt("");
    setError("");
    return result;
  }, [request]);

  const verifyIssue = useCallback(async (id: string) => {
    const previous = visibleIssues.current.find(issue => issue.id === id);
    const live = await readRecoveryState(id);
    const current = visibleIssues.current.find(issue => issue.id === id);
    const found = live.issues.find(issue => issue.id === id);
    setSaveError(message => message === "Anomalie introuvable." ? "" : message);
    if (current !== previous && (!current || !found || current.version >= found.version)) return current;
    return found;
  }, [readRecoveryState]);

  const deleteAbsence = useCallback(async (id: string) => {
    const receipt = await request("/api/entries", {
      method: "DELETE", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ collection: "familyEvents", id }),
    });
    if (receipt.deleted !== true || receipt.id !== id) throw new Error("Confirmation de suppression invalide.");
    setData(current => ({ ...current,
      familyEvents: (current.familyEvents || []).filter(r => r.id !== id),
      deletedFamilyEventIds: [...new Set([...(current.deletedFamilyEventIds || []), id])],
    }));
  }, [request]);

  async function logout() {
    await request("/api/session", { method: "DELETE" });
    setLoaded(false);
    hasLoaded.current = false;
    setCachedAt("");
    setError("");
    setSaveError("");
    setData({ issues: [], inspections: [], mode: "local" });
    setSession(await request("/api/session"));
  }

  if (!session || (session.authenticated && !loaded))
    return (
      <Box sx={{ p: 5, textAlign: "center" }}>
        {error ? (
          <Alert
            severity="error"
            action={
              <Button disabled={busy} onClick={() => session?.authenticated ? void refresh() : window.location.reload()}>
                Réessayer
              </Button>
            }
          >
            {error}
          </Alert>
        ) : (
          <>
            <CircularProgress />
            <Typography sx={{ mt: 2 }}>Chargement de votre espace…</Typography>
          </>
        )}
      </Box>
    );

  const loginForm = (
          <Stack component="form" onSubmit={login} spacing={2.5}>
            <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
              <Typography sx={{ fontWeight: 700, color: "primary.main" }}>Hôtel Contrôle</Typography>
              <ThemeModeToggle />
            </Stack>
            <Box>
              <Typography variant="h4" component={loaded ? "h2" : "h1"} id="session-signin-title">{loaded ? "Reconnectez-vous" : "Bienvenue"}</Typography>
              <Typography color="text.secondary" sx={{ mt: 0.75 }}>
                {loaded ? "Votre session a expiré. Votre saisie reste ouverte. Reconnectez-vous pour continuer." : "Choisissez votre profil pour accéder à l’espace de l’hôtel."}
              </Typography>
            </Box>
            {error && <Alert severity="error">{error}</Alert>}
            {!session.configured ? (
              <Alert severity="info">
                Les accès ne sont pas encore configurés. Contactez la direction.
              </Alert>
            ) : (
              <>
                <TextField
                  select
                  label="Profil"
                  value={loginRole}
                  disabled={busy}
                  onChange={(e) => {
                    setLoginRole(e.target.value as Role);
                    setPassword("");
                    setError("");
                  }}
                >
                  {Object.entries(roles).map(([value, label]) => (
                    <MenuItem key={value} value={value} disabled={!session.availableRoles.includes(value as Role)}>
                      {label}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  required
                  type="password"
                  label={`Mot de passe · ${roles[loginRole]}`}
                  autoComplete="current-password"
                  value={password}
                  disabled={busy}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <Button disabled={busy} type="submit" variant="contained">
                  Se connecter
                </Button>
              </>
            )}
          </Stack>
  );

  if (!session.authenticated && !loaded)
    return (
      <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", p: 2 }}>
        <Paper variant="outlined" sx={{ overflow: "hidden", width: "100%", maxWidth: 440 }}>
          <Box aria-hidden sx={{ height: { xs: 112, sm: 148 }, bgcolor: "#164d42", backgroundImage: "url(/hotel-cour.svg)", backgroundPosition: "center bottom", backgroundRepeat: "no-repeat", backgroundSize: "contain" }} />
          <Box sx={{ px: { xs: 2.5, sm: 4 }, pt: 1.5, pb: { xs: 2.5, sm: 4 } }}>{loginForm}</Box>
        </Paper>
      </Box>
    );

  return (
    <AppContext.Provider
      value={{
        ...data,
        hotelName: session.hotelName,
        role: session.role!,
        authenticated: session.authenticated,
        busy,
        error,
        saveError,
        clearSaveError: () => setSaveError(""),
        cachedAt,
        request,
        refresh,
        readRecoveryState,
        verifyIssue,
        importOccupancy,
        mutate,
        logout,
      }}
    >
      <EntriesProvider onSaved={mergeEntry} onDelete={deleteAbsence} readRecoveryState={readRecoveryState} authenticated={session.authenticated}>
        <LaundryNotificationsProvider>{children}</LaundryNotificationsProvider>
      </EntriesProvider>
      <Dialog open={!session.authenticated} fullWidth maxWidth="xs" aria-labelledby="session-signin-title">
        <DialogContent sx={{ p: 3 }}>{loginForm}</DialogContent>
      </Dialog>
    </AppContext.Provider>
  );
}
