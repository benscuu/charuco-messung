// Zeichnet Messungen, Wände und Objekte. Wird für den Bildschirm UND das gespeicherte Bild benutzt,
// damit beides gleich aussieht. zu(p) rechnet Roh-Bildpunkte in Zeichenflächen-Punkte um, s = Strichstärke.
import { zahl } from "./ui.js";

export const STIL = {
  linie: "#ffffff", saum: "rgba(0,0,0,.6)", schild: "rgba(12,12,14,.86)", schildAktiv: "#ffffff", schrift: "#ffffff", schriftAktiv: "#0b0b0d",
  wand: "#d6d6dc", gut: "#34c971", fehler: "#ff5147", deckkraft: 0.74,
};
const SCHRIFT = 'system-ui, -apple-system, Roboto, "Segoe UI", sans-serif';

function linie(x, a, b, s, { strich, breite = 2.4, farbe = STIL.linie } = {}) {
  x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]);
  x.lineCap = "round";
  x.setLineDash(strich ? strich.map((v) => v * s) : []);
  x.strokeStyle = STIL.saum; x.lineWidth = (breite + 2.4) * s; x.stroke();
  x.strokeStyle = farbe; x.lineWidth = breite * s; x.stroke();
  x.setLineDash([]);
}
export function punkt(x, p, s, { nr, aktiv = false, r = 4.5 } = {}) {
  x.beginPath(); x.arc(p[0], p[1], (aktiv ? 12 : r) * s, 0, 7);
  x.fillStyle = aktiv ? "#fff" : STIL.linie; x.strokeStyle = STIL.saum; x.lineWidth = 2.5 * s;
  x.fill(); x.stroke();
  if (nr) { x.fillStyle = "#0b0b0d"; x.font = `700 ${13 * s}px ${SCHRIFT}`; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(nr, p[0], p[1] + 0.5 * s); }
}
/** Rechteck für eine Beschriftung. Liegt dort schon eine andere (belegt), rückt sie nach oben, unten oder zur Seite. */
function platz(x, mx, my, text, s, { nr, grenzen, belegt = [] }) {
  x.font = `600 ${13.5 * s}px ${SCHRIFT}`;
  const b = (text ? x.measureText(text).width + (nr ? 21 * s : 0) : x.measureText(nr).width) + 18 * s, hh = 27 * s, z = hh + 4 * s;
  let erste = null;
  for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [0.6, 0], [-0.6, 0], [0, -2], [0, 2], [0.6, -1], [-0.6, -1], [0.6, 1], [-0.6, 1], [0, -3], [0, 3], [1.1, 0], [-1.1, 0]]) {
    let l = mx - b / 2 + dx * b, o = my - hh / 2 + dy * z;
    if (grenzen) { l = Math.min(Math.max(l, grenzen[0] + 4 * s), grenzen[2] - b - 4 * s); o = Math.min(Math.max(o, grenzen[1] + 4 * s), grenzen[3] - hh - 4 * s); }
    const r = [l, o, l + b, o + hh];
    erste ||= r;
    if (!belegt.some((q) => r[0] < q[2] + 2 * s && r[2] > q[0] - 2 * s && r[1] < q[3] + 2 * s && r[3] > q[1] - 2 * s)) return r;
  }
  return erste;
}
/** Beschriftung mit Nummer; gibt ihr Rechteck zurück (zum Antippen). */
export function schild(x, mx, my, text, s, { nr, aktiv = false, fehler = false, grenzen, belegt } = {}) {
  const [l, o, r, u] = platz(x, mx, my, text, s, { nr, grenzen, belegt }), b = r - l, hh = u - o, nb = nr && text ? 21 * s : 0;
  x.beginPath(); x.roundRect(l, o, b, hh, 9 * s);
  x.fillStyle = aktiv ? STIL.schildAktiv : STIL.schild; x.fill();
  x.textBaseline = "middle"; x.textAlign = "left";
  x.fillStyle = aktiv ? STIL.schriftAktiv : fehler ? STIL.fehler : STIL.schrift;
  if (nr) { x.globalAlpha = text ? 0.6 : 1; x.fillText(nr, l + 9 * s, o + hh / 2 + 0.5 * s); x.globalAlpha = 1; }
  x.fillText(text, l + 9 * s + nb, o + hh / 2 + 0.5 * s);
  return [l, o, l + b, o + hh];
}

