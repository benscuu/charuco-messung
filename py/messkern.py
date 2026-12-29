# -*- coding: utf-8 -*-
"""
messkern.py - Rechenkern für die ChArUco-Messung (ohne Oberflaeche).

Hier steckt die ganze Geometrie:
  * Foto laden (auch mit Umlauten/Leerzeichen im Pfad), EXIF lesen (Drehung, Brennweite)
  * ChArUco-Board finden, Kameralage (Pose) berechnen
  * Messungen: Strecke am Boden, Höhe, Strecke an einer Wand, Abstand zur Wand
  * Genauigkeitsabschaetzung (Monte-Carlo): "+/- x mm" für jede Messung
  * Kamerakalibrierung

Koordinaten: Alle Bildpunkte werden im ROH-Bild (Sensor-Ausrichtung, so wie die Kamera es
gespeichert hat) geführt. Die Oberflaeche dreht nur die Anzeige.
Weltkoordinaten: Boardebene = Boden, Einheit Millimeter. "Hoch" zeigt zur Kamera hin.
"""
import os
import json
import math
import struct
import datetime

import numpy as np
import cv2

if not hasattr(cv2, "aruco"):
    raise ImportError("cv2.aruco fehlt (opencv-contrib-python installieren)")

ORDNER = os.path.dirname(os.path.abspath(__file__))
EINSTELLUNGEN_DATEI = os.path.join(ORDNER, "einstellungen.json")
KAMERA_DATEI = os.path.join(ORDNER, "kamera.json")

# ---- Board (muss zum gedruckten Board passen) ----
FELDER_X, FELDER_Y = 5, 3
FELD_NENN_MM = 58.0                       # Wert in der Druckvorlage (bei 100 % Druck)
MARKER_VERHAELTNIS = 43.0 / 58.0          # Marker / Feld
WOERTERBUCH = "DICT_4X4_50"

# ---- Genauigkeitsmodell ----
KLICK_SIGMA_PX = 0.8        # wie genau ein Klick im Foto ist (Pixel, Standardabweichung)
ECKEN_SIGMA_PX = 0.3        # Rauschen der erkannten Boardecken
MASSSTAB_SIGMA = 0.0015     # Unsicherheit der Board-Groesse (Druck/Messung), relativ
HOEHE_HAND_SIGMA = 2.0      # mm: Genauigkeit einer von Hand (Zollstock) gemessenen Möbelhöhe
HOEHE_HAND_WARNUNG = 15.0   # mm: so weit darf die Höhe aus dem Foto davon abweichen, ohne dass gewarnt wird
N_STICHPROBEN = 48
# Mit nur EINEM Board hängt die Neigung der Bodenebene empfindlich an der Kamera-Kalibrierung. An echten Fotos
# (Tisch, S25) lagen Ebenen aus zwei einzelnen Boards 1,45 Grad auseinander; das entspricht etwa 2-4 % Fehler in
# Brennweite/Verzeichnung. Diese Unsicherheit geht bei einem Board in die ±-Angabe ein.
EIN_BOARD_SIGMA_F = 0.025
EIN_BOARD_SIGMA_C = 25.0
EIN_BOARD_SIGMA_K1 = 0.03


class MessFehler(Exception):
    """Erwartbarer Fehler bei einer Messung (Text ist für den Nutzer gedacht)."""


class BildFehler(Exception):
    """Foto kann nicht geladen werden."""


class BoardFehler(Exception):
    """Board nicht gefunden / Pose nicht berechenbar."""


# ======================================================================
# Einstellungen
# ======================================================================
def standard_einstellungen():
    # 56 mm: Wert aus dem bisherigen Skript (Ausdruck war leicht verkleinert).
    return {"feld_mm": 56.0, "bestaetigt": False, "letzter_ordner": "", "kamera_datei": "",
            "json_export": False, "tabellen_export": False, "fang": True, "fangpunkte": False}


def lade_einstellungen():
    e = standard_einstellungen()
    try:
        with open(EINSTELLUNGEN_DATEI, "r", encoding="utf-8") as f:
            d = json.load(f)
        if isinstance(d, dict):
            feld = float(d.get("feld_mm", e["feld_mm"]))
            if 20.0 <= feld <= 150.0:
                e["feld_mm"] = feld
            e["bestaetigt"] = bool(d.get("bestaetigt", False))
            e["letzter_ordner"] = str(d.get("letzter_ordner", ""))
            e["kamera_datei"] = str(d.get("kamera_datei", "") or "")
            e["json_export"] = bool(d.get("json_export", False))
            e["tabellen_export"] = bool(d.get("tabellen_export", False))
            e["ebenen_parallel"] = bool(d.get("ebenen_parallel", False))
            e["fang"] = bool(d.get("fang", True))                # magnetischer Fang in messen2
            e["fangpunkte"] = bool(d.get("fangpunkte", False))   # Fangpunkte eingeblendet (Taste G)
    except Exception:
        pass
    return e


def speichere_einstellungen(e):
    try:
        with open(EINSTELLUNGEN_DATEI, "w", encoding="utf-8") as f:
            json.dump(e, f, indent=2, ensure_ascii=False)
        return True
    except OSError:
        return False


BOARD_KEYS = ("A", "B", "C", "D")          # Board A: Marker 0-6, B: 7-13, C: 14-20, D: 21-27
MARKER_PRO_BOARD = (FELDER_X * FELDER_Y) // 2


def erzeuge_board(feld_mm, key="A"):
    """ChArUco-Board. Die Boards A-D sehen gleich aus und unterscheiden sich nur in den Marker-Nummern."""
    wb = cv2.aruco.getPredefinedDictionary(getattr(cv2.aruco, WOERTERBUCH))
    nr = BOARD_KEYS.index(key)
    ids = np.arange(nr * MARKER_PRO_BOARD, (nr + 1) * MARKER_PRO_BOARD, dtype=np.int32)
    return cv2.aruco.CharucoBoard((FELDER_X, FELDER_Y), float(feld_mm),
                                  float(feld_mm) * MARKER_VERHAELTNIS, wb, ids)


# ======================================================================
# Foto laden + EXIF
# ======================================================================
def _parse_tiff(t):
    res = {}
    if len(t) < 8:
        return res
    e = "<" if t[:2] == b"II" else ">"

    def u(f, o):
        return struct.unpack(e + f, t[o:o + struct.calcsize(e + f)])

    def ifd(off, tief=0):
        if tief > 3 or off + 2 > len(t):
            return
        n = u("H", off)[0]
        for k in range(min(n, 200)):
            o = off + 2 + 12 * k
            if o + 12 > len(t):
                return
            tag, typ, cnt = u("HHI", o)
            groesse = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1}.get(typ, 1) * cnt
            vo = o + 8 if groesse <= 4 else u("I", o + 8)[0]
            if vo + 1 > len(t):
                continue
            try:
                if tag == 0x0112 and typ == 3:
                    res["orientierung"] = u("H", vo)[0]
                elif tag == 0x920A and typ == 5:
                    a, b = u("II", vo)
                    if b:
                        res["brennweite_mm"] = a / b
                elif tag == 0xA405 and typ == 3:
                    res["f35"] = float(u("H", vo)[0])
                elif tag == 0x8769 and typ == 4:
                    ifd(u("I", o + 8)[0], tief + 1)
            except struct.error:
                continue

    try:
        ifd(u("I", 4)[0])
    except struct.error:
        pass
    return res


def lese_exif(pfad):
    """Liest Drehung, Brennweite und 35-mm-Aequivalent aus einem JPEG (leeres dict, wenn nichts da)."""
    try:
        with open(pfad, "rb") as f:
            kopf = f.read(300000)
        if kopf[:2] != b"\xff\xd8":
            return {}
        i = 2
        while i + 4 <= len(kopf) and kopf[i] == 0xFF:
            marker = kopf[i + 1]
            if marker in (0xDA, 0xD9):
                break
            laenge = struct.unpack(">H", kopf[i + 2:i + 4])[0]
            if marker == 0xE1 and kopf[i + 4:i + 10] == b"Exif\x00\x00":
                return _parse_tiff(kopf[i + 10:i + 2 + laenge])
            i += 2 + laenge
    except Exception:
        pass
    return {}


def lade_bild(pfad):
    """Liefert (roh_bgr, orientierung, exif). Das Rohbild ist NICHT gedreht (Sensor-Ausrichtung)."""
    if not os.path.isfile(pfad):
        raise BildFehler("Die Datei wurde nicht gefunden:\n" + str(pfad))
    try:
        daten = np.fromfile(pfad, np.uint8)
    except OSError as e:
        raise BildFehler("Die Datei kann nicht gelesen werden (%s)." % e)
    if daten.size == 0:
        raise BildFehler("Die Datei ist leer.")
    img = cv2.imdecode(daten, cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)
    if img is None or img.size == 0:
        raise BildFehler("Die Datei konnte nicht als Bild geoeffnet werden.\n"
                         "Bitte JPG oder PNG verwenden. HEIC/HEIF-Fotos vom Handy vorher in JPG umwandeln "
                         "oder in der Kamera-App das Format auf JPG stellen.")
    exif = lese_exif(pfad)
    ori = int(exif.get("orientierung", 1))
    if ori not in (1, 3, 6, 8):
        ori = 1
    return img, ori, exif


# ---- Umrechnung Roh-Bild <-> Anzeige-Bild (nur Drehung) ----
def anzeige_groesse(rohgroesse, ori):
    w, h = rohgroesse
    return (h, w) if ori in (6, 8) else (w, h)


def roh_zu_anzeige(p, rohgroesse, ori):
    w, h = rohgroesse
    x, y = float(p[0]), float(p[1])
    if ori == 3:
        return (w - 1 - x, h - 1 - y)
    if ori == 6:
        return (h - 1 - y, x)
    if ori == 8:
        return (y, w - 1 - x)
    return (x, y)


def anzeige_zu_roh(p, rohgroesse, ori):
    w, h = rohgroesse
    x, y = float(p[0]), float(p[1])
    if ori == 3:
        return (w - 1 - x, h - 1 - y)
    if ori == 6:
        return (y, h - 1 - x)
    if ori == 8:
        return (w - 1 - y, x)
    return (x, y)


def dreh_code(ori):
    return {3: cv2.ROTATE_180, 6: cv2.ROTATE_90_CLOCKWISE, 8: cv2.ROTATE_90_COUNTERCLOCKWISE}.get(ori)


def anzeige_bild(roh, ori):
    c = dreh_code(ori)
    return roh if c is None else cv2.rotate(roh, c)


# ======================================================================
# Kamera (Brennweite, Verzeichnung)
# ======================================================================
class Kamera(object):
    def __init__(self, K, dist, quelle, sigma_f, sigma_c, hinweis="", fehler_px=None):
        self.K = np.array(K, float)
        self.dist = np.array(dist, float).reshape(-1)
        self.quelle = quelle          # "kalibriert", "kalibriert (angepasst)", "exif", "schaetzung"
        self.sigma_f = sigma_f        # relative Unsicherheit der Brennweite
        self.sigma_c = sigma_c        # Unsicherheit des Bildmittelpunkts in Pixel
        self.hinweis = hinweis
        self.fehler_px = fehler_px
        self.datei = None             # Pfad der benutzten Kalibrierdatei (None = geschätzt)

    @property
    def kalibriert(self):
        return self.quelle.startswith("kalibriert")


def kamera_aus_exif(groesse, exif):
    """Brennweite ohne Kalibrierung schätzen (nur Notlösung).

    Die EXIF-Angabe "Kleinbild-Äquivalent" bezieht sich auf den ganzen Sensor (bei Handys 4:3). Ein 16:9-Foto
    ist davon ein Ausschnitt mit gleicher Breite, deshalb wird mit der 4:3-Diagonale gerechnet.
    (Kontrolle am Galaxy S25: so 2658 px statt vorher 2440 px; kalibriert sind es 2722 px.)
    """
    w, h = groesse
    lang, kurz = max(w, h), min(w, h)
    diag = math.hypot(lang, max(kurz, 0.75 * lang))
    f35 = exif.get("f35") if exif else None
    if f35 and 8 <= f35 <= 200:
        f = f35 * diag / 43.27
        quelle, sf, hinweis = "exif", 0.035, "Brennweite aus den Foto-Daten (EXIF) geschätzt"
    else:
        f = 26.0 * diag / 43.27
        quelle, sf, hinweis = "schaetzung", 0.12, "Brennweite grob angenommen (keine EXIF-Daten)"
    K = [[f, 0, (w - 1) / 2.0], [0, f, (h - 1) / 2.0], [0, 0, 1]]
    return Kamera(K, np.zeros(5), quelle, sf, 0.01 * max(w, h) * 0.7, hinweis)


