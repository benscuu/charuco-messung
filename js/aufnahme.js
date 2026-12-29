// Zugriff auf die Handykamera: Vorschau, kleines Bild für die Live-Hilfe, Foto in voller Auflösung.
const alsApp = () => matchMedia("(display-mode: standalone)").matches;      // vom Startbildschirm geöffnet: ohne Adresszeile
const FEHLER = {
  get NotAllowedError() {
    return "Die App darf die Kamera nicht benutzen. " + (alsApp() ? "Bitte in Chrome unter Einstellungen, Website-Einstellungen, Kamera erlauben."
      : "Bitte auf das Symbol links neben der Adresse tippen und „Kamera“ erlauben.");
  },
  NotFoundError: "Es wurde keine Kamera gefunden.",
  NotReadableError: "Die Kamera wird gerade von einer anderen App benutzt. Bitte dort schließen und noch einmal versuchen.",
  OverconstrainedError: "Diese Kamera passt nicht. Bitte ein vorhandenes Foto wählen.",
};
const ZIEL = [4000, 2250];            // 16:9 wie die Kalibrierfotos; das Handy nimmt die nächstliegende Größe
const mitFrist = (p, ms) => Promise.race([p, new Promise((_, nein) => setTimeout(() => nein(new Error("Zeit abgelaufen")), ms))]);

/** Rückkameras in der Reihenfolge des Handys. Chrome nennt sie auf Android „camera2 0, facing back“, die kleinste Nummer ist die Hauptkamera.
 *  Ohne diese Auswahl nimmt Chrome auf manchen Samsung-Handys das Ultraweitwinkel. */
export async function rueckkameras() {
  const l = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const nr = (k) => +(/camera2?\s*(\d+)/i.exec(k.label)?.[1] ?? 99);
  return l.filter((k) => k.kind === "videoinput" && /back|rück|environment/i.test(k.label)).sort((a, b) => nr(a) - nr(b));
}

/** Kann die App die Kamera-App des Handys öffnen? Am PC ginge nur ein Dateifenster auf. */
export const hatHandykamera = () => /Android|iPhone|iPad/i.test(navigator.userAgent);
/** Brennweite geteilt durch lange Bildseite: Hauptkamera etwa 0,66, Ultraweitwinkel etwa 0,42 */
export const brennweiteRel = (daten) => (daten?.K && daten.bildgroesse ? daten.K[0][0] / Math.max(...daten.bildgroesse) : null);
export const istWeitwinkel = (daten) => { const f = brennweiteRel(daten); return f !== null && f < 0.5; };

export class Aufnahme {
  constructor(video) { this.video = video; this.klein = null; this.spur = null; this.technik = {}; }

