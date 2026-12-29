// Foto-Check als Liste (nach der Aufnahme und im Editor)
import { h, zeile } from "./ui.js";

export const STUFE_TEXT = { gut: "Foto ist gut", mittel: "Geht, es geht aber genauer", schlecht: "Besser neu aufnehmen" };
export function checkListe(szene, { nurWichtig = false } = {}) {
  const l = nurWichtig ? szene.check.filter((c) => c.stufe !== "gut") : szene.check;
  return l.map((c) => zeile({ punkt: c.stufe, titel: c.titel, text: c.tipp || null, rechts: h("span.leise.klein", { stil: "text-align:right;max-width:45%" }, c.wert) }));
}
