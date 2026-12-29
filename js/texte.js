// Alle längeren Texte der App an einer Stelle. Hier ändern, dann ändert es sich überall.
// Werte und Regeln stammen aus der Projekt-Dokumentation (Kurzguide Fotos, Kalibrier-Plan, Fehleranalyse).

export const APP_NAME = "ChArUco Messung";
export const FASSUNG = "1.1.2";

/** Werkzeuge: Name, Symbol, Anzahl Punkte und Anleitung je Punkt. Neues Werkzeug = neuer Eintrag. */
export const WERKZEUGE = {
  moebel: {
    name: "Möbel", symbol: "moebel", punkte: 4, fang: true, skizze: "moebel",
    schritte: ["Vorderste untere Ecke, direkt am Boden", "Obere Ecke genau darüber", "Nächste obere Ecke an der Oberkante",
      "Obere Ecke am anderen Kantenende"],
  },
  boden: { name: "Strecke", symbol: "strecke", punkte: 2, fang: true, skizze: "boden", schritte: ["Anfang, direkt auf dem Boden", "Ende, auch auf dem Boden"] },
  hoehe: { name: "Höhe", symbol: "hoehe", punkte: 2, fang: true, skizze: "hoehe", schritte: ["Fußpunkt am Boden", "Höchster Punkt genau darüber"] },
  wanddef: { name: "Wand festlegen", symbol: "wand", punkte: 2, fang: true, skizze: "wanddef",
    schritte: ["Punkt, wo die Wand auf den Boden trifft", "Zweiter Punkt auf derselben Kante, weit weg"] },
  wand: { name: "Strecke an der Wand", symbol: "wand_strecke", punkte: 2, fang: true, skizze: "wand", schritte: ["Anfang auf der Wand", "Ende auf der Wand"] },
  wandabstand: { name: "Abstand zur Wand", symbol: "wandabstand", punkte: 1, fang: true, skizze: "wandabstand", schritte: ["Punkt am Boden"] },
};
export const ART_NAME = { moebel: "Möbel", quader: "Möbel", boden: "Strecke am Boden", hoehe: "Höhe", wand: "Strecke an der Wand", wandabstand: "Abstand zur Wand" };

/** Foto-Regeln (Startbildschirm, Einstellungen). Quelle: Kurzguide Fotos. */
export const FOTO_REGELN = [
  ["board", "Zwei Boards auf den Boden", "A und B links und rechts vom Möbel, mindestens 1 m auseinander. Mit nur einem Board sind Maße nur bis etwa 50 cm um das Board verlässlich."],
  ["winkel", "Schräg von oben", "Aus Stehhöhe mit 30 bis 60° nach unten, 1 bis 2 m Abstand."],
  ["einpassen", "Alles ganz im Bild", "Möbel und Boards mit etwas Luft zum Rand. Nichts verdeckt die Boards."],
  ["kamera", "Hauptkamera 1×, kein Blitz", "Öffnet sich die Handy-Kamera, 1× stehen lassen. Kein Zoom, kein Weitwinkel."],
  ["ruhig", "Papier glatt, Handy ruhig", "Wellen im Papier und unscharfe Kanten machen die Maße ungenau."],
];

export const GENAUIGKEIT = "Der Wert von ± bezeichnet die geschätzte Ungenauigkeit der Messung.";

/** Kalibrierung: vier Runden. Die Zielwerte steuern auch die Live-Hilfe in kalibrierung.js. */
export const KALIB_RUNDEN = [
  { id: "nah", titel: "Nah", kurz: "ca. 0,6 m", fotos: 9, art: "gitter", abstand: [420, 830], boards: "A",
    text: "Stehen bleiben, nur das Handy schwenken. Board A nacheinander in die 9 Rahmen legen." },
  { id: "mittel", titel: "Mittel", kurz: "ca. 1 m", fotos: 9, art: "gitter", abstand: [780, 1300], boards: "A",
    text: "Auf die andere Seite gehen und etwas höher halten. Wieder 9 Rahmen mit Board A füllen." },
  { id: "weit", titel: "Messabstand", kurz: "ca. 1,5 m", fotos: 9, art: "rundherum", abstand: [1250, 2300], boards: "AB",
    text: "Um die Boards herumgehen. Board A und B sind beide ganz im Bild." },
  { id: "quer", titel: "Quer", kurz: "Handy quer", fotos: 3, art: "quer", abstand: [420, 1300], boards: "A",
    text: "Handy um 90° drehen. Board A nacheinander in die drei Rahmen in den Bildecken bringen." },
];
export const KALIB_VORBEREITUNG = [
  ["board", "Board A und B glatt aufkleben", "Auf Pappe oder Karton, ohne Wellen."],
  ["abstand", "Mit 40 cm Lücke auf den Boden", "Beide flach und nebeneinander. Danach nicht mehr bewegen."],
  ["kamera", "Helles, gleichmäßiges Licht", "Kein Blitz und keine Spiegelung auf dem Papier."],
];