export const kurzwert = (art, e) => !e ? "Fehler" : e.masse ? `B ${zahl(e.masse.breite)} · T ${zahl(e.masse.tiefe)} · H ${zahl(e.masse.hoehe)}` : `${zahl(e.laenge)} mm`;

export function zeichneKoerper(x, bild, zu, s, aktiv) {
  if (!bild?.ecken) return null;
  x.lineJoin = "round";
  for (const f of bild.flaechen) {
    x.beginPath(); f.punkte.forEach((p, i) => { const q = zu(p); i ? x.lineTo(...q) : x.moveTo(...q); }); x.closePath();
    x.globalAlpha = STIL.deckkraft; x.fillStyle = f.farbe; x.fill(); x.globalAlpha = 1;
  }
  const q = bild.ecken.map(zu);
  for (const [a, b] of bild.kanten) {
    x.beginPath(); x.moveTo(...q[a]); x.lineTo(...q[b]);
    if (aktiv) { x.strokeStyle = "#fff"; x.lineWidth = 3 * s; } else { x.strokeStyle = "rgba(0,0,0,.55)"; x.lineWidth = 1.3 * s; }
    x.stroke();
  }
  return q;
}

export function zeichneLinien(x, linien, zu, s, opt = {}) {
  for (const l of linien) {
    if (l[4]) linie(x, zu([l[0], l[1]]), zu([l[2], l[3]]), s, opt);
    else linie(x, zu([l[0], l[1]]), zu([l[2], l[3]]), s, { ...opt, strich: [5, 5], breite: 1.2 });
  }
}
export { linie };
export const KANTEN_NAME = { breite: "Breite", tiefe: "Tiefe", hoehe: "Höhe" };

/** Alles zeichnen. wahl = {art: "m"|"k"|"w", i}. kompakt = nur Nummern an allem, was nicht gewählt ist (freie Sicht).
 *  ruhig = beim Punktesetzen: alles andere nur blass und ohne Schilder (außer der Messung, die gerade angepasst wird).
 *  Gibt die Rechtecke der Schilder zurück. */
