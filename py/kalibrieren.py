# -*- coding: utf-8 -*-
"""
Kamera kalibrieren (einmalig) - macht Höhen- und Wandmessungen deutlich genauer.

Starten:  python kalibrieren.py      (oder im Messprogramm: Extras > Kamera kalibrieren)

So geht's:
  1. 25-30 Fotos vom ChArUco-Board machen (siehe Hinweise im Programm), Hauptkamera 1x, ohne Zoom,
     im selben Format wie später die Messfotos (z. B. immer 16:9 oder immer 4:3).
  2. Programm starten, die Fotos auswählen (mit Strg+A im Dateifenster alle markieren).
  3. Das Ergebnis wird als kamera.json gespeichert und vom Messprogramm automatisch benutzt.
"""
import sys
import os
import glob
import math
import datetime
import traceback

ORDNER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ORDNER)


def fehlerbox(titel, text):
    try:
        import tkinter as tk
        from tkinter import messagebox
        r = tk.Tk()
        r.withdraw()
        messagebox.showerror(titel, text)
        r.destroy()
    except Exception:
        print("\n" + titel + "\n" + text)
        try:
            input("\nEnter drücken zum Schließen ...")
        except Exception:
            pass


try:
    import numpy as np
    import cv2
    import messkern as mk
except ImportError:
    fehlerbox("Es fehlen Bibliotheken",
              "Bitte im Terminal ausführen:\n\n    pip install opencv-contrib-python numpy\n\nund danach neu starten.")
    sys.exit(0)

ENDUNGEN = ("*.jpg", "*.jpeg", "*.png", "*.JPG", "*.JPEG", "*.PNG")

TIPPS = """Kamera kalibrieren – so klappt es (Plan zum Abhaken: Druckvorlagen/Kalibrier-Plan.pdf)

  Vorbereiten
  • Board A und B auf Pappe kleben (ganz glatt!) mit ca. 40 cm Lücke flach auf den Boden legen.
  • Handy: Hauptkamera 1x, dasselbe Format wie die Messfotos (16:9), kein Blitz, hochkant. Gitterlinien an.

  30 Fotos in 3 Runden – Board A immer ganz im Bild, jedes Mal auf das Board tippen (scharf stellen)
  • Runde 1, nah (ca. 0,6 m): 9 Fotos, Board A nacheinander in die 9 Felder des Gitters legen.
  • Runde 2, mittel (ca. 1 m): dasselbe, von einer anderen Seite.
  • Runde 3, Messabstand (ca. 1,5 m): dasselbe – jetzt mit Board A UND B im Bild.
  • Immer schräg von oben (30–60°), nicht senkrecht drauf. Dazu 3 Fotos quer gehalten.

  Danach: Fotos in den Ordner „kalibrierung“ legen (oder gleich auswählen).
  Das Programm prüft die Kalibrierung selbst mit Board A und B und gleicht die Brennweite fein ab.

Weiter mit „OK“."""


class Foto(object):
    pass


def finde_fotos(ordner):
    liste = []
    for e in ENDUNGEN:
        liste += glob.glob(os.path.join(ordner, e))
    return sorted(set(liste))


def lese_kalibrierfotos(dateien, log):
    """Boards in jedem Foto suchen. Gibt (board_aufnahmen, groesse, exif_vom_ersten, paare) zurück.

    Jedes erkannte Board ist eine eigene Aufnahme für die Kalibrierung. paare = [(name, Erkennung A, Erkennung B)]
    aus Fotos, in denen A und B zu sehen sind – damit wird die Kalibrierung hinterher gegengeprüft.
    """
    fotos, paare, groesse, exif0 = [], [], None, None
    for i, pfad in enumerate(dateien, 1):
        name = os.path.basename(pfad)
        try:
            roh, ori, exif = mk.lade_bild(pfad)
        except mk.BildFehler:
            log("  übersprungen (kein lesbares Bild): %s" % name)
            continue
        g = (roh.shape[1], roh.shape[0])
        if groesse is None:
            groesse, exif0 = g, exif
        if g != groesse:
            log("  übersprungen (andere Bildgröße %dx%d, erwartet %dx%d): %s" % (g[0], g[1], groesse[0], groesse[1], name))
            continue
        try:
            erks = mk.erkenne_alle_boards(roh, mk.FELD_NENN_MM)
        except mk.BoardFehler:
            erks = {}
        gut = {k: e for k, e in sorted(erks.items()) if len(e.ids) >= 6}
        if not gut:
            log("  übersprungen (kein Board mit mindestens 6 Ecken erkannt): %s" % name)
            continue
        for k, e in gut.items():
            f = Foto()
            f.name, f.erk, f.ori, f.board = (name if k == "A" else "%s (Board %s)" % (name, k)), e, ori, k
            fotos.append(f)
        if "A" in gut and "B" in gut:
            paare.append((name, gut["A"], gut["B"]))
        log("  ok (%s): %s" % (", ".join("Board %s: %d Ecken" % (k, len(e.ids)) for k, e in gut.items()), name))
    return fotos, groesse, exif0, paare