  /** Kamera öffnen. Mehrfache Aufrufe (Rückkehr aus einer anderen App) ergeben nur eine offene Kamera. */
  an() { return (this._an ||= this._oeffnen().finally(() => { this._an = null; })); }
  async _oeffnen() {
    if (this.strom) this.aus();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error("Die Kamera geht nur über eine sichere Adresse (https). Bitte ein vorhandenes Foto wählen."), { art: "kamera" });
    }
    // Volle Auflösung, weil kleinere Videos am S25 durch die Bildstabilisierung nur 79 % des späteren Fotos zeigen (gemessen 27.12.2026).
    const oeffnen = (welche) => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...welche, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } } });
    try {
      // Namen der Kameras gibt es erst nach der Erlaubnis, deshalb zuerst irgendeine Rückkamera öffnen
      let haupt = (await rueckkameras())[0];
      this.strom = await oeffnen(haupt?.deviceId ? { deviceId: { exact: haupt.deviceId } } : { facingMode: { ideal: "environment" } }).catch((e) => { if (e.name !== "OverconstrainedError") throw e; return oeffnen({ facingMode: { ideal: "environment" } }); });
      haupt ||= (await rueckkameras())[0];
      const jetzt = this.strom.getVideoTracks()[0].getSettings?.().deviceId;
      if (haupt?.deviceId && jetzt && jetzt !== haupt.deviceId) {
        this.strom.getTracks().forEach((t) => t.stop());
        this.strom = await oeffnen({ deviceId: { exact: haupt.deviceId } }).catch(() => oeffnen({ facingMode: { ideal: "environment" } }));
      }
    } catch (e) { throw Object.assign(new Error(FEHLER[e.name] || "Die Kamera lässt sich nicht öffnen."), { art: "kamera", name: e.name }); }
    this.spur = this.strom.getVideoTracks()[0];
    const kann = this.spur.getCapabilities?.() || {};
    const wunsch = {};
    if (kann.zoom && kann.zoom.min <= 1 && kann.zoom.max >= 1) wunsch.zoom = 1;                    // Hauptkamera 1x
    if (kann.focusMode?.includes("continuous")) wunsch.focusMode = "continuous";
    if (Object.keys(wunsch).length) await this.spur.applyConstraints({ advanced: [wunsch] }).catch(() => {});
    this.video.srcObject = this.strom;
    this.video.muted = true; this.video.playsInline = true;
    await this.video.play().catch(() => {});
    if ("ImageCapture" in globalThis) {
      try {
        this.fotograf = new ImageCapture(this.spur);
        const f = await mitFrist(this.fotograf.getPhotoCapabilities(), 3000);
        this.fotoWerte = {};
        const mw = f.imageWidth?.max, mh = f.imageHeight?.max;
        if (mw && mh) {
          const lang = Math.min(ZIEL[0], Math.max(mw, mh)), kurz = Math.min(Math.round((lang * 9) / 16), Math.min(mw, mh));
          [this.fotoWerte.imageWidth, this.fotoWerte.imageHeight] = mw >= mh ? [lang, kurz] : [kurz, lang];
        }
        if (f.fillLightMode?.includes("off")) this.fotoWerte.fillLightMode = "off";
        this.technik.moeglich = mw && `${mw} × ${mh}`;
      } catch { this.fotoWerte ||= undefined; }
    }
    this.technik.kamera = this.spur.label || "?";
    this.technik.zoom = kann.zoom ? `${this.spur.getSettings().zoom ?? "?"} (${kann.zoom.min} bis ${kann.zoom.max})` : "nicht einstellbar";
    this.technik.vorschau = `${this.video.videoWidth} × ${this.video.videoHeight}`;
    return this;
  }
  aus() { this.strom?.getTracks().forEach((t) => t.stop()); this.video.srcObject = null; this.strom = null; this.spur = null; this.fotograf = null; }
  /** Lange Seite des Fotos, das beim Auslösen herauskommt (für die Live-Bewertung des Abstands) */
  get fotoLang() {
    const w = this.fotoWerte;
    return this.technik.art === "Videobild" || !this.fotograf ? Math.max(...this.groesse) : Math.max(w?.imageWidth || 0, w?.imageHeight || 0) || ZIEL[0];
  }
  get groesse() { return [this.video.videoWidth, this.video.videoHeight]; }

  /** Kleines Bild (RGBA) für die Live-Erkennung. */
  kleinbild(lang = 1600) {
    const [w, h] = this.groesse;
    if (!w || this.video.readyState < 2) return null;
    const f = Math.min(1, lang / Math.max(w, h)), b = Math.round(w * f), t = Math.round(h * f);
    if (!this.klein || this.klein.width !== b || this.klein.height !== t) {
      this.klein = new OffscreenCanvas(b, t);
      this.stift = this.klein.getContext("2d", { willReadFrequently: false });      // auf der Grafikeinheit verkleinern: am S25 45 statt 180 ms
    }
    this.stift.drawImage(this.video, 0, 0, b, t);
    return this.stift.getImageData(0, 0, b, t);
  }

  /** Foto in voller Auflösung (JPEG). Klappt das nicht, wird das Videobild genommen. */
  async foto() {
    if (this.fotograf) {
      for (const werte of [this.fotoWerte, undefined]) {
        try {
          const b = await mitFrist(this.fotograf.takePhoto(werte), 9000);
          if (b?.size > 20000) { this.technik.art = "Foto"; return b; }
        } catch (e) { console.warn("takePhoto:", e.name, e.message); }
      }
    }
    const [w, h] = this.groesse, c = new OffscreenCanvas(w, h);
    c.getContext("2d").drawImage(this.video, 0, 0);
    this.technik.art = "Videobild";
    return c.convertToBlob({ type: "image/jpeg", quality: 0.95 });
  }
}

/** Lage eines Bildes mit object-fit: contain in seiner Fläche: [x, y, breite, hoehe] */
export function lage([bw, bh], [fw, fh]) {
  const f = Math.min(fw / bw, fh / bh);
  return [(fw - bw * f) / 2, (fh - bh * f) / 2, bw * f, bh * f];
}
export function zeichenflaeche(canvas) {
  const d = Math.min(3, devicePixelRatio || 1), b = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(b * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(b * d); canvas.height = Math.round(h * d); }
  const x = canvas.getContext("2d");
  x.setTransform(d, 0, 0, d, 0, 0);
  x.clearRect(0, 0, b, h);
  return [x, b, h];
}
export function umrissZeichnen(x, punkte, [lx, ly, lb, lh], farbe, text, breite = 3) {
  const q = punkte.map(([u, v]) => [lx + u * lb, ly + v * lh]);
  x.beginPath(); q.forEach((p, i) => (i ? x.lineTo(...p) : x.moveTo(...p))); x.closePath();
  x.lineJoin = "round";
  x.strokeStyle = "rgba(0,0,0,.5)"; x.lineWidth = breite + 3; x.stroke();
  x.strokeStyle = farbe; x.lineWidth = breite; x.stroke();
  if (text) {
    const mx = q.reduce((a, p) => a + p[0], 0) / 4, my = q.reduce((a, p) => a + p[1], 0) / 4;
    x.beginPath(); x.arc(mx, my, 14, 0, 7); x.fillStyle = "rgba(10,10,12,.8)"; x.fill();
    x.fillStyle = "#fff"; x.font = "700 15px system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(text, mx, my + 1);
  }
}
