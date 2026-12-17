// Pure functions shared by the browser, local storage and the generated Apps Script bundle.
import type { Issue } from "./domain";
import type { RoomEntry, RoomInspection, RoomIssueAssociation, RoomIssueLink } from "./rooms";
import type { InventoryItem } from "./inventory";
import { getProblemPreset, problemPresets, type ProblemType } from "./problemPresets";
import { aggregateFindingStatus, issueFindingStates, issueFindingStatus, issueMatchingSnapshot } from "./issueFindings";

export function normalizeIssueText(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\b(?:chaffauge|cheffauge)\b/g, "chauffage")
    .replace(/\babbatant\b/g, "abattant")
    .replace(/\bbutton\b/g, "bouton")
    .replace(/\bfrigobar\b/g, "minibar");
}

export function issueRoom(issue: Pick<Issue, "location" | "room">): string | undefined {
  if (issue.room) return issue.room;
  const location = normalizeIssueText(issue.location || "");
  if (/^\d{3}$/.test(location)) return location;
  const matches = [...location.matchAll(/\b(?:chambre|ch)\s*(?:n(?:o|umero)?\s*)?(\d{3})\b/g)];
  return matches.length === 1 && (location.match(/\d{3,}/g) || []).length === 1 ? matches[0][1] : undefined;
}

export function openRoomIssues(issues: readonly Issue[], room: string) {
  return issues.filter(issue => issue.status !== "resolu" && issueRoom(issue) === room);
}

const keywords: Record<string, RegExp> = {
  electrical_socket: /\bprises?\b/,
  heater: /\b(chauffage\w*|radiateur\w*)\b/,
  toilet_seat: /\babattants?\b/,
  toilet_flush: /\b(chasse(?: d eau)?|bouton\w* (?:du |de la |de )?(?:toilette\w*|wc))\b/,
  drain: /\b(evacuation\w*|canalisation\w*|siphon\w*|douche\w*|lavabo\w*|evier\w*)\b/,
  door_damage: /\bporte\w*\b/,
  taps: /\b(robinet\w*|mitigeur\w*)\b/,
  switches: /\binterrupteur\w*\b/,
  leaks: /\b(fuite\w*|infiltration\w*)\b/,
  lights: /\b(eclair\w*|ampoule\w*|lumiere\w*|lampe\w*)\b/,
  smoke: /\b(detecteur\w*|fumee)\b/,
  window: /\b(fenetre\w*|vitrage\w*)\b/,
  bed: /\b(lit|lits|sommier\w*)\b/,
  mattress: /\bmatelas\b/,
  fridge: /\b(minibar\w*|frigo\w*|refrigerateur\w*)\b/,
  door_handle_clear: /\bpoignee\w*\b/,
  door_closer: /\b(ferme porte\w*|groom\w*|fermeture automatique)\b/,
  bugs: /\b(cafard\w*|nuisible\w*|punaise\w*|blatte\w*)\b/,
  carpet: /\bmoquette\w*\b/,
  cleaning: /\b(menage|nettoyage chambre)\b/,
};

type Finding = NonNullable<Issue["roomFindings"]>[number];

const parisDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });

/** Intersect the actual placement interval with the visit day, including visits submitted later. */
export function wasInRoomOnDate(item: Pick<InventoryItem, "history">, room: string, date: string) {
  return item.history.some((entry, index) => {
    if (entry.room !== room || parisDate.format(new Date(entry.at)) > date) return false;
    const next = item.history[index + 1];
    return !next || (next.at > entry.at && parisDate.format(Date.parse(next.at) - 1) >= date);
  });
}

export function validateInspectionInventory(record: RoomInspection, items: InventoryItem[]): string | undefined {
  for (const kind of ["microwave", "fridge"] as const) {
    const ref = record.inventoryEquipment?.[kind];
    if (!ref) continue;
    const item = items.find(row => row.id === ref.id && row.number === ref.number && row.kind === kind);
    if (!item || !wasInRoomOnDate(item, record.room, record.date))
      return `L’équipement ${ref.number} ne correspond pas à l’inventaire de cette chambre le jour de la visite. Vérifiez le contrôle.`;
  }
}

export function inspectionFindingItem(record: Pick<RoomEntry, "inventoryEquipment">, key: string) {
  if (key === "fridge") return record.inventoryEquipment?.fridge;
  if (key === "microwave_function") return record.inventoryEquipment?.microwave;
}

// Room clutter is a room-wide observation. A radiator or door handle covered
// by belongings remains a different finding, even in the same room.
export function hasRoomClutter(text: string) {
  return text.split(/[.!?;,\n]+/).some(clause => {
    const value = normalizeIssueText(clause);
    if (/\b(?:non|pas|plus|jamais)(?: \w+){0,2} encombre\w*\b/.test(value) ||
      /\b(?:aucun|pas d|absence d) encombrement\b/.test(value)) return false;
    return /\bchambres?(?: \d{3})?(?: (?:est|sont|tres|fortement|trop|entierement|completement|encore)){0,3} encombre\w*\b/.test(value) ||
      /\bchambres?(?: \d{3})?(?: (?:est|sont|tres|fortement|trop|entierement|completement)){0,3} (?:pleine?s?|remplie?s?|saturee?s?) (?:d|de) (?:affaires|bagages|valises|objets)\b/.test(value) ||
      /\b(?:affaires|bagages|valises|objets)(?: \w+){0,3} (?:encombrent|envahissent|remplissent) (?:toute |toutes )?(?:la |les )?chambres?\b/.test(value) ||
      /\bencombrement (?:de la |dans la |en )?chambre\b/.test(value);
  });
}

// Earlier reports kept the generic lighting code, with the specific lamp
// label in the title or in the individual finding of a grouped report.
const lampPresets = problemPresets.filter(preset => preset.id === "lamp_taped" || preset.id === "lamp_missing_top_cover")
  .map(preset => ({ id: preset.id, label: normalizeIssueText(preset.label) }));

function lightingType(normalizedText: string) {
  return lampPresets.find(preset => normalizedText.includes(preset.label))?.id || "lighting_fault";
}

function matchingType(type: string | undefined, text: string) {
  return type === "lighting_fault" ? lightingType(normalizeIssueText(text)) : type;
}