def _kalibrierung_anpassen(d, groesse):
    """Passt eine gespeicherte Kalibrierung an die Bildgröße an. Gibt Kamera oder None zurück."""
    K = np.array(d["K"], float)
    dist = np.array(d["dist"], float).reshape(-1)
    w, h = groesse
    sf = float(d.get("sigma_f_rel", 0.01))
    sc = float(d.get("sigma_c_px", 6.0))
    fehler = d.get("fehler_px")
    kg = d.get("bildgroesse")
    if not kg:
        # alte Datei ohne Groessenangabe: nur akzeptieren, wenn der Mittelpunkt plausibel passt
        if abs(K[0, 2] - w / 2) < 0.15 * w and abs(K[1, 2] - h / 2) < 0.15 * h:
            return Kamera(K, dist, "kalibriert", max(sf, 0.015), max(sc, 12.0),
                          "Kalibrierung ohne Größenangabe (alt)", fehler)
        return None
    kw, kh = float(kg[0]), float(kg[1])
    if (kw, kh) == (float(w), float(h)):
        return Kamera(K, dist, "kalibriert", sf, sc, "", fehler)
    K2 = K.copy()
    # gleiche Bildform, andere Aufloesung -> skalieren
    if abs(kw / kh - w / h) < 0.01:
        s = w / kw
        K2[0, :] *= s
        K2[1, :] *= s
        return Kamera(K2, dist, "kalibriert (angepasst)", max(sf, 0.01), max(sc, 8.0) * s,
                      "Kalibrierung auf andere Auflösung umgerechnet", fehler)
    # um 90 Grad gedreht (Foto ohne Ausrichtungsangabe)
    if abs(kw / kh - h / w) < 0.01:
        s = w / kh
        K2 = np.array([[K[1, 1] * s, 0, (kh - 1 - K[1, 2]) * s],
                       [0, K[0, 0] * s, K[0, 2] * s], [0, 0, 1]])
        return Kamera(K2, dist, "kalibriert (angepasst)", max(sf, 0.015), 25.0,
                      "Kalibrierung auf gedrehtes Foto umgerechnet (genähert)", fehler)
    # gleiche Breite, anderes Seitenverhaeltnis (z. B. 4:3 -> 16:9): mittiger Ausschnitt
    if abs(kw - w) < 1 and h < kh:
        K2[1, 2] = K[1, 2] - (kh - h) / 2.0
        return Kamera(K2, dist, "kalibriert (angepasst)", max(sf, 0.02), 20.0,
                      "Kalibrierung auf anderen Bildausschnitt umgerechnet (genähert)", fehler)
    return None


def pruefe_kamera_datei(pfad):
    """Liest eine Kalibrierdatei und prüft, ob sie brauchbar ist. Gibt das dict zurück oder wirft MessFehler."""
    name = os.path.basename(pfad)
    try:
        with open(pfad, "r", encoding="utf-8") as f:
            d = json.load(f)
    except FileNotFoundError:
        raise MessFehler("Die Datei „%s“ wurde nicht gefunden." % name)
    except (OSError, ValueError, UnicodeDecodeError):
        raise MessFehler("„%s“ ist keine lesbare Kalibrierdatei (JSON). Bitte eine Datei wählen, die von "
                         "kalibrieren.py erzeugt wurde (z. B. kamera.json)." % name)
    try:
        K = np.array(d["K"], float)
        dist = np.array(d["dist"], float).reshape(-1)
        gut = K.shape == (3, 3) and K[0, 0] > 0 and K[1, 1] > 0 and np.isfinite(K).all() and np.isfinite(dist).all()
        if "bildgroesse" in d:
            gut = gut and len(d["bildgroesse"]) == 2 and min(float(x) for x in d["bildgroesse"]) > 0
    except (KeyError, TypeError, ValueError):
        gut = False
    if not gut:
        raise MessFehler("„%s“ enthält keine gültige Kamerakalibrierung (es fehlen die Werte „K“ und „dist“). "
                         "Bitte eine Datei wählen, die von kalibrieren.py erzeugt wurde." % name)
    return d


def lade_kamera(groesse, exif, pfad=None):
    """Nimmt die Kalibrierdatei (Standard: kamera.json), wenn vorhanden und passend; sonst Schätzung aus EXIF."""
    pfad = pfad or KAMERA_DATEI
    name = os.path.basename(pfad)
    notiz = ""
    try:
        d = pruefe_kamera_datei(pfad)
        k = _kalibrierung_anpassen(d, groesse)
        if k is not None:
            k.datei = pfad
            return k
        kg = d.get("bildgroesse") or ["?", "?"]
        notiz = ("%s passt nicht zu diesem Foto (Kalibrierung %sx%s, Foto %dx%d Pixel) - vermutlich anderes Handy "
                 "oder anderes Bildformat. Es wird geschätzt." % (name, kg[0], kg[1], groesse[0], groesse[1]))
    except MessFehler as e:
        if os.path.isfile(pfad) or os.path.abspath(pfad) != os.path.abspath(KAMERA_DATEI):
            notiz = str(e) + " Es wird geschätzt."
    k = kamera_aus_exif(groesse, exif)
    if notiz:
        k.hinweis = notiz
    return k


# ======================================================================
# Board erkennen
# ======================================================================
class Erkennung(object):
    pass


VERSUCHE = [(1.0, False), (1.0, True), (2.0, False), (0.5, False), (2.0, True)]    # (Vergrößerung, Kontrastausgleich)
ALLE_ECKEN = (FELDER_X - 1) * (FELDER_Y - 1)


def _detektor_parameter():
    dp = cv2.aruco.DetectorParameters()
    dp.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
    dp.minMarkerPerimeterRate = 0.01
    return dp


def _detektor(board):
    return cv2.aruco.CharucoDetector(board, cv2.aruco.CharucoParameters(), _detektor_parameter())


def _variante(grau, skala, clahe):
    g = grau
    if clahe:
        g = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8)).apply(g)
    if skala != 1.0:
        g = cv2.resize(g, None, fx=skala, fy=skala,
                       interpolation=cv2.INTER_CUBIC if skala > 1 else cv2.INTER_AREA)
    return g


def _nicht_gefunden():
    return BoardFehler(
        "Das ChArUco-Board wurde im Foto nicht gefunden.\n\n"
        "Das hilft meistens:\n"
        "  - Board komplett im Bild, nicht abgeschnitten oder verdeckt\n"
        "  - näher ran (Board etwa so groß wie ein Viertel der Bildbreite) und scharf fotografieren\n"
        "  - gutes Licht, kein Blitzreflex auf dem Papier\n"
        "  - schräg von oben fotografieren (nicht ganz flach, nicht senkrecht)\n"
        "  - Papier flach auf den Boden legen\n"
        "Prüfe auch, ob es das richtige Board ist (%dx%d Felder, %s)." % (FELDER_X, FELDER_Y, WOERTERBUCH))


def _erkennung_bauen(board, key, e, ids, nm, skala, clahe):
    obj, _ = board.matchImagePoints(e.reshape(-1, 1, 2).astype(np.float32), ids.reshape(-1, 1).astype(np.int32))
    obj = np.asarray(obj, np.float64).reshape(-1, 3)
    if len(obj) < 4:
        raise BoardFehler("Das Board wurde nur unvollständig erkannt (%d Ecken). Bitte ein schärferes Foto "
                          "aufnehmen." % len(obj))
    # nicht alle Punkte auf einer Linie?
    if np.linalg.matrix_rank(obj[:, :2] - obj[:, :2].mean(0), tol=1e-6) < 2:
        raise BoardFehler("Es wurde nur eine Ecken-Reihe erkannt. Bitte so fotografieren, dass das ganze Board "
                          "sichtbar ist.")
    r = Erkennung()
    r.key, r.board = key, board
    r.ecken, r.ids, r.obj, r.n_marker, r.skala, r.clahe = e, ids, obj, nm, skala, clahe
    return r


def _echte_marker(board, ecken, ids):
    """Wählt die Marker aus, die wirklich zusammen auf EINEM Board liegen. Liefert (Ecken, Nummern).

    Spiegelungen (Glastür, glänzende Fliesen) lesen sich bei symmetrischen Mustern wie der echte Marker: das betrifft 8 und 9
    (Board B) und 17 (Board C). Doppelte Nummern bringen detectBoard durcheinander, dann fehlte bisher das ganze Board.
    Hier zählt die größte Gruppe, deren Lage zueinander zum Board passt.
    """
    ids = np.asarray(ids).ravel()
    soll = {int(i): np.asarray(o, float).reshape(4, 3)[:, :2] for i, o in zip(np.asarray(board.getIds()).ravel(), board.getObjPoints())}
    kand = [(int(i), np.asarray(c, float).reshape(4, 2), c) for i, c in zip(ids, ecken) if int(i) in soll]
    beste = []
    for start in kand:
        gruppe = [start]
        for grenze in (1.2, 0.5, 0.35, 0.35):                # zuerst grob (nur ein Marker), dann mit der ganzen Gruppe genau
            H, _ = cv2.findHomography(np.vstack([soll[i] for i, _, _ in gruppe]), np.vstack([p for _, p, _ in gruppe]))
            if H is None:
                break
            wahl = {}
            for i, p, c in kand:
                z = cv2.perspectiveTransform(soll[i][None], H)[0]
                seite = 0.25 * cv2.arcLength(p.astype(np.float32), True)
                f = float(np.linalg.norm(z - p, axis=1).max()) / max(seite, 1e-6)
                if f < grenze and (i not in wahl or f < wahl[i][0]):
                    wahl[i] = (f, (i, p, c))
            if not wahl:
                break
            gruppe = [w[1] for w in wahl.values()]
        if len(gruppe) > len(beste):
            beste = gruppe
        if len(beste) >= MARKER_PRO_BOARD:
            break
    return [c for _, _, c in beste], np.array([[i] for i, _, _ in beste], np.int32)


def erkenne_board(bild_bgr, board, key="A"):
    """Sucht EIN bestimmtes Board im Foto. Liefert Erkennung oder wirft BoardFehler."""
    grau = cv2.cvtColor(bild_bgr, cv2.COLOR_BGR2GRAY)
    det = _detektor(board)
    sucher = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(getattr(cv2.aruco, WOERTERBUCH)), _detektor_parameter())
    beste = None
    for skala, clahe in VERSUCHE:
        g = _variante(grau, skala, clahe)
        try:
            mk, mids, _ = sucher.detectMarkers(g)
            if mids is None or len(mids) == 0:
                continue
            mk, mids = _echte_marker(board, mk, mids)
            if len(mids) < 2:
                continue
            ecken, ids, _, _ = det.detectBoard(g, markerCorners=mk, markerIds=mids)
        except cv2.error:
            continue
        if ids is None or len(ids) < 4:
            continue
        e = np.asarray(ecken, np.float64).reshape(-1, 2)
        if skala != 1.0:
            e = (e + 0.5) / skala - 0.5
        n = len(ids)
        if beste is None or n > beste[0]:
            beste = (n, e, np.asarray(ids).reshape(-1), len(mids) if mids is not None else 0, skala, clahe)
        if n >= ALLE_ECKEN:
            break
    if beste is None:
        raise _nicht_gefunden()
    return _erkennung_bauen(board, key, *beste[1:])


def erkenne_alle_boards(bild_bgr, feld_mm):
    """Sucht die Boards A-D im Foto. Liefert dict key -> Erkennung (mindestens eins) oder wirft BoardFehler.

    Die Marker werden pro Versuch nur einmal gesucht und für alle Boards benutzt (schnell).
    """
    grau = cv2.cvtColor(bild_bgr, cv2.COLOR_BGR2GRAY)
    boards = {k: erzeuge_board(feld_mm, k) for k in BOARD_KEYS}
    dets = {k: _detektor(b) for k, b in boards.items()}
    ids_von = {k: set(int(i) for i in np.asarray(b.getIds()).ravel()) for k, b in boards.items()}
    sucher = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(getattr(cv2.aruco, WOERTERBUCH)),
                                     _detektor_parameter())
    beste, gesehen = {}, set()
    for skala, clahe in VERSUCHE:
        g = _variante(grau, skala, clahe)
        try:
            mc, mi, _ = sucher.detectMarkers(g)
        except cv2.error:
            continue
        if mi is None or len(mi) == 0:
            continue
        vorhanden = set(int(i) for i in np.asarray(mi).ravel())
        for k in BOARD_KEYS:
            if len(vorhanden & ids_von[k]) < 2:          # ein einzelner (Fehl-)Marker zählt nicht
                continue
            gesehen.add(k)
            if k in beste and beste[k][0] >= ALLE_ECKEN:
                continue
            try:
                kc, ki = _echte_marker(boards[k], mc, mi)     # nur die eigenen Marker, ohne Spiegelbilder
                if len(ki) < 2:
                    continue
                ecken, ids, _, _ = dets[k].detectBoard(g, markerCorners=kc, markerIds=ki)
            except cv2.error:
                continue
            if ids is None or len(ids) < 4:
                continue
            e = np.asarray(ecken, np.float64).reshape(-1, 2)
            if skala != 1.0:
                e = (e + 0.5) / skala - 0.5
            if k not in beste or len(ids) > beste[k][0]:
                beste[k] = (len(ids), e, np.asarray(ids).reshape(-1), len(ki), skala, clahe)
        if beste and all(k in beste and beste[k][0] >= ALLE_ECKEN for k in gesehen):
            break
    ergebnis, fehler = {}, None
    for k in BOARD_KEYS:
        if k in beste:
            try:
                ergebnis[k] = _erkennung_bauen(boards[k], k, *beste[k][1:])
            except BoardFehler as ex:
                fehler = fehler or ex
    if not ergebnis:
        raise fehler or _nicht_gefunden()
    return ergebnis


