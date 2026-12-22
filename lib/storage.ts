import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { absenceDeleteSchema, originalRoomIssue, parseEntry, roomIssue, type Entry, type EntryChange, type WorkEvent } from "./rooms";
import { occupancyImportSchema } from "./occupancyImport";
import { today } from "./domain";
import { planOccupancyImport, validateWorkEntry, validateWorkPredecessor } from "./work";
import { commandOperation, hasCommandReceipt, isCommandReplay, stampCommandReceipt } from "./commandReceipt";
import { createdInspectionIssues, isRoomCondition, originalIssueInspection, prepareRoomInspection, validateInspectionInventory, validateRoomIssuePlan } from "./roomIssueMatching";
import { hasInspectionCreations, hasInspectionUpdates } from "./roomInspectionReceipt";
import { hasCollectedItemPhotoReceipt } from "./collectedItems";
import type { PhotoCollection } from "./photos";
import { ReadCache } from "./readCache";
import { inventoryReceipt, planInventory, publicInventoryItem, receptionLocation, type InventoryRecord } from "./inventory";
import { inventoryCommandSchema } from "./inventorySchema";
import { parisNow, type CollectiveRequest } from "./collective";
import { planCollective, type CollectiveActor, type RegisterResult, type RegisterRow } from "./collectiveRegister";
import {
  applyCommand,
  DomainError,
  issuePhotoIds,
  MAX_ISSUE_PHOTOS,
  type Command,
  type State,
  type Change,
  type Issue,
} from "./domain";

const directory = () =>
  process.env.LOCAL_DATA_DIR || path.join(process.cwd(), "data");

export const storageMode = () =>
  process.env.STORAGE_DRIVER === "sheets" ? "sheets" : "local";

const stateCache = new ReadCache<State>(15_000, 1);
const photoCache = new ReadCache<Buffer>(15 * 60_000, 32 * 1024 * 1024, (photo) => photo.length);

function googleScope() {
  return createHash("sha256")
    .update(JSON.stringify([process.env.GOOGLE_SCRIPT_URL, process.env.GOOGLE_API_TOKEN]))
    .digest("hex");
}

