// Kleine Skizzen: zeigen, welcher Punkt als Nächstes dran ist (statt langer Erklärungen).
const NS = "http://www.w3.org/2000/svg";
const L = (x1, y1, x2, y2, k = "") => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${k}/>`;
const GRAU = 'stroke="#7c7c86" stroke-width="1.6"', STRICH = 'stroke="#5c5c66" stroke-width="1.4" stroke-dasharray="3 3"';
const boden = L(4, 52, 70, 52, STRICH);

const FORM = {
  // vorderste Ecke unten (1), darüber (2), nächste obere (3), andere obere (4)
  moebel: { p: [[30, 51], [30, 24], [64, 16], [9, 14]], k: `${L(30, 51, 64, 42, GRAU)}${L(64, 42, 64, 16, GRAU)}${L(9, 14, 9, 38, GRAU)}${L(9, 38, 30, 51, GRAU)}${L(9, 14, 43, 7, GRAU)}${L(43, 7, 64, 16, GRAU)}`, v: [[0, 1], [1, 2], [1, 3]] },
  boden: { p: [[12, 44], [62, 34]], k: `<path d="M4 50 26 20h44L56 50z" ${STRICH} fill="none"/>`, v: [[0, 1]] },
  hoehe: { p: [[37, 48], [37, 9]], k: `<rect x="22" y="9" width="30" height="39" ${GRAU} fill="none"/>${boden.replaceAll("52", "48")}`, v: [[0, 1]] },
  wanddef: { p: [[12, 42], [62, 42]], k: `<path d="M8 6h58v36H8z" ${GRAU} fill="none"/><path d="M8 42 2 53h70l-6-11" ${STRICH} fill="none"/>`, v: [[0, 1]] },
  wand: { p: [[20, 30], [54, 16]], k: `<path d="M8 6h58v36H8z" ${GRAU} fill="none"/><path d="M8 42 2 53h70l-6-11" ${STRICH} fill="none"/>`, v: [[0, 1]] },
  wandabstand: { p: [[38, 48]], k: `<path d="M8 4h58v22H8z" ${GRAU} fill="none"/><path d="M8 26 2 53h70l-6-27" ${STRICH} fill="none"/>${L(38, 46, 38, 27, 'stroke="#fff" stroke-width="2" stroke-dasharray="3 3"')}`, v: [] },
};
export function skizze(name, schritt) {
  const f = FORM[name], s = document.createElementNS(NS, "svg");
  if (!f) return null;
  s.setAttribute("viewBox", "0 0 74 56"); s.setAttribute("class", "skizze"); s.setAttribute("aria-hidden", "true");
  let t = f.k;
  for (const [a, b] of f.v) if (b < schritt) t += L(...f.p[a], ...f.p[b], 'stroke="#fff" stroke-width="2.6"');
    else if (b === schritt) t += L(...f.p[a], ...f.p[b], 'stroke="#fff" stroke-width="2" stroke-dasharray="3 3"');
  f.p.forEach(([x, y], i) => {
    if (i < schritt) t += `<circle cx="${x}" cy="${y}" r="3.6" fill="#fff"/>`;
    else if (i === schritt) t += `<circle cx="${x}" cy="${y}" r="7" fill="#fff"><animate attributeName="r" values="6;8;6" dur="1.4s" repeatCount="indefinite"/></circle><text x="${x}" y="${y + 3.4}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0b0b0d" font-family="system-ui">${i + 1}</text>`;
    else t += `<circle cx="${x}" cy="${y}" r="3" fill="#0b0b0d" stroke="#8a8a94" stroke-width="1.5"/>`;
  });
  s.innerHTML = t;
  return s;
}
