import { jsPDF } from "jspdf";
import { displayDate } from "./domain";
import { categoryLabels, interventionLabels, originLabels, statusLabels, type CollectiveStay, type Observation } from "./collective";
import { collectiveSummary, type CollectiveFilters } from "./collectiveSummary";
import fonts from "./fonts/dmSans.json";

export type CollectiveContent = "summary" | "complete" | "history";
type Options = {
  observations: readonly Observation[];
  stay: CollectiveStay;
  room: string;
  filters: CollectiveFilters;
  content: CollectiveContent;
  generatedAt: string;
  day?: string;
  demonstration?: boolean;
};

const hotel = "Hôtel & Résidence Esbly";
const title = "Rapport de suivi de la vie collective";
const confidential = "Document confidentiel – Usage interne";
const left = 15, right = 195, width = right - left, bottom = 277;
const ink = "#172B28", teal = "#10594F", muted = "#485E59", border = "#CEDDD7", paper = "#EFF6F3";
const statusColors = { pending: "#884409", ongoing: "#225895", resolved: "#226144" };
const hour = (value: string) => value.slice(11, 16).replace(":", " h ");
const dateTime = (value: string) => displayDate(value) + " à " + hour(value);
function interventionText(values: Observation["interventions"]) {
  if (!values.length || values[0] === "none") return interventionLabels.none;
  const label = values.length === 1 ? "Intervention" : "Interventions";
  return label + " · " + values.map(key => interventionLabels[key]).join(" · ");
}

export function collectiveFilename(room: string, generatedAt: string) {
  return "Suivi_vie_collective_Chambre_" + room + "_" + displayDate(generatedAt).replaceAll("/", "-") + ".pdf";
}

