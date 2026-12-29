// Alles bleibt auf dem Gerät: Browser-Datenbank (IndexedDB) mit Projekten, Fotos, Kameras und Einstellungen.
const NAME = "messapp", FASSUNG = 1;
let db = null;

function oeffnen() {
  return db ||= new Promise((gut, schlecht) => {
    const a = indexedDB.open(NAME, FASSUNG);
    a.onupgradeneeded = () => {
      const d = a.result;
      d.createObjectStore("projekte", { keyPath: "id" });
      d.createObjectStore("fotos");
      d.createObjectStore("kameras", { keyPath: "id" });
      d.createObjectStore("dinge");
    };
    a.onsuccess = () => gut(a.result);
    a.onerror = () => schlecht(a.error);
  });
}
async function tun(lager, art, fn) {
  const d = await oeffnen();
  return new Promise((gut, schlecht) => {
    const t = d.transaction(lager, art);
    const a = fn(...[].concat(lager).map((l) => t.objectStore(l)));
    t.oncomplete = () => gut(a?.result);
    t.onerror = t.onabort = () => schlecht(t.error);
  });
}

export const STANDARD = {
  feld_mm: 58, feld_geprueft: false, boards_da: false, kamera: null, fang: true, kollision: true, ebenen_parallel: false,
  handykamera: true, kalib_automatisch: false, haupt_geprueft: false,
  export_csv: false, export_json: false, zuletzt_auto: true,
};
export let einstellungen = { ...STANDARD };

export async function laden() {
  einstellungen = { ...STANDARD, ...((await tun("dinge", "readonly", (s) => s.get("einstellungen"))) || {}) };
  navigator.storage?.persist?.().catch(() => {});
  return einstellungen;
}
export async function merke(neu) {
  Object.assign(einstellungen, neu);
  await tun("dinge", "readwrite", (s) => s.put({ ...einstellungen }, "einstellungen"));
}
export const ding = (name) => tun("dinge", "readonly", (s) => s.get(name));
export const dingSetzen = (name, wert) => tun("dinge", "readwrite", (s) => (wert === null ? s.delete(name) : s.put(wert, name)));

// ---- Projekte (ein Foto mit seinen Messungen) ----
export const neueId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export async function projekte() {
  const l = (await tun("projekte", "readonly", (s) => s.getAll())) || [];
  return l.sort((a, b) => b.geaendert - a.geaendert);
}
export const projekt = (id) => tun("projekte", "readonly", (s) => s.get(id));
export const foto = (id) => tun("fotos", "readonly", (s) => s.get(id));
export const projektAnlegen = (p, blob) => tun(["projekte", "fotos"], "readwrite", (a, b) => { a.put(p); return b.put(blob, p.id); });
export const projektSichern = (p) => tun("projekte", "readwrite", (s) => s.put(p));
export const projektLoeschen = (id) => tun(["projekte", "fotos"], "readwrite", (a, b) => { a.delete(id); return b.delete(id); });

// ---- Kameras (Kalibrierungen) ----
export const kameras = async () => ((await tun("kameras", "readonly", (s) => s.getAll())) || []).sort((a, b) => (b.angelegt || 0) - (a.angelegt || 0));
export const kamera = (id) => (id ? tun("kameras", "readonly", (s) => s.get(id)) : Promise.resolve(undefined));
export const kameraSichern = (k) => tun("kameras", "readwrite", (s) => s.put(k));
export const kameraLoeschen = (id) => tun("kameras", "readwrite", (s) => s.delete(id));
export const aktiveKamera = () => kamera(einstellungen.kamera);

export async function platz() {
  const e = await navigator.storage?.estimate?.();
  return e ? { belegt: e.usage || 0, frei: (e.quota || 0) - (e.usage || 0) } : null;
}
