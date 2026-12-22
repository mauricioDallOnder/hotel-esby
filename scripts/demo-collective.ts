// Run with node --import tsx scripts/demo-collective.ts <output.pdf>. No hotel data is read.
import { writeFileSync } from "node:fs";
import type { CollectiveStay, Observation } from "../lib/collective";
import { buildCollectivePdf } from "../lib/collectivePdf";

const room = "402"; // Deliberately outside this hotel's inventory.
const from = "2026-12-02T15:00";
const stay: CollectiveStay = { id: "demo", rooms: [room], from, segments: [{ room, from }] };
const generatedAt = "2026-12-22T09:00";
const facts: Pick<Observation, "occurredAt" | "categories" | "description" | "origin" | "interventions" | "status">[] = [
  {
    occurredAt: "2026-12-03T19:35", categories: ["children", "running"], origin: "direct",
    description: "Pendant la ronde, deux enfants couraient dans le couloir du quatrième étage. Ils se sont arrêtés après le rappel.",
    interventions: ["verbal"], status: "resolved",
  },
  {
    occurredAt: "2026-12-05T21:10", categories: ["noise"], origin: "resident",
    description: "Un résident a signalé de la musique audible depuis le palier. Lors du passage de l’équipe à 21 h 20, aucune musique n’était audible.",
    interventions: ["none"], status: "resolved",
  },
  {
    occurredAt: "2026-12-10T18:45", categories: ["children"], origin: "staff",
    description: "L’équipe d’étage a signalé un jeu de ballon près de l’escalier. La réception a rappelé les règles de circulation dans le couloir.",
    interventions: ["rules", "family"], status: "resolved",
  },
  {
    occurredAt: "2026-12-15T20:15", categories: ["children", "running"], origin: "direct",
    description: "Deux enfants couraient entre le palier et l’ascenseur. Un adulte les a accompagnés dans la chambre après notre échange.",
    interventions: ["verbal", "family"], status: "resolved",
  },
  {
    occurredAt: "2026-12-18T19:20", categories: ["noise"], origin: "direct",
    description: "Une enceinte diffusait de la musique à proximité de la porte ouverte. Le volume a été réduit à la demande de l’équipe.",
    interventions: ["verbal"], status: "resolved",
  },
  {
    occurredAt: "2026-12-20T17:05", categories: ["absence"], origin: "staff",
    description: "La réception a signalé que la famille avait annoncé son absence pour la nuit du 20 au 21 décembre.",
    interventions: ["none"], status: "resolved",
  },
  {
    occurredAt: "2026-12-21T18:10", categories: ["clutter"], origin: "direct",
    description: "Deux cartons étaient posés devant la porte. L’équipe a demandé de dégager le passage avant la prochaine ronde.",
    interventions: ["family"], status: "pending",
  },
];
const observations = facts.map<Observation>((fact, index) => ({
  ...fact, id: "demo-" + index, stayId: stay.id, room, actor: "Équipe de démonstration",
  version: 1, createdAt: fact.occurredAt, updatedAt: fact.occurredAt, followUps: [],
}));
observations[4].followUps = [{
  at: "2026-12-18T20:00", id: "suivi-fictif", actor: "Équipe de démonstration", status: "resolved",
  interventions: ["none"], notes: "Lors du deuxième passage, la porte était fermée et aucune musique n’était audible depuis le palier.",
}];
observations[5].followUps = [{
  at: "2026-12-21T10:15", id: "retour-fictif", actor: "Équipe de démonstration", status: "resolved",
  interventions: ["none"], notes: "La famille s’est présentée à la réception à 10 h 15 pour signaler son retour.",
}];
const file = process.argv[2];
if (!file?.toLowerCase().endsWith(".pdf")) throw new Error("Indiquez le fichier PDF de destination.");
const doc = buildCollectivePdf({ observations, stay, room, filters: {}, content: "complete", generatedAt, demonstration: true });
writeFileSync(file, Buffer.from(doc.output("arraybuffer")), { flag: "wx" });
