// Verbindung zum Rechenkern: await kern.ruf("berechne", {...})
class KernFehler extends Error { constructor(t, art, technisch) { super(t); this.art = art; this.technisch = technisch; } }

const kern = {
  stand: "aus", bytes: 0, zeiten: {}, hoerer: new Set(), offen: new Map(), nr: 0, worker: null, bereit: null,

  start() {
    if (this.bereit && this.stand !== "fehler") return this.bereit;
    this.worker?.terminate();
    this.stand = "laden"; this.bytes = 0;
    this.bereit = new Promise((gut, schlecht) => {
      this.worker = new Worker(new URL("./worker.js", import.meta.url));
      this.worker.onmessage = ({ data }) => {
        if (data.stand) {
          this.stand = data.stand; this.bytes = data.bytes ?? this.bytes; this.fehlertext = data.text;
          if (data.stand === "bereit") gut();
          if (data.stand === "fehler") { console.error("Rechenkern:", data.text); schlecht(new KernFehler("Der Rechenkern konnte nicht geladen werden. Beim ersten Start wird Internet gebraucht.", "start", data.text)); }
          this.hoerer.forEach((f) => f(this));
          return;
        }
        const w = this.offen.get(data.id);
        if (!w) return;
        this.offen.delete(data.id);
        this.zeiten[w.name] = data.ms;
        const r = JSON.parse(data.text);
        if ("ok" in r) w.gut(r.ok);
        else { if (r.technisch) console.error(r.technisch); w.schlecht(new KernFehler(r.fehler, r.art, r.technisch)); }
      };
      this.worker.onerror = (e) => { this.stand = "fehler"; schlecht(new KernFehler("Der Rechenkern konnte nicht gestartet werden.", "start", e.message)); this.hoerer.forEach((f) => f(this)); };
      this.worker.postMessage({ start: new URL("../", import.meta.url).href });
    });
    this.bereit.catch(() => {});
    this.hoerer.forEach((f) => f(this));
    return this.bereit;
  },
  beobachte(f) { this.hoerer.add(f); f(this); return () => this.hoerer.delete(f); },

  async ruf(name, werte = {}, { puffer, datei } = {}) {
    await this.start();
    const id = ++this.nr;
    return new Promise((gut, schlecht) => {
      this.offen.set(id, { gut, schlecht, name });
      const mit = [puffer, datei?.bytes].filter(Boolean);
      this.worker.postMessage({ id, name, daten: JSON.stringify(werte), puffer, datei }, mit);
    });
  },
};
export default kern;

/** Nur den neuesten Aufruf ausführen, wenn der Kern noch beschäftigt ist (Fadenkreuz, Ziehen, Regler). */
export function neuester(fn) {
  let laeuft = false, naechster = null;
  return async function nimm(...a) {
    if (laeuft) { naechster = a; return; }
    laeuft = true;
    try { await fn(...a); } finally {
      laeuft = false;
      if (naechster) { const n = naechster; naechster = null; nimm(...n); }
    }
  };
}