/** One stay, one selection. PDF generation runs locally after the server authorizes the snapshot. */
export function buildCollectivePdf({ observations, stay, room, filters, content, generatedAt, day, demonstration }: Options) {
  if (!stay.segments.some(segment => segment.room === room)) throw new Error("Chambre sans lien avec le séjour.");
  const summary = collectiveSummary(observations, filters, day ?? generatedAt.slice(0, 10), { stay, room });
  const doc = new jsPDF({ format: "a4", orientation: "portrait", compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS("DMSans-Regular.ttf", fonts.regular);
  doc.addFileToVFS("DMSans-Bold.ttf", fonts.bold);
  doc.addFont("DMSans-Regular.ttf", "DMSans", "normal");
  doc.addFont("DMSans-Bold.ttf", "DMSans", "bold");
  doc.setProperties({ title: title + " · Chambre " + room, author: hotel, subject: confidential });

  function font(size: number, bold: boolean) {
    return doc.setFont("DMSans", bold ? "bold" : "normal").setFontSize(size);
  }
  function text(value: string, x: number, y: number, size: number, color = ink, bold = false, align: "left" | "right" | "center" = "left") {
    font(size, bold).setTextColor(color).text(value, x, y, { align });
  }
  function wrap(value: string, space: number, size: number, bold = false): string[] {
    // Normalize pasted text before measuring. Unsupported control characters truncate jsPDF's text run.
    const normalized = value.normalize("NFC").replace(/\p{Cc}|\u00ad/gu, " ").replace(/\s+/g, " ").trim()
      .replace(/(\d{1,2}) h (\d\d)/g, "$1\u00a0h\u00a0$2").replace(/« /g, "«\u00a0").replace(/ ([»?!:;])/g, "\u00a0$1");
    return font(size, bold).splitTextToSize(normalized, space);
  }
  function rule(y: number) {
    doc.setDrawColor(border).setLineWidth(0.25).line(left, y, right, y);
  }
  const filtersText = (content === "history" || !summary.total) && summary.filterLabels.length
    ? wrap("Sélection · " + summary.filterLabels.join(" · "), width, 9) : [];
  const top = 40 + filtersText.length * 4.5;
  let y = top;

  function header() {
    // Monochrome vector version of HotelBrand, legible in grayscale.
    doc.setFillColor(teal).roundedRect(left, 12, 12, 12, 3, 3, "F");
    doc.setDrawColor("#ffffff").setLineWidth(0.55);
    doc.line(17, 22, 25, 22).line(18, 22, 18, 15.5).line(18, 15.5, 21, 14).line(21, 14, 24, 15.5).line(24, 15.5, 24, 22);
    doc.rect(20.3, 20, 1.4, 2);
    for (const x of [20, 22]) for (const row of [16.4, 18.2]) doc.line(x, row, x, row + 0.6);
    text(hotel, 31, 15.3, 10, teal, true);
    text(title, 31, 22.8, 15, ink, true);
    text(demonstration ? "Démonstration · Données fictives" : confidential, right, 15.3, 8.5, muted, false, "right");
    text("Chambre " + room, right, 22.8, 14.5, teal, true, "right");
    text(summary.periodLabel, left, 31, 10, ink, true);
    text("Édité le " + dateTime(generatedAt) + " (Paris)", right, 31, 9, muted, false, "right");
    filtersText.forEach((value, i) => text(value, left, 36 + i * 4.5, 9, muted));
    rule(top - 5);
    y = top;
  }
  function nextPage() {
    doc.addPage();
    header();
  }
  function section(value: string) {
    text(value, left, y + 4, 12.5, teal, true);
    y += 8;
  }
  header();

  function overview() {
    section("Synthèse générale");
    const metrics = [
      [summary.total === 1 ? "Observation" : "Observations", summary.total],
      [summary.verbal === 1 ? "Rappel verbal" : "Rappels verbaux", summary.verbal],
      [summary.resolved === 1 ? "Résolue" : "Résolues", summary.resolved],
      ["En cours", summary.ongoing], ["À suivre", summary.pending],
      ["Dernière observation", displayDate(summary.last || "")],
    ];
    doc.setFillColor(paper).roundedRect(left, y, width, 17, 1.4, 1.4, "F");
    metrics.forEach(([label, count], i) => {
      const x = left + 28 * i + (i === 5 ? 20 : 14);
      if (i) doc.setDrawColor(border).setLineWidth(0.2).line(left + 28 * i, y + 3, left + 28 * i, y + 14);
      text(String(count), x, y + 7.3, i === 5 ? 11 : 14, teal, true, "center");
      text(String(label), x, y + 13, 8.4, muted, false, "center");
    });
    y += 22;
    for (const paragraph of summary.text.split(/\n+/)) {
      const lines = wrap(paragraph, width, 10.5);
      if (y + Math.min(2, lines.length) * 5 > bottom) nextPage();
      for (const line of lines) {
        if (y + 5 > bottom) nextPage();
        text(line, left, y + 3.7, 10.5);
        y += 5;
      }
      y += 1.6;
    }
    y += 3;

    function tableHeader(continued: boolean) {
      section("Répartition des observations" + (continued ? " (suite)" : ""));
      doc.setFillColor(paper).rect(left, y, width, 8, "F");
      text("Type d’observation", left + 3, y + 5.3, 9, teal, true);
      text("Nombre d’occurrences", 144, y + 5.3, 9, teal, true, "right");
      text("Dernière occurrence", right - 3, y + 5.3, 9, teal, true, "right");
      y += 8;
    }
    if (y + 16 + Math.min(2, summary.breakdown.length) * 7 > bottom) nextPage();
    tableHeader(false);
    for (const [i, line] of summary.breakdown.entries()) {
      const labels = wrap(categoryLabels[line.category], 84, 9.5);
      const h = labels.length * 4.5 + 2.5;
      const note = summary.multipleCategories && i === summary.breakdown.length - 1;
      if (y + h + (note ? 7 : 0) > bottom) { nextPage(); tableHeader(true); }
      labels.forEach((value, j) => text(value, left + 3, y + 4.7 + 4.5 * j, 9.5));
      text(String(line.count), 144, y + 4.7, 9.5, ink, true, "right");
      text(displayDate(line.last), right - 3, y + 4.7, 9.5, ink, false, "right");
      y += h;
      rule(y);
    }
    if (summary.multipleCategories) {
      text("Une observation peut relever de plusieurs catégories. Leur somme peut donc dépasser le total des observations.", left, y + 5, 8.5, muted);
      y += 7;
    }
    y += 5;
  }

  function history() {
    type Line = { value: string; size: number; color: string; bold: boolean; follow: boolean };
    const x = 56, step = 4.8, heading = 8;
    for (const [index, row] of summary.rows.entries()) {
      const lines: Line[] = [];
      function add(value: string, size: number, color = ink, bold = false, follow = false) {
        for (const line of wrap(value, right - x - (follow ? 4 : 0), size, bold))
          lines.push({ value: line, size, color, bold, follow });
      }
      add(row.categories.map(key => categoryLabels[key]).join(" · "), 10.8, ink, true);
      if (row.description) add(row.description, 10);
      add(originLabels[row.origin] + " · Enregistré par " + row.actor, 9, muted);
      add(interventionText(row.interventions), 9, muted);
      for (const entry of row.followUps) {
        add("Suivi du " + dateTime(entry.at) + " · " + entry.actor + " · " + statusLabels[entry.status], 9, teal, true, true);
        if (entry.notes) add(entry.notes, 9.5, ink, false, true);
        if (entry.interventions.length) add(interventionText(entry.interventions), 9, muted, false, true);
      }

      // Keep short entries whole. Oversized ones repeat their identifying column on every page.
      let offset = 0;
      const height = (n: number) => Math.max(n, 4) * step + 6;
      const full = height(lines.length);
      const needed = full <= bottom - top - heading ? full : height(4);
      if (y + needed + (index === 0 ? heading : 0) > bottom) nextPage();
      if (index === 0 || y === top) section("Historique détaillé" + (index ? " (suite)" : ""));
      while (offset < lines.length) {
        const take = Math.min(lines.length - offset, Math.floor((bottom - y - 6) / step));
        rule(y);
        const first = y + 6;
        text(displayDate(row.occurredAt) + (offset ? " (suite)" : ""), left, first, 10, teal, true);
        text(hour(row.occurredAt), left, first + step, 9.5, muted);
        text("Chambre " + row.room, left, first + 2 * step, 9.5);
        text(statusLabels[row.status], left, first + 3 * step, 9.5, statusColors[row.status], true);
        lines.slice(offset, offset + take).forEach(({ value, size, color, bold, follow }, i) => {
          const base = first + i * step;
          if (follow) doc.setDrawColor("#9EC2B7").setLineWidth(0.7).line(x, base - 3.1, x, base + 1.7);
          text(value, x + (follow ? 4 : 0), base, size, color, bold);
        });
        y += height(take);
        offset += take;
        if (offset < lines.length) { nextPage(); section("Historique détaillé (suite)"); }
      }
    }
  }

  if (!summary.total) {
    text("Aucune observation enregistrée sur la période sélectionnée.", left, y + 5, 11);
  } else {
    if (content !== "history") overview();
    if (content !== "summary") history();
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    rule(282);
    text(hotel, left, 288, 8.5, muted, true);
    text(confidential, 105, 288, 8.5, muted, false, "center");
    text("Page " + page + " sur " + pages, right, 288, 8.5, muted, false, "right");
  }
  return doc;
}
