import jsPDF from "jspdf";
import { cafardCard, cardColors as colors } from "./cafardCard";
import { displayDate } from "./domain";
import { cafardOverview, reportScopes, type ReportRow } from "./reportData";
// Unmodified TrueType files, encoded for jsPDF's VFS. See fonts/OFL.txt.
// https://github.com/googlefonts/dm-fonts/tree/4412393b7d2de9fe7a92064c2dce9b5af5d7fd26/Sans/fonts/ttf
import fonts from "./fonts/dmSans.json";

const width = 402;
const rowStep = 18.5;
type Card = ReturnType<typeof cafardCard>;

function font(doc: jsPDF, size: number, bold = false) {
  return doc.setFont("DMSans", bold ? "bold" : "normal").setFontSize(size);
}

/** Measure in points before choosing the MediaBox. A room has its own sheet,
 * with a continuation only if its history would exceed the PDF page limit. */
function layout(doc: jsPDF, card: Card, footerExtra: number) {
  function wrap(text: string, space: number, size: number, bold = false): string[] {
    return font(doc, size, bold).splitTextToSize(text.trim().replace(/\s+/g, " "), space);
  }
  const heading = wrap(card.description, card.room ? 245 : 337, 15.3, true);
  const badgeTop = 112 + (heading.length - 1) * rowStep;
  const badgeWidth = font(doc, 13.5, true).getTextWidth(card.status) + 20;
  const recurrenceWidth = doc.getTextWidth(card.recurrence) + 20;
  const stacked = card.recurrence && badgeWidth + 9 + recurrenceWidth > 337;
  const datesY = badgeTop + 48 + (stacked ? 32 : 0);
  const treatment = wrap(card.treatment, 162, 15.2, true);
  const divider = datesY + 36 + (treatment.length - 1) * rowStep + (card.reminder ? 23 : 0);
  const firstY = divider + 52;
  const entries = card.history.map(event => {
    const title = wrap(event.title, 315, 15.2, true);
    const byline = wrap(event.byline, 315, 13.9);
    const notes = event.notes.trim() ? wrap(event.notes, 315, 14.1) : [];
    const sourceY = (title.length - 1) * rowStep + 20.4;
    const notesY = sourceY + (byline.length - 1) * rowStep + 21.6;
    const height = notesY + 17 + (notes.length ? 21.5 + (notes.length - 1) * rowStep : 0);
    return { title, byline, notes, color: event.color, sourceY, notesY, height };
  });
  const header = { card, heading, badgeTop, badgeWidth, recurrenceWidth, stacked, datesY, treatment, divider };
  const page = (continued: boolean) => ({ ...header, continued, height: firstY + 32 + footerExtra, entries: [] as typeof entries });
  const pages = [page(false)];
  for (const entry of entries) {
    let current = pages[pages.length - 1];
    if (current.entries.length && current.height + entry.height > 14_400) {
      current = page(true);
      pages.push(current);
    }
    current.entries.push(entry);
    current.height += entry.height;
  }
  return pages;
}

