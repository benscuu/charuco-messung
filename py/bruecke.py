# -*- coding: utf-8 -*-
"""Brücke zwischen der App-Oberfläche (JavaScript) und dem Rechenkern (messkern.py, fang.py, kalibrieren.py).

Die drei Kern-Dateien sind unveränderte Kopien aus dem PC-Programm (siehe ../../kern_kopieren.py).
Hier steht nur, was die App zusätzlich braucht: Werte als JSON hin und her, Live-Erkennung, Zeichendaten.

Jede Funktion mit @befehl ist von JavaScript aus erreichbar: kern.ruf("name", {...}).
Alle Bildpunkte sind Roh-Punkte (Sensor-Ausrichtung) wie im PC-Programm.
"""
import copy
import json
import math
import os
import traceback
import uuid

import numpy as np
import cv2

import messkern as mk
import fang as fg
import kalibrieren as kb

ABLAGE = "/tmp" if os.name != "nt" else os.path.join(os.environ.get("TEMP", "."), "messapp")   # im Browser: nur im Speicher
os.makedirs(ABLAGE, exist_ok=True)
FOTO_DATEI = ABLAGE + "/foto.jpg"
KALIB_DATEI = ABLAGE + "/kalib.jpg"
F_REL = 2654.12 / 4000.0            # typische Handy-Hauptkamera (1x): Brennweite / lange Bildseite
MOEBEL_ARTEN = ("quader", "moebel")

Z = {"roh": None, "ori": 1, "exif": {}, "szene": None, "grau": None, "groesse": None, "zug": None}
BEFEHLE = {}


def befehl(fn):
    BEFEHLE[fn.__name__] = fn
    return fn


