// Hier rechnet Python (Pyodide = Python im Browser) in einem eigenen Hintergrund-Faden.
// Die Oberfläche bleibt dadurch flüssig. Fassungen sind festgelegt, damit sich nichts von selbst ändert.
const FASSUNG = "0.29.0";
const QUELLE = `https://cdn.jsdelivr.net/pyodide/v${FASSUNG}/full/`;
const PAKETE = ["numpy", "opencv-python"];
let py = null, rufen = null;

async function holen(url, gezaehlt) {
  // vorab laden, damit der Fortschritt in MB angezeigt werden kann; Pyodide nimmt sie danach aus dem Zwischenspeicher
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const leser = r.body.getReader();
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    gezaehlt(value.length);
  }
}

async function start(basis) {
  const sperre = await (await fetch(QUELLE + "pyodide-lock.json")).json();
  const noetig = new Set();
  const dazu = (n) => { if (noetig.has(n)) return; noetig.add(n); (sperre.packages[n]?.depends || []).forEach(dazu); };
  PAKETE.forEach(dazu);
  const dateien = ["pyodide.asm.wasm", "python_stdlib.zip", ...[...noetig].map((n) => sperre.packages[n].file_name)];
  let geladen = 0;
  await Promise.all(dateien.map((d) => holen(QUELLE + d, (n) => { geladen += n; postMessage({ stand: "laden", bytes: geladen }); })));
  postMessage({ stand: "starten" });
  importScripts(QUELLE + "pyodide.js");
  py = await loadPyodide({ indexURL: QUELLE });
  await py.loadPackage(PAKETE, { messageCallback: () => {} });
  for (const n of ["messkern.py", "fang.py", "kalibrieren.py", "bruecke.py"]) {
    const r = await fetch(`${basis}py/${n}`);
    if (!r.ok) throw new Error(`${n} fehlt`);
    py.FS.writeFile(`/home/pyodide/${n}`, await r.text());
  }
  py.runPython("import sys; sys.path.insert(0, '/home/pyodide'); import bruecke");
  rufen = py.runPython("bruecke.ruf");
  postMessage({ stand: "bereit" });
}

onmessage = async ({ data }) => {
  if (data.start) {
    try { await start(data.start); } catch (e) { postMessage({ stand: "fehler", text: String(e?.message || e) }); }
    return;
  }
  const { id, name, daten, puffer, datei } = data;
  try {
    if (datei) py.FS.writeFile(datei.pfad, new Uint8Array(datei.bytes));
    const t0 = performance.now();
    const text = puffer ? rufen(name, daten, new Uint8Array(puffer)) : rufen(name, daten);
    postMessage({ id, text, ms: performance.now() - t0 });
  } catch (e) {
    postMessage({ id, text: JSON.stringify({ fehler: "Der Rechenkern hat nicht geantwortet. Bitte die App neu öffnen.", art: "unerwartet", technisch: String(e) }) });
  }
};