export function buildCafardCardsPdf(rows: ReportRow[], end: string, hotelName: string) {
  const doc = new jsPDF({ unit: "pt", compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS("DMSans-Regular.ttf", fonts.regular);
  doc.addFileToVFS("DMSans-Bold.ttf", fonts.bold);
  doc.addFont("DMSans-Regular.ttf", "DMSans", "normal");
  doc.addFont("DMSans-Bold.ttf", "DMSans", "bold");
  const title = reportScopes.cafards.heading;
  const date = displayDate(end);
  doc.setProperties({ title: title + " · En cours · " + date, author: hotelName });
  const hotel = hotelName.trim() === "Hôtel Résidence Esbly" ? "Hôtel et Résidence Esbly" : hotelName.trim();
  const footer: string[] = font(doc, 11.7, true).splitTextToSize(hotel || "Hôtel Contrôle", 275);
  const footerExtra = (footer.length - 1) * 14;
  const pages = rows.flatMap(row => layout(doc, cafardCard(row), footerExtra));

  function text(value: string, x: number, y: number, size: number, color: string, bold = false, right = false) {
    font(doc, size, bold).setTextColor(color).text(value, x, y, { align: right ? "right" : "left" });
  }
  function sheet(page: number, height: number) {
    doc.addPage([width, height], height < width ? "landscape" : "portrait");
    doc.setFillColor(colors.background).rect(0, 0, width, height, "F");
    text(title, 18, 30, 18, colors.ink, true);
    text(page + " / " + Math.max(1, pages.length), 384, 29, 12, colors.mint, true, true);
    footer.forEach((line, i) => text(line, 18, height - 16 - footerExtra + i * 14, 11.7, colors.secondary, true));
    text(date, 384, height - 16 - footerExtra, 11.7, colors.secondary, false, true);
  }

  if (!pages.length) {
    sheet(1, 150 + footerExtra);
    text(cafardOverview(rows, end, "open").empty, 18, 80, 14, colors.secondary);
  }
  pages.forEach((page, index) => {
    const { card, badgeTop, badgeWidth, datesY, divider } = page;
    const height = Math.ceil(page.height);
    sheet(index + 1, height);
    const bottom = height - 41 - footerExtra;
    doc.setFillColor(colors.panel).setDrawColor(colors.rule).setLineWidth(1);
    doc.roundedRect(13, 46, 376, bottom - 46, 16, 16, "FD");
    doc.saveGraphicsState().roundedRect(13, 46, 376, bottom - 46, 16, 16, null).clip().discardPath();
    doc.setFillColor(card.accent).rect(13, 46, 5.5, bottom - 46, "F");
    doc.restoreGraphicsState();

    if (card.room) text(card.room, 31, 96, 40, colors.ink, true);
    const labelX = card.room ? 123 : 32;
    page.heading.forEach((line, i) => text(line, labelX, 76 + rowStep * i, 15.3, colors.ink, true));
    text(card.occupancy, labelX, badgeTop - 15, 14.4, colors.secondary);
    doc.setFillColor(card.accent).roundedRect(32, badgeTop, badgeWidth, 24.5, 12.25, 12.25, "F");
    text(card.status, 42, badgeTop + 16.9, 13.5, colors.background, true);
    if (card.recurrence) {
      const x = page.stacked ? 32 : 41 + badgeWidth;
      const y = page.stacked ? badgeTop + 32 : badgeTop;
      doc.setDrawColor("#BD9356").roundedRect(x, y, page.recurrenceWidth, 24.5, 12.25, 12.25, "S");
      text(card.recurrence, x + 10, y + 16.9, 13.5, colors.a_verifier, true);
    }

    text("Dernier signalement", 32, datesY, 13.2, colors.secondary);
    text(card.detection, 32, datesY + 21, 15.2, colors.ink, true);
    text("Dernier traitement", 207, datesY, 13.2, colors.secondary);
    page.treatment.forEach((line, i) => text(line, 207, datesY + 21 + rowStep * i, 15.2, colors.ink, true));
    if (card.reminder) text(card.reminder, 32, divider - 13, 13.2, colors.a_verifier);
    doc.setFillColor(colors.rule).rect(32, divider, 337, 0.8, "F");
    text("Historique (" + card.history.length + ")" + (page.continued ? " · suite" : ""), 32, divider + 24, 15.8, colors.mint, true);
    doc.setFillColor(colors.rule).rect(37, divider + 41, 1.8, bottom - 16 - (divider + 41), "F");
    let y = divider + 52;
    for (const entry of page.entries) {
      doc.setFillColor(entry.color).circle(37.9, y - 5.3, 5.1, "F");
      entry.title.forEach((line, i) => text(line, 54, y + rowStep * i, 15.2, colors.ink, true));
      entry.byline.forEach((line, i) => text(line, 54, y + entry.sourceY + rowStep * i, 13.9, colors.secondary));
      entry.notes.forEach((line, i) => text(line, 54, y + entry.notesY + rowStep * i, 14.1, colors.ink));
      y += entry.height;
    }
  });
  // jsPDF requires a starter page before the embedded fonts can be measured.
  doc.deletePage(1);
  return doc;
}