def _zahl(v, stellen=1):
    return ("%.*f" % (stellen, v)).replace(".", ",")


def kippung(paare, K, dist):
    """Winkel (Grad) zwischen der Ebene aus Board A und der aus Board B, je Foto. Beide liegen flach auf demselben
    Boden – mit einer guten Kalibrierung ist der Winkel fast 0 (nur Ecken-Rauschen, ca. 0,1–0,3°).
    Fotos, in denen die Boards offensichtlich nicht beide flach liegen (> 10°), werden weggelassen."""
    werte = []
    for _, A, B in paare:
        try:
            ra, _ = mk._pnp(A.obj, A.ecken, K, dist)
            rb, _ = mk._pnp(B.obj, B.ecken, K, dist)
        except Exception:
            werte.append(None)
            continue
        na, nb = cv2.Rodrigues(ra)[0][:, 2], cv2.Rodrigues(rb)[0][:, 2]
        w = math.degrees(math.acos(min(1.0, abs(float(na @ nb)))))
        werte.append(w if w <= 10.0 else None)
    return werte


def _k_mit_f(K, prozent):
    K2 = np.array(K, float).copy()
    K2[0, 0] *= 1.0 + prozent / 100.0
    K2[1, 1] *= 1.0 + prozent / 100.0
    return K2


FEIN_SCHRITTE = np.round(np.arange(-8.0, 8.0001, 0.1), 2)


def feinabgleich(paare, K, dist):
    """Brennweite so anpassen, dass Board A und B in einer Ebene liegen.

    Ehrlich geprüft per „eins weglassen“: Für jedes Foto wird die Brennweite NUR aus den anderen Fotos bestimmt und
    an diesem Foto getestet. Nur wenn das klar besser ist, wird abgeglichen. Gibt dict oder None (zu wenige Fotos).
    """
    w0 = kippung(paare, K, dist)
    nutz = [i for i, w in enumerate(w0) if w is not None]
    if len(nutz) < 4:
        return None
    sub = [paare[i] for i in nutz]
    tab = np.array([[w if w is not None else 10.0 for w in kippung(sub, _k_mit_f(K, s), dist)] for s in FEIN_SCHRITTE]).T
    vorher = float(np.mean(tab[:, list(FEIN_SCHRITTE).index(0.0)]))
    loo, loo_s = [], []
    for i in range(len(sub)):
        j = int(np.argmin(np.delete(tab, i, axis=0).mean(axis=0)))
        loo.append(float(tab[i, j]))
        loo_s.append(float(FEIN_SCHRITTE[j]))
    j = int(np.argmin(tab.mean(axis=0)))
    s_best = float(FEIN_SCHRITTE[j])
    anwenden = abs(s_best) >= 0.3 and float(np.mean(loo)) < 0.85 * vorher
    return {"prozent": s_best if anwenden else 0.0, "vorschlag": s_best, "anwenden": anwenden, "n": len(sub),
            "vorher": vorher, "gegenprobe": float(np.mean(loo)), "nachher": float(tab[:, j].mean()) if anwenden else vorher,
            "streuung": float(np.std(loo_s))}


