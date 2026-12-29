// Startbildschirm: großer Knopf, Stand von Kamera und Board, letzte Messungen.
import * as sp from "./speicher.js";
import { h, fuelle, ik, knopf, blatt, datumKurz, zahl, dateiWaehlen, frage, meldung } from "./ui.js";
import { icon } from "./icons.js";
import { lader } from "./lader.js";
import { APP_NAME, FOTO_REGELN } from "./texte.js";
import { gehe } from "./app.js";
import { projektAusFoto } from "./projekt.js";
import { feldBlatt, boardBlatt, passendeKamera, kameraUebernehmen, aufHauptkamera } from "./einstellungen.js";

export function fotoRegeln() {
  blatt("So gelingt das Foto", h("div.regeln", FOTO_REGELN.map(([s, t, x]) => h("div.regel", icon(s), h("div", h("b", t), h("span.klein.leise", x))))));
}

export default async function start() {
  const e = sp.einstellungen;
  const el = h("div"), rolle = h("div.rollen"), laden = lader(), listeEl = h("div"), vorbEl = h("div"), statusEl = h("div.start-status");
  const urls = [];

  async function fotoWaehlen() {
    const datei = await dateiWaehlen("image/jpeg,image/png");
    if (!datei) return;
    let id;
    try { id = await projektAusFoto(datei, { quelle: "galerie" }); } catch (e) { meldung(e.message, "schlecht"); return; }
    gehe("editor", { id });
  }

  async function vorbereitung() {
    const umgestellt = await aufHauptkamera().catch(() => "");
    if (umgestellt) setTimeout(() => meldung(umgestellt, "mittel", 12), 300);
    const kam = await sp.aktiveKamera();
    const vorschlag = kam ? null : await passendeKamera();
    const schritte = [
      { fertig: e.boards_da, titel: "Boards drucken", text: "A und B, 100 % Größe, glatt aufkleben", tun: () => boardBlatt(neu) },
      { fertig: e.feld_geprueft, titel: "Druckgröße prüfen", text: e.feld_geprueft ? `Feld ${zahl(e.feld_mm, 1)} mm` : "Board einmal mit dem Lineal messen", tun: () => feldBlatt(neu) },
      vorschlag
        ? { titel: "Kalibrierung laden", text: `Für dein ${vorschlag.name} ist eine dabei`, tun: async () => { await kameraUebernehmen(vorschlag); meldung("Kalibrierung geladen. Mit einer eigenen Kalibrierung in der App wird es am genauesten.", "gut"); neu(); } }
        : { fertig: !!kam, titel: "Kamera kalibrieren", text: kam ? kam.name : "Einmal, etwa 15 Minuten, die App führt dich", tun: () => gehe("kalibrierung") },
    ];
    if (schritte.every((s) => s.fertig)) { vorbEl.replaceChildren(); } else {
      fuelle(vorbEl, h("div.abschnitt", "Einmal vorbereiten"), h("div.leiste", schritte.map((s) =>
        h("button.stelle." + (s.fertig ? "fertig" : "offen"), { onclick: s.tun }, h("div.mitte", h("b", s.titel), h("small", s.text)), s.fertig ? icon("haken", 20) : (() => { const p = icon("pfeil", 18); p.style.color = "var(--text-3)"; return p; })()))));
    }
    fuelle(statusEl,
      h("button", { onclick: () => gehe("einstellungen", { ziel: "kamera" }) }, icon("kalibrieren"), h("span", kam ? kam.name : "Kamera", h("small", kam ? "kalibriert" : "nicht kalibriert")), h("i.punkt." + (kam ? "gut" : "mittel"), { stil: "margin-left:auto" })),
      h("button", { onclick: fotoRegeln }, icon("info"), h("span", "Foto-Regeln", h("small", "5 kurze Tipps"))));
  }

  async function letzte() {
    const liste = await sp.projekte();
    if (!liste.length) {
      fuelle(listeEl, h("div.abschnitt", "Letzte Messungen"), h("div.karte", h("div.leer", icon("moebel"), "Hier erscheinen deine Messungen.")));
      return;
    }
    fuelle(listeEl, h("div.abschnitt", "Letzte Messungen"), h("div.leiste", liste.map((p) => {
      const url = p.thumb ? URL.createObjectURL(p.thumb) : ""; if (url) urls.push(url);
      const n = p.messungen.length, k = p.koerper.length;
      const teile = [n && `${n} ${n === 1 ? "Maß" : "Maße"}`, k && `${k} ${k === 1 ? "Objekt" : "Objekte"}`].filter(Boolean).join(" · ") || "noch leer";
      const z = h("div.stelle", h("button", { stil: "display:flex;align-items:center;gap:14px;flex:1;min-width:0;text-align:left", onclick: () => gehe("editor", { id: p.id }) },
        h("img", { src: url, alt: "" }), h("div.mitte", h("b", p.name), h("small", teile), h("small", datumKurz(p.geaendert)))),
        ik("muell", `${p.name} löschen`, async () => {
          if (await frage({ titel: "Messung löschen?", text: `„${p.name}“ mit Foto und allen Maßen wird endgültig gelöscht.`, ja: "Löschen", gefahr: true })) { await sp.projektLoeschen(p.id); letzte(); }
        }));
      z.querySelector(".ik").style.color = "var(--text-3)";
      return z;
    })));
  }

  const neu = () => vorbereitung();
  fuelle(rolle,
    h("header.start-kopf", h("div", h("h1", APP_NAME), h("p", "Möbel messen und platzieren")), ik("zahnrad", "Einstellungen", () => gehe("einstellungen"), "flaeche")),
    h("button.gross", { onclick: () => gehe("kamera") }, icon("kamera"), "Neue Messung"),
    h("div.start-status", h("button", { onclick: fotoWaehlen, stil: "min-height:54px" }, icon("bild"), h("span", "Vorhandenes Foto wählen"))),
    statusEl, laden, vorbEl, listeEl);
  el.append(rolle);
  await Promise.all([vorbereitung(), letzte()]);
  return { el, ende() { laden.ende(); urls.forEach((u) => URL.revokeObjectURL(u)); } };
}
