// Karte zum ausgewählten Objekt: Maße, Lage, Aussehen. Die Rechnung macht der Kern (Kollision, Auf-Möbel-Stellen).
import { h, fuelle, ik, pillen, regler } from "./ui.js";
import * as sp from "./speicher.js";

export const FARBEN = [["Blau", "#4f8cff"], ["Grün", "#5fae7a"], ["Rot", "#e5534b"], ["Gelb", "#e8b730"], ["Lila", "#9b6bd6"], ["Orange", "#f0883e"], ["Weiß", "#f2f2ee"], ["Schwarz", "#2b2d30"]];

/** g = Griff aus dem Editor (objekt, merke, aendern, tun, schritt, kopf), i = Nummer des Objekts */
export function objektKarte(g, i) {
  const k = g.objekt(i), inhalt = h("div"), el = h("div.wertkarte", g.kopf(k.name, i));
  let gemerkt = false, alle = {};
  const aendere = (werte) => { if (!gemerkt) { g.merke(); gemerkt = true; } g.aendern(i, werte); };
  const ende = () => { gemerkt = false; };
  const R = (feld, name, min, max, schritt, grenzen, einheit) => (alle[feld] = regler({ name, wert: Math.round(g.objekt(i)[feld] || 0), min, max, schritt, grenzen, einheit, wenn: (v) => aendere({ [feld]: v }), ende }));

  const TABS = {
    masse: () => [R("b", "Breite", 100, 3000, 10, [10, 6000]), R("t", "Tiefe", 100, 1200, 10, [10, 6000]), R("h", "Höhe", 50, 2600, 10, [10, 6000])],
    lage: () => {
      const taste = (s, t, dx, dy) => ik(s, t, () => g.schritt(i, dx, dy), "flaeche");
      const stoss = ik("stoss", "Objekte stoßen an", async () => { await sp.merke({ kollision: !sp.einstellungen.kollision }); stoss.classList.toggle("an", sp.einstellungen.kollision); stoss.classList.toggle("flaeche", !sp.einstellungen.kollision); }, sp.einstellungen.kollision ? "an" : "flaeche");
      return [R("winkel", "Drehen", -180, 180, 1, [-180, 180], "°"), R("z", "Über Boden", 0, 2000, 10, [0, 4000]),
        h("div.kreuzfeld", { stil: "justify-content:space-between" }, h("div", { stil: "display:flex;gap:6px" }, taste("links", "10 mm nach links", -1, 0), taste("hoch", "10 mm nach hinten", 0, -1), taste("runter", "10 mm nach vorn", 0, 1), taste("rechts", "10 mm nach rechts", 1, 0)),
          h("div", { stil: "display:flex;gap:6px" }, ik("auf_moebel", "Auf das nächste Möbel stellen", () => g.tun("objekt_auf_moebel", i), "flaeche"), stoss))];
    },
    farbe: () => {
      const name = h("input.textfeld", { type: "text", maxLength: 40, value: g.objekt(i).name, "aria-label": "Name des Objekts" });
      name.addEventListener("change", () => { const t = name.value.trim(); if (t) { aendere({ name: t }); ende(); el.querySelector(".titel").textContent = t; } else name.value = g.objekt(i).name; });
      const reihe = h("div.farben", FARBEN.map(([n, f]) => h("button", { stil: `background:${f}`, "aria-label": n, title: n, "aria-pressed": String(g.objekt(i).farbe === f), onclick: (e) => { for (const b of reihe.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); aendere({ farbe: f }); ende(); } })));
      return [reihe, h("div", { stil: "height:8px" }), name];
    },
  };
  const zeig = (t) => { g.tab = t; alle = {}; ende(); fuelle(inhalt, TABS[t]()); inhalt.style.paddingTop = "8px"; g.groesse(); };
  el.append(pillen([{ id: "masse", text: "Maße", symbol: "masse" }, { id: "lage", text: "Lage", symbol: "drehen" }, { id: "farbe", text: "Aussehen", symbol: "farbe" }], TABS[g.tab] ? g.tab : "masse", zeig), inhalt);
  g.neuWerte = (o) => { for (const [f, r] of Object.entries(alle)) r.setze(o[f] || 0); };
  zeig(TABS[g.tab] ? g.tab : "masse");
  return el;
}