def _alte_kalibrierung(groesse):
    """K, dist der bisher benutzten Kalibrierung (für den Vergleich) oder None."""
    try:
        pfad = mk.lade_einstellungen().get("kamera_datei") or mk.KAMERA_DATEI
        import json
        with open(pfad, encoding="utf-8") as fh:
            d = json.load(fh)
        if tuple(d.get("bildgroesse", ())) != tuple(groesse):
            return None
        return np.array(d["K"], float), np.array(d["dist"], float), os.path.basename(pfad)
    except Exception:
        return None


def kalibriere_fotos(fotos, groesse, exif, log):
    """Kalibriert, wirft Ausreißer einmal raus. Gibt (ergebnis, verwendete_fotos, ausgesondert) zurück."""
    aktuell = list(fotos)
    aus = []
    for runde in range(2):
        res = mk.kalibriere([f.erk.obj for f in aktuell], [f.erk.ecken for f in aktuell], groesse, exif)
        fehler = np.array(res["pro_bild"])
        grenze = max(1.0, 2.5 * float(np.median(fehler)))
        schlecht = [i for i, e in enumerate(fehler) if e > grenze]
        if runde == 1 or not schlecht or len(aktuell) - len(schlecht) < 10:
            break
        for i in sorted(schlecht, reverse=True):
            log("  aussortiert (passt nicht, Fehler %.2f px): %s" % (fehler[i], aktuell[i].name))
            aus.append(aktuell.pop(i))
    return res, aktuell, aus


def abdeckung(fotos, groesse):
    """Welche Bildbereiche (3x3) hat das Board berührt? -> (anzahl_belegt, fehlende_bereiche, hinweis_zur_ansicht)

    Für die Kalibrierung zählt der Bildsensor. Gerechnet wird deshalb im Roh-Bild. Die Namen der fehlenden Bereiche
    werden aber so ausgegeben, wie die meisten Fotos angezeigt werden (Hochformat-Fotos sind gedreht gespeichert).
    """
    w, h = groesse
    belegt = set()
    for f in fotos:
        for x, y in f.erk.ecken:
            belegt.add((min(2, int(3 * x / w)), min(2, int(3 * y / h))))
    oris = [getattr(f, "ori", 1) for f in fotos]
    ori = max(set(oris), key=oris.count) if oris else 1
    aw, ah = mk.anzeige_groesse((w, h), ori)
    namen_x = ["links", "Mitte", "rechts"]
    namen_y = ["oben", "Mitte", "unten"]
    fehlt = []
    for cy in range(3):
        for cx in range(3):
            if (cx, cy) in belegt:
                continue
            dx, dy = mk.roh_zu_anzeige(((cx + 0.5) * w / 3.0, (cy + 0.5) * h / 3.0), (w, h), ori)
            ax, ay = min(2, int(3 * dx / aw)), min(2, int(3 * dy / ah))
            fehlt.append("Bildmitte" if (ax, ay) == (1, 1) else "%s %s" % (namen_y[ay], namen_x[ax]))
    if len(set(oris)) > 1:
        ansicht = (" (so, wie die meisten deiner Fotos angezeigt werden; bei anders gehaltenem Handy liegen diese "
                   "Bereiche woanders)")
    else:
        ansicht = ""
    return len(belegt), fehlt, ansicht


