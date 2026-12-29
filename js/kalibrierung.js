// Geführte Kalibrierung: 30 Fotos in 4 Runden. Die Kamera zeigt, wohin das Board muss, und löst selbst aus.
// Gespeichert werden nur die gefundenen Board-Ecken, nicht die Fotos. Man kann jederzeit unterbrechen.
import * as sp from "./speicher.js";
import kern from "./kern.js";
import { Aufnahme, lage, zeichenflaeche, umrissZeichnen, hatHandykamera } from "./aufnahme.js";
import { bewerteKalibrierung, zielMitte, boardVon, KALIB_WINKEL } from "./live.js";
import { Beruhiger, winkelAnzeige } from "./anzeige.js";
import { h, fuelle, ik, rund, knopf, zeile, frage, meldung, summen, blatt, zahl, schalterZeile, dateiWaehlen } from "./ui.js";
import { icon } from "./icons.js";
import { lader, warten } from "./lader.js";
import { KALIB_RUNDEN, KALIB_VORBEREITUNG } from "./texte.js";
import { kameraAnlegen } from "./einstellungen.js";
import { rohZuAnzeige } from "./geometrie.js";
import { gehe, zurueck } from "./app.js";

const SITZUNG = "kalibrierung", RUHE_MS = 800, QUER_ZIELE = [0, 8, 2];