def _json(x):
    """numpy-Werte und Tupel in einfache JSON-Werte umwandeln."""
    if isinstance(x, dict):
        return {str(k): _json(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_json(v) for v in x]
    if isinstance(x, np.ndarray):
        return _json(x.tolist())
    if isinstance(x, (np.floating, float)):
        x = float(x)
        return x if math.isfinite(x) else None
    if isinstance(x, np.integer):
        return int(x)
    if isinstance(x, np.bool_):
        return bool(x)
    return x


def ruf(name, daten="{}", puffer=None):
    """Einziger Einstieg von JavaScript. Gibt immer JSON zurück: {ok: ...} oder {fehler: Text, technisch: ...}."""
    try:
        werte = json.loads(daten)
        if puffer is not None:
            werte["puffer"] = puffer.to_py() if hasattr(puffer, "to_py") else puffer
        return json.dumps({"ok": _json(BEFEHLE[name](**werte))})
    except (mk.MessFehler, mk.BildFehler, mk.BoardFehler) as e:
        return json.dumps({"fehler": sauber(str(e)), "art": type(e).__name__})
    except Exception as e:
        return json.dumps({"fehler": "Da ist etwas schiefgegangen. Bitte noch einmal versuchen.",
                           "art": "unerwartet", "technisch": "%s: %s\n%s" % (name, e, traceback.format_exc()[-1500:])})


def sauber(t):
    """Kern-Texte für die App: tippen statt klicken, keine Bindestriche als Gedankenstriche."""
    for a, b in ((" - ", ". "), (" – ", ". "), ("klicken", "setzen"), ("anklicken", "antippen"), ("Klicke", "Setze")):
        t = t.replace(a, b)
    teile = t.split(". ")
    return ". ".join(s[:1].upper() + s[1:] if i else s for i, s in enumerate(teile)).strip()


# ----------------------------------------------------------------------
# Foto und Foto-Check
# ----------------------------------------------------------------------
def _kamera_datei(kamera, groesse):
    """Schreibt die gewählte Kalibrierung als Datei für den Rechenkern. Gibt (pfad, hinweis) zurück."""
    if not kamera:
        return None, ""
    d = dict(kamera)
    w, h = groesse
    hinweis = ""
    kg = d.get("bildgroesse")
    if kg and len(kg) == 2:
        kw, kh = float(kg[0]), float(kg[1])
        if abs(kw - w) < 1 and h > kh and w > h:
            # Umkehrung des Falls im Kern (4:3 -> 16:9): 16:9 ist der mittige Ausschnitt aus 4:3
            K = np.array(d["K"], float)
            K[1, 2] += (h - kh) / 2.0
            d.update(K=K.tolist(), bildgroesse=[w, h], sigma_f_rel=max(float(d.get("sigma_f_rel", 0.01)), 0.02),
                     sigma_c_px=20.0)
            hinweis = "Kalibrierung von 16:9 auf 4:3 umgerechnet (etwas ungenauer)."
    pfad = ABLAGE + "/kamera_app.json"
    with open(pfad, "w", encoding="utf-8") as f:
        json.dump(d, f)
    mk.pruefe_kamera_datei(pfad)
    return pfad, hinweis


def _umriss(erk, feld):
    """Umriss des Boards im Foto (4 Punkte)."""
    H, _ = cv2.findHomography(np.asarray(erk.obj, float)[:, :2], np.asarray(erk.ecken, float))
    if H is None:
        return []
    b, h = mk.FELDER_X * feld, mk.FELDER_Y * feld
    p = np.array([[[0, 0], [b, 0], [b, h], [0, h]]], float)
    return cv2.perspectiveTransform(p, H)[0]


ROLLE_TEXT = {"bezug": "Bezug am Boden", "boden": "liegt mit am Boden", "wand": "hängt an der Wand",
              "parallel": "liegt in anderer Höhe", "ignoriert": "wird nicht benutzt"}


def linse_exif(exif, kamera, groesse, kamera_mm=None):
    """Objektiv aus den Foto-Daten: '' = passt zur Kamera, sonst 'weitwinkel' oder 'zoom'."""
    exif = exif or {}
    if exif.get("brennweite_mm") and kamera_mm:
        q = float(exif["brennweite_mm"]) / float(kamera_mm)
        if not 0.8 < q < 1.25:
            return "weitwinkel" if q < 1 else "zoom"
    if exif.get("f35") and kamera.quelle != "exif":
        lang, kurz = max(groesse), min(groesse)
        q = float(exif["f35"]) / (float(kamera.K[0][0]) * 43.27 / math.hypot(lang, max(kurz, 0.75 * lang)))
        if not 0.75 < q < 1.35:
            return "weitwinkel" if q < 1 else "zoom"
    return ""


def foto_check(s, kamera_hinweis="", kamera_mm=None):
    """Kurzer Foto-Check für die App. Dieselben Grenzen wie Szene.ampel() im Kern (Test: tests/kern_vergleich.py)."""
    a = []

    def zeile(id_, stufe, titel, wert, tipp=""):
        a.append({"id": id_, "stufe": stufe, "titel": titel, "wert": wert, "tipp": tipp})

    n = len(s.erk.ids)
    zeile("ecken", "gut" if n >= mk.ALLE_ECKEN else "mittel" if n >= 6 else "schlecht", "Board %s" % s.key,
          "%d von %d Ecken" % (n, mk.ALLE_ECKEN), "" if n >= mk.ALLE_ECKEN else "Das Board ganz und unverdeckt ins Bild nehmen.")
    r = s.rms_px
    zeile("lage", "gut" if r <= 0.6 else "mittel" if r <= 1.5 else "schlecht", "Papier und Schärfe",
          "%s px Abweichung" % mk.zahl(r, 2), "" if r <= 0.6 else "Liegt das Papier ganz flach? Ist das Foto scharf?")
    g = s.feld_px
    zeile("groesse", "gut" if g >= 60 else "mittel" if g >= 35 else "schlecht", "Abstand",
          "%s m" % mk.zahl(s.abstand_mm / 1000.0, 1), "" if g >= 60 else "Näher heran, dann wird es genauer.")
    w = s.blickwinkel_grad
    zeile("winkel", "gut" if 25 <= w <= 70 else "schlecht" if w < 25 else "mittel", "Blickwinkel", "%.0f°" % w,
          "" if 25 <= w <= 70 else "Mehr von oben fotografieren." if w < 25 else "Etwas schräger fotografieren.")
    if not s._zusatz:
        zeile("anzahl", "mittel", "Zweites Board", "fehlt",
              "Mit einem Board sind Maße nur bis etwa 50 cm um das Board verlässlich. Board B dazulegen.")
    for key in sorted(s.boards):
        b = s.boards[key]
        if b["rolle"] == "boden":
            zeile("board_" + key, "gut", "Board %s" % key, "%s m neben %s" % (mk.zahl(b["info"]["abstand"] / 1000.0, 2), s.key))
        elif b["rolle"] == "wand":
            winkel = b["info"]["winkel"]
            gut = abs(winkel - 90.0) <= 6.0
            zeile("board_" + key, "gut" if gut else "mittel", "Board %s" % key, "ist eine Wand",
                  "" if gut else "Es steht %.0f° zum Boden statt 90°. Liegt es flach an der Wand an?" % winkel)
        elif b["rolle"] == "parallel":
            ea = getattr(s.modell, "ebenen_abstand", 0.0) or 0.0
            zeile("board_" + key, "gut", "Board %s" % key, "%s mm %s %s" % (mk.zahl(abs(ea), 0), "über" if ea > 0 else "unter", s.key))
            if b["info"]["winkel"] > 1.0:
                zeile("neigung_" + key, "mittel", "Neigung", "%s°" % mk.zahl(b["info"]["winkel"], 1),
                      "Liegen beide Boards flach?")
        elif b["rolle"] == "ignoriert":
            grund, info = b["grund"]
            tipp = {"erhoeht": "Es liegt in anderer Höhe als Board %s. Dafür beim Messen unter „Mehr“ den Schalter „Ein Board "
                               "oben, eins unten“ einschalten." % s.key,
                    "schraeg": "Es steht schräg. Es muss flach liegen oder senkrecht hängen.",
                    "passt_nicht": "Es passt nicht zu Board %s. Liegt es flach und ist nicht verrutscht?" % s.key,
                    }.get(grund, "Seine Lage ist nicht eindeutig. Näher heran und etwas schräger fotografieren.")
            zeile("board_" + key, "mittel", "Board %s" % key, "nicht benutzt", tipp)
    if linse_pruefen(s) or linse_exif(Z.get("exif"), s.kamera, s.rohgroesse, kamera_mm):
        zeile("linse", "schlecht", "Objektiv", "passt nicht",
              "Das Foto ist mit einem anderen Objektiv oder mit Zoom entstanden%s. Alle Maße wären falsch. Bitte mit 1× aufnehmen."
              % (" als die Kalibrierung" if s.kamera.kalibriert else ""))
    if s.kamera.kalibriert:
        zeile("kamera", "gut", "Kamera", "kalibriert", kamera_hinweis)
    else:
        zeile("kamera", "mittel", "Kamera", "nicht kalibriert", kamera_hinweis or "Höhen sind dadurch ungenauer. Einmal kalibrieren lohnt sich.")
    return a


def linse_schaetzen(s):
    """Welche Brennweite passt am besten zu den Boards im Foto? Gibt (Faktor zur benutzten, Fehler jetzt, Fehler bestenfalls).

    Ein schräg gesehenes Board verrät die Brennweite grob, auch ohne Kalibrierung. Für eine Messung ist das zu ungenau, aber
    Weitwinkel (Faktor 0,6), Hauptkamera (1) und Zoom (3) sind so sicher zu unterscheiden.
    """
    K0, dist = np.array(s.kamera.K, float), s.kamera.dist
    boards = [b["erk"] for b in s.boards.values() if len(b["erk"].ids) >= 6]
    if not boards:
        return 1.0, 0.0, 0.0

    def fehler(faktor):
        K = K0.copy()
        K[0, 0] *= faktor
        K[1, 1] *= faktor
        summe, n = 0.0, 0
        for e in boards:
            rvec, tvec = mk._pnp(e.obj, e.ecken, K, dist if abs(faktor - 1) < 0.2 else np.zeros(5))
            u, _ = cv2.projectPoints(np.asarray(e.obj, float), rvec, tvec, K, dist if abs(faktor - 1) < 0.2 else np.zeros(5))
            d = u.reshape(-1, 2) - np.asarray(e.ecken, float).reshape(-1, 2)
            summe += float((d ** 2).sum())
            n += len(d)
        return math.sqrt(summe / n)
    try:
        werte = [(fehler(q), q) for q in np.exp(np.linspace(math.log(0.4), math.log(3.5), 45))]
        jetzt = fehler(1.0)
    except (mk.BoardFehler, cv2.error):
        return 1.0, 0.0, 0.0
    best, faktor = min(werte)
    return float(faktor), jetzt, best


def linse_pruefen(s):
    """'' = Objektiv passt zur Kalibrierung, sonst 'weitwinkel' oder 'zoom'. Schlägt nur bei klaren Fällen an."""
    faktor, jetzt, best = linse_schaetzen(s)
    if jetzt < 0.7 or best > 0.55 * jetzt or 0.8 < faktor < 1.3:
        return ""
    return "weitwinkel" if faktor < 1 else "zoom"


STUFEN = ["gut", "mittel", "schlecht"]


def gesamt_stufe(zeilen):
    return STUFEN[max([STUFEN.index(z["stufe"]) for z in zeilen] + [0])]


@befehl
def foto_laden(feld_mm=58.0, kamera=None, ebenen_parallel=False):
    """Liest /tmp/foto.jpg, sucht die Boards und rechnet die Kameralage. Ohne Board: szene = None + Grund."""
    Z.update(roh=None, szene=None, grau=None, zug=None)
    roh, ori, exif = mk.lade_bild(FOTO_DATEI)
    h, w = roh.shape[:2]
    Z.update(roh=roh, ori=ori, exif=exif, groesse=(w, h), grau=fg.grau_bild(roh))
    return dict({"bildgroesse": [w, h], "ori": ori}, **analysieren(feld_mm, kamera, ebenen_parallel))


@befehl
def analysieren(feld_mm=58.0, kamera=None, ebenen_parallel=False):
    """Kameralage neu rechnen (z. B. andere Kalibrierung), Foto bleibt geladen."""
    mk.EBENEN_PARALLEL = bool(ebenen_parallel)
    Z["szene"], Z["zug"] = None, None
    pfad, hinweis = _kamera_datei(kamera, Z["groesse"])
    try:
        s = mk.analysiere_foto(Z["roh"], Z["exif"], float(feld_mm), pfad or ABLAGE + "/keine_kamera.json")
    except mk.BoardFehler as e:
        return {"szene": None, "grund": str(e).split("\n")[0]}
    if kamera and not s.kamera.kalibriert:
        hinweis = "Die Kalibrierung „%s“ passt nicht zu diesem Bildformat. Die Kamera wird geschätzt." % kamera.get("name", "Kamera")
    Z["szene"] = s
    zeilen = foto_check(s, hinweis, (kamera or {}).get("brennweite_mm"))
    return {"szene": {"key": s.key, "stufe": gesamt_stufe(zeilen), "check": zeilen, "abstand_mm": s.abstand_mm,
                      "winkel": s.blickwinkel_grad, "feld_mm": s.feld_mm, "kalibriert": s.kamera.kalibriert,
                      "auto_waende": sorted(s.modell.auto_waende), "ebenen_hoehe": mk.ebenen_hoehe(s.modell),
                      "n_boards": 1 + len(s._zusatz),
                      "boards": [{"key": k, "rolle": b["rolle"], "text": ROLLE_TEXT[b["rolle"]],
                                  "umriss": _umriss(b["erk"], s.feld_mm)} for k, b in sorted(s.boards.items())]}}


def _szene():
    if Z["szene"] is None:
        raise mk.MessFehler("In diesem Foto wurde kein Board erkannt. Bitte ein neues Foto aufnehmen.")
    return Z["szene"]


# ----------------------------------------------------------------------
# Messen
# ----------------------------------------------------------------------
def _quader_linien(m):
    """Kanten eines gemessenen Möbels: [x0, y0, x1, y1, sichtbar] (wie messen.App.quader_linien)."""
    md = _szene().modell
    ecken = mk.moebel_ecken_allg(md, m["art"], m["punkte"], m.get("hoehe_hand"), m.get("board_oben", False))
    pix, tiefe = md.projiziere(ecken)
    sicht = mk.quader_kanten_sichtbar(ecken, md.C)
    return [[pix[i][0], pix[i][1], pix[j][0], pix[j][1], bool(s)]
            for (i, j), s in zip(mk.QUADER_KANTEN, sicht) if tiefe[i] > 0 and tiefe[j] > 0]


def _masskanten(m, masse):
    """Die drei angeklickten Kanten mit ihrem Namen: {breite: [x0, y0, x1, y1], tiefe: ..., hoehe: ...} für die Beschriftung im Foto."""
    md = _szene().modell
    ecken = mk.moebel_ecken_allg(md, m["art"], m["punkte"], m.get("hoehe_hand"), m.get("board_oben", False))
    pix, tiefe = md.projiziere(ecken)
    eins, zwei = float(np.linalg.norm(ecken[5] - ecken[4])), float(np.linalg.norm(ecken[7] - ecken[4]))
    erste_breite = abs(eins - masse["breite"]) + abs(zwei - masse["tiefe"]) <= abs(zwei - masse["breite"]) + abs(eins - masse["tiefe"])
    k = {"breite": (4, 5) if erste_breite else (4, 7), "tiefe": (4, 7) if erste_breite else (4, 5), "hoehe": (0, 4)}
    return {n: [pix[i][0], pix[i][1], pix[j][0], pix[j][1]] for n, (i, j) in k.items() if tiefe[i] > 0 and tiefe[j] > 0}


def _board_lage_pruefen(m):
    """Stehen die oberen Kanten schief, mit der anderen Board-Lage aber fast rechtwinklig? Dann war wohl die Lage falsch gewählt."""
    md = _szene().modell
    if m["art"] != "moebel" or mk.ebenen_hoehe(md) is not None:
        return None
    try:
        jetzt = mk.moebel_ecken(md, m["punkte"], m.get("hoehe_hand"), m.get("board_oben", False))
        anders = mk.moebel_ecken(md, m["punkte"], m.get("hoehe_hand"), not m.get("board_oben", False))
    except mk.MessFehler:
        return None
    if jetzt[5] > 8 and anders[5] < 0.35 * jetzt[5] and 100 < anders[3] < 3000:
        return "Mit der Einstellung „%s“ passen die Ecken besser. Bitte unten prüfen." % ("Board am Boden" if m.get("board_oben") else "Board auf Möbel")
    return None


def _lot(m, waende):
    """Lot vom Bodenpunkt auf die Wandlinie (Abstand zur Wand)."""
    md = _szene().modell
    a = mk.boden_punkt(md, m["punkte"][0])
    c, u = mk.wand_linie(md, waende[m["wand"]])
    n = np.array([-u[1], u[0]])
    fuss = a - n * float(n @ (a - c))
    pix, tiefe = md.projiziere(np.array([[fuss[0], fuss[1], 0.0]]))
    return None if tiefe[0] <= 0 else [m["punkte"][0][0], m["punkte"][0][1], pix[0][0], pix[0][1]]


def _wand_von(m, waende):
    w = m.get("wand")
    return None if w is None or not (0 <= w < len(waende)) else waende[w]


# Zuschlag auf das ± bei mehreren Boards, bestimmt am Praxistest mit Zollstock (53 Strecken, 5 Objekte, Dezember 2026):
# ohne Zuschlag lagen 70 % der Fehler in ±, damit 96 % (94 % an Objekten, die nicht in die Anpassung eingingen).
# Mit einem Board waren es schon ohne Zuschlag 94 %.
PM_FAKTOR, PM_LAENGE, PM_FEST = 1.5, 0.005, 3.0


def ehrliches_pm(u, laenge, s):
    return u if u is None or not s._zusatz else math.sqrt((PM_FAKTOR * u) ** 2 + (PM_LAENGE * laenge) ** 2 + PM_FEST ** 2)


def _rechne(m, waende, genau=True):
    s = _szene()
    aus = {"erg": None, "fehler": None, "linien": [], "lot": None}
    try:
        e = mk.berechne(m["art"], m["punkte"], _wand_von(m, waende), s, genau, hoehe_hand=m.get("hoehe_hand"),
                        board_oben=m.get("board_oben", False))
        e["hinweise"] = [sauber(h) for h in e.get("hinweise", [])]
        e["unsicher"] = ehrliches_pm(e.get("unsicher"), e["laenge"], s)
        for n, u in (e.get("unsicher_masse") or {}).items():
            if not (n == "hoehe" and e.get("hoehe_hand")):                   # Zollstockmaß bleibt, wie es ist
                e["unsicher_masse"][n] = ehrliches_pm(u, e["masse"][n], s)
        aus["erg"] = e
        if m["art"] in MOEBEL_ARTEN:
            aus["linien"] = _quader_linien(m)
            aus["kanten"] = _masskanten(m, e["masse"])
            rat = _board_lage_pruefen(m) if genau else None
            if rat:
                e["hinweise"].insert(0, rat)
        elif m["art"] == "wandabstand":
            aus["lot"] = _lot(m, waende)
    except mk.MessFehler as e:
        aus["fehler"] = sauber(str(e))
    return aus


@befehl
def berechne(messungen, waende, genau=True):
    """Alle übergebenen Messungen auswerten. Fehler einzelner Messungen stehen bei der Messung."""
    return [_rechne(m, waende, genau) for m in messungen]


@befehl
def pruefe_teil(punkte, board_oben=False):
    """Sofort-Prüfung beim Möbelmessen (2 oder 3 Punkte). Wirft MessFehler mit Erklärung."""
    mk.moebel_pruefe_teil(_szene().modell, punkte, board_oben)
    return True


@befehl
def pruefe_wand(punkte):
    mk.wand_linie(_szene().modell, punkte)
    return True


@befehl
def wand_linien(waende):
    """Zum Zeichnen: je Wand Boden-Linie (2 Bildpunkte) und bei Board-Wänden der Umriss."""
    md = _szene().modell
    liste = []
    for w in waende:
        eintrag = {"strecke": None, "umriss": None}
        if w.get("auto"):
            a = md.auto_waende.get(w["auto"])
            if a is not None:
                P = np.array([[a["c"][0] + s * a["u"][0], a["c"][1] + s * a["u"][1], 0.0] for s in (-500.0, 500.0)])
                pix, tiefe = md.projiziere(P)
                if (tiefe > 0).all():
                    eintrag["strecke"] = pix
                pix, tiefe = md.projiziere(a["ecken"])
                if (tiefe > 0).all():
                    eintrag["umriss"] = pix
        elif len(w.get("punkte", [])) >= 2:
            eintrag["strecke"] = w["punkte"][:2]
        liste.append(eintrag)
    return liste


@befehl
def zeiger(x, y, radius=20.0, fang=True, art=None, offen=(), wand=None, waende=(), board_oben=False):
    """Alles, was sich mit dem Fadenkreuz ändert: Fangpunkt und (beim letzten Punkt) die Vorschau."""
    s = _szene()
    w, h = Z["groesse"]
    aus = {"fang": None, "vorschau": None}
    p = [float(x), float(y)]
    if fang and 0 <= x <= w - 1 and 0 <= y <= h - 1:
        try:
            t = fg.fang_lokal(Z["grau"], p, min(80.0, max(3.0, float(radius))))
        except (cv2.error, ValueError, IndexError):
            t = None
        if t is not None:
            aus["fang"] = {"punkt": t["punkt"], "art": t["art"], "seg": (t["segmente"] or [None])[0]}
            p = list(t["punkt"])
    if art and offen is not None:
        m = {"art": art, "punkte": list(offen) + [p], "wand": wand, "board_oben": board_oben}
        try:
            e = mk.berechne_roh(art, m["punkte"], _wand_von(m, waende), s.modell, None, board_oben)
            aus["vorschau"] = {"laenge": e["laenge"], "masse": e.get("masse"),
                               "linien": _quader_linien(m) if art in MOEBEL_ARTEN else []}
        except (mk.MessFehler, IndexError, ValueError):
            pass
    return aus


# ----------------------------------------------------------------------
# Objekte (Platzhalter-Möbel) - dieselbe Logik wie werkzeuge.py, ohne Fenster
# ----------------------------------------------------------------------
def _hindernisse(zustand, i=None):
    md = _szene().modell
    koerper = zustand["koerper"]
    quelle = koerper[i].get("quelle") if i is not None and 0 <= i < len(koerper) else None
    liste = []
    for nr, m in enumerate(zustand["messungen"]):
        if m.get("art") not in MOEBEL_ARTEN or (quelle and m.get("mid") == quelle):
            continue
        h = mk.hindernis_aus_messung(md, m, "Möbel %d" % (nr + 1))
        if h is not None:
            liste.append(h)
    for j, k in enumerate(koerper):
        if j != i:
            liste.append(mk.hindernis_aus_koerper(k, j))
    return liste


def _waende(zustand):
    liste = []
    for w in zustand["waende"]:
        try:
            c, u = mk.wand_linie(_szene().modell, w)
        except mk.MessFehler:
            continue
        liste.append((c, u, w.get("name", "Wand")))
    return liste


def _umgebung(zustand, i):
    return _hindernisse(zustand, i), _waende(zustand), _szene().modell.C[:2]


def _boden_bei(p, z=0.0):
    """Punkt (x, y in mm) in der waagerechten Ebene z über dem Boden unter einem Bildpunkt oder None."""
    md = _szene().modell
    try:
        return mk.boden_punkt(md, p) if not z else mk._auf_hoehe(md, p, float(z))[:2].copy()
    except mk.MessFehler:
        return None


def _mit(k, alt):
    """pruefe_koerper kennt nur die Felder des Kerns; Kennung und Auge der App bleiben erhalten."""
    for f in ("oid", "aus"):
        if f in alt:
            k[f] = alt[f]
    return k


@befehl
def objekt_neu(zustand, daten=None, bei=None):
    """Neues Objekt auf den Boden stellen, möglichst an die Bildstelle 'bei'."""
    koerper = zustand["koerper"]
    d = {"name": "Objekt %d" % (len(koerper) + 1), "b": 200.0, "t": 200.0, "h": 200.0,
         "farbe": mk.KOERPER_FARBEN[len(koerper) % len(mk.KOERPER_FARBEN)][1]}
    d.update(daten or {})
    if "x" not in d or "y" not in d:
        f = _boden_bei(bei) if bei else None
        if f is None or np.linalg.norm(f) > 8000:
            f = np.array([145.0, 600.0])
        d["x"], d["y"] = float(f[0]), float(f[1])
    k = _mit(mk.pruefe_koerper(d), d)
    k["oid"] = uuid.uuid4().hex[:10]
    kontakt = []
    if zustand.get("kollision", True):
        zustand = dict(zustand, koerper=koerper + [k])
        hind, waende, cam = _umgebung(zustand, len(koerper))
        neu, kontakt = mk.kollision_aufloesen(k, hind, waende, cam)
        k = _mit(neu, k)
    return {"objekt": k, "kontakt": kontakt}


@befehl
def objekt_aendern(zustand, i, werte):
    """Maße, Drehung, Farbe, Name oder Höhe ändern; mit Kollision wird es aus Möbeln und Wänden geschoben."""
    alt = zustand["koerper"][i]
    neu = _mit(mk.pruefe_koerper(dict(alt, **werte)), alt)
    kontakt = []
    if zustand.get("kollision", True):
        hind, waende, cam = _umgebung(zustand, i)
        if "z" in werte and float(werte["z"]) < float(alt.get("z", 0.0)):      # absenken: auf Möbel darunter landen
            boden = mk.stuetz_hoehe(alt, hind, bis=float(alt.get("z", 0.0)) + mk.KONTAKT_TOL)
            neu["z"] = max(neu["z"], boden)
        res, kontakt = mk.kollision_aufloesen(neu, hind, waende, cam)
        neu = _mit(res, neu)
    return {"objekt": neu, "kontakt": kontakt}


@befehl
def objekt_auf_moebel(zustand, i):
    hind, waende, cam = _umgebung(zustand, i)
    alt = zustand["koerper"][i]
    neu, name = mk.auf_hindernis_stellen(alt, hind, waende, cam)
    if neu is None:
        raise mk.MessFehler("Kein Möbel in der Nähe (bis 60 cm). Zuerst ein Möbel messen und das Objekt danebenschieben.")
    return {"objekt": _mit(neu, alt), "auf": name}


def _bewegen(alle, i, ziel, umgebung, getragen, kollision=True):
    """Wie werkzeuge._koerper_bewegen: gleitet an Hindernissen, fällt von der Möbelkante herunter."""
    k = alle[i]
    if not kollision:
        return dict(k, x=float(ziel[0]), y=float(ziel[1])), []
    hind, waende, cam = umgebung
    neu, beruehrt = mk.koerper_schieben(k, ziel, hind, waende, cam)
    if getragen and not mk.steht_auf(neu, hind):
        neu["z"] = mk.stuetz_hoehe(neu, hind, bis=float(neu["z"]) + mk.KONTAKT_TOL)
        neu, b2 = mk.kollision_aufloesen(neu, hind, waende, cam)
        beruehrt = beruehrt + [b for b in b2 if b not in beruehrt]
    return _mit(neu, k), beruehrt


@befehl
def zug_start(zustand, i, p):
    """Objekt i mit dem Finger greifen (Bildpunkt p)."""
    k = copy.deepcopy(zustand["koerper"][i])
    koll = bool(zustand.get("kollision", True))
    umg = _umgebung(zustand, i) if koll else None
    z = float(k.get("z", 0.0) or 0.0)
    Z["zug"] = {"k": k, "umg": umg, "koll": koll, "z": z, "f0": _boden_bei(p, z), "p0": (k["x"], k["y"]),
                "getragen": bool(umg) and mk.steht_auf(k, umg[0])}
    return True


@befehl
def zug(p):
    """Finger ist jetzt bei p. Gibt das verschobene Objekt zurück."""
    g = Z["zug"]
    if g is None:
        return None
    f = _boden_bei(p, g["z"])
    kontakt = []
    if f is not None and g["f0"] is not None and np.linalg.norm(f) < 12000:
        ziel = (g["p0"][0] + f[0] - g["f0"][0], g["p0"][1] + f[1] - g["f0"][1])
        g["k"], kontakt = _bewegen([g["k"]], 0, ziel, g["umg"], g["getragen"], g["koll"])
        z = float(g["k"].get("z", 0.0) or 0.0)
        if abs(z - g["z"]) > 1e-6:                       # vom Möbel gerutscht: Finger jetzt in der neuen Ebene
            g.update(z=z, f0=_boden_bei(p, z), p0=(g["k"]["x"], g["k"]["y"]))
            g["getragen"] = mk.steht_auf(g["k"], g["umg"][0]) if g["umg"] else False
    return {"objekt": g["k"], "kontakt": kontakt, "bild": koerper_bild([g["k"]])[0]}


@befehl
def objekt_schritt(zustand, i, dx, dy, mm=10.0, ori=1):
    """Objekt um mm Millimeter in Bildrichtung (dx, dy der Anzeige) schieben."""
    k = zustand["koerper"][i]
    md = _szene().modell
    pix, tiefe = md.projiziere(mk.koerper_ecken(k, md.hoch[2]))
    if tiefe.min() <= 1.0:
        raise mk.MessFehler("Das Objekt liegt hinter der Kamera.")
    gr = Z["groesse"]
    mitte = np.array(mk.roh_zu_anzeige(pix[:4].mean(axis=0), gr, ori))
    a = _boden_bei(mk.anzeige_zu_roh(mitte, gr, ori))
    b = _boden_bei(mk.anzeige_zu_roh(mitte + np.array([dx, dy], float) * 40.0, gr, ori))
    if a is None or b is None or np.linalg.norm(b - a) < 1e-6:
        return {"objekt": k, "kontakt": []}
    v = (b - a) / np.linalg.norm(b - a) * float(mm)
    koll = bool(zustand.get("kollision", True))
    umg = _umgebung(zustand, i) if koll else None
    neu, kontakt = _bewegen(zustand["koerper"], i, (k["x"] + v[0], k["y"] + v[1]), umg,
                            koll and mk.steht_auf(k, umg[0]), koll)
    return {"objekt": neu, "kontakt": kontakt}


@befehl
def objekt_aus_messung(messung, name="Möbel"):
    """Gemessenes Möbel als verschiebbares Objekt (stößt nicht an die eigene Messung)."""
    k = mk.koerper_aus_quader(_szene().modell, messung["punkte"], name, art=messung["art"],
                              hoehe_hand=messung.get("hoehe_hand"), board_oben=messung.get("board_oben", False))
    if messung.get("mid"):
        k["quelle"] = messung["mid"]
    return k


@befehl
def koerper_bild(koerper):
    """Zeichendaten je Objekt: sichtbare Flächen mit Farbton, Kanten, 8 Ecken im Foto (wie mk.zeichne_koerper)."""
    md = _szene().modell
    licht = np.array([-0.45, -0.75, 0.0])
    aus = []
    for k in koerper:
        ecken = mk.koerper_ecken(k, md.hoch[2])
        pix, tiefe = md.projiziere(ecken)
        eintrag = {"abstand": float(np.linalg.norm(np.array([k["x"], k["y"], 0.0]) - md.C)), "flaechen": [], "kanten": [],
                   "ecken": None}
        if tiefe.min() > 1.0:
            q = np.clip(pix, -30000, 30000)
            eintrag["ecken"] = q
            mitte = ecken.mean(axis=0)
            farbe = mk._farbe_bgr(k.get("farbe", mk.KOERPER_FARBEN[0][1]))
            kanten = set()
            for nr, fl in enumerate(mk.KOERPER_FLAECHEN):
                P = ecken[list(fl)]
                n = np.cross(P[1] - P[0], P[2] - P[0])
                fm = P.mean(axis=0)
                if n @ (fm - mitte) < 0:
                    n = -n
                if n @ (fm - md.C) >= 0:
                    continue
                n = n / np.linalg.norm(n)
                ton = farbe * 0.86 + 255.0 * 0.14 if nr == 1 else farbe * (0.66 + 0.26 * max(0.0, float(n @ licht)))
                b_, g_, r_ = [int(round(min(255.0, max(0.0, v)))) for v in ton]
                eintrag["flaechen"].append({"punkte": q[list(fl)], "farbe": "#%02x%02x%02x" % (r_, g_, b_)})
                for j in range(4):
                    kanten.add(tuple(sorted((fl[j], fl[(j + 1) % 4]))))
            eintrag["kanten"] = sorted(kanten)
        aus.append(eintrag)
    return aus


# ----------------------------------------------------------------------
# Live-Erkennung (kleines Vorschaubild der Kamera)
# ----------------------------------------------------------------------
_SUCHER = {}


def _live_sucher():
    if not _SUCHER:
        dp = mk._detektor_parameter()
        dp.adaptiveThreshWinSizeStep = 4             # feiner als am Foto: die Marker sind in der Vorschau klein
        _SUCHER["det"] = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(getattr(cv2.aruco, mk.WOERTERBUCH)), dp)
        punkte, _SUCHER["boards"] = {}, {}
        for key in mk.BOARD_KEYS:
            b = _SUCHER["boards"][key] = mk.erzeuge_board(mk.FELD_NENN_MM, key)
            for i, o in zip(np.asarray(b.getIds()).ravel(), b.getObjPoints()):
                punkte[int(i)] = (key, np.asarray(o, float).reshape(4, 3))
        _SUCHER["punkte"] = punkte
    return _SUCHER["det"], _SUCHER["punkte"]


