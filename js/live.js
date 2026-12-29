// Bewertet, was die Kamera gerade sieht, und wählt EINEN Hinweis aus. Reine Rechnung, ohne Oberfläche.
import { zahl } from "./ui.js";

// Grenzen wie im Foto-Check des Rechenkerns (Szene.ampel): Feldgröße in Pixeln bei 4000 px langer Bildseite, Winkel in Grad
export const GRENZEN = { feld_gut: 60, feld_mittel: 35, winkel_min: 25, winkel_max: 70, ruhe: 0.012 };

export const boardVon = (erg, key) => erg?.boards?.find((b) => b.key === key) || null;

/** Wie stark hat sich das Board seit dem letzten Bild bewegt (Anteil der Bildgröße)? */
export function bewegung(erg, vorher) {
  const a = erg?.boards?.[0], b = a && boardVon(vorher, a.key);
  if (!a || !b) return 1;
  return Math.max(...a.umriss.map((p, i) => Math.hypot(p[0] - b.umriss[i][0], p[1] - b.umriss[i][1])));
}

/** Für Messfotos: { stufe, symbol, hinweis, chips }. lang = lange Seite des späteren Fotos in Pixeln */
export function bewerteMessfoto(erg, vorher, lang = 4000) {
  const boards = erg?.boards || [];
  if (!boards.length) return { stufe: "schlecht", symbol: "board", hinweis: "Board A und B ins Bild nehmen", chips: [] };
  const a = boards[0], feld = a.feld_rel * lang;
  const winkel = a.winkel < GRENZEN.winkel_min ? "schlecht" : a.winkel > GRENZEN.winkel_max ? "mittel" : "gut";
  const abstand = feld >= GRENZEN.feld_gut ? "gut" : feld >= GRENZEN.feld_mittel ? "mittel" : "schlecht";
  const chips = [
    ...boards.map((b) => ({ text: b.key, symbol: "board", stufe: b.ganz ? "gut" : "mittel" })),
    ...(boards.length === 1 ? [{ text: a.key === "A" ? "B fehlt" : "2. Board fehlt", symbol: "board", stufe: "mittel" }] : []),
    { text: `${zahl(a.abstand_mm / 1000, 1)} m`, symbol: "abstand", stufe: abstand },
  ];
  const nichtGanz = boards.find((b) => !b.ganz);
  let r;
  if (winkel === "schlecht") r = ["schlecht", "hoch", "Handy höher halten"];
  else if (abstand === "schlecht") r = ["schlecht", "abstand", "Zu weit weg, näher herangehen"];
  else if (nichtGanz) r = ["mittel", "einpassen", `Board ${nichtGanz.key} ist nicht vollständig erkennbar`];
  else if (winkel === "mittel") r = ["mittel", "runter", "Handy tiefer halten"];
  else if (abstand === "mittel") r = ["mittel", "abstand", "Etwas näher wird genauer"];
  else if (bewegung(erg, vorher) > GRENZEN.ruhe) r = ["mittel", "ruhig", "Ruhig halten"];
  else if (boards.length === 1) r = ["mittel", "board", "Mit zweitem Board genauer"];
  else r = ["gut", "haken", "Gut so, auslösen"];
  return { stufe: r[0], symbol: r[1], hinweis: r[2], chips, winkel: a.winkel };
}

/** Kalibrierung: Wohin muss Board A als Nächstes? Gibt die Zielmitte (0..1) für Feld i (0..8) zurück. */
export function zielMitte(i, groesse) {
  const rand = 0.035, [b, h] = [Math.min(0.9, groesse[0]), Math.min(0.9, groesse[1])];
  const x = [rand + b / 2, 0.5, 1 - rand - b / 2][i % 3], y = [rand + h / 2, 0.5, 1 - rand - h / 2][Math.floor(i / 3)];
  return [x, y];
}
/** Wird das Handy quer gehalten? „Oben“ zeigt dann im Hochkant-Bild zur Seite (oder das Bild ist schon mitgedreht). */
export function handyQuer(erg, b) {
  const seitlich = Math.abs(b.oben[0]) > Math.abs(b.oben[1]);
  return erg.hoehe >= erg.breite ? seitlich : !seitlich;
}
/** stand: { ziel (Feld 0..8), sektoren (Set schon benutzter Richtungen 0..11) }. Gibt bereit = darf auslösen.
 *  Reihenfolge = Wichtigkeit: Board sehen, ganz erkennen, Abstand, Winkel, Lage im Bild, stillhalten.
 *  vorige = letzte Bewertung: was schon gut war, darf etwas weiter abweichen (sonst springt der Hinweis an der Grenze hin und her). */
export const KALIB_WINKEL = [25, 68];
const STILL = "Stillhalten";
export function bewerteKalibrierung(erg, vorher, runde, stand, vorige = null) {
  const a = boardVon(erg, "A"), b = boardVon(erg, "B"), war = vorige?.rang ?? 0;
  const nein = (rang, symbol, hinweis, stufe = "mittel", mehr = {}) => ({ bereit: false, rang, symbol, hinweis, stufe, a, b, ...mehr });
  if (!a) return nein(0, "board", "Board A ins Bild nehmen", "schlecht");
  if (!a.ganz) return nein(1, "einpassen", "Board A ist nicht vollständig erkennbar");
  if (runde.boards === "AB") {
    if (!b) return nein(1, "board", "Auch Board B ins Bild nehmen");
    if (!b.ganz) return nein(1, "einpassen", "Board B ist nicht vollständig erkennbar");
  }
  const luft = war > 2 ? 0.05 : 0, spiel = war > 3 ? 2 : 0;
  if (runde.art === "quer" && !handyQuer(erg, a)) return nein(1, "handy_quer", "Handy um 90° drehen");
  if (a.abstand_mm < runde.abstand[0] * (1 - luft)) return nein(2, "abstand", "Weiter weg gehen");
  if (a.abstand_mm > runde.abstand[1] * (1 + luft)) return nein(2, "abstand", "Näher herangehen");
  if (a.winkel < KALIB_WINKEL[0] - spiel) return nein(3, "hoch", "Handy höher halten");
  if (a.winkel > KALIB_WINKEL[1] + spiel) return nein(3, "runter", "Handy tiefer halten");
  let ziel = {};
  if (runde.art === "gitter" || runde.art === "quer") {
    const z = zielMitte(stand.ziel, a.groesse), nah = (runde.art === "quer" ? 0.1 : 0.075) + (war > 4 && vorige.ziel === stand.ziel ? 0.02 : 0);
    ziel = { zielMitte: z, ziel: stand.ziel };
    if (Math.abs(z[0] - a.mitte[0]) > nah || Math.abs(z[1] - a.mitte[1]) > nah) return nein(4, "ziel", "Board A in den Rahmen bringen", "mittel", ziel);
  }
  if (runde.art === "rundherum") {
    const sektor = Math.floor((a.richtung_paar ?? a.richtung) / 30) % 12;
    ziel = { sektor };
    if (stand.sektoren.has(sektor)) return nein(4, "drehen", "Um die Boards herumgehen", "mittel", ziel);
  }
  if (bewegung(erg, vorher) > 0.01) return nein(5, "ruhig", STILL, "gut", ziel);
  return { bereit: true, rang: 6, symbol: "ruhig", hinweis: STILL, stufe: "gut", a, b, ...ziel };
}