function inferredProblemTypes(text: string): ProblemType[] {
  const value = normalizeIssueText(text), types: ProblemType[] = [];
  const has = (pattern: RegExp) => pattern.test(value);
  const loose = /\b(detache\w*|descelle\w*|mal fixe\w*|fixation\w*)\b/;
  const obstructed = /\b(cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/;
  const negativeObstruction = /\b(pas|non|jamais|plus)(?: \w+){0,2} (cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/;
  if (has(keywords.electrical_socket)) types.push("electrical_socket");
  if (has(keywords.heater)) {
    if (has(loose)) types.push("heater_loose");
    if (has(obstructed) && !has(negativeObstruction)) types.push("radiator_obstructed");
    if (has(/\b(panne|hs|defectueu\w*|froid\w*|ne chauffe (?:pas|plus)|ne (?:fonctionne|marche) (?:pas|plus))\b/) ||
      (!has(loose) && !has(obstructed) && has(/\b(casse\w*|probleme)\b/))) types.push("heater_fault");
  }
  if (has(keywords.leaks)) types.push("water_leak");
  if (has(keywords.toilet_seat)) types.push("toilet_seat");
  if (has(keywords.toilet_flush)) types.push("toilet_flush");
  if (has(keywords.switches)) types.push("electrical_switch");
  if (has(keywords.taps)) types.push("tap_fault");
  if (has(keywords.window)) types.push("window_fault");
  if (has(keywords.lights)) types.push(lightingType(value));
  if (has(keywords.drain) && has(/\b(bouche\w*|bloque\w*|engorge\w*)\b/)) types.push("drain_blocked");
  if (has(keywords.door_damage) && has(/\b(casse\w*|abime\w*|endommage\w*)\b/)) types.push("door_damage");
  if (has(keywords.smoke)) types.push("smoke_detector");
  if (has(keywords.fridge) && has(/\b(panne|hs|defectueu\w*|casse\w*|refroid\w*|ne (?:fonctionne|marche) (?:pas|plus))\b/)) types.push("fridge_fault");
  if (hasRoomClutter(text)) types.push("room_cluttered");
  return types;
}

function findingText(finding: Finding) {
  return [finding.label, finding.description].filter(Boolean).join(" ");
}

function typedFindingMatches(issue: Issue, finding: Finding) {
  const text = findingText(finding);
  const type = matchingType(finding.problemType, text);
  const existingText = `${issue.title || ""} ${issue.description || ""}`;
  if (type === "other") return !!finding.description && sameManualProblem({ location: issue.location, title: "", description: finding.description }, issue);
  const explicit = issue.problemType !== "other" ? matchingType(issue.problemType, existingText) : undefined;
  const existingTypes = explicit ? [explicit] : inferredProblemTypes(existingText);
  if (!type || !existingTypes.includes(type)) return false;
  // The whole room has one clutter follow-up, even when bags move around.
  if (type === "room_cluttered") return true;
  if (differentDetails(text, existingText)) return false;
  // A selected type is a useful suggestion, but never sufficient on its own
  // to silently combine two repairs. planRoomIssue asks for confirmation when
  // there is no precise description identifying the same fitting.
  return true;
}

function matchesUnstructuredFinding(issue: Issue, finding: Finding) {
  if (finding.problemType) return typedFindingMatches(issue, finding);
  if (finding.key === "damage") {
    if (meaningful(finding.description || ""))
      return sameManualProblem({ location: issue.location, title: "", description: finding.description! }, issue);
    // "Rien de cassé : Problème" does not identify an object. It can suggest
    // existing room repairs for a human choice, but clutter is not a repair.
    return issue.problemType !== "room_cluttered" && !isCafardTechnicalReport(issue, "historical");
  }
  if (isRoomCondition(finding) && issue.problemType && issue.problemType !== "other")
    return issue.problemType === (finding.key === "room_clutter" ? "room_cluttered" : "radiator_obstructed");
  const text = normalizeIssueText(`${issue.title || ""} ${issue.description || ""}`);
  if (finding.key === "room_clutter") return issue.problemType === "room_cluttered" || hasRoomClutter(text);
  // A heater fault is different from a heater hidden or obstructed by objects.
  if (finding.key === "radiator_clear") return /\b(chauffage\w*|radiateur\w*)\b/.test(text) &&
    /\b(cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/.test(text) &&
    !/\b(pas|non|jamais|plus)(?: \w+){0,2} (cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/.test(text);
  const dirty = /\b(sale\w*|salete\w*|nettoy\w*|proprete)\b/.test(text);
  if (finding.key === "microwave_cleaning") return /\bmicro ondes?\b/.test(text) && dirty;
  if (finding.key === "fridge_cleaning") return keywords.fridge.test(text) && dirty;
  if (finding.key === "fridge" && dirty && !/\b(panne|hs|fonction\w*|casse\w*|refroid\w*)\b/.test(text)) return false;
  if (finding.key === "observation") return normalizeIssueText(issue.description || "") === normalizeIssueText(finding.label);
  return keywords[finding.key]?.test(text) || false;
}

export function isRoomCondition(finding: Pick<Finding, "key">) {
  return finding.key === "room_clutter" || finding.key === "radiator_clear";
}

/** Project the fire risk from the live finding, never from a room's last unrelated visit. */
export function hasObstructedHeater(issue: Issue) {
  if (issue.status === "resolu") return false;
  const active = issueMatchingSnapshot(issue);
  if (active.roomFindings?.length)
    return active.roomFindings.some(item => item.key === "radiator_clear" || item.problemType === "radiator_obstructed" ||
      ((!item.problemType || item.problemType === "other") && inferredProblemTypes(findingText(item)).includes("radiator_obstructed")));
  return matchesUnstructuredFinding(active, { key: "radiator_clear", label: "Chauffage encombré" });
}

/** A structured card may contain several independent faults. Its combined title/notes cannot identify an item. */
export function matchingRoomIssueFindings(issue: Issue, finding: Finding): Finding[] {
  return (issueMatchingSnapshot(issue).roomFindings || []).filter(item => {
    if (item.inventoryItem?.id !== finding.inventoryItem?.id) return false;
    if (finding.inventoryItem) return true;
    if (finding.key === "door_closer" && keywords.door_closer.test(normalizeIssueText(findingText(item)))) return true;
    if (!finding.problemType && item.key === finding.key && finding.key !== "damage")
      return finding.key !== "observation" || normalizeIssueText(item.label) === normalizeIssueText(finding.label);
    if (!finding.problemType && finding.key !== "damage" && !isRoomCondition(finding))
      return !!item.problemType && item.problemType === defaultTypes[finding.key];
    const type = item.problemType || (item.key === "room_clutter" ? "room_cluttered" : item.key === "radiator_clear" ? "radiator_obstructed" : undefined);
    return matchesUnstructuredFinding({ ...issue, roomFindings: undefined, title: item.label, description: item.description || "", problemType: type }, finding);
  });
}

export function matchesRoomFinding(issue: Issue, finding: Finding) {
  if (issue.roomFindingsActive !== false && issue.roomFindings?.length)
    return matchingRoomIssueFindings(issue, finding).length > 0;
  return !finding.inventoryItem && !issue.roomFindings?.some(item => item.inventoryItem) &&
    matchesUnstructuredFinding(issueMatchingSnapshot(issue), finding);
}

/** Keep manual equipment associations available for older, freely worded repair descriptions. */
export function canLinkRoomIssue(issue: Issue, finding: Finding) {
  if (issue.status === "resolu") return false;
  if (issue.roomFindingsActive !== false && issue.roomFindings?.length)
    return linkableRoomIssueFindings(issue, finding).length > 0;
  if (finding.inventoryItem || issue.roomFindings?.some(item => item.inventoryItem)) return false;
  if (isCafardTechnicalReport(issue, "historical")) return false;
  if (finding.key === "door_closer" && matchesRoomFinding(issue, finding)) return true;
  if (issue.problemType && issue.problemType !== "other") {
    if (finding.problemType || isRoomCondition(finding)) return matchesRoomFinding(issue, finding);
    return acceptsCheck(issue.problemType, finding.key);
  }
  if (!isRoomCondition(finding)) {
    const types = inferredProblemTypes(issue.title + "\n" + issue.description);
    if (types.length && !types.some(type => finding.problemType && finding.problemType !== "other" ?
      type === finding.problemType : acceptsCheck(type, finding.key))) return false;
  }
  return !isRoomCondition(finding) || matchesRoomFinding(issue, finding);
}

function acceptsCheck(type: string, key: string) {
  if (type === "fridge_fault") return key === "fridge";
  if (type === "microwave_fault") return key === "microwave_function";
  const preset = getProblemPreset(type);
  return !preset || type === "other" || (preset.checkKeys as readonly string[]).includes(key);
}

export function linkableRoomIssueFindings(issue: Issue, finding: Finding): Finding[] {
  if (isRoomCondition(finding) || finding.inventoryItem) return matchingRoomIssueFindings(issue, finding);
  return (issueMatchingSnapshot(issue).roomFindings || []).filter(item => {
    if (item.inventoryItem || item.key === "bugs" || isRoomCondition(item) ||
        item.problemType === "room_cluttered" || item.problemType === "radiator_obstructed") return false;
    if (item.key === "door_closer") return finding.key === item.key;
    if (finding.key === "door_closer" && keywords.door_closer.test(normalizeIssueText(findingText(item)))) return true;
    if (!item.problemType || item.problemType === "other") return item.key === finding.key || !defaultTypes[item.key] ||
      (finding.problemType ? finding.problemType === defaultTypes[item.key] : acceptsCheck(defaultTypes[item.key], finding.key));
    if (!finding.problemType || finding.problemType === "other") return item.key === finding.key || acceptsCheck(item.problemType, finding.key);
    const left = findingText(item), right = findingText(finding);
    return matchingType(item.problemType, left) === matchingType(finding.problemType, right) && !differentDetails(left, right);
  });
}

export type IssueCandidate = Pick<Issue, "location" | "title" | "description"> & Partial<Pick<Issue, "id" | "room" | "roomFindings" | "problemType" | "roomFindingsActive" | "distinctFromIssueIds" | "distinctReason" | "status">>;

const genericText = /^(?:chambre\s+\d{3}\s*)?(?:probleme(?: constate| technique)?|anomalie|a verifier|a reparer|voir (?:la )?photo|voir sur place|test)$/;
const failureKinds: [string, RegExp][] = [
  ["missing", /\b(absent\w*|manquant\w*|manque)\b/],
  ["obstructed", /\b(cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/],
  ["leak", /\b(fuite\w*|fuit|infiltr\w*)\b/],
  ["failure", /\b(panne|hs|defectueu\w*|grille[es]*|ne (?:\w+ ){0,2}(?:fonctionne|marche) (?:pas|plus))\b/],
  ["broken", /\b(casse[es]*|abime[es]*|endommage[es]*)\b/],
  ["loose", /\b(detache\w*|descelle\w*|mal fixe\w*)\b/],
  ["blocked", /\b(bouche[es]*|bloque[es]*|coince[es]*|ne (?:\w+ ){0,2}ferme (?:pas|plus))\b/],
];

function differentDetails(left: string, right: string) {
  const a = normalizeIssueText(left), b = normalizeIssueText(right);
  for (const dimension of [["gauche", "droite"], ["haut", "bas"], ["nord", "sud"], ["est", "ouest"]]) {
    const sidesA = dimension.filter(side => new RegExp(`\\b${side}\\b`).test(a));
    const sidesB = dimension.filter(side => new RegExp(`\\b${side}\\b`).test(b));
    if (sidesA.length && sidesB.length && !sidesA.some(side => sidesB.includes(side))) return true;
  }
  // Named positions and components are evidence of different fittings; a
  // common "damage" key, preset or room number is never such evidence.
  const numbered = (text: string) => [...text.matchAll(/\b(prise|robinet|fenetre|lit|radiateur|lampe)\s*(?:n(?:o|umero)?\s*)?(\d+)\b/g)].map(match => `${match[1]}:${match[2]}`);
  const numberedA = numbered(a), numberedB = numbered(b);
  if (numberedA.length && numberedB.length && !numberedA.some(position => numberedB.includes(position))) return true;
  const positions = (text: string): string[] => text.match(/\b(douche|lavabo|wc|entree|plafond|chevet|fenetre|television|lit|gauche|droite|bureau|evier|balcon|cuisine)\b/g) || [];
  const locationsA = positions(a), locationsB = positions(b);
  if (locationsA.length && locationsB.length && !locationsA.some(position => locationsB.includes(position))) return true;
  const components = (text: string): string[] => text.match(/\b(bec|flexible|poignee|joint|fixation|bouton|vitre)\b/g) || [];
  const partsA = components(a), partsB = components(b);
  if (partsA.length && partsB.length && !partsA.some(part => partsB.includes(part))) return true;
  const failuresA = failureKinds.filter(([, pattern]) => pattern.test(a)).map(([kind]) => kind);
  const failuresB = failureKinds.filter(([, pattern]) => pattern.test(b)).map(([kind]) => kind);
  return !!(failuresA.length && failuresB.length && !failuresA.some(kind => failuresB.includes(kind)));
}

function meaningful(value: string) {
  const text = normalizeIssueText(value || "").replace(/^chambre\s+\d{3}\s+/, "");
  return text.length >= 8 && !genericText.test(text) ? text : "";
}

function sameManualProblem(candidate: IssueCandidate, existing: Issue) {
  const left = normalizeIssueText(`${candidate.title || ""} ${candidate.description || ""}`);
  const right = normalizeIssueText(`${existing.title || ""} ${existing.description || ""}`);
  const leftType = matchingType(candidate.problemType, left), rightType = matchingType(existing.problemType, right);
  if (leftType && rightType && leftType !== "other" && rightType !== "other" && leftType !== rightType) return false;
  if ((candidate.problemType === "room_cluttered" || hasRoomClutter(left)) &&
    (existing.problemType === "room_cluttered" || hasRoomClutter(right))) return true;
  if (differentDetails(left, right)) return false;
  if (lampPresets.some(preset => preset.id === leftType || preset.id === rightType)) {
    // Structured items have already been compared individually. In combined
    // notes, "cache" (lamp cover) could otherwise match unrelated clutter.
    if (candidate.roomFindings?.length || existing.roomFindings?.length) return false;
    if (leftType === rightType) return true;
  }
  const leftFailures = failureKinds.filter(([, pattern]) => pattern.test(left)).map(([kind]) => kind);
  const rightFailures = failureKinds.filter(([, pattern]) => pattern.test(right)).map(([kind]) => kind);
  const description = meaningful(candidate.description), title = meaningful(candidate.title);
  const presetTitle = problemPresets.some(preset => normalizeIssueText(preset.label) === title);
  if ((description && description === meaningful(existing.description)) || (title && !presetTitle && title === meaningful(existing.title))) return true;
  if (!leftFailures.some(kind => rightFailures.includes(kind))) return false;
  // Paraphrases are matched only with both a named fitting and the same fault;
  // generic titles or a shared category alone must never hide another repair.
  const fittings = Object.entries(keywords).filter(([key]) => !["leaks", "bugs", "cleaning", "carpet", "heater"].includes(key));
  const typedA = inferredProblemTypes(left), typedB = inferredProblemTypes(right);
  if (typedA.some(type => ["heater_fault", "heater_loose", "radiator_obstructed"].includes(type) && typedB.includes(type))) return true;
  return fittings.some(([, pattern]) => pattern.test(left) && pattern.test(right));
}

/** A new or reopened report must not create another copy of an open room fault. */
export function findDuplicateOpenIssue(candidate: IssueCandidate, issues: readonly Issue[]): Issue | undefined {
  const room = issueRoom(candidate);
  if (!room) return undefined;
  const currentCandidate = issueMatchingSnapshot(candidate);
  return openRoomIssues(issues, room).find(original => {
    const existing = issueMatchingSnapshot(original);
    if (candidate.id === existing.id) return false;
    if (candidate.distinctFromIssueIds?.includes(existing.id) || (candidate.id && existing.distinctFromIssueIds?.includes(candidate.id))) return false;
    const identified = (finding: Finding) => finding.key !== "damage" || !!finding.problemType || !!meaningful(finding.description || "");
    if (currentCandidate.roomFindings?.some(finding => identified(finding) && matchesRoomFinding(existing, finding))) return true;
    if (existing.roomFindings?.some(finding => identified(finding) && matchesRoomFinding(currentCandidate as Issue, finding))) return true;
    if (currentCandidate.roomFindings?.some(finding => finding.inventoryItem) && existing.roomFindings?.some(finding => finding.inventoryItem)) return false;
    return sameManualProblem(currentCandidate, existing);
  });
}

/** Explicit distinctions are evidence, not an implicit escape from duplicate checks. */
export function validateIssueDistinction(candidate: IssueCandidate, issues: readonly Issue[], current?: IssueCandidate): string | undefined {
  const ids = candidate.distinctFromIssueIds || [];
  const changed = ids.filter(id => !current?.distinctFromIssueIds?.includes(id));
  if (new Set(ids).size !== ids.length) return "Choisissez chaque problème à distinguer une seule fois.";
  if (!changed.length) return undefined;
  if (!meaningful(candidate.distinctReason || "")) return "Précisez l’équipement ou l’emplacement différent avant de créer un autre suivi.";
  const room = issueRoom(candidate);
  if (!room || changed.some(id => id === candidate.id || !issues.some(issue => issue.id === id && issueRoom(issue) === room)))
    return "Le problème à distinguer a été déplacé ou supprimé. Actualisez puis vérifiez la chambre.";
  return undefined;
}

export function duplicateRoomIssueMessage(issue: Issue) {
  return `Un problème similaire est déjà ouvert dans la chambre ${issueRoom(issue)} : ${issue.title}. Ouvrez ce signalement ou précisez en quoi le nouveau problème est différent.`;
}

/** New anomalies require a positive sighting. Historical records can also
 * describe an application, a planned inspection or the absence of pests. */
export function isCafardTechnicalReport(candidate: Pick<IssueCandidate, "title" | "description" | "problemType">, mode: "new" | "historical" = "new") {
  const pests = /\b(?:cafards?|blattes?)\b/;
  const clauses = (text: string) => text.split(/[.!?;,\n]+|\bmais\b|\bet\s+(?=(?:des?\s+)?(?:cafards?|blattes?)\b)/i).map(normalizeIssueText).filter(Boolean);
  const description = clauses(candidate.description || "");
  // A precise negative observation takes precedence over a generic title.
  const observations = description.some(text => pests.test(text)) ? description : clauses(candidate.title || "");
  if (!observations.some(text => pests.test(text))) return false;
  const positive = mode === "historical" || observations.some(text => pests.test(text) &&
    !/\b(?:aucuns?|sans)\s+(?:cafards?|blattes?)\b/.test(text) &&
    !/\b(?:aucune|absence de)\s+(?:(?:presence|traces?|signes?)\s+de\s+)?(?:cafards?|blattes?)\b/.test(text) &&
    !/\bpas\s+(?:du tout\s+)?de\s+(?:cafards?|blattes?)\b/.test(text) &&
    !/\b(?:ne|n)\s+(?:\w+\s+){0,4}plus\s+de\s+(?:cafards?|blattes?)\b/.test(text) &&
    !/\b(?:cafards?|blattes?)\s+(?:(?:ne|n)\s+(?:\w+\s+){0,3}plus|non|pas)\s+(?:presents?|detectes?|observes?|trouves?)\b/.test(text) &&
    !/\b(?:cafards?|blattes?)\s+(?:sont\s+)?absents?\b/.test(text) &&
    !/\b(?:a verifier|a controler|verifier si|controler si|voir si|s il|si les|si des|si aucun)\b/.test(text) &&
    !(/\b(?:gel|produit|insecticide)\b/.test(text) && /\b(?:applique\w*|application\w*|pulveris\w*)\b/.test(text) &&
      !/\b(?:presence|presents?|detectes?|observes?|trouves?|continuent|persistent)\b/.test(text)));
  if (!positive) return false;
  if (candidate.problemType && candidate.problemType !== "other") return false;
  // A fitting can merely locate pests ("cafards près du robinet"). It is a
  // technical repair only when a fault is actually described on that fitting.
  const technical = clauses(`${candidate.title || ""}. ${candidate.description || ""}`).some(text =>
    (inferredProblemTypes(text).length > 0 || keywords.door_closer.test(text)) &&
    !/\b(?:pas de|aucune?|sans)\s+(?:fuite\w*|panne\w*|probleme\w*)\b/.test(text) &&
    (failureKinds.some(([, pattern]) => pattern.test(text)) || /\b(?:froid|ne chauffe (?:pas|plus))\b/.test(text) ||
      (!pests.test(text) && /\bprobleme\b/.test(text))));
  return !technical;
}

export function cafardTechnicalReportMessage() {
  return "Pour les cafards, choisissez la chambre dans le menu Suivi des cafards : elle y garde un seul suivi, avec ses traitements et ses vérifications.";
}

/** Existing duplicate history can still be progressed or resolved, never erased. */
export function shouldCheckIssueDuplicate(candidate: Issue, current?: Issue) {
  const details = (issue: Issue) => (issue.roomFindings || []).map(({ key, label, problemType, description }) => ({ key, label, problemType, description }));
  const reopenedFinding = current && candidate.roomFindings?.some(finding => {
    const before = current.roomFindings?.find(item => item.key === finding.key);
    return before && issueFindingStatus(current, before) === "resolu" && issueFindingStatus(candidate, finding) !== "resolu";
  });
  return candidate.status !== "resolu" && (!current || current.status === "resolu" ||
    issueRoom(candidate) !== issueRoom(current) || normalizeIssueText(candidate.title || "") !== normalizeIssueText(current.title || "") ||
    normalizeIssueText(candidate.description || "") !== normalizeIssueText(current.description || "") || candidate.problemType !== current.problemType ||
    JSON.stringify(details(candidate)) !== JSON.stringify(details(current)) || reopenedFinding || (candidate.roomFindingsActive === false) !== (current.roomFindingsActive === false) ||
    JSON.stringify(candidate.distinctFromIssueIds) !== JSON.stringify(current.distinctFromIssueIds));
}

type RoomIssueRecord = Pick<RoomInspection, "room" | "issueLinks" | "distinctProblemKeys" | "notes" | "inventoryEquipment" | "schemaVersion" | "extraProblems" | "inspectedAt" | "reportedAbsences"> & Partial<Pick<RoomInspection, "checks" | "date">>;

/** Repeated notes and work on a different item preserve the original repair time. */
function lastResolution(issue: Issue, key?: string) {
  let resolution: Issue["history"][number] | undefined;
  for (const event of issue.history || []) {
    const state = key && event.findingStates?.find(item => item.key === key);
    if (event.status === "resolu" || (state && state.status === "resolu")) resolution ??= event;
    else resolution = undefined;
  }
  return resolution;
}

/** A delayed visit must not silently reopen work completed in the meantime. */
function resolvedAfterVisit(issue: Issue, finding: Finding, visit: RoomIssueRecord) {
  if (!visit.date || issue.date > visit.date) return false;
  const resolved = issue.roomFindingsActive === false ? [] : (issue.roomFindings || [])
    .filter(item => issueFindingStatus(issue, item) === "resolu")
    .map(item => ({ ...item, status: "ouvert" as const }));
  if (!resolved.length && issue.status !== "resolu") return false;
  const probe = { ...issue, status: "ouvert" as const, roomFindings: resolved };
  if (!matchesRoomFinding(probe, finding)) return false;
  const targets = matchingRoomIssueFindings(probe, finding);
  const visitDate = visit.date;
  return (targets.length ? targets.map(item => item.key) : [undefined]).some(key => {
    const resolution = lastResolution(issue, key);
    const savedAt = Date.parse(resolution?.at || issue.updatedAt);
    const day = resolution?.inspectionDate || (Number.isFinite(savedAt) ? parisDate.format(savedAt) : "");
    const observedAt = Date.parse(resolution?.inspectedAt || "");
    const time = Number.isFinite(observedAt) && parisDate.format(observedAt) === day ? observedAt : savedAt;
    return day > visitDate || (day === visitDate && !!visit.inspectedAt && time > Date.parse(visit.inspectedAt));
  });
}

/** Compare this visit's entries before UUID assignment. A different location or fault
 * description identifies a separate repair, even for two identical presets. */
export function duplicateVisitFinding(findings: readonly Finding[], links: readonly RoomIssueLink[] = []) {
  const linked = new Map(links.map(link => [link.key, link]));
  for (const [index, item] of findings.entries()) {
    const type = item.problemType || defaultTypes[item.key];
    const detail = normalizeIssueText(item.description || "");
    const previous = findings.slice(0, index).find(other => {
      const current = linked.get(item.key), earlier = linked.get(other.key);
      if (current && earlier && (current.issueId !== earlier.issueId || current.findingKey !== earlier.findingKey)) return false;
      if (item.inventoryItem || other.inventoryItem) return item.inventoryItem?.id === other.inventoryItem?.id;
      const otherType = other.problemType || defaultTypes[other.key];
      const otherDetail = normalizeIssueText(other.description || "");
      if (!type || !otherType || type === "other" || otherType === "other")
        return !!detail && detail === otherDetail && (!type || !otherType || type === otherType);
      return type === otherType && (!detail || !otherDetail || detail === otherDetail);
    });
    if (previous) return { previous, item };
  }
}

function exactTypedDescription(issue: Issue, finding: Finding) {
  if (issue.roomFindingsActive === false) return false;
  issue = issueMatchingSnapshot(issue);
  const detail = meaningful(finding.description || "");
  if (!detail) return false;
  return detail === meaningful(issue.description || "") ||
    !!issue.roomFindings?.some(item => item.problemType === finding.problemType && detail === meaningful(item.description || ""));
}

/** A preview never throws; write boundaries reject conflicts before any photos or rows are written. */
export function planRoomIssue(candidate: Issue | undefined, record: RoomIssueRecord, issues: readonly Issue[]) {
  const conflicts: string[] = [], requiresChoice: string[] = [];
  const associations: RoomIssueAssociation[] = [];
  const related = new Set<string>();
  const findings = candidate?.roomFindings || [];
  const links = record.issueLinks || [];
  const duplicate = record.schemaVersion === 9 && duplicateVisitFinding(findings, links);
  if (duplicate) conflicts.push(`Doublon possible dans ce contrôle · « ${duplicate.item.label} ». Retirez la répétition ou indiquez un emplacement ou un défaut différent pour chaque constat.`);
  for (const link of links) {
    if (links.filter(item => item.key === link.key).length > 1) {
      conflicts.push("Choisissez un seul problème existant par équipement.");
      continue;
    }
    const repairing = link.outcome === "resolved";
    const checked = record.checks?.find(check => check.key === link.key) ||
      (record.extraProblems?.some(extra => extra.id === link.key) ? { result: "probleme" } : undefined);
    const reportedAbsent = record.schemaVersion === 9 && checked?.result === "absent" &&
      record.reportedAbsences?.some(key => key === link.key) && findings.some(finding => finding.key === link.key);
    if (link.outcome ? checked?.result !== (repairing ? "ok" : reportedAbsent ? "absent" : "probleme") : !findings.some(finding => finding.key === link.key)) {
      conflicts.push("Le problème associé ne correspond plus à un équipement signalé dans ce contrôle. Vérifiez votre sélection.");
      continue;
    }
    const existing = issues.find(issue => issue.id === link.issueId);
    const finding = findings.find(item => item.key === link.key) || { key: link.key, label: link.key, inventoryItem: inspectionFindingItem(record, link.key) };
    if (!existing || existing.status === "resolu" || issueRoom(existing) !== record.room)
      conflicts.push("Le problème associé a été résolu, déplacé ou supprimé. Actualisez puis choisissez un problème encore ouvert dans cette chambre.");
    else if (record.schemaVersion === 9 && record.date && (record.date < existing.date ||
      (existing.history || []).some(event => event.inspectionDate && event.inspectionDate > record.date!)))
      conflicts.push("Ce contrôle précède le dernier constat de la fiche. Vérifiez la date avant de l’associer.");
    // Older unversioned links only referenced the whole record, sometimes under
    // a different check name. They cannot change its status or history.
    else if ((link.outcome || isRoomCondition(finding) || finding.inventoryItem) && !canLinkRoomIssue(existing, finding))
      conflicts.push(`La fiche « ${existing.title} » ne correspond pas à ce constat. Retirez l’association ou choisissez la fiche du même constat.`);
    else if (link.outcome) {
      const target = targetFinding(existing, link);
      const previousTarget = associations.find(item => item.issueId === existing.id && item.findingKey === target?.key);
      // An older free-text report can describe both conditions without separate item IDs.
      const sameLegacyReport = previousTarget && !target && !existing.roomFindings?.length && isRoomCondition(finding) &&
        isRoomCondition(previousTarget) && !repairing && previousTarget.outcome === "present";
      if (existing.version !== link.expectedVersion) {
        conflicts.push(`La fiche « ${existing.title} » a changé. Vérifiez sa nouvelle version puis confirmez l’association.`);
      } else if (isCafardTechnicalReport(existing, "historical") || target?.key === "bugs") {
        conflicts.push(cafardTechnicalReportMessage());
      } else if (repairing && existing.roomFindingsActive === false && (existing.roomFindings?.length || 0) > 1) {
        conflicts.push(`Les équipements de « ${existing.title} » ont été reclassés. Vérifiez leurs détails dans Problèmes techniques avant de résoudre cet élément.`);
      } else if ((link.findingKey || (existing.roomFindingsActive !== false && existing.roomFindings?.length)) && !target) {
        conflicts.push(`Choisissez l’élément concerné dans la fiche « ${existing.title} ».`);
      } else if (target && target.inventoryItem?.id !== finding.inventoryItem?.id) {
        conflicts.push("Sélectionnez le problème du même équipement d’inventaire.");
      } else if (target && issueFindingStatus(existing, target) === "resolu") {
        conflicts.push(`L’élément « ${target.label} » est déjà résolu. Vérifiez l’association.`);
      } else if (target && !linkableRoomIssueFindings(existing, finding).some(item => item.key === target.key)) {
        conflicts.push(`L’élément « ${target.label} » ne correspond pas à ce constat. Choisissez l’élément correspondant dans la fiche.`);
      } else if (previousTarget && !sameLegacyReport) {
        conflicts.push(`Le même problème de la fiche « ${existing.title} » est associé à deux équipements. Vérifiez vos choix.`);
      } else {
        related.add(existing.id);
        associations.push({ key: link.key, issueId: existing.id, ...(target ? { findingKey: target.key } : {}),
          label: target?.label || existing.title, source: "existing", outcome: link.outcome,
          status: repairing ? "resolu" : target ? issueFindingStatus(existing, target) : existing.status });
      }
    } else {
      const finding = findings.find(item => item.key === link.key)!;
      const resolved = (existing.roomFindings || []).filter(item => issueFindingStatus(existing, item) === "resolu");
      const resolvedMatch = resolved.some(item => matchesRoomFinding({ ...existing, status: "ouvert", roomFindingsActive: true,
        roomFindings: [{ ...item, status: "ouvert" }], title: item.label, description: item.description || item.label }, finding));
      if ((existing.roomFindingsActive === false && resolved.length) || (resolvedMatch && !matchesRoomFinding(existing, finding)))
        conflicts.push("Cet équipement est déjà résolu dans la fiche choisie. Signalez la nouvelle panne ou demandez à la direction de rouvrir cet élément avant de l’associer.");
    }
  }
  if (!candidate) return { issue: undefined, relatedIssueIds: [...related], associations, conflicts, requiresChoice };
  const open = openRoomIssues(issues, record.room);
  function associate(finding: Finding, existing: Issue) {
    related.add(existing.id);
    if (associations.some(item => item.key === finding.key)) return;
    const targets = matchingRoomIssueFindings(existing, finding);
    const target = targets.length === 1 ? targets[0] : undefined;
    associations.push({ key: finding.key, issueId: existing.id, ...(target ? { findingKey: target.key } : {}),
      label: target?.label || existing.title, source: "existing", outcome: "present", status: target ? issueFindingStatus(existing, target) : existing.status });
  }
  const remaining = findings.filter(finding => {
    // Only the new form presents and records a deliberate choice of a separate fault.
    if (record.schemaVersion === 9 && record.distinctProblemKeys?.includes(finding.key)) return true;
    const explicit = record.issueLinks?.find(link => link.key === finding.key);
    if (explicit) {
      const existing = open.find(issue => explicit.issueId === issue.id);
      if (existing) { associate(finding, existing); return false; }
      return true; // A stale link must never silently create a replacement.
    }
    const matching = open.filter(issue => !isCafardTechnicalReport(issue, "historical") && canLinkRoomIssue(issue, finding) && matchesRoomFinding(issue, finding) &&
      !associations.some(item => item.outcome === "resolved" && item.issueId === issue.id && (!item.findingKey || item.findingKey === finding.key)));
    const ambiguous = record.schemaVersion === 9 && !isRoomCondition(finding) && !finding.inventoryItem &&
      !finding.problemType && matching.some(issue => matchingRoomIssueFindings(issue, finding).some(item => item.key !== finding.key));
    if (ambiguous || matching.length > 1 || (matching.length === 1 && (matching[0].roomFindingsActive === false || (!finding.inventoryItem && finding.problemType && !["room_cluttered", "radiator_obstructed"].includes(finding.problemType) && !exactTypedDescription(matching[0], finding)) ||
      (finding.key === "damage" && !finding.problemType && !meaningful(finding.description || ""))))) {
      requiresChoice.push(finding.key);
      conflicts.push(`Un problème similaire est déjà ouvert pour « ${getProblemPreset(finding.problemType)?.label || finding.label} ». Choisissez le signalement à réutiliser ou précisez un problème différent.`);
      return true;
    }
    if (matching.length === 1) { associate(finding, matching[0]); return false; }
    if (record.schemaVersion === 9 && issues.some(issue => issueRoom(issue) === record.room && resolvedAfterVisit(issue, finding, record))) {
      requiresChoice.push(finding.key);
      conflicts.push(`Une réparation de « ${finding.label} » est postérieure à ce contrôle. Vérifiez la date et ne créez une fiche distincte que pour un autre problème.`);
    }
    return true;
  });
  if (conflicts.length || (candidate.roomFindings?.length && !remaining.length)) return { issue: undefined, relatedIssueIds: [...related], associations, conflicts, requiresChoice };
  const issue = { ...candidate, roomFindings: remaining,
    description: remaining.length ? [...remaining.map(finding => finding.label), ...(record.notes && !remaining.some(f => f.label === record.notes) ? [record.notes] : [])].join("\n").slice(0, 4000) : candidate.description };
  if (record.schemaVersion === 9
    ? remaining.some(item => isCafardTechnicalReport({ title: item.label, description: item.description || "", problemType: item.problemType }))
    : isCafardTechnicalReport(issue)) conflicts.push(cafardTechnicalReportMessage());
  for (const finding of remaining) associations.push({ key: finding.key, issueId: issue.id, findingKey: finding.key,
    label: finding.label, source: "created", outcome: "present", status: "ouvert" });
  return { issue: conflicts.length ? undefined : issue, relatedIssueIds: [...related], associations, conflicts, requiresChoice };
}

function targetFinding(issue: Issue, link: RoomIssueLink) {
  if (issue.roomFindingsActive === false) return undefined;
  return link.findingKey ? issue.roomFindings?.find(item => item.key === link.findingKey)
    : issue.roomFindings?.length === 1 ? issue.roomFindings[0] : undefined;
}

export function validateRoomIssuePlan(candidate: Issue | undefined, record: RoomIssueRecord, issues: readonly Issue[]): string | undefined {
  return planRoomIssue(candidate, record, issues).conflicts[0];
}

// A checklist can prove the initial issue only if it recorded its creation.
export function originalIssueInspection(inspections: readonly RoomInspection[], id: string) {
  const matches = inspections.filter(record => record.id === id);
  if (matches.length !== 1) return;
  const record = matches[0], keys = record.newIssueFindingKeys;
  if (record.version !== 1 || record.issueSyncVersion !== 2 || record.createdIssue !== true ||
      !/^[a-f0-9]{64}$/.test(record.submissionHash) || !Array.isArray(keys) || !keys.length ||
      record.type !== "createRoomInspection" || !/^\d{3}$/.test(record.room) ||
      !record.actor?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !Number.isFinite(Date.parse(record.updatedAt)) ||
      typeof record.notes !== "string" || !Array.isArray(record.checks) || record.checks.some(check => !check?.key) ||
      new Set(record.checks.map(check => check.key)).size !== record.checks.length ||
      keys.some(key => typeof key !== "string" || !key) || new Set(keys).size !== keys.length) return;
  if (record.relatedIssueIds?.includes(id) || record.issueLinks?.some(link => link.issueId === id)) return;
  if (record.issueAssociations) {
    const created = record.issueAssociations.filter(item => item.source === "created");
    if (created.length !== keys.length || keys.some(key => !created.some(item =>
      item.key === key && item.issueId === id && item.findingKey === key && item.outcome === "present" && item.status === "ouvert"))) return;
  }
  // Another checklist may have changed the issue or witnessed a newer version.
  if (inspections.some(other => other.id !== id && (
    other.issueLinks?.some(link => link.issueId === id && (link.outcome || (link.expectedVersion ?? 1) > 1)) ||
    other.issueAssociations?.some(item => item.issueId === id && item.status !== "ouvert")
  ))) return;
  return record;
}

// Persist the decision before either write. Replays keep that decision even if
// a linked issue was resolved after the inspection or a write was interrupted.
export function prepareRoomIssue(candidate: Issue | undefined, record: RoomInspection, issues: Issue[]) {
  if (record.issueSyncVersion === 2) {
    if (!record.createdIssue) return undefined;
    const existing = issues.find(issue => issue.id === record.id);
    if (existing) return existing;
    if (!candidate) return undefined;
    const findings = (candidate.roomFindings || []).filter(f => record.newIssueFindingKeys?.includes(f.key));
    // A narrowed rule must not turn an old repair into a different anomaly.
    if (!findings.length) return undefined;
    return { ...candidate, roomFindings: findings,
      description: [...findings.map(f => f.label), ...(record.notes && !findings.some(f => f.label === record.notes) ? [record.notes] : [])].join("\n").slice(0, 4000) };
  }
  const plan = planRoomIssue(candidate, record, issues);
  if (plan.conflicts.length) throw new Error(plan.conflicts[0]);
  if ((record.schemaVersion || 0) >= 7) {
    const unconfirmed = plan.associations.find(item => item.source === "existing" &&
      !record.issueLinks?.some(link => link.key === item.key && link.issueId === item.issueId && link.outcome));
    if (unconfirmed) throw new Error(`Un signalement correspondant est disponible : « ${unconfirmed.label} ». Vérifiez la fiche puis confirmez l’association.`);
  }
  record.relatedIssueIds = plan.relatedIssueIds;
  record.issueAssociations = plan.associations;
  record.createdIssue = !!plan.issue;
  record.newIssueFindingKeys = plan.issue?.roomFindings?.map(f => f.key) || [];
  record.issueSyncVersion = 2;
  return plan.issue;
}

/** A visit is immutable. Its associations are also the receipt for every new UUID. */
export function createdInspectionIssues(record: RoomInspection, issues: Issue[]) {
  const byId = new Map(issues.map(issue => [issue.id, issue]));
  return (record.issueAssociations || []).flatMap(item => {
    const issue = item.source === "created" && byId.get(item.issueId);
    return issue ? [issue] : [];
  });
}

const defaultTypes: Record<string, ProblemType> = {
  taps: "tap_fault", switches: "electrical_switch", leaks: "water_leak", lights: "lighting_fault",
  smoke: "smoke_detector", window: "window_fault", radiator_clear: "radiator_obstructed", room_clutter: "room_cluttered",
};

function separateFindings(record: RoomInspection, candidate: Issue | undefined, existing: Issue[], nextId: () => string): Issue[] {
  if (!candidate) return [];
  const used = new Set([record.id, ...existing.map(issue => issue.id)]);
  const open = openRoomIssues(existing, record.room);
  return (candidate.roomFindings || []).map(finding => {
    const association = record.issueAssociations!.find(item => item.source === "created" && item.key === finding.key)!;
    const id = nextId();
    if (used.has(id)) throw new Error("Identifiant de problème déjà utilisé. Réessayez le même contrôle.");
    used.add(id);
    association.issueId = id;
    const preset = getProblemPreset(finding.problemType || defaultTypes[finding.key]);
    const priority = finding.key === "radiator_clear" ? "critique" : candidate.priority;
    const absent = record.reportedAbsences?.some(key => key === finding.key);
    const title = !absent && preset && preset.id !== "other" ? preset.label : finding.label;
    const distinct = record.distinctProblemKeys?.includes(finding.key)
      ? open.filter(issue => matchesRoomFinding(issue, finding)).map(issue => issue.id) : [];
    const item = { ...finding, ...(preset ? { problemType: preset.id } : {}) };
    const description = [finding.label, record.notes !== finding.label && record.notes].filter(Boolean).join("\n").slice(0, 4000);
    return { ...candidate, id, title: title.slice(0, 200), description, roomFindings: [item],
      category: preset?.category || candidate.category, priority, ...(preset ? { problemType: preset.id } : {}),
      ...(distinct.length ? { distinctFromIssueIds: distinct, distinctReason: (finding.description || finding.label).slice(0, 1000) } : {}),
      history: [{ ...candidate.history[0], priority, inspectionId: record.id, inspectionDate: record.date, findingDetails: [item] }],
    };
  });
}

/** Plan all changes against one locked state before the storage driver writes anything. */
export function prepareRoomInspection(candidate: Issue | undefined, record: RoomInspection, issues: Issue[], nextId = () => crypto.randomUUID() as string) {
  const issue = prepareRoomIssue(candidate, record, issues);
  const updates = new Map<string, RoomIssueLink[]>();
  for (const link of record.issueLinks || []) {
    if (!link.outcome) continue;
    const group = updates.get(link.issueId) || [];
    group.push(link);
    updates.set(link.issueId, group);
  }
  const updatedIssues: Issue[] = [];
  for (const [id, links] of updates) {
    const current = issues.find(item => item.id === id)!;
    const history = current.history || [];
    // A confirmed replay may read a newer version modified by another inspection.
    if (history.some(event => event.inspectionId === record.id)) continue;
    if (links.some(link => link.expectedVersion !== current.version))
      throw new Error(`La fiche « ${current.title} » a changé. Vérifiez sa nouvelle version puis confirmez l’association.`);
    const resolved = links.filter(link => link.outcome === "resolved");
    const resolvedKeys = new Set(resolved.map(link => targetFinding(current, link)?.key));
    const roomFindings = current.roomFindingsActive === false ? undefined : current.roomFindings?.map(finding => ({ ...finding,
      status: resolvedKeys.has(finding.key) ? "resolu" as const : issueFindingStatus(current, finding) }));
    const status = resolved.length ? aggregateFindingStatus(roomFindings || [], "resolu") : current.status;
    const note = links.map(link => {
      const association = record.issueAssociations?.find(item => item.key === link.key);
      return [association?.label || current.title, link.outcome === "resolved" ? "Résolu lors du contrôle" : "Toujours présent", link.note].filter(Boolean).join(" · ");
    }).join("\n");
    const event = { at: record.updatedAt, actor: record.actor, inspectionId: record.id, inspectionDate: record.date,
      ...(record.inspectedAt ? { inspectedAt: record.inspectedAt } : {}),
      note: [`Contrôle de la chambre ${record.room} du ${record.date.split("-").reverse().join("/")}.`, note, record.notes].filter(Boolean).join("\n"),
      status, priority: current.priority, assignee: current.assignee,
      ...(roomFindings?.length ? { findingStates: issueFindingStates({ roomFindings, status }) } : {}) };
    updatedIssues.push({ ...current, ...(roomFindings ? { roomFindings } : {}), status,
      updatedAt: record.updatedAt, version: current.version + 1, history: [...history, event] });
  }
  if (record.schemaVersion === 9)
    return { issue: undefined, createdIssues: separateFindings(record, issue, issues, nextId), updatedIssues };
  return { issue, updatedIssues };
}