# ======================================================================
# Kameralage (Pose)
# ======================================================================
class Modell(object):
    """Eine Kamera in der Boardwelt: Pose + Innenparameter. Rechnet Pixel in Strahlen um."""

    def __init__(self, K, dist, rvec, tvec, auto_waende=None):
        self.auto_waende = auto_waende or {}      # key -> Wand, die ein senkrecht hängendes Board festlegt
        self.K = np.array(K, float)
        self.dist = np.array(dist, float).reshape(-1)
        self.rvec = np.array(rvec, float).reshape(3, 1)
        self.tvec = np.array(tvec, float).reshape(3, 1)
        self.R, _ = cv2.Rodrigues(self.rvec)
        self.C = (-self.R.T @ self.tvec).reshape(3)          # Kameraposition im Boardsystem
        self.hoch = np.array([0.0, 0.0, 1.0 if self.C[2] >= 0 else -1.0])   # zeigt zur Kamera hin
        self._ohne_verz = not np.any(np.abs(self.dist) > 1e-12)

    def normiert(self, p):
        if self._ohne_verz:
            return ((p[0] - self.K[0, 2]) / self.K[0, 0], (p[1] - self.K[1, 2]) / self.K[1, 1])
        q = cv2.undistortPoints(np.array([[[float(p[0]), float(p[1])]]], np.float64), self.K, self.dist)
        return float(q[0, 0, 0]), float(q[0, 0, 1])

    def strahl(self, p):
        x, y = self.normiert(p)
        d = self.R.T @ np.array([x, y, 1.0])
        return self.C, d / np.linalg.norm(d)

    def punkt3d(self, x, y, h):
        """Weltpunkt aus Bodenposition (x, y) in mm und Höhe h über dem Boden."""
        return np.array([x, y, h * self.hoch[2]])

    def projiziere(self, X):
        """3D-Punkte (Nx3) -> (Bildpunkte Nx2, Tiefe der Punkte vor der Kamera)."""
        X = np.asarray(X, np.float64).reshape(-1, 3)
        tiefe = (self.R @ X.T + self.tvec).T[:, 2]
        pix, _ = cv2.projectPoints(X, self.rvec, self.tvec, self.K, self.dist)
        return pix.reshape(-1, 2), tiefe

    @property
    def kamerahoehe(self):
        return abs(self.C[2])


def _pnp(obj, img, K, dist, start=None):
    """Kameralage aus Board-Ecken. start=(rvec, tvec) beschleunigt die Stichproben."""
    obj = np.ascontiguousarray(obj, np.float64).reshape(-1, 1, 3)
    img = np.ascontiguousarray(img, np.float64).reshape(-1, 1, 2)
    if start is not None:
        ok, rvec, tvec = cv2.solvePnP(obj, img, K, dist, start[0].copy(), start[1].copy(), True,
                                      cv2.SOLVEPNP_ITERATIVE)
        if not ok:
            raise BoardFehler("Kameralage nicht berechenbar.")
        return rvec, tvec
    try:
        n, rvecs, tvecs, fehler = cv2.solvePnPGeneric(obj, img, K, dist, flags=cv2.SOLVEPNP_IPPE)
        if n < 1:
            raise cv2.error()
        i = int(np.argmin(np.asarray(fehler).reshape(-1)))
        rvec, tvec = rvecs[i], tvecs[i]
    except cv2.error:
        ok, rvec, tvec = cv2.solvePnP(obj, img, K, dist, flags=cv2.SOLVEPNP_ITERATIVE)
        if not ok:
            raise BoardFehler("Die Kameralage konnte nicht berechnet werden. Bitte ein anderes Foto versuchen.")
    rvec, tvec = cv2.solvePnPRefineLM(obj, img, K, dist, rvec, tvec)
    return rvec, tvec


# ---- mehrere Boards: gemeinsame Ausgleichsrechnung -------------------------------------------------
# Bezugssystem = Bezugs-Board (liegt am Boden). Ein Zusatz-Board hat darin nur wenige freie Größen:
#   'boden': liegt in derselben Ebene             -> Drehwinkel + Position (3 Zahlen)
#   'wand' : steht senkrecht (Normale waagerecht) -> 2 Winkel + Position (5 Zahlen)
# Genau diese Einschränkungen machen die Kameralage genauer als mit einem Board allein.
_RX90 = np.array([[1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]])       # Drehung um x um +90 Grad
N_PARAMETER = {"boden": 3, "wand": 5, "parallel": 4}
# 'parallel': liegt flach, aber höher oder tiefer (z. B. ein Board auf der Tischplatte, eins am Boden). Nur wenn
# EBENEN_PARALLEL eingeschaltet ist; dann wird angenommen, dass beide Flächen genau parallel sind (Drehwinkel,
# Position und HÖHENABSTAND werden geschätzt). Der Höhenabstand ist dann die Möbelhöhe.
EBENEN_PARALLEL = False
# Mit mehreren Boards verrät das Foto selbst etwas über die Brennweite. Sie wird dann mitgeschätzt; die
# Kalibrierung (bzw. die EXIF-Schätzung) geht als Vorwissen mit ihrer Unsicherheit ein.
F_MITSCHAETZEN = True


def _rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])


def _board_zu_welt(rolle, p):
    """Lage eines Zusatz-Boards im Bezugssystem als (R, T)."""
    if rolle == "boden":
        return _rz(p[0]), np.array([p[1], p[2], 0.0])
    if rolle == "parallel":
        return _rz(p[0]), np.array([p[1], p[2], p[3]])
    return _rz(p[0]) @ _RX90 @ _rz(p[1]), np.array([p[2], p[3], p[4]])


def _start_parameter(rolle, Rw, Tw):
    """Startwerte aus einer frei geschätzten Lage (Rw, Tw)."""
    if rolle == "boden":
        return np.array([math.atan2(Rw[1, 0], Rw[0, 0]), Tw[0], Tw[1]])
    if rolle == "parallel":
        return np.array([math.atan2(Rw[1, 0], Rw[0, 0]), Tw[0], Tw[1], Tw[2]])
    z = Rw[:, 2]
    phi = math.atan2(z[0], -z[1])
    M = (_rz(phi) @ _RX90).T @ Rw
    return np.array([phi, math.atan2(M[1, 0], M[0, 0]), Tw[0], Tw[1], Tw[2]])


def _k_skaliert(K, s):
    """Kameramatrix mit um exp(s) veränderter Brennweite."""
    K2 = np.array(K, float)
    K2[0, 0] *= math.exp(s)
    K2[1, 1] *= math.exp(s)
    return K2


def _reste(p, K, dist, teile, f_vorwissen=None):
    """Abweichungen (Pixel) aller Board-Ecken. p = [rvec, tvec, Parameter der Zusatz-Boards ..., (s)].

    f_vorwissen = (sigma_f, gewicht): Dann ist der letzte Parameter s die Brennweiten-Korrektur (f * exp(s)),
    und als zusätzliche "Beobachtung" kommt das Vorwissen s = 0 +/- sigma_f dazu.
    """
    rvec, tvec = p[0:3], p[3:6]
    if f_vorwissen is not None:
        K = _k_skaliert(K, p[-1])
    i, res = 6, []
    for rolle, obj, img in teile:
        if rolle == "bezug":
            X = obj
        else:
            n = N_PARAMETER[rolle]
            R, T = _board_zu_welt(rolle, p[i:i + n])
            i += n
            X = obj @ R.T + T
        pix, _ = cv2.projectPoints(np.ascontiguousarray(X, np.float64), rvec, tvec, K, dist)
        res.append((pix.reshape(-1, 2) - img).ravel())
    if f_vorwissen is not None:
        res.append(np.array([f_vorwissen[1] * p[-1] / f_vorwissen[0]]))
    return np.concatenate(res)


def _levenberg(f, p0, max_iter=40):
    """Kleinste Quadrate (Levenberg-Marquardt, Ableitungen numerisch). Gibt (p, reste) zurück."""
    p = np.asarray(p0, float).copy()
    r = f(p)
    kosten = float(r @ r)
    lam = 1e-3
    for _ in range(max_iter):
        J = np.empty((len(r), len(p)))
        for j in range(len(p)):
            h = 1e-6 * max(1.0, abs(p[j]))
            d = np.zeros(len(p))
            d[j] = h
            J[:, j] = (f(p + d) - f(p - d)) / (2.0 * h)
        A, g = J.T @ J, J.T @ r
        besser, rel = False, 0.0
        for _ in range(10):
            try:
                schritt = np.linalg.solve(A + lam * (np.diag(np.diag(A)) + 1e-12 * np.eye(len(p))), -g)
            except np.linalg.LinAlgError:
                lam *= 10.0
                continue
            r2 = f(p + schritt)
            k2 = float(r2 @ r2)
            if np.isfinite(k2) and k2 < kosten:
                rel = (kosten - k2) / max(kosten, 1e-30)
                p, r, kosten = p + schritt, r2, k2
                lam = max(lam / 5.0, 1e-10)
                besser = True
                break
            lam *= 5.0
        if not besser or rel < 1e-10 or kosten < 1e-16:
            break
    return p, r


def _freie_lagen(erk, K, dist, m0):
    """Mögliche Lagen (1-2) eines Zusatz-Boards, frei geschätzt, im Bezugssystem: Liste (Rw, Tw)."""
    obj = np.ascontiguousarray(erk.obj, np.float64).reshape(-1, 1, 3)
    img = np.ascontiguousarray(erk.ecken, np.float64).reshape(-1, 1, 2)
    try:
        n, rvecs, tvecs, _ = cv2.solvePnPGeneric(obj, img, K, dist, flags=cv2.SOLVEPNP_IPPE)
    except cv2.error:
        return []
    lagen = []
    for rv, tv in zip(rvecs, tvecs):
        try:
            rv, tv = cv2.solvePnPRefineLM(obj, img, K, dist, rv, tv)
        except cv2.error:
            continue
        Rk, _ = cv2.Rodrigues(rv)
        if (Rk @ erk.obj.T + np.reshape(tv, (3, 1)))[2].min() <= 0:
            continue
        lagen.append((m0.R.T @ Rk, m0.R.T @ (np.ravel(tv) - np.ravel(m0.tvec))))
    return lagen


def _rolle_aus_lage(Rw, Tw, hoch, feld, ref_mitte):
    """Ordnet eine frei geschätzte Lage ein: 'boden', 'wand', 'erhoeht' oder 'schraeg' (+ Kennzahlen)."""
    n = Rw[:, 2]
    winkel = math.degrees(math.acos(min(1.0, abs(float(n[2])))))        # 0 = liegt flach, 90 = steht senkrecht
    mitte = Rw @ np.array([FELDER_X * feld / 2.0, FELDER_Y * feld / 2.0, 0.0]) + Tw
    info = {"winkel": winkel, "hoehe": float(mitte @ hoch),
            "abstand": float(np.linalg.norm(mitte[:2] - ref_mitte[:2]))}
    if winkel <= 15.0 and n[2] > 0:
        if abs(info["hoehe"]) <= 30.0 + 0.035 * info["abstand"]:
            return "boden", info
        return "erhoeht", info
    if winkel >= 75.0:
        return "wand", info
    return "schraeg", info


def _auto_wand(p, feld, hoch):
    """Wand aus den Parametern eines senkrechten Boards: Punkt + Richtung am Boden, Board-Umriss."""
    R, T = _board_zu_welt("wand", p)
    b, h = FELDER_X * feld, FELDER_Y * feld
    ecken = np.array([[0.0, 0, 0], [b, 0, 0], [b, h, 0], [0, h, 0]]) @ R.T + T
    mitte = ecken.mean(axis=0)
    n = R[:, 2]
    u = np.array([-n[1], n[0]])
    u = u / np.linalg.norm(u)
    return {"c": mitte[:2].copy(), "u": u, "hoehe": float(mitte @ hoch), "ecken": ecken}


