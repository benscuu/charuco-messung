// Offline-Dienst: App-Dateien und Rechenkern bleiben auf dem Gerät.
// Bei Änderungen an der App FASSUNG erhöhen (tests/app_test.mjs prüft, dass alle Dateien in der Liste stehen).
const FASSUNG = "1.1.2";
const APP = "app-" + FASSUNG, KERN = "kern-0.29.0";
const DATEIEN = [
  "./", "index.html", "manifest.webmanifest", "css/design.css", "css/app.css",
  "js/anzeige.js", "js/app.js", "js/aufnahme.js", "js/check.js", "js/editor.js", "js/einstellungen.js", "js/ergebnis.js", "js/geometrie.js", "js/icons.js",
  "js/kalibrierung.js", "js/kamera.js", "js/kern.js", "js/lader.js", "js/live.js", "js/objekt.js", "js/pdf.js", "js/projekt.js", "js/skizzen.js",
  "js/speicher.js", "js/start.js", "js/texte.js", "js/ui.js", "js/worker.js", "js/zeichnen.js",
  "py/messkern.py", "py/fang.py", "py/kalibrieren.py", "py/bruecke.py",
  "boards/Board_A.pdf", "boards/Board_B.pdf", "kameras/liste.json", "kameras/galaxy_s25.json",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maske-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(DATEIEN.map((d) => new Request(d, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== APP && n !== KERN).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.origin === "https://cdn.jsdelivr.net" && url.pathname.startsWith("/pyodide/")) { e.respondWith(kern(e.request)); return; }
  if (url.origin === location.origin) e.respondWith(eigene(e.request));
});

// Rechenkern: feste Fassung, ändert sich nie -> einmal laden, dann immer vom Gerät
const laufend = new Map();
async function kern(anfrage) {
  const c = await caches.open(KERN), da = await c.match(anfrage.url);
  if (da) return da;
  if (laufend.has(anfrage.url)) { await laufend.get(anfrage.url); const d = await c.match(anfrage.url); if (d) return d; }
  const r = await fetch(anfrage.url, { mode: "cors" });
  if (r.ok) {
    const p = c.put(anfrage.url, r.clone()).catch(() => {});
    laufend.set(anfrage.url, p); p.finally(() => laufend.delete(anfrage.url));
  }
  return r;
}

// Eigene Dateien: neueste Fassung aus dem Netz, sonst sofort vom Gerät.
// „no-cache“ fragt immer beim Server nach: GitHub Pages erlaubt sonst 10 Minuten alte Dateien, alte und neue würden sich mischen
async function eigene(anfrage) {
  const c = await caches.open(APP);
  try {
    const r = await Promise.race([fetch(anfrage, { cache: "no-cache" }), new Promise((_, nein) => setTimeout(() => nein(new Error("langsam")), 3000))]);
    if (r.ok) c.put(anfrage, r.clone()).catch(() => {});
    if (r.ok || r.status === 404) return r;
    throw new Error(r.status);
  } catch {
    const da = (await c.match(anfrage, { ignoreSearch: true })) || (anfrage.mode === "navigate" && (await c.match("index.html")));
    return da || new Response("Nicht verfügbar", { status: 503 });
  }
}