def live_grau(grau, f_rel=None):
    """Boards in einem Vorschaubild. Gibt Umriss, Blickwinkel, Abstand, Himmelsrichtung und Drehung zurück."""
    h, w = grau.shape[:2]
    det, punkte = _live_sucher()
    mc, mi, _ = det.detectMarkers(grau)
    gruppen = {}
    vorhanden = set() if mi is None else set(int(i) for i in np.asarray(mi).ravel())
    for key, b in _SUCHER["boards"].items():
        if not any(punkte[i][0] == key for i in vorhanden if i in punkte):
            continue
        for c, i in zip(*mk._echte_marker(b, mc, mi)):       # ohne Spiegelbilder
            i = int(np.ravel(i)[0])
            g = gruppen.setdefault(key, {"obj": [], "img": [], "ids": set()})
            g["ids"].add(i)
            g["obj"].append(punkte[i][1])
            g["img"].append(np.asarray(c, float).reshape(4, 2))
    f = float(f_rel or F_REL) * max(w, h)
    K = np.array([[f, 0, (w - 1) / 2.0], [0, f, (h - 1) / 2.0], [0, 0, 1.0]])
    feld = mk.FELD_NENN_MM
    b, t = mk.FELDER_X * feld, mk.FELDER_Y * feld
    rand = np.array([[[0, 0], [b, 0], [b, t], [0, t]]], float)
    mitte = np.array([b / 2, t / 2, 0.0])
    boards, lagen = [], {}
    for key in sorted(gruppen):
        g = gruppen[key]
        if len(g["ids"]) < 2:
            continue
        obj, img = np.vstack(g["obj"]), np.vstack(g["img"])
        H, _ = cv2.findHomography(obj[:, :2], img)
        if H is None:
            continue
        um = cv2.perspectiveTransform(rand, H)[0]
        if not np.isfinite(um).all():
            continue
        try:
            rvec, tvec = mk._pnp(obj, img, K, np.zeros(5))
        except (mk.BoardFehler, cv2.error):
            continue
        R = cv2.Rodrigues(rvec)[0]
        C = (-R.T @ np.reshape(tvec, (3, 1))).ravel()
        v = C - mitte
        l = float(np.linalg.norm(v))
        x_achse = um[1] - um[0]
        hoch = R @ np.array([0.0, 0.0, math.copysign(1.0, C[2])])       # „oben“ im Raum, gesehen in der Kamera
        m = 0.006 * max(w, h)
        boards.append({"key": key, "umriss": um / np.array([w, h], float), "marker": len(g["ids"]),
                       "ganz": bool(len(g["ids"]) >= mk.MARKER_PRO_BOARD and um[:, 0].min() > m and um[:, 1].min() > m
                                    and um[:, 0].max() < w - m and um[:, 1].max() < h - m),
                       "winkel": math.degrees(math.asin(min(1.0, abs(v[2]) / max(l, 1e-6)))), "abstand_mm": l,
                       "richtung": math.degrees(math.atan2(v[1], v[0])) % 360.0,
                       "drehung": math.degrees(math.atan2(x_achse[1], x_achse[0])), "oben": [hoch[0], hoch[1]],
                       "feld_rel": float(0.5 * (np.linalg.norm(um[1] - um[0]) / 5.0 + np.linalg.norm(um[3] - um[0]) / 3.0)) / max(w, h),
                       "mitte": 0.5 * (um.max(axis=0) + um.min(axis=0)) / np.array([w, h], float),
                       "groesse": (um.max(axis=0) - um.min(axis=0)) / np.array([w, h], float)})
        lagen[key] = (H, C, cv2.perspectiveTransform(mitte[None, None, :2], H)[0, 0])
    if "A" in lagen and "B" in lagen:       # Standort rund um die Mitte zwischen A und B (für die Kalibrierung)
        H, C, _ = lagen["A"]
        b_mitte = cv2.perspectiveTransform(lagen["B"][2][None, None], np.linalg.inv(H))[0, 0]
        v = C[:2] - 0.5 * (mitte[:2] + b_mitte)
        next(b for b in boards if b["key"] == "A")["richtung_paar"] = math.degrees(math.atan2(v[1], v[0])) % 360.0
    return {"boards": boards, "breite": w, "hoehe": h}


