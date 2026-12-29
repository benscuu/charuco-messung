// Kamera-Bildschirm: Live-Hilfe, Auslöser, danach Foto-Check mit Annehmen (grün) oder Wiederholen (rot).
import kern from "./kern.js";
import { Aufnahme, lage, zeichenflaeche, umrissZeichnen, hatHandykamera, brennweiteRel } from "./aufnahme.js";
import { bewerteMessfoto, GRENZEN } from "./live.js";
import { Beruhiger, winkelAnzeige } from "./anzeige.js";
import { h, fuelle, ik, rund, knopf, summen, dateiWaehlen, meldung } from "./ui.js";
import { icon } from "./icons.js";
import { warten, lader } from "./lader.js";
import { checkListe, STUFE_TEXT } from "./check.js";
import { auswertung, werteAus, projektAusFoto } from "./projekt.js";
import { fotoRegeln } from "./start.js";
import { gehe, zurueck } from "./app.js";
import { rohZuAnzeige } from "./geometrie.js";
import * as sp from "./speicher.js";

const FARBE = { gut: "#34c971", mittel: "#ffffff", schlecht: "#ff5147" };

export default async function kamera() {
  const video = h("video", { playsinline: true, muted: true }), maske = h("canvas"), hinweis = h("div.hinweis"), chips = h("div.chips"), blitz = h("div.blitz");
  const waage = winkelAnzeige(), ruhe = new Beruhiger(), WINKEL = [GRENZEN.winkel_min, GRENZEN.winkel_max]; waage.setze(null, WINKEL);
  const sucher = h("div.sucher", video, maske, hinweis, waage.el, chips, blitz);
  const unten = h("div.unten"), oben = h("div.oben", ik("zurueck", "Zurück", () => zurueck()), h("span", { stil: "flex:1" }), ik("info", "Foto-Regeln", fotoRegeln));
  const el = h("div.kamera", sucher, oben, unten);
  const cam = new Aufnahme(video), handy = sp.einstellungen.handykamera && hatHandykamera();
  const f_rel = brennweiteRel((await sp.aktiveKamera())?.daten);
  let laeuft = true, vorher = null, standbild = null, url = null;
  const ladeAnzeige = lader();
  ladeAnzeige.style.cssText = "position:absolute;left:12px;right:12px;bottom:60px;z-index:3";
  sucher.append(ladeAnzeige);

  const ausloeser = h("button.ausloeser", { "aria-label": "Foto aufnehmen", onclick: () => ausloesen() }, h("i"));
  const leiste = () => fuelle(unten, h("div.platz", ik("bild", "Vorhandenes Foto wählen", ausGalerie, "flaeche")), ausloeser, h("div.platz"));

  function zeigeHinweis(symbol, text) {
    if (hinweis.dataset.t === text) return;
    hinweis.dataset.t = text; hinweis.classList.toggle("verborgen", !text);
    fuelle(hinweis, text && icon(symbol), text && h("span", text));
  }

  async function live() {
    while (laeuft) {
      await new Promise((r) => setTimeout(r, 30));
      if (!laeuft || standbild || kern.stand !== "bereit") continue;
      const b = cam.kleinbild();
      if (!b) continue;
      let erg;
      try { erg = await kern.ruf("live", { w: b.width, h: b.height, f_rel }, { puffer: b.data.buffer }); } catch { continue; }
      if (!laeuft || standbild) continue;
      const roh = bewerteMessfoto(erg, vorher, handy ? 4000 : cam.fotoLang), u = ruhe.nimm(roh);
      vorher = erg; waage.setze(roh.winkel ?? null, WINKEL);
      zeigeHinweis(u.symbol, u.hinweis);
      ausloeser.className = "ausloeser " + u.stufe;
      const kurz = JSON.stringify(u.chips);
      if (chips.dataset.k !== kurz) { chips.dataset.k = kurz; fuelle(chips, u.chips.map((c) => h("span.marke", h("i.punkt." + c.stufe), icon(c.symbol), c.text))); }
      const [x, fb, fh] = zeichenflaeche(maske), l = lage(cam.groesse, [fb, fh]);
      for (const bd of erg.boards) umrissZeichnen(x, bd.umriss, l, bd.ganz ? FARBE.gut : "#fff", bd.key);
    }
  }

  async function ausloesen() {
    if (standbild || ausloeser.disabled) return;
    if (handy) {          // die Kamera-App des Handys öffnen: gleiches Objektiv, aber mit Bildverarbeitung
      summen(15); cam.aus();
      const d = await dateiWaehlen("image/*", false, true);
      if (!laeuft) return;
      if (d) await pruefen(d, "handykamera").catch((e) => { zurueckZurKamera(); meldung(e.message, "schlecht"); }); else if (!cam.strom) start();
      return;
    }
    ausloeser.disabled = true;
    blitz.classList.remove("an"); void blitz.offsetWidth; blitz.classList.add("an"); summen(15);
    try { await pruefen(await cam.foto(), "kamera"); } catch (e) { zurueckZurKamera(); meldung(e.message, "schlecht"); }
    ausloeser.disabled = false;
  }
  async function ausGalerie() {
    const d = await dateiWaehlen("image/jpeg,image/png");
    if (d) await pruefen(d, "galerie").catch((e) => { zurueckZurKamera(); meldung(e.message, "schlecht"); });
  }

  /** Foto einfrieren, im Rechenkern auswerten und Ergebnis zeigen. */
  async function pruefen(blob, quelle) {
    url && URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    standbild = h("img.standbild", { src: url, alt: "Aufgenommenes Foto" });
    const w = warten("Boards werden gesucht");
    sucher.insertBefore(standbild, maske); sucher.append(w);
    zeichenflaeche(maske); hinweis.classList.add("verborgen"); waage.el.classList.add("verborgen"); fuelle(chips); chips.dataset.k = ""; ruhe.neu();
    await standbild.decode?.().catch(() => { throw Object.assign(new Error("Dieses Bild kann nicht gelesen werden. Bitte ein Foto als JPG oder PNG wählen."), { art: "bild" }); });
    const optionen = await auswertung();
    let erg;
    try { erg = await werteAus(blob, optionen); } finally { w.remove(); }
    if (!laeuft) return;
    sp.dingSetzen("technik", { ...cam.technik, foto: erg.bildgroesse.join(" × "), quelle, zeit: Math.round(kern.zeiten.foto_laden), wann: Date.now() }).catch(() => {});
    zeigeCheck(blob, quelle, optionen, erg);
  }

  let umrisse = null;
  const groesse = new ResizeObserver(() => umrisse?.()); groesse.observe(sucher);
  function zeigeCheck(blob, quelle, optionen, erg) {
    const s = erg.szene, nochmal = () => (quelle === "galerie" && !cam.spur ? (zurueckZurKamera(), ausGalerie()) : zurueckZurKamera());
    const weiter = async () => { const id = await projektAusFoto(blob, { optionen, quelle }); gehe("editor", { id }, { ersetzen: true }); };
    if (!s) {
      fuelle(unten, h("div", { stil: "width:100%" }, h("div.warnzeile", icon("warnung"), h("span", h("b", "Kein Board gefunden. "), "Board ganz im Bild? Scharf, hell und nicht zu weit weg?")),
        knopf("Neues Foto", nochmal, "haupt breit", "kamera")));
      return;
    }
    summen(s.stufe === "schlecht" ? [40, 60, 40] : 12);
    // Umrisse erst zeichnen, wenn die Liste darunter steht, und bei jeder Größenänderung neu: sonst passen sie nicht zum Foto
    umrisse = () => {
      if (!standbild) return;
      const [x, fb, fh] = zeichenflaeche(maske), nat = [standbild.naturalWidth, standbild.naturalHeight], l = lage(nat, [fb, fh]);
      for (const b of s.boards) if (b.umriss.length) umrissZeichnen(x, b.umriss.map((p) => rohZuAnzeige(p, erg.bildgroesse, erg.ori)).map(([u, v]) => [u / nat[0], v / nat[1]]), l, b.rolle === "ignoriert" ? "#f4b740" : FARBE.gut, b.key);
    };
    const wichtig = checkListe(s, { nurWichtig: true }).slice(0, 3);
    fuelle(unten, h("div", { stil: "width:100%" },
      h("div", { stil: "display:flex;align-items:center;gap:10px;margin-bottom:6px" }, h("i.punkt." + s.stufe), h("b", { stil: "flex:1" }, STUFE_TEXT[s.stufe]), h("span.leise.klein", `${s.n_boards} ${s.n_boards === 1 ? "Board" : "Boards"}`)),
      wichtig.length > 0 && h("div", { stil: "max-height:30dvh;overflow:auto;margin-bottom:8px" }, wichtig),
      h("div", { stil: "display:flex;justify-content:space-around;padding-top:6px" }, rund("kreuz", "Verwerfen und neu aufnehmen", nochmal, "schlecht"), rund("haken", "Foto verwenden", weiter, "gut"))));
    umrisse();
  }

  function zurueckZurKamera() {
    standbild?.remove(); standbild = null; umrisse = null; vorher = null;
    sucher.querySelector(".warten")?.remove();
    hinweis.dataset.t = ""; zeichenflaeche(maske);
    if (cam.spur) leiste(); else if (el._grund) ohneKamera(); else start();
  }
  function ohneKamera(text) {
    if (text) el._grund = text;
    hinweis.classList.add("verborgen");
    fuelle(unten, h("div", { stil: "width:100%" }, h("p.klein.leise", { stil: "margin-bottom:12px" }, el._grund || ""), h("div.paar", knopf("Erneut", start, "rand"), knopf("Foto wählen", ausGalerie, "haupt kompakt", "bild"))));
  }
  async function start() {
    leiste(); ausloeser.disabled = true;
    try { await cam.an(); ausloeser.disabled = false; el._grund = ""; if (!laeuft) cam.aus(); } catch (e) { ohneKamera(e.message); }
  }

  leiste(); zeigeHinweis("board", "Board A und B ins Bild nehmen");
  const sichtbar = () => { if (document.hidden) cam.aus(); else if (laeuft && !standbild) start(); };
  document.addEventListener("visibilitychange", sichtbar);
  return {
    el,
    nach() { start(); live(); },
    zurueck() { if (standbild) { zurueckZurKamera(); return true; } return false; },
    ende() { laeuft = false; groesse.disconnect(); waage.ende(); cam.aus(); ladeAnzeige.ende(); document.removeEventListener("visibilitychange", sichtbar); url && URL.revokeObjectURL(url); },
  };
}
