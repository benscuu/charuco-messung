// Messen und Platzieren. Unten steht immer nur, was gerade gebraucht wird:
//   ruhig -> Werkzeugleiste | Werkzeug -> Fadenkreuz mit „Setzen“ | Auswahl -> Karte mit Werten | Objekt -> Regler
import * as sp from "./speicher.js";
import kern, { neuester } from "./kern.js";
import { arbeit, oeffne, sichern, verlauf, rechneAlles, rechneKoerper, zustand, neuAuswerten, auswertung } from "./projekt.js";
import { rohZuAnzeige, anzeigeZuRoh, abstandStrecke, imVieleck, klemme } from "./geometrie.js";
import { zeichneAlles, zeichneLinien, linie, punkt, schild, kurzwert } from "./zeichnen.js";
import { h, fuelle, ik, rund, knopf, pillen, blatt, zeile, schalterZeile, frage, meldung, meldungenWeg, summen, zahl, pm, liesZahl } from "./ui.js";
import { icon } from "./icons.js";
import { warten } from "./lader.js";
import { WERKZEUGE, ART_NAME, GENAUIGKEIT } from "./texte.js";
import { checkListe, STUFE_TEXT } from "./check.js";
import { skizze } from "./skizzen.js";
import { objektKarte } from "./objekt.js";
import { gehe, zurueck } from "./app.js";

const FANG_RADIUS = 20;            // so weit (Bildschirm-Punkte) springt das Fadenkreuz auf eine Ecke oder Kante
const BOARD_LAGE = [{ id: "unten", text: "Board liegt am Boden", kurz: "Board am Boden", symbol: "auf_boden" }, { id: "oben", text: "Board liegt oben auf dem Möbel", kurz: "Board auf Möbel", symbol: "auf_moebel" }];
const TIPP_RADIUS = 24;            // Größe der unsichtbaren Tippfläche um Linien und Punkte

