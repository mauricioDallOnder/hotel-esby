import type { Issue } from "./domain";
import { roomFindings, type RoomEntry, type RoomInspection } from "./rooms";

/** Verify all new issue IDs and their original visit even when a later edit has changed their details. */
export function hasInspectionCreations(record: RoomInspection, issue?: Issue, created?: Issue[], source?: RoomEntry) {
  if (source?.schemaVersion === 9 && (record.schemaVersion !== 9 || record.photoIds?.length !== source.photosData.length)) return false;
  if (record.schemaVersion !== 9) return !record.createdIssue || issue?.id === record.id;
  const associations = record.issueAssociations || [];
  const newLinks = associations.filter(item => item.source === "created");
  if (!created || record.createdIssue !== Boolean(newLinks.length) || created.length !== newLinks.length ||
    new Set(newLinks.map(item => item.issueId)).size !== newLinks.length ||
    new Set(associations.map(item => item.key)).size !== associations.length) return false;
  const findings = roomFindings(source || record);
  return findings.every(finding => associations.some(item => item.key === finding.key)) &&
    newLinks.every(item => item.key === item.findingKey && findings.some(finding => finding.key === item.key) &&
      created.some(value => value.id === item.issueId && value.history?.[0]?.inspectionId === record.id &&
      JSON.stringify(value.photoIds) === JSON.stringify(record.photoIds) &&
      value.roomFindings?.some(finding => finding.key === item.findingKey)));
}

/** A later issue version is also a receipt if its history retains this inspection. */
export function hasInspectionUpdates(record: RoomInspection, issues: readonly Issue[] | undefined, links = record.issueLinks) {
  if (record.schemaVersion === 9 && record.issueAssociations?.some(item => item.source !== "created" &&
      !links?.some(link => link.key === item.key && link.issueId === item.issueId && link.outcome === item.outcome))) return false;
  return (links || []).every(link => !link.outcome || (
    record.issueAssociations?.some(item => item.source === "existing" && item.key === link.key && item.issueId === link.issueId &&
      item.outcome === link.outcome && (!link.findingKey || item.findingKey === link.findingKey)) &&
    issues?.some(issue => issue.id === link.issueId && issue.history?.some(event => event.inspectionId === record.id))
  ));
}
