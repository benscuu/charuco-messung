// Einstellungen: Kamera, Board, Messen, Speichern, App. Dazu die Blätter für Druckgröße und Boards.
import * as sp from "./speicher.js";
import kern from "./kern.js";
import { h, fuelle, ik, knopf, zeile, schalterZeile, blatt, frage, meldung, meldungenWeg, zahl, liesZahl, dateiWaehlen, herunterladen } from "./ui.js";
import { icon } from "./icons.js";
import { FASSUNG } from "./texte.js";
import { hatHandykamera, istWeitwinkel } from "./aufnahme.js";
import { gehe, zurueck } from "./app.js";
import { fotoRegeln } from "./start.js";

// ---- Druckgröße prüfen: 5 Felder nebeneinander sollen 290 mm breit sein ----
export function feldBlatt(danach) {
  const f = h("input.textfeld", { type: "text", inputMode: "decimal", value: zahl(sp.einstellungen.feld_mm * 5, 1).replace(",0", ""), "aria-label": "Breite der 5 Felder in mm" });
  const ok = async () => {
    const v = liesZahl(f.value);
    if (v === null || v < 150 || v > 900) { meldung("Bitte die Breite der 5 Felder in Millimetern eingeben. Richtig gedruckt sind es 290 mm.", "mittel"); return; }
    await sp.merke({ feld_mm: Math.round((v / 5) * 100) / 100, feld_geprueft: true });
    b.schliessen();
    if (Math.abs(v - 290) > 3) meldung(`Der Druck ist ${zahl((v / 290) * 100, 1)} % groß statt 100 %. Die App rechnet mit deinem Wert.`, "mittel", 7); else meldung("Druckgröße gespeichert.", "gut", 3);
    danach?.();
  };
  f.addEventListener("keydown", (e) => e.key === "Enter" && ok());
  const b = blatt("Druckgröße prüfen", [
    h("div.schritt-bild", { stil: "background:var(--flaeche-2)" }, massBild()),
    h("p.klein.leise", { stil: "margin-bottom:12px" }, "Alle 5 Felder nebeneinander messen, von Außenkante zu Außenkante, ohne den weißen Rand. 1 % Fehler hier ist 1 % Fehler bei jedem Maß."),
    h("div", { stil: "display:flex;align-items:center;gap:12px;margin-bottom:14px" }, f, h("b", "mm")), knopf("Speichern", ok, "gut breit")]);
}
function massBild() {
  const d = document.createElement("div");
  let t = '<svg viewBox="0 0 300 150" role="img" aria-label="Board mit Maßlinie über 5 Felder"><rect x="15" y="8" width="270" height="112" rx="3" fill="#f4f4f6"/>';
  for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++) if ((x + y) % 2 === 0) t += `<rect x="${35 + x * 46}" y="${19 + y * 30}" width="46" height="30" fill="#0b0b0d"/>`; else t += `<rect x="${47 + x * 46}" y="${24 + y * 30}" width="22" height="20" fill="#55555c"/>`;
  t += '<path d="M35 135h230M35 128v14M265 128v14" stroke="#fff" stroke-width="2.2" fill="none"/><text x="150" y="148" text-anchor="middle" font-size="13" font-weight="650" fill="#fff" font-family="system-ui" stroke="#1f1f22" stroke-width="5" paint-order="stroke">290 mm</text></svg>';
  d.innerHTML = t;
  return d.firstChild;
}

export function boardBlatt(danach) {
  const b = blatt("Boards drucken", [
    h("p.klein.leise", { stil: "margin-bottom:6px" }, "A4 quer, Größe 100 % (nicht „An Seite anpassen“). Danach glatt auf Pappe kleben."),
    ["A", "B"].map((n) => zeile({ symbol: "board", titel: `Board ${n}`, text: "PDF zum Drucken", rechts: icon("laden"), onclick: async () => herunterladen(await (await fetch(`boards/Board_${n}.pdf`)).blob(), `Board_${n}.pdf`) })),
    h("div", { stil: "height:14px" }), knopf("Boards sind fertig", async () => { await sp.merke({ boards_da: true }); b.schliessen(); danach?.(); }, "gut breit")]);
}

