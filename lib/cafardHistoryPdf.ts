import type jsPDF from "jspdf";
import { displayDate } from "./domain";
import { cafardSection, reportScopes, reportSummary, type ReportRow } from "./reportData";

const margin = 14, width = 182, bottom = 277;
const lineHeight = 4.3, padding = 2.4;
const columns = [
  { title: "Date", x: 0, width: 26 },
  { title: "Intervention", x: 26, width: 46 },
  { title: "Intervenant", x: 72, width: 32 },
  { title: "Observations", x: 104, width: 78 },
];
const ink = "#203A37", teal = "#10594F", subdued = "#536663", hairline = "#D2DFDB";
const clean = (text: string) => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u2013\u2014]/g, "-")
  .replace(/\s+/g, " ").trim();

/** A4 log, grouped by room. Long records continue under a repeated room and column header. */
export function buildCafardHistoryPdf(doc: jsPDF, rows: ReportRow[], end: string, hotelName: string) {
  const overview = reportSummary(rows, "cafards", end)!;
  const title = reportScopes.cafards.heading;
  doc.setProperties({ title: title + " · " + displayDate(end) });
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
    doc.text(title, margin, 15);
    style(9, false, subdued);
    doc.text(overview.title, margin + width, 15, { align: "right" });
    y = 21;
  }
  function newPage() {
    doc.addPage();
    header();
  }

  header();
  const cellWidth = width / overview.metrics.length;
  for (const [index, metric] of overview.metrics.entries()) {
    const x = margin + index * cellWidth;
    style(13, true, teal);
    doc.text(String(metric.count), x, y + 4);
    style(8.5, false, subdued);
    doc.text(metric.label, x, y + 9);
  }
  y += 14;
  for (const note of overview.notes) {
    style(9, false, subdued);
    doc.text(note, margin, y);
    y += 5;
  }
  if (!rows.length) {
    style(10);
    doc.text(reportScopes.cafards.empty, margin, y + 7);
  }

  for (const row of rows) {
    const { location, summary, events } = cafardSection(row);
    style(9.5);
    const entries = events.map(event => {
      const cells = [displayDate(event.date), event.action, event.actor, event.notes].map((value, i) =>
        doc.splitTextToSize(clean(value || "-"), columns[i].width - padding * 2) as string[]);
      return { cells, lines: Math.max(...cells.map(cell => cell.length)) };
    });
    function sectionHeader(continued: boolean) {
      style(11, true);
      const heading = clean(location) + (continued ? " (suite)" : "");
      const labels: string[] = doc.splitTextToSize(heading, 55);
      style(9);
      const descriptions: string[] = doc.splitTextToSize(clean(summary), width - 63);
      const height = 6 + Math.max(labels.length, descriptions.length) * 4.6;
      return { labels, descriptions, height };
    }
    const first = sectionHeader(false);
    const total = first.height + 8 + entries.reduce((sum, entry) => sum + 4 + lineHeight * entry.lines, 0);
    // Keep a short room together, but let long histories begin on the current page.
    const firstEntry = first.height + 8 + 4 + lineHeight * entries[0].lines;
    const required = total <= bottom - 21 ? total : Math.min(firstEntry, bottom - 21);
    if (y + required > bottom) newPage();
    function drawSection(continued: boolean) {
      const { labels, descriptions, height } = continued ? sectionHeader(true) : first;
      doc.setFillColor("#E4F1ED");
      doc.rect(margin, y, width, height, "F");
      style(11, true, teal);
      labels.forEach((value, i) => doc.text(value, margin + padding, y + 6.7 + 4.6 * i));
      style(9, false, row.cafard?.due ? "#8C3D0C" : ink);
      descriptions.forEach((value, i) => doc.text(value, margin + width - padding, y + 6.5 + 4.6 * i, { align: "right" }));
      y += height;
      style(8.5, true, subdued);
      for (const column of columns) doc.text(column.title, margin + column.x + padding, y + 5.3);
      y += 8;
      rule(y);
    }
    drawSection(false);
    for (const { cells, lines } of entries) {
      let offset = 0;
      while (offset < lines) {
        const space = () => Math.floor((bottom - y - 4) / lineHeight);
        const remaining = lines - offset;
        if (space() < 1 || (remaining > space() && remaining * lineHeight + first.height + 17 <= bottom - 21)) {
          newPage();
          drawSection(true);
        }
        const count = Math.min(remaining, space());
        style(9.5);
        for (const [index, cell] of cells.entries()) {
          const values = index === 0 && offset ? cell : cell.slice(offset, offset + count);
          values.forEach((value, line) => doc.text(value, margin + columns[index].x + padding, y + 5.2 + lineHeight * line));
        }
        y += 4 + count * lineHeight;
        offset += count;
        rule(y);
      }
    }
    y += 5;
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