export function zeichneAlles(x, { arbeit, zu, s, wahl = null, waende = true, namen = false, grenzen, kompakt = false, wandAktiv = -1, ruhig = null }) {
  const { p, erg, wandbild, kbild } = arbeit, texte = [];
  const merke = (art, i, mx, my, text, o = {}) => texte.push({ art, i, mx, my, text, ...o });
  // Objekte: hinten zuerst
  const folge = p.koerper.map((_, i) => i).filter((i) => !p.koerper[i].aus && kbild[i]?.ecken).sort((a, b) => kbild[b].abstand - kbild[a].abstand);
  for (const i of folge) zeichneKoerper(x, kbild[i], zu, s, wahl?.art === "k" && wahl.i === i);
  // Wände (nur Bildschirm, nie im gespeicherten Bild)
  if (waende) p.waende.forEach((w, i) => {
    const b = wandbild[i];
    if (w.aus || !b?.strecke || (ruhig && i !== wandAktiv && !(ruhig.art === "w" && ruhig.i === i))) return;
    const aktiv = wahl?.art === "w" && wahl.i === i, [a, c] = b.strecke.map(zu);
    linie(x, a, c, s, { strich: [9, 7], breite: aktiv ? 3 : 1.8, farbe: STIL.wand });
    if (b.umriss) { const u = b.umriss.map(zu); u.forEach((q, j) => linie(x, q, u[(j + 1) % 4], s, { breite: 1.2, farbe: STIL.wand })); }
    if (!w.auto && aktiv) w.punkte.forEach((q, j) => punkt(x, zu(q), s, { nr: String(j + 1), aktiv: true }));
    if (aktiv || !kompakt || i === wandAktiv) merke("w", i, (a[0] + c[0]) / 2, (a[1] + c[1]) / 2 + 20 * s, w.name, { aktiv });
  });
  // Messungen
  p.messungen.forEach((m, i) => {
    if (m.aus) return;
    const blass = ruhig && !(ruhig.art === "m" && ruhig.i === i);
    if (blass) {                    // nur zur Orientierung: dünn und blass, ohne Punkte und Schilder
      const q = m.punkte.map(zu), o = erg[i]?.linien?.filter((l) => l[4]).map((l) => [zu([l[0], l[1]]), zu([l[2], l[3]])]) || (q.length === 2 ? [q] : []);
      x.globalAlpha = 0.3; for (const [a, b] of o.length ? o : q.length === 2 ? [q] : []) linie(x, a, b, s, { breite: 1 }); x.globalAlpha = 1;
      return;
    }
    const e = erg[i] || {}, aktiv = wahl?.art === "m" && wahl.i === i, pts = m.punkte.map(zu), breite = aktiv ? 3.4 : 2.2;
    if (e.linien?.length) zeichneLinien(x, e.linien, zu, s, { breite });
    if (pts.length === 2) linie(x, pts[0], pts[1], s, { breite });
    if (e.lot) linie(x, zu([e.lot[0], e.lot[1]]), zu([e.lot[2], e.lot[3]]), s, { breite: 2, strich: [6, 5] });
    pts.forEach((q, j) => punkt(x, q, s, aktiv ? { nr: String(j + 1), aktiv: true } : {}));
    const moebel = !!e.erg?.masse || m.art === "moebel";
    let mx = pts.reduce((a, q) => a + q[0], 0) / pts.length, my;
    if (moebel || pts.length === 1) my = Math.min(...pts.map((q) => q[1])) - 26 * s;
    else { const d = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]], l = Math.hypot(...d) || 1; let n = [-d[1] / l, d[0] / l]; if (n[1] > 0) n = [-n[0], -n[1]]; mx += n[0] * 30 * s; my = (pts[0][1] + pts[1][1]) / 2 + n[1] * 24 * s; }
    // Möbel: Breite, Tiefe und Höhe stehen direkt an ihren Kanten (wenn dafür Platz ist)
    const kanten = kompakt && !aktiv ? [] : Object.entries(e.kanten || {}).map(([n, k]) => ({ n, a: zu([k[0], k[1]]), b: zu([k[2], k[3]]) }));
    const anKanten = kanten.length === 3 && Math.max(...kanten.map((k) => Math.hypot(k.b[0] - k.a[0], k.b[1] - k.a[1]))) > 110 * s;
    if (anKanten) for (const { n, a, b } of kanten) merke("m", i, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, `${KANTEN_NAME[n]} ${zahl(e.erg.masse[n])}`, { aktiv, kante: true });
    merke("m", i, mx, my, anKanten || (kompakt && !aktiv) ? "" : kurzwert(m.art, e.erg), { nr: String(i + 1), aktiv, fehler: !e.erg });
  });
  for (const i of folge) {
    const aktiv = wahl?.art === "k" && wahl.i === i;
    if (!namen && !aktiv) continue;
    const q = kbild[i].ecken.map(zu), k = p.koerper[i];
    merke("k", i, q.reduce((a, c) => a + c[0], 0) / 8, Math.min(...q.map((c) => c[1])) - 20 * s, `${k.name}  ${zahl(k.b)} × ${zahl(k.t)} × ${zahl(k.h)}`, { aktiv });
  }
  // Schilder zuletzt: das gewählte bekommt den besten Platz, die anderen weichen aus
  const belegt = [], rang = (t) => (t.kante ? (t.aktiv ? -1 : 0.5) : t.aktiv ? 0 : { m: 1, k: 2, w: 3 }[t.art]);
  const sichtbar = (t) => t.aktiv || !grenzen || (t.mx > grenzen[0] - 40 * s && t.mx < grenzen[2] + 40 * s && t.my > grenzen[1] - 40 * s && t.my < grenzen[3] + 40 * s);
  return texte.filter(sichtbar).sort((a, b) => rang(a) - rang(b)).map((t) => {
    const r = schild(x, t.mx, t.my, t.text, s, { nr: t.nr, aktiv: t.aktiv, fehler: t.fehler, grenzen, belegt });
    belegt.push(r);
    return { art: t.art, i: t.i, r };
  });
}

/** Fertiges Bild in voller Auflösung (ohne Wandlinien, ohne Ausgeblendetes). */
export function bildMitMassen(arbeit, rohZu, maxBreite = Infinity) {
  const { bild } = arbeit, f = Math.min(1, maxBreite / Math.max(bild.width, bild.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bild.width * f); c.height = Math.round(bild.height * f);
  const x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.drawImage(bild, 0, 0, c.width, c.height);
  zeichneAlles(x, { arbeit, zu: (p) => rohZu(p).map((v) => (v + 0.5) * f), s: Math.min(c.width, c.height) / 520, waende: false, namen: true, grenzen: [0, 0, c.width, c.height] });
  return c;
}
