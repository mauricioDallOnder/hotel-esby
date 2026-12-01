export const inventoryKindLabels = { microwave: "Micro-ondes", fridge: "Réfrigérateur" } as const;
export type InventoryKind = keyof typeof inventoryKindLabels;

export const receptionLocation = "reception";
export const inventoryNotesLimit = 1000;

export function inventoryLocationLabel(room: string | null): string {
  if (room === receptionLocation) return "Réception";
  return room ? `Chambre ${room}` : "Réserve";
}

type Placement = { at: string; room: string | null; actor: string; notes?: string };
export type InventoryItem = {
  id: string;
  number: string;
  kind: InventoryKind;
  commissionedOn?: string | null;
  room: string | null;
  version: number;
  history: Placement[];
};
type Receipt = { operationId: string; hash: string };
export type InventoryRecord = Omit<InventoryItem, "history"> & {
  photoId: string;
  history: (Placement & Receipt)[];
  commissioningChanges?: (Receipt & { at: string; actor: string; version: number; commissionedOn: string | null })[];
};
type Destination = Pick<Placement, "room" | "actor" | "notes"> & { id: string };
export type InventoryCommand =
  | (Destination & { action: "create"; kind: InventoryKind; photoData: string; commissionedOn?: string | null })
  | (Destination & { action: "move"; operationId: string; expectedVersion: number })
  | { action: "setCommissionedOn"; id: string; operationId: string; expectedVersion: number; actor: string; commissionedOn: string | null };

type Plan = { record: InventoryRecord; replay: boolean } | { error: string; code: number };

export function inventoryReceipt(record: InventoryRecord, operationId: string) {
  return record.history.find(event => event.operationId === operationId)
    ?? record.commissioningChanges?.find(change => change.operationId === operationId);
}

const parisDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });
function validCommissioningDate(value: unknown, at: string) {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value <= parisDay.format(new Date(at));
}

// Called inside the same critical section as the write, by Node and Apps Script.
export function planInventory(records: InventoryRecord[], command: InventoryCommand, hash: string, at: string): Plan {
  const current = records.find(item => item.id === command.id);
  const operationId = command.action === "create" ? command.id : command.operationId;
  const accepted = current && inventoryReceipt(current, operationId);
  if (current && accepted) {
    return accepted.hash === hash ? { record: current, replay: true }
      : { error: "Cette demande a déjà été enregistrée avec un contenu différent.", code: 409 };
  }
  if ((command.action === "setCommissionedOn" || (command.action === "create" && command.commissionedOn !== undefined)) &&
      !validCommissioningDate(command.commissionedOn, at)) {
    return { error: "Indiquez une date de mise en service valide, au plus tard aujourd’hui.", code: 400 };
  }
  const event = { at, actor: command.actor, operationId, hash,
    ...("notes" in command && command.notes && { notes: command.notes }) };
  if (command.action === "create") {
    if (current) return { error: "Cet équipement existe déjà.", code: 409 };
    const sequence = records.reduce((max, item) => Math.max(max, Number(item.number.slice(4))), 0) + 1;
    const number = "INV-" + String(sequence).padStart(4, "0");
    return { replay: false, record: { id: command.id, number, kind: command.kind, room: command.room,
      ...(command.commissionedOn !== undefined && { commissionedOn: command.commissionedOn }),
      version: 1, photoId: "", history: [{ ...event, room: command.room }] } };
  }
  if (!current) return { error: "Équipement introuvable.", code: 404 };
  if (current.version !== command.expectedVersion) return { error: "Cet équipement a été modifié. Actualisez sa fiche.", code: 409 };
  const version = current.version + 1;
  if (command.action === "setCommissionedOn") {
    const change = { ...event, version, commissionedOn: command.commissionedOn };
    return { replay: false, record: { ...current, version, commissionedOn: change.commissionedOn,
      commissioningChanges: [...(current.commissioningChanges || []), change] } };
  }
  if (current.room === command.room) return { error: "Cet équipement se trouve déjà à cet emplacement.", code: 409 };
  return { replay: false, record: { ...current, room: command.room, version, history: [...current.history, { ...event, room: command.room }] } };
}

export function publicInventoryItem(record: InventoryRecord): InventoryItem {
  return { id: record.id, number: record.number, kind: record.kind, room: record.room, version: record.version,
    ...(record.commissionedOn !== undefined && { commissionedOn: record.commissionedOn }),
    history: record.history.map(({ at, room, actor, notes }) => ({ at, room, actor, ...(notes && { notes }) })) };
}