function localState(): State {
  try {
    return JSON.parse(
      readFileSync(path.join(directory(), "hotel.json"), "utf8")
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { issues: [], inspections: [] };
    throw error;
  }
}

export async function google<T>(payload: Record<string, unknown>, timeoutMs = 55_000): Promise<T> {
  const url = process.env.GOOGLE_SCRIPT_URL;
  const token = process.env.GOOGLE_API_TOKEN;
  
  if (!url || !token)
    throw new DomainError(
      "La connexion Google Sheets n’est pas configurée.",
      503
    );
    
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url))
    throw new DomainError("URL Google Apps Script invalide.", 503);
    
  const readOnly = ["list", "photo", "collectedItemPhoto", "listInventory", "laundryPushList", "laundryPushStatus"].includes(String(payload.action));
  const started = Date.now();
  
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    let result: { ok: boolean; data: T; error?: string; code?: number; reason?: string };
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, token }),
        cache: "no-store",
        redirect: "follow",
        // No modo leitura (fotos), aborta em 8s para evitar o timeout 503 da Vercel
        signal: AbortSignal.timeout(Math.max(1, Math.min(readOnly ? 8_000 : 55_000, timeoutMs - (Date.now() - started)))),
      });
      
      if (!response.ok) {
        await response.body?.cancel();
        // OTIMIZAÇÃO: Exponential backoff até 4 tentativas (attempt < 3) em caso de Rate Limit / Erros temporários
        if (readOnly && attempt < 3 && [429, 500, 502, 503, 504].includes(response.status) && Date.now() - started < timeoutMs - 1_000) {
          await new Promise((resolve) => setTimeout(resolve, 500 * Math.pow(2, attempt)));
          continue;
        }
        
        throw new DomainError(
          [401, 403, 404].includes(response.status)
            ? "Le déploiement Google est inaccessible. Vérifiez son URL et ses autorisations."
            : "Google est temporairement indisponible. Réessayez dans quelques instants.",
          503
        );
      }
      
      result = await response.json();
      if (!result || typeof result.ok !== "boolean") throw new SyntaxError("Invalid Google response");
      
    } catch (error) {
      if (error instanceof DomainError) throw error;
      const failure = error as Error & { cause?: { code?: string } };
      const elapsed = Date.now() - started;
      
      // OTIMIZAÇÃO: Exponential backoff também para falhas de rede do fetch
      if (readOnly && attempt < 3 && elapsed < timeoutMs - 1_000) {
        await new Promise((resolve) => setTimeout(resolve, 500 * Math.pow(2, attempt)));
        continue;
      }
      
      console.error("[hotel:google]", { action: payload.action, elapsed, name: failure.name, code: failure.cause?.code });
      throw new DomainError(
        error instanceof SyntaxError
          ? "Réponse Google invalide. Vérifiez le déploiement Apps Script."
          : "La connexion Google a échoué ou a mis trop de temps à répondre. Réessayez dans quelques instants.",
        error instanceof SyntaxError ? 502 : 503
      );
    }
    
    if (!result.ok && ["listInventory", "commitInventory", "commitInventoryV2", "commitInventoryV3"].includes(String(payload.action)) && result.error === "Action invalide.")
      throw new DomainError("Redéployez le fichier Google Apps Script pour activer l’inventaire.", 503);
    if (!result.ok && payload.action === "importOccupancy" && result.error === "Action invalide.")
      throw new DomainError("Redéployez le fichier Google Apps Script pour activer l’import des séjours.", 503);
    if (!result.ok && payload.action === "collectiveV1" && result.error === "Action invalide.")
      throw new DomainError("Redéployez le fichier Google Apps Script pour activer la vie collective.", 503);
    if (!result.ok && ["commitCollectedItemPhotos", "collectedItemPhoto"].includes(String(payload.action)) && result.error === "Action invalide.")
      throw new DomainError("Redéployez le fichier Google Apps Script pour activer les photos des objets récupérés.", 503);
    if (!result.ok && ["commitIssueV2", "commitIssueV3", "commitIssueV4", "commitRoomInspection", "commitRoomInspectionV2", "commitRoomInspectionV3", "commitRoomInspectionV4", "commitRoomInspectionV5", "commitRoomInspectionV6", "commitRoomInspectionV7", "commitWorkEvent", "commitWorkEventV2", "commitCafardFollowupV2", "commitCafardFollowupV3", "commitLaundryCycle", "commitLaundryCycleV2", "commitLaundryCycleV3"].includes(String(payload.action)) && result.error === "Action invalide.")
      throw new DomainError(["commitIssueV2", "commitIssueV3", "commitIssueV4"].includes(String(payload.action))
        ? "Mettez à jour et redéployez le fichier Google Apps Script avant d’enregistrer ce problème. Votre demande est conservée sur cet appareil."
        : "Mettez à jour et redéployez le fichier Google Apps Script avant de synchroniser ces modifications. Elles restent conservées sur cet appareil.", 503);
    if (!result.ok && payload.action === "recoverRoomIssueV1" && result.error === "Action invalide.")
      throw new DomainError("Redéployez le fichier Google Apps Script pour rétablir la fiche depuis son contrôle. Votre intervention est conservée.", 503);
    if (!result.ok)
      // A Google token failure is a server configuration error, not an expired hotel session.
      throw new DomainError(result.code === 401
        ? "L’accès du serveur à Google est refusé. Vérifiez la configuration de la connexion."
        : result.error || "Erreur Google Sheets.", result.code === 401 ? 503 : result.code || 502,
        result.code === 404 && result.reason === "issue_not_found" ? "issue_not_found" : undefined);
        
    return result.data;
  }
}

