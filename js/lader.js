// Anzeige, wie weit der Rechenkern ist (erster Start: einmaliger Download, danach offline).
import kern from "./kern.js";
import { h, fuelle, knopf } from "./ui.js";
import { icon } from "./icons.js";

const GESAMT_MB = 26;         // ungefähre Größe des einmaligen Downloads (nur für den Balken)

export function lader() {
  const el = h("div");
  let weg = null;
  weg = kern.beobachte((k) => {
    if (k.stand === "bereit") { el.replaceChildren(); return; }
    if (k.stand === "fehler") {
      fuelle(el, h("div.lader", h("b", "Rechenkern fehlt noch"), h("p.leise", { stil: "margin:6px 0 12px" },
        "Beim ersten Start wird einmal Internet gebraucht. Danach läuft alles ohne."), knopf("Noch einmal versuchen", () => kern.start().catch(() => {}), "kompakt")));
      return;
    }
    const mb = k.bytes / 1e6, anteil = k.stand === "starten" ? 1 : Math.min(0.97, mb / GESAMT_MB);
    fuelle(el, h("div.lader", h("div", k.stand === "starten" ? "Rechenkern startet" : "Rechenkern wird geladen",
      k.stand === "laden" && mb > 0.3 && h("span.leise.mono", { stil: "float:right" }, mb.toFixed(0) + " MB")),
      h("div.balken", h("i", { stil: `width:${(anteil * 100).toFixed(0)}%` }))));
  });
  el.ende = () => weg && weg();
  return el;
}

/** Vollflächige Warteanzeige, z. B. über dem Foto. */
export const warten = (text) => h("div.warten", h("i.kreisel"), h("span", text));
export { icon };