// ---- Kameras ----
/** Liegt der App eine Kalibrierung für genau dieses Handy bei? */
export async function passendeKamera() {
  try {
    const modell = (await navigator.userAgentData?.getHighEntropyValues?.(["model"]))?.model || "";
    if (!modell) return null;
    return (await (await fetch("kameras/liste.json")).json()).find((k) => k.modelle.some((m) => modell.startsWith(m))) || null;
  } catch { return null; }
}
export async function kameraUebernehmen(eintrag) {
  const daten = await (await fetch(`kameras/${eintrag.datei}`)).json();
  return kameraAnlegen(eintrag.name, daten, "Samsung-Kamera-App");
}
export async function kameraAnlegen(name, daten, herkunft) {
  const { name: _n, herkunft: _h, ...rein } = daten;
  const id = sp.neueId();
  await sp.kameraSichern({ id, name, herkunft, angelegt: Date.now(), daten: rein });
  await sp.merke({ kamera: id });
  return id;
}
/** Fassung 1.0 hat am S25 mit dem Ultraweitwinkel kalibriert. Einmalig auf eine Kalibrierung der Hauptkamera umstellen. Gibt den Hinweistext zurück. */
export async function aufHauptkamera() {
  if (sp.einstellungen.haupt_geprueft) return "";
  const k = await sp.aktiveKamera();
  if (!k || !istWeitwinkel(k.daten)) { await sp.merke({ haupt_geprueft: true }); return ""; }
  const passt = await passendeKamera(), da = passt && (await sp.kameras()).find((x) => x.name === passt.name && !istWeitwinkel(x.daten));
  if (da) await sp.merke({ kamera: da.id }); else if (passt) await kameraUebernehmen(passt); else await sp.merke({ kamera: null });
  await sp.merke({ haupt_geprueft: true });
  return `„${k.name}“ gehört zum Weitwinkel. Die App nimmt jetzt die Hauptkamera. ${passt ? `Aktiv ist „${passt.name}“.` : "Bitte einmal neu kalibrieren."}`;
}
const kameraText = (k) => [istWeitwinkel(k.daten) && "Weitwinkel",k.daten.bildgroesse?.join(" × "), k.daten.anzahl_fotos && `${k.daten.anzahl_fotos} Aufnahmen`, k.daten.fehler_px && `${zahl(k.daten.fehler_px, 2)} px`, k.herkunft].filter(Boolean).join(" · ");