@befehl
def live(w, h, puffer=None, f_rel=None):
    rgba = np.frombuffer(puffer, np.uint8).reshape(int(h), int(w), 4)
    return live_grau(cv2.cvtColor(rgba, cv2.COLOR_RGBA2GRAY), f_rel)


# ----------------------------------------------------------------------
# Kalibrierung (rechnet mit kalibrieren.py)
# ----------------------------------------------------------------------
def _nenn_kamera(form):
    """Hauptkamera 1× mit der üblichen Brennweite (noch ohne Kalibrierung)."""
    h, w = form[:2]
    f = F_REL * max(w, h)
    return mk.Kamera([[f, 0, (w - 1) / 2.0], [0, f, (h - 1) / 2.0], [0, 0, 1]], np.zeros(5), "schaetzung", 0.12, 0.01 * max(w, h))


@befehl
def kalib_foto():
    """Boards in einem Kalibrierfoto (/tmp/kalib.jpg) suchen. Nur die Ecken werden behalten, nicht das Foto."""
    roh, ori, exif = mk.lade_bild(KALIB_DATEI)
    erks = mk.erkenne_alle_boards(roh, mk.FELD_NENN_MM)
    gut = {k: e for k, e in erks.items() if len(e.ids) >= 6}
    if not gut:
        raise mk.BoardFehler("Das Board ist im Foto nicht scharf oder nicht ganz zu sehen. Bitte noch einmal.")
    grau = fg.grau_bild(roh)
    s = mk.Szene((roh.shape[1], roh.shape[0]), next(iter(gut.values())).board, next(iter(gut.values())), _nenn_kamera(roh.shape))
    if linse_pruefen(s) or linse_exif(exif, s.kamera, (roh.shape[1], roh.shape[0])):
        raise mk.BoardFehler("Das Foto ist nicht mit der Hauptkamera (1×) entstanden. Bitte Zoom auf 1× stellen.")
    return {"groesse": [roh.shape[1], roh.shape[0]], "ori": ori, "f35": exif.get("f35"), "exif": {k: v for k, v in exif.items()
            if isinstance(v, (int, float, str))}, "schaerfe": _schaerfe(grau, gut),
            "boards": [{"key": k, "ids": e.ids, "ecken": e.ecken, "marker": e.n_marker} for k, e in sorted(gut.items())]}


