// Umrechnung Roh-Bild (Sensor) <-> Anzeige (aufrecht). Muss zu roh_zu_anzeige/anzeige_zu_roh in messkern.py passen.
export const anzeigeGroesse = ([w, h], ori) => (ori === 6 || ori === 8 ? [h, w] : [w, h]);
export function rohZuAnzeige([x, y], [w, h], ori) {
  if (ori === 3) return [w - 1 - x, h - 1 - y];
  if (ori === 6) return [h - 1 - y, x];
  if (ori === 8) return [y, w - 1 - x];
  return [x, y];
}
export function anzeigeZuRoh([x, y], [w, h], ori) {
  if (ori === 3) return [w - 1 - x, h - 1 - y];
  if (ori === 6) return [y, h - 1 - x];
  if (ori === 8) return [w - 1 - y, x];
  return [x, y];
}
export function abstandStrecke([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}
export function imVieleck([x, y], poly) {
  let drin = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) drin = !drin;
  }
  return drin;
}
export const klemme = (v, a, b) => Math.min(b, Math.max(a, v));