// Kept outside State: the general hotel endpoint and its persistent offline cache
// must never contain a behavioral observation, including after logout.
export async function collectiveOperation(command: CollectiveRequest, user: CollectiveActor) {
  const retentionDays = Number(process.env.COLLECTIVE_RETENTION_DAYS) || undefined;
  if (storageMode() === "sheets") {
    return google<RegisterResult>({action:"collectiveV1", command, user, retentionDays});
  }
  const file = path.join(directory(), "collective.json");
  let rows: RegisterRow[] = [];
  try { rows = JSON.parse(readFileSync(file, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const {workEvents = [], familyEvents = [], roomInspections = []} = localState();
  const plan = planCollective({workEvents, familyEvents, roomInspections}, rows, command, user, parisNow(),
    crypto.randomUUID(), retentionDays);
  if (plan.writes.length) {
    const updated = new Map(rows.map(row => [row.id, row]));
    for (const row of plan.writes) updated.set(row.id, row);
    mkdirSync(directory(), {recursive:true});
    const tmp = file + "." + crypto.randomUUID() + ".tmp";
    try {
      writeFileSync(tmp, JSON.stringify([...updated.values()]), {mode:0o600, flag:"wx"});
      renameSync(tmp, file);
    } finally { rmSync(tmp, {force:true}); }
  }
  return plan.result;
}

export async function readState({ fresh = false } = {}): Promise<State> {
  if (fresh) stateCache.clear();
  return storageMode() === "sheets"
    ? stateCache.get(googleScope(), () => google<State>({ action: "list" }))
    : localState();
}

function prepareCommand(state: State, command: Command) {
  if (command.type === "updateIssue" && command.status === "resolu" && command.commandId && command.version === 1 &&
      !state.issues.some(issue => issue.id === command.id)) {
    const source = originalIssueInspection(state.roomInspections || [], command.id);
    if (source) {
      const original = originalRoomIssue(source);
      if (original) {
        const change = applyCommand({ ...state, issues: [...state.issues, original] }, command);
        return { change, source };
      }
    }
  }
  return { change: applyCommand(state, command), source: undefined };
}

export async function execute(command: Command): Promise<State> {
  const operation = commandOperation(command);
  if (storageMode() === "sheets") {
    const state = await google<State & { maxIssuePhotos?: number }>({ action: "list" });
    if (isCommandReplay(state, command, operation)) return state;
    const { change, source } = prepareCommand(state, command);
    stampCommandReceipt(change, operation);
    stateCache.clear();
    try {
      if (change.collection === "issues") {
        const { photosData, ...recordChange } = change;
        if ((photosData?.length || 0) > 1 && state.maxIssuePhotos !== MAX_ISSUE_PHOTOS)
          throw new DomainError("La connexion Google doit être mise à jour par la direction pour enregistrer plusieurs photos.", 503);
        const receipt = await google<{ collection: "issues"; record: Issue }>({
          action: source ? "recoverRoomIssueV1" : "commitIssueV4",
          ...(source ? { recoveryInspection: source } : {}),
          ...recordChange,
          ...(operation ? { operation } : {}),
          ...(photosData?.length === 1 ? { photoData: photosData[0] } : { photosData }),
        });
        if (receipt?.collection !== "issues" || receipt.record?.id !== change.record.id ||
          !Number.isInteger(receipt.record.version) || receipt.record.version < change.record.version ||
          (operation ? !hasCommandReceipt(receipt.record, operation) : receipt.record.version !== change.record.version))
          throw new DomainError("La confirmation de l’enregistrement est incomplète. Réessayez la même demande pour vérifier son résultat.", 503);
        change.record = receipt.record;
      } else {
        const receipt = await google<{ id: string; version: number }>({ action: "commit", ...change });
        if (receipt?.id !== change.record.id || receipt.version !== change.record.version)
          throw new DomainError("La confirmation de la ronde est incomplète. Actualisez son état avant de poursuivre.", 503);
      }
    } finally {
      stateCache.clear();
    }
    // The commit receipt is the success boundary. A later refresh must never
    // turn an accepted save into an apparent failure or duplicate intervention.
    replace(state, change);
    return state;
  }
  
  // Synchronous read + replace keeps local writes serialized in one Node process.
  // Google uses optimistic versions plus a script lock for multiple instances.
  const state = localState();
  if (isCommandReplay(state, command, operation)) return state;
  const { change } = prepareCommand(state, command);
  stampCommandReceipt(change, operation);
  mkdirSync(directory(), { recursive: true });
  
  if (change.collection === "issues" && change.photosData?.length) {
    mkdirSync(path.join(directory(), "photos"), { recursive: true });
    change.record.photoIds = change.photosData.map((photo, index) => {
      const photoId = `${change.record.id}-${index}`;
      writeFileSync(
        path.join(directory(), "photos", photoId + ".jpg"),
        Buffer.from(photo.split(",")[1], "base64"),
        { mode: 0o600 }
      );
      return photoId;
    });
    change.record.photoId = change.record.photoIds[0];
  }
  
  replace(state, change);
  const temp = path.join(directory(), "hotel." + crypto.randomUUID() + ".tmp");
  writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
  renameSync(temp, path.join(directory(), "hotel.json"));
  return state;
}

function replace(state: State, change: Change) {
  if (change.collection === "issues")
    state.issues = [
      ...state.issues.filter((i) => i.id !== change.record.id),
      change.record,
    ];
  else
    state.inspections = [
      ...state.inspections.filter((i) => i.id !== change.record.id),
      change.record,
    ];
}

// OTIMIZAÇÃO: Fila (Semáforo) para evitar congestionamento no Google Drive ao ler múltiplas fotos
const photoQueue: (() => void)[] = [];
let activePhotos = 0;
const MAX_CONCURRENT_PHOTOS = 3; // O Google tolera bem 2 pedidos simultâneos sem rate limiting agressivo

async function acquirePhotoToken() {
  if (activePhotos < MAX_CONCURRENT_PHOTOS) {
    activePhotos++;
    return;
  }
  return new Promise<void>(resolve => photoQueue.push(resolve));
}

function releasePhotoToken() {
  activePhotos--;
  if (photoQueue.length > 0) {
    activePhotos++;
    const next = photoQueue.shift();
    if (next) next();
  }
}

export async function readPhoto(issueId: string, index = 0, collection: PhotoCollection = "issues"): Promise<Buffer> {
  if (!/^[\da-f-]{36}$/i.test(issueId) || !Number.isInteger(index) || index < 0 || index >= MAX_ISSUE_PHOTOS)
    throw new DomainError("Photo introuvable.", 404);
    
  if (storageMode() === "sheets") {
    // Apps Script checks that this index belongs to the issue. No extra list call.
    return photoCache.get(`${googleScope()}:${collection}:${issueId}:${index}`, async () => {
      // Controla a concorrência antes de fazer fetch ao Google
      await acquirePhotoToken(); 
      try {
        const action = collection === "collectedItems" ? "collectedItemPhoto" : "photo";
        const result = await google<{ base64: string }>({ action, issueId, index, collection });
        return Buffer.from(result.base64, "base64");
      } finally {
        releasePhotoToken(); // Liberta espaço para o pedido de outra foto
      }
    });
  }
  
  if (collection === "inventory") {
    if (index !== 0 || !localInventory().some(item => item.id === issueId))
      throw new DomainError("Photo introuvable.", 404);
    return readFileSync(path.join(directory(), "photos", "inventory-" + issueId + ".jpg"));
  }
  if (collection === "collectedItems") {
    const event = localState().workEvents?.find(event => event.id === issueId && event.kind === "collectedItem");
    const photoId = event?.photoIds?.[index];
    if (photoId !== `item-${issueId}-${index}`) throw new DomainError("Photo introuvable.", 404);
    return readFileSync(path.join(directory(), "photos", photoId + ".jpg"));
  }
  const issue = ((await readState())[collection] || []).find((i) => i.id === issueId);
  const photoId = issue && issuePhotoIds(issue)[index];
  
  if (!Number.isInteger(index) || index < 0 || !photoId)
    throw new DomainError("Photo introuvable.", 404);
  if (!/^(?:room-)?[\da-f-]{36}(?:-[0-2])?$/i.test(photoId))
    throw new DomainError("Photo invalide.");
    
  return readFileSync(path.join(directory(), "photos", photoId + ".jpg"));
}

function localInventory(): InventoryRecord[] {
  try { return JSON.parse(readFileSync(path.join(directory(), "inventory.json"), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function listInventory() {
  const records = storageMode() === "sheets"
    ? await google<InventoryRecord[]>({ action: "listInventory" })
    : localInventory();
  return records.map(publicInventoryItem);
}

export async function executeInventory(input: unknown) {
  const command = inventoryCommandSchema.parse(input);
  const hash = createHash("sha256").update(JSON.stringify(command)).digest("hex");
  if (storageMode() === "sheets") {
    const action = command.action === "setCommissionedOn" || (command.action === "create" && command.commissionedOn !== undefined)
      ? "commitInventoryV3" : command.notes || command.room === receptionLocation ? "commitInventoryV2" : "commitInventory";
    const record = await google<InventoryRecord>({ action, command, hash });
    const operationId = command.action === "create" ? command.id : command.operationId;
    if (record?.id !== command.id || !record.photoId || !Array.isArray(record.history) || inventoryReceipt(record, operationId)?.hash !== hash)
      throw new DomainError("Google n’a pas confirmé l’enregistrement. Réessayez la même demande.", 503);
    return publicInventoryItem(record);
  }
  // Synchronous critical section, matching the single-process local driver.
  const records = localInventory();
  const plan = planInventory(records, command, hash, new Date().toISOString());
  if ("error" in plan) throw new DomainError(plan.error, plan.code);
  if (plan.replay) return publicInventoryItem(plan.record);
  if (command.action === "create") {
    mkdirSync(path.join(directory(), "photos"), { recursive: true });
    plan.record.photoId = "inventory-" + command.id;
    writeFileSync(path.join(directory(), "photos", plan.record.photoId + ".jpg"),
      Buffer.from(command.photoData.split(",")[1], "base64"), { mode: 0o600 });
  }
  const next = [...records.filter(item => item.id !== command.id), plan.record];
  const temp = path.join(directory(), "inventory." + crypto.randomUUID() + ".tmp");
  writeFileSync(temp, JSON.stringify(next), { mode: 0o600 });
  renameSync(temp, path.join(directory(), "inventory.json"));
  return publicInventoryItem(plan.record);
}

// New entries are immutable and idempotent: a retry returns the original receipt.
// One Google request per save, with no full hotel download before or after it.
export async function executeEntry(input: Entry, legacy = false): Promise<EntryChange> {
  const entry = parseEntry(input, legacy);
  if (entry.type === "createRoomInspection" && entry.date > today())
    throw new DomainError("La date du contrôle ne peut pas être dans le futur.");
  if (entry.type === "createWorkEvent" && entry.kind === "cafardFollowup" &&
    [entry.date, entry.detectedOn, entry.treatedOn, entry.resolvedOn].some(date => date && date > today()))
    throw new DomainError("Les dates du suivi des cafards ne peuvent pas être dans le futur.");
  if (entry.type === "createWorkEvent" && entry.kind === "collectedItem" &&
    [entry.date, entry.collectedOn, entry.returnedOn].some(date => date && date > today()))
    throw new DomainError("Les dates des objets récupérés ne peuvent pas être dans le futur.");
  if (entry.type === "createWorkEvent" && entry.kind === "laundryCycle" &&
    [entry.occurredAt, entry.laundryStartedAt, entry.laundryCollectedAt].some(value => value && Date.parse(value) > Date.now() + 5 * 60_000))
    throw new DomainError("L’heure de cet appareil est dans le futur. Vérifiez son réglage avant de démarrer le suivi.");
    
  const submissionHash = createHash("sha256").update(JSON.stringify(entry)).digest("hex");
  const { photosData = [], ...fields } = entry.type === "createFamilyEvent" ? { ...entry, photosData: [] } : entry;
  
  const record = { ...fields, version: 1, updatedAt: new Date().toISOString(), submissionHash,
    ...(entry.type === "createRoomInspection" ? { photoIds: [], photoId: null } : {}) };
    
  const collection = entry.type === "createRoomInspection" ? "roomInspections" : entry.type === "createWorkEvent" ? "workEvents" : "familyEvents";
  const change = { collection, record } as EntryChange;
  
  if (change.collection === "roomInspections") change.issue = roomIssue(change.record);
  
  if (storageMode() === "sheets") {
    try {
      // Deployed V5 already checks explicit item IDs and versions under lock. Check
      // legacy or cross-key condition links here too while older deployments are in use.
      if (change.collection === "roomInspections" && change.record.schemaVersion !== 9 && change.record.issueLinks?.some(link =>
        isRoomCondition(link) && (!link.outcome || link.findingKey !== link.key))) {
        const state = await readState({ fresh: true });
        if (!state.roomInspections?.some(stored => stored.id === entry.id)) {
          const conflict = validateRoomIssuePlan(change.issue, change.record, state.issues);
          if (conflict) throw new DomainError(conflict, 409);
        }
      }
      const protectedPredecessor = change.collection === "workEvents" && change.record.expectedPreviousEventId !== undefined;
      const action = change.collection === "roomInspections" ? change.record.schemaVersion === 9 ? "commitRoomInspectionV7"
        : change.record.schemaVersion === 8 ? "commitRoomInspectionV6" : change.record.schemaVersion === 7 ? "commitRoomInspectionV5"
        : (change.record.schemaVersion || 1) >= 6 ? "commitRoomInspectionV4" : "commitRoomInspectionV3"
        : change.collection === "workEvents" ? photosData.length ? "commitCollectedItemPhotos"
          : change.record.kind === "laundryCycle" ? protectedPredecessor ? "commitLaundryCycleV3" : "commitLaundryCycleV2"
          : change.record.kind === "cafardFollowup" ? protectedPredecessor ? "commitCafardFollowupV3" : "commitCafardFollowupV2"
            : protectedPredecessor ? "commitWorkEventV2" : "commitWorkEvent" : "commitEntry";
      const receipt = await google<EntryChange>({ action, ...change, expectedVersion: 0, photosData });
      if (receipt?.collection !== collection || receipt.record?.id !== entry.id || receipt.record?.submissionHash !== submissionHash)
        throw new DomainError("Mettez à jour le déploiement Apps Script pour enregistrer ces données.", 503);
      if (entry.type === "createWorkEvent" && receipt.collection === "workEvents" && !hasCollectedItemPhotoReceipt(entry, receipt.record))
        throw new DomainError("Les photos de cet objet ne sont pas toutes confirmées. Réessayez le même envoi.", 503);
      if (change.collection === "roomInspections" && (receipt.collection !== "roomInspections" || receipt.record.issueSyncVersion !== 2))
        throw new DomainError("Mettez à jour le déploiement Apps Script pour éviter les anomalies en double.", 503);
      if (change.collection === "roomInspections" && receipt.collection === "roomInspections" &&
        (typeof receipt.record.createdIssue !== "boolean" || entry.type !== "createRoomInspection" ||
        !hasInspectionCreations(receipt.record, receipt.issue, receipt.createdIssues, entry) ||
        !hasInspectionUpdates(receipt.record, receipt.updatedIssues, change.record.issueLinks)))
        throw new DomainError("Le suivi des anomalies de ce contrôle n’est pas confirmé. Réessayez le même envoi.", 503);
      return receipt;
    } finally { stateCache.clear(); }
  }
  
  const state = localState();
  if (collection === "familyEvents" && state.deletedFamilyEventIds?.includes(entry.id))
    throw new DomainError("Cette absence a été supprimée.", 409);
    
  const existing = (state[collection] || []).find(item => item.id === entry.id);
  if (existing) {
    if (existing.submissionHash !== submissionHash) throw new DomainError("Ce numéro d’enregistrement existe avec un contenu différent.", 409);
    if (entry.type === "createRoomInspection" && "checks" in existing) {
      const updatedIssues = state.issues.filter(issue => existing.issueLinks?.some(link => link.outcome && link.issueId === issue.id));
      return { collection: "roomInspections", record: existing,
        ...(existing.schemaVersion === 9 ? { createdIssues: createdInspectionIssues(existing, state.issues) }
          : { issue: state.issues.find(i => i.id === existing.id) }),
        ...(updatedIssues.length ? { updatedIssues } : {}) };
    }
    return { collection, record: existing } as EntryChange;
  }
  
  if (entry.type === "createWorkEvent") {
    const error = validateWorkPredecessor(entry, state.workEvents || [], true) ||
      validateWorkEntry(entry, state.workEvents || [], state.familyEvents || [], state.deletedFamilyEventIds, state.roomInspections || []);
    if (error) throw new DomainError(error, 409);
  }
  if (change.collection === "roomInspections") {
    if (change.record.inventoryEquipment) {
      const error = validateInspectionInventory(change.record, localInventory());
      if (error) throw new DomainError(error, 409);
    }
    if (state.issues.some(issue => issue.id === entry.id))
      throw new DomainError("Le numéro du contrôle est déjà utilisé par une anomalie.", 409);
    try {
      const plan = prepareRoomInspection(change.issue, change.record, state.issues);
      if (plan.createdIssues) {
        delete change.issue;
        change.createdIssues = plan.createdIssues;
      } else change.issue = plan.issue;
      if (plan.updatedIssues.length) {
        change.updatedIssues = plan.updatedIssues;
        const updates = new Map(plan.updatedIssues.map(issue => [issue.id, issue]));
        state.issues = state.issues.map(issue => updates.get(issue.id) || issue);
      }
    } catch (error) {
      throw new DomainError(error instanceof Error ? error.message : "L’association des anomalies a échoué.", 409);
    }
  }
  mkdirSync(directory(), { recursive: true });
  
  if ((change.collection === "roomInspections" || change.collection === "workEvents") && photosData.length) {
    mkdirSync(path.join(directory(), "photos"), { recursive: true });
    change.record.photoIds = photosData.map((photo, index) => {
      const id = `${change.collection === "workEvents" ? "item" : "room"}-${record.id}-${index}`;
      writeFileSync(path.join(directory(), "photos", id + ".jpg"), Buffer.from(photo.split(",")[1], "base64"), { mode: 0o600 });
      return id;
    });
    if (change.collection === "roomInspections") change.record.photoId = change.record.photoIds[0];
  }
  
  if (change.collection === "roomInspections") {
    state.roomInspections = [...(state.roomInspections || []), change.record];
    for (const issue of change.createdIssues || (change.issue ? [change.issue] : [])) {
      issue.photoIds = change.record.photoIds;
      issue.photoId = change.record.photoId;
      state.issues.push(issue);
    }
  }
  else if (change.collection === "workEvents") state.workEvents = [...(state.workEvents || []), change.record];
  else state.familyEvents = [...(state.familyEvents || []), change.record];
  
  const temp = path.join(directory(), "hotel." + crypto.randomUUID() + ".tmp");
  writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
  renameSync(temp, path.join(directory(), "hotel.json"));
  
  return change;
}

export async function importOccupancy(input: unknown): Promise<{ records: WorkEvent[] }> {
  const command = occupancyImportSchema.parse(input);
  if (command.date > today())
    throw new DomainError("La date de début de la fiche de séjours ne peut pas être dans le futur.");
  const submissionHash = createHash("sha256").update(JSON.stringify(command)).digest("hex");
  const now = new Date().toISOString();
  const records: WorkEvent[] = command.rows.map(row => ({
    type: "createWorkEvent", kind: "roomAvailability", id: crypto.randomUUID(), targetId: row.room, room: row.room,
    date: command.date, occurredAt: now, actor: command.actor, notes: "", free: row.status !== "occupied",
    ...(row.roomType ? { roomType: row.roomType } : {}),
    ...(row.status === "occupied" ? { guestName: row.guestName, stayUntil: row.stayUntil } : { vacancyReason: row.status }),
    ...(row.linkedRooms ? { linkedRooms: row.linkedRooms } : {}),
    expectedPreviousEventId: row.expectedPreviousEventId, expectedRevision: 0,
    version: 1, updatedAt: now, occupancyImportId: command.id, submissionHash,
  }));
  if (storageMode() === "sheets") {
    try {
      const receipt = await google<{ records: WorkEvent[] }>({ action: "importOccupancy", records });
      if (!Array.isArray(receipt?.records) || receipt.records.length !== records.length ||
          records.some(expected => !receipt.records.some(actual => actual.room === expected.room &&
            actual.occupancyImportId === command.id && actual.submissionHash === submissionHash &&
            actual.roomType === expected.roomType && actual.free === expected.free && actual.vacancyReason === expected.vacancyReason &&
            actual.guestName === expected.guestName && actual.stayUntil === expected.stayUntil &&
            JSON.stringify(actual.linkedRooms) === JSON.stringify(expected.linkedRooms))))
        throw new DomainError("La confirmation de l’import est incomplète. Réessayez le même import.", 503);
      return receipt;
    } finally { stateCache.clear(); }
  }
  const state = localState();
  const plan = planOccupancyImport(records, state.workEvents || []);
  if ("error" in plan) throw new DomainError(plan.error, 409);
  if (!plan.replay) {
    state.workEvents = [...(state.workEvents || []), ...plan.records];
    mkdirSync(directory(), { recursive: true });
    const temp = path.join(directory(), "hotel." + crypto.randomUUID() + ".tmp");
    writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
    renameSync(temp, path.join(directory(), "hotel.json"));
  }
  return { records: plan.records };
}

export async function deleteAbsence(input: unknown): Promise<{ deleted: true; id: string }> {
  const { id, collection } = absenceDeleteSchema.parse(input);
  
  if (storageMode() === "sheets") {
    try {
      const receipt = await google<{ deleted: true; id: string }>({ action: "deleteEntry", collection, id });
      if (receipt?.deleted !== true || receipt.id !== id) throw new DomainError("Confirmation de suppression invalide.", 502);
      return receipt;
    } finally { stateCache.clear(); }
  }
  
  const state = localState();
  const record = state.familyEvents?.find(r => r.id === id);
  
  if (!record && state.deletedFamilyEventIds?.includes(id)) return { deleted: true, id };
  if (!record) throw new DomainError("Absence introuvable.", 404);
  if (record.kind !== "absence") throw new DomainError("Seules les absences peuvent être supprimées.", 400);
  
  state.familyEvents = state.familyEvents!.filter(r => r.id !== id);
  state.deletedFamilyEventIds = [...new Set([...(state.deletedFamilyEventIds || []), id])];
  
  mkdirSync(directory(), { recursive: true });
  const temp = path.join(directory(), "hotel." + crypto.randomUUID() + ".tmp");
  writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
  renameSync(temp, path.join(directory(), "hotel.json"));
  
  return { deleted: true, id };
}