class Szene(object):
    """Alles zu EINEM Foto: Board-Erkennung(en), Kamera, Pose, Stichproben für die Genauigkeit.

    'erkennung' ist das Bezugs-Board: Es liegt am Boden und legt das Koordinatensystem fest.
    'weitere' (optional) ist ein dict key -> Erkennung zusätzlicher Boards. Sie werden automatisch eingeordnet:
        'boden'     liegt auf demselben Boden -> macht die Kameralage genauer
        'wand'      hängt senkrecht           -> legt automatisch eine Wand fest und macht die Kameralage genauer
        'ignoriert' alles andere (mit Begründung im Foto-Check)
    """

    def __init__(self, rohgroesse, board, erkennung, kamera, weitere=None, ebenen_parallel=None):
        self.rohgroesse = rohgroesse
        self.ebenen_parallel = EBENEN_PARALLEL if ebenen_parallel is None else bool(ebenen_parallel)
        self.board = board
        self.erk = erkennung
        self.key = getattr(erkennung, "key", "A")
        self.kamera = kamera
        K, dist = kamera.K, kamera.dist
        feld = float(board.getSquareLength())
        self.feld_mm = feld
        rvec, tvec = _pnp(erkennung.obj, erkennung.ecken, K, dist)
        m0 = Modell(K, dist, rvec, tvec)
        # Plausibilität: Board vor der Kamera
        if (m0.R @ erkennung.obj.T + m0.tvec)[2].min() <= 0:
            raise BoardFehler("Die berechnete Kameralage ist unplausibel (Board hinter der Kamera). "
                              "Bitte ein anderes Foto versuchen.")
        self.boards = {self.key: {"rolle": "bezug", "erk": erkennung}}
        self._teile = [("bezug", erkennung.obj, erkennung.ecken)]
        self._zusatz = []                                   # Liste (key, rolle) in der Reihenfolge der Parameter
        self._p = np.concatenate([np.ravel(rvec), np.ravel(tvec)]).astype(float)
        for key in sorted(weitere or {}):
            self._einordnen(key, weitere[key], m0)
        self._f_vorwissen = None                            # (sigma_f, gewicht), wenn die Brennweite mitgeschätzt wird
        self.f_korrektur = 1.0                              # Faktor, um den das Foto die Brennweite verändert hat
        if self._zusatz:
            try:
                if F_MITSCHAETZEN:
                    self._f_vorwissen = (max(float(kamera.sigma_f), 1e-4), ECKEN_SIGMA_PX)
                    self._p = np.concatenate([self._p, [0.0]])
                p, r = _levenberg(lambda q: _reste(q, K, dist, self._teile, self._f_vorwissen), self._p)
                m = self._modell_aus(p, K)
                if (m.R @ erkennung.obj.T + m.tvec)[2].min() <= 0:
                    raise BoardFehler("unplausibel")
                self._p = p
                if self._f_vorwissen is not None:
                    self.f_korrektur = float(math.exp(p[-1]))
                    r = r[:-1]                              # ohne die Vorwissen-Zeile
            except (BoardFehler, cv2.error, np.linalg.LinAlgError):
                # Sicherheitsnetz: Zusatz-Boards weglassen, nur das Bezugs-Board benutzen
                for key, _ in self._zusatz:
                    self.boards[key] = {"rolle": "ignoriert", "erk": self.boards[key]["erk"],
                                        "grund": ("passt_nicht", {"rms": float("nan")})}
                self._teile, self._zusatz, self._p = self._teile[:1], [], self._p[:6]
                self._f_vorwissen, self.f_korrektur = None, 1.0
                m, r = m0, _reste(self._p, K, dist, self._teile)
        else:
            m, r = m0, _reste(self._p, K, dist, self._teile)
        self.modell = m
        d2 = (r.reshape(-1, 2) ** 2).sum(axis=1)
        self.rms_px = float(math.sqrt(d2.mean()))
        self.max_px = float(math.sqrt(d2.max()))
        # Rauschen der Ecken: mindestens der Erfahrungswert, sonst das, was die Ausgleichsrechnung zeigt
        frei = len(self._p) - (1 if self._f_vorwissen is not None else 0)
        self.ecken_sigma = max(ECKEN_SIGMA_PX, float(math.sqrt(float(r @ r) / max(1, len(r) - frei))))
        mitte = np.array([erkennung.obj[:, 0].mean(), erkennung.obj[:, 1].mean(), 0.0])
        vec = mitte - m.C
        self.abstand_mm = float(np.linalg.norm(vec))
        self.blickwinkel_grad = float(math.degrees(math.asin(min(1.0, abs(m.C[2]) / self.abstand_mm))))
        a, _ = m.projiziere(np.array([mitte, mitte + [feld, 0, 0]]))
        b, _ = m.projiziere(np.array([mitte, mitte + [0, feld, 0]]))
        self.feld_px = float(0.5 * (np.linalg.norm(a[1] - a[0]) + np.linalg.norm(b[1] - b[0])))
        self.stichproben = self._stichproben()

    # ---- Zusatz-Boards ----
    def _einordnen(self, key, erk, m0):
        """Entscheidet, ob ein Zusatz-Board am Boden liegt, senkrecht hängt oder ignoriert wird."""
        K, dist, feld = self.kamera.K, self.kamera.dist, self.feld_mm
        ref_mitte = np.array([FELDER_X * feld / 2.0, FELDER_Y * feld / 2.0, 0.0])
        bestes, grund = None, None
        for Rw, Tw in _freie_lagen(erk, K, dist, m0):
            rolle, info = _rolle_aus_lage(Rw, Tw, m0.hoch, feld, ref_mitte)
            if rolle == "erhoeht" and self.ebenen_parallel and not any(r == "parallel" for _, r in self._zusatz):
                rolle = "parallel"                          # ein Board oben, eins unten (als parallel angenommen)
            if rolle not in N_PARAMETER:
                grund = grund or (rolle, info)
                continue
            teile = [self._teile[0], (rolle, erk.obj, erk.ecken)]
            p0 = np.concatenate([np.ravel(m0.rvec), np.ravel(m0.tvec), _start_parameter(rolle, Rw, Tw)])
            try:
                p, r = _levenberg(lambda q: _reste(q, K, dist, teile), p0)
            except (cv2.error, np.linalg.LinAlgError):
                continue
            rms = float(math.sqrt((r.reshape(-1, 2) ** 2).sum(axis=1).mean()))
            if bestes is None or rms < bestes[0]:
                bestes = (rms, rolle, p[6:], info)
        if bestes is not None and not bestes[0] <= 3.0:
            grund, bestes = ("passt_nicht", {"rms": bestes[0]}), None
        if bestes is None:
            self.boards[key] = {"rolle": "ignoriert", "erk": erk, "grund": grund or ("unklar", {})}
            return
        rms, rolle, par, info = bestes
        self.boards[key] = {"rolle": rolle, "erk": erk, "info": info}
        self._teile.append((rolle, erk.obj, erk.ecken))
        self._zusatz.append((key, rolle))
        self._p = np.concatenate([self._p, par])

    def _modell_aus(self, p, K):
        if self._f_vorwissen is not None:
            K = _k_skaliert(K, p[-1])
        m = Modell(K, self.kamera.dist, p[0:3], p[3:6])
        i = 6
        for key, rolle in self._zusatz:
            n = N_PARAMETER[rolle]
            if rolle == "wand":
                m.auto_waende[key] = _auto_wand(p[i:i + n], self.feld_mm, m.hoch)
            elif rolle == "parallel":
                m.ebenen_abstand = float(p[i + 3] * m.hoch[2])     # Höhe der anderen Ebene über dem Bezugs-Board (mm)
                m.ebenen_board = key
            i += n
        return m

    @property
    def alle_ecken(self):
        """Erkannte Ecken aller Boards im Foto (für die Anzeige)."""
        return np.vstack([b["erk"].ecken for b in self.boards.values()])

    def boards_text(self):
        """Kurztext für die Oberfläche, z. B. 'A (Bezug), B (Boden), C (Wand)'."""
        namen = {"bezug": "Bezug", "boden": "Boden", "wand": "Wand", "parallel": "andere Höhe", "ignoriert": "nicht benutzt"}
        return ", ".join("%s (%s)" % (k, namen[self.boards[k]["rolle"]]) for k in sorted(self.boards))

    def _stichproben(self, n=N_STICHPROBEN):
        rng = np.random.default_rng(1234)
        kam = self.kamera
        ein_board = not self._zusatz
        sigma_f = max(kam.sigma_f, EIN_BOARD_SIGMA_F) if ein_board else kam.sigma_f
        sigma_c = max(kam.sigma_c, EIN_BOARD_SIGMA_C) if ein_board else kam.sigma_c
        liste = []
        for _ in range(n):
            teile = [(rolle, obj, img + rng.normal(0.0, self.ecken_sigma, img.shape))
                     for rolle, obj, img in self._teile]
            K = kam.K.copy()
            fak = 1.0 + rng.normal(0.0, sigma_f)
            K[0, 0] *= fak
            K[1, 1] *= fak
            K[0, 2] += rng.normal(0.0, sigma_c)
            K[1, 2] += rng.normal(0.0, sigma_c)
            dist = kam.dist.copy()
            if ein_board and len(dist):
                dist[0] += rng.normal(0.0, EIN_BOARD_SIGMA_K1)
            try:
                if self._zusatz:
                    p, _ = _levenberg(lambda q: _reste(q, K, kam.dist, teile, self._f_vorwissen), self._p,
                                      max_iter=8)
                    liste.append(self._modell_aus(p, K))
                else:
                    rvec, tvec = _pnp(teile[0][1], teile[0][2], K, dist, (self.modell.rvec, self.modell.tvec))
                    liste.append(Modell(K, dist, rvec, tvec))
            except (BoardFehler, cv2.error, np.linalg.LinAlgError):
                continue
        return liste

    def ampel(self):
        """Foto-Check: Liste (stufe, text); stufe = 'gut' | 'mittel' | 'schlecht'."""
        a = []
        n = len(self.erk.ids)
        maxn = (FELDER_X - 1) * (FELDER_Y - 1)
        if n >= maxn:
            a.append(("gut", "Board vollständig erkannt (%d von %d Ecken)" % (n, maxn)))
        elif n >= 6:
            a.append(("mittel", "Board nur teilweise erkannt (%d von %d Ecken)" % (n, maxn)))
        else:
            a.append(("schlecht", "Board kaum erkannt (%d von %d Ecken)" % (n, maxn)))
        if self.rms_px <= 0.6:
            a.append(("gut", "Board passt sehr genau (Abweichung %.2f px)" % self.rms_px))
        elif self.rms_px <= 1.5:
            a.append(("mittel", "Board passt mäßig (Abweichung %.2f px) - liegt das Papier ganz flach?" % self.rms_px))
        else:
            a.append(("schlecht", "Board passt schlecht (Abweichung %.2f px) - Papier gewellt oder Foto unscharf?"
                      % self.rms_px))
        if self.feld_px >= 60:
            a.append(("gut", "Board groß genug im Foto (Feld = %.0f px)" % self.feld_px))
        elif self.feld_px >= 35:
            a.append(("mittel", "Board eher klein im Foto (Feld = %.0f px) - näher ran wird genauer" % self.feld_px))
        else:
            a.append(("schlecht", "Board sehr klein im Foto (Feld = %.0f px) - bitte näher ran oder A3-Board"
                      % self.feld_px))
        w = self.blickwinkel_grad
        if 25 <= w <= 70:
            a.append(("gut", "Blickwinkel zum Boden gut (%.0f Grad)" % w))
        elif w < 25:
            a.append(("schlecht", "Foto zu flach aufgenommen (%.0f Grad) - bitte steiler von oben" % w))
        else:
            a.append(("mittel", "Foto fast senkrecht von oben (%.0f Grad) - etwas schräger ist besser" % w))
        if not self._zusatz:
            a.append(("mittel", "Nur ein Board: Maße, die weiter als ca. 50 cm vom Board entfernt liegen, können um "
                                "mehrere Zentimeter abweichen. Ein zweites Board (B) mit auf den Boden legen."))
        if self.kamera.kalibriert:
            a.append(("gut", "Kamera kalibriert"))
        else:
            a.append(("mittel", "Kamera nicht kalibriert - Höhen sind dadurch ungenauer (Kalibrierung empfohlen)"))
        for key in sorted(self.boards):
            b = self.boards[key]
            if b["rolle"] == "boden":
                a.append(("gut", "Board %s liegt mit am Boden (%s m von Board %s entfernt) - die Kameralage wird "
                                 "dadurch genauer" % (key, zahl(b["info"]["abstand"] / 1000.0, 2), self.key)))
            elif b["rolle"] == "wand":
                w = b["info"]["winkel"]
                if abs(w - 90.0) <= 6.0:
                    a.append(("gut", "Board %s hängt senkrecht - die Fläche dahinter ist automatisch als Wand "
                                     "„Board %s“ festgelegt" % (key, key)))
                else:
                    a.append(("mittel", "Board %s steht %.0f Grad zum Boden (erwartet 90) - liegt es flach an der "
                                        "Wand? Es wird als genau senkrecht angenommen." % (key, w)))
            elif b["rolle"] == "parallel":
                ea = getattr(self.modell, "ebenen_abstand", 0.0) or 0.0
                a.append(("gut", "Board %s liegt %s mm %s Board %s (als parallel angenommen) - die Möbelhöhe kommt aus "
                                 "diesem Abstand" % (key, zahl(abs(ea), 0), "über" if ea > 0 else "unter", self.key)))
                w = b["info"]["winkel"]
                if w > 1.0:
                    a.append(("mittel", "Board %s allein betrachtet ist %.1f Grad gegen Board %s geneigt - liegen beide "
                                        "flach? (Ein Teil davon kann von der Kalibrierung kommen.)" % (key, w, self.key)))
            elif b["rolle"] == "ignoriert":
                art, info = b["grund"]
                if art == "erhoeht":
                    t = ("es liegt ca. %.0f mm höher oder tiefer als Board %s (nicht auf derselben Fläche). Für „ein "
                         "Board oben, eins unten“ das Häkchen dazu setzen." % (abs(info["hoehe"]), self.key))
                elif art == "schraeg":
                    t = ("es steht schräg (%.0f Grad zum Boden) - benutzt werden nur liegende oder senkrechte "
                         "Boards" % info["winkel"])
                elif art == "passt_nicht":
                    t = "es passt nicht zu Board %s - gewellt, verrutscht oder nicht plan aufliegend?" % self.key
                else:
                    t = "seine Lage ist nicht eindeutig erkennbar (zu klein oder zu frontal im Foto?)"
                a.append(("mittel", "Board %s wird nicht benutzt: %s" % (key, t)))
        return a


def analysiere_foto(roh, exif, feld_mm, kamera_datei=None):
    """Foto -> Szene. Wirft BoardFehler.

    Bezugs-Board ist das Board mit dem kleinsten Buchstaben im Foto (normalerweise A). Es MUSS am Boden liegen.
    """
    h, w = roh.shape[:2]
    kamera = lade_kamera((w, h), exif, kamera_datei)
    erks = erkenne_alle_boards(roh, feld_mm)          # (ein Board oben/eins unten: siehe EBENEN_PARALLEL)
    key = sorted(erks)[0]
    weitere = {k: e for k, e in erks.items() if k != key}
    return Szene((w, h), erks[key].board, erks[key], kamera, weitere)


# ======================================================================
# Messungen
# ======================================================================
def boden_punkt(modell, p):
    """Bildpunkt -> Position (x, y) auf dem Boden in mm."""
    C, d = modell.strahl(p)
    dh = float(d @ modell.hoch)
    if dh > -1e-3:
        raise MessFehler("Dieser Punkt liegt über dem Horizont und kann nicht auf dem Boden liegen.")
    lam = -float(C @ modell.hoch) / dh
    X = C + lam * d
    return X[:2].copy()


