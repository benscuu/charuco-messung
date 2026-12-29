// Einstieg: Bildschirme wechseln, Zurück-Taste, Offline-Dienst, Rechenkern starten.
import * as sp from "./speicher.js";
import kern from "./kern.js";
import { alleSchliessen, oberstesSchliessen, meldung, meldungenWeg, fuelle } from "./ui.js";
import start from "./start.js";
import kamera from "./kamera.js";
import editor from "./editor.js";
import ergebnis from "./ergebnis.js";
import kalibrierung from "./kalibrierung.js";
import einstellungen from "./einstellungen.js";

/** Neuer Bildschirm: Funktion (params) => ({ el, ende?, zurueck? }) hier eintragen, dann gehe("name"). */
const SCHIRME = { start, kamera, editor, ergebnis, kalibrierung, einstellungen };
const wurzel = document.getElementById("app");
let stapel = [], jetzt = null, dran = 0;

async function zeige({ name, params }) {
  const nr = ++dran;
  alleSchliessen(); meldungenWeg();
  jetzt?.ende?.(); jetzt = null;
  const s = await SCHIRME[name](params || {});
  if (nr !== dran) { s.ende?.(); return; }
  jetzt = s;
  s.el.classList.add("schirm");
  fuelle(wurzel, s.el);
  s.nach?.();
}
export function gehe(name, params, { ersetzen = false } = {}) {
  if (ersetzen) stapel.pop();
  stapel.push({ name, params });
  return zeige(stapel.at(-1));
}
export function zurueck() {
  if (stapel.length > 1) { stapel.pop(); return zeige(stapel.at(-1)); }
}
export function heim() { stapel = []; return gehe("start"); }

// Zurück-Taste / Wischgeste von Android: erst offenes Blatt, dann laufendes Werkzeug, dann Bildschirm.
history.replaceState({ grund: true }, "");
history.pushState({ app: true }, "");
addEventListener("popstate", () => {
  if (oberstesSchliessen() || jetzt?.zurueck?.()) { history.pushState({ app: true }, ""); return; }
  if (stapel.length > 1) { history.pushState({ app: true }, ""); zurueck(); return; }
  history.back();                                      // Startbildschirm: App verlassen
});

// Unerwartete Fehler nie roh anzeigen
addEventListener("unhandledrejection", (e) => { console.error(e.reason); meldung(e.reason?.art ? e.reason.message : "Da ist etwas schiefgegangen. Bitte noch einmal versuchen.", "schlecht"); });
addEventListener("error", (e) => { if (e.message) { console.error(e.error || e.message); } });

async function dienst() {
  // Offline-Dienst zuerst: dann landet auch der Rechenkern beim ersten Laden im Zwischenspeicher
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("sw.js");
    if (!navigator.serviceWorker.controller) {
      await Promise.race([new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true })), new Promise((r) => setTimeout(r, 4000))]);
    }
  } catch (e) { console.warn("Offline-Betrieb nicht möglich:", e.message); }
}

(async () => {
  try { await sp.laden(); } catch (e) { console.error(e); meldung("Der Speicher des Browsers ist gesperrt (privater Modus?). Messungen gehen beim Schließen verloren.", "schlecht", 15); }
  await gehe("start");
  await dienst();
  kern.start().catch(() => {});
})();
globalThis.appTest = { kern, sp, gehe, heim, schirm: () => jetzt, stapel: () => stapel };   // nur für die Selbsttests
