// Kleiner PDF-Schreiber (eine Seite A4: Bild und Maßliste), ohne fremde Bibliothek.
const B = 595.28, H = 841.89, RAND = 42;
const winansi = (t) => [...String(t)].map((c) => { const k = c.codePointAt(0), s = { "€": 128, "„": 132, "“": 147, "”": 148, "–": 150, "’": 146, "…": 133 }[c]; return s || (k < 256 ? k : { "≈": 126, "≤": 60, "≥": 62, "−": 45 }[c] || 63); });
const text = (t) => winansi(t).map((k) => (k === 40 || k === 41 || k === 92 ? "\\" + String.fromCharCode(k) : k > 126 ? "\\" + k.toString(8).padStart(3, "0") : String.fromCharCode(k))).join("");
const n = (v) => (+v).toFixed(2);

/** jpeg: Uint8Array, groesse: [w, h], zeilen: [{links, unter, rechts, neben}] -> Blob */
export function pdfBauen({ titel, unter, jpeg, groesse, kopf, zeilen, fuss }) {
  const messe = document.createElement("canvas").getContext("2d");
  const breite = (t, g, fett) => { messe.font = `${fett ? "700 " : ""}${g}px Helvetica, Arial, sans-serif`; return messe.measureText(t).width; };
  const kuerze = (t, g, max, fett) => { if (breite(t, g, fett) <= max) return t; while (t.length > 1 && breite(t + "…", g, fett) > max) t = t.slice(0, -1); return t + "…"; };
  const umbrechen = (t, g, max) => { const z = [""]; for (const w of t.split(" ")) { const v = (z.at(-1) + " " + w).trim(); if (breite(v, g) > max && z.at(-1)) z.push(w); else z[z.length - 1] = v; } return z; };
  const seiten = [];
  let s = "", y = H - RAND;
  const T = (x, yy, t, g = 10, fett = false, grau = 0) => { s += `BT /${fett ? "F2" : "F1"} ${g} Tf ${grau} g ${n(x)} ${n(yy)} Td (${text(t)}) Tj ET\n`; };
  const strich = (yy, grau = 0.82) => { s += `${grau} G 0.7 w ${RAND} ${n(yy)} m ${n(B - RAND)} ${n(yy)} l S\n`; };
  T(RAND, y - 18, kuerze(titel, 20, B - 2 * RAND, true), 20, true); T(RAND, y - 34, unter, 10, false, 0.42);
  y -= 50;
  const mb = B - 2 * RAND, platz = Math.max(250, Math.min(430, H - 2 * RAND - 50 - 60 - zeilen.length * 30)), f = Math.min(mb / groesse[0], platz / groesse[1]), bw = groesse[0] * f, bh = groesse[1] * f;
  s += `q ${n(bw)} 0 0 ${n(bh)} ${n(RAND + (mb - bw) / 2)} ${n(y - bh)} cm /Bild Do Q\n`;
  y -= bh + 26;
  T(RAND, y, kopf[0], 9, true, 0.42); T(B - RAND - breite(kopf[1], 9, true), y, kopf[1], 9, true, 0.42);
  y -= 7; strich(y, 0.6);
  const fz = umbrechen(fuss, 8.5, B - 2 * RAND);
  const fusszeile = () => fz.forEach((t, i) => T(RAND, RAND - 6 + (fz.length - 1 - i) * 11, t, 8.5, false, 0.42));
  for (const z of zeilen) {
    const hinweise = (z.hinweise || []).flatMap((t) => umbrechen(t, 8.5, B - 2 * RAND - 20)), hoch = 30 + hinweise.length * 11;
    if (y - hoch < RAND + fz.length * 11 + 8) { fusszeile(); seiten.push(s); s = ""; y = H - RAND; }
    const re = breite(z.rechts, 11, true);
    T(RAND, y - 14, kuerze(z.links, 11, B - 2 * RAND - re - 20, true), 11, true); T(B - RAND - re, y - 14, z.rechts, 11, true);
    if (z.unter) T(RAND, y - 25, z.unter, 8.5, false, 0.42);
    if (z.neben) T(B - RAND - breite(z.neben, 8.5), y - 25, z.neben, 8.5, false, 0.42);
    hinweise.forEach((t, i) => T(RAND + 10, y - 36 - i * 11, t, 8.5, false, 0.3));
    y -= hoch; strich(y);
  }
  fusszeile(); seiten.push(s);

  // Datei zusammensetzen
  const enc = (t) => Uint8Array.from(t, (c) => c.charCodeAt(0) & 255), teile = [], orte = []; let laenge = 0;
  const dazu = (d) => { const u = typeof d === "string" ? enc(d) : d; teile.push(u); laenge += u.length; };
  const objekt = (nr, ...inhalt) => { orte[nr] = laenge; dazu(`${nr} 0 obj\n`); inhalt.forEach(dazu); dazu("\nendobj\n"); };
  dazu("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const erste = 6, seitenNr = seiten.map((_, i) => erste + i * 2);
  objekt(1, "<</Type/Catalog/Pages 2 0 R/Lang(de-DE)>>");
  objekt(2, `<</Type/Pages/Count ${seiten.length}/Kids[${seitenNr.map((k) => k + " 0 R").join(" ")}]>>`);
  objekt(3, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>");
  objekt(4, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>");
  objekt(5, `<</Type/XObject/Subtype/Image/Width ${groesse[0]}/Height ${groesse[1]}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`, jpeg, "\nendstream");
  seiten.forEach((t, i) => {
    objekt(seitenNr[i], `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${B} ${H}]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>/XObject<</Bild 5 0 R>>>>/Contents ${seitenNr[i] + 1} 0 R>>`);
    objekt(seitenNr[i] + 1, `<</Length ${enc(t).length}>>\nstream\n`, t, "\nendstream");
  });
  const info = erste + seiten.length * 2;
  objekt(info, `<</Title(${text(titel)})/Producer(ChArUco Messung)>>`);
  const start = laenge;
  dazu(`xref\n0 ${info + 1}\n0000000000 65535 f \n` + orte.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<</Size ${info + 1}/Root 1 0 R/Info ${info} 0 R>>\nstartxref\n${start}\n%%EOF`);
  return new Blob(teile, { type: "application/pdf" });
}