def wand_linie(modell, wand):
    """Wand -> (mitte_xy, richtung_xy) am Boden.

    'wand' ist entweder eine Liste von Bildpunkten auf der Boden-Wand-Kante (von Hand festgelegt)
    oder ein dict: {"punkte": [...]} (von Hand) bzw. {"auto": "C"} (Wand durch das senkrechte Board C).
    """
    if isinstance(wand, dict):
        key = wand.get("auto")
        if key:
            a = modell.auto_waende.get(key)
            if a is None:
                raise MessFehler("Diese Wand gehört zu Board %s - es wurde im Foto aber nicht als senkrecht "
                                 "hängendes Board erkannt." % key)
            return a["c"], a["u"]
        punkte = wand.get("punkte") or []
    else:
        punkte = wand
    if len(punkte) < 2:
        raise MessFehler("Für diese Wand sind noch keine zwei Punkte festgelegt.")
    P = np.array([boden_punkt(modell, p) for p in punkte])
    c = P.mean(axis=0)
    _, _, vt = np.linalg.svd(P - c)
    u = vt[0]
    laenge = float(np.ptp((P - c) @ u))
    if laenge < 150.0:
        raise MessFehler("Die beiden Wand-Punkte liegen zu dicht beieinander (%.0f mm). "
                         "Bitte zwei Punkte weit auseinander auf der Boden-Wand-Kante wählen." % laenge)
    return c, u


def _wand_mit_klickfehler(wand, rng):
    """Für die Genauigkeitsschätzung: von Hand geklickte Wandpunkte leicht verrauschen."""
    if wand is None:
        return None
    if isinstance(wand, dict):
        if wand.get("auto"):
            return wand
        wand = wand.get("punkte") or []
    return [np.asarray(p, float) + rng.normal(0.0, KLICK_SIGMA_PX, 2) for p in wand]


def wand_punkt(modell, p, wand):
    """Bildpunkt auf der Wand -> (s, h, X): s entlang der Wand, h Höhe über Boden in mm."""
    c, u = wand
    C, d = modell.strahl(p)
    n = np.array([-u[1], u[0], 0.0])
    P0 = np.array([c[0], c[1], 0.0])
    nd = float(n @ d)
    if abs(nd) < 0.035:
        raise MessFehler("Die Wand steht im Foto zu schräg (Blick fast entlang der Wand). "
                         "Dort ist keine Messung möglich - bitte von weiter vorn fotografieren.")
    lam = float(n @ (P0 - C)) / nd
    if lam <= 0:
        raise MessFehler("Dieser Punkt liegt nicht vor der Kamera auf der Wand.")
    X = C + lam * d
    s = float(u @ (X[:2] - c))
    h = float(X @ modell.hoch)
    return s, h, X


def quader_ecken(modell, punkte):
    """Möbel als Quader aus 4 Klicks -> (8 Eckpunkte in der Welt, breite, tiefe, hoehe, versatz).

    Klicks: 1 = vordere untere Ecke, 2 = die andere vordere untere Ecke (Breite),
            3 = hintere untere Ecke auf der Seite von Punkt 2 (Tiefe), 4 = obere Ecke senkrecht über Punkt 2 (Höhe).
    Die Grundfläche wird als Rechteck angenommen: Die Tiefe ist der Abstand von Punkt 3 zur Vorderkante.
    """
    if len(punkte) < 4:
        raise MessFehler("Für ein Möbel werden 4 Punkte gebraucht.")
    a, b, c = [boden_punkt(modell, p) for p in punkte[:3]]
    breite = float(np.linalg.norm(b - a))
    if breite < 20.0:
        raise MessFehler("Punkt 1 und 2 liegen zu dicht beieinander - bitte die beiden vorderen unteren Ecken klicken.")
    u = (b - a) / breite
    n = np.array([-u[1], u[0]])
    t = float(n @ (c - a))
    if abs(t) < 10.0:
        raise MessFehler("Punkt 3 liegt auf der Vorderkante - bitte die hintere untere Ecke klicken.")
    F = np.array([b[0], b[1], 0.0])
    C, d = modell.strahl(punkte[3])
    hoch = modell.hoch
    w0 = F - C
    bb, dd, ee = float(hoch @ d), float(hoch @ w0), float(d @ w0)
    den = 1.0 - bb * bb
    if den < 1e-6:
        raise MessFehler("Der obere Punkt liegt genau über dem Kamerastrahl - bitte anderen Punkt wählen.")
    hoehe = (bb * ee - dd) / den
    lam = (ee - bb * dd) / den
    if lam <= 0 or hoehe <= 0:
        raise MessFehler("Punkt 4 muss die obere Ecke senkrecht über Punkt 2 sein (er liegt jetzt nicht darüber).")
    versatz = float(np.linalg.norm((F + hoehe * hoch) - (C + lam * d)))
    grund = [a, b, b + n * t, a + n * t]
    ecken = np.array([[g[0], g[1], 0.0] for g in grund] + [np.array([g[0], g[1], 0.0]) + hoehe * hoch for g in grund])
    return ecken, breite, abs(t), float(hoehe), versatz


def _auf_hoehe(modell, p, h):
    """Bildpunkt -> 3D-Punkt in der waagerechten Ebene in Höhe h über dem Boden."""
    C, d = modell.strahl(p)
    dh = float(d @ modell.hoch)
    if abs(dh) < 1e-6:
        raise MessFehler("Dieser Punkt liegt genau auf Augenhöhe der Kamera und lässt sich nicht auswerten.")
    lam = (h - float(C @ modell.hoch)) / dh
    if lam <= 0:
        raise MessFehler("Ein oberer Punkt liegt nicht vor der Kamera - bitte die oberen Ecken des Möbels klicken.")
    return C + lam * d


def moebel_ecken(modell, punkte, hoehe_hand=None, board_oben=False):
    """Möbel aus 4 Klicks, OBEN gemessen -> (8 Ecken, kante1, kante2, hoehe, versatz, winkel_abweichung).

    Klicks: 1 = vorderste untere Ecke (am Boden), 2 = obere Ecke genau darüber,
            3 / 4 = die beiden benachbarten oberen Ecken (Ende der einen bzw. anderen oberen Kante).
    Breite und Tiefe werden in der Ebene der Oberseite gemessen (Tischplatte, Abdeckplatte). Dadurch spielen
    Sockel, Füße und überstehende Platten keine Rolle; vom Boden wird nur die Höhe gebraucht.
    hoehe_hand: von Hand gemessene Höhe in mm (Zollstock). Dann wird die Höhe nicht aus Punkt 1/2 berechnet -
    das ist genauer, weil ein kleiner Höhenfehler Breite und Tiefe stark verfälscht, wenn die Kamera tief steht.
    board_oben: Das Board liegt OBEN auf dem Möbel (z. B. auf der Tischplatte). Dann liegen die oberen Ecken 2-4 in der
    Board-Ebene (genau, fast unabhängig von der Kalibrierung), und die Höhe wird NACH UNTEN gemessen: Punkt 1 (Fuß am
    Boden) wird mit der Senkrechten unter Ecke 2 geschnitten. Die Welt-Ebene z = 0 ist dann die Oberseite.
    """
    if len(punkte) < 4:
        raise MessFehler("Für ein Möbel werden 4 Punkte gebraucht.")
    ea = ebenen_hoehe(modell)
    if ea is not None and not hoehe_hand:
        # ein Board oben, eins unten: Oberseite = obere Board-Ebene, Höhe = Abstand der Ebenen
        board_oben = ea < 0                                  # Bezugs-Board liegt oben
        hoehe, versatz = abs(ea), 0.0
        T0, T1, T2 = [_auf_hoehe(modell, p, 0.0 if board_oben else ea) for p in punkte[1:4]]
    elif board_oben:
        T0, T1, T2 = [_auf_hoehe(modell, p, 0.0) for p in punkte[1:4]]
        if hoehe_hand:
            hoehe, versatz = float(hoehe_hand), 0.0
        else:
            hoehe, versatz = _hoehe_nach_unten(modell, punkte[0], T0)
    elif hoehe_hand:
        # Ecke 2 liegt senkrecht über Punkt 1 in der eingegebenen Höhe. So ist egal, wo auf der senkrechten Kante
        # Punkt 2 geklickt wurde (z. B. an der Unterkante der Platte).
        hoehe, versatz = float(hoehe_hand), 0.0
        F = boden_punkt(modell, punkte[0])
        T0 = np.array([F[0], F[1], 0.0]) + hoehe * np.asarray(modell.hoch, float)
        T1, T2 = [_auf_hoehe(modell, p, hoehe) for p in punkte[2:4]]
    else:
        F3, hoehe, versatz = _moebel_hoehe(modell, punkte[0], punkte[1])
        T0, T1, T2 = [_auf_hoehe(modell, p, hoehe) for p in punkte[1:4]]
    u = (T1 - T0)[:2]
    kante1 = float(np.linalg.norm(u))
    if kante1 < 20.0:
        raise MessFehler("Punkt 2 und 3 liegen zu dicht beieinander - bitte das Ende der oberen Kante klicken.")
    u = u / kante1
    n = np.array([-u[1], u[0]])
    t = float(n @ (T2 - T0)[:2])
    if abs(t) < 20.0:
        raise MessFehler("Punkt 4 liegt auf derselben Kante wie Punkt 3 - bitte das Ende der ANDEREN oberen Kante klicken.")
    v = (T2 - T0)[:2]
    winkel = abs(90.0 - math.degrees(math.acos(max(-1.0, min(1.0, float(u @ v) / max(np.linalg.norm(v), 1e-9))))))
    oben = [T0[:2], T0[:2] + u * kante1, T0[:2] + u * kante1 + n * t, T0[:2] + n * t]
    hz = hoehe * modell.hoch[2]
    if board_oben:              # Oberseite liegt in der Board-Ebene, der Boden darunter
        ecken = np.array([[g[0], g[1], -hz] for g in oben] + [[g[0], g[1], 0.0] for g in oben])
    else:
        ecken = np.array([[g[0], g[1], 0.0] for g in oben] + [[g[0], g[1], hz] for g in oben])
    return ecken, kante1, abs(t), float(hoehe), versatz, winkel


def _moebel_hoehe(modell, p_unten, p_oben):
    """Höhe aus Bodenpunkt und Punkt darüber -> (Bodenpunkt 3D, Höhe, seitlicher Versatz in mm)."""
    F = boden_punkt(modell, p_unten)
    F3 = np.array([F[0], F[1], 0.0])
    hoch = modell.hoch
    C, d = modell.strahl(p_oben)
    w0 = F3 - C
    b, dd, e = float(hoch @ d), float(hoch @ w0), float(d @ w0)
    den = 1.0 - b * b
    if den < 1e-6:
        raise MessFehler("Die obere Ecke liegt genau über dem Kamerastrahl - bitte anderen Punkt wählen.")
    hoehe = (b * e - dd) / den
    lam = (e - b * dd) / den
    if lam <= 0 or hoehe <= 20.0:
        raise MessFehler("Punkt 2 muss die obere Ecke senkrecht über Punkt 1 sein (er liegt jetzt nicht darüber).")
    versatz = float(np.linalg.norm((F3 + hoehe * hoch) - (C + lam * d)))
    return F3, float(hoehe), versatz


def ebenen_hoehe(modell):
    """Höhe (mm, entlang 'hoch') der zweiten, parallelen Board-Ebene über dem Bezugs-Board oder None."""
    ea = getattr(modell, "ebenen_abstand", None)
    return ea if ea is not None and abs(ea) > 20.0 else None


def _hoehe_nach_unten(modell, p_unten, T0):
    """Board liegt oben: Fußpunkt-Klick mit der Senkrechten unter der oberen Ecke T0 schneiden -> (Höhe, Versatz mm)."""
    unten = -np.asarray(modell.hoch, float)
    C, d = modell.strahl(p_unten)
    w0 = T0 - C
    b, dd, e = float(unten @ d), float(unten @ w0), float(d @ w0)
    den = 1.0 - b * b
    if den < 1e-6:
        raise MessFehler("Der Fußpunkt liegt genau auf dem Kamerastrahl der oberen Ecke - bitte anderen Punkt wählen.")
    hoehe = (b * e - dd) / den
    lam = (e - b * dd) / den
    if lam <= 0 or hoehe <= 20.0:
        raise MessFehler("Punkt 1 muss die untere Ecke am Boden sein, senkrecht UNTER Punkt 2 (das Board liegt oben auf "
                         "dem Möbel). Er liegt jetzt nicht darunter.")
    versatz = float(np.linalg.norm((T0 + hoehe * unten) - (C + lam * d)))
    return float(hoehe), versatz


