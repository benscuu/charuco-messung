// Ruhige Hinweise und Winkelanzeige für die Kamera (Messfoto und Kalibrierung).
import { h } from "./ui.js";
import { icon } from "./icons.js";

/** Lässt einen Hinweis erst wechseln, wenn der neue eine Weile gilt, und zeigt jeden lange genug zum Lesen. */
export class Beruhiger {
  constructor({ halten = 1300, warten = 400 } = {}) { this.halten = halten; this.warten = warten; this.neu(); }
  neu() { this.jetzt = null; this.seit = -1e9; this.kandidat = null; this.kandidatSeit = 0; }
  /** u = Bewertung mit .hinweis. Gibt die Bewertung zurück, die angezeigt werden soll. sofort = ohne Wartezeit wechseln */
  nimm(u, sofort = false, zeit = performance.now()) {
    if (!this.jetzt || sofort) { if (this.jetzt?.hinweis !== u.hinweis) this.seit = zeit; this.jetzt = u; this.kandidat = null; return u; }
    if (u.hinweis === this.jetzt.hinweis) { this.jetzt = u; this.kandidat = null; return u; }
    if (this.kandidat !== u.hinweis) { this.kandidat = u.hinweis; this.kandidatSeit = zeit; }
    if (zeit - this.kandidatSeit >= this.warten && zeit - this.seit >= this.halten) { this.jetzt = u; this.seit = zeit; this.kandidat = null; }
    return this.jetzt;
  }
}

/** Neigung des Handys aus dem Lagesensor: 0 = Kamera schaut waagerecht, 90 = senkrecht nach unten. */
class Neigung {
  constructor() { this.wert = null; this.f = (e) => { if (e.beta === null || e.gamma === null) return; const r = Math.PI / 180, s = Math.cos(e.beta * r) * Math.cos(e.gamma * r); this.wert = (Math.asin(Math.max(-1, Math.min(1, s))) * 180) / Math.PI; }; addEventListener("deviceorientation", this.f); }
  ende() { removeEventListener("deviceorientation", this.f); }
}

/** Senkrechte Skala 0 bis 90°: grüner Bereich = richtig, Pfeil = wohin mit dem Handy. */
export function winkelAnzeige() {
  const zone = h("i.zone"), zeiger = h("i.zeiger"), zahl = h("b"), hoch = h("span.pfeil-hoch", icon("hoch")), runter = h("span.pfeil-runter", icon("runter"));
  const el = h("div.waage", { role: "img", "aria-label": "Winkel zum Board" }, hoch, h("div.skala", zone, zeiger), runter, zahl);
  const sensor = new Neigung();
  let glatt = null, richtung = 0;
  return {
    el, ende: () => sensor.ende(),
    /** wert = Winkel zum Board in Grad (null: Board nicht zu sehen, dann zählt der Lagesensor) */
    setze(wert, [min, max], rechts = false) {
      el.classList.toggle("rechts", rechts);
      const w = wert ?? sensor.wert;
      el.classList.toggle("verborgen", w === null);
      if (w === null) { glatt = null; return; }
      const g = Math.max(0, Math.min(90, w));
      glatt = glatt === null || Math.abs(g - glatt) > 25 ? g : glatt + (g - glatt) * 0.25;
      // erst 2° hinter der Grenze umschalten, damit der Pfeil nicht flackert
      richtung = glatt < min - (richtung === 1 ? -2 : 0) ? 1 : glatt > max + (richtung === -1 ? -2 : 0) ? -1 : 0;
      zone.style.bottom = `${(min / 90) * 100}%`; zone.style.height = `${((max - min) / 90) * 100}%`;
      zeiger.style.bottom = `${(glatt / 90) * 100}%`;
      zahl.textContent = `${Math.round(glatt)}°`;
      el.dataset.richtung = richtung > 0 ? "hoch" : richtung < 0 ? "runter" : "gut";
    },
  };
}
