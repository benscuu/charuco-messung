// Ergebnis: Bild mit Maßen, Maßliste, Speichern als Bild und PDF (auf Wunsch CSV und JSON).
import * as sp from "./speicher.js";
import { arbeit, oeffne, sichern } from "./projekt.js";
import { rohZuAnzeige } from "./geometrie.js";
import { bildMitMassen } from "./zeichnen.js";
import { pdfBauen } from "./pdf.js";
import { h, fuelle, ik, knopf, meldung, zahl, pm, herunterladen } from "./ui.js";
import { icon } from "./icons.js";
import { ART_NAME, GENAUIGKEIT } from "./texte.js";
import { warten } from "./lader.js";
import { zurueck, heim } from "./app.js";

const alsBlob = (c, q = 0.95) => new Promise((r, n) => c.toBlob((b) => (b ? r(b) : n(new Error("Bild konnte nicht erzeugt werden."))), "image/jpeg", q));
const dateiname = (p) => p.name.trim().replace(/[\\/:*?"<>|.]+/g, "-").replace(/\s+/g, "_").replace(/-+(_|$)/g, "$1") || "Messung";

/** Sichtbare Maße und Objekte als Zeilen (für Anzeige, PDF). Ausgeblendetes fehlt. */
export function massZeilen({ p, erg }) {
  const z = [];
  p.messungen.forEach((m, i) => {
    const e = erg[i]?.erg;
    if (m.aus || !e) return;
    const titel = `${i + 1}  ${ART_NAME[m.art]}` + (m.wand !== null && m.wand !== undefined && p.waende[m.wand] ? ` (${p.waende[m.wand].name})` : "");
    if (e.masse) {
      const u = e.unsicher_masse || {};
      z.push({ nr: i + 1, links: titel, unter: "Breite × Tiefe × Höhe" + (e.hoehe_hand ? ", Höhe vom Zollstock" : ""), rechts: `${zahl(e.masse.breite)} × ${zahl(e.masse.tiefe)} × ${zahl(e.masse.hoehe)} mm`, neben: u.breite != null ? `${pm(u.breite)} / ${zahl(u.tiefe, u.tiefe >= 10 ? 0 : 1)} / ${zahl(u.hoehe, u.hoehe >= 10 ? 0 : 1)}` : "", hinweise: e.hinweise });
    } else z.push({ nr: i + 1, links: titel, unter: m.art === "wand" ? `waagerecht ${zahl(e.horizontal)}, senkrecht ${zahl(e.vertikal)} mm` : "", rechts: `${zahl(e.laenge)} mm`, neben: pm(e.unsicher), hinweise: e.hinweise });
  });
  p.koerper.forEach((k) => { if (!k.aus) z.push({ links: k.name, unter: "Platziertes Objekt" + (k.z > 0 ? `, ${zahl(k.z)} mm über Boden` : ""), rechts: `${zahl(k.b)} × ${zahl(k.t)} × ${zahl(k.h)} mm`, neben: "", objekt: true }); });
  return z;
}

/** Dasselbe Format wie das PC-Programm (<foto>_messung.json), damit messen2.py weitermachen kann. */
export function projektJson({ p, groesse }, foto) {
  const ohne = ({ aus, oid, ...r }) => r;
  return JSON.stringify({ version: 1, foto, bildgroesse: groesse, feld_mm: p.feld_mm, waende: p.waende.map(ohne), messungen: p.messungen.map(ohne), koerper: p.koerper.map(ohne) }, null, 1);
}
export function csvText({ p, erg }) {
  const z = ["Nr;Art;Wand;Länge_mm;Breite_mm;Tiefe_mm;Höhe_mm;±Länge;±Breite;±Tiefe;±Höhe;Hinweise"], f = (v, s = 1) => (v === null || v === undefined ? "" : zahl(v, s));
  p.messungen.forEach((m, i) => {
    if (m.aus) return;
    const e = erg[i]?.erg, M = e?.masse, u = e?.unsicher_masse || {};
    z.push([i + 1, ART_NAME[m.art], p.waende[m.wand]?.name || "", M ? "" : f(e?.laenge), f(M?.breite), f(M?.tiefe), f(M?.hoehe), M ? "" : f(e?.unsicher), f(u.breite), f(u.tiefe), f(u.hoehe), (e ? e.hinweise.join(" / ") : erg[i]?.fehler || "").replaceAll(";", ",")].join(";"));
  });
  p.koerper.forEach((k) => { if (!k.aus) z.push(["", `Objekt: ${k.name.replaceAll(";", ",")}`, "", "", f(k.b), f(k.t), f(k.h), "", "", "", "", k.z > 0 ? `${f(k.z)} mm über Boden` : ""].join(";")); });
  return "\ufeff" + z.join("\r\n") + "\r\n";
}

export default async function ergebnis({ id }) {
  if (arbeit.id !== id || !arbeit.bild) await oeffne(id);
  const p = arbeit.p, zu = (q) => rohZuAnzeige(q, arbeit.groesse, arbeit.ori), zeilen = massZeilen(arbeit);
  const klein = bildMitMassen(arbeit, zu, 1400); klein.className = "ergebnis-bild"; klein.setAttribute("role", "img"); klein.setAttribute("aria-label", "Foto mit eingezeichneten Maßen");
  const name = h("input.textfeld", { value: p.name, maxLength: 60, "aria-label": "Name der Messung" });
  name.addEventListener("change", () => { p.name = name.value.trim() || p.name; name.value = p.name; sichern(); });

  async function mit(knopfEl, fn) {
    const w = warten("Wird gespeichert"); w.style.position = "fixed"; w.style.zIndex = 60;
    knopfEl.disabled = true; el.append(w);
    await new Promise((r) => setTimeout(r, 40));                 // erst die Anzeige zeichnen lassen
    try { if (document.activeElement === name) name.blur(); await fn(); } catch (e) { console.error(e); meldung("Speichern hat nicht geklappt. Ist genug Platz auf dem Handy?", "schlecht"); } finally { knopfEl.disabled = false; w.remove(); }
  }
  async function zusatz(n) {
    const l = [];
    if (sp.einstellungen.export_csv) { herunterladen(new Blob([csvText(arbeit)], { type: "text/csv" }), `${n}.csv`); l.push("Tabelle"); }
    if (sp.einstellungen.export_json) { herunterladen(arbeit.blob, `${n}.jpg`); herunterladen(new Blob([projektJson(arbeit, `${n}.jpg`)], { type: "application/json" }), `${n}_messung.json`); l.push("Messdaten"); }
    return l;
  }
  const bBild = knopf("Bild", () => mit(bBild, async () => {
    const n = dateiname(p), b = await alsBlob(bildMitMassen(arbeit, zu));
    herunterladen(b, `${n}_Masse.jpg`);
    const dazu = await zusatz(n);
    meldung(`Gespeichert im Ordner „Download“: Bild${dazu.length ? ", " + dazu.join(", ") : ""}.`, "gut");
  }), "haupt breit", "laden");
  bBild.setAttribute("aria-label", "Bild speichern");
  const bPdf = knopf("PDF", () => mit(bPdf, async () => {
    const c = bildMitMassen(arbeit, zu, 2200), jpeg = new Uint8Array(await (await alsBlob(c, 0.88)).arrayBuffer());
    const d = new Date(p.erstellt).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
    herunterladen(pdfBauen({ titel: p.name, unter: `${d} · ChArUco Messung`, jpeg, groesse: [c.width, c.height], kopf: ["Maße", ""], zeilen, fuss: GENAUIGKEIT }), `${dateiname(p)}.pdf`);
    meldung("PDF gespeichert im Ordner „Download“.", "gut");
  }), "breit", "laden");
  bPdf.setAttribute("aria-label", "PDF speichern");

  const el = h("div", h("header.kopf", ik("zurueck", "Zurück zum Messen", () => zurueck()), h("span.titel", "Ergebnis"), ik("haken", "Fertig, zum Start", () => heim())),
    h("div.rollen", klein, h("div", { stil: "height:14px" }), name, h("div.abschnitt", "Maße"),
      h("div.karte", zeilen.length ? h("table.tabelle", h("tbody", zeilen.map((z) => h("tr", h("td", h("b", { stil: "font-weight:550" }, z.nr && h("i.nr", z.nr), z.nr ? z.links.replace(/^\d+\s+/, "") : z.links), z.unter && h("small", z.unter), (z.hinweise || []).map((t) => h("small", { stil: "color:var(--achtung)" }, t))), h("td", h("b", { stil: "font-weight:600" }, z.rechts), z.neben && h("small", z.neben)))))) : h("div.leer", icon("auge_zu"), "Alles ist ausgeblendet.")),
      zeilen.some((z) => z.neben) && h("p.klein.leise", { stil: "margin:12px 4px 0" }, GENAUIGKEIT)),
    h("div.fuss", { stil: "display:flex;gap:10px" }, bBild, bPdf));
  return { el };
}
