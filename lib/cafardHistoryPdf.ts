import type jsPDF from "jspdf";
import { displayDate } from "./domain";
import { cafardOverview, cafardSection, reportScopes, type CafardReportFilter, type ReportRow } from "./reportData";

const margin = 14, width = 182, top = 25, bottom = 277;
const lineHeight = 4.3, padding = 2.4;
const columns = [
  { title: "Date", x: 0, width: 26 },
  { title: "Intervention", x: 26, width: 46 },
  { title: "Intervenant", x: 72, width: 32 },
  { title: "Observations", x: 104, width: 78 },
];
const ink = "#203A37", teal = "#10594F", subdued = "#536663", hairline = "#D2DFDB", amber = "#8C3D0C";
const clean = (text: string) => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u2013\u2014]/g, "-")
  .replace(/\s+/g, " ").trim();

/** A4 log, grouped by room. Long records continue under a repeated room and column header. */
export function buildCafardHistoryPdf(doc: jsPDF, rows: ReportRow[], end: string, hotelName: string, filter: CafardReportFilter = "all") {
  const overview = cafardOverview(rows, end, filter);
  const title = reportScopes.cafards.heading;
  doc.setProperties({ title: title + " · " + overview.selection + " · " + displayDate(end) });
  let y = 0;
  function style(size: number, bold = false, color = ink) {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(color);
  }
  function rule(top: number) {
    doc.setDrawColor(hairline);
    doc.setLineWidth(0.2);
    doc.line(margin, top, margin + width, top);
  }
  function header() {
    doc.setFillColor(teal);
    doc.rect(0, 0, 210, 2, "F");
    style(17, true, teal);
    doc.text(title, margin, 13);
    style(10, true, teal);
    doc.text(overview.selection, margin + width, 13, { align: "right" });
    style(9, false, subdued);
    doc.text(overview.title, margin, 19.5);
    rule(22);
    y = top;
  }
  function newPage() {
    doc.addPage();
    header();
  }

  header();
  const gap = 2;
  const cellWidth = (width + gap) / overview.metrics.length;
  for (const [index, metric] of overview.metrics.entries()) {
    const x = margin + index * cellWidth;
    doc.setFillColor("#EFF5F3");
    doc.roundedRect(x, y, cellWidth - gap, 14, 1, 1, "F");
    style(13, true, teal);
    doc.text(String(metric.count), x + 3, y + 6);
    style(8.5, false, subdued);
    doc.text(metric.label, x + 3, y + 11);
  }
  y += 17;
  if (overview.dueRooms) {
    style(10, true, amber);
    const lines: string[] = doc.splitTextToSize(overview.dueRooms, width - 7);
    const height = 5 + lines.length * 4.5;
    doc.setFillColor("#FFF2DE");
    doc.rect(margin, y, width, height, "F");
    lines.forEach((line, i) => doc.text(line, margin + 3, y + 6 + 4.5 * i));
    y += height + 3;
  }
  for (const note of overview.notes) {
    style(9, false, subdued);
    doc.text(note, margin, y + 3);
    y += 6;
  }
  if (!rows.length) {
    style(10);
    doc.text(overview.empty, margin, y + 7);
  }

  for (const [roomIndex, row] of rows.entries()) {
    const { location, state, flags, reminder, events } = cafardSection(row);
    const entries = events.map(event => {
      const cells = [displayDate(event.date), event.action, event.actor, event.notes].map((value, i) => {
        style(9.5, i === 1);
        return doc.splitTextToSize(clean(value || "-"), columns[i].width - padding * 2) as string[];
      });
      return { cells, lines: Math.max(...cells.map(cell => cell.length)) };
    });
    function sectionHeader(continued: boolean) {
      style(11, true);
      const heading = clean(location) + (continued ? " (suite)" : "");
      const labels: string[] = doc.splitTextToSize(heading, 47);
      style(9, true);
      const details: string[] = [state, ...(flags ? doc.splitTextToSize(flags, 52) : [])];
      const height = 5.5 + Math.max(labels.length, details.length) * 4.5;
      return { labels, details, height };
    }
    const first = sectionHeader(false);
    const total = first.height + 8 + entries.reduce((sum, entry) => sum + 4 + lineHeight * entry.lines, 0);
    // Keep short histories together. Don't leave a summary-only first page for a long first room.
    const firstEntry = first.height + 8 + 4 + lineHeight * Math.min(entries[0].lines, 3);
    const required = roomIndex > 0 && total <= bottom - top ? total : firstEntry;
    if (y + required > bottom) newPage();
    function drawSection(continued: boolean) {
      const { labels, details, height } = continued ? sectionHeader(true) : first;
      doc.setFillColor(row.cafard?.due ? "#FFF2DE" : "#E4F1ED");
      doc.rect(margin, y, width, height, "F");
      doc.setFillColor(row.cafard?.due ? amber : teal);
      doc.rect(margin, y, 1, height, "F");
      style(11, true, teal);
      labels.forEach((value, i) => doc.text(value, margin + 3, y + 6.5 + 4.5 * i));
      details.forEach((value, i) => {
        style(9, !i, i ? subdued : ink);
        doc.text(value, margin + 52, y + 6.3 + 4.5 * i);
      });
      if (reminder) {
        style(9, true, row.cafard?.due ? amber : teal);
        doc.text(reminder, margin + width - padding, y + 6.3, { align: "right" });
      }
      y += height;
      doc.setFillColor("#F6F8F7");
      doc.rect(margin, y, width, 8, "F");
      style(8.5, true, subdued);
      for (const column of columns) doc.text(column.title, margin + column.x + padding, y + 5.3);
      y += 8;
      rule(y);
    }
    drawSection(false);
    for (const [entryIndex, { cells, lines }] of entries.entries()) {
      let offset = 0;
      while (offset < lines) {
        const space = () => Math.floor((bottom - y - 4) / lineHeight);
        const remaining = lines - offset;
        if (space() < 1 || (entryIndex > 0 && remaining > space() && remaining * lineHeight + first.height + 17 <= bottom - top)) {
          newPage();
          drawSection(true);
        }
        const count = Math.min(remaining, space());
        for (const [index, cell] of cells.entries()) {
          style(9.5, index === 1);
          const values = index === 0 && offset ? cell : cell.slice(offset, offset + count);
          values.forEach((value, line) => doc.text(value, margin + columns[index].x + padding, y + 5.2 + lineHeight * line));
        }
        y += 4 + count * lineHeight;
        offset += count;
        rule(y);
      }
    }
    y += 3.5;
  }

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    rule(283);
    style(8.5, false, subdued);
    doc.text(clean(hotelName || "Hôtel Contrôle"), margin, 289, { maxWidth: 140 });
    doc.text("Page " + page + " / " + pages, margin + width, 289, { align: "right" });
  }
  return doc;
}