export default async function kalibrierung() {
  const leer = () => ({ fotos: [], runde: 0, uebersprungen: [], fassung: 2 });
  let sitzung = (await sp.ding(SITZUNG)) || leer();
  if (sitzung.fassung !== 2) sitzung = leer();         // Aufnahmen aus 1.0 können vom Weitwinkel stammen, sie passen nicht zur Hauptkamera
  const automatisch = () => sp.einstellungen.kalib_automatisch || !hatHandykamera();
  let lebt = true, cam = null, modus = "", fremd = false;       // fremd: die Kamera-App des Handys ist offen
  const el = h("div");
  const sichern = () => sp.dingSetzen(SITZUNG, sitzung);
  const inRunde = (i) => sitzung.fotos.filter((f) => f.runde === KALIB_RUNDEN[i].id);
  const fertigeRunde = (i) => inRunde(i).length >= KALIB_RUNDEN[i].fotos || sitzung.uebersprungen.includes(i);
  const gesamt = KALIB_RUNDEN.reduce((a, r) => a + r.fotos, 0);
  const kopf = (titel, ...rechts) => h("header.kopf", ik("zurueck", "Zurück", () => zurueck()), h("span.titel", titel), ...rechts);

  // ------------------------------------------------------------ Übersicht
  function uebersicht() {
    modus = "uebersicht"; kameraAus();
    const n = sitzung.fotos.length, naechste = KALIB_RUNDEN.findIndex((_, i) => !fertigeRunde(i));
    const lade = lader();
    fuelle(el, kopf("Kamera kalibrieren", n > 0 && ik("muell", "Neu beginnen", async () => { if (await frage({ titel: "Neu beginnen?", text: `Die ${n} bisherigen Aufnahmen werden verworfen.`, ja: "Verwerfen", gefahr: true })) { sitzung = leer(); await sichern(); uebersicht(); } }, "gefahr")),
      h("div.rollen",
        h("p.leise", { stil: "margin:4px 4px 0" }, "Einmal pro Handy, etwa 15 Minuten. Die App lernt dabei, wie deine Kamera abbildet. Das macht vor allem Höhen genauer."),
        n === 0 && [h("div.abschnitt", "Vorbereiten"), h("div.karte", h("div.schritt-bild", { stil: "margin:10px 0 4px;background:none;padding:6px" }, aufbauBild()), h("div.regeln", KALIB_VORBEREITUNG.map(([s, t, x]) => h("div.regel", icon(s), h("div", h("b", t), h("span.klein.leise", x))))))],
        h("div.abschnitt", `${n} von ${gesamt} Fotos`),
        h("div.leiste", KALIB_RUNDEN.map((r, i) => {
          const da = inRunde(i).length, fertig = da >= r.fotos;
          return h("button.stelle." + (fertig ? "fertig" : "offen"), { onclick: () => runde(i) }, h("div.mitte", h("b", `${r.titel}, ${r.kurz}`), h("small", r.text)), h("span.chip", `${da}/${r.fotos}`));
        })),
        hatHandykamera() && [h("div.abschnitt", "Aufnahme"), h("div.karte", schalterZeile({ symbol: "ruhig", titel: "Automatisch auslösen", text: "Schneller, aber ohne die Bildverarbeitung der Handy-Kamera", an: sp.einstellungen.kalib_automatisch, wenn: (an) => sp.merke({ kalib_automatisch: an }) }))],
        lade),
      h("div.fuss", { stil: "display:grid;gap:10px" },
        naechste >= 0 && knopf(n ? "Weiter mit Runde " + (naechste + 1) : "Starten", () => runde(naechste), "haupt breit", "kamera"),
        n >= 10 && knopf("Auswerten", rechnen, naechste < 0 ? "haupt breit" : "rand breit")));
  }
  function aufbauBild() {
    const d = document.createElement("div"), b = (x, n) => { let t = `<rect x="${x}" y="26" width="86" height="56" rx="2" fill="#f4f4f6"/>`; for (let j = 0; j < 3; j++) for (let i = 0; i < 5; i++) if ((i + j) % 2 === 0) t += `<rect x="${x + 6 + i * 14.8}" y="${32 + j * 14.8}" width="14.8" height="14.8" fill="#0b0b0d"/>`; return t + `<text x="${x + 43}" y="16" text-anchor="middle" fill="#f4f4f6" font-size="14" font-weight="700" font-family="system-ui">${n}</text>`; };
    d.innerHTML = `<svg viewBox="0 0 300 108" role="img" aria-label="Board A und B mit 40 cm Lücke nebeneinander">${b(10, "A")}${b(204, "B")}<path d="M102 54h96M102 47v14M198 47v14" stroke="#a8a8b0" stroke-width="1.8" stroke-dasharray="4 4"/><text x="150" y="45" text-anchor="middle" fill="#f4f4f6" font-size="13.5" font-weight="600" font-family="system-ui">40 cm</text></svg>`;
    return d.firstChild;
  }

  // ------------------------------------------------------------ Aufnahme einer Runde
  function kameraAus() { cam?.aus(); cam = null; }
  async function runde(nr, geschafft) {
    modus = "kamera"; kameraAus();
    const r = KALIB_RUNDEN[nr];
    sitzung.runde = nr;
    const video = h("video", { playsinline: true, muted: true }), maske = h("canvas"), hinweis = h("div.hinweis"), blitz = h("div.blitz"), stand = h("div"), lade = lader();
    lade.style.cssText = "position:absolute;left:12px;right:12px;bottom:12px;z-index:3";
    const ausl = h("button.ausloeser", { "aria-label": "Foto aufnehmen", onclick: () => ausloesen(true) }, h("i"));
    const balken = h("div.fortschritt", KALIB_RUNDEN.map(() => h("i")));
    const waage = winkelAnzeige(), weite = h("div.chips"); waage.setze(null, KALIB_WINKEL);
    const sucher = h("div.sucher", video, maske, hinweis, waage.el, weite, blitz, lade), ruhe = new Beruhiger();
    fuelle(el, h("div.kamera.schirm", sucher, h("div.oben", ik("zurueck", "Zurück zur Übersicht", () => uebersicht()), balken, ik("info", "Anleitung zu dieser Runde", () => rundeInfo(r))),
      h("div.unten", stand, ausl, h("div.platz", ik("zurueck_nehmen", "Letztes Foto verwerfen", letztesWeg, "flaeche")))));
    const c = cam = new Aufnahme(video);
    let vorher = null, ruhigSeit = 0, beschaeftigt = false, letzt = null;

    const erledigt = () => new Set(inRunde(nr).map((f) => f.ziel));
    const naechstesZiel = () => { const e = erledigt(); if (r.art === "quer") return QUER_ZIELE.find((i) => !e.has(i)) ?? 0; return [4, 1, 7, 3, 5, 0, 2, 6, 8].find((i) => !e.has(i)) ?? 4; };
    const daten = () => ({ ziel: naechstesZiel(), sektoren: new Set(inRunde(nr).map((f) => f.ziel)) });
    function standNeu() {
      [...balken.children].forEach((b, i) => b.style.setProperty("--p", `${Math.min(100, (100 * inRunde(i).length) / KALIB_RUNDEN[i].fotos)}%`));
      const e = erledigt(), da = inRunde(nr).length;
      const anzeige = r.art === "gitter" ? h("div.gitter", Array.from({ length: 9 }, (_, i) => h("i" + (e.has(i) ? ".da" : i === naechstesZiel() ? ".jetzt" : ""))))
        : r.art === "rundherum" ? kompass(e, letzt?.a?.richtung_paar ?? letzt?.a?.richtung) : h("div", { stil: "width:60px;text-align:center;font-weight:700" }, `${da}/${r.fotos}`);
      fuelle(stand, h("div", { stil: "width:60px;display:grid;justify-items:center;gap:4px", "aria-label": `${da} von ${r.fotos}` }, anzeige));
    }
    function hinweisSetzen(u) {
      if (hinweis.dataset.t === u.hinweis) return;
      hinweis.dataset.t = u.hinweis; fuelle(hinweis, icon(u.symbol), h("span", u.hinweis));
    }
    /** Zwischen Live-Bild und Foto bewegt sich das Handy: Es zählt, wo Board A im Foto wirklich liegt. */
    function zielAusFoto(f) {
      const e = erledigt(), q = f.boards.find((b) => b.key === "A").ecken.map((p) => rohZuAnzeige(p, f.groesse, f.ori)), [w, h_] = [6, 8].includes(f.ori) ? [f.groesse[1], f.groesse[0]] : f.groesse;
      const x = q.map((p) => p[0] / w), y = q.map((p) => p[1] / h_), m = [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2];
      const g = [(Math.max(...x) - Math.min(...x)) * 1.6, (Math.max(...y) - Math.min(...y)) * 1.9];         // von den inneren Ecken aufs ganze Board
      const [d, i] = Array.from({ length: 9 }, (_, i) => { const z = zielMitte(i, g); return [Math.hypot(z[0] - m[0], z[1] - m[1]), i]; }).filter(([, i]) => !e.has(i)).sort((a, b) => a[0] - b[0])[0] || [0, 4];
      if (d > 0.22) throw Object.assign(new Error("Board A lag im Foto nicht im Rahmen. Bitte noch einmal, wie im Live-Bild."), { art: "ziel" });
      return i;
    }
    function letztesWeg() {
      const l = inRunde(nr); if (!l.length) { meldung("In dieser Runde gibt es noch kein Foto.", "info", 3); return; }
      sitzung.fotos.splice(sitzung.fotos.indexOf(l.at(-1)), 1); sichern(); standNeu(); meldung("Letztes Foto verworfen.", "info", 2);
    }
    async function live() {
      try { while (lebt && cam === c) {
        await new Promise((f) => setTimeout(f, 30));
        if (beschaeftigt || kern.stand !== "bereit" || cam !== c || document.querySelector(".blatt")) { ruhigSeit = 0; continue; }
        const b = c.kleinbild(); if (!b) continue;
        let erg; try { erg = await kern.ruf("live", { w: b.width, h: b.height }, { puffer: b.data.buffer }); } catch { continue; }
        if (beschaeftigt || cam !== c) continue;
        const u = letzt = bewerteKalibrierung(erg, vorher, r, daten(), letzt); vorher = erg;
        if (u.bereit && !automatisch()) Object.assign(u, { symbol: "haken", hinweis: "Gut so, auslösen" });
        const s = ruhe.nimm(u, u.bereit); hinweisSetzen(s); ausl.className = "ausloeser " + (s.stufe === "gut" ? "gut" : "mittel");
        waage.setze(u.a?.winkel ?? null, KALIB_WINKEL, r.art !== "rundherum" && naechstesZiel() % 3 === 0);      // nie über dem Zielrahmen
        weiteSetzen(u.a);
        if (r.art === "rundherum") standNeu();
        zeichne(erg, u);
        if (u.bereit && automatisch()) { ruhigSeit ||= performance.now(); if (performance.now() - ruhigSeit > RUHE_MS) { ruhigSeit = 0; ausloesen(false); } } else ruhigSeit = 0;
      } } finally { waage.ende(); }
    }
    /** Abstand jetzt und Sollbereich, in Schritten von 5 cm */
    function weiteSetzen(a) {
      const m = (mm) => zahl(mm / 1000, 1), t = a ? `${zahl(Math.round(a.abstand_mm / 50) / 20, 2)} m` : "", gut = a && a.abstand_mm >= r.abstand[0] && a.abstand_mm <= r.abstand[1];
      if (weite.dataset.t === t) return;
      weite.dataset.t = t; fuelle(weite, a && h("span.marke", h("i.punkt." + (gut ? "gut" : "mittel")), icon("abstand"), t, h("span.leise", `Ziel ${m(r.abstand[0])} bis ${m(r.abstand[1])} m`)));
    }
    function zeichne(erg, u) {
      const [x, fb, fh] = zeichenflaeche(maske), l = lage(c.groesse, [fb, fh]), A = boardVon(erg, "A");
      if (r.art !== "rundherum") {            // Zielrahmen: so groß wie das Board gerade erscheint
        const g = A ? A.groesse.map((v) => Math.min(0.88, v)) : [0.5, 0.16], z = zielMitte(naechstesZiel(), g), da = u.bereit;
        const [x0, y0] = [l[0] + (z[0] - g[0] / 2) * l[2], l[1] + (z[1] - g[1] / 2) * l[3]];
        x.beginPath(); x.roundRect(x0, y0, g[0] * l[2], g[1] * l[3], 14);
        x.setLineDash([10, 8]); x.lineWidth = 6; x.strokeStyle = "rgba(0,0,0,.5)"; x.stroke(); x.lineWidth = 3; x.strokeStyle = da ? "#34c971" : "#fff"; x.stroke(); x.setLineDash([]);
        x.fillStyle = da ? "rgba(52,201,113,.16)" : "rgba(255,255,255,.08)"; x.fill();
        if (A && !da && (Math.abs(z[0] - A.mitte[0]) > 0.09 || Math.abs(z[1] - A.mitte[1]) > 0.09)) pfeil(x, [l[0] + A.mitte[0] * l[2], l[1] + A.mitte[1] * l[3]], [l[0] + z[0] * l[2], l[1] + z[1] * l[3]]);
      }
      for (const b of erg.boards) if (b.key === "A" || b.key === "B") umrissZeichnen(x, b.umriss, l, b.ganz && (u.bereit || r.boards.includes(b.key)) ? "#34c971" : "#fff", b.key, 2.5);
    }
    function pfeil(x, a, b) {
      const w = Math.atan2(b[1] - a[1], b[0] - a[0]), d = Math.hypot(b[0] - a[0], b[1] - a[1]), v = (t) => [a[0] + Math.cos(w) * t, a[1] + Math.sin(w) * t];
      const p = v(20), q = v(d - 6);
      for (const [f, br] of [["rgba(0,0,0,.5)", 8], ["#fff", 4]]) { x.strokeStyle = f; x.lineWidth = br; x.lineCap = "round"; x.beginPath(); x.moveTo(...p); x.lineTo(...q); x.moveTo(q[0] - 13 * Math.cos(w - 0.6), q[1] - 13 * Math.sin(w - 0.6)); x.lineTo(...q); x.lineTo(q[0] - 13 * Math.cos(w + 0.6), q[1] - 13 * Math.sin(w + 0.6)); x.stroke(); }
    }
    async function ausloesen(vonHand) {
      if (beschaeftigt || kern.stand !== "bereit") return;
      const u = letzt;
      if (vonHand && !u?.a) { meldung("Board A ist nicht zu sehen.", "mittel", 3); return; }
      beschaeftigt = true; ausl.disabled = true;
      let ausHandy = null;
      if (!automatisch()) {
        c.aus(); fremd = true;
        ausHandy = await dateiWaehlen("image/*", false, true);
        fremd = false;
        if (cam !== c) return;
        c.an().catch((e) => meldung(e.message, "schlecht"));
        if (!ausHandy) { beschaeftigt = false; ausl.disabled = false; return; }
      }
      blitz.classList.remove("an"); void blitz.offsetWidth; blitz.classList.add("an"); summen(15);
      const w = warten("Foto wird geprüft"); w.style.background = "rgba(0,0,0,.35)"; sucher.append(w);
      try {
        const blob = ausHandy || (await c.foto());
        const f = await kern.ruf("kalib_foto", {}, { datei: { pfad: "/tmp/kalib.jpg", bytes: await blob.arrayBuffer() } });
        if (cam !== c) return;
        const erste = sitzung.fotos[0];
        if (erste) aufrichten(f, erste.groesse);
        if (erste && erste.groesse.join() !== f.groesse.join()) throw Object.assign(new Error("Dieses Foto hat ein anderes Format als die bisherigen. Bitte nichts an der Kamera umstellen."), { art: "format" });
        if (!f.boards.some((b) => b.key === "A" || r.boards === "AB")) throw Object.assign(new Error("Board A ist im Foto nicht scharf genug. Bitte noch einmal."), { art: "board" });
        const ziel = r.art === "gitter" && ausHandy ? zielAusFoto(f) : r.art !== "rundherum" ? naechstesZiel() : (u?.sektor ?? Math.floor((u?.a?.richtung_paar ?? u?.a?.richtung ?? 0) / 30) % 12);
        sitzung.fotos.push({ ...f, runde: r.id, ziel, name: `Foto ${sitzung.fotos.length + 1}` });
        await sichern(); summen([10, 50, 25]); standNeu();
        ruhe.neu(); hinweisSetzen(ruhe.nimm({ symbol: "haken", hinweis: `Foto ${inRunde(nr).length} von ${r.fotos} ist gespeichert`, stufe: "gut" }));
        if (inRunde(nr).length >= r.fotos) { rundeFertig(); return; }
      } catch (e) { meldung(e.art ? e.message : "Das Foto hat nicht geklappt. Bitte noch einmal.", "mittel", 5); summen([40, 50, 40]); } finally { w.remove(); beschaeftigt = false; ausl.disabled = false; ruhigSeit = 0; vorher = null; }
    }
    function rundeFertig() {
      summen([20, 60, 20, 60, 60]);
      const naechste = KALIB_RUNDEN.findIndex((_, i) => !fertigeRunde(i));
      if (naechste < 0) { rechnen(); return; }
      runde(naechste, nr + 1);
    }
    standNeu(); hinweisSetzen({ symbol: "board", hinweis: "Board A ins Bild nehmen" });
    if (!inRunde(nr).length || geschafft) rundeInfo(r, geschafft);
    try { await c.an(); live(); } catch (e) { fuelle(hinweis, icon("warnung"), h("span", e.message)); ausl.disabled = true; }
  }
  /** Dreht das Handy das Bild mit (ohne Drehvermerk), werden die Ecken in die Lage der ersten Aufnahme zurückgedreht. */
  function aufrichten(f, [bw, bh]) {
    const [w, h_] = f.groesse;
    if (w === bw || w !== bh || h_ !== bw) return;
    const links = (screen.orientation?.angle ?? 90) !== 270;
    const dreh = bw < bh === links ? ([x, y]) => [bw - 1 - y, x] : ([x, y]) => [y, bh - 1 - x];
    for (const b of f.boards) b.ecken = b.ecken.map(dreh);
    f.groesse = [bw, bh];
  }
  function kompass(da, richtung) {
    const d = document.createElement("div");
    let t = '<svg class="kompass" viewBox="0 0 60 60" role="img" aria-label="Schon benutzte Standorte rund um die Boards">';
    for (let i = 0; i < 12; i++) { const a = ((i * 30 + 3) * Math.PI) / 180, b = ((i * 30 + 27) * Math.PI) / 180, p = (r, w) => `${(30 + r * Math.cos(w)).toFixed(1)} ${(30 + r * Math.sin(w)).toFixed(1)}`; t += `<path d="M${p(27, a)}A27 27 0 0 1 ${p(27, b)}L${p(18, b)}A18 18 0 0 0 ${p(18, a)}z" fill="${da.has(i) ? "#34c971" : "#46464d"}"/>`; }
    t += '<rect x="21" y="26" width="8" height="6" fill="#f4f4f6"/><rect x="32" y="26" width="8" height="6" fill="#f4f4f6"/>';
    if (richtung !== undefined) { const w = (richtung * Math.PI) / 180; t += `<circle cx="${30 + 22.5 * Math.cos(w)}" cy="${30 + 22.5 * Math.sin(w)}" r="4.5" fill="#fff" stroke="#0b0b0d" stroke-width="1.5"/>`; }
    d.innerHTML = t + "</svg>";
    return d.firstChild;
  }
  function rundeInfo(r, geschafft) {
    const nr = KALIB_RUNDEN.indexOf(r) + 1;
    const b = blatt(`Runde ${nr}: ${r.titel}`, [geschafft && h("div.marke", { stil: "margin-bottom:14px" }, h("i.punkt.gut"), `Runde ${geschafft} geschafft`), h("p", { stil: "margin-bottom:14px" }, r.text), h("div.regeln",
      h("div.regel", icon("abstand"), h("div", h("b", `Abstand ${r.kurz.replace("Handy quer", "0,6 bis 1 m")}`), h("span.klein.leise", "Schräg von oben, 30 bis 60°."))),
      h("div.regel", icon("ruhig"), h("div", h("b", automatisch() ? "Stillhalten genügt" : "Auslösen, wenn es grün ist"), h("span.klein.leise", automatisch() ? "Wird der Rahmen grün, löst die App selbst aus. Der Auslöser geht auch von Hand." : "Wird der Rahmen grün, auslösen. Dann öffnet sich die Handy-Kamera: Handy so halten, 1× lassen, auslösen und mit OK bestätigen.")))),
      h("div", { stil: "height:14px" }), knopf("Los", () => b.schliessen(), "haupt breit")]);
  }

  // ------------------------------------------------------------ Auswertung
  async function rechnen() {
    modus = "ergebnis"; kameraAus();
    const w = warten("Kalibrierung wird berechnet"); w.style.background = "none";
    fuelle(el, kopf("Ergebnis"), h("div", { stil: "flex:1;position:relative" }, w));
    let r;
    try { r = await kern.ruf("kalib_rechnen", { aufnahmen: sitzung.fotos }); } catch (e) { if (lebt) { uebersicht(); meldung(e.message, "schlecht"); } return; }
    if (!lebt || modus !== "ergebnis") return;
    const T = { gut: "Sehr gut", mittel: "Brauchbar", schlecht: "Nicht zuverlässig" };
    const speichern = async () => {
      const d = new Date();
      await kameraAnlegen(`Dieses Handy ${d.getDate()}.${d.getMonth() + 1}.`, r.kamera, "Hauptkamera, in dieser App");
      await sp.dingSetzen(SITZUNG, null); gehe("start", {}, { ersetzen: true }); setTimeout(() => meldung("Kalibrierung ist aktiv.", "gut"), 200);
    };
    const verwerfen = async () => { if (await frage({ titel: "Ergebnis verwerfen?", text: "Die Aufnahmen bleiben, du kannst einzelne Runden ergänzen.", ja: "Verwerfen", gefahr: true })) uebersicht(); };
    fuelle(el, kopf("Ergebnis"), h("div.rollen",
      h("div", { stil: "display:flex;align-items:center;gap:14px;padding:14px 4px 18px" }, h("i.punkt." + r.stufe, { stil: "width:16px;height:16px" }), h("h1", T[r.stufe])),
      h("div.karte", r.punkte.map((p) => zeile({ punkt: p.stufe, titel: p.titel, text: p.tipp || null, rechts: h("span.chip", p.wert) }))),
      h("p.klein.leise", { stil: "margin:14px 4px" }, `Brennweite auf etwa ${r.sigma_f_prozent.toFixed(1).replace(".", ",")} % genau.${r.aussortiert ? ` ${r.aussortiert} unpassende Aufnahmen wurden weggelassen.` : ""}`),
      knopf("Fotos ergänzen", uebersicht, "rand breit", "plus")),
      h("div.fuss", { stil: "display:flex;justify-content:space-around" }, rund("kreuz", "Verwerfen", verwerfen, "schlecht"), r.stufe !== "schlecht" ? rund("haken", "Speichern und benutzen", speichern, "gut") : h("p.klein.leise", { stil: "align-self:center;max-width:60%" }, "Nicht speicherbar. Bitte die markierten Punkte verbessern.")));
  }

  uebersicht();
  const sichtbar = () => { if (document.hidden && modus === "kamera" && !fremd) uebersicht(); };
  document.addEventListener("visibilitychange", sichtbar);
  return { el, zurueck() { if (modus !== "uebersicht") { uebersicht(); return true; } return false; }, ende() { lebt = false; kameraAus(); document.removeEventListener("visibilitychange", sichtbar); }, test: { sitzung: () => sitzung, runde, rechnen, uebersicht } };
}