def _schaerfe(grau, erks):
    """Breite der Hell-Dunkel-Übergänge am Board in Pixeln relativ zur Feldgröße (klein = scharf)."""
    werte = []
    for e in erks.values():
        x0, y0 = np.floor(e.ecken.min(axis=0)).astype(int)
        x1, y1 = np.ceil(e.ecken.max(axis=0)).astype(int)
        g = grau[max(0, y0):y1 + 1, max(0, x0):x1 + 1].astype(np.float32)
        if g.size < 400:
            continue
        gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0) / 8.0, cv2.Sobel(g, cv2.CV_32F, 0, 1) / 8.0
        steil = float(np.percentile(np.hypot(gx, gy), 99))
        hub = float(np.percentile(g, 95) - np.percentile(g, 5))
        werte.append(hub / max(steil, 1e-3))
    return float(np.median(werte)) if werte else None


@befehl
def kalib_rechnen(aufnahmen):
    """aufnahmen: Liste der gemerkten kalib_foto()-Ergebnisse (mit 'name', 'runde'). Gibt Bewertung + Kamera zurück."""
    boards = {k: mk.erzeuge_board(mk.FELD_NENN_MM, k) for k in mk.BOARD_KEYS}
    zaehler = {}
    for a in aufnahmen:
        zaehler[tuple(a["groesse"])] = zaehler.get(tuple(a["groesse"]), 0) + 1
    if not zaehler:
        raise mk.MessFehler("Es gibt noch keine Kalibrierfotos.")
    groesse = max(zaehler, key=zaehler.get)
    fotos, paare, exif = [], [], None
    for a in aufnahmen:
        if tuple(a["groesse"]) != groesse:
            continue
        exif = exif or a.get("exif") or {}
        erks = {}
        for b in a["boards"]:
            e = mk._erkennung_bauen(boards[b["key"]], b["key"], np.asarray(b["ecken"], float).reshape(-1, 2),
                                    np.asarray(b["ids"], int), b.get("marker", 7), 1.0, False)
            erks[b["key"]] = e
            f = kb.Foto()
            f.name, f.erk, f.ori, f.board = "%s (Board %s)" % (a["name"], b["key"]), e, a.get("ori", 1), b["key"]
            fotos.append(f)
        if "A" in erks and "B" in erks:
            paare.append((a["name"], erks["A"], erks["B"]))
    if len(fotos) < 10:
        raise mk.MessFehler("Erst %d brauchbare Aufnahmen. Mindestens 10, besser alle 30." % len(fotos))
    still = lambda *_: None
    res, verwendet, aussortiert = kb.kalibriere_fotos(fotos, groesse, exif, still)
    stufe, _ = kb.bewertung(res, verwendet, groesse)
    pruef = kb.gegenpruefung(paare, res, groesse, still)
    if pruef["stufe"] != "gut" and stufe == "gut":
        stufe = "mittel"
    zellen, _, _ = kb.abdeckung(verwendet, groesse)
    weit = sum(1 for t in res["tvecs"] if float(np.linalg.norm(t)) >= 1000.0)
    schraeg = sum(1 for r in res["rvecs"] if math.degrees(math.acos(min(1.0, abs(cv2.Rodrigues(r)[0][2, 2])))) >= 15)
    n, rms = len(verwendet), res["rms"]
    fein = pruef["fein"]
    punkte = [
        {"titel": "Aufnahmen", "wert": "%d Boards" % n, "stufe": "gut" if n >= 20 else "mittel" if n >= 10 else "schlecht",
         "tipp": "" if n >= 20 else "Mit allen 30 Fotos wird es genauer."},
        {"titel": "Restfehler", "wert": "%s px" % mk.zahl(rms, 2), "stufe": "gut" if rms <= 0.5 else "mittel" if rms <= 1.0 else "schlecht",
         "tipp": "" if rms <= 0.5 else "Boards ganz glatt aufkleben und das Handy ruhig halten."},
        {"titel": "Bildbereiche", "wert": "%d von 9" % zellen, "stufe": "gut" if zellen >= 8 else "mittel",
         "tipp": "" if zellen >= 8 else "Das Board öfter an den Bildrand legen (Runde 1 und 2)."},
        {"titel": "Schräge Aufnahmen", "wert": "%d von %d" % (schraeg, n), "stufe": "gut" if schraeg >= 0.5 * n else "mittel",
         "tipp": "" if schraeg >= 0.5 * n else "Mehr von schräg oben fotografieren."},
        {"titel": "Aus Messabstand", "wert": "%d ab 1 m" % weit, "stufe": "gut" if weit >= 6 else "mittel",
         "tipp": "" if weit >= 6 else "Runde 3 mit etwa 1,5 m Abstand fehlt noch."}]
    k = pruef["kippung"]
    if k is None:
        punkte.append({"titel": "Gegenprüfung A und B", "wert": "fehlt", "stufe": "mittel",
                       "tipp": "Dafür in Runde 3 beide Boards ins Bild nehmen."})
    else:
        punkte.append({"titel": "Gegenprüfung A und B", "wert": "%s° Kippung" % mk.zahl(k, 2),
                       "stufe": "gut" if k <= 0.4 else "mittel" if k <= 0.8 else "schlecht",
                       "tipp": "" if k <= 0.4 else "Unter 0,4° ist sehr gut. Liegen beide Boards ganz flach?"})
    # Schlechte Aufnahmen machen die Kalibrierung unbrauchbar. Nur eine zu große Kippung (letzter Punkt) wird gemeldet,
    # bleibt aber speicherbar: mit zwei Boards im Messfoto gleicht der Kern sie aus (siehe kalibrieren.gegenpruefung).
    if any(p["stufe"] == "schlecht" for p in punkte[:-1]):
        stufe = "schlecht"
    pfad = ABLAGE + "/kamera_neu.json"
    if os.path.isfile(pfad):
        os.remove(pfad)
    daten = mk.speichere_kamera(res, groesse, n, pfad)
    if exif.get("brennweite_mm"):
        daten["brennweite_mm"] = exif["brennweite_mm"]          # woran das Objektiv später erkannt wird
    return {"stufe": stufe, "punkte": punkte, "kamera": daten, "aussortiert": len(aussortiert),
            "fein": fein["prozent"] if fein and fein["anwenden"] else 0.0,
            "verwendet": n, "sigma_f_prozent": 100 * res["sigma_f_rel"]}


@befehl
def kamera_pruefen(kamera):
    """Eine geladene Kalibrierdatei prüfen (Format wie kamera.json vom PC)."""
    pfad = ABLAGE + "/kamera_pruefen.json"
    with open(pfad, "w", encoding="utf-8") as f:
        json.dump(kamera, f)
    try:
        d = mk.pruefe_kamera_datei(pfad)
    except mk.MessFehler:
        raise mk.MessFehler("Das ist keine gültige Kalibrierdatei. Gebraucht wird eine JSON-Datei aus dieser App oder vom PC-Programm.")
    return {"bildgroesse": d.get("bildgroesse"), "f35": d.get("f35_aequivalent_mm"), "datum": d.get("datum"),
            "fehler_px": d.get("fehler_px"), "anzahl_fotos": d.get("anzahl_fotos")}


@befehl
def info():
    return {"opencv": cv2.__version__, "numpy": np.__version__, "farben": mk.KOERPER_FARBEN, "feld_nenn_mm": mk.FELD_NENN_MM}