def moebel_pruefe_teil(modell, punkte, board_oben=False):
    """Prüft eine angefangene Möbel-Messung (2 oder 3 Punkte) sofort, damit ein falscher Klick gleich auffällt."""
    ea = ebenen_hoehe(modell)
    if ea is not None:
        if len(punkte) >= 3:
            h = 0.0 if ea < 0 else ea
            if np.linalg.norm((_auf_hoehe(modell, punkte[2], h) - _auf_hoehe(modell, punkte[1], h))[:2]) < 20.0:
                raise MessFehler("Punkt 3 liegt zu dicht an Punkt 2 - bitte die nächste OBERE Ecke am Ende der Kante klicken.")
        return
    if board_oben:
        if len(punkte) >= 2:
            T0 = _auf_hoehe(modell, punkte[1], 0.0)
            _hoehe_nach_unten(modell, punkte[0], T0)
            if len(punkte) >= 3 and np.linalg.norm((_auf_hoehe(modell, punkte[2], 0.0) - T0)[:2]) < 20.0:
                raise MessFehler("Punkt 3 liegt zu dicht an Punkt 2 - bitte die nächste OBERE Ecke am Ende der Kante klicken.")
        return
    if len(punkte) >= 2:
        _, hoehe, _ = _moebel_hoehe(modell, punkte[0], punkte[1])
        if len(punkte) >= 3:
            T0, T1 = _auf_hoehe(modell, punkte[1], hoehe), _auf_hoehe(modell, punkte[2], hoehe)
            if np.linalg.norm((T1 - T0)[:2]) < 20.0:
                raise MessFehler("Punkt 3 liegt zu dicht an Punkt 2 - bitte die nächste OBERE Ecke am Ende der Kante klicken.")


def moebel_ecken_allg(modell, art, punkte, hoehe_hand=None, board_oben=False):
    """8 Ecken einer Möbel-Messung, egal ob unten ('quader') oder oben ('moebel') gemessen."""
    return (moebel_ecken(modell, punkte, hoehe_hand, board_oben) if art == "moebel" else quader_ecken(modell, punkte))[0]


QUADER_KANTEN = [(0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7)]


def quader_kanten_sichtbar(ecken, C):
    """Für jede Kante aus QUADER_KANTEN: True, wenn sie von der Kamera (Position C) aus sichtbar ist.
    Eine Kante ist sichtbar, wenn mindestens eine der beiden angrenzenden Flächen zur Kamera zeigt;
    sonst liegt sie hinter dem Möbel (verdeckt) und wird gestrichelt gezeichnet."""
    ecken = np.asarray(ecken, float)
    mitte = ecken.mean(axis=0)
    vorne = []
    for fl in KOERPER_FLAECHEN:
        P = ecken[list(fl)]
        n = np.cross(P[1] - P[0], P[2] - P[0])
        fm = P.mean(axis=0)
        if n @ (fm - mitte) < 0:
            n = -n
        vorne.append(bool(n @ (fm - np.asarray(C, float)) < 0))
    sicht = []
    for a, b in QUADER_KANTEN:
        sicht.append(any(v for fl, v in zip(KOERPER_FLAECHEN, vorne) if a in fl and b in fl))
    return sicht


def berechne_roh(art, punkte, wand_punkte, modell, hoehe_hand=None, board_oben=False):
    """Rechnet eine Messung mit EINEM Kameramodell. Gibt dict. Wirft MessFehler."""
    hinweise = []
    if art == "boden":
        a = boden_punkt(modell, punkte[0])
        b = boden_punkt(modell, punkte[1])
        l = float(np.linalg.norm(a - b))
        return {"laenge": l, "horizontal": l, "vertikal": 0.0, "hinweise": hinweise,
                "abstand_board": float(max(np.linalg.norm(a), np.linalg.norm(b)))}
    if art == "hoehe":
        F = boden_punkt(modell, punkte[0])
        F3 = np.array([F[0], F[1], 0.0])
        C, d = modell.strahl(punkte[1])
        u = modell.hoch
        w0 = F3 - C
        b = float(u @ d)
        dd = float(u @ w0)
        e = float(d @ w0)
        den = 1.0 - b * b
        if den < 1e-6:
            raise MessFehler("Der obere Punkt liegt genau über dem Kamerastrahl - bitte anderen Punkt wählen.")
        s = (b * e - dd) / den          # Hoehe ueber dem Fusspunkt
        t = (e - b * dd) / den          # Entfernung auf dem Strahl
        if t <= 0:
            raise MessFehler("Der obere Punkt liegt nicht vor der Kamera.")
        gap = float(np.linalg.norm((F3 + s * u) - (C + t * d)))
        if s < 0:
            raise MessFehler("Der obere Punkt liegt tiefer als der Fußpunkt. Erst den Fußpunkt am Boden, "
                             "dann den höchsten Punkt klicken.")
        if gap > 40:
            hinweise.append("Die beiden Punkte liegen nicht genau senkrecht übereinander "
                            "(Versatz %.0f mm) - Ergebnis unsicher." % gap)
        return {"laenge": float(s), "horizontal": 0.0, "vertikal": float(s), "hinweise": hinweise,
                "versatz": gap}
    if art in ("wand", "wandabstand"):
        if wand_punkte is None:
            raise MessFehler("Es ist noch keine Wand festgelegt.")
        wand = wand_linie(modell, wand_punkte)
        if art == "wand":
            s1, h1, _ = wand_punkt(modell, punkte[0], wand)
            s2, h2, _ = wand_punkt(modell, punkte[1], wand)
            for h in (h1, h2):
                if h < -60:
                    hinweise.append("Ein Punkt liegt %.0f mm unter dem Boden - liegt er wirklich auf der Wand?" % -h)
                    break
            l = math.hypot(s2 - s1, h2 - h1)
            return {"laenge": l, "horizontal": abs(s2 - s1), "vertikal": abs(h2 - h1),
                    "hinweise": hinweise, "hoehen": (h1, h2), "entlang": (s1, s2)}
        a = boden_punkt(modell, punkte[0])
        c, u = wand
        n = np.array([-u[1], u[0]])
        dist = abs(float(n @ (a - c)))
        return {"laenge": dist, "horizontal": dist, "vertikal": 0.0, "hinweise": hinweise,
                "entlang": (float(u @ (a - c)),)}
    if art == "moebel":
        ecken, k1, k2, hoehe, versatz, winkel = moebel_ecken(modell, punkte, hoehe_hand, board_oben)
        hoehe_foto = None
        ea = ebenen_hoehe(modell)
        aus_ebenen = ea is not None and not hoehe_hand
        if hoehe_hand or aus_ebenen:
            oben = (ea < 0) if aus_ebenen else board_oben
            try:
                hoehe_foto = (_hoehe_nach_unten(modell, punkte[0], _auf_hoehe(modell, punkte[1], 0.0))[0] if oben
                              else _moebel_hoehe(modell, punkte[0], punkte[1])[1])
            except MessFehler:
                hoehe_foto = None
            if aus_ebenen:
                if hoehe_foto is not None and abs(hoehe_foto - hoehe) > HOEHE_HAND_WARNUNG:
                    hinweise.append("Aus dem Fußpunkt (Punkt 1) ergibt sich eine Höhe von %.0f mm, aus dem Abstand der "
                                    "beiden Boards %.0f mm. Liegt die Platte parallel zum Boden? Sitzt Punkt 1 genau "
                                    "unter Punkt 2?" % (hoehe_foto, hoehe))
            elif hoehe_foto is not None and abs(hoehe_foto - hoehe) > HOEHE_HAND_WARNUNG:
                hinweise.append("Aus dem Foto ergibt sich eine Höhe von %.0f mm statt %.0f mm. Sitzt Punkt 2 oben auf "
                                "der Platte (Oberkante) und Punkt 1 genau am Boden? Stimmt die eingegebene Höhe?"
                                % (hoehe_foto, hoehe))
        if versatz > 40:
            hinweise.append("Punkt 2 liegt nicht genau senkrecht über Punkt 1 (Versatz %.0f mm) - Höhe unsicher." % versatz)
        if winkel > 8:
            hinweise.append("Die beiden oberen Kanten stehen %.0f Grad schief zueinander - sind Punkt 3 und 4 die "
                            "richtigen Ecken?" % winkel)
        breite, tiefe = max(k1, k2), min(k1, k2)
        return {"laenge": breite, "horizontal": breite, "vertikal": hoehe, "hinweise": hinweise,
                "masse": {"breite": breite, "tiefe": tiefe, "hoehe": hoehe}, "hoehe_hand": bool(hoehe_hand),
                "hoehe_foto": hoehe_foto, "board_oben": bool(board_oben), "hoehe_ebenen": bool(aus_ebenen)}
    if art == "quader":
        ecken, breite, tiefe, hoehe, versatz = quader_ecken(modell, punkte)
        if versatz > 40:
            hinweise.append("Punkt 4 liegt nicht genau senkrecht über Punkt 2 (Versatz %.0f mm) - Höhe unsicher." % versatz)
        return {"laenge": breite, "horizontal": breite, "vertikal": hoehe, "hinweise": hinweise,
                "masse": {"breite": breite, "tiefe": tiefe, "hoehe": hoehe}}
    raise MessFehler("Unbekannte Messart: %s" % art)


def _stichproben_ergebnisse(art, punkte, wand_punkte, szene, hoehe_hand=None, board_oben=False):
    """Dieselbe Messung mit allen Stichproben (verrauschte Pose, Brennweite, Klicks): Liste (ergebnis, maßstab)."""
    rng = np.random.default_rng(2024)
    liste = []
    for modell in szene.stichproben:
        pk = [np.asarray(p, float) + rng.normal(0.0, KLICK_SIGMA_PX, 2) for p in punkte]
        wk = _wand_mit_klickfehler(wand_punkte, rng)
        hh = hoehe_hand + rng.normal(0.0, HOEHE_HAND_SIGMA) if hoehe_hand else None
        try:
            e = berechne_roh(art, pk, wk, modell, hh, board_oben)
        except MessFehler:
            continue
        liste.append((e, 1.0 + rng.normal(0.0, MASSSTAB_SIGMA)))
    return liste


def _streuung(werte):
    return None if len(werte) < 12 else 2.0 * float(np.std(werte, ddof=1))


def schaetze_unsicherheit(art, punkte, wand_punkte, szene):
    """Geschätzte Unsicherheit (ca. 95 %) in mm oder None. Monte-Carlo über Pose, Brennweite, Klicks."""
    return _streuung([e["laenge"] * f for e, f in _stichproben_ergebnisse(art, punkte, wand_punkte, szene)])


def berechne(art, punkte, wand_punkte, szene, mit_unsicherheit=True, hoehe_hand=None, board_oben=False):
    """Hauptfunktion: Messung auswerten, inkl. Hinweisen und Unsicherheit. Wirft MessFehler.
    hoehe_hand: nur für 'moebel' - von Hand gemessene Höhe in mm (sonst aus dem Foto)."""
    hoehe_hand = hoehe_hand if art == "moebel" else None
    board_oben = bool(board_oben) and art == "moebel"
    e = berechne_roh(art, punkte, wand_punkte, szene.modell, hoehe_hand, board_oben)
    if art in ("boden", "hoehe", "wand", "wandabstand"):
        if art == "boden" and e["abstand_board"] > 3500:
            e["hinweise"].append("Die Punkte sind weit vom Board entfernt - das Ergebnis ist hier ungenauer.")
    e["unsicher"] = None
    if mit_unsicherheit:
        proben = _stichproben_ergebnisse(art, punkte, wand_punkte, szene, hoehe_hand, board_oben)
        e["unsicher"] = _streuung([p["laenge"] * f for p, f in proben])
        if "masse" in e:                 # Quader: eigene Unsicherheit für Breite, Tiefe, Höhe
            e["unsicher_masse"] = {k: _streuung([p["masse"][k] * f for p, f in proben]) for k in e["masse"]}
    return e


# ======================================================================
# Quader-Objekte (frei platzierbare Platzhalter für Möbel)
# ======================================================================
# Ein Objekt ist ein dict: name, b/t/h (Breite, Tiefe, Höhe in mm), x/y (Mitte der Grundfläche am Boden, mm im
# Board-System), winkel (Drehung um die Senkrechte in Grad), farbe ("#rrggbb"), z (Unterkante über dem Boden in mm,
# z. B. auf einem Tisch), quelle (Kennung der Möbel-Messung, aus der das Objekt übernommen wurde).
KOERPER_FLAECHEN = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
KOERPER_FARBEN = [("Blau", "#4f8cff"), ("Grün", "#5fae7a"), ("Rot", "#e5534b"), ("Gelb", "#e8b730"),
                  ("Lila", "#9b6bd6"), ("Orange", "#f0883e"), ("Weiß", "#f2f2ee"), ("Schwarz", "#2b2d30")]


def pruefe_koerper(k):
    """Bringt ein Objekt in gültige Form (Grenzen, Typen). Wirft MessFehler bei unbrauchbaren Maßen."""
    try:
        b, t, h = float(k["b"]), float(k["t"]), float(k["h"])
        x, y, w = float(k.get("x", 0.0)), float(k.get("y", 0.0)), float(k.get("winkel", 0.0))
    except (KeyError, TypeError, ValueError):
        raise MessFehler("Bitte für Breite, Tiefe und Höhe Zahlen in Millimetern eingeben.")
    if not all(math.isfinite(v) for v in (b, t, h, x, y, w)):
        raise MessFehler("Bitte für Breite, Tiefe und Höhe Zahlen in Millimetern eingeben.")
    if not all(10.0 <= v <= 6000.0 for v in (b, t, h)):
        raise MessFehler("Breite, Tiefe und Höhe müssen zwischen 10 und 6000 mm liegen.")
    try:
        z = float(k.get("z", 0.0) or 0.0)
    except (TypeError, ValueError):
        raise MessFehler("Bitte für die Höhe über dem Boden eine Zahl in Millimetern eingeben.")
    if not (math.isfinite(z) and 0.0 <= z <= 4000.0):
        raise MessFehler("Die Höhe über dem Boden muss zwischen 0 und 4000 mm liegen.")
    farbe = str(k.get("farbe", KOERPER_FARBEN[0][1]))
    if len(farbe) != 7 or farbe[0] != "#" or any(c not in "0123456789abcdefABCDEF" for c in farbe[1:]):
        farbe = KOERPER_FARBEN[0][1]
    erg = {"name": str(k.get("name", "Quader"))[:40], "b": b, "t": t, "h": h, "x": x, "y": y,
           "winkel": (w + 180.0) % 360.0 - 180.0, "farbe": farbe.lower(), "z": z}
    if isinstance(k.get("quelle"), str) and k["quelle"]:
        erg["quelle"] = k["quelle"][:40]
    return erg


