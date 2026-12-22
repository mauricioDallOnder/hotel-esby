import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { buildCollectivePdf, collectiveFilename } from "../lib/collectivePdf";
import { collectiveSummary } from "../lib/collectiveSummary";
import { categoryLabels, type Category, type CollectiveStay, type Observation } from "../lib/collective";

const from = "2026-11-28T15:00", move = "2026-12-15T11:00", generatedAt = "2026-12-22T09:00";
const stay: CollectiveStay = {
  id: "fiction", from, rooms: ["402"],
  segments: [{ room: "401", from, until: move }, { room: "402", from: move }],
};
const options = { stay, room: "402", generatedAt, content: "complete", filters: {} } as const;
const entry = (patch: Partial<Observation> = {}): Observation => ({
  id: "fictif", stayId: stay.id, room: "402", occurredAt: "2026-12-20T20:45",
  categories: ["noise", "quiet"], description: "Écoute à l’étage, côté cour. Vérification du boîtier de l’entrée.",
  actor: "Équipe d’essai", origin: "staff", status: "resolved", interventions: ["verbal", "family"],
  followUps: [], createdAt: generatedAt, updatedAt: generatedAt, version: 1, ...patch,
});
const normalize = (value: string) => value.replace(/\s+/g, " ").trim();

// Inspect the compressed page streams, decoding the embedded DM Sans glyphs as in report-photos.test.ts.
function pages(doc: ReturnType<typeof buildCollectivePdf>) {
  const pdf = doc.output();
  assert.match(pdf, /^%PDF/);
  assert.ok(Math.abs(doc.internal.pageSize.getWidth() - 210) < 0.1);
  assert.ok(Math.abs(doc.internal.pageSize.getHeight() - 297) < 0.1);
  const fonts = new Map(["normal", "bold"].map(style => {
    const font = doc.setFont("DMSans", style).getFont();
    return [String(font.id), font] as const;
  }));
  const streams = [...pdf.matchAll(/stream\n([\s\S]*?)\nendstream/g)].slice(0, doc.getNumberOfPages());
  assert.equal(streams.length, doc.getNumberOfPages());
  return streams.map((match, index) => {
    const stream = inflateSync(Buffer.from(match[1], "binary")).toString("ascii");
    const boxes: { left: number; right: number; y: number; size: number }[] = [];
    const lines: string[] = [];
    for (const [, id, size, x, y, glyphs] of stream.matchAll(/BT\s+\/(F\d+)\s+([\d.]+)\s+Tf[^<]*?\s(-?[\d.]+) (-?[\d.]+) Td\s*<([0-9a-f]+)> Tj/gi)) {
      const font = fonts.get(id);
      assert.ok(font);
      const value = glyphs.replace(/.{4}/g, glyph => String.fromCodePoint(font.metadata.toUnicode[parseInt(glyph, 16)]));
      const w = doc.setFont("DMSans", font.fontStyle).setFontSize(+size).getTextWidth(value);
      const box = { left: +x, right: +x + w * doc.internal.scaleFactor, y: +y, size: +size };
      assert.ok(box.left >= 41 && box.right <= 554 && box.y > 21 && box.y < 808, "Hors marges · " + value);
      for (const prev of boxes) {
        if (box.left >= prev.right || box.right <= prev.left) continue;
        assert.ok(Math.abs(box.y - prev.y) >= (box.size + prev.size) * 0.5, "Chevauchement · " + value);
      }
      boxes.push(box);
      lines.push(value);
    }
    const text = normalize(lines.join(" "));
    assert.ok(text.includes("Page " + (index + 1) + " sur " + streams.length));
    assert.match(text, /Hôtel & Résidence Esbly/);
    assert.match(text, /Document confidentiel – Usage interne/);
    assert.match(text, /Chambre 402/);
    return text;
  });
}

test("empty reports and the French file name use the selected period and the Paris generation date", () => {
  assert.equal(collectiveFilename("402", generatedAt), "Suivi_vie_collective_Chambre_402_22-12-2026.pdf");
  for (const content of ["complete", "summary", "history"] as const) {
    const result = pages(buildCollectivePdf({ ...options, content, observations: [entry()], filters: { period: "today" } }));
    assert.equal(result.length, 1);
    assert.match(result[0], /Aucune observation enregistrée sur la période sélectionnée\./);
    assert.match(result[0], /Édité le 22\/12\/2026 à 09 h 00/);
    assert.doesNotMatch(result[0], /Écoute/);
  }
  assert.throws(() => buildCollectivePdf({ ...options, room: "499", observations: [entry()] }));
});