export default async function editor({ id }) {
  const flaeche = h("canvas", { "aria-label": "Foto" }), hinweis = h("div.hinweis.verborgen"), panel = h("div.panel");
  const lupen = h("div.lupen", ik("einpassen", "Ganzes Foto zeigen", () => einpassen(true)));
  const feld = h("div.feld", flaeche, hinweis, lupen);
  const knUndo = ik("zurueck_nehmen", "Rückgängig", () => undo("zurueck")), knListe = ik("liste", "Alle Messungen und Objekte", () => listeZeigen());
  const knRedo = ik("zurueck_nehmen", "Wiederholen", () => undo("vorwaerts")); knRedo.firstChild.style.transform = "scaleX(-1)";
  const knCheck = h("button.marke", { onclick: () => checkZeigen(), "aria-label": "Foto-Check" }), knFertig = knopf("Fertig", () => fertig(), "haupt kompakt");
  const kopf = h("header.kopf", ik("zurueck", "Zurück", () => zurueck()), knCheck, h("span", { stil: "flex:1" }), knUndo, knRedo, knListe, knFertig);
  const el = h("div.editor", kopf, feld, panel);

  // Ansicht: Bildmitte (mx, my) in Foto-Punkten der Anzeige, z = Bildschirm-Punkte je Foto-Punkt
  const v = { mx: 0, my: 0, z: 1, einp: 1 };
  let B = 0, H = 0, x = null, schmutzig = false, lebt = true, schilder = [], bereit = false;
  let wz = null;                    // laufendes Werkzeug: {art, offen, wand, oben, danach}
  let wahl = null;                  // {art: "m"|"k"|"w", i}
  let anpassen = null;              // Punkt verschieben: {art: "m"|"w", i, j, alt}
  let zeiger = null;                // letzte Antwort des Kerns zum Fadenkreuz
  let frisch = null;                // gerade fertige Messung, wartet auf Annehmen/Ablehnen
  let kontakt = [];
  let kartenTab = "masse";

  const bild = () => arbeit.bild;
  const zuS = (p) => { const [u, w] = rohZuAnzeige(p, arbeit.groesse, arbeit.ori); return [B / 2 + (u + 0.5 - v.mx) * v.z, H / 2 + (w + 0.5 - v.my) * v.z]; };
  const vonS = (sx, sy) => anzeigeZuRoh([v.mx + (sx - B / 2) / v.z - 0.5, v.my + (sy - H / 2) / v.z - 0.5], arbeit.groesse, arbeit.ori);
  const kreuz = () => vonS(B / 2, H / 2);
  const mitKreuz = () => !!(wz || anpassen);

  // ---------------------------------------------------------------- Ansicht
  function messen() {
    const b = feld.clientWidth, hh = feld.clientHeight, d = Math.min(3, devicePixelRatio || 1);
    if (!b || !hh || (b === B && hh === H)) return;
    const war = v.einp && Math.abs(v.z / v.einp - 1) < 0.01;
    B = b; H = hh;
    flaeche.width = Math.round(b * d); flaeche.height = Math.round(hh * d);
    x = flaeche.getContext("2d"); x.setTransform(d, 0, 0, d, 0, 0);
    if (bild()) { v.einp = Math.min(B / bild().width, H / bild().height); if (war || !v.mx) { v.z = v.einp; if (!mitKreuz() || !v.mx) { v.mx = bild().width / 2; v.my = bild().height / 2; } } begrenzen(); }
    male(); zeigerNeu();
  }
  function begrenzen() {
    v.z = klemme(v.z, v.einp * 0.9, Math.max(6, v.einp * 4));
    v.mx = klemme(v.mx, 0, bild().width); v.my = klemme(v.my, 0, bild().height);
    if (!mitKreuz()) {            // ohne Fadenkreuz keinen leeren Rand zeigen
      const rx = B / 2 / v.z, ry = H / 2 / v.z, w = bild().width, hh = bild().height;
      v.mx = 2 * rx >= w ? w / 2 : klemme(v.mx, rx, w - rx); v.my = 2 * ry >= hh ? hh / 2 : klemme(v.my, ry, hh - ry);
    }
  }
  let fahrt = 0;
  function fahre(mx, my, z, ms = 220) {
    const a = { ...v }, t0 = performance.now(), nr = ++fahrt;
    const schritt = (t) => {
      if (nr !== fahrt || !lebt) return;
      const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 3;
      v.z = a.z * (z / a.z) ** e; v.mx = a.mx + (mx - a.mx) * e; v.my = a.my + (my - a.my) * e;
      begrenzen(); male();
      if (k < 1) requestAnimationFrame(schritt); else zeigerNeu();
    };
    requestAnimationFrame(schritt);
  }
  /** Ausschnitt so wählen, dass alle Punkte zu sehen sind (nur, wenn einer außerhalb liegt). */
  function zeige(roh) {
    const s = roh.map(zuS), r = 46;
    if (s.every(([a, b]) => a > r && a < B - r && b > r && b < H - r)) return;
    const q = roh.map((p) => rohZuAnzeige(p, arbeit.groesse, arbeit.ori)), xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    fahre((x0 + x1) / 2, (y0 + y1) / 2, Math.min(v.z, (B - 2.4 * r) / (x1 - x0 + 1), (H - 2.4 * r) / (y1 - y0 + 1)), 320);
  }
  const zeigePunkte = (w) => (w.art === "k" ? arbeit.kbild[w.i]?.ecken : w.art === "m" ? arbeit.p.messungen[w.i]?.punkte : arbeit.wandbild[w.i]?.strecke) || [];
  const einpassen = (weich) => { if (weich) fahre(bild().width / 2, bild().height / 2, v.einp); else { Object.assign(v, { mx: bild().width / 2, my: bild().height / 2, z: v.einp }); male(); } };
  function male() { if (!schmutzig) { schmutzig = true; requestAnimationFrame(zeichne); } }

  function zeichne() {
    schmutzig = false;
    if (!x || !bild() || !lebt) return;
    x.clearRect(0, 0, B, H);
    x.imageSmoothingEnabled = v.z * (devicePixelRatio || 1) < 4;
    x.drawImage(bild(), B / 2 - v.mx * v.z, H / 2 - v.my * v.z, bild().width * v.z, bild().height * v.z);
    if (!bereit || !arbeit.szene) return;
    schilder = zeichneAlles(x, { arbeit, zu: zuS, s: 1, wahl: mitKreuz() ? null : wahl, grenzen: [0, 0, B, H], kompakt: mitKreuz() || !!wahl, wandAktiv: wz?.wand ?? -1, ruhig: wz ? {} : anpassen });
    if (kontakt.length && wahl?.art === "k") {
      const q = arbeit.kbild[wahl.i]?.ecken?.map(zuS);
      if (q) schild(x, q.reduce((a, c) => a + c[0], 0) / 8, Math.max(...q.map((c) => c[1])) + 20, "stößt an: " + kontakt.join(", "), 1, { grenzen: [0, 0, B, H] });
    }
    if (mitKreuz()) kreuzZeichnen();
  }
  function kreuzZeichnen() {
    const mx = B / 2, my = H / 2, f = zeiger?.fang, ziel = f ? zuS(f.punkt) : [mx, my];
    if (wz) {
      const pts = wz.offen.map(zuS), n = pts.length;
      const kasten = zeiger?.vorschau?.linien?.filter((l) => l[4]) || [];        // verdeckte Kanten weglassen, das bleibt übersichtlich
      if (kasten.length) zeichneLinien(x, kasten, zuS, 1, { breite: 1.8 });
      else if (wz.art === "moebel" && n >= 3) linie(x, pts[1], pts[2], 1);
      if (wz.art === "moebel" && n >= 2) linie(x, pts[0], pts[1], 1);
      if (n && !kasten.length) linie(x, wz.art === "moebel" && n >= 2 ? pts[1] : pts.at(-1), ziel, 1, { strich: [6, 6], breite: 1.8 });
      pts.forEach((p, i) => punkt(x, p, 1, { nr: String(i + 1), aktiv: true }));
      const vs = zeiger?.vorschau;
      if (vs) schild(x, mx, my - 46, "≈ " + kurzwert(wz.art, vs), 1, { grenzen: [0, 0, B, H] });
    }
    // Fang: grüner Ring = Ecke, weiße Raute = Kante
    if (f) {
      x.beginPath();
      if (f.art === "ecke") x.arc(ziel[0], ziel[1], 11, 0, 7); else { x.moveTo(ziel[0], ziel[1] - 9); x.lineTo(ziel[0] + 9, ziel[1]); x.lineTo(ziel[0], ziel[1] + 9); x.lineTo(ziel[0] - 9, ziel[1]); x.closePath(); }
      x.strokeStyle = "rgba(0,0,0,.65)"; x.lineWidth = 6; x.stroke();
      x.strokeStyle = f.art === "ecke" ? "#34c971" : "#fff"; x.lineWidth = 3; x.stroke();
    }
    for (const [farbe, br] of [["rgba(0,0,0,.6)", 4.5], ["#fff", 2]]) {
      x.strokeStyle = farbe; x.lineWidth = br; x.lineCap = "butt"; x.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { x.moveTo(mx + dx * 7, my + dy * 7); x.lineTo(mx + dx * 26, my + dy * 26); }
      x.stroke();
    }
  }

  // ---------------------------------------------------------------- Fadenkreuz: Fang und Vorschau
  let fangAlt = "";
  const frageKern = neuester(async () => {
    if (!mitKreuz() || !arbeit.szene || !lebt) return;
    const [px, py] = kreuz(), w = wz, a = anpassen;
    const letzter = w && w.offen.length + 1 === WERKZEUGE[w.art].punkte && w.art !== "wanddef";
    let r;
    try {
      r = await kern.ruf("zeiger", { x: px, y: py, radius: klemme(FANG_RADIUS / v.z, 4, 60), fang: sp.einstellungen.fang, art: letzter ? w.art : null, offen: w?.offen || [],
        wand: w?.wand ?? null, waende: arbeit.p.waende, board_oben: !!w?.oben });
    } catch { r = null; }
    if (!lebt || w !== wz || a !== anpassen) return;
    zeiger = r;
    const k = r?.fang ? r.fang.punkt.map((n) => n.toFixed(0)).join() : "";
    if (k && k !== fangAlt && r.fang.art === "ecke") summen(6);
    fangAlt = k;
    panel.querySelector(".gross-rund")?.classList.toggle("fang", r?.fang?.art === "ecke");
    if (a) await anpassenRechnen(r?.fang?.punkt || [px, py]);
    male();
  });
  function zeigerNeu() { if (mitKreuz()) frageKern(); }

  // ---------------------------------------------------------------- Finger
  const finger = new Map(); let geste = null, letzterTipp = 0;
  const ort = (e) => { const r = flaeche.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  flaeche.addEventListener("pointerdown", (e) => {
    if (!bild()) return;
    flaeche.setPointerCapture?.(e.pointerId);
    finger.set(e.pointerId, ort(e)); fahrt++;
    if (finger.size === 1) {
      const p = ort(e);
      geste = { start: p, t: performance.now(), weg: 0, zug: null };
      if (!mitKreuz() && wahl?.art === "k" && bereit && koerperBei(p) === wahl.i && !frisch) geste.zug = { i: wahl.i, los: false };
    } else if (geste) { if (geste.zug?.los) zugEnde(); geste.zug = null; geste.weg = 99; }
  });
  flaeche.addEventListener("pointermove", (e) => {
    if (!finger.has(e.pointerId) || !geste) return;
    const alt = finger.get(e.pointerId), neu = ort(e);
    if (finger.size === 1) {
      geste.weg = Math.max(geste.weg, Math.hypot(neu[0] - geste.start[0], neu[1] - geste.start[1]));
      if (geste.weg < 7) return;
      if (!geste.los) { geste.los = true; finger.set(e.pointerId, neu); if (!geste.zug) return; }
      if (geste.zug) ziehen(neu); else { v.mx -= (neu[0] - alt[0]) / v.z; v.my -= (neu[1] - alt[1]) / v.z; begrenzen(); male(); zeigerNeu(); }
    } else if (finger.size === 2) {
      const [a, b] = [...finger.values()], d0 = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m0 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      finger.set(e.pointerId, neu);
      const [c, d] = [...finger.values()], d1 = Math.hypot(c[0] - d[0], c[1] - d[1]) || 1, m1 = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2];
      const anker = mitKreuz() ? [B / 2, H / 2] : m1;         // mit Fadenkreuz um das Kreuz zoomen, damit der Zielpunkt bleibt
      const ux = v.mx + (anker[0] - B / 2) / v.z, uy = v.my + (anker[1] - H / 2) / v.z;
      v.z = klemme(v.z * (d1 / d0), v.einp * 0.9, Math.max(6, v.einp * 4));
      v.mx = ux - (anker[0] - B / 2) / v.z - (m1[0] - m0[0]) / v.z; v.my = uy - (anker[1] - H / 2) / v.z - (m1[1] - m0[1]) / v.z;
      begrenzen(); male(); zeigerNeu();
      return;
    }
    finger.set(e.pointerId, neu);
  });
  const hoch = (e) => {
    if (!finger.delete(e.pointerId) || !geste) return;
    if (finger.size) return;
    const g = geste; geste = null;
    if (g.zug?.los) { zugEnde(); return; }
    if (e.type === "pointerup" && g.weg < 7 && performance.now() - g.t < 500) tipp(g.start);
  };
  flaeche.addEventListener("pointerup", hoch); flaeche.addEventListener("pointercancel", hoch);
  flaeche.addEventListener("wheel", (e) => {
    e.preventDefault(); const p = mitKreuz() ? [B / 2, H / 2] : ort(e), ux = v.mx + (p[0] - B / 2) / v.z, uy = v.my + (p[1] - H / 2) / v.z;
    v.z = klemme(v.z * Math.exp(-e.deltaY * 0.0016), v.einp * 0.9, Math.max(6, v.einp * 4));
    v.mx = ux - (p[0] - B / 2) / v.z; v.my = uy - (p[1] - H / 2) / v.z; begrenzen(); male(); zeigerNeu();
  }, { passive: false });

  function tipp([sx, sy]) {
    const jetzt = performance.now(), doppelt = jetzt - letzterTipp < 320; letzterTipp = jetzt;
    const u = v.mx + (sx - B / 2) / v.z, w = v.my + (sy - H / 2) / v.z;
    if (mitKreuz()) { fahre(u, w, doppelt ? Math.min(v.z * 2.5, 3) : v.z); return; }      // Tippen holt die Stelle unter das Fadenkreuz
    if (!bereit || !arbeit.szene || frisch) return;
    const t = treffer(sx, sy);
    if (t?.punkt !== undefined) { punktAnpassen(t); return; }
    if (!t && doppelt) { fahre(u, w, v.z > v.einp * 1.8 ? v.einp : v.einp * 2.8); return; }
    waehle(t ? { art: t.art, i: t.i } : null);
  }
  const koerperBei = ([sx, sy]) => {
    const l = arbeit.p.koerper.map((k, i) => i).filter((i) => !arbeit.p.koerper[i].aus && arbeit.kbild[i]?.flaechen.some((f) => imVieleck([sx, sy], f.punkte.map(zuS))));
    return l.sort((a, b) => arbeit.kbild[a].abstand - arbeit.kbild[b].abstand)[0];
  };
  /** Was liegt unter dem Finger? Punkte der Auswahl, Schilder, Linien, Objekte, Wände. */
  function treffer(sx, sy) {
    const { p, erg, wandbild } = arbeit, q = [sx, sy];
    if (wahl?.art === "m" || (wahl?.art === "w" && !p.waende[wahl.i]?.auto)) {
      const pts = (wahl.art === "m" ? p.messungen[wahl.i] : p.waende[wahl.i]).punkte.map(zuS);
      const d = pts.map((a) => Math.hypot(a[0] - sx, a[1] - sy)), j = d.indexOf(Math.min(...d));
      if (d[j] < TIPP_RADIUS) return { ...wahl, punkt: j };
    }
    for (const s of [...schilder].reverse()) if (sx >= s.r[0] - 6 && sx <= s.r[2] + 6 && sy >= s.r[1] - 6 && sy <= s.r[3] + 6) return { art: s.art, i: s.i };
    let best = null, bd = TIPP_RADIUS;
    p.messungen.forEach((m, i) => {
      if (m.aus) return;
      const pts = m.punkte.map(zuS), strecken = pts.map((a) => [a, a]);
      if (pts.length === 2) strecken.push([pts[0], pts[1]]);
      for (const l of erg[i]?.linien || []) strecken.push([zuS([l[0], l[1]]), zuS([l[2], l[3]])]);
      for (const [a, b] of strecken) { const d = abstandStrecke(q, a, b); if (d < bd) { bd = d; best = { art: "m", i }; } }
    });
    if (best && bd < 14) return best;
    const k = koerperBei(q); if (k !== undefined) return { art: "k", i: k };
    if (best) return best;
    p.waende.forEach((w, i) => { const s = wandbild[i]?.strecke; if (!w.aus && s) { const d = abstandStrecke(q, zuS(s[0]), zuS(s[1])); if (d < bd) { bd = d; best = { art: "w", i }; } } });
    return best;
  }

  // ---------------------------------------------------------------- Objekte ziehen
  const zugKern = neuester(async (i, roh) => {
    const r = await kern.ruf("zug", { p: roh });
    if (!r || !lebt || !arbeit.p.koerper[i]) return;
    arbeit.p.koerper[i] = r.objekt; arbeit.kbild[i] = r.bild;
    if (r.kontakt.join() !== kontakt.join()) { if (r.kontakt.length) summen(8); kontakt = r.kontakt; }
    male();
  });
  function ziehen([sx, sy]) {
    const g = geste.zug;
    if (!g.los) { g.los = true; verlauf.merke(); g.bereit = kern.ruf("zug_start", { zustand: zustand(), i: g.i, p: vonS(...geste.start) }); }
    zugKern(g.i, vonS(sx, sy));
  }
  function zugEnde() { setTimeout(() => { sichern(false); panelNeu(); }, 60); }

  // ---------------------------------------------------------------- Werkzeuge
  function beginne(art, mehr = {}) {
    if (!mehr.danach) meldungenWeg();
    if (!arbeit.szene) { meldung("Ohne erkanntes Board kann nicht gemessen werden. Bitte ein neues Foto aufnehmen.", "schlecht"); return; }
    const W = WERKZEUGE[art], p = arbeit.p;
    if ((art === "wand" || art === "wandabstand") && mehr.wand === undefined) {
      const letzte = p.waende.length - 1;
      if (letzte < 0) { meldung("Zuerst die Wand festlegen: zwei Punkte, wo sie auf den Boden trifft.", "info", 5); beginne("wanddef", { danach: art }); return; }
      mehr.wand = letzte;
    }
    wahl = null; kontakt = []; frisch = null; anpassen = null; zeiger = null;
    wz = { art, offen: [], oben: false, ...mehr, name: W.name };
    panelNeu(); male(); zeigerNeu();
  }
  function beende() { meldungenWeg(); wz = null; anpassen = null; zeiger = null; begrenzen(); panelNeu(); male(); }

  async function setzen() {
    if (!wz || wz.rechnet) return;
    const w = wz, W = WERKZEUGE[w.art], [bw, bh] = arbeit.groesse;
    let p = kreuz();
    if (sp.einstellungen.fang) {                    // frisch fragen: das Bild kann sich gerade noch bewegt haben
      try { const r = await kern.ruf("zeiger", { x: p[0], y: p[1], radius: klemme(FANG_RADIUS / v.z, 4, 60), fang: true }); if (r.fang) p = r.fang.punkt; } catch { /* ohne Fang weiter */ }
      if (wz !== w) return;
    }
    p = [klemme(p[0], 0, bw - 1), klemme(p[1], 0, bh - 1)]; meldungenWeg();
    w.offen.push(p); summen(12);
    try {
      if (w.art === "moebel" && w.offen.length >= 2 && w.offen.length < 4) await kern.ruf("pruefe_teil", { punkte: w.offen, board_oben: w.oben });
      if (w.offen.length >= W.punkte) { w.rechnet = true; await abschliessen(w); return; }
    } catch (e) { w.offen.pop(); w.rechnet = false; meldung(e.message, "schlecht"); summen([30, 40, 30]); }
    if (wz === w) { zeiger = null; panelNeu(); male(); zeigerNeu(); }
  }

  async function abschliessen(w) {
    const p = arbeit.p;
    if (w.art === "wanddef") {
      try { await kern.ruf("pruefe_wand", { punkte: w.offen }); } catch (e) { w.offen = [w.offen[0]]; throw e.message ? Object.assign(e, { behalten: true }) : e; }
      verlauf.merke();
      const nr = 1 + Math.max(0, ...p.waende.map((a) => +(/^Wand (\d+)$/.exec(a.name)?.[1] || 0)));
      p.waende.push({ name: `Wand ${nr}`, punkte: w.offen });
      arbeit.wandbild = await kern.ruf("wand_linien", { waende: p.waende });
      sichern(false); wz = null;
      meldung(`Wand ${nr} ist festgelegt.`, "gut", 3);
      if (w.danach) beginne(w.danach, { wand: p.waende.length - 1 }); else { waehle({ art: "w", i: p.waende.length - 1 }); }
      return;
    }
    const m = { art: w.art, punkte: w.offen, wand: w.wand ?? null, notiz: "", mid: Math.random().toString(36).slice(2, 12) };
    if (w.oben) m.board_oben = true;
    const [r] = await kern.ruf("berechne", { messungen: [m], waende: p.waende });
    if (wz !== w) return;
    if (!r.erg) throw new Error(r.fehler);
    verlauf.merke();
    p.messungen.push(m); arbeit.erg.push(r);
    sichern(false);
    wz = null; zeiger = null; begrenzen();
    frisch = p.messungen.length - 1; wahl = { art: "m", i: frisch };
    panelNeu(); male(); zeige(m.punkte);
  }

  // ---------------------------------------------------------------- Auswahl, Punkte anpassen
  function waehle(w) { if (w) meldungenWeg(); wahl = w; kontakt = []; frisch = null; panelNeu(); male(); }
  function punktAnpassen(t) {
    const ziel = t.art === "m" ? arbeit.p.messungen[t.i] : arbeit.p.waende[t.i], [u, w] = rohZuAnzeige(ziel.punkte[t.punkt], arbeit.groesse, arbeit.ori);
    anpassen = { art: t.art, i: t.i, j: t.punkt, alt: JSON.stringify(ziel.punkte), davor: JSON.stringify({ waende: arbeit.p.waende, messungen: arbeit.p.messungen, koerper: arbeit.p.koerper }) };
    zeiger = null; panelNeu();
    fahre(u + 0.5, w + 0.5, Math.max(v.z, v.einp * 2.5));
  }
  async function anpassenRechnen(p, genau = false) {
    const a = anpassen, pr = arbeit.p;
    if (!a) return;
    const ziel = a.art === "m" ? pr.messungen[a.i] : pr.waende[a.i];
    ziel.punkte[a.j] = p;
    const betroffen = a.art === "m" ? [a.i] : pr.messungen.map((m, i) => i).filter((i) => pr.messungen[i].wand === a.i);
    const r = await kern.ruf("berechne", { messungen: betroffen.map((i) => pr.messungen[i]), waende: pr.waende, genau });
    betroffen.forEach((i, n) => { arbeit.erg[i] = r[n]; });
    if (a.art === "w") arbeit.wandbild = await kern.ruf("wand_linien", { waende: pr.waende });
    const feldW = panel.querySelector("[data-live]");
    if (feldW && a.art === "m") feldW.textContent = r[0].erg ? "≈ " + kurzwert(ziel.art, r[0].erg) : "Hier nicht messbar";
  }
  async function anpassenEnde(ok) {
    const a = anpassen, pr = arbeit.p; if (!a) return;
    const ziel = a.art === "m" ? pr.messungen[a.i] : pr.waende[a.i], alt = JSON.parse(a.alt);
    if (ok && a.art === "m" && !arbeit.erg[a.i]?.erg) { meldung(arbeit.erg[a.i]?.fehler || "Hier nicht messbar.", "schlecht"); return; }
    if (ok && a.art === "w") { try { await kern.ruf("pruefe_wand", { punkte: ziel.punkte }); } catch (e) { meldung(e.message, "schlecht"); return; } }
    if (ok) { verlauf.vor.push(a.davor); verlauf.nach = []; } else ziel.punkte = alt;
    anpassen = null; zeiger = null;
    if (a.art === "m") arbeit.erg[a.i] = (await kern.ruf("berechne", { messungen: [ziel], waende: pr.waende }))[0]; else await rechneAlles();
    sichern(false); begrenzen(); panelNeu(); male();
  }

  // ---------------------------------------------------------------- Löschen, Ausblenden, Rückgängig
  async function loesche(w) {
    const p = arbeit.p;
    if (w.art === "w") {
      if (p.waende[w.i].auto) { meldung(`Diese Wand kommt von ${p.waende[w.i].name}, das im Foto hängt. Mit dem Auge kannst du sie ausblenden.`, "info"); return; }
      const n = p.messungen.filter((m) => m.wand === w.i).length;
      if (n && !(await frage({ titel: "Wand löschen?", text: n === 1 ? "Die Messung an dieser Wand wird auch gelöscht." : `Die ${n} Messungen an dieser Wand werden auch gelöscht.`, ja: "Löschen", gefahr: true }))) return;
      verlauf.merke();
      arbeit.erg = arbeit.erg.filter((_, i) => p.messungen[i].wand !== w.i);
      p.messungen = p.messungen.filter((m) => m.wand !== w.i);
      p.messungen.forEach((m) => { if (m.wand !== null && m.wand > w.i) m.wand--; });
      p.waende.splice(w.i, 1); arbeit.wandbild.splice(w.i, 1);
    } else if (w.art === "m") { verlauf.merke(); p.messungen.splice(w.i, 1); arbeit.erg.splice(w.i, 1); } else { verlauf.merke(); p.koerper.splice(w.i, 1); arbeit.kbild.splice(w.i, 1); }
    sichern(false); waehle(null);
  }
  function auge(w) {
    const o = w.art === "m" ? arbeit.p.messungen[w.i] : w.art === "k" ? arbeit.p.koerper[w.i] : arbeit.p.waende[w.i];
    if (o.aus) delete o.aus; else o.aus = true;
    sichern(false); male();
    return !!o.aus;
  }
  async function undo(richtung) {
    if (wz?.offen.length && richtung === "zurueck") { wz.offen.pop(); zeiger = null; panelNeu(); male(); zeigerNeu(); return; }
    if (mitKreuz()) return;
    if (await verlauf[richtung]()) { waehle(null); summen(8); }
  }

  // ---------------------------------------------------------------- Unterer Bereich
  function kopfNeu() {
    knUndo.disabled = !(verlauf.vor.length || wz?.offen.length) || !!anpassen;
    knRedo.classList.toggle("verborgen", !verlauf.nach.length || mitKreuz());
    knFertig.disabled = mitKreuz() || !bereit || !(arbeit.p?.messungen.length || arbeit.p?.koerper.length);
    const n = arbeit.p ? arbeit.p.messungen.length + arbeit.p.koerper.length : 0;
    knListe.querySelector(".zahl")?.remove(); if (n) knListe.append(h("i.zahl", { stil: "font-style:normal" }, n));
    const s = arbeit.szene;
    fuelle(knCheck, h("i.punkt." + (s ? s.stufe : "schlecht")), icon("board"), s ? String(s.n_boards) : "fehlt");
    knCheck.classList.toggle("verborgen", !bereit);
  }
  function panelNeu() {
    if (!lebt) return;
    kopfNeu();
    hinweis.classList.toggle("verborgen", !wz);
    requestAnimationFrame(() => document.documentElement.style.setProperty("--meldung-ab", lebt && wz ? `${hinweis.offsetHeight + 78}px` : "64px"));
    if (!bereit) { fuelle(panel, h("div.werkzeuge", { stil: "opacity:.35" }, leisteKnoepfe())); return; }
    if (!arbeit.szene) { fuelle(panel, h("div.warnzeile", icon("warnung"), h("span", h("b", "Kein Board gefunden. "), "Ohne Board gibt es keinen Maßstab.")), knopf("Neues Foto aufnehmen", () => gehe("kamera", {}, { ersetzen: true }), "haupt breit", "kamera")); }
    else if (wz) werkzeugPanel();
    else if (anpassen) anpassenPanel();
    else if (wahl?.art === "m" && arbeit.p.messungen[wahl.i]) messKarte(wahl.i);
    else if (wahl?.art === "k" && arbeit.p.koerper[wahl.i]) fuelle(panel, objektKarte(objektGriff, wahl.i));
    else if (wahl?.art === "w" && arbeit.p.waende[wahl.i]) wandKarte(wahl.i);
    else fuelle(panel, h("div.werkzeuge", leisteKnoepfe()));
    messen();
  }
  function leisteKnoepfe() {
    const k = (s, t, f) => h("button", { onclick: f, disabled: !bereit }, icon(s), t);
    return [...["moebel", "boden", "hoehe"].map((a) => k(WERKZEUGE[a].symbol, WERKZEUGE[a].name, () => beginne(a))), k("objekt", "Objekt", neuesObjekt), k("mehr", "Mehr", mehrZeigen)];
  }
  function werkzeugPanel() {
    const W = WERKZEUGE[wz.art], n = Math.min(wz.offen.length, W.punkte - 1);
    fuelle(hinweis, skizze(W.skizze, n), h("span", h("small.leise", { stil: "display:block;font-weight:500" }, `${W.name} ${W.punkte > 1 ? `· Punkt ${n + 1} von ${W.punkte}` : ""}`), W.schritte[n]));
    const magnet = ik(sp.einstellungen.fang ? "magnet" : "magnet_aus", "Magnetischer Fang", async () => {
      await sp.merke({ fang: !sp.einstellungen.fang }); zeiger = null; meldung(sp.einstellungen.fang ? "Fang an: springt auf Ecken und Kanten." : "Fang aus: der Punkt sitzt genau im Kreuz.", "info", 2.5); panelNeu(); male(); zeigerNeu();
    }, sp.einstellungen.fang ? "an" : "flaeche");
    const zusatz = wz.art === "moebel" && !wz.offen.length
      ? pillen(BOARD_LAGE, wz.oben ? "oben" : "unten", (i) => { wz.oben = i === "oben"; zeigerNeu(); })
      : (wz.art === "wand" || wz.art === "wandabstand") && !wz.offen.length && arbeit.p.waende.length > 1
        ? pillen(arbeit.p.waende.map((w, i) => ({ id: i, text: w.name })), wz.wand, (i) => { wz.wand = i; zeigerNeu(); }) : null;
    fuelle(panel, zusatz, h("div.setzen", h("div.seite", rund("kreuz", "Abbrechen", beende, "schlecht")),
      h("button.gross-rund", { "aria-label": "Punkt setzen", onclick: setzen }, icon("plus")), h("div.seite.rechts", magnet)));
    messen();
  }
  function anpassenPanel() {
    fuelle(panel, h("p.klein.leise", { stil: "text-align:center;padding:2px 0 4px", "data-live": "" }, "Foto verschieben, bis das Kreuz auf dem Punkt sitzt"),
      h("div.setzen", h("div.seite", rund("kreuz", "Verwerfen", () => anpassenEnde(false), "schlecht")), h("b", `Punkt ${anpassen.j + 1}`), h("div.seite.rechts", rund("haken", "Übernehmen", () => anpassenEnde(true), "gut"))));
    messen();
  }
  const kartenKopf = (titel, w, mehr) => h("div.wk-kopf", h("span.titel", titel), mehr, ik(objektVon(w).aus ? "auge_zu" : "auge", "Ein- und ausblenden", () => { auge(w); panelNeu(); }), ik("muell", "Löschen", () => loesche(w), "gefahr"), ik("kreuz", "Schließen", () => waehle(null)));
  const objektVon = (w) => (w.art === "m" ? arbeit.p.messungen : w.art === "k" ? arbeit.p.koerper : arbeit.p.waende)[w.i];
  const wert = (name, zahlwert, u, cm) => h("div.wert", h("small", name), h("b", zahl(zahlwert), h("i", " mm")), h("div", h("em", pm(u) || cm || "")));

  function messKarte(i) {
    const m = arbeit.p.messungen[i], r = arbeit.erg[i] || {}, e = r.erg, neu = frisch === i;
    const titel = [h("i.nr", i + 1), ART_NAME[m.art] + (m.wand !== null && m.wand !== undefined && arbeit.p.waende[m.wand] ? ` (${arbeit.p.waende[m.wand].name})` : "")];
    let werte;
    if (!e) werte = h("div.warnzeile", icon("warnung"), h("span", r.fehler || "Nicht berechenbar."));
    else if (e.masse) { const u = e.unsicher_masse || {}; werte = h("div.werte", wert("Breite", e.masse.breite, u.breite), wert("Tiefe", e.masse.tiefe, u.tiefe), wert("Höhe", e.masse.hoehe, u.hoehe)); }
    else werte = h("div.werte", wert("Länge", e.laenge, e.unsicher), m.art === "wand" && wert("Waagerecht", e.horizontal, null, " "), m.art === "wand" && wert("Senkrecht", e.vertikal, null, " "));
    const quelle = e?.hoehe_hand ? `Höhe vom Zollstock${e.hoehe_foto ? `, im Foto ${zahl(e.hoehe_foto)} mm` : ""}.` : e?.hoehe_ebenen ? `Höhe aus dem Abstand der beiden Boards${e.hoehe_foto ? `, aus dem Fußpunkt ${zahl(e.hoehe_foto)} mm` : ""}.` : null;
    fuelle(panel, h("div.wertkarte", neu ? h("div.wk-kopf", h("span.titel", titel)) : kartenKopf(titel, { art: "m", i }), werte,
      (e?.hinweise || []).map((t) => h("div.warnzeile", icon("warnung"), h("span", t))), quelle && h("p.klein.leise", { stil: "padding:0 2px 8px" }, quelle),
      m.art === "moebel" && !e?.hoehe_ebenen && h("div", { stil: "padding:2px 0 10px" }, pillen(BOARD_LAGE, m.board_oben ? "oben" : "unten", (l) => boardLage(i, l === "oben"))),
      neu ? h("div", { stil: "display:flex;justify-content:space-around;padding:4px 0 2px" }, rund("kreuz", "Verwerfen", () => { arbeit.p.messungen.splice(i, 1); arbeit.erg.splice(i, 1); verlauf.vor.pop(); sichern(false); waehle(null); }, "schlecht"), rund("haken", "Übernehmen", () => { summen(12); waehle(null); }, "gut"))
        : h("div.knopfreihe", { stil: "padding-top:0" }, knopf("Punkte anpassen", () => punktAnpassen({ art: "m", i, punkt: 0 }), "kompakt", "ziel"),
          m.art === "moebel" && knopf("Höhe eingeben", () => hoeheEingeben(i), "kompakt", "bleistift"), e?.masse && knopf("Als Objekt", () => alsObjekt(i), "kompakt", "objekt"))));
    messen();
  }
  function wandKarte(i) {
    const w = arbeit.p.waende[i];
    fuelle(panel, h("div.wertkarte", kartenKopf(w.name, { art: "w", i }), h("div.knopfreihe", { stil: "padding-top:0" },
      knopf("Strecke", () => beginne("wand", { wand: i }), "kompakt", "wand_strecke"), knopf("Abstand", () => beginne("wandabstand", { wand: i }), "kompakt", "wandabstand"),
      !w.auto && knopf("Anpassen", () => punktAnpassen({ art: "w", i, punkt: 0 }), "kompakt", "ziel"))));
    messen();
  }

  /** Board-Lage nachträglich ändern: die Punkte bleiben, nur die Rechnung ändert sich. */
  async function boardLage(i, oben) {
    const m = arbeit.p.messungen[i];
    if (!!m.board_oben === oben) return;
    if (frisch !== i) verlauf.merke();
    if (oben) m.board_oben = true; else delete m.board_oben;
    arbeit.erg[i] = (await kern.ruf("berechne", { messungen: [m], waende: arbeit.p.waende }))[0];
    sichern(false); panelNeu(); male();
  }
  function hoeheEingeben(i) {
    const m = arbeit.p.messungen[i];
    const f = h("input.textfeld", { type: "text", inputMode: "decimal", placeholder: "z. B. 450", value: m.hoehe_hand ? zahl(m.hoehe_hand, m.hoehe_hand % 1 ? 1 : 0) : "", "aria-label": "Höhe in Millimetern" });
    const ab = async () => {
      const t = f.value.trim(), n = t === "" ? null : liesZahl(t);
      if (t !== "" && (n === null || n < 20 || n > 4000)) { meldung("Bitte die Höhe in Millimetern eingeben, zwischen 20 und 4000.", "mittel"); return; }
      b.schliessen(); meldungenWeg();
      verlauf.merke();
      if (n === null) delete m.hoehe_hand; else m.hoehe_hand = n;
      arbeit.erg[i] = (await kern.ruf("berechne", { messungen: [m], waende: arbeit.p.waende }))[0];
      sichern(false); panelNeu(); male();
    };
    f.addEventListener("keydown", (e) => e.key === "Enter" && ab());
    const b = blatt("Gemessene Höhe", [h("p.klein.leise", { stil: "margin-bottom:12px" }, "Mit dem Zollstock gemessen, in mm. Breite und Tiefe werden damit genauer. Leer lassen = Höhe aus dem Foto."), f, h("div", { stil: "height:12px" }), knopf("Übernehmen", ab, "gut breit")]);
    setTimeout(() => f.focus(), 60);
  }

  // ---------------------------------------------------------------- Objekte
  async function neuesObjekt(daten) {
    if (!arbeit.szene) return;
    const roh = vonS(B / 2, H * 0.6);
    verlauf.merke();
    try {
      const r = await kern.ruf("objekt_neu", { zustand: zustand(), daten: daten?.b ? daten : null, bei: roh });
      arbeit.p.koerper.push(r.objekt); await rechneKoerper();
      sichern(false); kartenTab = daten?.b ? "lage" : "masse";
      waehle({ art: "k", i: arbeit.p.koerper.length - 1 }); kontakt = r.kontakt; male();
      if (!sp.einstellungen.kennt_ziehen) { meldung("Mit dem Finger verschieben. Daneben ziehen bewegt das Foto.", "info", 5); sp.merke({ kennt_ziehen: true }); }
    } catch (e) { verlauf.vor.pop(); meldung(e.message, "schlecht"); }
  }
  async function alsObjekt(i) {
    const m = arbeit.p.messungen[i];
    m.mid ||= Math.random().toString(36).slice(2, 12);
    const k = await kern.ruf("objekt_aus_messung", { messung: m, name: `Möbel ${i + 1}` });
    neuesObjekt({ ...k, farbe: k.farbe });
  }
  const aendernKern = neuester(async (i, werte) => {
    try {
      const r = await kern.ruf("objekt_aendern", { zustand: zustand(), i, werte });
      arbeit.p.koerper[i] = r.objekt; kontakt = r.kontakt;
      arbeit.kbild[i] = (await kern.ruf("koerper_bild", { koerper: [r.objekt] }))[0];
      objektGriff.neuWerte?.(r.objekt);
    } catch (e) { meldung(e.message, "schlecht"); }
    sichern(false); male();
  });
  const objektGriff = {
    get tab() { return kartenTab; }, set tab(t) { kartenTab = t; },
    objekt: (i) => arbeit.p.koerper[i], merke: () => { verlauf.merke(); kopfNeu(); }, aendern: aendernKern, neu: () => panelNeu(), groesse: () => messen(),
    async tun(name, i, werte = {}) {
      verlauf.merke();
      try {
        const r = await kern.ruf(name, { zustand: zustand(), i, ...werte });
        arbeit.p.koerper[i] = r.objekt; kontakt = r.kontakt || []; await rechneKoerper(); sichern(false);
        if (r.auf) meldung(`Steht jetzt auf ${r.auf}, ${zahl(r.objekt.z)} mm über dem Boden.`, "gut", 3);
        objektGriff.neuWerte?.(r.objekt); kopfNeu(); male();
      } catch (e) { verlauf.vor.pop(); meldung(e.message, "mittel"); }
    },
    schritt(i, dx, dy) { return this.tun("objekt_schritt", i, { dx, dy, ori: arbeit.ori }); },
    kopf: (titel, i) => kartenKopf(titel, { art: "k", i }),
  };

  // ---------------------------------------------------------------- Blätter: Mehr, Liste, Foto-Check
  function mehrZeigen() {
    const b = blatt("Mehr", [
      ...["wanddef", "wand", "wandabstand"].map((a) => zeile({ symbol: WERKZEUGE[a].symbol, titel: WERKZEUGE[a].name, pfeil: true, onclick: () => { b.schliessen(); beginne(a); } })),
      schalterZeile({ symbol: "magnet", titel: "Magnetischer Fang", text: "Punkte springen auf Ecken und Kanten", an: sp.einstellungen.fang, wenn: (an) => sp.merke({ fang: an }) }),
      schalterZeile({ symbol: "stoss", titel: "Objekte stoßen an", text: "An gemessene Möbel, Wände und andere Objekte", an: sp.einstellungen.kollision, wenn: (an) => { sp.merke({ kollision: an }); kontakt = []; male(); } }),
      schalterZeile({ symbol: "ebenen", titel: "Ein Board oben, eins unten", text: "Die Möbelhöhe kommt dann aus dem Abstand der Boards", an: arbeit.p.ebenen_parallel, wenn: async (an) => { b.schliessen(); await sp.merke({ ebenen_parallel: an }); await neuRechnen({ ebenen_parallel: an }); if (an && !arbeit.szene?.ebenen_hoehe) meldung("In diesem Foto liegt kein zweites Board in anderer Höhe.", "mittel"); } }),
    ]);
  }
  function listeZeigen() {
    const inhalt = () => {
      const p = arbeit.p;
      const teil = (titel, liste, art, zeig) => liste.length ? [h("div.abschnitt", titel), h("div.karte", liste.map((o, i) => {
        const a = ik(o.aus ? "auge_zu" : "auge", "Ein- und ausblenden", (ev) => { ev.stopPropagation(); auge({ art, i }); b.inhalt(inhalt()); });
        if (o.aus) a.style.color = "var(--text-3)";
        const z = h("div.zeile", h("button", { stil: "flex:1;min-width:0;text-align:left;min-height:40px" + (o.aus ? ";opacity:.45" : ""), onclick: () => { b.schliessen(); waehle({ art, i }); zeige(zeigePunkte({ art, i })); } }, h("div.mitte", ...zeig(o, i))), a);
        return z;
      }))] : [];
      const leer = !p.messungen.length && !p.koerper.length && !p.waende.length;
      return [leer && h("div.leer", icon("liste"), "Noch nichts gemessen."),
        teil("Maße", p.messungen, "m", (m, i) => { const e = arbeit.erg[i]?.erg; return [h("b", h("i.nr", i + 1), `${kurzwert(m.art, e)}${e?.masse ? " mm" : ""}`), h("small", ART_NAME[m.art] + (e && !e.masse && e.unsicher !== null ? ` · ${pm(e.unsicher)} mm` : ""))]; }),
        teil("Objekte", p.koerper, "k", (k) => [h("b", k.name), h("small", `${zahl(k.b)} × ${zahl(k.t)} × ${zahl(k.h)} mm${k.z > 0 ? ` · ${zahl(k.z)} mm über Boden` : ""}`)]),
        teil("Wände", p.waende, "w", (w) => [h("b", w.name)]),
        p.messungen.length > 0 && h("p.klein.leise", { stil: "margin:18px 4px 4px" }, GENAUIGKEIT),
        !leer && h("div", { stil: "margin-top:16px" }, knopf("Alles löschen", async () => {
          if (!(await frage({ titel: "Alles löschen?", text: "Alle Maße, Objekte und Wände in diesem Foto. Mit Rückgängig kommen sie zurück.", ja: "Löschen", gefahr: true }))) return;
          verlauf.merke(); Object.assign(p, { messungen: [], koerper: [], waende: p.waende.filter((w) => w.auto) }); await rechneAlles(); sichern(false); b.schliessen(); waehle(null);
        }, "rand schlecht breit kompakt", "muell"))];
    };
    const b = blatt("Übersicht", null);
    b.inhalt(inhalt());
  }
  async function checkZeigen() {
    const s = arbeit.szene, p = arbeit.p, jetzt = await auswertung();
    const anders = jetzt.feld_mm !== p.feld_mm || jetzt.kamera?.id !== p.kamera?.id || JSON.stringify(jetzt.kamera?.K) !== JSON.stringify(p.kamera?.K);
    const b = blatt("Foto-Check", [
      s && h("p.leise", { stil: "margin-bottom:6px" }, STUFE_TEXT[s.stufe] + "."),
      s ? h("div.karte", { stil: "background:var(--flaeche-2)" }, checkListe(s)) : h("p.leise", arbeit.grund),
      h("div.abschnitt", "Gerechnet mit"),
      h("div.karte", { stil: "background:var(--flaeche-2)" }, zeile({ symbol: "kalibrieren", titel: p.kamera?.name || "Geschätzte Kamera", text: p.kamera ? "Kalibrierung" : "Höhen sind dadurch ungenauer" }), zeile({ symbol: "board", titel: `Feldgröße ${zahl(p.feld_mm, 1)} mm` })),
      anders && h("div", { stil: "margin-top:14px" }, h("p.klein.leise", { stil: "margin-bottom:10px" }, `Aktuell eingestellt: ${jetzt.kamera?.name || "keine Kalibrierung"}, Feld ${zahl(jetzt.feld_mm, 1)} mm.`), knopf("Damit neu rechnen", async () => { b.schliessen(); await neuRechnen({ feld_mm: jetzt.feld_mm, kamera: jetzt.kamera }); meldung("Alle Maße sind neu berechnet.", "gut"); }, "haupt breit")),
    ]);
  }
  async function neuRechnen(o) {
    const w = warten("Wird neu berechnet"); feld.append(w); bereit = false; waehle(null);
    try { await neuAuswerten(o); } catch (e) { meldung(e.message, "schlecht"); } finally { w.remove(); bereit = true; panelNeu(); male(); }
  }
  async function fertig() { await sichern(); gehe("ergebnis", { id }); }

  // ---------------------------------------------------------------- Start
  const beob = new ResizeObserver(() => messen()); beob.observe(feld);
  verlauf.neu(id);
  panelNeu();
  return {
    el,
    async nach() {
      const w = warten("Foto wird ausgewertet"); feld.append(w);
      try {
        await oeffne(id, () => { if (lebt) { B = H = 0; v.mx = 0; messen(); einpassen(); } });
      } catch (e) { w.remove(); if (lebt) { meldung(e.message || "Das Foto kann nicht geöffnet werden.", "schlecht"); if (e.art === "weg") zurueck(); else fuelle(panel, knopf("Noch einmal versuchen", () => gehe("editor", { id }, { ersetzen: true }), "haupt breit")); } return; }
      w.remove();
      if (!lebt) return;
      bereit = true; panelNeu(); male();
    },
    zurueck() {
      if (wz) { if (wz.offen.length) undo("zurueck"); else beende(); return true; }
      if (anpassen) { anpassenEnde(false); return true; }
      if (wahl) { waehle(null); return true; }
      return false;
    },
    ende() { lebt = false; beob.disconnect(); document.documentElement.style.removeProperty("--meldung-ab"); if (anpassen) { const z = anpassen.art === "m" ? arbeit.p.messungen[anpassen.i] : arbeit.p.waende[anpassen.i]; z.punkte = JSON.parse(anpassen.alt); } sichern(); },
    test: { zuS, vonS, v, fahre, beginne, setzen, waehle, kreuz, zustand: () => ({ wz, wahl, anpassen, zeiger, frisch, kontakt, bereit }), male },
  };
}