def koerper_ecken(k, hoch_z=1.0):
    """8 Ecken eines Objekts in der Welt: 0-3 am Boden (umlaufend), 4-7 darüber am Deckel."""
    a = math.radians(k.get("winkel", 0.0))
    u = np.array([math.cos(a), math.sin(a)])
    n = np.array([-math.sin(a), math.cos(a)])
    c = np.array([k["x"], k["y"]], float)
    hb, ht = k["b"] / 2.0, k["t"] / 2.0
    grund = [c - u * hb - n * ht, c + u * hb - n * ht, c + u * hb + n * ht, c - u * hb + n * ht]
    z0 = float(k.get("z", 0.0) or 0.0)
    return np.array([[g[0], g[1], z0 * hoch_z] for g in grund] + [[g[0], g[1], (z0 + k["h"]) * hoch_z] for g in grund])


def _farbe_bgr(hexfarbe):
    return np.array([int(hexfarbe[5:7], 16), int(hexfarbe[3:5], 16), int(hexfarbe[1:3], 16)], float)


def zeichne_koerper(bild, modell, liste, zu_bild, auswahl=None, deckkraft=0.72, strich=1.0):
    """Zeichnet Objekte halbtransparent und perspektivisch richtig in ein Bild (verändert 'bild').

    zu_bild: Funktion, die Bildpunkte des Roh-Bildes (Nx2) in Koordinaten von 'bild' umrechnet.
    Gibt je Objekt die Bildkoordinaten der 8 Ecken zurück (None, wenn es hinter der Kamera liegt).
    """
    licht = np.array([-0.45, -0.75, 0.0])
    ergebnis = [None] * len(liste)
    reihenfolge = sorted(range(len(liste)), key=lambda i: -np.linalg.norm(
        np.array([liste[i]["x"], liste[i]["y"], 0.0]) - modell.C))            # fernes zuerst
    h_bild, w_bild = bild.shape[:2]
    for i in reihenfolge:
        k = liste[i]
        if k.get("aus"):                                   # mit dem Auge ausgeblendet
            continue
        ecken = koerper_ecken(k, modell.hoch[2])
        pix, tiefe = modell.projiziere(ecken)
        if tiefe.min() <= 1.0:
            continue
        q = np.clip(np.asarray(zu_bild(pix), float), -30000, 30000)
        ergebnis[i] = q
        mitte = ecken.mean(axis=0)
        farbe = _farbe_bgr(k.get("farbe", KOERPER_FARBEN[0][1]))
        kanten = set()
        for nr, fl in enumerate(KOERPER_FLAECHEN):
            P = ecken[list(fl)]
            normale = np.cross(P[1] - P[0], P[2] - P[0])
            fm = P.mean(axis=0)
            if normale @ (fm - mitte) < 0:
                normale = -normale
            if normale @ (fm - modell.C) >= 0:                     # Rückseite: nicht sichtbar
                continue
            normale = normale / np.linalg.norm(normale)
            if nr == 1:
                ton = farbe * 0.86 + 255.0 * 0.14                  # Deckel etwas heller
            else:
                ton = farbe * (0.66 + 0.26 * max(0.0, float(normale @ licht)))
            poly = np.round(q[list(fl)]).astype(np.int32)
            x0, y0 = max(0, int(poly[:, 0].min())), max(0, int(poly[:, 1].min()))
            x1, y1 = min(w_bild, int(poly[:, 0].max()) + 1), min(h_bild, int(poly[:, 1].max()) + 1)
            if x1 - x0 < 1 or y1 - y0 < 1:
                continue
            teil = bild[y0:y1, x0:x1]
            ueber = teil.copy()
            cv2.fillPoly(ueber, [poly - (x0, y0)], tuple(float(v) for v in ton), cv2.LINE_AA)
            cv2.addWeighted(ueber, deckkraft, teil, 1.0 - deckkraft, 0.0, dst=teil)
            for j in range(4):
                kanten.add(tuple(sorted((fl[j], fl[(j + 1) % 4]))))
        dunkel = tuple(float(v) for v in farbe * 0.45)
        for a, b in kanten:
            pa, pb = tuple(int(v) for v in np.round(q[a])), tuple(int(v) for v in np.round(q[b]))
            if auswahl == i:
                cv2.line(bild, pa, pb, (255, 255, 255), max(1, int(round(3 * strich))) + 2, cv2.LINE_AA)
            cv2.line(bild, pa, pb, dunkel, max(1, int(round((2 if auswahl == i else 1) * strich))), cv2.LINE_AA)
    return ergebnis


def koerper_aus_quader(modell, punkte, name="Möbel", farbe=None, art="quader", hoehe_hand=None, board_oben=False):
    """Macht aus einer Möbel-Messung (4 Klicks, 'quader' oder 'moebel') ein frei verschiebbares Objekt."""
    ecken = moebel_ecken_allg(modell, art, punkte, hoehe_hand, board_oben)
    mitte = ecken[:4].mean(axis=0)
    u, v = ecken[1] - ecken[0], ecken[3] - ecken[0]
    hoehe = abs(float(ecken[4, 2] - ecken[0, 2]))
    return pruefe_koerper({"name": name, "b": float(np.linalg.norm(u[:2])), "t": float(np.linalg.norm(v[:2])),
                           "h": hoehe, "x": mitte[0], "y": mitte[1], "winkel": math.degrees(math.atan2(u[1], u[0])),
                           "farbe": farbe or KOERPER_FARBEN[0][1]})



# ======================================================================
# Kollision: Objekte stoßen an gemessene Möbel, andere Objekte und Wände
# ======================================================================
# Alles wird im Grundriss (x, y am Boden) gerechnet. Ein Hindernis ist ein dict:
#   poly (4 x 2 Ecken der Grundfläche, umlaufend), z0/z1 (Unterkante/Oberkante in mm), name, id.
# Zwei Körper stoßen nur zusammen, wenn sich ihre Grundflächen UND ihre Höhenbereiche überschneiden.
# Ein Objekt, das genau auf einem Möbel steht (z = Oberkante), berührt es nur und darf darauf verschoben werden.
KONTAKT_TOL = 1.0          # mm: so viel Überschneidung gilt noch als "berührt"


def koerper_grundriss(k):
    return koerper_ecken(k)[:4, :2].copy()


def hindernis_aus_koerper(k, nr=None):
    z0 = float(k.get("z", 0.0) or 0.0)
    return {"poly": koerper_grundriss(k), "z0": z0, "z1": z0 + float(k["h"]), "name": k.get("name", "Objekt"),
            "id": None if nr is None else "obj%d" % nr}


def hindernis_aus_messung(modell, m, name="Möbel"):
    """Möbel-Messung ('quader' oder 'moebel') -> Hindernis (oder None, wenn sie sich nicht auswerten lässt)."""
    if m.get("art") not in ("quader", "moebel") or len(m.get("punkte", [])) < 4:
        return None
    try:
        ecken = moebel_ecken_allg(modell, m["art"], m["punkte"], m.get("hoehe_hand"), m.get("board_oben", False))
    except (MessFehler, ValueError, np.linalg.LinAlgError):
        return None
    hoehe = abs(float(ecken[4, 2] - ecken[0, 2]))
    if not (np.all(np.isfinite(ecken)) and 10.0 < hoehe < 6000.0):
        return None
    return {"poly": np.asarray(ecken[:4, :2], float), "z0": 0.0, "z1": hoehe, "name": name, "id": m.get("mid")}


def _achsen(poly):
    kanten = np.roll(poly, -1, axis=0) - poly
    n = np.c_[-kanten[:, 1], kanten[:, 0]]
    laenge = np.linalg.norm(n, axis=1)
    return n[laenge > 1e-9] / laenge[laenge > 1e-9, None]


def _verdraengung(A, B):
    """Kleinste Verschiebung von Polygon A, damit es Polygon B nicht mehr überlappt (Trennachsen-Verfahren).
    Gibt (tiefe_mm, richtung) zurück oder None, wenn sie sich nicht überlappen."""
    beste = None
    for ax in np.vstack([_achsen(A), _achsen(B)]):
        pa, pb = A @ ax, B @ ax
        ueber = min(pa.max(), pb.max()) - max(pa.min(), pb.min())
        if ueber <= 0:
            return None
        if beste is None or ueber < beste[0]:
            richtung = ax if (pa.mean() - pb.mean()) >= 0 else -ax
            beste = (float(ueber), richtung)
    return beste


def _hoehen_ueberlappen(k, h):
    z0 = float(k.get("z", 0.0) or 0.0)
    return min(z0 + k["h"], h["z1"]) - max(z0, h["z0"]) > KONTAKT_TOL


def _wand_innen(wand, kamera_xy):
    """Wand (c, u) -> (c, n): n zeigt in den Raum (auf die Seite, auf der die Kamera steht)."""
    c, u = np.asarray(wand[0], float), np.asarray(wand[1], float)
    n = np.array([-u[1], u[0]])
    if n @ (np.asarray(kamera_xy, float)[:2] - c) < 0:
        n = -n
    return c, n


def kollision_aufloesen(k, hindernisse, waende=(), kamera_xy=(0.0, 0.0)):
    """Schiebt Objekt k (dict, wird nicht verändert) aus allen Hindernissen heraus und vor alle Wände.
    waende: Liste (c, u, name) wie von wand_linie. Gibt (neues_objekt, namen_der_beruehrten) zurück."""
    k = dict(k)
    beruehrt = []
    innen = [(_wand_innen(w[:2], kamera_xy), w[2] if len(w) > 2 else "Wand") for w in waende]
    for _ in range(12):
        bewegt = False
        for h in hindernisse:
            if not _hoehen_ueberlappen(k, h):
                continue
            v = _verdraengung(koerper_grundriss(k), np.asarray(h["poly"], float))
            if v is None or v[0] <= 1e-3:
                continue
            schub = v[1] * (v[0] + 1e-3)
            k["x"], k["y"] = float(k["x"] + schub[0]), float(k["y"] + schub[1])
            bewegt = True
            if h["name"] not in beruehrt:
                beruehrt.append(h["name"])
        for (c, n), name in innen:
            tief = float(((koerper_grundriss(k) - c) @ n).min())
            if tief < -1e-3:
                k["x"], k["y"] = float(k["x"] - n[0] * tief), float(k["y"] - n[1] * tief)
                bewegt = True
                if name not in beruehrt:
                    beruehrt.append(name)
        if not bewegt:
            break
    return k, beruehrt


def koerper_schieben(k, ziel_xy, hindernisse, waende=(), kamera_xy=(0.0, 0.0), schritt=15.0):
    """Objekt in kleinen Schritten zum Ziel bewegen und dabei an Hindernissen entlang gleiten
    (springt nicht durch ein Möbel hindurch). Gibt (neues_objekt, namen_der_beruehrten) zurück."""
    k = dict(k)
    rest = np.asarray(ziel_xy, float)[:2] - (k["x"], k["y"])
    beruehrt = []
    for _ in range(int(math.ceil(float(np.linalg.norm(rest)) / schritt)) + 20):
        lr = float(np.linalg.norm(rest))
        if lr < 1e-6:
            break
        d = rest * min(1.0, schritt / lr)
        alt = np.array([k["x"], k["y"]])
        k["x"], k["y"] = float(k["x"] + d[0]), float(k["y"] + d[1])
        k, b = kollision_aufloesen(k, hindernisse, waende, kamera_xy)
        beruehrt += [x for x in b if x not in beruehrt]
        rest = rest - d
        schub = (np.array([k["x"], k["y"]]) - alt) - d
        ls = float(np.linalg.norm(schub))
        if ls > 1e-6:                                   # angestoßen: nur noch entlang der Kante weiter (gleiten)
            n = schub / ls
            if rest @ n < 0:
                rest = rest - (rest @ n) * n
    return k, beruehrt


def _flaeche_ueberlappt(k, h):
    v = _verdraengung(koerper_grundriss(k), np.asarray(h["poly"], float))
    return v is not None and v[0] > KONTAKT_TOL


def stuetz_hoehe(k, hindernisse, bis=None):
    """Höchste Oberkante unter dem Objekt (0 = Boden). 'bis': nur Oberkanten bis zu dieser Höhe zählen."""
    bis = float(k.get("z", 0.0) or 0.0) + KONTAKT_TOL if bis is None else bis
    best = 0.0
    for h in hindernisse:
        if best < h["z1"] <= bis and _flaeche_ueberlappt(k, h):
            best = float(h["z1"])
    return best


def steht_auf(k, hindernisse):
    """Steht das Objekt auf einem Hindernis (Unterkante = dessen Oberkante, Grundflächen überlappen)?"""
    z = float(k.get("z", 0.0) or 0.0)
    return z > 0 and any(abs(h["z1"] - z) <= KONTAKT_TOL and _flaeche_ueberlappt(k, h) for h in hindernisse)