test("one page retains the exact French summary and history without counting follow-ups or labels twice", () => {
  const observations = [entry({ followUps: [
    { id: "b", at: "2026-12-21T18:35", notes: "Deuxième contrôle", actor: "Équipe", status: "resolved", interventions: ["none"] },
    { id: "a", at: "2026-12-20T21:15", notes: "Premier contrôle", actor: "Équipe", status: "ongoing", interventions: ["rules"] },
  ] })];
  const summary = collectiveSummary(observations, {}, "2026-12-22", options);
  const result = pages(buildCollectivePdf({ ...options, observations }));
  assert.equal(result.length, 1);
  const [text] = result;
  assert.ok(text.includes(normalize(summary.text)));
  assert.match(text, /1 Observation 1 Rappel verbal 1 Résolue 0 En cours 0 À suivre/);
  assert.match(text, /Leur somme peut donc dépasser/);
  assert.match(text, /Écoute à l’étage, côté cour\./);
  assert.match(text, /Signalement d’un membre du personnel · Enregistré par Équipe d’essai/);
  assert.match(text, /Rappel verbal · Échange avec la famille/);
  assert.match(text, /Premier contrôle.*Deuxième contrôle/);
});

test("the absence filter retains the French category in both the breakdown and the detailed history", () => {
  const observations = [entry(), entry({
    id: "absence-fictive", categories: ["absence"], interventions: ["none"],
    description: "La réception signale une absence pour la nuit.",
  })];
  const text = pages(buildCollectivePdf({ ...options, observations, filters: { category: "absence" } })).join(" ");
  assert.match(text, /Répartition des observations.*Absence de l’hôtel 1 20\/12\/2026/);
  assert.match(text, /Historique détaillé.*Absence de l’hôtel La réception signale une absence pour la nuit\./);
  assert.doesNotMatch(text, /Nuisances sonores|Écoute à l’étage/);
});

test("room transfers preserve the original location while a different stay and out-of-scope dates stay private", () => {
  const observations = [
    entry({ id: "previous", occurredAt: "2026-12-10T20:00", room: "401", description: "Ancienne chambre" }),
    entry({ id: "forbidden", stayId: "foreign", description: "AUTRE_OCCUPATION" }),
    entry({ id: "invalid", occurredAt: "2026-12-12T20:00", description: "MAUVAIS_LIEU" }),
    entry({ description: "Nouvelle chambre", followUps: [
      { id: "future", actor: "Employé", status: "pending", at: "2026-12-21T10:00", notes: "HORS_PERIODE", interventions: [] },
    ] }),
  ];
  const complete = pages(buildCollectivePdf({ ...options, observations })).join(" ");
  assert.match(complete, /Nouvelle chambre.*Chambre 401.*Ancienne chambre/);
  assert.doesNotMatch(complete, /AUTRE_OCCUPATION|MAUVAIS_LIEU/);
  const summary = pages(buildCollectivePdf({ ...options, observations, content: "summary", filters: { period: "7" } })).join(" ");
  assert.match(summary, /7 derniers jours/);
  assert.doesNotMatch(summary, /Historique détaillé|Nouvelle chambre|Ancienne chambre/);
  const filters = { period: "custom", start: "2026-12-14", end: "2026-12-20", intervention: "verbal", status: "resolved" } as const;
  const history = pages(buildCollectivePdf({ ...options, observations, content: "history", filters })).join(" ");
  assert.ok(history.includes("Sélection · " + collectiveSummary(observations, filters, "2026-12-22", options).filterLabels.join(" · ")));
  assert.match(history, /Nouvelle chambre/);
  assert.doesNotMatch(history, /HORS_PERIODE|AUTRE_OCCUPATION|MAUVAIS_LIEU|Synthèse générale|Ancienne chambre/);
});

test("dozens of records, long details and long words wrap inside the printable area on every page", () => {
  const observations = Array.from({ length: 34 }, (_, index) => entry({
    id: String(index),
    description: ("À l’étage, côté cour, œuvre de démonstration. ".repeat(index ? 4 : 90) + "W".repeat(index ? 0 : 500)) + " FIN_" + index + "_",
    categories: index === 0 ? Object.keys(categoryLabels) as Category[] : ["noise"],
  }));
  const result = pages(buildCollectivePdf({ ...options, observations }));
  assert.ok(result.length >= 5);
  for (const [i] of observations.entries()) {
    assert.equal(result.join(" ").split("FIN_" + i + "_").length, 2);
  }
  assert.ok(result.every(page => page.includes("Historique détaillé") || page.includes("Répartition des observations")));
  assert.match(result.join(" "), /œuvre de démonstration/);
});