def bewertung(res, fotos, groesse):
    """Gibt (stufe, text-liste) zurück. stufe: 'gut' | 'mittel' | 'schlecht'."""
    n = len(fotos)
    n_dateien = len({f.name.split(" (Board ")[0] for f in fotos})
    herkunft = ("" if n_dateien == n else
                " aus %d Fotos (ein Foto mit Board A und B zählt doppelt)" % n_dateien)
    rms = res["rms"]
    zeilen = []
    stufe = "gut"

    def herab(s):
        nonlocal stufe
        reihenfolge = ["gut", "mittel", "schlecht"]
        stufe = reihenfolge[max(reihenfolge.index(stufe), reihenfolge.index(s))]

    if n < 10:
        herab("schlecht")
        zeilen.append("✗ Nur %d brauchbare Board-Aufnahmen%s – mindestens 10, besser 25–30." % (n, herkunft))
    elif n < 20:
        herab("mittel")
        zeilen.append("• %d brauchbare Board-Aufnahmen%s – mit 25–30 wird es genauer." % (n, herkunft))
    else:
        zeilen.append("✓ %d brauchbare Board-Aufnahmen%s." % (n, herkunft))
    if rms <= 0.5:
        zeilen.append("✓ Kalibrierfehler %.2f Pixel (sehr gut)." % rms)
    elif rms <= 1.0:
        herab("mittel")
        zeilen.append("• Kalibrierfehler %.2f Pixel (ok, unter 0,5 wäre sehr gut)." % rms)
    else:
        herab("schlecht")
        zeilen.append("✗ Kalibrierfehler %.2f Pixel – zu hoch (Fotos unscharf, Papier gewellt oder Kamera verstellt?)." % rms)
    zellen, fehlt, ansicht = abdeckung(fotos, groesse)
    if zellen >= 8:
        zeilen.append("✓ Das Board war in fast allen Bildbereichen zu sehen.")
    else:
        herab("mittel")
        zeilen.append("• Bildbereiche ohne Board-Ecken: %s%s. Mehr Fotos mit Board dort wären gut."
                      % (", ".join(fehlt), ansicht))
    tilt = []
    for f, r in zip(fotos, res["rvecs"]):
        R, _ = cv2.Rodrigues(r)
        tilt.append(math.degrees(math.acos(min(1.0, abs(R[2, 2])))))
    schraeg = sum(1 for t in tilt if t >= 15)
    if schraeg >= 0.5 * len(tilt):
        zeilen.append("✓ Genug schräg aufgenommene Board-Aufnahmen (%d von %d)." % (schraeg, len(tilt)))
    else:
        herab("mittel")
        zeilen.append("• Nur %d von %d Board-Aufnahmen sind schräg (mindestens 15°) – bitte mehr schräge Fotos machen." % (schraeg, len(tilt)))
    breiten = []
    for f in fotos:
        e = f.erk.ecken
        breiten.append((e[:, 0].max() - e[:, 0].min()) / groesse[0])
    weit = sum(1 for t in res["tvecs"] if float(np.linalg.norm(t)) >= 1000.0)
    if weit >= 6:
        zeilen.append("✓ %d Aufnahmen aus Messabstand (ab 1 m)." % weit)
    else:
        herab("mittel")
        zeilen.append("• Nur %d Aufnahmen aus Messabstand (ab 1 m) – Runde 3 aus dem Kalibrier-Plan (ca. 1,5 m) fehlt. "
                      "Beim Scharfstellen ändert sich die Brennweite etwas; deshalb auch aus dem Abstand fotografieren, "
                      "aus dem später gemessen wird." % weit)
    nah = [b_ for b_, t in zip(breiten, res["tvecs"]) if float(np.linalg.norm(t)) < 1000.0]
    if nah and float(np.median(nah)) < 0.12:
        herab("mittel")
        zeilen.append("• Das Board ist in den Fotos klein – näher ran (mindestens ein Viertel der Bildbreite) macht es genauer.")
    return stufe, zeilen


