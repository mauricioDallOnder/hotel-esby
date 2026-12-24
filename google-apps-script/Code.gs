// Hôtel Contrôle — paste into the Apps Script project bound to your spreadsheet.
// Run setup() once, then deploy as a web app. Never put API_TOKEN in client code.
//https://script.google.com/macros/s/AKfycby8og5t12Q7D9_Nspi-CPu0j5bXygWcoCqPKeOP0sMy5mrRvQPkMfUd96cucJqrT7Xg/exec
const SPREADSHEET_ID = '1mF0nUV0FihRnNJD0V6KnK7iJAjUleksrW-sPZvSd61I';
const TABLES = { issues: 'Anomalies', inspections: 'Rondes', familyEvents: 'Absences et départs', roomInspections: 'Contrôles chambres', workEvents: 'Suivi quotidien', inventory: 'Inventaire', collective: 'Vie collective' };
const HEADERS = ['ID', 'Version', 'Date', 'Lieu / zone', 'Titre / inspecteur', 'Statut', 'Priorité', 'Responsable', 'Photo Drive', 'Modifié le'].concat(Array.from({length: 12}, (_, i) => 'Données ' + (i + 1)));

function setup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_TOKEN')) props.setProperty('API_TOKEN', Utilities.getUuid() + Utilities.getUuid());
  if (!props.getProperty('PHOTO_FOLDER_ID')) props.setProperty('PHOTO_FOLDER_ID', DriveApp.createFolder('Hôtel Contrôle - Photos privées').getId());
  Object.keys(TABLES).forEach(table_);
  setupRooms_();
  } finally { lock.releaseLock(); }
  // Retrieve API_TOKEN from Project Settings > Script properties, not public logs.
}
function table_(collection) {
  const headers = headers_(collection);
  const name = TABLES[collection];
  if (!name) throw new Error('Collection invalide.');
  const book = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    if (headers.length > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#153f37').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.hideColumns(11, 12);
  }
  if (headers.length > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  let existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  // Append-only upgrades preserve existing columns and every historical row.
  if (collection === 'roomInspections' || collection === 'inventory') {
    const firstMissing = existing.findIndex(value => !value);
    const firstExtension = collection === 'inventory' ? HEADERS.length : headers.indexOf('Poignée dégagée');
    if (firstMissing >= firstExtension && existing.slice(0, firstMissing).join('|') === headers.slice(0, firstMissing).join('|') && existing.slice(firstMissing).every(value => !value)) {
      sheet.getRange(1, firstMissing + 1, 1, headers.length - firstMissing).setValues([headers.slice(firstMissing)]).setFontWeight('bold');
      existing = headers;
    }
  }
  if (existing.join('|') !== headers.join('|')) throw new Error('En-têtes incompatibles dans ' + name + '. Ne modifiez pas la structure.');
  return sheet;
}
function records_(collection, source, requestedId) {
  const sheet = source || table_(collection);
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  let start = 2, length = count;
  // Loading a single photo only needs the ID column and its owner's record.
  if (requestedId) {
    const keys = sheet.getRange(2, 1, count, 1).getValues();
    const index = keys.findIndex(row => row[0] === requestedId);
    if (index < 0 || keys.some((row, i) => i !== index && row[0] === requestedId)) return [];
    start += index;
    length = 1;
  }
  const ids = new Set();
  return sheet.getRange(start, 1, length, HEADERS.length).getValues().filter(row => row[0]).map(row => {
    let record;
    try { record = JSON.parse(row.slice(10, 22).map(chunk => String(chunk).slice(1)).join('')); }
    catch (_) { throw new Error('Données illisibles dans ' + TABLES[collection] + '. Vérifiez les colonnes de données.'); }
    if (collection === 'issues' || collection === 'roomInspections' || collection === 'collective') {
      // Keep ambiguous history readable for reconciliation. Never pick an arbitrary copy for a write.
      if (((source || collection === 'collective') && ids.has(row[0])) || record.id !== row[0] || Number(row[1]) !== record.version)
        throw new Error('Identifiant en double ou version incohérente dans ' + TABLES[collection] + '. Faites vérifier la feuille avant de réessayer.');
      ids.add(row[0]);
    }
    return record;
  });
}
// A gallery can request several images. Read the one owning revision, not the entire work history.
function collectedItemPhotoIds_(eventId) {
  const sheet = table_('workEvents'), rows = sheet.getLastRow() - 1;
  if (rows < 1 || !/^[\da-f-]{36}$/i.test(eventId || '')) return [];
  const cell = sheet.getRange(2, 1, rows, 1).createTextFinder(eventId).matchEntireCell(true).findNext();
  if (!cell) return [];
  const chunks = sheet.getRange(cell.getRow(), 11, 1, 12).getValues()[0];
  const record = JSON.parse(chunks.map(chunk => String(chunk).slice(1)).join(''));
  return record.id === eventId && record.kind === 'collectedItem' ? record.photoIds || [] : [];
}
function json_(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function requestError_(message) { const error = new Error(message); error.code = 400; return error; }
// GET exposes only health. Private reads use POST so the API token stays out of URLs.
function doGet() { return json_({ ok: true, service: 'Hôtel Contrôle', version: 4 }); }
function doPost(e) {
  let lock;
  try {
    if (!e || !e.postData || e.postData.contents.length > 9000000) throw requestError_('Requête invalide.');
    let input;
    try { input = JSON.parse(e.postData.contents); } catch (_) { throw requestError_('Requête invalide.'); }
    if (!input || typeof input !== 'object') throw requestError_('Requête invalide.');
    const token = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
    if (!token || input.token !== token) return json_({ ok: false, code: 401, error: 'Accès refusé.' });
    if (input.collection === 'collective') throw requestError_('Collection réservée.');
    if (input.action === 'collectiveV1') {
      lock = LockService.getScriptLock(); lock.waitLock(20000);
      return collectiveAction_(input);
    }
    if (String(input.action || '').indexOf('laundryPush') === 0) return laundryPushAction_(input);
    if (input.action === 'list') return json_({ ok: true, data: { issues: records_('issues'), inspections: records_('inspections'), familyEvents: records_('familyEvents'), roomInspections: records_('roomInspections'), workEvents: records_('workEvents'), maxIssuePhotos: 3, entryVersion: 4, deletedFamilyEventIds: deletedAbsences_() } });
    if (input.action === 'photo' || input.action === 'collectedItemPhoto') {
      const collection = ['roomInspections', 'inventory'].includes(input.collection) ? input.collection : 'issues';
      const index = input.index === undefined ? 0 : input.index;
      if (!Number.isInteger(index) || index < 0 || index >= 3) return json_({ ok: false, code: 404, error: 'Photo introuvable.' });
      const photoIds = input.action === 'collectedItemPhoto' ? collectedItemPhotoIds_(input.issueId)
        : photoIds_(records_(collection, null, input.issueId).find(item => item.id === input.issueId) || {});
      if (!photoIds[index]) return json_({ ok: false, code: 404, error: 'Photo introuvable.' });
      const file = DriveApp.getFileById(photoIds[index]);
      return json_({ ok: true, data: { base64: Utilities.base64Encode(file.getBlob().getBytes()) } });
    }
    if (['listInventory', 'commitInventory', 'commitInventoryV2', 'commitInventoryV3'].includes(input.action)) {
      lock = LockService.getScriptLock(); lock.waitLock(20000);
      const inventory = records_('inventory');
      if (input.action === 'listInventory') return json_({ ok: true, data: inventory });
      return commitInventory_(inventory, input);
    }
    if (input.collection === 'inventory') throw requestError_('Utilisez commitInventory.');
    if (input.action === 'importOccupancy') {
      const rooms = ROOM_GROUPS.flatMap(group => group.rooms);
      if (!Array.isArray(input.records) || !input.records.length || input.records.length > rooms.length ||
          input.records.some(record => !record || !rooms.includes(record.room)))
        throw requestError_('Liste de chambres invalide.');
      const currentDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      if (input.records.some(record => record.date > currentDay))
        throw requestError_('La date de début de la fiche de séjours ne peut pas être dans le futur.');
      lock = LockService.getScriptLock(); lock.waitLock(20000);
      const plan = WorkLogic.planOccupancyImport(input.records, records_('workEvents'));
      if (plan.error) return json_({ ok: false, code: 409, error: plan.error });
      if (!plan.replay) {
        const sheet = table_('workEvents');
        const rows = plan.records.map(record => ({ values: recordRow_('workEvents', record, true)
          .map(value => ({ userEnteredValue: { stringValue: String(value) } })) }));
        Sheets.Spreadsheets.batchUpdate({ requests: [{ appendCells: {
          sheetId: sheet.getSheetId(), rows, fields: 'userEnteredValue'
        } }] }, SPREADSHEET_ID);
      }
      return json_({ ok: true, data: { records: plan.records } });
    }
    if (input.action === 'deleteEntry') {
      if (input.collection !== 'familyEvents' || !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(input.id || '')) throw requestError_('Suppression invalide.');
      lock = LockService.getScriptLock(); lock.waitLock(20000);
      const current = records_('familyEvents').find(record => record.id === input.id);
      const deleted = deletedAbsences_().includes(input.id);
      if (!current && !deleted) return json_({ ok: false, code: 404, error: 'Absence introuvable.' });
      if (current && current.kind !== 'absence') throw requestError_('Seules les absences peuvent être supprimées.');
      if (!deleted) {
        const tombstones = deletionTable_();
        tombstones.getRange(tombstones.getLastRow() + 1, 1, 1, 2).setValues([[input.id, new Date().toISOString()]]);
        SpreadsheetApp.flush();
      }
      if (current) {
        const sheet = table_('familyEvents');
        const row = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().findIndex(row => row[0] === input.id);
        if (row < 0) throw requestError_('Absence introuvable.');
        sheet.deleteRow(row + 2);
        SpreadsheetApp.flush();
      }
      return json_({ ok: true, data: { deleted: true, id: input.id } });
    }
    const multiRoom = input.action === 'commitRoomInspectionV7';
    const recoveringIssue = input.action === 'recoverRoomIssueV1';
    const issueCommit = input.action === 'commitIssueV4' || recoveringIssue;
    if (!multiRoom && !recoveringIssue && !['commit', 'commitIssueV2', 'commitIssueV3', 'commitIssueV4', 'commitEntry', 'commitRoomInspection', 'commitRoomInspectionV2', 'commitRoomInspectionV3', 'commitRoomInspectionV4', 'commitRoomInspectionV5', 'commitRoomInspectionV6', 'commitWorkEvent', 'commitWorkEventV2', 'commitCollectedItemPhotos', 'commitCafardFollowupV2', 'commitCafardFollowupV3', 'commitLaundryCycle', 'commitLaundryCycleV2', 'commitLaundryCycleV3'].includes(input.action)) throw requestError_('Action invalide.');
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    const isLaundry = ['commitLaundryCycle', 'commitLaundryCycleV2', 'commitLaundryCycleV3'].includes(input.action);
    const atomicRoom = multiRoom || input.action === 'commitRoomInspectionV5' || input.action === 'commitRoomInspectionV6';
    if (input.collection === 'roomInspections' && input.record && multiRoom !== (input.record.schemaVersion === 9))
      throw requestError_('Utilisez la version du checklist correspondant à cet envoi.');
    if (!multiRoom && input.collection === 'roomInspections' && input.record && (input.record.inventoryEquipment || input.record.schemaVersion >= 8) &&
        input.action !== 'commitRoomInspectionV6') throw requestError_('Utilisez commitRoomInspectionV6.');
    const isRoom = atomicRoom || ['commitRoomInspection', 'commitRoomInspectionV2', 'commitRoomInspectionV3', 'commitRoomInspectionV4'].includes(input.action);
    const isCafard = ['commitCafardFollowupV2', 'commitCafardFollowupV3'].includes(input.action);
    const isItemPhotos = input.action === 'commitCollectedItemPhotos';
    const isWork = isItemPhotos || ['commitWorkEvent', 'commitWorkEventV2'].includes(input.action);
    const isEntry = input.action === 'commitEntry' || isRoom || isWork || isCafard || isLaundry;
    if ((issueCommit || ['commitIssueV2', 'commitIssueV3'].includes(input.action)) && input.collection !== 'issues') throw requestError_('Collection invalide.');
    if (input.collection === 'issues' && input.record && input.record.problemType !== undefined && !issueCommit && input.action !== 'commitIssueV3') throw requestError_('Utilisez commitIssueV4.');
    if (input.collection === 'issues' && input.record && (input.operation || input.record.distinctFromIssueIds !== undefined || input.record.roomFindingsActive !== undefined || (input.record.roomFindings || []).some(item => item.status !== undefined)) && !issueCommit) throw requestError_('Utilisez commitIssueV4.');
    if (input.operation && (!input.record || !/^[\da-f-]{36}$/i.test(input.operation.id || '') || !/^[a-f0-9]{64}$/.test(input.operation.hash || '') || !Array.isArray(input.record.history) || !input.record.history.some(event => event.commandId === input.operation.id && event.commandHash === input.operation.hash))) throw requestError_('Confirmation de commande invalide.');
    if (input.collection === 'roomInspections' && input.record && !atomicRoom) {
      if (input.record.schemaVersion >= 7 || (input.record.issueLinks || []).some(link => link.outcome)) throw requestError_('Utilisez commitRoomInspectionV5.');
      if (input.record.problemDetails !== undefined && !['commitRoomInspectionV3', 'commitRoomInspectionV4'].includes(input.action)) throw requestError_('Utilisez commitRoomInspectionV3.');
      if (((input.record.schemaVersion || 1) >= 6 || (input.record.checks || []).some(check => check.key === 'room_clutter')) && input.action !== 'commitRoomInspectionV4') throw requestError_('Utilisez commitRoomInspectionV4.');
    }
    if (isCafard && (input.collection !== 'workEvents' || !input.record || input.record.kind !== 'cafardFollowup')) throw requestError_('Suivi des cafards invalide.');
    if (input.collection === 'workEvents' && input.record && input.record.cafardObservationId !== undefined && !isCafard) throw requestError_('Utilisez commitCafardFollowupV2.');
    if (isWork && input.collection !== 'workEvents') throw requestError_('Collection invalide.');
    if (input.collection === 'workEvents' && input.record && input.record.expectedPreviousEventId !== undefined && !['commitWorkEventV2', 'commitCollectedItemPhotos', 'commitCafardFollowupV3', 'commitLaundryCycleV3'].includes(input.action)) throw requestError_('Utilisez la version protégée de cette action.');
    if (input.collection === 'workEvents' && input.record &&
        ('photoIds' in input.record || 'photoId' in input.record || 'photosData' in input.record || input.photoData || (!isItemPhotos && input.photosData && input.photosData.length)))
      throw requestError_('Pièces jointes de suivi invalides.');
    if (isItemPhotos && (!input.record || input.record.kind !== 'collectedItem' || !Array.isArray(input.photosData) || !input.photosData.length))
      throw requestError_('Photos d’objet récupéré attendues.');
    if (isLaundry && (input.collection !== 'workEvents' || !input.record || input.record.kind !== 'laundryCycle')) throw requestError_('Cycle de lingerie invalide.');
    if (input.collection === 'workEvents' && input.record && input.record.kind === 'laundryCycle' && !isLaundry) throw requestError_('Utilisez commitLaundryCycleV2.');
    // Old clients keep their original payloads, while plans and extensions must
    // use a versioned action that an old deployment rejects before writing.
    if (input.action === 'commitLaundryCycle' && (input.record.laundryEndsAt !== undefined || input.record.laundryAddedMinutes !== undefined)) throw requestError_('Utilisez commitLaundryCycleV2.');
    if (isRoom && input.collection !== 'roomInspections') throw requestError_('Collection invalide.');
    if (isEntry && !['familyEvents', 'roomInspections', 'workEvents'].includes(input.collection)) throw requestError_('Collection invalide.');
    if (!isEntry && ['familyEvents', 'roomInspections', 'workEvents'].includes(input.collection)) throw requestError_('Utilisez commitEntry.');
    if (isEntry && (input.expectedVersion !== 0 || !/^[a-f0-9]{64}$/.test(input.record && input.record.submissionHash))) throw requestError_('Enregistrement invalide.');
    const sheet = table_(input.collection);
    const record = input.record;
    if (!record || !/^[\da-f-]{36}$/i.test(record.id) || !Number.isInteger(input.expectedVersion) || record.version !== input.expectedVersion + 1) throw requestError_('Enregistrement invalide.');
    const records = records_(input.collection, sheet);
    const current = records.find(item => item.id === record.id);
    if (recoveringIssue && (!input.operation || input.expectedVersion !== 1 || record.status !== 'resolu' ||
        !input.recoveryInspection || input.recoveryInspection.id !== record.id || record.history.length !== 2 ||
        record.history[1].commandId !== input.operation.id || input.photoData || (input.photosData || []).length))
      throw requestError_('Résolution depuis le contrôle invalide.');
    if (issueCommit && input.operation && current) {
      const accepted = (current.history || []).find(event => event.commandId === input.operation.id);
      if (accepted) {
        if (accepted.commandHash !== input.operation.hash) return json_({ ok: false, code: 409, error: 'Cette demande existe avec un contenu différent. Actualisez la fiche.' });
        return json_({ ok: true, data: { collection: 'issues', record: current } });
      }
    }
    if (input.collection === 'familyEvents' && deletedAbsences_().includes(record.id)) return json_({ ok: false, code: 409, error: 'Cette absence a été supprimée.' });
    if (isEntry && current && current.submissionHash === record.submissionHash) {
      if (atomicRoom) {
        const issues = records_('issues');
        return json_({ ok: true, data: { collection: 'roomInspections', record: current,
          createdIssues: multiRoom ? RoomIssueMatching.createdInspectionIssues(current, issues) : undefined,
          issue: !multiRoom && current.createdIssue ? issues.find(issue => issue.id === current.id) : undefined,
          updatedIssues: issues.filter(issue => (current.issueLinks || []).some(link => link.outcome && link.issueId === issue.id)) } });
      }
      if (input.collection === 'roomInspections') {
        const migrated = current.issueSyncVersion !== 2;
        // Historical same-ID anomalies must retain their existing identity.
        const previous = records_('issues').find(item => item.id === current.id);
        if (migrated) {
          // This inspection was already accepted before a decision was stored.
          // Its retry is a receipt, not a new opportunity to create a repair
          // under today's matching rules or to validate a now-stale link.
          current.issueSyncVersion = 2; current.createdIssue = !!previous;
          current.relatedIssueIds = current.relatedIssueIds || [];
          current.newIssueFindingKeys = previous ? (previous.roomFindings || []).map(f => f.key) : [];
        }
        input.issue = RoomIssueMatching.prepareRoomIssue(input.issue, current, records_('issues'));
        if (migrated) writeRecord_('roomInspections', current, true, current);
      }
      return json_({ ok: true, data: { collection: input.collection, record: current, issue: syncRoomIssue_(input, current) } });
    }
    let recoverySource;
    if (recoveringIssue && !current) {
      recoverySource = RoomIssueMatching.originalIssueInspection(records_('roomInspections'), record.id);
      if (!recoverySource || JSON.stringify(recoverySource) !== JSON.stringify(input.recoveryInspection))
        return json_({ ok: false, code: 404, reason: 'issue_not_found', error: 'Anomalie introuvable.' });
    }
    if ((recoveringIssue && current) || (current ? current.version : recoverySource ? 1 : 0) !== input.expectedVersion)
      return json_({ ok: false, code: 409, error: 'Modifié par un autre utilisateur. Actualisez avant de réessayer.' });
    if (input.collection === 'inspections' && current && current.completed) throw requestError_('Ronde déjà terminée.');
    if (input.collection === 'issues') {
      const distinctionError = RoomIssueMatching.validateIssueDistinction(record, records, current);
      if (distinctionError) return json_({ ok: false, code: 409, error: distinctionError });
    }
    if (input.collection === 'issues' && RoomIssueMatching.shouldCheckIssueDuplicate(record, current)) {
      if (RoomIssueMatching.isCafardTechnicalReport(record) && (!current || current.status === 'resolu' || !RoomIssueMatching.isCafardTechnicalReport(current)))
        return json_({ ok: false, code: 409, error: RoomIssueMatching.cafardTechnicalReportMessage() });
      const duplicate = RoomIssueMatching.findDuplicateOpenIssue(record, records);
      if (duplicate) return json_({ ok: false, code: 409, error: RoomIssueMatching.duplicateRoomIssueMessage(duplicate) });
    }
    if (input.collection === 'workEvents') {
      const observations = record.kind === 'cafardFollowup' && record.cafardObservationId !== undefined ? records_('roomInspections') : [];
      const needsFamily = record.kind === 'familyComment';
      const conflict = WorkLogic.validateWorkPredecessor(record, records, true) || WorkLogic.validateWorkEntry(record, records,
        needsFamily ? records_('familyEvents') : [], needsFamily ? deletedAbsences_() : [], observations);
      if (conflict) return json_({ ok: false, code: 409, error: conflict });
    }
    let roomPlan, anomalies, existingIssues;
    if (input.collection === 'roomInspections') {
      if (record.inventoryEquipment) {
        const conflict = RoomIssueMatching.validateInspectionInventory(record, records_('inventory'));
        if (conflict) return json_({ ok: false, code: 409, error: conflict });
      }
      try {
        anomalies = table_('issues');
        existingIssues = records_('issues', anomalies);
        roomPlan = RoomIssueMatching.prepareRoomInspection(input.issue, record, existingIssues, () => Utilities.getUuid());
        input.issue = roomPlan.issue;
      } catch (error) { return json_({ ok: false, code: 409, error: String(error.message || error) }); }
    }
    // The trusted Next.js server validates the full business schema before commit.
    // The token must only be shared with that server.
    if (input.collection === 'issues' || input.collection === 'roomInspections' || isItemPhotos) {
      record.photoIds = current ? photoIds_(current) : recoverySource ? photoIds_(recoverySource) : [];
      const photos = (input.photoData ? [input.photoData] : []).concat(input.photosData || []);
      if (photos.length > 3 || photos.some(photo => typeof photo !== 'string' || photo.length > (isItemPhotos ? 500000 : 2800000) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))) throw requestError_('Maximum 3 photos JPEG valides.');
      if (photos.length) {
        if (current) throw requestError_('Photos déjà enregistrées.');
        const folderId = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID');
        const folder = DriveApp.getFolderById(folderId);
        // Deterministic name reuses a file left by a timed-out save.
        record.photoIds = photos.map((photo, index) => {
          const filename = (isItemPhotos ? 'item-' : '') + record.id + '-' + (isEntry ? record.submissionHash + '-' : input.operation ? input.operation.hash + '-' : '') + index + '.jpg';
          const files = folder.getFilesByName(filename);
          return files.hasNext() ? files.next().getId() : folder.createFile(Utilities.newBlob(Utilities.base64Decode(photo.split(',')[1]), 'image/jpeg', filename)).getId();
        });
      }
      if (!isItemPhotos) record.photoId = record.photoIds[0] || null;
    }
    if (atomicRoom) {
      const issue = roomPlan.issue;
      const created = roomPlan.createdIssues || (issue ? [issue] : []);
      for (const item of created) { item.photoIds = record.photoIds; item.photoId = record.photoId; }
      if (created.length || roomPlan.updatedIssues.length)
        writeRoomBatch_(record, created, roomPlan.updatedIssues, sheet, anomalies, existingIssues);
      else writeRecord_('roomInspections', record, true, null);
      return json_({ ok: true, data: { collection: 'roomInspections', record, issue, createdIssues: roomPlan.createdIssues, updatedIssues: roomPlan.updatedIssues } });
    }
    writeRecord_(input.collection, record, isEntry, current);
    const issue = syncRoomIssue_(input, record);
    return json_({ ok: true, data: isEntry ? { collection: input.collection, record: record, issue: issue } : issueCommit ? { collection: 'issues', record: record } : { id: record.id, version: record.version } });
  } catch (error) { return json_({ ok: false, code: error.code === 400 ? 400 : 503, error: String(error.message || error) }); }
  finally { if (lock && lock.hasLock()) lock.releaseLock(); }
}
// Called under the same script lock. A retry repairs a partial write and never
// overwrites an anomaly that has already been assigned or resolved.
function syncRoomIssue_(input, record) {
  if (input.collection !== 'roomInspections' || !input.issue) return;
  const current = records_('issues').find(item => item.id === record.id);
  if (current) return current;
  const issue = Object.assign({}, input.issue, { id: record.id, photoIds: photoIds_(record), photoId: record.photoId });
  if (issue.version !== 1) throw new Error('Anomalie de chambre invalide.');
  writeRecord_('issues', issue, false, null);
  return issue;
}
function commitInventory_(records, input) {
  const command = input.command;
  const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
  if (!command || !['create', 'move', 'setCommissionedOn'].includes(command.action) || !uuid.test(command.id) ||
      !/^[a-f0-9]{64}$/.test(input.hash) || typeof command.actor !== 'string' || !command.actor.trim() || command.actor.length > 200)
    throw requestError_('Équipement ou auteur invalide.');
  if (command.action !== 'setCommissionedOn' && !(command.room === null || command.room === InventoryLogic.receptionLocation ||
      ROOM_GROUPS.some(group => group.rooms.includes(command.room)))) throw requestError_('Emplacement invalide.');
  if ((command.action === 'setCommissionedOn' || command.commissionedOn !== undefined) &&
      (input.action !== 'commitInventoryV3' || command.action === 'move')) throw requestError_('Commande de mise en service invalide.');
  if (command.notes !== undefined && (typeof command.notes !== 'string' || command.notes.length > InventoryLogic.inventoryNotesLimit))
    throw requestError_('Observations invalides.');
  if (command.action === 'create' && (!['microwave', 'fridge'].includes(command.kind) ||
      typeof command.photoData !== 'string' || command.photoData.length > 500000 ||
      !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(command.photoData))) throw requestError_('Photo ou catégorie invalide.');
  if (command.action !== 'create' && (!uuid.test(command.operationId) || !Number.isInteger(command.expectedVersion) || command.expectedVersion < 1))
    throw requestError_('Modification invalide.');
  const plan = InventoryLogic.planInventory(records, command, input.hash, new Date().toISOString());
  if (plan.error) return json_({ ok: false, code: plan.code, error: plan.error });
  if (!plan.replay) {
    if (command.action === 'create') {
      const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID'));
      const filename = 'inventory-' + command.id + '-' + input.hash + '.jpg';
      const files = folder.getFilesByName(filename);
      plan.record.photoId = files.hasNext() ? files.next().getId() :
        folder.createFile(Utilities.newBlob(Utilities.base64Decode(command.photoData.split(',')[1]), 'image/jpeg', filename)).getId();
    }
    writeRecord_('inventory', plan.record, false, command.action !== 'create');
  }
  return json_({ ok: true, data: plan.record });
}
function recordRow_(collection, record, isEntry) {
    const serialized = JSON.stringify(record);
    if (serialized.length > 420000) throw requestError_('Historique trop volumineux.');
    const chunks = Array.from({length: 12}, (_, i) => serialized.slice(i * 35000, (i + 1) * 35000));
    const safe = value => { const str = String(value == null ? '' : value); return /^[=+\-@]/.test(str) ? "'" + str : str; };
    let row = [record.id, record.version, record.date, record.location || record.area, record.title || record.inspector, record.status || (record.completed ? 'Terminée' : 'Brouillon'), record.priority || '', record.assignee || '', photoIds_(record).map(id => 'https://drive.google.com/file/d/' + id + '/view').join('\n'), record.updatedAt].map(safe).concat(chunks.map(chunk => 'j' + chunk));
    if (isEntry && collection !== 'workEvents') {
      const photos = photoIds_(record).map(id => 'https://drive.google.com/file/d/' + id + '/view').join('\n');
      const visible = collection === 'familyEvents'
        ? [record.id, record.version, record.date, record.room, record.family, record.kind === 'absence' ? 'Absence' : 'Départ', record.actor, record.notes, photos, record.updatedAt]
        : [record.id, record.version, record.date, record.room, record.actor, record.condition, record.cleaning, record.notes, photos, record.updatedAt];
      const extra = collection === 'familyEvents' ? [record.returnDate || ''] : [record.carpet, record.carpetNotes, record.microwave].concat(ROOM_CHECK_KEYS.map(key => {
        const check = record.checks.find(c => c.key === key);
        if (!check) return '';
        if (key === 'radiator_clear') return check.result === 'ok' ? 'Libre' : check.result === 'probleme' ? 'Caché' : check.result;
        if (key === 'room_clutter') return check.result === 'ok' ? 'Non' : check.result === 'probleme' ? 'Oui' : check.result;
        return check.result;
      }));
      row = visible.map(safe).concat(chunks.map(chunk => 'j' + chunk), extra.map(safe));
    }
    if (collection === 'inventory') {
      const changes = record.commissioningChanges || [];
      const latestChange = changes[changes.length - 1];
      const last = latestChange && latestChange.version === record.version ? latestChange : record.history[record.history.length - 1];
      const location = record.room === InventoryLogic.receptionLocation ? 'Réception' : record.room || 'Réserve';
      row = [record.id, record.version, record.number, location, InventoryLogic.inventoryKindLabels[record.kind],
        record.history[0].at, record.history.length - 1, last.actor, 'https://drive.google.com/file/d/' + record.photoId + '/view', last.at]
        .map(safe).concat(chunks.map(chunk => 'j' + chunk), record.commissionedOn === null ? 'Pas encore mis en service' : record.commissionedOn || '');
    }
    if (collection === 'workEvents') {
      const photos = photoIds_(record).map(id => 'https://drive.google.com/file/d/' + id + '/view').join('\n');
      row = [record.id, record.version, record.date, record.room || '', record.notes, record.kind, '', record.actor, photos, record.updatedAt].map(safe).concat(chunks.map(chunk => 'j' + chunk));
    }
    if (collection === 'collective') {
      // Only technical metadata in the visible columns. The workbook itself must stay private.
      const kind = {observation:'Observation', verification:'Vérification', removed:'Suppression'}[record.kind];
      row = [record.id, record.version, kind, '', '', '', '', '', '', record.updatedAt].map(safe).concat(chunks.map(chunk => 'j' + chunk));
    }
    return row;
}
function writeRecord_(collection, record, isEntry, current) {
    const sheet = table_(collection), row = recordRow_(collection, record, isEntry);
    if (collection === 'issues' && current) {
      const positions = issuePositions_(sheet);
      const requests = issueUpdates_(sheet, positions, record, current);
      commitIssueCells_(requests);
      return;
    }
    const rowNumber = current ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().findIndex(row => row[0] === record.id) + 2 : sheet.getLastRow() + 1;
    if (rowNumber < 2) throw new Error('La ligne à modifier est introuvable.');
    sheet.getRange(rowNumber, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    SpreadsheetApp.flush();
}
// All rows are validated and committed together by Sheets. The script lock
// covers the version checks and batch write, including ordinary issue edits.
function issuePositions_(sheet) {
  const count = sheet.getLastRow() - 1, positions = new Map();
  if (count > 0) sheet.getRange(2, 1, count, 2).getValues().forEach(([id, version], index) => {
    if (!id) return;
    if (positions.has(id)) throw new Error('Identifiant en double dans Anomalies. Faites vérifier la feuille.');
    positions.set(id, { rowIndex: index + 1, version: Number(version) });
  });
  return positions;
}
function sheetCells_(row) {
  return { values: row.map(value => ({ userEnteredValue: { stringValue: String(value) } })) };
}
function issueUpdates_(sheet, positions, record, previous) {
  const position = positions.get(record.id);
  if (!previous || !position || position.version !== previous.version || record.version !== previous.version + 1)
    throw new Error('La fiche a changé ou est introuvable. Actualisez les problèmes avant de réessayer.');
  const before = recordRow_('issues', previous, false), after = recordRow_('issues', record, false);
  const range = sheet.getRange(position.rowIndex + 1, 1, 1, after.length);
  const formulas = range.getFormulas()[0];
  const requests = [];
  for (let start = 1; start < after.length;) {
    if (before[start] === after[start]) { start++; continue; }
    let end = start;
    while (end < after.length && before[end] !== after[end]) {
      if (formulas[end]) throw new Error('Une formule empêche la mise à jour. Faites vérifier la feuille Anomalies.');
      end++;
    }
    requests.push({ updateCells: { start: { sheetId: sheet.getSheetId(), rowIndex: position.rowIndex, columnIndex: start },
      rows: [sheetCells_(after.slice(start, end))], fields: 'userEnteredValue' } });
    start = end;
  }
  return requests;
}
function writeRoomBatch_(inspection, created, updates, controls, anomalies, existing) {
  const append = (sheet, collection, records) => ({ appendCells: {
    sheetId: sheet.getSheetId(), rows: records.map(record => sheetCells_(recordRow_(collection, record, collection === 'roomInspections'))),
    fields: 'userEnteredValue' } });
  const requests = [append(controls, 'roomInspections', [inspection])];
  const byId = new Map(existing.map(issue => [issue.id, issue]));
  if (created.some(issue => byId.has(issue.id))) throw new Error('Le numéro de la nouvelle anomalie existe déjà.');
  if (created.length) requests.push(append(anomalies, 'issues', created));
  if (updates.length) {
    const positions = issuePositions_(anomalies);
    for (const updated of updates) requests.push(...issueUpdates_(anomalies, positions, updated, byId.get(updated.id)));
  }
  commitIssueCells_(requests);
}
function commitIssueCells_(requests) {
  SpreadsheetApp.flush();
  if (typeof Sheets === 'undefined') throw new Error('Activez le service Google Sheets API v4 dans Apps Script et redéployez le script pour synchroniser le contrôle et ses anomalies.');
  let response;
  try { response = Sheets.Spreadsheets.batchUpdate({ requests }, SPREADSHEET_ID); }
  catch (_) { throw new Error('Échec de l’écriture du contrôle et de ses anomalies dans Google Sheets. Réessayez le même envoi.'); }
  if (!response || (response.replies || []).length !== requests.length)
    throw new Error('Google Sheets n’a pas confirmé l’enregistrement du contrôle et de ses anomalies. Réessayez le même envoi.');
}
function photoIds_(record) {
  return record.photoIds && record.photoIds.length ? record.photoIds : record.photoId ? [record.photoId] : [];
}

// Keep installed legacy triggers callable. Closing a case must never delete its evidence.
function cleanResolvedIssuePhotos() {
  return 0;
}

// Device capabilities and delivery leases are private server data. This sheet
// is deliberately absent from TABLES and from the ordinary list response.
const LAUNDRY_PUSH_SHEET = 'Notifications lingerie';
const LAUNDRY_PUSH_HEADERS = ['Type', 'ID', 'Données', 'Mis à jour'];
function laundryPushTable_() {
  const book = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = book.getSheetByName(LAUNDRY_PUSH_SHEET);
  if (!sheet) {
    sheet = book.insertSheet(LAUNDRY_PUSH_SHEET);
    sheet.getRange(1, 1, 1, 4).setValues([LAUNDRY_PUSH_HEADERS]);
    sheet.setFrozenRows(1);
  }
  if (sheet.getRange(1, 1, 1, 4).getValues()[0].join('|') !== LAUNDRY_PUSH_HEADERS.join('|'))
    throw new Error('En-têtes incompatibles dans Notifications lingerie.');
  return sheet;
}
function laundryPushState_(sheet, now) {
  const state = { subscriptions: [], deliveries: [] };
  const seen = new Set();
  const rows = sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  rows.filter(row => row[0] || row[1] || row[2]).forEach(row => {
    const type = row[0], id = String(row[1]), serialized = String(row[2]);
    if (!['subscription', 'delivery'].includes(type) || !/^[a-f0-9]{64}$/.test(id) || serialized[0] !== 'j' || seen.has(type + ':' + id))
      throw new Error('Données de notification incompatibles.');
    seen.add(type + ':' + id);
    const value = JSON.parse(serialized.slice(1));
    if (!value || value.id !== id) throw new Error('Données de notification incompatibles.');
    if (type === 'subscription') {
      if (!value.subscription || !Number.isFinite(Date.parse(value.createdAt)) || !Number.isFinite(Date.parse(value.updatedAt)))
        throw new Error('Abonnement de notification incompatible.');
      const expiration = value.subscription.expirationTime;
      if (expiration == null || expiration > now) state.subscriptions.push(value);
    } else {
      const expires = Date.parse(value.expiresAt);
      if (!Number.isFinite(expires)) throw new Error('Suivi de notification incompatible.');
      // Keep sent IDs long enough to cover overlapping dispatches and retries.
      if (now < expires + 60 * 60000) state.deliveries.push(value);
    }
  });
  return state;
}
function writeLaundryPushState_(sheet, state) {
  const rows = [LAUNDRY_PUSH_HEADERS].concat(
    state.subscriptions.map(item => ['subscription', item.id, 'j' + JSON.stringify(item), item.updatedAt]),
    state.deliveries.map(item => ['delivery', item.id, 'j' + JSON.stringify(item), item.updatedAt])
  );
  // One padded write replaces this private table without clearing it first.
  const size = Math.max(rows.length, sheet.getLastRow());
  while (rows.length < size) rows.push(['', '', '', '']);
  if (size > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), size - sheet.getMaxRows());
  sheet.getRange(1, 1, size, 4).setNumberFormat('@').setValues(rows);
  SpreadsheetApp.flush();
}
function laundryPushHash_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(byte => ('0' + (byte & 255).toString(16)).slice(-2)).join('');
}
function laundryPushEndpoint_(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  const match = /^https:\/\/([^/?#]+)(\/[^#]+)$/.exec(value);
  if (!match) return false;
  const host = match[1].replace(/:443$/, '').toLowerCase();
  return host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' || host === 'web.push.apple.com'
    || /^[a-z0-9-]+\.push\.apple\.com$/.test(host) || /^[a-z0-9-]+\.notify\.windows\.com$/.test(host);
}
function laundryPushSubscription_(input, id, now) {
  if (!input || !laundryPushEndpoint_(input.endpoint) || !/^[a-f0-9]{64}$/.test(id || '') || laundryPushHash_(input.endpoint) !== id
    || !input.keys || !/^[A-Za-z0-9_-]{87}$/.test(input.keys.p256dh || '') || !/^[A-Za-z0-9_-]{22}$/.test(input.keys.auth || '')
    || (input.expirationTime != null && (!Number.isFinite(input.expirationTime) || input.expirationTime <= now)))
    throw requestError_('Abonnement de notification invalide ou expiré.');
  return { endpoint: input.endpoint, expirationTime: input.expirationTime == null ? null : input.expirationTime,
    keys: { p256dh: input.keys.p256dh, auth: input.keys.auth } };
}
function laundryPushTime_(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) throw requestError_('Date de notification invalide.');
  return time;
}
function laundryPushRequest_(request) {
  if (!request || !/^[a-f0-9]{64}$/.test(request.id || '')
    || !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(request.cycleId || '')
    || !['soon', 'finished'].includes(request.stage)) throw requestError_('Notification invalide.');
  laundryPushTime_(request.expiresAt);
}
function laundryPushAction_(input) {
  if (input.action === 'laundryPushStatus') {
    const props = PropertiesService.getScriptProperties();
    const last = props.getProperty('LAUNDRY_PUSH_LAST_RUN_AT');
    return json_({ ok: true, data: {
      configured: props.getProperty('LAUNDRY_PUSH_ENABLED') === '1' && !!laundryAppOrigin_(props.getProperty('LAUNDRY_APP_URL')) && !!props.getProperty('API_TOKEN'),
      ...(last && Number.isFinite(Date.parse(last)) ? { lastRunAt: last } : {})
    } });
  }
  if (!['laundryPushSave', 'laundryPushDelete', 'laundryPushList', 'laundryPushClaim', 'laundryPushComplete'].includes(input.action))
    throw requestError_('Action invalide.');
  const now = ['laundryPushClaim', 'laundryPushComplete'].includes(input.action) ? laundryPushTime_(input.now) : Date.now();
  const nowISO = new Date(now).toISOString();
  if (input.action === 'laundryPushClaim') {
    if (!Array.isArray(input.requests) || input.requests.length > 300) throw requestError_('Trop de notifications à traiter.');
    input.requests.forEach(laundryPushRequest_);
  }
  if (input.action === 'laundryPushComplete') {
    if (!Array.isArray(input.results) || input.results.length > 50 || input.results.some(result => !result || !/^[a-f0-9]{64}$/.test(result.id || '')
      || !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(result.leaseToken || '') || !['sent', 'retry'].includes(result.outcome)))
      throw requestError_('Résultat de notification invalide.');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = laundryPushTable_(), state = laundryPushState_(sheet, now);
    let data;
    if (input.action === 'laundryPushSave') {
      const subscription = laundryPushSubscription_(input.subscription, input.id, now);
      const index = state.subscriptions.findIndex(item => item.id === input.id);
      if (index < 0 && state.subscriptions.length >= 50) return json_({ ok: false, code: 409, error: 'Limite de 50 appareils atteinte. Désactivez les notifications sur un ancien appareil.' });
      const stored = { id: input.id, subscription: subscription, createdAt: index < 0 ? nowISO : state.subscriptions[index].createdAt, updatedAt: nowISO };
      if (index < 0) state.subscriptions.push(stored); else state.subscriptions[index] = stored;
      data = { id: input.id };
    } else if (input.action === 'laundryPushDelete') {
      if (!laundryPushEndpoint_(input.endpoint)) throw requestError_('Abonnement de notification invalide.');
      const id = laundryPushHash_(input.endpoint);
      state.subscriptions = state.subscriptions.filter(item => item.id !== id);
      data = { removed: true };
    } else if (input.action === 'laundryPushList') {
      data = state.subscriptions;
    } else if (input.action === 'laundryPushClaim') {
      const current = [...WorkLogic.latestWork(records_('workEvents'), 'laundryCycle').values()];
      const deliveries = new Map(state.deliveries.map(item => [item.id, item]));
      const granted = [];
      for (const request of input.requests) {
        if (granted.length >= 50) break;
        const previous = deliveries.get(request.id);
        if (previous && (previous.sentAt || Date.parse(previous.leaseUntil) > now || previous.cycleId !== request.cycleId || previous.stage !== request.stage)) continue;
        const cycle = current.find(item => item.laundryCycleId === request.cycleId && item.laundryStatus === 'en_cours');
        const end = cycle ? Date.parse(WorkLogic.getLaundryEndsAt(cycle)) : NaN;
        const begins = request.stage === 'soon' ? end - 10 * 60000 : end;
        const expires = request.stage === 'soon' ? end : end + 15 * 60000;
        const requestedExpiry = Date.parse(request.expiresAt);
        if (!Number.isFinite(end) || now < begins || now >= expires || requestedExpiry <= now || requestedExpiry !== expires) continue;
        if (request.stage === 'soon' && cycle.laundryAddedMinutes !== undefined && Date.parse(cycle.occurredAt) > begins) continue;
        const leaseToken = Utilities.getUuid();
        const delivery = { id: request.id, cycleId: request.cycleId, stage: request.stage, expiresAt: request.expiresAt,
          leaseToken: leaseToken, leaseUntil: new Date(now + 2 * 60000).toISOString(), sentAt: null, updatedAt: nowISO };
        deliveries.set(request.id, delivery);
        granted.push({ id: request.id, leaseToken: leaseToken });
      }
      state.deliveries = [...deliveries.values()];
      data = granted;
    } else {
      for (const result of input.results) {
        const delivery = state.deliveries.find(item => item.id === result.id);
        if (!delivery || delivery.sentAt || delivery.leaseToken !== result.leaseToken) continue;
        delivery.sentAt = result.outcome === 'sent' ? nowISO : null;
        delivery.leaseToken = null;
        delivery.leaseUntil = null;
        delivery.updatedAt = nowISO;
      }
      data = { completed: true };
    }
    writeLaundryPushState_(sheet, state);
    return json_({ ok: true, data: data });
  } finally { lock.releaseLock(); }
}
function laundryAppOrigin_(value) {
  // An administrator supplies the trusted deployment origin in script settings.
  // Accept an origin only: no credentials, paths, queries, fragments or redirects.
  if (typeof value !== 'string' || !/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[1-9]\d{0,4})?\/?$/i.test(value)) return null;
  const port = /:(\d+)\/?$/.exec(value);
  if (port && Number(port[1]) > 65535) return null;
  return value.replace(/\/$/, '');
}
// Run manually after setting LAUNDRY_APP_URL and deploying the updated app.
// setup() intentionally does not enable outbound notification callbacks.
function setupLaundryNotifications() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getScriptProperties();
    const origin = laundryAppOrigin_(props.getProperty('LAUNDRY_APP_URL'));
    if (!origin || !props.getProperty('API_TOKEN')) throw new Error('Renseignez LAUNDRY_APP_URL (origine HTTPS de l’application) et API_TOKEN dans les propriétés du script.');
    const previous = ScriptApp.getProjectTriggers().filter(trigger => trigger.getHandlerFunction() === 'dispatchLaundryNotifications');
    ScriptApp.newTrigger('dispatchLaundryNotifications').timeBased().everyMinutes(1).create();
    previous.forEach(trigger => ScriptApp.deleteTrigger(trigger));
    laundryPushTable_();
    props.setProperty('LAUNDRY_APP_URL', origin);
    props.deleteProperty('LAUNDRY_PUSH_LAST_RUN_AT');
    props.setProperty('LAUNDRY_PUSH_ENABLED', '1');
  } finally { lock.releaseLock(); }
}
function dispatchLaundryNotifications() {
  const props = PropertiesService.getScriptProperties();
  const origin = laundryAppOrigin_(props.getProperty('LAUNDRY_APP_URL'));
  const token = props.getProperty('API_TOKEN');
  if (props.getProperty('LAUNDRY_PUSH_ENABLED') !== '1' || !origin || !token) return;
  // Never hold the script lock during this callback: the Next.js dispatcher
  // calls back into laundryPushClaim/Complete, which acquire that same lock.
  const response = UrlFetchApp.fetch(origin + '/api/laundry/notifications/dispatch', {
    method: 'post', contentType: 'application/json', payload: '{}', headers: { Authorization: 'Bearer ' + token },
    followRedirects: false, muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) throw new Error('Notifications lingerie indisponibles (HTTP ' + status + ').');
  props.setProperty('LAUNDRY_PUSH_LAST_RUN_AT', new Date().toISOString());
}

const ROOM_CHECK_KEYS = ['taps', 'switches', 'leaks', 'lights', 'smoke', 'damage', 'window', 'bed', 'mattress', 'fridge', 'door_handle_clear', 'door_closer', 'radiator_clear', 'room_clutter'];
// The authenticated Next route supplies the validated command and session identity.
// The same script lock as the roster import protects the stay check and the write.
function collectiveAction_(input) {
  try {
    const rows = records_('collective');
    const workEvents = records_('workEvents').filter(e => e.kind === 'roomAvailability');
    const tracked = new Set(workEvents.map(e => e.room));
    const source = {
      workEvents,
      familyEvents: records_('familyEvents').filter(e => e.kind === 'depart'),
      roomInspections: ROOM_GROUPS.every(group => group.rooms.every(room => tracked.has(room))) ? [] : records_('roomInspections')
    };
    const plan = CollectiveLogic.planCollective(source, rows, input.command, input.user,
      Utilities.formatDate(new Date(), 'Europe/Paris', "yyyy-MM-dd'T'HH:mm"), Utilities.getUuid(), input.retentionDays);
    for (const row of plan.writes) writeRecord_('collective', row, false, rows.find(old => old.id === row.id));
    return json_({ok:true, data:plan.result});
  } catch (error) {
    return json_({ok:false, code:error.registerError ? error.code : 503,
      error:error.registerError ? error.message : 'Le registre de vie collective est indisponible.'});
  }
}
function headers_(collection) {
  const data = HEADERS.slice(10);
  if (collection === 'collective') return ['ID', 'Version', 'Type de ligne', 'Réservé 1', 'Réservé 2', 'Réservé 3', 'Réservé 4', 'Réservé 5', 'Réservé 6', 'Modifié le'].concat(data);
  if (collection === 'inventory') return ['ID', 'Version', 'N° inventaire', 'Emplacement', 'Équipement', 'Ajouté le', 'Déplacements', 'Auteur', 'Photo Drive', 'Modifié le'].concat(data, ['Date de mise en service']);
  if (collection === 'workEvents') return ['ID', 'Version', 'Date', 'Chambre', 'Texte', 'Type de suivi', 'Réservé', 'Auteur', 'Réservé 2', 'Enregistré le'].concat(data);
  if (collection === 'familyEvents') return ['ID', 'Version', 'Date', 'Chambre', 'Famille', 'Événement', 'Signalé par', 'Observations', 'Photo Drive', 'Modifié le'].concat(data, ['Retour prévu']);
  if (collection === 'roomInspections') return ['ID', 'Version', 'Date', 'Chambre', 'Inspecteur', 'État', 'Ménage', 'Observations', 'Photo Drive', 'Modifié le'].concat(data, ['Moquette', 'Détail moquette', 'Micro-ondes', 'Robinets', 'Interrupteurs', 'Aucune fuite', 'Éclairage', 'Détecteur fumée', 'Rien de cassé', 'Fenêtre', 'Lit', 'Matelas', 'Minibar', 'Poignée dégagée', 'Ferme-porte', 'Chauffage / radiateur', 'Chambre encombrée d’affaires']);
  return HEADERS;
}
function deletionTable_() {
  const book = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = book.getSheetByName('Suppressions absences');
  if (!sheet) {
    sheet = book.insertSheet('Suppressions absences');
    sheet.getRange(1, 1, 1, 2).setValues([['ID', 'Supprimé le']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}
function deletedAbsences_() {
  const sheet = deletionTable_();
  return sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(row => String(row[0])).filter(Boolean);
}
const ROOM_GROUPS = [
  { label: "1er étage", rooms: ["101", "102", "103", "104", "105", "106", "107", "108", "109", "110", "114", "115", "116", "117", "118", "119", "120", "121", "122", "123", "124", "125", "126"] },
  { label: "2e étage", rooms: ["201", "202", "203", "204", "205", "206", "207", "208", "209", "210", "211", "212", "214", "215", "216", "217", "218", "219", "220", "221", "222", "223", "224", "225", "226", "227", "228", "229", "230", "231", "232", "233"] },
  { label: "3e étage", rooms: ["302", "303", "304", "305", "306", "307", "308", "309", "310", "311", "312", "314", "315", "316", "317", "318", "319", "320", "321", "322", "323", "324", "325", "326", "327", "328", "329", "330", "331", "332"] },
];
function setupRooms_() {
  const book = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = book.getSheetByName('Chambres') || book.insertSheet('Chambres');
  const rows = [['Chambre', 'Groupe']].concat(ROOM_GROUPS.flatMap(group => group.rooms.map(room => [room, group.label])));
  // Only this reference catalogue is reconciled. Historical tables are untouched.
  const previousRows = sheet.getLastRow();
  sheet.getRange(1, 1, rows.length, 2).setNumberFormat('@').setValues(rows);
  if (previousRows > rows.length) sheet.getRange(rows.length + 1, 1, previousRows - rows.length, 2).clearContent();
  sheet.setFrozenRows(1);
}
// BEGIN GENERATED ROOM ISSUE MATCHING — npm run build:apps-script
var ProblemPresets = (function () {
var exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extraProblemPresets = exports.problemPresets = void 0;
exports.getProblemPreset = getProblemPreset;
exports.problemPresetsForCheck = problemPresetsForCheck;
exports.problemPresets = [
    { id: "electrical_socket", label: "Prise électrique cassée ou mal fixée", category: "Électricité", checkKeys: ["damage"] },
    { id: "heater_fault", label: "Chauffage / radiateur en panne", category: "Équipements", checkKeys: ["damage"] },
    { id: "water_leak", label: "Fuite d’eau", category: "Plomberie", checkKeys: ["leaks"] },
    { id: "toilet_seat", label: "Abattant WC cassé ou mal fixé", category: "Plomberie", checkKeys: ["damage"] },
    { id: "toilet_flush", label: "Chasse d’eau / bouton défectueux", category: "Plomberie", checkKeys: ["damage"] },
    { id: "electrical_switch", label: "Interrupteur défectueux", category: "Électricité", checkKeys: ["switches"] },
    { id: "tap_fault", label: "Robinet / mitigeur défectueux", category: "Plomberie", checkKeys: ["taps"] },
    { id: "window_fault", label: "Fenêtre qui ferme mal ou défectueuse", category: "Bâtiment", checkKeys: ["window"] },
    { id: "lighting_fault", label: "Éclairage / ampoule défectueux", category: "Électricité", checkKeys: ["lights"] },
    { id: "lamp_taped", label: "Lampe avec ruban adhésif", category: "Électricité", checkKeys: ["lights"] },
    { id: "lamp_missing_top_cover", label: "Lampe sans cache supérieur", category: "Électricité", checkKeys: ["lights"] },
    { id: "heater_loose", label: "Radiateur détaché ou mal fixé", category: "Équipements", checkKeys: ["damage"] },
    { id: "radiator_obstructed", label: "Radiateur caché ou encombré", category: "Équipements", checkKeys: ["radiator_clear"] },
    { id: "room_cluttered", label: "Chambre encombrée d’affaires", category: "Autre", checkKeys: ["room_clutter"] },
    { id: "drain_blocked", label: "Douche / évacuation bouchée", category: "Plomberie", checkKeys: ["damage", "taps"] },
    { id: "door_damage", label: "Porte endommagée", category: "Bâtiment", checkKeys: ["damage"] },
    { id: "smoke_detector", label: "Détecteur de fumée défectueux", category: "Sécurité incendie", checkKeys: ["smoke"] },
    { id: "fridge_fault", label: "Réfrigérateur en panne", category: "Équipements", checkKeys: [] },
    { id: "microwave_fault", label: "Micro-ondes en panne", category: "Équipements", checkKeys: [] },
    { id: "other", label: "Autre problème", category: "Autre", checkKeys: ["taps", "switches", "leaks", "lights", "smoke", "damage", "window", "radiator_clear", "room_clutter"] },
];
// Room-wide conditions and identified appliances have their own checklist controls.
exports.extraProblemPresets = exports.problemPresets.filter(preset => !["room_cluttered", "radiator_obstructed", "fridge_fault", "microwave_fault"].includes(preset.id));
function getProblemPreset(id) {
    return exports.problemPresets.find(preset => preset.id === id);
}
function problemPresetsForCheck(key) {
    return exports.problemPresets.filter(preset => preset.checkKeys.includes(key));
}

return exports;
})();
var IssueFindings = (function () {
var exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.issueFindingStatus = issueFindingStatus;
exports.issueFindingStates = issueFindingStates;
exports.aggregateFindingStatus = aggregateFindingStatus;
exports.issueFindingProgress = issueFindingProgress;
exports.findingDetailsText = findingDetailsText;
exports.issueMatchingSnapshot = issueMatchingSnapshot;
exports.validateIssueFindingUpdate = validateIssueFindingUpdate;
exports.updatedIssueFindings = updatedIssueFindings;
function issueFindingStatus(issue, finding) {
    // Older records have only a global status. A globally resolved legacy record
    // must not reopen merely because one imported item has no individual state.
    return issue.status === "resolu" ? "resolu" : finding.status || issue.status;
}
function issueFindingStates(issue) {
    return (issue.roomFindings || []).map(finding => ({ key: finding.key, status: issueFindingStatus(issue, finding) }));
}
function aggregateFindingStatus(findings, fallback) {
    if (!findings.length)
        return fallback;
    if (findings.every(finding => finding.status === "resolu"))
        return "resolu";
    return findings.some(finding => finding.status !== "ouvert") ? "en_cours" : "ouvert";
}
function issueFindingProgress(issue) {
    const states = issueFindingStates(issue);
    const resolved = states.filter(finding => finding.status === "resolu").length;
    return { total: states.length, resolved, pending: states.length - resolved };
}
function findingDetailsText(findings) {
    return findings.map(finding => [finding.label, finding.description && !finding.label.includes(finding.description) ? finding.description : ""].filter(Boolean).join(" : ")).join("\n");
}
/** Resolved items and superseded classifications cannot identify a new repair. */
function issueMatchingSnapshot(issue) {
    var _a, _b;
    if (issue.roomFindingsActive === false) {
        const partiallyResolved = (_a = issue.roomFindings) === null || _a === void 0 ? void 0 : _a.some(finding => finding.status === "resolu");
        // Once the free text and the original item list diverge, a partial repair
        // cannot safely tell which sentence still identifies an open fitting.
        return { ...issue, roomFindings: undefined, ...(partiallyResolved ? { title: "", description: "", problemType: undefined } : {}) };
    }
    if (!((_b = issue.roomFindings) === null || _b === void 0 ? void 0 : _b.length))
        return issue;
    const findings = issue.roomFindings.filter(finding => issueFindingStatus({ status: issue.status || "ouvert" }, finding) !== "resolu");
    if (findings.length === issue.roomFindings.length)
        return issue;
    return { ...issue, roomFindings: findings, title: "", description: findingDetailsText(findings), problemType: undefined };
}
function validateIssueFindingUpdate(current, requestedStatus, states, details) {
    const findings = current.roomFindings || [];
    const validKeys = new Set(findings.map(finding => finding.key));
    for (const values of [states, details]) {
        if (values === undefined)
            continue;
        if (values.length !== findings.length || new Set(values.map(value => value.key)).size !== values.length || values.some(value => !validKeys.has(value.key)))
            return "La liste des problèmes a changé. Rechargez la fiche avant de modifier ses éléments.";
    }
    if ((states === null || states === void 0 ? void 0 : states.length) && requestedStatus === "resolu" && states.some(finding => finding.status !== "resolu"))
        return "Terminez chaque problème avant de résoudre toute la fiche, ou conservez la fiche en cours.";
    return undefined;
}
function updatedIssueFindings(current, requestedStatus, states, details) {
    var _a;
    if (!((_a = current.roomFindings) === null || _a === void 0 ? void 0 : _a.length))
        return { roomFindings: current.roomFindings, status: requestedStatus };
    const roomFindings = current.roomFindings.map(finding => {
        var _a;
        const detail = details === null || details === void 0 ? void 0 : details.find(value => value.key === finding.key);
        const status = ((_a = states === null || states === void 0 ? void 0 : states.find(value => value.key === finding.key)) === null || _a === void 0 ? void 0 : _a.status) ||
            (requestedStatus !== current.status ? requestedStatus : issueFindingStatus(current, finding));
        return { ...(detail || finding), ...(finding.inventoryItem ? { inventoryItem: finding.inventoryItem } : {}), status };
    });
    return { roomFindings, status: aggregateFindingStatus(roomFindings, requestedStatus) };
}

return exports;
})();
var RoomIssueMatching = (function () {
var exports = {};
function require(name) { if (name === "./problemPresets") return ProblemPresets; if (name === "./issueFindings") return IssueFindings; throw new Error("Unknown shared module: " + name); }
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeIssueText = normalizeIssueText;
exports.issueRoom = issueRoom;
exports.openRoomIssues = openRoomIssues;
exports.wasInRoomOnDate = wasInRoomOnDate;
exports.validateInspectionInventory = validateInspectionInventory;
exports.inspectionFindingItem = inspectionFindingItem;
exports.hasRoomClutter = hasRoomClutter;
exports.isRoomCondition = isRoomCondition;
exports.hasObstructedHeater = hasObstructedHeater;
exports.matchingRoomIssueFindings = matchingRoomIssueFindings;
exports.matchesRoomFinding = matchesRoomFinding;
exports.canLinkRoomIssue = canLinkRoomIssue;
exports.linkableRoomIssueFindings = linkableRoomIssueFindings;
exports.findDuplicateOpenIssue = findDuplicateOpenIssue;
exports.validateIssueDistinction = validateIssueDistinction;
exports.duplicateRoomIssueMessage = duplicateRoomIssueMessage;
exports.isCafardTechnicalReport = isCafardTechnicalReport;
exports.cafardTechnicalReportMessage = cafardTechnicalReportMessage;
exports.shouldCheckIssueDuplicate = shouldCheckIssueDuplicate;
exports.duplicateVisitFinding = duplicateVisitFinding;
exports.planRoomIssue = planRoomIssue;
exports.validateRoomIssuePlan = validateRoomIssuePlan;
exports.originalIssueInspection = originalIssueInspection;
exports.prepareRoomIssue = prepareRoomIssue;
exports.createdInspectionIssues = createdInspectionIssues;
exports.prepareRoomInspection = prepareRoomInspection;
const problemPresets_1 = require("./problemPresets");
const issueFindings_1 = require("./issueFindings");
function normalizeIssueText(text) {
    return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
        .replace(/\b(?:chaffauge|cheffauge)\b/g, "chauffage")
        .replace(/\babbatant\b/g, "abattant")
        .replace(/\bbutton\b/g, "bouton")
        .replace(/\bfrigobar\b/g, "minibar");
}
function issueRoom(issue) {
    if (issue.room)
        return issue.room;
    const location = normalizeIssueText(issue.location || "");
    if (/^\d{3}$/.test(location))
        return location;
    const matches = [...location.matchAll(/\b(?:chambre|ch)\s*(?:n(?:o|umero)?\s*)?(\d{3})\b/g)];
    return matches.length === 1 && (location.match(/\d{3,}/g) || []).length === 1 ? matches[0][1] : undefined;
}
function openRoomIssues(issues, room) {
    return issues.filter(issue => issue.status !== "resolu" && issueRoom(issue) === room);
}
const keywords = {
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
const parisDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });
/** Intersect the actual placement interval with the visit day, including visits submitted later. */
function wasInRoomOnDate(item, room, date) {
    return item.history.some((entry, index) => {
        if (entry.room !== room || parisDate.format(new Date(entry.at)) > date)
            return false;
        const next = item.history[index + 1];
        return !next || (next.at > entry.at && parisDate.format(Date.parse(next.at) - 1) >= date);
    });
}
function validateInspectionInventory(record, items) {
    var _a;
    for (const kind of ["microwave", "fridge"]) {
        const ref = (_a = record.inventoryEquipment) === null || _a === void 0 ? void 0 : _a[kind];
        if (!ref)
            continue;
        const item = items.find(row => row.id === ref.id && row.number === ref.number && row.kind === kind);
        if (!item || !wasInRoomOnDate(item, record.room, record.date))
            return `L’équipement ${ref.number} ne correspond pas à l’inventaire de cette chambre le jour de la visite. Vérifiez le contrôle.`;
    }
}
function inspectionFindingItem(record, key) {
    var _a, _b;
    if (key === "fridge")
        return (_a = record.inventoryEquipment) === null || _a === void 0 ? void 0 : _a.fridge;
    if (key === "microwave_function")
        return (_b = record.inventoryEquipment) === null || _b === void 0 ? void 0 : _b.microwave;
}
// Room clutter is a room-wide observation. A radiator or door handle covered
// by belongings remains a different finding, even in the same room.
function hasRoomClutter(text) {
    return text.split(/[.!?;,\n]+/).some(clause => {
        const value = normalizeIssueText(clause);
        if (/\b(?:non|pas|plus|jamais)(?: \w+){0,2} encombre\w*\b/.test(value) ||
            /\b(?:aucun|pas d|absence d) encombrement\b/.test(value))
            return false;
        return /\bchambres?(?: \d{3})?(?: (?:est|sont|tres|fortement|trop|entierement|completement|encore)){0,3} encombre\w*\b/.test(value) ||
            /\bchambres?(?: \d{3})?(?: (?:est|sont|tres|fortement|trop|entierement|completement)){0,3} (?:pleine?s?|remplie?s?|saturee?s?) (?:d|de) (?:affaires|bagages|valises|objets)\b/.test(value) ||
            /\b(?:affaires|bagages|valises|objets)(?: \w+){0,3} (?:encombrent|envahissent|remplissent) (?:toute |toutes )?(?:la |les )?chambres?\b/.test(value) ||
            /\bencombrement (?:de la |dans la |en )?chambre\b/.test(value);
    });
}
// Earlier reports kept the generic lighting code, with the specific lamp
// label in the title or in the individual finding of a grouped report.
const lampPresets = problemPresets_1.problemPresets.filter(preset => preset.id === "lamp_taped" || preset.id === "lamp_missing_top_cover")
    .map(preset => ({ id: preset.id, label: normalizeIssueText(preset.label) }));
function lightingType(normalizedText) {
    var _a;
    return ((_a = lampPresets.find(preset => normalizedText.includes(preset.label))) === null || _a === void 0 ? void 0 : _a.id) || "lighting_fault";
}
function matchingType(type, text) {
    return type === "lighting_fault" ? lightingType(normalizeIssueText(text)) : type;
}
function inferredProblemTypes(text) {
    const value = normalizeIssueText(text), types = [];
    const has = (pattern) => pattern.test(value);
    const loose = /\b(detache\w*|descelle\w*|mal fixe\w*|fixation\w*)\b/;
    const obstructed = /\b(cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/;
    const negativeObstruction = /\b(pas|non|jamais|plus)(?: \w+){0,2} (cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/;
    if (has(keywords.electrical_socket))
        types.push("electrical_socket");
    if (has(keywords.heater)) {
        if (has(loose))
            types.push("heater_loose");
        if (has(obstructed) && !has(negativeObstruction))
            types.push("radiator_obstructed");
        if (has(/\b(panne|hs|defectueu\w*|froid\w*|ne chauffe (?:pas|plus)|ne (?:fonctionne|marche) (?:pas|plus))\b/) ||
            (!has(loose) && !has(obstructed) && has(/\b(casse\w*|probleme)\b/)))
            types.push("heater_fault");
    }
    if (has(keywords.leaks))
        types.push("water_leak");
    if (has(keywords.toilet_seat))
        types.push("toilet_seat");
    if (has(keywords.toilet_flush))
        types.push("toilet_flush");
    if (has(keywords.switches))
        types.push("electrical_switch");
    if (has(keywords.taps))
        types.push("tap_fault");
    if (has(keywords.window))
        types.push("window_fault");
    if (has(keywords.lights))
        types.push(lightingType(value));
    if (has(keywords.drain) && has(/\b(bouche\w*|bloque\w*|engorge\w*)\b/))
        types.push("drain_blocked");
    if (has(keywords.door_damage) && has(/\b(casse\w*|abime\w*|endommage\w*)\b/))
        types.push("door_damage");
    if (has(keywords.smoke))
        types.push("smoke_detector");
    if (has(keywords.fridge) && has(/\b(panne|hs|defectueu\w*|casse\w*|refroid\w*|ne (?:fonctionne|marche) (?:pas|plus))\b/))
        types.push("fridge_fault");
    if (hasRoomClutter(text))
        types.push("room_cluttered");
    return types;
}
function findingText(finding) {
    return [finding.label, finding.description].filter(Boolean).join(" ");
}
function typedFindingMatches(issue, finding) {
    const text = findingText(finding);
    const type = matchingType(finding.problemType, text);
    const existingText = `${issue.title || ""} ${issue.description || ""}`;
    if (type === "other")
        return !!finding.description && sameManualProblem({ location: issue.location, title: "", description: finding.description }, issue);
    const explicit = issue.problemType !== "other" ? matchingType(issue.problemType, existingText) : undefined;
    const existingTypes = explicit ? [explicit] : inferredProblemTypes(existingText);
    if (!type || !existingTypes.includes(type))
        return false;
    // The whole room has one clutter follow-up, even when bags move around.
    if (type === "room_cluttered")
        return true;
    if (differentDetails(text, existingText))
        return false;
    // A selected type is a useful suggestion, but never sufficient on its own
    // to silently combine two repairs. planRoomIssue asks for confirmation when
    // there is no precise description identifying the same fitting.
    return true;
}
function matchesUnstructuredFinding(issue, finding) {
    var _a;
    if (finding.problemType)
        return typedFindingMatches(issue, finding);
    if (finding.key === "damage") {
        if (meaningful(finding.description || ""))
            return sameManualProblem({ location: issue.location, title: "", description: finding.description }, issue);
        // "Rien de cassé : Problème" does not identify an object. It can suggest
        // existing room repairs for a human choice, but clutter is not a repair.
        return issue.problemType !== "room_cluttered" && !isCafardTechnicalReport(issue, "historical");
    }
    if (isRoomCondition(finding) && issue.problemType && issue.problemType !== "other")
        return issue.problemType === (finding.key === "room_clutter" ? "room_cluttered" : "radiator_obstructed");
    const text = normalizeIssueText(`${issue.title || ""} ${issue.description || ""}`);
    if (finding.key === "room_clutter")
        return issue.problemType === "room_cluttered" || hasRoomClutter(text);
    // A heater fault is different from a heater hidden or obstructed by objects.
    if (finding.key === "radiator_clear")
        return /\b(chauffage\w*|radiateur\w*)\b/.test(text) &&
            /\b(cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/.test(text) &&
            !/\b(pas|non|jamais|plus)(?: \w+){0,2} (cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/.test(text);
    const dirty = /\b(sale\w*|salete\w*|nettoy\w*|proprete)\b/.test(text);
    if (finding.key === "microwave_cleaning")
        return /\bmicro ondes?\b/.test(text) && dirty;
    if (finding.key === "fridge_cleaning")
        return keywords.fridge.test(text) && dirty;
    if (finding.key === "fridge" && dirty && !/\b(panne|hs|fonction\w*|casse\w*|refroid\w*)\b/.test(text))
        return false;
    if (finding.key === "observation")
        return normalizeIssueText(issue.description || "") === normalizeIssueText(finding.label);
    return ((_a = keywords[finding.key]) === null || _a === void 0 ? void 0 : _a.test(text)) || false;
}
function isRoomCondition(finding) {
    return finding.key === "room_clutter" || finding.key === "radiator_clear";
}
/** Project the fire risk from the live finding, never from a room's last unrelated visit. */
function hasObstructedHeater(issue) {
    var _a;
    if (issue.status === "resolu")
        return false;
    const active = (0, issueFindings_1.issueMatchingSnapshot)(issue);
    if ((_a = active.roomFindings) === null || _a === void 0 ? void 0 : _a.length)
        return active.roomFindings.some(item => item.key === "radiator_clear" || item.problemType === "radiator_obstructed" ||
            ((!item.problemType || item.problemType === "other") && inferredProblemTypes(findingText(item)).includes("radiator_obstructed")));
    return matchesUnstructuredFinding(active, { key: "radiator_clear", label: "Chauffage encombré" });
}
/** A structured card may contain several independent faults. Its combined title/notes cannot identify an item. */
function matchingRoomIssueFindings(issue, finding) {
    return ((0, issueFindings_1.issueMatchingSnapshot)(issue).roomFindings || []).filter(item => {
        var _a, _b;
        if (((_a = item.inventoryItem) === null || _a === void 0 ? void 0 : _a.id) !== ((_b = finding.inventoryItem) === null || _b === void 0 ? void 0 : _b.id))
            return false;
        if (finding.inventoryItem)
            return true;
        if (finding.key === "door_closer" && keywords.door_closer.test(normalizeIssueText(findingText(item))))
            return true;
        if (!finding.problemType && item.key === finding.key && finding.key !== "damage")
            return finding.key !== "observation" || normalizeIssueText(item.label) === normalizeIssueText(finding.label);
        if (!finding.problemType && finding.key !== "damage" && !isRoomCondition(finding))
            return !!item.problemType && item.problemType === defaultTypes[finding.key];
        const type = item.problemType || (item.key === "room_clutter" ? "room_cluttered" : item.key === "radiator_clear" ? "radiator_obstructed" : undefined);
        return matchesUnstructuredFinding({ ...issue, roomFindings: undefined, title: item.label, description: item.description || "", problemType: type }, finding);
    });
}
function matchesRoomFinding(issue, finding) {
    var _a, _b;
    if (issue.roomFindingsActive !== false && ((_a = issue.roomFindings) === null || _a === void 0 ? void 0 : _a.length))
        return matchingRoomIssueFindings(issue, finding).length > 0;
    return !finding.inventoryItem && !((_b = issue.roomFindings) === null || _b === void 0 ? void 0 : _b.some(item => item.inventoryItem)) &&
        matchesUnstructuredFinding((0, issueFindings_1.issueMatchingSnapshot)(issue), finding);
}
/** Keep manual equipment associations available for older, freely worded repair descriptions. */
function canLinkRoomIssue(issue, finding) {
    var _a, _b;
    if (issue.status === "resolu")
        return false;
    if (issue.roomFindingsActive !== false && ((_a = issue.roomFindings) === null || _a === void 0 ? void 0 : _a.length))
        return linkableRoomIssueFindings(issue, finding).length > 0;
    if (finding.inventoryItem || ((_b = issue.roomFindings) === null || _b === void 0 ? void 0 : _b.some(item => item.inventoryItem)))
        return false;
    if (isCafardTechnicalReport(issue, "historical"))
        return false;
    if (finding.key === "door_closer" && matchesRoomFinding(issue, finding))
        return true;
    if (issue.problemType && issue.problemType !== "other") {
        if (finding.problemType || isRoomCondition(finding))
            return matchesRoomFinding(issue, finding);
        return acceptsCheck(issue.problemType, finding.key);
    }
    if (!isRoomCondition(finding)) {
        const types = inferredProblemTypes(issue.title + "\n" + issue.description);
        if (types.length && !types.some(type => finding.problemType && finding.problemType !== "other" ?
            type === finding.problemType : acceptsCheck(type, finding.key)))
            return false;
    }
    return !isRoomCondition(finding) || matchesRoomFinding(issue, finding);
}
function acceptsCheck(type, key) {
    if (type === "fridge_fault")
        return key === "fridge";
    if (type === "microwave_fault")
        return key === "microwave_function";
    const preset = (0, problemPresets_1.getProblemPreset)(type);
    return !preset || type === "other" || preset.checkKeys.includes(key);
}
function linkableRoomIssueFindings(issue, finding) {
    if (isRoomCondition(finding) || finding.inventoryItem)
        return matchingRoomIssueFindings(issue, finding);
    return ((0, issueFindings_1.issueMatchingSnapshot)(issue).roomFindings || []).filter(item => {
        if (item.inventoryItem || item.key === "bugs" || isRoomCondition(item) ||
            item.problemType === "room_cluttered" || item.problemType === "radiator_obstructed")
            return false;
        if (item.key === "door_closer")
            return finding.key === item.key;
        if (finding.key === "door_closer" && keywords.door_closer.test(normalizeIssueText(findingText(item))))
            return true;
        if (!item.problemType || item.problemType === "other")
            return item.key === finding.key || !defaultTypes[item.key] ||
                (finding.problemType ? finding.problemType === defaultTypes[item.key] : acceptsCheck(defaultTypes[item.key], finding.key));
        if (!finding.problemType || finding.problemType === "other")
            return item.key === finding.key || acceptsCheck(item.problemType, finding.key);
        const left = findingText(item), right = findingText(finding);
        return matchingType(item.problemType, left) === matchingType(finding.problemType, right) && !differentDetails(left, right);
    });
}
const genericText = /^(?:chambre\s+\d{3}\s*)?(?:probleme(?: constate| technique)?|anomalie|a verifier|a reparer|voir (?:la )?photo|voir sur place|test)$/;
const failureKinds = [
    ["missing", /\b(absent\w*|manquant\w*|manque)\b/],
    ["obstructed", /\b(cache[es]*|recouvert[es]*|obstrue[es]*|encombre[es]*)\b/],
    ["leak", /\b(fuite\w*|fuit|infiltr\w*)\b/],
    ["failure", /\b(panne|hs|defectueu\w*|grille[es]*|ne (?:\w+ ){0,2}(?:fonctionne|marche) (?:pas|plus))\b/],
    ["broken", /\b(casse[es]*|abime[es]*|endommage[es]*)\b/],
    ["loose", /\b(detache\w*|descelle\w*|mal fixe\w*)\b/],
    ["blocked", /\b(bouche[es]*|bloque[es]*|coince[es]*|ne (?:\w+ ){0,2}ferme (?:pas|plus))\b/],
];
function differentDetails(left, right) {
    const a = normalizeIssueText(left), b = normalizeIssueText(right);
    for (const dimension of [["gauche", "droite"], ["haut", "bas"], ["nord", "sud"], ["est", "ouest"]]) {
        const sidesA = dimension.filter(side => new RegExp(`\\b${side}\\b`).test(a));
        const sidesB = dimension.filter(side => new RegExp(`\\b${side}\\b`).test(b));
        if (sidesA.length && sidesB.length && !sidesA.some(side => sidesB.includes(side)))
            return true;
    }
    // Named positions and components are evidence of different fittings; a
    // common "damage" key, preset or room number is never such evidence.
    const numbered = (text) => [...text.matchAll(/\b(prise|robinet|fenetre|lit|radiateur|lampe)\s*(?:n(?:o|umero)?\s*)?(\d+)\b/g)].map(match => `${match[1]}:${match[2]}`);
    const numberedA = numbered(a), numberedB = numbered(b);
    if (numberedA.length && numberedB.length && !numberedA.some(position => numberedB.includes(position)))
        return true;
    const positions = (text) => text.match(/\b(douche|lavabo|wc|entree|plafond|chevet|fenetre|television|lit|gauche|droite|bureau|evier|balcon|cuisine)\b/g) || [];
    const locationsA = positions(a), locationsB = positions(b);
    if (locationsA.length && locationsB.length && !locationsA.some(position => locationsB.includes(position)))
        return true;
    const components = (text) => text.match(/\b(bec|flexible|poignee|joint|fixation|bouton|vitre)\b/g) || [];
    const partsA = components(a), partsB = components(b);
    if (partsA.length && partsB.length && !partsA.some(part => partsB.includes(part)))
        return true;
    const failuresA = failureKinds.filter(([, pattern]) => pattern.test(a)).map(([kind]) => kind);
    const failuresB = failureKinds.filter(([, pattern]) => pattern.test(b)).map(([kind]) => kind);
    return !!(failuresA.length && failuresB.length && !failuresA.some(kind => failuresB.includes(kind)));
}
function meaningful(value) {
    const text = normalizeIssueText(value || "").replace(/^chambre\s+\d{3}\s+/, "");
    return text.length >= 8 && !genericText.test(text) ? text : "";
}
function sameManualProblem(candidate, existing) {
    var _a, _b;
    const left = normalizeIssueText(`${candidate.title || ""} ${candidate.description || ""}`);
    const right = normalizeIssueText(`${existing.title || ""} ${existing.description || ""}`);
    const leftType = matchingType(candidate.problemType, left), rightType = matchingType(existing.problemType, right);
    if (leftType && rightType && leftType !== "other" && rightType !== "other" && leftType !== rightType)
        return false;
    if ((candidate.problemType === "room_cluttered" || hasRoomClutter(left)) &&
        (existing.problemType === "room_cluttered" || hasRoomClutter(right)))
        return true;
    if (differentDetails(left, right))
        return false;
    if (lampPresets.some(preset => preset.id === leftType || preset.id === rightType)) {
        // Structured items have already been compared individually. In combined
        // notes, "cache" (lamp cover) could otherwise match unrelated clutter.
        if (((_a = candidate.roomFindings) === null || _a === void 0 ? void 0 : _a.length) || ((_b = existing.roomFindings) === null || _b === void 0 ? void 0 : _b.length))
            return false;
        if (leftType === rightType)
            return true;
    }
    const leftFailures = failureKinds.filter(([, pattern]) => pattern.test(left)).map(([kind]) => kind);
    const rightFailures = failureKinds.filter(([, pattern]) => pattern.test(right)).map(([kind]) => kind);
    const description = meaningful(candidate.description), title = meaningful(candidate.title);
    const presetTitle = problemPresets_1.problemPresets.some(preset => normalizeIssueText(preset.label) === title);
    if ((description && description === meaningful(existing.description)) || (title && !presetTitle && title === meaningful(existing.title)))
        return true;
    if (!leftFailures.some(kind => rightFailures.includes(kind)))
        return false;
    // Paraphrases are matched only with both a named fitting and the same fault;
    // generic titles or a shared category alone must never hide another repair.
    const fittings = Object.entries(keywords).filter(([key]) => !["leaks", "bugs", "cleaning", "carpet", "heater"].includes(key));
    const typedA = inferredProblemTypes(left), typedB = inferredProblemTypes(right);
    if (typedA.some(type => ["heater_fault", "heater_loose", "radiator_obstructed"].includes(type) && typedB.includes(type)))
        return true;
    return fittings.some(([, pattern]) => pattern.test(left) && pattern.test(right));
}
/** A new or reopened report must not create another copy of an open room fault. */
function findDuplicateOpenIssue(candidate, issues) {
    const room = issueRoom(candidate);
    if (!room)
        return undefined;
    const currentCandidate = (0, issueFindings_1.issueMatchingSnapshot)(candidate);
    return openRoomIssues(issues, room).find(original => {
        var _a, _b, _c, _d, _e, _f;
        const existing = (0, issueFindings_1.issueMatchingSnapshot)(original);
        if (candidate.id === existing.id)
            return false;
        if (((_a = candidate.distinctFromIssueIds) === null || _a === void 0 ? void 0 : _a.includes(existing.id)) || (candidate.id && ((_b = existing.distinctFromIssueIds) === null || _b === void 0 ? void 0 : _b.includes(candidate.id))))
            return false;
        const identified = (finding) => finding.key !== "damage" || !!finding.problemType || !!meaningful(finding.description || "");
        if ((_c = currentCandidate.roomFindings) === null || _c === void 0 ? void 0 : _c.some(finding => identified(finding) && matchesRoomFinding(existing, finding)))
            return true;
        if ((_d = existing.roomFindings) === null || _d === void 0 ? void 0 : _d.some(finding => identified(finding) && matchesRoomFinding(currentCandidate, finding)))
            return true;
        if (((_e = currentCandidate.roomFindings) === null || _e === void 0 ? void 0 : _e.some(finding => finding.inventoryItem)) && ((_f = existing.roomFindings) === null || _f === void 0 ? void 0 : _f.some(finding => finding.inventoryItem)))
            return false;
        return sameManualProblem(currentCandidate, existing);
    });
}
/** Explicit distinctions are evidence, not an implicit escape from duplicate checks. */
function validateIssueDistinction(candidate, issues, current) {
    const ids = candidate.distinctFromIssueIds || [];
    const changed = ids.filter(id => { var _a; return !((_a = current === null || current === void 0 ? void 0 : current.distinctFromIssueIds) === null || _a === void 0 ? void 0 : _a.includes(id)); });
    if (new Set(ids).size !== ids.length)
        return "Choisissez chaque problème à distinguer une seule fois.";
    if (!changed.length)
        return undefined;
    if (!meaningful(candidate.distinctReason || ""))
        return "Précisez l’équipement ou l’emplacement différent avant de créer un autre suivi.";
    const room = issueRoom(candidate);
    if (!room || changed.some(id => id === candidate.id || !issues.some(issue => issue.id === id && issueRoom(issue) === room)))
        return "Le problème à distinguer a été déplacé ou supprimé. Actualisez puis vérifiez la chambre.";
    return undefined;
}
function duplicateRoomIssueMessage(issue) {
    return `Un problème similaire est déjà ouvert dans la chambre ${issueRoom(issue)} : ${issue.title}. Ouvrez ce signalement ou précisez en quoi le nouveau problème est différent.`;
}
/** New anomalies require a positive sighting. Historical records can also
 * describe an application, a planned inspection or the absence of pests. */
function isCafardTechnicalReport(candidate, mode = "new") {
    const pests = /\b(?:cafards?|blattes?)\b/;
    const clauses = (text) => text.split(/[.!?;,\n]+|\bmais\b|\bet\s+(?=(?:des?\s+)?(?:cafards?|blattes?)\b)/i).map(normalizeIssueText).filter(Boolean);
    const description = clauses(candidate.description || "");
    // A precise negative observation takes precedence over a generic title.
    const observations = description.some(text => pests.test(text)) ? description : clauses(candidate.title || "");
    if (!observations.some(text => pests.test(text)))
        return false;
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
    if (!positive)
        return false;
    if (candidate.problemType && candidate.problemType !== "other")
        return false;
    // A fitting can merely locate pests ("cafards près du robinet"). It is a
    // technical repair only when a fault is actually described on that fitting.
    const technical = clauses(`${candidate.title || ""}. ${candidate.description || ""}`).some(text => (inferredProblemTypes(text).length > 0 || keywords.door_closer.test(text)) &&
        !/\b(?:pas de|aucune?|sans)\s+(?:fuite\w*|panne\w*|probleme\w*)\b/.test(text) &&
        (failureKinds.some(([, pattern]) => pattern.test(text)) || /\b(?:froid|ne chauffe (?:pas|plus))\b/.test(text) ||
            (!pests.test(text) && /\bprobleme\b/.test(text))));
    return !technical;
}
function cafardTechnicalReportMessage() {
    return "Pour les cafards, choisissez la chambre dans le menu Suivi des cafards : elle y garde un seul suivi, avec ses traitements et ses vérifications.";
}
/** Existing duplicate history can still be progressed or resolved, never erased. */
function shouldCheckIssueDuplicate(candidate, current) {
    var _a;
    const details = (issue) => (issue.roomFindings || []).map(({ key, label, problemType, description }) => ({ key, label, problemType, description }));
    const reopenedFinding = current && ((_a = candidate.roomFindings) === null || _a === void 0 ? void 0 : _a.some(finding => {
        var _a;
        const before = (_a = current.roomFindings) === null || _a === void 0 ? void 0 : _a.find(item => item.key === finding.key);
        return before && (0, issueFindings_1.issueFindingStatus)(current, before) === "resolu" && (0, issueFindings_1.issueFindingStatus)(candidate, finding) !== "resolu";
    }));
    return candidate.status !== "resolu" && (!current || current.status === "resolu" ||
        issueRoom(candidate) !== issueRoom(current) || normalizeIssueText(candidate.title || "") !== normalizeIssueText(current.title || "") ||
        normalizeIssueText(candidate.description || "") !== normalizeIssueText(current.description || "") || candidate.problemType !== current.problemType ||
        JSON.stringify(details(candidate)) !== JSON.stringify(details(current)) || reopenedFinding || (candidate.roomFindingsActive === false) !== (current.roomFindingsActive === false) ||
        JSON.stringify(candidate.distinctFromIssueIds) !== JSON.stringify(current.distinctFromIssueIds));
}
/** Repeated notes and work on a different item preserve the original repair time. */
function lastResolution(issue, key) {
    var _a;
    let resolution;
    for (const event of issue.history || []) {
        const state = key && ((_a = event.findingStates) === null || _a === void 0 ? void 0 : _a.find(item => item.key === key));
        if (event.status === "resolu" || (state && state.status === "resolu"))
            resolution !== null && resolution !== void 0 ? resolution : (resolution = event);
        else
            resolution = undefined;
    }
    return resolution;
}
/** A delayed visit must not silently reopen work completed in the meantime. */
function resolvedAfterVisit(issue, finding, visit) {
    if (!visit.date || issue.date > visit.date)
        return false;
    const resolved = issue.roomFindingsActive === false ? [] : (issue.roomFindings || [])
        .filter(item => (0, issueFindings_1.issueFindingStatus)(issue, item) === "resolu")
        .map(item => ({ ...item, status: "ouvert" }));
    if (!resolved.length && issue.status !== "resolu")
        return false;
    const probe = { ...issue, status: "ouvert", roomFindings: resolved };
    if (!matchesRoomFinding(probe, finding))
        return false;
    const targets = matchingRoomIssueFindings(probe, finding);
    const visitDate = visit.date;
    return (targets.length ? targets.map(item => item.key) : [undefined]).some(key => {
        const resolution = lastResolution(issue, key);
        const savedAt = Date.parse((resolution === null || resolution === void 0 ? void 0 : resolution.at) || issue.updatedAt);
        const day = (resolution === null || resolution === void 0 ? void 0 : resolution.inspectionDate) || (Number.isFinite(savedAt) ? parisDate.format(savedAt) : "");
        const observedAt = Date.parse((resolution === null || resolution === void 0 ? void 0 : resolution.inspectedAt) || "");
        const time = Number.isFinite(observedAt) && parisDate.format(observedAt) === day ? observedAt : savedAt;
        return day > visitDate || (day === visitDate && !!visit.inspectedAt && time > Date.parse(visit.inspectedAt));
    });
}
/** Compare this visit's entries before UUID assignment. A different location or fault
 * description identifies a separate repair, even for two identical presets. */
function duplicateVisitFinding(findings, links = []) {
    const linked = new Map(links.map(link => [link.key, link]));
    for (const [index, item] of findings.entries()) {
        const type = item.problemType || defaultTypes[item.key];
        const detail = normalizeIssueText(item.description || "");
        const previous = findings.slice(0, index).find(other => {
            var _a, _b;
            const current = linked.get(item.key), earlier = linked.get(other.key);
            if (current && earlier && (current.issueId !== earlier.issueId || current.findingKey !== earlier.findingKey))
                return false;
            if (item.inventoryItem || other.inventoryItem)
                return ((_a = item.inventoryItem) === null || _a === void 0 ? void 0 : _a.id) === ((_b = other.inventoryItem) === null || _b === void 0 ? void 0 : _b.id);
            const otherType = other.problemType || defaultTypes[other.key];
            const otherDetail = normalizeIssueText(other.description || "");
            if (!type || !otherType || type === "other" || otherType === "other")
                return !!detail && detail === otherDetail && (!type || !otherType || type === otherType);
            return type === otherType && (!detail || !otherDetail || detail === otherDetail);
        });
        if (previous)
            return { previous, item };
    }
}
function exactTypedDescription(issue, finding) {
    var _a;
    if (issue.roomFindingsActive === false)
        return false;
    issue = (0, issueFindings_1.issueMatchingSnapshot)(issue);
    const detail = meaningful(finding.description || "");
    if (!detail)
        return false;
    return detail === meaningful(issue.description || "") ||
        !!((_a = issue.roomFindings) === null || _a === void 0 ? void 0 : _a.some(item => item.problemType === finding.problemType && detail === meaningful(item.description || "")));
}
/** A preview never throws; write boundaries reject conflicts before any photos or rows are written. */
function planRoomIssue(candidate, record, issues) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    const conflicts = [], requiresChoice = [];
    const associations = [];
    const related = new Set();
    const findings = (candidate === null || candidate === void 0 ? void 0 : candidate.roomFindings) || [];
    const links = record.issueLinks || [];
    const duplicate = record.schemaVersion === 9 && duplicateVisitFinding(findings, links);
    if (duplicate)
        conflicts.push(`Doublon possible dans ce contrôle · « ${duplicate.item.label} ». Retirez la répétition ou indiquez un emplacement ou un défaut différent pour chaque constat.`);
    for (const link of links) {
        if (links.filter(item => item.key === link.key).length > 1) {
            conflicts.push("Choisissez un seul problème existant par équipement.");
            continue;
        }
        const repairing = link.outcome === "resolved";
        const checked = ((_a = record.checks) === null || _a === void 0 ? void 0 : _a.find(check => check.key === link.key)) ||
            (((_b = record.extraProblems) === null || _b === void 0 ? void 0 : _b.some(extra => extra.id === link.key)) ? { result: "probleme" } : undefined);
        const reportedAbsent = record.schemaVersion === 9 && (checked === null || checked === void 0 ? void 0 : checked.result) === "absent" &&
            ((_c = record.reportedAbsences) === null || _c === void 0 ? void 0 : _c.some(key => key === link.key)) && findings.some(finding => finding.key === link.key);
        if (link.outcome ? (checked === null || checked === void 0 ? void 0 : checked.result) !== (repairing ? "ok" : reportedAbsent ? "absent" : "probleme") : !findings.some(finding => finding.key === link.key)) {
            conflicts.push("Le problème associé ne correspond plus à un équipement signalé dans ce contrôle. Vérifiez votre sélection.");
            continue;
        }
        const existing = issues.find(issue => issue.id === link.issueId);
        const finding = findings.find(item => item.key === link.key) || { key: link.key, label: link.key, inventoryItem: inspectionFindingItem(record, link.key) };
        if (!existing || existing.status === "resolu" || issueRoom(existing) !== record.room)
            conflicts.push("Le problème associé a été résolu, déplacé ou supprimé. Actualisez puis choisissez un problème encore ouvert dans cette chambre.");
        else if (record.schemaVersion === 9 && record.date && (record.date < existing.date ||
            (existing.history || []).some(event => event.inspectionDate && event.inspectionDate > record.date)))
            conflicts.push("Ce contrôle précède le dernier constat de la fiche. Vérifiez la date avant de l’associer.");
        // Older unversioned links only referenced the whole record, sometimes under
        // a different check name. They cannot change its status or history.
        else if ((link.outcome || isRoomCondition(finding) || finding.inventoryItem) && !canLinkRoomIssue(existing, finding))
            conflicts.push(`La fiche « ${existing.title} » ne correspond pas à ce constat. Retirez l’association ou choisissez la fiche du même constat.`);
        else if (link.outcome) {
            const target = targetFinding(existing, link);
            const previousTarget = associations.find(item => item.issueId === existing.id && item.findingKey === (target === null || target === void 0 ? void 0 : target.key));
            // An older free-text report can describe both conditions without separate item IDs.
            const sameLegacyReport = previousTarget && !target && !((_d = existing.roomFindings) === null || _d === void 0 ? void 0 : _d.length) && isRoomCondition(finding) &&
                isRoomCondition(previousTarget) && !repairing && previousTarget.outcome === "present";
            if (existing.version !== link.expectedVersion) {
                conflicts.push(`La fiche « ${existing.title} » a changé. Vérifiez sa nouvelle version puis confirmez l’association.`);
            }
            else if (isCafardTechnicalReport(existing, "historical") || (target === null || target === void 0 ? void 0 : target.key) === "bugs") {
                conflicts.push(cafardTechnicalReportMessage());
            }
            else if (repairing && existing.roomFindingsActive === false && (((_e = existing.roomFindings) === null || _e === void 0 ? void 0 : _e.length) || 0) > 1) {
                conflicts.push(`Les équipements de « ${existing.title} » ont été reclassés. Vérifiez leurs détails dans Problèmes techniques avant de résoudre cet élément.`);
            }
            else if ((link.findingKey || (existing.roomFindingsActive !== false && ((_f = existing.roomFindings) === null || _f === void 0 ? void 0 : _f.length))) && !target) {
                conflicts.push(`Choisissez l’élément concerné dans la fiche « ${existing.title} ».`);
            }
            else if (target && ((_g = target.inventoryItem) === null || _g === void 0 ? void 0 : _g.id) !== ((_h = finding.inventoryItem) === null || _h === void 0 ? void 0 : _h.id)) {
                conflicts.push("Sélectionnez le problème du même équipement d’inventaire.");
            }
            else if (target && (0, issueFindings_1.issueFindingStatus)(existing, target) === "resolu") {
                conflicts.push(`L’élément « ${target.label} » est déjà résolu. Vérifiez l’association.`);
            }
            else if (target && !linkableRoomIssueFindings(existing, finding).some(item => item.key === target.key)) {
                conflicts.push(`L’élément « ${target.label} » ne correspond pas à ce constat. Choisissez l’élément correspondant dans la fiche.`);
            }
            else if (previousTarget && !sameLegacyReport) {
                conflicts.push(`Le même problème de la fiche « ${existing.title} » est associé à deux équipements. Vérifiez vos choix.`);
            }
            else {
                related.add(existing.id);
                associations.push({ key: link.key, issueId: existing.id, ...(target ? { findingKey: target.key } : {}),
                    label: (target === null || target === void 0 ? void 0 : target.label) || existing.title, source: "existing", outcome: link.outcome,
                    status: repairing ? "resolu" : target ? (0, issueFindings_1.issueFindingStatus)(existing, target) : existing.status });
            }
        }
        else {
            const finding = findings.find(item => item.key === link.key);
            const resolved = (existing.roomFindings || []).filter(item => (0, issueFindings_1.issueFindingStatus)(existing, item) === "resolu");
            const resolvedMatch = resolved.some(item => matchesRoomFinding({ ...existing, status: "ouvert", roomFindingsActive: true,
                roomFindings: [{ ...item, status: "ouvert" }], title: item.label, description: item.description || item.label }, finding));
            if ((existing.roomFindingsActive === false && resolved.length) || (resolvedMatch && !matchesRoomFinding(existing, finding)))
                conflicts.push("Cet équipement est déjà résolu dans la fiche choisie. Signalez la nouvelle panne ou demandez à la direction de rouvrir cet élément avant de l’associer.");
        }
    }
    if (!candidate)
        return { issue: undefined, relatedIssueIds: [...related], associations, conflicts, requiresChoice };
    const open = openRoomIssues(issues, record.room);
    function associate(finding, existing) {
        related.add(existing.id);
        if (associations.some(item => item.key === finding.key))
            return;
        const targets = matchingRoomIssueFindings(existing, finding);
        const target = targets.length === 1 ? targets[0] : undefined;
        associations.push({ key: finding.key, issueId: existing.id, ...(target ? { findingKey: target.key } : {}),
            label: (target === null || target === void 0 ? void 0 : target.label) || existing.title, source: "existing", outcome: "present", status: target ? (0, issueFindings_1.issueFindingStatus)(existing, target) : existing.status });
    }
    const remaining = findings.filter(finding => {
        var _a, _b, _c;
        // Only the new form presents and records a deliberate choice of a separate fault.
        if (record.schemaVersion === 9 && ((_a = record.distinctProblemKeys) === null || _a === void 0 ? void 0 : _a.includes(finding.key)))
            return true;
        const explicit = (_b = record.issueLinks) === null || _b === void 0 ? void 0 : _b.find(link => link.key === finding.key);
        if (explicit) {
            const existing = open.find(issue => explicit.issueId === issue.id);
            if (existing) {
                associate(finding, existing);
                return false;
            }
            return true; // A stale link must never silently create a replacement.
        }
        const matching = open.filter(issue => !isCafardTechnicalReport(issue, "historical") && canLinkRoomIssue(issue, finding) && matchesRoomFinding(issue, finding) &&
            !associations.some(item => item.outcome === "resolved" && item.issueId === issue.id && (!item.findingKey || item.findingKey === finding.key)));
        const ambiguous = record.schemaVersion === 9 && !isRoomCondition(finding) && !finding.inventoryItem &&
            !finding.problemType && matching.some(issue => matchingRoomIssueFindings(issue, finding).some(item => item.key !== finding.key));
        if (ambiguous || matching.length > 1 || (matching.length === 1 && (matching[0].roomFindingsActive === false || (!finding.inventoryItem && finding.problemType && !["room_cluttered", "radiator_obstructed"].includes(finding.problemType) && !exactTypedDescription(matching[0], finding)) ||
            (finding.key === "damage" && !finding.problemType && !meaningful(finding.description || ""))))) {
            requiresChoice.push(finding.key);
            conflicts.push(`Un problème similaire est déjà ouvert pour « ${((_c = (0, problemPresets_1.getProblemPreset)(finding.problemType)) === null || _c === void 0 ? void 0 : _c.label) || finding.label} ». Choisissez le signalement à réutiliser ou précisez un problème différent.`);
            return true;
        }
        if (matching.length === 1) {
            associate(finding, matching[0]);
            return false;
        }
        if (record.schemaVersion === 9 && issues.some(issue => issueRoom(issue) === record.room && resolvedAfterVisit(issue, finding, record))) {
            requiresChoice.push(finding.key);
            conflicts.push(`Une réparation de « ${finding.label} » est postérieure à ce contrôle. Vérifiez la date et ne créez une fiche distincte que pour un autre problème.`);
        }
        return true;
    });
    if (conflicts.length || (((_j = candidate.roomFindings) === null || _j === void 0 ? void 0 : _j.length) && !remaining.length))
        return { issue: undefined, relatedIssueIds: [...related], associations, conflicts, requiresChoice };
    const issue = { ...candidate, roomFindings: remaining,
        description: remaining.length ? [...remaining.map(finding => finding.label), ...(record.notes && !remaining.some(f => f.label === record.notes) ? [record.notes] : [])].join("\n").slice(0, 4000) : candidate.description };
    if (record.schemaVersion === 9
        ? remaining.some(item => isCafardTechnicalReport({ title: item.label, description: item.description || "", problemType: item.problemType }))
        : isCafardTechnicalReport(issue))
        conflicts.push(cafardTechnicalReportMessage());
    for (const finding of remaining)
        associations.push({ key: finding.key, issueId: issue.id, findingKey: finding.key,
            label: finding.label, source: "created", outcome: "present", status: "ouvert" });
    return { issue: conflicts.length ? undefined : issue, relatedIssueIds: [...related], associations, conflicts, requiresChoice };
}
function targetFinding(issue, link) {
    var _a, _b;
    if (issue.roomFindingsActive === false)
        return undefined;
    return link.findingKey ? (_a = issue.roomFindings) === null || _a === void 0 ? void 0 : _a.find(item => item.key === link.findingKey)
        : ((_b = issue.roomFindings) === null || _b === void 0 ? void 0 : _b.length) === 1 ? issue.roomFindings[0] : undefined;
}
function validateRoomIssuePlan(candidate, record, issues) {
    return planRoomIssue(candidate, record, issues).conflicts[0];
}
// A checklist can prove the initial issue only if it recorded its creation.
function originalIssueInspection(inspections, id) {
    var _a, _b, _c;
    const matches = inspections.filter(record => record.id === id);
    if (matches.length !== 1)
        return;
    const record = matches[0], keys = record.newIssueFindingKeys;
    if (record.version !== 1 || record.issueSyncVersion !== 2 || record.createdIssue !== true ||
        !/^[a-f0-9]{64}$/.test(record.submissionHash) || !Array.isArray(keys) || !keys.length ||
        record.type !== "createRoomInspection" || !/^\d{3}$/.test(record.room) ||
        !((_a = record.actor) === null || _a === void 0 ? void 0 : _a.trim()) || !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !Number.isFinite(Date.parse(record.updatedAt)) ||
        typeof record.notes !== "string" || !Array.isArray(record.checks) || record.checks.some(check => !(check === null || check === void 0 ? void 0 : check.key)) ||
        new Set(record.checks.map(check => check.key)).size !== record.checks.length ||
        keys.some(key => typeof key !== "string" || !key) || new Set(keys).size !== keys.length)
        return;
    if (((_b = record.relatedIssueIds) === null || _b === void 0 ? void 0 : _b.includes(id)) || ((_c = record.issueLinks) === null || _c === void 0 ? void 0 : _c.some(link => link.issueId === id)))
        return;
    if (record.issueAssociations) {
        const created = record.issueAssociations.filter(item => item.source === "created");
        if (created.length !== keys.length || keys.some(key => !created.some(item => item.key === key && item.issueId === id && item.findingKey === key && item.outcome === "present" && item.status === "ouvert")))
            return;
    }
    // Another checklist may have changed the issue or witnessed a newer version.
    if (inspections.some(other => {
        var _a, _b;
        return other.id !== id && (((_a = other.issueLinks) === null || _a === void 0 ? void 0 : _a.some(link => { var _a; return link.issueId === id && (link.outcome || ((_a = link.expectedVersion) !== null && _a !== void 0 ? _a : 1) > 1); })) ||
            ((_b = other.issueAssociations) === null || _b === void 0 ? void 0 : _b.some(item => item.issueId === id && item.status !== "ouvert")));
    }))
        return;
    return record;
}
// Persist the decision before either write. Replays keep that decision even if
// a linked issue was resolved after the inspection or a write was interrupted.
function prepareRoomIssue(candidate, record, issues) {
    var _a, _b;
    if (record.issueSyncVersion === 2) {
        if (!record.createdIssue)
            return undefined;
        const existing = issues.find(issue => issue.id === record.id);
        if (existing)
            return existing;
        if (!candidate)
            return undefined;
        const findings = (candidate.roomFindings || []).filter(f => { var _a; return (_a = record.newIssueFindingKeys) === null || _a === void 0 ? void 0 : _a.includes(f.key); });
        // A narrowed rule must not turn an old repair into a different anomaly.
        if (!findings.length)
            return undefined;
        return { ...candidate, roomFindings: findings,
            description: [...findings.map(f => f.label), ...(record.notes && !findings.some(f => f.label === record.notes) ? [record.notes] : [])].join("\n").slice(0, 4000) };
    }
    const plan = planRoomIssue(candidate, record, issues);
    if (plan.conflicts.length)
        throw new Error(plan.conflicts[0]);
    if ((record.schemaVersion || 0) >= 7) {
        const unconfirmed = plan.associations.find(item => {
            var _a;
            return item.source === "existing" &&
                !((_a = record.issueLinks) === null || _a === void 0 ? void 0 : _a.some(link => link.key === item.key && link.issueId === item.issueId && link.outcome));
        });
        if (unconfirmed)
            throw new Error(`Un signalement correspondant est disponible : « ${unconfirmed.label} ». Vérifiez la fiche puis confirmez l’association.`);
    }
    record.relatedIssueIds = plan.relatedIssueIds;
    record.issueAssociations = plan.associations;
    record.createdIssue = !!plan.issue;
    record.newIssueFindingKeys = ((_b = (_a = plan.issue) === null || _a === void 0 ? void 0 : _a.roomFindings) === null || _b === void 0 ? void 0 : _b.map(f => f.key)) || [];
    record.issueSyncVersion = 2;
    return plan.issue;
}
/** A visit is immutable. Its associations are also the receipt for every new UUID. */
function createdInspectionIssues(record, issues) {
    const byId = new Map(issues.map(issue => [issue.id, issue]));
    return (record.issueAssociations || []).flatMap(item => {
        const issue = item.source === "created" && byId.get(item.issueId);
        return issue ? [issue] : [];
    });
}
const defaultTypes = {
    taps: "tap_fault", switches: "electrical_switch", leaks: "water_leak", lights: "lighting_fault",
    smoke: "smoke_detector", window: "window_fault", radiator_clear: "radiator_obstructed", room_clutter: "room_cluttered",
};
function separateFindings(record, candidate, existing, nextId) {
    if (!candidate)
        return [];
    const used = new Set([record.id, ...existing.map(issue => issue.id)]);
    const open = openRoomIssues(existing, record.room);
    return (candidate.roomFindings || []).map(finding => {
        var _a, _b;
        const association = record.issueAssociations.find(item => item.source === "created" && item.key === finding.key);
        const id = nextId();
        if (used.has(id))
            throw new Error("Identifiant de problème déjà utilisé. Réessayez le même contrôle.");
        used.add(id);
        association.issueId = id;
        const preset = (0, problemPresets_1.getProblemPreset)(finding.problemType || defaultTypes[finding.key]);
        const priority = finding.key === "radiator_clear" ? "critique" : candidate.priority;
        const absent = (_a = record.reportedAbsences) === null || _a === void 0 ? void 0 : _a.some(key => key === finding.key);
        const title = !absent && preset && preset.id !== "other" ? preset.label : finding.label;
        const distinct = ((_b = record.distinctProblemKeys) === null || _b === void 0 ? void 0 : _b.includes(finding.key))
            ? open.filter(issue => matchesRoomFinding(issue, finding)).map(issue => issue.id) : [];
        const item = { ...finding, ...(preset ? { problemType: preset.id } : {}) };
        const description = [finding.label, record.notes !== finding.label && record.notes].filter(Boolean).join("\n").slice(0, 4000);
        return { ...candidate, id, title: title.slice(0, 200), description, roomFindings: [item],
            category: (preset === null || preset === void 0 ? void 0 : preset.category) || candidate.category, priority, ...(preset ? { problemType: preset.id } : {}),
            ...(distinct.length ? { distinctFromIssueIds: distinct, distinctReason: (finding.description || finding.label).slice(0, 1000) } : {}),
            history: [{ ...candidate.history[0], priority, inspectionId: record.id, inspectionDate: record.date, findingDetails: [item] }], };
    });
}
/** Plan all changes against one locked state before the storage driver writes anything. */
function prepareRoomInspection(candidate, record, issues, nextId = () => crypto.randomUUID()) {
    var _a;
    const issue = prepareRoomIssue(candidate, record, issues);
    const updates = new Map();
    for (const link of record.issueLinks || []) {
        if (!link.outcome)
            continue;
        const group = updates.get(link.issueId) || [];
        group.push(link);
        updates.set(link.issueId, group);
    }
    const updatedIssues = [];
    for (const [id, links] of updates) {
        const current = issues.find(item => item.id === id);
        const history = current.history || [];
        // A confirmed replay may read a newer version modified by another inspection.
        if (history.some(event => event.inspectionId === record.id))
            continue;
        if (links.some(link => link.expectedVersion !== current.version))
            throw new Error(`La fiche « ${current.title} » a changé. Vérifiez sa nouvelle version puis confirmez l’association.`);
        const resolved = links.filter(link => link.outcome === "resolved");
        const resolvedKeys = new Set(resolved.map(link => { var _a; return (_a = targetFinding(current, link)) === null || _a === void 0 ? void 0 : _a.key; }));
        const roomFindings = current.roomFindingsActive === false ? undefined : (_a = current.roomFindings) === null || _a === void 0 ? void 0 : _a.map(finding => ({ ...finding,
            status: resolvedKeys.has(finding.key) ? "resolu" : (0, issueFindings_1.issueFindingStatus)(current, finding) }));
        const status = resolved.length ? (0, issueFindings_1.aggregateFindingStatus)(roomFindings || [], "resolu") : current.status;
        const note = links.map(link => {
            var _a;
            const association = (_a = record.issueAssociations) === null || _a === void 0 ? void 0 : _a.find(item => item.key === link.key);
            return [(association === null || association === void 0 ? void 0 : association.label) || current.title, link.outcome === "resolved" ? "Résolu lors du contrôle" : "Toujours présent", link.note].filter(Boolean).join(" · ");
        }).join("\n");
        const event = { at: record.updatedAt, actor: record.actor, inspectionId: record.id, inspectionDate: record.date,
            ...(record.inspectedAt ? { inspectedAt: record.inspectedAt } : {}),
            note: [`Contrôle de la chambre ${record.room} du ${record.date.split("-").reverse().join("/")}.`, note, record.notes].filter(Boolean).join("\n"),
            status, priority: current.priority, assignee: current.assignee,
            ...((roomFindings === null || roomFindings === void 0 ? void 0 : roomFindings.length) ? { findingStates: (0, issueFindings_1.issueFindingStates)({ roomFindings, status }) } : {}) };
        updatedIssues.push({ ...current, ...(roomFindings ? { roomFindings } : {}), status,
            updatedAt: record.updatedAt, version: current.version + 1, history: [...history, event] });
    }
    if (record.schemaVersion === 9)
        return { issue: undefined, createdIssues: separateFindings(record, issue, issues, nextId), updatedIssues };
    return { issue, updatedIssues };
}

return exports;
})();
// END GENERATED ROOM ISSUE MATCHING
// BEGIN GENERATED WORK EVENTS — npm run build:apps-script
var WorkLogic = (function () {
var exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.laundryMachines = exports.roomVacancyLabels = void 0;
exports.getLaundryMachine = getLaundryMachine;
exports.getLaundryEndsAt = getLaundryEndsAt;
exports.validateLaundryEntry = validateLaundryEntry;
exports.latestWork = latestWork;
exports.validateWorkPredecessor = validateWorkPredecessor;
exports.latestCafardObservationId = latestCafardObservationId;
exports.validateWorkEntry = validateWorkEntry;
exports.roomAvailability = roomAvailability;
exports.latestRoomTypes = latestRoomTypes;
exports.visibleWorkEvents = visibleWorkEvents;
exports.unconfirmedRoomLinks = unconfirmedRoomLinks;
exports.planOccupancyImport = planOccupancyImport;
exports.dailyTasks = dailyTasks;
exports.familyComments = familyComments;
exports.roomVacancyLabels = { available: "Libre", works: "En travaux" };
// The visible numbers match the physical labels. Washers and dryers have
// distinct IDs so a cycle can never reserve the wrong kind of appliance.
exports.laundryMachines = [
    { id: "washer-1", label: "Machine à laver 1", kind: "washer", capacityKg: 18, durationMinutes: 44, program: "Rapide 40" },
    { id: "washer-2", label: "Machine à laver 2", kind: "washer", capacityKg: 8, durationMinutes: 38, program: "Rapide 30" },
    { id: "washer-3", label: "Machine à laver 3", kind: "washer", capacityKg: 8, durationMinutes: 38, program: "Rapide 30" },
    { id: "dryer-1", label: "Machine à sécher 1", kind: "dryer", capacityKg: null, durationMinutes: 80, program: "Séchage · 1 h 20" },
    { id: "dryer-2", label: "Machine à sécher 2", kind: "dryer", capacityKg: null, durationMinutes: 80, program: "Séchage · 1 h 20" },
    { id: "dryer-3", label: "Machine à sécher 3", kind: "dryer", capacityKg: null, durationMinutes: 80, program: "Séchage · 1 h 20" },
];
function getLaundryMachine(id) {
    return exports.laundryMachines.find(machine => machine.id === id);
}
// Persisted planned ends are authoritative. Older events did not store one, so
// keep their original 40/30/80-minute timing even when new machine defaults change.
function getLaundryEndsAt(record) {
    const machine = getLaundryMachine(record.targetId), started = Date.parse(record.laundryStartedAt || "");
    if (!machine || !Number.isFinite(started))
        return undefined;
    if (record.laundryEndsAt !== undefined) {
        const end = Date.parse(record.laundryEndsAt);
        return Number.isFinite(end) && end > started ? new Date(end).toISOString() : undefined;
    }
    const originalMinutes = machine.id === "washer-1" ? 40 : machine.kind === "washer" ? 30 : 80;
    return new Date(started + originalMinutes * 60000).toISOString();
}
// This validator is bundled unchanged into Apps Script, inside its write lock.
// Reaching the scheduled end does not release a machine: the clothes stay there
// until an operator explicitly records their removal or cancels the cycle.
function validateLaundryEntry(entry, events, current) {
    const machine = getLaundryMachine(entry.targetId);
    if (!machine || !entry.room || !entry.laundryCycleId || !entry.laundryStartedAt ||
        !entry.laundryStatus || !["en_cours", "recupere", "annule"].includes(entry.laundryStatus))
        return "Renseignez la machine, la chambre et le cycle de linge.";
    const started = Date.parse(entry.laundryStartedAt), occurred = Date.parse(entry.occurredAt);
    if (!Number.isFinite(started) || !Number.isFinite(occurred) || occurred < started)
        return "La mise à jour du linge doit suivre le démarrage du cycle.";
    const added = entry.laundryAddedMinutes;
    if (added !== undefined && (!Number.isInteger(added) || added < 1 || added > 120))
        return "Ajoutez entre 1 et 120 minutes entières.";
    if (!getLaundryEndsAt(entry))
        return "L’heure de fin prévue doit suivre le démarrage du cycle.";
    if (added !== undefined && (entry.laundryStatus !== "en_cours" || !entry.laundryEndsAt))
        return "Seul un cycle en cours peut être prolongé avec une nouvelle heure de fin.";
    if (entry.laundryStatus === "recupere") {
        if (!entry.laundryCollectedAt || entry.laundryCollectedAt !== entry.occurredAt || entry.laundryCollectedBy !== entry.actor)
            return "La récupération doit indiquer sa date, son heure et la personne qui l’enregistre.";
    }
    else if (entry.laundryCollectedAt !== null || entry.laundryCollectedBy !== "") {
        return "Un cycle non récupéré ne peut pas avoir de date ou de responsable de récupération.";
    }
    if (entry.laundryStatus === "en_cours" && added === undefined) {
        if ((current === null || current === void 0 ? void 0 : current.laundryStatus) === "en_cours")
            return "Cette machine contient déjà du linge. Confirmez sa récupération avant de démarrer un autre cycle.";
        if (events.some(event => event.kind === "laundryCycle" && event.laundryCycleId === entry.laundryCycleId))
            return "Ce cycle de linge existe déjà. Utilisez un nouveau cycle.";
        if (entry.laundryStartedAt !== entry.occurredAt)
            return "Le démarrage du cycle doit correspondre à l’heure de cette action.";
        if (current && occurred < Date.parse(current.occurredAt))
            return "Le nouveau cycle ne peut pas commencer avant la libération de la machine.";
        if (entry.laundryEndsAt !== undefined && Date.parse(entry.laundryEndsAt) !== started + machine.durationMinutes * 60000)
            return "Le nouveau cycle doit utiliser la durée prévue pour cette machine.";
        return undefined;
    }
    if (!current || current.laundryStatus !== "en_cours" || current.laundryCycleId !== entry.laundryCycleId)
        return "Ce cycle n’est plus en cours sur cette machine. Actualisez la lingerie.";
    if (entry.room !== current.room || entry.laundryStartedAt !== current.laundryStartedAt ||
        (entry.laundryOwner || "") !== (current.laundryOwner || ""))
        return "Le cycle doit conserver sa chambre, son propriétaire et son heure de démarrage.";
    if (occurred < Date.parse(current.occurredAt))
        return "Cette action doit suivre la dernière mise à jour du cycle.";
    const currentEnd = getLaundryEndsAt(current);
    if (!currentEnd)
        return "L’heure de fin de ce cycle est invalide. Actualisez la lingerie.";
    if (added !== undefined) {
        if (Date.parse(entry.laundryEndsAt) !== Math.max(Date.parse(currentEnd), occurred) + added * 60000)
            return "La nouvelle fin doit ajouter les minutes demandées au temps restant, ou à l’heure actuelle si le délai est dépassé.";
    }
    else if (entry.laundryEndsAt !== undefined && Date.parse(entry.laundryEndsAt) !== Date.parse(currentEnd)) {
        return "La récupération ou l’annulation doit conserver l’heure de fin prévue.";
    }
    return undefined;
}
function latestWork(events, kind) {
    const latest = new Map();
    for (const event of events.filter(e => e.kind === kind)) {
        const previous = latest.get(event.targetId);
        if (!previous || previous.expectedRevision < event.expectedRevision)
            latest.set(event.targetId, event);
    }
    return latest;
}
/** Receipt replay happens before this check. Never guess a legacy request's
 * predecessor from the current revision: it may belong to another device. */
function validateWorkPredecessor(entry, events, requireIdentity = false) {
    if (entry.expectedPreviousEventId === undefined) {
        return requireIdentity && entry.expectedRevision > 0
            ? "Cette ancienne demande doit être vérifiée avant son envoi. Ouvrez les envois à vérifier pour conserver vos informations et confirmer le suivi actuel."
            : undefined;
    }
    const current = latestWork(events, entry.kind).get(entry.targetId);
    if (((current === null || current === void 0 ? void 0 : current.id) || null) !== entry.expectedPreviousEventId)
        return "Ce suivi a été modifié ailleurs. Vérifiez la demande et l’état actuel avant de confirmer une nouvelle modification.";
    return undefined;
}
/** Include the observation identity, not only its day, in cafard form concurrency. */
function latestCafardObservationId(inspections, room) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });
    let latest;
    for (const record of inspections) {
        if (record.room !== room || record.bugs !== "oui")
            continue;
        const at = record.inspectedAt ? new Date(record.inspectedAt) : null;
        const instant = at && Number.isFinite(at.getTime()) && day.format(at) === record.date ? at.toISOString() : "";
        const order = record.date + "|" + instant + "|" + record.id;
        if (!latest || order > latest.order)
            latest = { id: record.id, order };
    }
    return (latest === null || latest === void 0 ? void 0 : latest.id) || null;
}
function validateWorkEntry(entry, events, families, deletedFamilies = [], inspections = []) {
    if ((entry.guestName !== undefined || entry.stayUntil !== undefined) &&
        (entry.kind !== "roomAvailability" || entry.free !== false ||
            (entry.guestName !== undefined && (typeof entry.guestName !== "string" || !entry.guestName.trim() || entry.guestName.length > 200)) ||
            (entry.stayUntil !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(entry.stayUntil))))
        return "Vérifiez le nom et la date du séjour : ces champs sont réservés aux chambres occupées.";
    if (entry.vacancyReason !== undefined && (entry.kind !== "roomAvailability" || entry.free !== true ||
        !["available", "works"].includes(entry.vacancyReason)))
        return "Précisez « Libre » ou « En travaux » uniquement pour une chambre non occupée.";
    const current = latestWork(events, entry.kind).get(entry.targetId);
    if ((current ? current.expectedRevision + 1 : 0) !== entry.expectedRevision)
        return "Ce suivi a été modifié ailleurs. Actualisez, annulez la modification en attente puis recommencez.";
    const predecessorConflict = validateWorkPredecessor(entry, events);
    if (predecessorConflict)
        return predecessorConflict;
    if (current === null || current === void 0 ? void 0 : current.deleted)
        return "Cette tâche a déjà été supprimée.";
    if (entry.kind === "cafardFollowup" && entry.cafardObservationId !== undefined &&
        entry.cafardObservationId !== latestCafardObservationId(inspections, entry.room))
        return "Une nouvelle détection de cafards a été enregistrée dans cette chambre. Actualisez puis ouvrez son suivi existant avant de le mettre à jour.";
    if (entry.kind === "laundryCycle")
        return validateLaundryEntry(entry, events, current);
    if (entry.kind === "familyComment") {
        const family = families.find(f => f.id === entry.familyEventId);
        if (!family || deletedFamilies.includes(family.id))
            return "Cet événement familial n’existe plus.";
        if (family.room !== entry.room || (current && current.familyEventId !== entry.familyEventId))
            return "Ce commentaire appartient à un autre événement.";
    }
    if (entry.kind === "dailyTask" && entry.deleted && !current)
        return "Cette tâche n’existe pas.";
    return undefined;
}
function roomAvailability(room, events, latestInspection) {
    const manual = latestWork(events, "roomAvailability").get(room);
    const free = manual ? manual.free : (latestInspection === null || latestInspection === void 0 ? void 0 : latestInspection.occupied) === false ? true : (latestInspection === null || latestInspection === void 0 ? void 0 : latestInspection.occupied) === true ? false : undefined;
    // The boolean continues to mean unoccupied, including rooms blocked by work.
    // Historical free rooms remain available until an operator changes their status.
    const vacancyReason = free === true ? (manual === null || manual === void 0 ? void 0 : manual.vacancyReason) || "available" : undefined;
    return { free, vacancyReason,
        source: manual, revision: manual ? manual.expectedRevision + 1 : 0 };
}
/** A manual status change or a number-only roster does not change the room type. */
function latestRoomTypes(events) {
    return latestWork(events.filter((event) => "roomType" in event && !!event.roomType), "roomAvailability");
}
/** Daily imports stay on the server; send the current room states and all manual receipts to devices. */
function visibleWorkEvents(events) {
    if (!events.some(event => event.occupancyImportId))
        return events;
    const latest = latestWork(events, "roomAvailability");
    const visible = events.filter(event => { var _a; return !event.occupancyImportId || ((_a = latest.get(event.room)) === null || _a === void 0 ? void 0 : _a.id) === event.id; });
    if (visible.length === events.length)
        return events;
    // Carry only the type forward when dropping a superseded stay from the snapshot.
    const types = latestRoomTypes(events);
    return visible.map(event => {
        var _a, _b;
        if (event.roomType || ((_a = latest.get(event.room)) === null || _a === void 0 ? void 0 : _a.id) !== event.id)
            return event;
        const roomType = (_b = types.get(event.room)) === null || _b === void 0 ? void 0 : _b.roomType;
        return roomType ? { ...event, roomType } : event;
    });
}
/** A group must be explicitly identical on every listed room in one roster. */
function unconfirmedRoomLinks(rows) {
    const groups = new Map(rows.map(row => [row.room, JSON.stringify(row.linkedRooms)]));
    const invalid = new Set();
    for (const { room, linkedRooms } of rows) {
        if (linkedRooms === undefined)
            continue;
        if (!Array.isArray(linkedRooms) || linkedRooms.length < 2 || !linkedRooms.includes(room) ||
            linkedRooms.some((n, i) => (i > 0 && linkedRooms[i - 1] >= n) || groups.get(n) !== groups.get(room)))
            invalid.add(room);
    }
    return invalid;
}
/** Apply one checked roster to the same revision history as manual occupancy changes. */
function planOccupancyImport(incoming, history) {
    const first = incoming[0];
    if (!(first === null || first === void 0 ? void 0 : first.occupancyImportId) || !first.submissionHash || new Set(incoming.map(row => row.room)).size !== incoming.length ||
        incoming.some(row => row.kind !== "roomAvailability" || row.targetId !== row.room ||
            (row.free === false ? (!row.guestName || !row.stayUntil || row.stayUntil < row.date || row.vacancyReason !== undefined)
                : (row.free !== true || !row.vacancyReason || !["available", "works"].includes(row.vacancyReason) || row.guestName !== undefined || row.stayUntil !== undefined)) ||
            row.date !== first.date || row.occupancyImportId !== first.occupancyImportId || row.submissionHash !== first.submissionHash))
        return { error: "La liste des chambres à importer est invalide." };
    if (incoming.some(row => row.free && row.linkedRooms !== undefined) || unconfirmedRoomLinks(incoming).size)
        return { error: "Vérifiez les chambres liées dans la fiche de séjours." };
    const previous = history.filter(event => event.occupancyImportId === first.occupancyImportId);
    if (previous.length) {
        if (previous.length !== incoming.length || previous.some(event => event.submissionHash !== first.submissionHash))
            return { error: "Cette demande d’import existe avec un contenu différent." };
        return { records: previous, replay: true };
    }
    const latest = latestWork(history, "roomAvailability");
    const records = [];
    for (const row of incoming) {
        const current = latest.get(row.room);
        if (((current === null || current === void 0 ? void 0 : current.id) || null) !== row.expectedPreviousEventId)
            return { error: `Chambre ${row.room} : une modification a été enregistrée depuis l’aperçu. Actualisez puis vérifiez la fiche.` };
        if (current && current.date > row.date)
            return { error: `Chambre ${row.room} : une occupation plus récente est déjà enregistrée (${current.date}).` };
        records.push({ ...row, expectedRevision: current ? current.expectedRevision + 1 : 0 });
    }
    return { records, replay: false };
}
function dailyTasks(events, date) {
    return [...latestWork(events, "dailyTask").values()].filter(t => !t.deleted && t.date === date)
        .sort((a, b) => Number(a.done) - Number(b.done) || a.occurredAt.localeCompare(b.occurredAt) || a.targetId.localeCompare(b.targetId));
}
function familyComments(family, events) {
    const original = { type: "createWorkEvent", id: family.id, kind: "familyComment", targetId: family.id, expectedRevision: -1,
        room: family.room, date: family.date, actor: family.actor, notes: family.notes, occurredAt: "updatedAt" in family ? family.updatedAt : `${family.date}T00:00:00.000Z`, familyEventId: family.id };
    const history = events.filter(e => e.kind === "familyComment" && e.familyEventId === family.id);
    const latest = latestWork(history, "familyComment");
    if (family.notes && !latest.has(family.id))
        latest.set(family.id, original);
    return [...latest.values()].map(comment => ({ ...comment,
        revisions: [...(comment.targetId === family.id && family.notes ? [original] : []), ...history.filter(e => e.targetId === comment.targetId)].sort((a, b) => a.expectedRevision - b.expectedRevision),
    })).sort((a, b) => b.date.localeCompare(a.date) || b.occurredAt.localeCompare(a.occurredAt));
}

return exports;
})();
// END GENERATED WORK EVENTS
// BEGIN GENERATED INVENTORY — npm run build:apps-script
var InventoryLogic = (function () {
var exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inventoryNotesLimit = exports.receptionLocation = exports.inventoryKindLabels = void 0;
exports.inventoryLocationLabel = inventoryLocationLabel;
exports.inventoryReceipt = inventoryReceipt;
exports.planInventory = planInventory;
exports.publicInventoryItem = publicInventoryItem;
exports.inventoryKindLabels = { microwave: "Micro-ondes", fridge: "Réfrigérateur" };
exports.receptionLocation = "reception";
exports.inventoryNotesLimit = 1000;
function inventoryLocationLabel(room) {
    if (room === exports.receptionLocation)
        return "Réception";
    return room ? `Chambre ${room}` : "Réserve";
}
function inventoryReceipt(record, operationId) {
    var _a, _b;
    return (_a = record.history.find(event => event.operationId === operationId)) !== null && _a !== void 0 ? _a : (_b = record.commissioningChanges) === null || _b === void 0 ? void 0 : _b.find(change => change.operationId === operationId);
}
const parisDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });
function validCommissioningDate(value, at) {
    if (value === null)
        return true;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const parsed = new Date(value + "T00:00:00Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value <= parisDay.format(new Date(at));
}
// Called inside the same critical section as the write, by Node and Apps Script.
function planInventory(records, command, hash, at) {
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
        if (current)
            return { error: "Cet équipement existe déjà.", code: 409 };
        const sequence = records.reduce((max, item) => Math.max(max, Number(item.number.slice(4))), 0) + 1;
        const number = "INV-" + String(sequence).padStart(4, "0");
        return { replay: false, record: { id: command.id, number, kind: command.kind, room: command.room,
                ...(command.commissionedOn !== undefined && { commissionedOn: command.commissionedOn }),
                version: 1, photoId: "", history: [{ ...event, room: command.room }] } };
    }
    if (!current)
        return { error: "Équipement introuvable.", code: 404 };
    if (current.version !== command.expectedVersion)
        return { error: "Cet équipement a été modifié. Actualisez sa fiche.", code: 409 };
    const version = current.version + 1;
    if (command.action === "setCommissionedOn") {
        const change = { ...event, version, commissionedOn: command.commissionedOn };
        return { replay: false, record: { ...current, version, commissionedOn: change.commissionedOn,
                commissioningChanges: [...(current.commissioningChanges || []), change] } };
    }
    if (current.room === command.room)
        return { error: "Cet équipement se trouve déjà à cet emplacement.", code: 409 };
    return { replay: false, record: { ...current, room: command.room, version, history: [...current.history, { ...event, room: command.room }] } };
}
function publicInventoryItem(record) {
    return { id: record.id, number: record.number, kind: record.kind, room: record.room, version: record.version,
        ...(record.commissionedOn !== undefined && { commissionedOn: record.commissionedOn }),
        history: record.history.map(({ at, room, actor, notes }) => ({ at, room, actor, ...(notes && { notes }) })) };
}

return exports;
})();
// END GENERATED INVENTORY
// BEGIN GENERATED VIE COLLECTIVE — npm run build:apps-script
var CollectiveLogic = (function () {
var modules = {};
function require(name) { return modules[name]; }
modules["./collective"] = (function () {
var exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.statusLabels = exports.interventionLabels = exports.originLabels = exports.categoryLabels = exports.activeCategoryLabels = void 0;
exports.parisNow = parisNow;
exports.fitsStay = fitsStay;
exports.activeCategoryLabels = {
    noise: "Nuisances sonores", children: "Enfants dans les couloirs", running: "Courses dans les couloirs",
    shouting: "Cris et disputes", incivility: "Incivilités", disrespect: "Propos irrespectueux",
    rules: "Non-respect du règlement intérieur", quiet: "Non-respect des horaires de tranquillité",
    damage: "Dégradations", cleanliness: "Problèmes de propreté", clutter: "Encombrement des parties communes",
    conflict: "Conflits entre résidents", aggression: "Comportement agressif", absence: "Absence de l’hôtel", other: "Autre",
};
// Preserve the meaning of older observations without offering the retired type for new ones.
exports.categoryLabels = { ...exports.activeCategoryLabels, improvement: "Amélioration constatée" };
exports.originLabels = {
    direct: "Constatation directe", resident: "Signalement d’un résident",
    staff: "Signalement d’un membre du personnel", management: "Signalement de la direction", other: "Autre",
};
exports.interventionLabels = {
    none: "Aucune intervention", verbal: "Rappel verbal", rules: "Rappel du règlement intérieur",
    family: "Échange avec la famille", management: "Direction informée", other: "Autre",
};
exports.statusLabels = { pending: "À suivre", ongoing: "En cours", resolved: "Résolu" };
const parisClock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});
/** Same civil minute as the Paris hotel register and datetime-local fields, regardless of device zone. */
function parisNow(date = new Date()) {
    return parisClock.format(date).replace(" ", "T");
}
function fitsStay(stay, room, at) {
    return stay.segments.some(segment => segment.room === room && segment.from <= at && (!segment.until || at < segment.until));
}

return exports;
})();
modules["./collectiveStays"] = (function () {
var exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stayRegister = stayRegister;
const collective_1 = require("./collective");
function midnightAfter(day) {
    return new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10) + "T00:00";
}
function eventTime(date, instant) {
    if (instant && Number.isFinite(Date.parse(instant))) {
        const local = (0, collective_1.parisNow)(new Date(instant));
        if (local.startsWith(date))
            return local;
    }
    return date + "T00:00";
}
/** Build intervals from the full server ledger, never from the compact browser snapshot.
 * A reservation label alone can neither transfer a stay nor join two rooms. */
function stayRegister(source, checks, now) {
    const decisions = new Map(checks.map(check => [check.id, check]));
    const segments = [];
    const byRoom = new Map();
    const departures = new Map();
    const inspection = new Map();
    const vacant = new Set();
    const unknown = new Set();
    const revisions = new Set();
    for (const event of source.workEvents) {
        if (event.kind !== "roomAvailability")
            continue;
        if (!event.id || revisions.has(event.id) || event.targetId !== event.room && event.targetId !== undefined)
            throw new Error("Les identifiants d’occupation doivent être vérifiés.");
        revisions.add(event.id);
        const history = byRoom.get(event.room) || [];
        history.push(event);
        byRoom.set(event.room, history);
    }
    for (const event of source.familyEvents) {
        if (event.kind !== "depart")
            continue;
        const dates = departures.get(event.room) || [];
        dates.push(eventTime(event.date, event.updatedAt));
        departures.set(event.room, dates);
    }
    for (const item of source.roomInspections) {
        if (item.date > now.slice(0, 10) || byRoom.has(item.room))
            continue;
        const prior = inspection.get(item.room);
        if (!prior || item.date + item.updatedAt > prior.date + prior.updatedAt)
            inspection.set(item.room, item);
    }
    for (const [room, item] of inspection) {
        if (item.occupied === false)
            vacant.add(room);
        // An inspection by itself cannot identify a family.
        else if (item.occupied === true)
            unknown.add(room);
    }
    for (const [room, events] of byRoom) {
        events.sort((a, b) => a.expectedRevision - b.expectedRevision);
        const ends = (departures.get(room) || []).sort();
        let open;
        let lastAt = "";
        const close = (until) => {
            if (open && (!open.until || open.until > until))
                open.until = until;
            open = undefined;
        };
        for (const [index, e] of events.entries()) {
            // When the roster is recorded on its effective day, the upload is the first
            // confirmed time. Midnight would assign earlier facts or departures to a new stay.
            const at = eventTime(e.date, e.occurredAt);
            if (at < lastAt || at > now || (index && (events[index - 1].expectedRevision + 1 !== e.expectedRevision ||
                (e.expectedPreviousEventId !== undefined && e.expectedPreviousEventId !== events[index - 1].id)))) {
                if (open)
                    open.confirmed = false;
                open = undefined;
                unknown.add(room);
                break;
            }
            lastAt = at;
            const departed = open && ends.find(end => end >= open.from && end < at);
            if (departed)
                close(departed);
            const continuation = open && e.free === false && !!e.guestName && open.last.guestName === e.guestName &&
                (!open.until || at < open.until) && JSON.stringify(e.linkedRooms) === JSON.stringify(open.last.linkedRooms);
            if (!continuation)
                close(at);
            if (e.free !== false)
                continue;
            if (!open) {
                open = { id: e.id, room, from: at, confirmed: !!e.guestName || decisions.has(e.id), last: e,
                    group: e.linkedRooms && e.occupancyImportId ? e.occupancyImportId : undefined };
                segments.push(open);
            }
            open.last = e;
            open.until = e.stayUntil ? midnightAfter(e.stayUntil) : undefined;
        }
        const last = events[events.length - 1];
        if (unknown.has(room))
            continue;
        if (open) {
            const departed = ends.find(end => end >= open.from);
            if (departed && (!open.until || departed < open.until))
                open.until = departed;
            if (departed && departed <= now)
                vacant.add(room);
            else if (!open.confirmed || (open.until && open.until <= now))
                unknown.add(room);
        }
        else if (last.free === true)
            vacant.add(room);
        else
            unknown.add(room);
    }
    const links = new Map();
    const batches = new Map(segments.filter(s => s.group).map(s => [s.group + "/" + s.room, s]));
    for (const s of segments) {
        if (!s.group || !s.last.linkedRooms)
            continue;
        const peers = s.last.linkedRooms.map(room => batches.get(s.group + "/" + room));
        if (peers.every(p => (p === null || p === void 0 ? void 0 : p.confirmed) && p.last.guestName === s.last.guestName &&
            JSON.stringify(p.last.linkedRooms) === JSON.stringify(s.last.linkedRooms)))
            links.set(s.id, peers[0].id);
    }
    const byId = new Map(segments.map(s => [s.id, s]));
    // Only a recorded Direction decision can carry a closed stay to a new segment.
    for (const check of checks) {
        const dst = byId.get(check.id), src = check.previousId && byId.get(check.previousId);
        if (src && dst && src.confirmed && dst.confirmed && src.until && src.until <= dst.from && src.from < dst.from)
            links.set(dst.id, src.id);
    }
    const canonical = (id) => {
        const seen = new Set();
        while (links.has(id) && links.get(id) !== id && !seen.has(id)) {
            seen.add(id);
            id = links.get(id);
        }
        return id;
    };
    const stays = new Map();
    const candidates = new Map();
    for (const segment of segments) {
        const { room, from, until, confirmed } = segment;
        if (from > now || (until && from >= until))
            continue;
        const current = !until || until > now;
        const events = byRoom.get(room);
        if (current && !vacant.has(room) && events[events.length - 1].id === segment.last.id)
            candidates.set(room, segment);
        if (!confirmed)
            continue;
        const id = canonical(segment.id);
        const stay = stays.get(id) || { id, from, until, rooms: [], segments: [] };
        if (stay.from > from)
            stay.from = from;
        if (!until || (stay.until && stay.until < until))
            stay.until = until;
        if (current && !unknown.has(room) && !vacant.has(room))
            stay.rooms.push(room);
        stay.segments.push({ room, from, until });
        stays.set(id, stay);
    }
    return { stays, canonical, vacant: [...vacant], unverified: [...unknown], candidates, segments };
}

return exports;
})();
modules["./collectiveRegister"] = (function () {
var exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.planCollective = planCollective;
const collective_1 = require("./collective");
const collectiveStays_1 = require("./collectiveStays");
function fail(message, code = 409) {
    throw Object.assign(new Error(message), { code, registerError: true });
}
function deny() { return fail("Vous n’avez pas accès à cette occupation.", 403); }
function conflict() { return fail("La fiche a changé. Actualisez avant de réessayer."); }
function observationFields(row) {
    const { room, occurredAt, categories, origin, description, interventions, status } = row;
    return { room, occurredAt, categories, origin, description, interventions, status };
}
function visible(row, stayId) {
    const { id, actor, createdAt, updatedAt, version, resolvedAt, followUps } = row;
    return { ...observationFields(row), id, actor, createdAt, updatedAt, version, resolvedAt, followUps, stayId };
}
/** Run under the storage lock. Only an explicit archive request returns the text
 * of a closed stay. The Direction overview receives filter metadata separately. */
function planCollective(source, rows, command, user, now, followId, retentionDays) {
    const { actor, actorId, direction } = user;
    if (!actor || !actorId || typeof direction !== "boolean" ||
        !["list", "review", "verify", "archive", "export", "create", "edit", "follow", "resolve", "delete"].includes(command.type))
        deny();
    const includeArchives = command.type === "list" && command.includeArchives === true;
    if (includeArchives && (!direction || command.room !== undefined))
        deny();
    const byId = new Map(rows.map(row => [row.id, row]));
    if (byId.size !== rows.length)
        fail("Identifiants en double. Faites vérifier le registre.", 409);
    const checks = rows.filter((row) => row.kind === "verification");
    const registry = (0, collectiveStays_1.stayRegister)(source, checks, now);
    const { canonical, vacant, unverified, stays, candidates } = registry;
    const writes = [];
    const remove = (row, author) => ({
        kind: "removed", id: row.id, actorId: author, updatedAt: now, version: row.version + 1,
    });
    const expired = new Set();
    if (retentionDays && Number.isSafeInteger(retentionDays) && retentionDays > 0) {
        const cutoff = Date.parse(now + "Z") - retentionDays * 86400000;
        for (const stay of stays.values()) {
            if (!stay.rooms.length && stay.until && Date.parse(stay.until + "Z") <= cutoff)
                expired.add(stay.id);
        }
        for (const row of rows) {
            if (row.kind === "observation" && expired.has(canonical(row.stayId))) {
                const erased = remove(row, "retention");
                byId.set(row.id, erased);
                writes.push(erased);
            }
        }
    }
    function isArchive(stay) {
        return !stay.rooms.length && !!stay.until && stay.until <= now && !expired.has(stay.id);
    }
    const access = (stayId) => {
        const stay = stays.get(stayId);
        if (!stay || (!stay.rooms.length && (!direction || !isArchive(stay))))
            deny();
        return stay;
    };
    function snapshot(archiveId) {
        const room = command.type === "list" && command.room;
        const scope = archiveId ? [access(archiveId)] :
            [...stays.values()].filter(stay => room ? stay.rooms.includes(room) : stay.rooms.length);
        const allowed = new Set(scope.map(stay => stay.id));
        const observations = [];
        const archiveIndex = includeArchives ? [] : undefined;
        for (const row of byId.values()) {
            if (row.kind !== "observation")
                continue;
            const stayId = canonical(row.stayId);
            const stay = stays.get(stayId);
            if (!stay || !(0, collective_1.fitsStay)(stay, row.room, row.occurredAt))
                continue;
            if (allowed.has(stayId))
                observations.push(visible(row, stayId));
            else if (archiveIndex && isArchive(stay)) {
                const { id, room, occurredAt, createdAt, categories, origin, interventions, status } = row;
                archiveIndex.push({
                    id, stayId, room, occurredAt, createdAt, categories, origin, interventions, status,
                    rooms: [...new Set(stay.segments.map(segment => segment.room))], from: stay.from, until: stay.until,
                    followUps: row.followUps.map(({ at, interventions }) => ({ at, interventions })),
                });
            }
        }
        return { result: { actor, direction, vacant, unverified, stays: scope, observations, ...(archiveIndex && { archiveIndex }) }, writes };
    }
    if (command.type === "list")
        return snapshot();
    if (command.type === "archive") {
        if (!direction || access(command.stayId).rooms.length)
            deny();
        return snapshot(command.stayId);
    }
    if (command.type === "export") {
        const stay = access(command.stayId);
        const versions = new Map(command.versions.map(row => [row.id, row.version]));
        if (versions.size !== command.versions.length)
            conflict();
        for (const row of byId.values()) {
            if (row.kind !== "observation" || canonical(row.stayId) !== command.stayId)
                continue;
            if (!(0, collective_1.fitsStay)(stay, row.room, row.occurredAt))
                continue;
            if (versions.get(row.id) !== row.version)
                conflict();
            versions.delete(row.id);
        }
        if (versions.size)
            conflict();
        return { result: { authorized: true }, writes };
    }
    if (command.type === "review" || command.type === "verify") {
        if (!direction)
            deny();
        const segment = candidates.get(command.room);
        const prior = segment && byId.get(segment.id);
        if (prior && prior.kind !== "verification")
            conflict();
        const previousId = prior === null || prior === void 0 ? void 0 : prior.previousId;
        if (command.type === "review") {
            const candidate = segment && { id: segment.id, from: segment.from, confirmed: segment.confirmed, previousId };
            const archives = [...stays.values()].filter(s => isArchive(s) && s.segments.some(seg => seg.room === command.room))
                .sort((a, b) => b.from.localeCompare(a.from));
            return { result: { candidate, archives }, writes };
        }
        if (!segment || command.id !== segment.id || previousId !== command.expectedLink)
            conflict();
        if (command.previousId) {
            const previous = access(command.previousId);
            if (previous.rooms.length || !previous.until || previous.until > segment.from || previous.from >= segment.from ||
                previous.id === segment.id || canonical(segment.id) !== segment.id || !segment.confirmed) {
                fail("Vérifiez les dates et les occupations avant de relier les deux séjours.");
            }
        }
        else if (segment.confirmed && !previousId)
            conflict();
        const verification = { kind: "verification", id: segment.id, previousId: command.previousId,
            version: ((prior === null || prior === void 0 ? void 0 : prior.version) || 0) + 1, updatedAt: now, actorId,
            changes: [...((prior === null || prior === void 0 ? void 0 : prior.changes) || []), { at: now, actorId, action: command.previousId ? "link" : previousId ? "unlink" : "confirm" }] };
        return { result: { authorized: true }, writes: [...writes, verification] };
    }
    const current = byId.get(command.id);
    if ((command.type === "delete" || command.type === "edit") && !direction)
        deny();
    if ((command.type === "create" || command.type === "edit") && command.categories.includes("improvement") &&
        (command.type === "create" || (current === null || current === void 0 ? void 0 : current.kind) !== "observation" || !current.categories.includes("improvement")))
        fail("Ce type d’observation n’est plus disponible.", 400);
    let next;
    const audit = { at: now, actorId, action: command.type };
    const anchor = (stayId, fields) => {
        const stay = access(stayId);
        if (fields.occurredAt > now)
            fail("L’observation ne peut pas être datée dans le futur.", 400);
        if (!(0, collective_1.fitsStay)(stay, fields.room, fields.occurredAt))
            fail("Cette date ne correspond pas à l’occupation de la chambre. Vérifiez le séjour.");
        const segment = registry.segments.find(s => s.room === fields.room && canonical(s.id) === stayId &&
            s.from <= fields.occurredAt && (!s.until || fields.occurredAt < s.until));
        if (!segment)
            conflict();
        return segment.id;
    };
    if (command.type === "create") {
        const { stayId } = command;
        const fields = { id: command.id, ...observationFields(command) };
        const segmentId = anchor(stayId, fields);
        if (current) {
            if (current.kind !== "observation" || current.stayId !== segmentId || current.audit[0].actorId !== actorId ||
                Object.entries(fields).some(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value)))
                conflict();
            return snapshot(access(stayId).rooms.length ? undefined : stayId);
        }
        next = { ...fields, kind: "observation", stayId: segmentId, actor, createdAt: now, updatedAt: now, version: 1,
            ...(fields.status === "resolved" ? { resolvedAt: now } : {}), followUps: [], audit: [audit] };
    }
    else {
        if (!current || current.kind !== "observation")
            deny();
        const stayId = canonical(current.stayId);
        access(stayId);
        if (current.version !== command.version)
            conflict();
        if (command.type === "delete")
            next = remove(current, actorId);
        else {
            next = { ...current, updatedAt: now, version: current.version + 1, audit: [...current.audit, audit] };
            if (command.type === "edit") {
                const fields = observationFields(command);
                if (current.followUps.some(item => item.at < fields.occurredAt))
                    fail("Un suivi précède cette date.", 400);
                audit.changed = Object.keys(fields).filter(key => JSON.stringify(current[key]) !==
                    JSON.stringify(fields[key]));
                next = { ...next, ...fields, stayId: anchor(stayId, fields) };
            }
            else if (command.type === "follow") {
                const { notes, status, interventions } = command;
                next.followUps = [...current.followUps, { id: followId, at: now, actor, notes, status, interventions }];
                next.status = status;
            }
            else if (command.type === "resolve")
                next.status = "resolved";
            else
                deny();
            if (next.status === "resolved")
                next.resolvedAt = current.resolvedAt || now;
            else
                delete next.resolvedAt;
        }
    }
    if (JSON.stringify(next).length > 420000)
        fail("Cette fiche a atteint la capacité du registre.", 413);
    byId.set(next.id, next);
    writes.push(next);
    const id = next.kind === "observation" ? next.stayId : (current === null || current === void 0 ? void 0 : current.kind) === "observation" && current.stayId;
    return snapshot(id && !access(canonical(id)).rooms.length ? canonical(id) : undefined);
}

return exports;
})();
return modules["./collectiveRegister"];
})();
// END GENERATED VIE COLLECTIVE
