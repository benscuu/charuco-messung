// Bausteine der Oberfläche. Jeder Bildschirm setzt sich nur aus diesen Teilen zusammen.
import { icon } from "./icons.js";

/** Element bauen: h("button.knopf.haupt", {onclick}, "Text", kind) */
export function h(sorte, werte, ...kinder) {
  const [tag, ...klassen] = sorte.split(".");
  const e = document.createElement(tag || "div");
  if (klassen.length) e.className = klassen.join(" ");
  if (werte && (typeof werte !== "object" || werte instanceof Node || Array.isArray(werte))) { kinder.unshift(werte); werte = null; }
  for (const [k, v] of Object.entries(werte || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "stil") e.style.cssText = v;
    else if (k in e && k !== "list" && typeof v !== "string") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  if (tag === "button" && !e.hasAttribute("type")) e.type = "button";
  anhaengen(e, kinder);
  return e;
}
function anhaengen(e, kinder) {
  for (const k of kinder.flat(Infinity)) if (k !== null && k !== undefined && k !== false) e.append(k);
}
export function fuelle(e, ...kinder) { e.replaceChildren(); anhaengen(e, kinder); return e; }

// ---- Knöpfe ----
export const ik = (name, text, onclick, klassen = "") =>
  h("button.ik" + (klassen ? "." + klassen.split(" ").join(".") : ""), { "aria-label": text, title: text, onclick }, icon(name));
export const knopf = (text, onclick, art = "", symbol) =>
  h("button.knopf" + (art ? "." + art.split(" ").join(".") : ""), { onclick }, symbol && icon(symbol), text);
export const rund = (name, text, onclick, art = "") =>
  h("button.rund-knopf" + (art ? "." + art : ""), { "aria-label": text, title: text, onclick }, icon(name));

// ---- Zeilen (Einstellungen, Listen) ----
export function zeile({ symbol, punkt, titel, text, rechts, onclick, pfeil }) {
  return h(onclick ? "button.zeile" : "div.zeile", { onclick }, punkt && h("i.punkt." + punkt), symbol && icon(symbol),
    h("div.mitte", h("b", titel), text && h("small", text)), rechts, pfeil && pfeilIcon());
}
function pfeilIcon() { const i = icon("pfeil"); i.classList.add("pfeil"); return i; }
export function schalterZeile({ symbol, titel, text, an, wenn }) {
  const z = h("button.zeile", { role: "switch", "aria-checked": String(!!an), onclick: () => {
    const neu = z.getAttribute("aria-checked") !== "true";
    z.setAttribute("aria-checked", String(neu));
    wenn(neu);
  } }, symbol && icon(symbol), h("div.mitte", h("b", titel), text && h("small", text)), h("i.schalter"));
  return z;
}

// ---- Auswahl-Pillen ----
export function pillen(liste, aktiv, wenn) {
  const box = h("div.pillen", { role: "group" });
  for (const p of liste) {
    const b = h("button", { "aria-pressed": String(p.id === aktiv), "aria-label": p.text, onclick: () => {
      for (const c of box.children) c.setAttribute("aria-pressed", String(c === b));
      wenn(p.id);
    } }, p.symbol && icon(p.symbol), p.kurz !== "" && h("span", p.kurz || p.text));
    box.append(b);
  }
  return box;
}

// ---- Regler mit antippbarem Zahlenwert ----
export function regler({ name, wert, min, max, schritt = 10, einheit = "mm", grenzen, wenn, ende }) {
  const [gmin, gmax] = grenzen || [min, max];
  const r = h("input", { type: "range", min, max: Math.max(max, wert), step: schritt, "aria-label": name });
  const z = h("input.chip", { type: "text", inputMode: "decimal", "aria-label": `${name} in ${einheit}` });
  const zeig = (v) => {
    if (v > +r.max) r.max = v;
    if (v < +r.min) r.min = v;
    r.value = v;
    r.style.setProperty("--p", `${(100 * (v - r.min)) / (r.max - r.min || 1)}%`);
    z.value = zahl(v, Number.isInteger(+v) ? 0 : 1) + (einheit === "°" ? "°" : "");
  };
  let letzter = wert;
  zeig(wert);
  r.addEventListener("input", () => { letzter = +r.value; zeig(letzter); wenn(letzter); });
  r.addEventListener("change", () => ende && ende(+r.value));
  z.addEventListener("focus", () => { z.value = z.value.replace("°", ""); z.select(); });
  z.addEventListener("keydown", (e) => e.key === "Enter" && z.blur());
  z.addEventListener("blur", () => {
    const v = liesZahl(z.value);
    if (v === null || v < gmin || v > gmax) {
      if (z.value.trim() !== "") meldung(`${name}: bitte eine Zahl von ${zahl(gmin)} bis ${zahl(gmax)} eingeben.`, "mittel");
      zeig(letzter);
      return;
    }
    const gleich = Math.abs(v - letzter) < 0.05;
    letzter = v; zeig(v);
    if (!gleich) { wenn(v); ende && ende(v); }
  });
  const el = h("label.regler", h("span", name), r, z);
  el.setze = (v) => { letzter = v; if (document.activeElement !== z) zeig(Math.round(v * 10) / 10); };
  return el;
}
export function liesZahl(t) {
  const s = String(t).replace(/mm|cm|°|\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return parseFloat(s);
}
export const zahl = (v, st = 0) => (v === null || v === undefined || !isFinite(v)) ? "?" : (+v).toFixed(st).replace(/^-(0(\.0+)?)$/, "$1").replace(".", ",");
export const pm = (u) => (u === null || u === undefined) ? "" : `± ${zahl(u, u >= 10 ? 0 : 1)}`;

// ---- Blatt von unten ----
const offene = [];
export function blatt(titel, inhalt, { beimSchliessen } = {}) {
  const schleier = h("div.schleier", { onclick: () => schliessen() });
  const kasten = h("div.inhalt");
  const b = h("section.blatt", { role: "dialog", "aria-label": titel },
    h("div.blatt-kopf", h("h2", titel), ik("kreuz", "Schließen", () => schliessen())), kasten);
  fuelle(kasten, inhalt);
  document.body.append(schleier, b);
  let zu = false;
  function schliessen() {
    if (zu) return;
    zu = true;
    schleier.remove(); b.remove();
    const i = offene.indexOf(griff); if (i >= 0) offene.splice(i, 1);
    beimSchliessen && beimSchliessen();
  }
  const griff = { schliessen, inhalt: (...k) => fuelle(kasten, ...k), el: b };
  offene.push(griff);
  return griff;
}
export const oberstesSchliessen = () => { const g = offene.at(-1); if (g) g.schliessen(); return !!g; };
export const alleSchliessen = () => { while (offene.length) offene.at(-1).schliessen(); };

// ---- Rückfrage ----
export function frage({ titel, text, ja = "Ja", nein = "Abbrechen", gefahr = false }) {
  return new Promise((fertig) => {
    const griff = { schliessen: () => ende(false) };
    const ende = (wert) => {
      schleier.remove(); d.remove();
      const i = offene.indexOf(griff); if (i >= 0) offene.splice(i, 1);
      fertig(wert);
    };
    const schleier = h("div.schleier.vorn", { onclick: () => ende(false) });
    const d = h("div.dialog", { role: "alertdialog", "aria-label": titel }, h("h2", titel), h("p", text),
      h("div.paar", knopf(nein, () => ende(false), "rand"), knopf(ja, () => ende(true), gefahr ? "schlecht" : "haupt")));
    document.body.append(schleier, d);
    offene.push(griff);
    d.querySelector(".knopf:last-child").focus({ preventScroll: true });
  });
}

// ---- Kurze Meldung oben (antippen = weg) ----
export function meldung(text, stufe = "info", sekunden) {
  let kasten = document.getElementById("meldungen");
  if (!kasten) document.body.append(kasten = h("div", { id: "meldungen", role: "status", "aria-live": "polite" }));
  for (const alt of [...kasten.children]) if (alt.dataset.text === text) alt.remove();
  while (kasten.children.length >= 2) kasten.firstChild.remove();
  const symbol = { gut: "haken", mittel: "warnung", schlecht: "warnung", info: "info" }[stufe];
  const m = h("button.meldung." + stufe, { onclick: () => m.remove() }, icon(symbol), h("span", text));
  m.dataset.text = text;
  kasten.append(m);
  setTimeout(() => m.remove(), 1000 * (sekunden || Math.min(12, Math.max(3.5, text.length / 14))));
  return m;
}
export const meldungenWeg = () => document.getElementById("meldungen")?.replaceChildren();
export const summen = (ms = 10) => { try { navigator.vibrate?.(ms); } catch { /* nicht wichtig */ } };

/** Datei auf das Handy speichern (Ordner „Download“). */
export function herunterladen(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/** Datei wählen. kamera = true öffnet auf dem Handy direkt die eigene Kamera-App (Foto mit voller Bildverarbeitung). */
export function dateiWaehlen(accept, mehrere = false, kamera = false) {
  return new Promise((fertig) => {
    const i = h("input", { type: "file", accept, multiple: mehrere, stil: "display:none" });
    i.id = "dateiwahl"; if (kamera) i.setAttribute("capture", "environment");
    i.addEventListener("change", () => { fertig(mehrere ? [...i.files] : i.files[0] || null); i.remove(); });
    i.addEventListener("cancel", () => { fertig(mehrere ? [] : null); i.remove(); });
    document.getElementById("dateiwahl")?.remove();
    document.body.append(i); i.click();
  });
}
export const datumKurz = (t) => {
  const d = new Date(t), heute = new Date();
  const uhr = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const tage = Math.round((new Date(heute.toDateString()) - new Date(d.toDateString())) / 864e5);
  return tage === 0 ? `Heute, ${uhr}` : tage === 1 ? `Gestern, ${uhr}` : d.toLocaleDateString("de-DE", { day: "numeric", month: "long", ...(d.getFullYear() !== heute.getFullYear() && { year: "numeric" }) }) + `, ${uhr}`;
};