export default async function einstellungen({ ziel } = {}) {
  const e = sp.einstellungen, kamEl = h("div.karte"), rolle = h("div.rollen"), platzEl = h("div"), technikEl = h("div");
  const el = h("div", h("header.kopf", ik("zurueck", "Zurück", () => zurueck()), h("span.titel", "Einstellungen")), rolle);

  async function kameras() {
    const l = await sp.kameras(), fest = await fetch("kameras/liste.json").then((r) => r.json()).catch(() => []);
    fuelle(kamEl,
      l.map((k) => {
        const aktiv = k.id === e.kamera;
        return h("div.zeile", h("button", { role: "radio", "aria-checked": String(aktiv), stil: "display:flex;align-items:center;gap:14px;flex:1;min-width:0;text-align:left;min-height:44px", onclick: async () => { meldungenWeg(); await sp.merke({ kamera: k.id }); kameras(); } },
          h("i.punkt", { stil: aktiv ? "background:var(--akzent);box-shadow:0 0 0 4px rgba(255,255,255,.16)" : "" }), h("div.mitte", h("b", k.name), h("small", kameraText(k)))),
          ik("mehr", `${k.name}: mehr`, () => kameraBlatt(k)));
      }),
      l.length > 0 && zeile({ symbol: "kreuz", titel: "Ohne Kalibrierung", text: "Kamera schätzen, Höhen werden ungenauer", onclick: async () => { meldungenWeg(); await sp.merke({ kamera: null }); kameras(); }, rechts: !e.kamera && h("i.punkt.mittel") }),
      zeile({ symbol: "kalibrieren", titel: l.length ? "Neu kalibrieren" : "Kamera kalibrieren", text: "Die App führt dich Foto für Foto", pfeil: true, onclick: () => gehe("kalibrierung") }),
      fest.filter((f) => !l.some((k) => k.name === f.name)).map((f) => zeile({ symbol: "handy", titel: `${f.name} laden`, text: "Liegt der App bei", pfeil: true, onclick: async () => { await kameraUebernehmen(f); kameras(); meldung(`Kalibrierung für ${f.name} ist aktiv. Nur für genau dieses Handy benutzen.`, "gut"); } })),
      zeile({ symbol: "hochladen", titel: "Aus Datei laden", text: "JSON vom PC-Programm oder aus dieser App", pfeil: true, onclick: ausDatei }));
  }
  async function ausDatei() {
    const d = await dateiWaehlen(".json,application/json");
    if (!d) return;
    try {
      const daten = JSON.parse(await d.text());
      await kern.ruf("kamera_pruefen", { kamera: daten });
      await kameraAnlegen(d.name.replace(/\.json$/i, "").replace(/^kamera_?/i, "").replaceAll("_", " ").trim() || "Kamera", daten, "aus Datei");
      kameras(); meldung("Kalibrierung geladen und aktiv.", "gut");
    } catch (x) { meldung(x.art ? x.message : "Das ist keine gültige Kalibrierdatei (JSON).", "schlecht"); }
  }
  function kameraBlatt(k) {
    const name = h("input.textfeld", { value: k.name, maxLength: 40, "aria-label": "Name der Kamera" });
    name.addEventListener("change", async () => { if (name.value.trim()) { k.name = name.value.trim(); await sp.kameraSichern(k); kameras(); } });
    const d = k.daten;
    const b = blatt("Kalibrierung", [name, h("p.klein.leise", { stil: "margin:12px 2px 6px" }, [d.datum && `Vom ${d.datum.replace(/^(\d{4})-(\d\d)-(\d\d).*$/, "$3.$2.$1")}`, d.f35_aequivalent_mm && `Brennweite ${zahl(d.f35_aequivalent_mm, 1)} mm (Kleinbild)`, k.herkunft && `Quelle: ${k.herkunft}`].filter(Boolean).join(". ") + "."),
      zeile({ symbol: "laden", titel: "Als Datei speichern", text: "Auch für das PC-Programm", onclick: () => herunterladen(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), `kamera_${k.name.replace(/[^\wäöüÄÖÜß]+/g, "_")}.json`) }),
      h("div", { stil: "height:12px" }), knopf("Löschen", async () => {
        if (!(await frage({ titel: "Kalibrierung löschen?", text: `„${k.name}“ wird entfernt. Gespeicherte Messungen behalten ihre Werte.`, ja: "Löschen", gefahr: true }))) return;
        meldungenWeg(); await sp.kameraLoeschen(k.id); if (e.kamera === k.id) await sp.merke({ kamera: null }); b.schliessen(); kameras();
      }, "rand schlecht breit", "muell")]);
  }
  async function appTeil() {
    const p = await sp.platz().catch(() => null), l = await sp.projekte().catch(() => []);
    const offline = !!navigator.serviceWorker?.controller && kern.stand === "bereit";
    fuelle(platzEl,
      zeile({ symbol: "offline", titel: offline ? "Läuft ohne Internet" : "Noch nicht offline bereit", text: offline ? "Rechenkern und App liegen auf dem Gerät" : navigator.serviceWorker ? "Einmal vollständig laden lassen" : "Über diese Adresse nicht möglich", rechts: h("i.punkt." + (offline ? "gut" : "mittel")) }),
      zeile({ symbol: "schuetzen", titel: "Alles bleibt auf dem Handy", text: `${l.length} ${l.length === 1 ? "Messung" : "Messungen"}${p ? `, ${zahl(p.belegt / 1e6)} MB belegt` : ""}. Kein Upload.` }));
    const t = await sp.ding("technik").catch(() => null);
    technikEl.onclick = null;
    fuelle(technikEl, zeile({ symbol: "info", titel: "Technische Angaben", text: `Fassung ${FASSUNG}`, pfeil: true, onclick: async () => {
      const i = await kern.ruf("info").catch(() => null), z = Object.entries(kern.zeiten).map(([n, ms]) => `${n} ${Math.round(ms)} ms`).join(", ");
      blatt("Technische Angaben", h("div.klein.leise", { stil: "user-select:text;-webkit-user-select:text;display:grid;gap:8px" },
        h("p", `App ${FASSUNG}, OpenCV ${i?.opencv || "?"}, NumPy ${i?.numpy || "?"}`),
        t && h("p", `Letzte Aufnahme: ${t.foto} (${t.quelle === "galerie" ? "Galerie" : t.quelle === "handykamera" ? "Handy-Kamera" : t.art || "?"}), Vorschau ${t.vorschau || "?"}, Kamera kann ${t.moeglich || "unbekannt"}, Auswertung ${t.zeit} ms`), t?.kamera && h("p", `Kamera ${t.kamera}, Zoom ${t.zoom}`), z && h("p", `Rechenzeiten: ${z}`), h("p", navigator.userAgent)));
    } }));
  }

  fuelle(rolle,
    h("div.abschnitt", "Kamera"), kamEl,
    hatHandykamera() && h("div.karte", { stil: "margin-top:10px" }, schalterZeile({ symbol: "kamera", titel: "Fotos mit der Handy-Kamera", text: "Schärfer durch Bildverarbeitung, ein Tipp mehr", an: e.handykamera, wenn: (an) => sp.merke({ handykamera: an }) })),
    h("div.abschnitt", "Board"), h("div.karte",
      zeile({ symbol: "board", titel: "Druckgröße", text: e.feld_geprueft ? "Geprüft" : "Noch nicht geprüft", rechts: h("span.chip", `${zahl(e.feld_mm, 1)} mm`), onclick: () => feldBlatt(() => gehe("einstellungen", {}, { ersetzen: true })) }),
      zeile({ symbol: "laden", titel: "Boards drucken", text: "Board A und B als PDF", pfeil: true, onclick: () => boardBlatt() }),
      schalterZeile({ symbol: "ebenen", titel: "Ein Board oben, eins unten", text: "Für neue Fotos: Höhe aus dem Abstand der Boards", an: e.ebenen_parallel, wenn: (an) => sp.merke({ ebenen_parallel: an }) })),
    h("div.abschnitt", "Messen"), h("div.karte",
      schalterZeile({ symbol: "magnet", titel: "Magnetischer Fang", text: "Punkte springen auf Ecken und Kanten", an: e.fang, wenn: (an) => sp.merke({ fang: an }) }),
      schalterZeile({ symbol: "stoss", titel: "Objekte stoßen an", text: "An gemessene Möbel, Wände und andere Objekte", an: e.kollision, wenn: (an) => sp.merke({ kollision: an }) })),
    h("div.abschnitt", "Beim Speichern dazu"), h("div.karte",
      schalterZeile({ symbol: "tabelle", titel: "Tabelle (CSV)", text: "Alle Maße für Excel", an: e.export_csv, wenn: (an) => sp.merke({ export_csv: an }) }),
      schalterZeile({ symbol: "daten", titel: "Messdaten (JSON) mit Foto", text: "Zum Weiterarbeiten im PC-Programm", an: e.export_json, wenn: (an) => sp.merke({ export_json: an }) })),
    h("div.abschnitt", "App"), h("div.karte", zeile({ symbol: "kamera", titel: "Foto-Regeln", pfeil: true, onclick: fotoRegeln }), platzEl, technikEl));
  await kameras(); await appTeil();
  return { el, nach() { if (ziel === "kamera") rolle.scrollTop = 0; } };
}