def auf_hindernis_stellen(k, hindernisse, waende=(), kamera_xy=(0.0, 0.0), max_abstand=600.0):
    """Objekt auf das nächstgelegene Möbel stellen: Unterkante = Oberkante des Möbels, Mitte notfalls auf das Möbel
    rücken. Gibt (neues_objekt, name) zurück oder (None, None), wenn kein Möbel in der Nähe ist."""
    mitte = np.array([k["x"], k["y"]], float)
    beste = None
    for h in hindernisse:
        P = np.asarray(h["poly"], float)
        c = P.mean(axis=0)
        u, v = P[1] - P[0], P[3] - P[0]
        lu, lv = float(np.linalg.norm(u)), float(np.linalg.norm(v))
        if lu < 1 or lv < 1:
            continue
        u, v = u / lu, v / lv
        lok = np.array([(mitte - c) @ u, (mitte - c) @ v])
        geklemmt = np.clip(lok, [-lu / 2, -lv / 2], [lu / 2, lv / 2])
        abstand = float(np.linalg.norm(lok - geklemmt))
        if abstand <= max_abstand and (beste is None or abstand < beste[0]):
            beste = (abstand, h, c + geklemmt[0] * u + geklemmt[1] * v)
    if beste is None:
        return None, None
    _, h, punkt = beste
    neu = dict(k, z=float(h["z1"]))
    if not _flaeche_ueberlappt(neu, h):
        neu["x"], neu["y"] = float(punkt[0]), float(punkt[1])
    andere = [x for x in hindernisse if x is not h]
    neu, _ = kollision_aufloesen(neu, andere, waende, kamera_xy)
    return neu, h["name"]

# ======================================================================
# Möbel aus ZWEI Fotos: jede Ecke als echter 3D-Punkt
# ======================================================================
# Voraussetzung: Das Bezugs-Board liegt in beiden Fotos an derselben Stelle. Dann sind beide Kameras im selben
# Koordinatensystem bekannt, und jede Ecke, die in beiden Fotos angeklickt wurde, ergibt sich als Schnitt der
# beiden Sehstrahlen. Die Annahme "die Ecke berührt den Boden" entfällt.
def _strahlen_schnitt(C1, d1, C2, d2):
    """Punkt, der beiden Sehstrahlen am nächsten liegt -> (punkt, luecke_mm, winkel_grad)."""
    w = C1 - C2
    b, d, e = float(d1 @ d2), float(d1 @ w), float(d2 @ w)
    den = 1.0 - b * b
    if den < 1e-6:
        raise MessFehler("Die beiden Fotos zeigen diese Ecke aus derselben Richtung. Bitte das zweite Foto von einer "
                         "deutlich anderen Stelle aus aufnehmen.")
    s, t = (b * e - d) / den, (e - b * d) / den
    if s <= 0 or t <= 0:
        raise MessFehler("Die Sehstrahlen einer Ecke treffen sich nicht vor den Kameras - wurde in beiden Fotos "
                         "dieselbe Ecke geklickt?")
    A, B = C1 + s * d1, C2 + t * d2
    return 0.5 * (A + B), float(np.linalg.norm(A - B)), math.degrees(math.acos(max(-1.0, min(1.0, b))))


def zwei_foto_roh(modell1, punkte1, modell2, punkte2):
    """Vier Möbel-Ecken (Reihenfolge wie bei 'Möbel als Quader') aus zwei Fotos -> Maße aus echten 3D-Punkten."""
    if len(punkte1) < 4 or len(punkte2) < 4:
        raise MessFehler("In beiden Fotos werden die 4 Möbel-Ecken gebraucht.")
    X, luecken, winkel = [], [], []
    for p1, p2 in zip(punkte1[:4], punkte2[:4]):
        C1, d1 = modell1.strahl(p1)
        C2, d2 = modell2.strahl(p2)
        x, l, w = _strahlen_schnitt(C1, d1, C2, d2)
        X.append(x)
        luecken.append(l)
        winkel.append(w)
    X = np.array(X)
    hoch = modell1.hoch
    return {"punkte3d": X, "luecke": max(luecken), "winkel": min(winkel),
            "bodenabstand": float(np.mean(X[:3] @ hoch)),
            "masse": {"breite": float(np.linalg.norm(X[1] - X[0])), "tiefe": float(np.linalg.norm(X[2] - X[1])),
                      "hoehe": float(np.linalg.norm(X[3] - X[1]))}}


def zwei_foto_quader(szene1, punkte1, szene2, punkte2):
    """Wie zwei_foto_roh, zusätzlich mit Unsicherheit (ca. 95 %) je Maß und Hinweisen. Wirft MessFehler."""
    if szene1.key != szene2.key:
        raise MessFehler("Die beiden Fotos haben unterschiedliche Bezugs-Boards (%s und %s). In beiden Fotos muss "
                         "dasselbe Board am Boden zu sehen sein." % (szene1.key, szene2.key))
    if abs(szene1.feld_mm - szene2.feld_mm) > 1e-6:
        raise MessFehler("Die beiden Fotos wurden mit unterschiedlicher Board-Größe ausgewertet.")
    e = zwei_foto_roh(szene1.modell, punkte1, szene2.modell, punkte2)
    rng = np.random.default_rng(2024)
    proben = {k: [] for k in e["masse"]}
    for m1, m2 in zip(szene1.stichproben, szene2.stichproben):
        p1 = [np.asarray(p, float) + rng.normal(0.0, KLICK_SIGMA_PX, 2) for p in punkte1[:4]]
        p2 = [np.asarray(p, float) + rng.normal(0.0, KLICK_SIGMA_PX, 2) for p in punkte2[:4]]
        try:
            r = zwei_foto_roh(m1, p1, m2, p2)
        except MessFehler:
            continue
        f = 1.0 + rng.normal(0.0, MASSSTAB_SIGMA)
        for k in proben:
            proben[k].append(r["masse"][k] * f)
    e["unsicher_masse"] = {k: _streuung(v) for k, v in proben.items()}
    e["hinweise"] = []
    if e["luecke"] > 25.0:
        e["hinweise"].append("Die Sehstrahlen einer Ecke liegen %.0f mm auseinander. Entweder wurde das Board zwischen "
                             "den Fotos bewegt, oder es wurden nicht dieselben Ecken in derselben Reihenfolge geklickt."
                             % e["luecke"])
    if e["winkel"] < 8.0:
        e["hinweise"].append("Die beiden Fotos unterscheiden sich nur um %.0f Grad im Blickwinkel - mit 20 bis 40 Grad "
                             "wird es deutlich genauer." % e["winkel"])
    return e


# ======================================================================
# Kalibrierung
# ======================================================================
def kalibriere(objs, imgs, groesse, exif=None):
    """Kamerakalibrierung aus mehreren Board-Fotos. Gibt dict zurück (K, dist, Fehler ...).

    Bewusst nur wenige freie Parameter (Brennweite, Bildmittelpunkt, Verzeichnung k1), weil ein
    5x3-Board nur 8 Ecken pro Foto liefert. Test mit simulierten Fotos: ca. 0,4 % Brennweitenfehler bei 30 Fotos.
    """
    w, h = groesse
    k0 = kamera_aus_exif(groesse, exif or {}).K
    flags = (cv2.CALIB_USE_INTRINSIC_GUESS | cv2.CALIB_FIX_ASPECT_RATIO | cv2.CALIB_ZERO_TANGENT_DIST |
             cv2.CALIB_FIX_K2 | cv2.CALIB_FIX_K3)
    O = [np.asarray(o, np.float32).reshape(-1, 1, 3) for o in objs]
    I = [np.asarray(i, np.float32).reshape(-1, 1, 2) for i in imgs]
    res = cv2.calibrateCameraExtended(O, I, (w, h), k0.copy(), np.zeros((5, 1)), flags=flags)
    rms, K, dist, rvecs, tvecs, std_int = res[0], res[1], res[2], res[3], res[4], res[5]
    pro_bild = []
    for o, i, r, t in zip(O, I, rvecs, tvecs):
        p, _ = cv2.projectPoints(o, r, t, K, dist)
        pro_bild.append(float(math.sqrt(np.mean(np.sum((p.reshape(-1, 2) - i.reshape(-1, 2)) ** 2, axis=1)))))
    std = np.asarray(std_int).reshape(-1)
    n = len(O)
    sf_modell = float(max(std[0], std[1]) / K[0, 0]) if len(std) > 1 and K[0, 0] > 0 else 0.0
    sf_min = 0.004 if n >= 25 else (0.006 if n >= 15 else 0.009)      # aus Simulation, siehe tests/
    sigma_c = float(max(std[2], std[3])) if len(std) > 3 else 20.0
    return {"K": K, "dist": np.asarray(dist).reshape(-1), "rms": float(rms), "pro_bild": pro_bild,
            "rvecs": rvecs, "tvecs": tvecs, "sigma_f_rel": max(sf_modell, sf_min),
            "sigma_c_px": max(sigma_c, 6.0)}


def speichere_kamera(res, groesse, anzahl, pfad=KAMERA_DATEI):
    K = res["K"]
    diag = math.hypot(*groesse)
    d = {"K": np.asarray(K).tolist(), "dist": [float(x) for x in res["dist"]],
         "bildgroesse": [int(groesse[0]), int(groesse[1])], "fehler_px": round(res["rms"], 4),
         "anzahl_fotos": int(anzahl),
         "sigma_f_rel": round(res["sigma_f_rel"], 5),
         "sigma_c_px": round(res["sigma_c_px"], 2),
         "f35_aequivalent_mm": round(float(K[0, 0]) * 43.27 / diag, 2),
         "datum": datetime.datetime.now().strftime("%Y-%m-%d %H:%M")}
    if os.path.isfile(pfad):
        try:
            os.replace(pfad, pfad[:-5] + "_alt.json")
        except OSError:
            pass
    with open(pfad, "w", encoding="utf-8") as f:
        json.dump(d, f, indent=2)
    return d


# ======================================================================
# Projekt speichern / laden, Export
# ======================================================================
def projekt_pfad(foto_pfad):
    return os.path.splitext(foto_pfad)[0] + "_messung.json"


def speichere_projekt(foto_pfad, rohgroesse, feld_mm, waende, messungen, koerper=None):
    d = {"version": 1, "foto": os.path.basename(foto_pfad), "bildgroesse": list(rohgroesse),
         "feld_mm": feld_mm, "waende": waende, "messungen": messungen, "koerper": koerper or []}
    pfad = projekt_pfad(foto_pfad)
    tmp = pfad + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, indent=1, ensure_ascii=False)
    os.replace(tmp, pfad)
    return pfad


def lade_projekt(foto_pfad, rohgroesse):
    """Gibt (waende, messungen) zurück oder None, wenn keine/passende Datei da ist."""
    try:
        with open(projekt_pfad(foto_pfad), "r", encoding="utf-8") as f:
            d = json.load(f)
        if list(d.get("bildgroesse", [])) != list(rohgroesse):
            return None
        waende = []
        for w in d.get("waende", []):
            eintrag = {"name": str(w["name"]), "punkte": [[float(a), float(b)] for a, b in w.get("punkte", [])]}
            if w.get("auto") in BOARD_KEYS:
                eintrag["auto"] = w["auto"]
            waende.append(eintrag)
        messungen = []
        for m in d.get("messungen", []):
            art = m["art"]
            if art not in ("boden", "hoehe", "wand", "wandabstand", "quader", "moebel"):
                continue
            pk = [[float(a), float(b)] for a, b in m["punkte"]]
            wand = m.get("wand")
            if wand is not None and not (0 <= int(wand) < len(waende)):
                continue
            eintrag = {"art": art, "punkte": pk, "wand": None if wand is None else int(wand),
                       "notiz": str(m.get("notiz", ""))}
            if isinstance(m.get("auto"), int):
                eintrag["auto"] = m["auto"]               # automatisch erkanntes Möbel Nr. ...
            if isinstance(m.get("mid"), str) and m["mid"]:
                eintrag["mid"] = m["mid"][:40]            # Kennung (für Objekte, die aus dieser Messung stammen)
            if art == "moebel" and m.get("board_oben") is True:
                eintrag["board_oben"] = True              # Board lag oben auf dem Möbel
            if art == "moebel" and isinstance(m.get("hoehe_hand"), (int, float)) and 20 <= m["hoehe_hand"] <= 4000:
                eintrag["hoehe_hand"] = float(m["hoehe_hand"])   # von Hand gemessene Höhe (Zollstock)
            messungen.append(eintrag)
        return waende, messungen
    except Exception:
        return None


def lade_koerper(foto_pfad, rohgroesse):
    """Gespeicherte Quader-Objekte eines Fotos (leere Liste, wenn es keine gibt)."""
    try:
        with open(projekt_pfad(foto_pfad), "r", encoding="utf-8") as f:
            d = json.load(f)
        if list(d.get("bildgroesse", [])) != list(rohgroesse):
            return []
        liste = []
        for k in d.get("koerper", []):
            try:
                liste.append(pruefe_koerper(k))
            except MessFehler:
                continue
        return liste
    except Exception:
        return []


def zahl(v, stellen=1):
    """Zahl mit deutschem Dezimalkomma."""
    if v is None:
        return "-"
    t = "%.*f" % (stellen, v)
    if float(t) == 0:
        t = t.lstrip("-")
    return t.replace(".", ",")


ART_NAMEN = {"boden": "Strecke am Boden", "hoehe": "Höhe (senkrecht)",
             "wand": "Strecke an Wand", "wandabstand": "Abstand zur Wand", "quader": "Möbel (unten gemessen)",
             "moebel": "Möbel"}