def kalibriere_dateien(dateien, log=print, speichern=True, pfad=None):
    """Kompletter Ablauf ohne Oberfläche (auch für Tests). Gibt dict mit 'stufe', 'text', 'res', 'gespeichert'."""
    log("Fotos werden untersucht (%d) ..." % len(dateien))
    fotos, groesse, exif, paare = lese_kalibrierfotos(dateien, log)
    if len(fotos) < 10:
        return {"stufe": "schlecht", "gespeichert": False, "res": None, "daten": None,
                "text": "Nur %d Board-Aufnahmen waren brauchbar (Board erkannt, gleiche Bildgröße). Mindestens 10, besser 25–30 werden "
                        "gebraucht.\n\nTipp: Das Board muss in jedem Foto komplett sichtbar und scharf sein." % len(fotos)}
    log("Kalibrierung wird berechnet ...")
    res, verwendet, aus = kalibriere_fotos(fotos, groesse, exif, log)
    stufe, zeilen = bewertung(res, verwendet, groesse)
    pruef = gegenpruefung(paare, res, groesse, log)
    zeilen += [""] + pruef["zeilen"]
    if pruef["stufe"] != "gut" and stufe == "gut":
        stufe = "mittel"
    K = res["K"]
    diag = math.hypot(*groesse)
    f35 = float(K[0, 0]) * 43.27 / diag
    text = ["Ergebnis der Kalibrierung", "",
            "Bildgröße: %d x %d Pixel" % groesse,
            "Brennweite: %.0f Pixel (Kleinbild-Äquivalent ca. %.1f mm)" % (K[0, 0], f35),
            "Unsicherheit der Brennweite: ca. ± %.1f %%" % (100 * res["sigma_f_rel"]), ""] + zeilen
    if aus:
        text += ["", "%d Board-Aufnahme(n) wurden aussortiert, weil sie nicht zu den anderen passten: %s." % (len(aus), ", ".join(f.name for f in aus))]
    gespeichert = False
    daten = None
    if speichern and stufe != "schlecht":
        daten = mk.speichere_kamera(res, groesse, len(verwendet)) if pfad is None else mk.speichere_kamera(res, groesse, len(verwendet), pfad)
        gespeichert = True
        text += ["", "→ kamera.json wurde gespeichert. Das Messprogramm nutzt sie ab jetzt automatisch."]
    elif stufe == "schlecht":
        text += ["", "→ Die Kalibrierung wurde NICHT gespeichert, weil das Ergebnis nicht zuverlässig genug ist."]
    return {"stufe": stufe, "text": "\n".join(text), "res": res, "gespeichert": gespeichert, "daten": daten,
            "anzahl": len(verwendet), "pruefung": pruef}


def gegenpruefung(paare, res, groesse, log=print):
    """Prüft die Kalibrierung mit Fotos, auf denen Board A und B flach liegen, und gleicht die Brennweite fein ab.
    Ändert res["K"] (und sigma_f_rel), wenn der Feinabgleich sich in der Gegenprobe lohnt."""
    out = {"stufe": "mittel", "zeilen": [], "kippung": None, "fein": None, "alt": None}
    if not paare:
        out["zeilen"].append("• Gegenprüfung: Keine Fotos mit Board A UND B – die Kalibrierung ist nicht gegengeprüft. "
                             "Dafür Runde 3 aus dem Kalibrier-Plan machen (beide Boards im Bild).")
        return out
    log("Gegenprüfung mit Board A und B (%d Fotos) ..." % len(paare))
    K, dist = res["K"], res["dist"]
    fein = feinabgleich(paare, K, dist)
    out["fein"] = fein
    if fein and fein["anwenden"]:
        res["K"] = _k_mit_f(K, fein["prozent"])
        res["sigma_f_rel"] = max(res["sigma_f_rel"], fein["streuung"] / 100.0, 0.004)
        out["zeilen"].append("✓ Feinabgleich: Brennweite um %s %% angepasst, damit Board A und B in einer Ebene liegen "
                             "(an jedem Foto einzeln gegengeprüft)." % _zahl(fein["prozent"], 1).replace("-", "−"))
    werte = [w for w in kippung(paare, res["K"], dist) if w is not None]
    if not werte:
        out["zeilen"].append("• Gegenprüfung: In keinem Foto lagen Board A und B beide flach.")
        return out
    k = float(np.mean(werte))
    out["kippung"] = k
    alt = _alte_kalibrierung(groesse)
    vergleich = ""
    if alt is not None:
        aw = [w for w in kippung(paare, alt[0], alt[1]) if w is not None]
        if aw:
            out["alt"] = float(np.mean(aw))
            vergleich = " (bisherige Kalibrierung %s: %s°)" % (alt[2], _zahl(out["alt"], 2))
    if k <= 0.4:
        out["stufe"] = "gut"
        out["zeilen"].append("✓ Gegenprüfung: Board A und B liegen in einer Ebene – Kippung Ø %s° aus %d Fotos%s."
                             % (_zahl(k, 2), len(werte), vergleich))
    elif k <= 0.8:
        out["zeilen"].append("• Gegenprüfung: Kippung zwischen Board A und B Ø %s° aus %d Fotos%s. Brauchbar; unter 0,4° "
                             "wäre sehr gut. Sind beide Boards wirklich glatt (aufgeklebt)?" % (_zahl(k, 2), len(werte), vergleich))
    else:
        out["stufe"] = "schlecht"
        out["zeilen"].append("✗ Gegenprüfung: Kippung zwischen Board A und B Ø %s°%s – zu viel. Häufige Ursachen: Papier "
                             "gewellt, Boards nicht flach, Fotos unscharf. Mit zwei Boards beim Messen bleibt es trotzdem genau."
                             % (_zahl(k, 2), vergleich))
    if fein and not fein["anwenden"] and len(werte) < 4:
        out["zeilen"].append("  (Für den Feinabgleich der Brennweite braucht es mindestens 4 Fotos mit beiden Boards.)")
    return out


