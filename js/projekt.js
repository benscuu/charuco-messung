// Das gerade geöffnete Projekt: Foto, Messungen, Objekte und was der Rechenkern dazu berechnet hat.
import * as sp from "./speicher.js";
import kern from "./kern.js";

export const arbeit = { id: null, p: null, bild: null, groesse: null, ori: 1, szene: null, grund: "", erg: [], wandbild: [], kbild: [] };
let imKern = null;                       // welches Foto liegt gerade im Rechenkern: {id, ergebnis, schluessel}

const schluessel = (o) => JSON.stringify([o.feld_mm, o.kamera?.K, o.kamera?.dist, o.kamera?.bildgroesse, !!o.ebenen_parallel]);
const nurKern = (o) => ({ feld_mm: o.feld_mm, kamera: o.kamera || null, ebenen_parallel: !!o.ebenen_parallel });

/** Womit neue Fotos ausgewertet werden (Druckgröße, Kalibrierung, Board-Lage). */
export async function auswertung() {
  const kam = await sp.aktiveKamera();
  return { feld_mm: sp.einstellungen.feld_mm, kamera: kam ? { ...kam.daten, name: kam.name, id: kam.id } : null, ebenen_parallel: sp.einstellungen.ebenen_parallel };
}

/** Foto in den Rechenkern laden und Kameralage rechnen. */
export async function werteAus(blob, optionen, id = null) {
  imKern = null;
  const ergebnis = await kern.ruf("foto_laden", nurKern(optionen), { datei: { pfad: "/tmp/foto.jpg", bytes: await blob.arrayBuffer() } });
  imKern = { id, ergebnis, schluessel: schluessel(optionen), blob };
  return ergebnis;
}

async function vorschaubild(blob) {
  const b = await createImageBitmap(blob);
  const s = 220 / Math.min(b.width, b.height);
  const c = new OffscreenCanvas(Math.round(b.width * s), Math.round(b.height * s));
  const x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.drawImage(b, 0, 0, c.width, c.height);
  b.close();
  return c.convertToBlob({ type: "image/jpeg", quality: 0.8 });
}

export async function projektAusFoto(blob, { optionen, quelle = "kamera" } = {}) {
  let thumb;
  try { thumb = await vorschaubild(blob); } catch {
    throw Object.assign(new Error("Dieses Bild kann nicht gelesen werden. Bitte ein Foto als JPG oder PNG wählen."), { art: "bild" });
  }
  const jetzt = Date.now(), d = new Date(jetzt), zz = (n) => String(n).padStart(2, "0");
  const p = {
    id: sp.neueId(), name: `Messung ${zz(d.getDate())}.${zz(d.getMonth() + 1)}. ${zz(d.getHours())}:${zz(d.getMinutes())}`,
    erstellt: jetzt, geaendert: jetzt, quelle, thumb, ...(optionen || (await auswertung())), waende: [], messungen: [], koerper: [],
  };
  await sp.projektAnlegen(p, blob);
  if (imKern?.blob === blob) imKern.id = p.id;
  return p.id;
}

export function schliesse() {
  arbeit.bild?.close?.();
  Object.assign(arbeit, { id: null, p: null, bild: null, szene: null, erg: [], wandbild: [], kbild: [] });
}

/** Projekt öffnen: Foto anzeigen (sofort) und dann auswerten. beiBild() meldet, dass das Foto da ist. */
export async function oeffne(id, beiBild) {
  if (arbeit.id !== id) {
    schliesse();
    const [p, blob] = await Promise.all([sp.projekt(id), sp.foto(id)]);
    if (!p || !blob) throw Object.assign(new Error("Diese Messung gibt es nicht mehr."), { art: "weg" });
    Object.assign(arbeit, { id, p, blob, bild: await createImageBitmap(blob) });
  }
  beiBild?.();
  if (imKern?.id !== id || imKern.schluessel !== schluessel(arbeit.p)) await werteAus(arbeit.blob, arbeit.p, id);
  uebernehmeSzene(imKern.ergebnis);
  await rechneAlles();
}

function uebernehmeSzene(e) {
  if (e.bildgroesse) { arbeit.groesse = e.bildgroesse; arbeit.ori = e.ori; }
  arbeit.szene = e.szene; arbeit.grund = e.grund || "";
  if (!e.szene) return;
  const w = arbeit.p.waende;                 // für jedes senkrechte Board automatisch eine Wand
  for (const k of e.szene.auto_waende) if (!w.some((x) => x.auto === k)) w.push({ name: `Board ${k}`, punkte: [], auto: k });
}

/** Mit anderer Kamera, Druckgröße oder Board-Lage neu rechnen. */
export async function neuAuswerten(optionen) {
  Object.assign(arbeit.p, optionen);
  await werteAus(arbeit.blob, arbeit.p, arbeit.id);
  uebernehmeSzene(imKern.ergebnis);
  await rechneAlles();
  await sichern();
}

export async function rechneAlles() {
  const { p } = arbeit;
  if (!arbeit.szene) { arbeit.erg = p.messungen.map(() => ({ erg: null, fehler: "Kein Board erkannt.", linien: [] })); arbeit.wandbild = []; arbeit.kbild = []; return; }
  [arbeit.erg, arbeit.wandbild, arbeit.kbild] = await Promise.all([
    kern.ruf("berechne", { messungen: p.messungen, waende: p.waende }), kern.ruf("wand_linien", { waende: p.waende }),
    kern.ruf("koerper_bild", { koerper: p.koerper })]);
}
export const rechneKoerper = async () => { arbeit.kbild = await kern.ruf("koerper_bild", { koerper: arbeit.p.koerper }); };
export const zustand = () => ({ waende: arbeit.p.waende, messungen: arbeit.p.messungen, koerper: arbeit.p.koerper, kollision: sp.einstellungen.kollision });

let uhr = null;
export function sichern(gleich = true) {
  clearTimeout(uhr);
  const p = arbeit.p;
  if (!p) return Promise.resolve();
  p.geaendert = Date.now();
  if (gleich) return sp.projektSichern(p);
  uhr = setTimeout(() => sp.projektSichern(p).catch(() => {}), 400);
  return Promise.resolve();
}

// ---- Rückgängig ----
const kopie = () => JSON.stringify({ waende: arbeit.p.waende, messungen: arbeit.p.messungen, koerper: arbeit.p.koerper });
export const verlauf = {
  id: null, vor: [], nach: [],
  neu(id) { if (this.id !== id) { this.id = id; this.vor = []; this.nach = []; } },
  merke() { const k = kopie(); if (this.vor.at(-1) !== k) this.vor.push(k); if (this.vor.length > 60) this.vor.shift(); this.nach = []; },
  async _setze(von, zu) {
    if (!von.length) return false;
    zu.push(kopie());
    Object.assign(arbeit.p, JSON.parse(von.pop()));
    await rechneAlles();
    sichern(false);
    return true;
  },
  zurueck() { return this._setze(this.vor, this.nach); },
  vorwaerts() { return this._setze(this.nach, this.vor); },
};