def main():
    import tkinter as tk
    from tkinter import ttk, filedialog, messagebox
    try:
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except Exception:
        pass
    root = tk.Tk()
    root.withdraw()
    if not messagebox.askokcancel("Kamera kalibrieren", TIPPS):
        return
    start = os.path.join(ORDNER, "kalibrierung")
    dateien = []
    if os.path.isdir(start):
        vorhanden = finde_fotos(start)
        if vorhanden and messagebox.askyesno("Fotos gefunden",
                                             "Im Ordner „kalibrierung“ liegen %d Fotos.\nDiese verwenden?\n\n"
                                             "(„Nein“ = Fotos selbst auswählen)" % len(vorhanden)):
            dateien = vorhanden
    if not dateien:
        dateien = list(filedialog.askopenfilenames(
            title="Kalibrierfotos auswählen (mit Strg+A alle markieren)",
            initialdir=start if os.path.isdir(start) else ORDNER,
            filetypes=[("Bilder", "*.jpg *.jpeg *.png *.JPG *.JPEG *.PNG"), ("Alle Dateien", "*.*")]))
    if not dateien:
        return
    fenster = tk.Toplevel(root)
    fenster.title("Kalibrierung läuft ...")
    fenster.geometry("760x560")
    txt = tk.Text(fenster, font=("Consolas", 10), wrap="word")
    txt.pack(fill="both", expand=True, padx=8, pady=8)
    knopf = ttk.Button(fenster, text="Schließen", command=root.destroy, state="disabled")
    knopf.pack(pady=(0, 8))
    fenster.protocol("WM_DELETE_WINDOW", root.destroy)

    def log(z):
        txt.insert("end", z + "\n")
        txt.see("end")
        fenster.update()

    try:
        erg = kalibriere_dateien(dateien, log)
    except Exception as e:
        with open(os.path.join(ORDNER, "fehlerlog.txt"), "a", encoding="utf-8") as f:
            f.write("\n--- %s Kalibrierung ---\n%s" % (datetime.datetime.now(), traceback.format_exc()))
        log("\nDas hat nicht funktioniert: %s\n(Details in fehlerlog.txt)" % e)
        knopf.config(state="normal")
        root.mainloop()
        return
    txt.delete("1.0", "end")
    txt.insert("end", erg["text"])
    farbe = {"gut": "#1b5e20", "mittel": "#e65100", "schlecht": "#b71c1c"}[erg["stufe"]]
    txt.tag_add("kopf", "1.0", "1.end")
    txt.tag_configure("kopf", foreground=farbe, font=("Segoe UI", 12, "bold"))
    fenster.title("Kalibrierung: " + {"gut": "gut", "mittel": "brauchbar", "schlecht": "nicht brauchbar"}[erg["stufe"]])
    knopf.config(state="normal")
    root.mainloop()


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as ex:
        try:
            with open(os.path.join(ORDNER, "fehlerlog.txt"), "a", encoding="utf-8") as f:
                f.write("\n--- %s ---\n%s" % (datetime.datetime.now(), traceback.format_exc()))
        except OSError:
            pass
        fehlerbox("Unerwarteter Fehler", "Die Kalibrierung musste abgebrochen werden: %s\n\nDetails stehen in fehlerlog.txt." % ex)
