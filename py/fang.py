# -*- coding: utf-8 -*-
"""
Magnetischer Fang für Messpunkte (ohne Fenster - die Oberfläche steht in messen2.py).

Zwei Teile:
  1. fang_lokal(): rund um den Mauszeiger nach Ecken und Kanten suchen (volle Auflösung, auf Bruchteile
     eines Pixels genau). Eine Ecke ist ein Punkt mit starkem Kontrast in zwei Richtungen ODER der
     Schnittpunkt zweier gerader Kanten (das klappt auch bei runden, verdeckten oder dunklen Ecken).
  2. vorschlaege(): einmal pro Foto alle geraden Kanten suchen und mit der Kameralage sortieren:
     Kanten, die im Raum senkrecht stehen, zeigen im Foto genau auf einen Punkt (den „Fluchtpunkt der
     Senkrechten“). Möbelkanten sind fast immer so. Ihre Schnittpunkte mit anderen Kanten sind gute
     Kandidaten für Möbelecken. Das Board selbst wird ausgeblendet (dort gibt es sehr viele Ecken).

Alle Punkte im Roh-Bild (Sensor-Ausrichtung), wie in messkern.py.
Werkzeuge: OpenCV (Line Segment Detector = LSD, Shi-Tomasi-Ecken, cornerSubPix) - frei und ohne Grafikkarte.
"""
import math
import numpy as np
import cv2

FANG_RADIUS_BILDSCHIRM = 14.0   # so weit (Bildschirm-Pixel) springt ein Punkt höchstens
MIN_KONTRAST_ECKE = 0.004       # Mindest-Eigenwert (cornerMinEigenVal, Grauwerte 0..1) - darunter kein Eckenfang
MIN_LAENGE_LOKAL = 14.0         # kürzere Kanten (Roh-Pixel) zählen beim lokalen Fang nicht
MIN_KONTRAST_KANTE = 15.0       # Grauwert-Unterschied quer zur Kante (0..255), darunter kein Kantenfang
WINKEL_MIN = 25.0               # zwei Kanten bilden erst ab diesem Winkel (Grad) eine Ecke
SENKRECHT_TOL_GRAD = 1.5        # so genau muss eine Kante auf den Fluchtpunkt der Senkrechten zeigen
VORSCHLAG_MAX_BREITE = 2000     # Vorschläge auf verkleinertem Bild (schneller, reicht für die Übersicht)
VORSCHLAG_MIN_LAENGE = 30.0     # Roh-Pixel (kürzere Kanten werden nicht gesucht)
VORSCHLAG_MAX_ECKEN = 600
VORSCHLAG_MIN_KONTRAST = 12.0   # Grauwert-Unterschied quer zur Kante (siehe kontrast()), darunter weglassen
VORSCHLAG_MAX_SENKRECHT = 60    # so viele senkrechte Kanten höchstens (die stärksten)
VORSCHLAG_MAX_ANDERE = 150      # so viele übrige Kanten höchstens
VORSCHLAG_MAX_ENTFERNUNG = 4000.0   # mm vom Board: weiter weg gibt es keine Fußpunkte (Fenster, Wandbilder ...)
KANTE_WEICH = 0.45              # Kontrast dicht an der Kante / weiter weg: darunter weicher Übergang (Schatten, Falte)
KANTE_SCHMAL = 1.6              # darüber eine dünne Linie (Fuge, Holzstreifen)


# ----------------------------------------------------------------------
# kleine Geometrie
# ----------------------------------------------------------------------
def grau_bild(bgr):
    if bgr.ndim == 2:
        return bgr
    return cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)


def segmente(grau, min_laenge=0.0):
    """Gerade Kanten (LSD) als Array (N, 4): x0, y0, x1, y1 - Pixelmitte bei ganzen Zahlen."""
    if grau.shape[0] < 8 or grau.shape[1] < 8:
        return np.zeros((0, 4))
    lsd = cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD)     # pro Aufruf neu: nicht threadsicher
    res = lsd.detect(grau)[0]
    if res is None:
        return np.zeros((0, 4))
    s = np.asarray(res, np.float64).reshape(-1, 4)        # LSD: Pixelmitte bei ganzen Zahlen (geprüft an Testfotos)
    if min_laenge > 0:
        s = s[np.hypot(s[:, 2] - s[:, 0], s[:, 3] - s[:, 1]) >= min_laenge]
    return s


def laengen(s):
    return np.hypot(s[:, 2] - s[:, 0], s[:, 3] - s[:, 1])


def schnitt(a, b):
    """Schnittpunkt der (unendlich verlängerten) Geraden zweier Segmente oder None bei parallelen."""
    x1, y1, x2, y2 = a
    x3, y3, x4, y4 = b
    d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(d) < 1e-9:
        return None
    t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d
    return np.array([x1 + t * (x2 - x1), y1 + t * (y2 - y1)])


def winkel(a, b):
    """Winkel zwischen zwei Segmenten in Grad (0..90)."""
    u = np.array([a[2] - a[0], a[3] - a[1]])
    v = np.array([b[2] - b[0], b[3] - b[1]])
    nu, nv = np.linalg.norm(u), np.linalg.norm(v)
    if nu < 1e-9 or nv < 1e-9:
        return 0.0
    c = abs(float(u @ v)) / (nu * nv)
    return math.degrees(math.acos(min(1.0, c)))


def abstand_segment(p, s):
    """Abstand eines Punkts zum (endlichen) Segment und der nächste Punkt darauf."""
    a = np.array(s[:2], float)
    b = np.array(s[2:4], float)
    d = b - a
    l2 = float(d @ d)
    t = 0.0 if l2 < 1e-12 else max(0.0, min(1.0, float((np.asarray(p, float) - a) @ d) / l2))
    q = a + t * d
    return float(np.linalg.norm(np.asarray(p, float) - q)), q


def _abstaende_segmente(punkte, segs):
    """Abstand jedes Punkts zu jedem Segment: Matrix (P, S)."""
    P = np.asarray(punkte, float).reshape(-1, 1, 2)
    a = segs[None, :, :2]
    d = segs[None, :, 2:4] - a
    l2 = np.maximum((d ** 2).sum(-1), 1e-12)
    t = np.clip(((P - a) * d).sum(-1) / l2, 0.0, 1.0)
    q = a + t[..., None] * d
    return np.hypot(*(P - q).transpose(2, 0, 1))


def im_polygon(p, polygone):
    for poly in polygone or ():
        if cv2.pointPolygonTest(np.asarray(poly, np.float32).reshape(-1, 1, 2), (float(p[0]), float(p[1])), False) >= 0:
            return True
    return False


# ----------------------------------------------------------------------
# 1. Fang rund um einen Punkt
# ----------------------------------------------------------------------
def _ausschnitt(grau, p, halb):
    h, w = grau.shape[:2]
    x0, y0 = int(max(0, math.floor(p[0] - halb))), int(max(0, math.floor(p[1] - halb)))
    x1, y1 = int(min(w, math.ceil(p[0] + halb) + 1)), int(min(h, math.ceil(p[1] + halb) + 1))
    return grau[y0:y1, x0:x1], x0, y0


def ecken_lokal(grau, p, radius):
    """Kontrast-Ecken (Shi-Tomasi, verfeinert) im Kreis um p: Liste (punkt, staerke)."""
    halb = radius + 8
    patch, x0, y0 = _ausschnitt(grau, p, halb)
    if patch.shape[0] < 12 or patch.shape[1] < 12:
        return []
    f = patch.astype(np.float32) / 255.0
    eig = cv2.cornerMinEigenVal(f, 7, 3)
    pts = cv2.goodFeaturesToTrack(patch, 12, 0.05, 3, blockSize=7)
    if pts is None:
        return []
    pts = np.asarray(pts, np.float32).reshape(-1, 1, 2)
    staerke = np.array([eig[int(round(q[0][1])), int(round(q[0][0]))] for q in pts])
    gut = staerke >= MIN_KONTRAST_ECKE
    if not gut.any():
        return []
    pts, staerke = pts[gut], staerke[gut]
    krit = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.01)
    try:
        pts = cv2.cornerSubPix(patch, pts.copy(), (4, 4), (-1, -1), krit)
    except cv2.error:
        pass
    res = []
    for q, st in zip(pts.reshape(-1, 2), staerke):
        g = np.array([q[0] + x0, q[1] + y0], float)
        if np.linalg.norm(g - np.asarray(p, float)) <= radius:
            res.append((g, float(st)))
    return res


def kanten_lokal(grau, p, radius):
    """Gerade Kanten um p (Roh-Koordinaten)."""
    halb = radius + 16
    patch, x0, y0 = _ausschnitt(grau, p, halb)
    s = segmente(patch, MIN_LAENGE_LOKAL)
    if len(s):
        s = s + np.array([x0, y0, x0, y0], float)
        s = s[kontrast(grau, s, abstand=2.5) >= MIN_KONTRAST_KANTE]     # Struktur (Kork, Teppich) weglassen
    return s


def schnitte(segs, nah=6.0, mitte=None, radius=None):
    """Schnittpunkte von Kantenpaaren, die sich wirklich (fast) berühren: Liste (punkt, i, j)."""
    res = []
    n = len(segs)
    for i in range(n):
        for j in range(i + 1, n):
            if winkel(segs[i], segs[j]) < WINKEL_MIN:
                continue
            x = schnitt(segs[i], segs[j])
            if x is None:
                continue
            if mitte is not None and np.linalg.norm(x - np.asarray(mitte, float)) > radius:
                continue
            if abstand_segment(x, segs[i])[0] <= nah and abstand_segment(x, segs[j])[0] <= nah:
                res.append((x, i, j))
    return res


def punkt_aus_linien(segs):
    """Punkt mit dem kleinsten Abstand zu allen Geraden (Ausgleich, z. B. drei Kanten an einer Möbelecke)."""
    A, b = [], []
    for s in segs:
        d = np.array([s[2] - s[0], s[3] - s[1]], float)
        n = np.array([-d[1], d[0]]) / max(np.linalg.norm(d), 1e-9)
        A.append(n)
        b.append(float(n @ np.array(s[:2], float)))
    x, *_ = np.linalg.lstsq(np.array(A), np.array(b), rcond=None)
    return x


def _schnitt_gruppen(segs, liste, weite=6.0):
    """Dicht beieinander liegende Kantenschnitte (gleiche Ecke) zu einem Punkt zusammenfassen."""
    gruppen = []
    for x, i, j in liste:
        for g in gruppen:
            if np.linalg.norm(x - g["mitte"]) <= weite:
                g["punkte"].append(x)
                g["idx"].update((i, j))
                g["mitte"] = np.mean(g["punkte"], axis=0)
                break
        else:
            gruppen.append({"punkte": [x], "idx": {i, j}, "mitte": x})
    res = []
    for g in gruppen:
        idx = sorted(g["idx"])
        x = punkt_aus_linien([segs[i] for i in idx]) if len(idx) > 2 else g["punkte"][0]
        if np.linalg.norm(x - g["mitte"]) > weite:          # Ausgleich unplausibel: Mitte nehmen
            x = g["mitte"]
        res.append((np.asarray(x, float), idx))
    return res


def fang_lokal(grau, p, radius, nur_ecken=False):
    """Bester Fangpunkt in der Nähe von p (Roh-Koordinaten).

    Rückgabe: dict(punkt=(x, y), art='ecke'|'kante', abstand=Pixel, segmente=[...]) oder None.
    Ecken haben Vorrang vor Kanten (wie der Objektfang in CAD-Programmen)."""
    p = np.asarray(p, float)
    radius = float(radius)
    segs = kanten_lokal(grau, p, radius)
    kandidaten = []
    for x, idx in _schnitt_gruppen(segs, schnitte(segs, mitte=p, radius=radius)):
        kandidaten.append((float(np.linalg.norm(x - p)), x, [segs[i] for i in idx]))
    enden = np.vstack([segs[:, :2], segs[:, 2:4]]) if len(segs) else np.zeros((0, 2))
    for q, _ in ecken_lokal(grau, p, radius):
        # Kontrast-Ecke dicht an einem Kantenschnitt: der Schnitt ist genauer (gerade Kanten über viele Pixel)
        if any(np.linalg.norm(q - k[1]) < 2.5 for k in kandidaten):
            continue
        # nur Ecken, an denen auch eine gerade Kante endet - sonst sind es Flecken einer Struktur (Kork, Maserung)
        if not len(enden) or np.min(np.linalg.norm(enden - q, axis=1)) > 4.0:
            continue
        kandidaten.append((float(np.linalg.norm(q - p)), q, []))
    if kandidaten:
        d, q, ss = min(kandidaten, key=lambda k: k[0])
        return {"punkt": (float(q[0]), float(q[1])), "art": "ecke", "abstand": d, "segmente": [list(s) for s in ss]}
    if nur_ecken or not len(segs):
        return None
    beste = None
    for s in segs:
        d, q = abstand_segment(p, s)
        if d <= radius * 0.75 and (beste is None or d < beste[0]):
            beste = (d, q, s)
    if beste is None:
        return None
    d, q, s = beste
    return {"punkt": (float(q[0]), float(q[1])), "art": "kante", "abstand": d, "segmente": [list(s)]}


# ----------------------------------------------------------------------
# 2. Vorschläge für das ganze Foto (mit Kameralage sortiert)
# ----------------------------------------------------------------------
def fluchtpunkt_senkrecht(modell):
    """Fluchtpunkt aller senkrechten Linien im Roh-Bild (homogen, 3 Werte)."""
    v = modell.K @ (modell.R @ np.array([0.0, 0.0, 1.0]))
    return v / max(1e-12, np.linalg.norm(v))


def senkrecht_maske(segs, modell, tol_grad=SENKRECHT_TOL_GRAD):
    """True für Kanten, die im Raum senkrecht stehen (zeigen auf den Fluchtpunkt der Senkrechten)."""
    if modell is None or not len(segs):
        return np.zeros(len(segs), bool)
    v = fluchtpunkt_senkrecht(modell)
    m = (segs[:, :2] + segs[:, 2:4]) / 2.0
    d = segs[:, 2:4] - segs[:, :2]
    w = v[None, :2] - m * v[2]                       # Richtung von der Kantenmitte zum Fluchtpunkt
    nd = np.linalg.norm(d, axis=1)
    nw = np.maximum(np.linalg.norm(w, axis=1), 1e-12)
    c = np.abs((d * w).sum(1)) / np.maximum(nd * nw, 1e-12)
    ang = np.degrees(np.arccos(np.clip(c, 0.0, 1.0)))
    tol = np.maximum(tol_grad, np.degrees(np.arctan(2.0 / np.maximum(nd, 1.0))))   # kurze Kanten: etwas großzügiger
    return ang <= tol


def verbinden(segs, max_winkel=2.0, max_quer=2.5, max_luecke=25.0):
    """Fast fluchtende Teilstücke einer Kante zu einem Segment zusammenfassen (alle Paare auf einmal gerechnet)."""
    s = np.asarray(segs, float).reshape(-1, 4)
    for _ in range(4):                               # zusammengesetzte Stücke können neue Nachbarn bekommen
        n = len(s)
        if n < 2:
            break
        a = s[:, :2]
        L = np.maximum(laengen(s), 1e-9)
        u = (s[:, 2:4] - a) / L[:, None]
        nv = np.stack([-u[:, 1], u[:, 0]], 1)
        ang = np.degrees(np.arccos(np.clip(np.abs(u @ u.T), 0.0, 1.0)))
        P0 = s[None, :, :2] - a[:, None, :]          # [i, j]: Enden von j relativ zu Kante i
        P1 = s[None, :, 2:4] - a[:, None, :]
        quer = np.maximum(np.abs((P0 * nv[:, None, :]).sum(-1)), np.abs((P1 * nv[:, None, :]).sum(-1)))
        t0, t1 = (P0 * u[:, None, :]).sum(-1), (P1 * u[:, None, :]).sum(-1)
        luecke = np.maximum(np.maximum(np.minimum(t0, t1) - L[:, None], -np.maximum(t0, t1)), 0.0)
        M = (ang <= max_winkel) & (quer <= max_quer) & (luecke <= max_luecke)
        M = M & M.T
        np.fill_diagonal(M, False)
        if not M.any():
            break
        gruppe = -np.ones(n, int)                    # zusammenhängende Gruppen suchen
        for i in range(n):
            if gruppe[i] >= 0:
                continue
            gruppe[i] = i
            stapel = [i]
            while stapel:
                k = stapel.pop()
                for j in np.nonzero(M[k] & (gruppe < 0))[0]:
                    gruppe[j] = i
                    stapel.append(j)
        neu = []
        for g in np.unique(gruppe):
            idx = np.nonzero(gruppe == g)[0]
            if len(idx) == 1:
                neu.append(s[idx[0]])
                continue
            k = idx[np.argmax(L[idx])]               # Richtung der längsten Teilkante
            pts = np.vstack([s[idx, :2], s[idx, 2:4]])
            t = (pts - a[k]) @ u[k]
            versatz = float(np.mean((pts - a[k]) @ nv[k]))
            basis = a[k] + nv[k] * versatz
            neu.append(np.concatenate([basis + u[k] * t.min(), basis + u[k] * t.max()]))
        s = np.array(neu).reshape(-1, 4)
    return s


def board_sperren(szene, rand_mm=40.0):
    """Das ganze Blatt jedes Boards im Roh-Bild (aus den erkannten Ecken per Homographie) - dort keine Vorschläge.
    rand_mm: weißer Rand und Beschriftung um die 5 x 3 Felder."""
    res = []
    if szene is None:
        return res
    for b in getattr(szene, "boards", {}).values():
        erk = b["erk"]
        e = np.asarray(erk.ecken, np.float64).reshape(-1, 2)
        o = np.asarray(erk.obj, np.float64).reshape(-1, 3)[:, :2]
        if len(e) < 4 or len(o) != len(e):
            continue
        H, _ = cv2.findHomography(o, e)
        if H is None:
            continue
        feld = float(getattr(szene, "feld_mm", 0) or 58.0)
        bx, by = 5 * feld, 3 * feld
        ecken = np.array([[-rand_mm, -rand_mm], [bx + rand_mm, -rand_mm], [bx + rand_mm, by + rand_mm],
                          [-rand_mm, by + rand_mm]], np.float64).reshape(-1, 1, 2)
        res.append(cv2.perspectiveTransform(ecken, H).reshape(-1, 2))
    return res


def kontrast(grau, segs, abstand=3.0, proben=15):
    """Helligkeitsunterschied quer zu jeder Kante (Median über die Länge, Grauwerte 0..255).
    Echte Möbelkanten gegen Wand/Boden: meist > 20, Holzmaserung oder Stoff: oft darunter."""
    if not len(segs):
        return np.zeros(0)
    h, w = grau.shape[:2]
    a, b = segs[:, None, :2], segs[:, None, 2:4]
    t = np.linspace(0.1, 0.9, proben)[None, :, None]
    p = a + t * (b - a)                                          # (N, proben, 2)
    d = segs[:, 2:4] - segs[:, :2]
    n = np.stack([-d[:, 1], d[:, 0]], 1) / np.maximum(np.linalg.norm(d, axis=1), 1e-9)[:, None]
    werte = []
    for s in (1.0, -1.0):
        q = p + s * abstand * n[:, None, :]
        x = np.clip(np.rint(q[..., 0]).astype(int), 0, w - 1)
        y = np.clip(np.rint(q[..., 1]).astype(int), 0, h - 1)
        werte.append(grau[y, x].astype(np.float64))
    return np.median(np.abs(werte[0] - werte[1]), axis=1)


def kantenart(grau, segs):
    """'hart' (Stufe, z. B. Möbelkante vor Wand), 'weich' (allmählicher Übergang: Schatten, Stofffalte)
    oder 'schmal' (dünne Linie: Fuge, Holzstreifen). Vergleich des Kontrasts dicht an der Kante und weiter weg."""
    if not len(segs):
        return np.array([], dtype=object)
    k1 = kontrast(grau, segs, abstand=1.0)
    k6 = kontrast(grau, segs, abstand=6.0)
    q = k1 / np.maximum(k6, 1.0)
    return np.where(q < KANTE_WEICH, "weich", np.where(q > KANTE_SCHMAL, "schmal", "hart")).astype(object)


def boden_schnitt(modell, p):
    """Bildpunkt -> Punkt auf dem Boden (Welt, mm) oder None (Strahl trifft den Boden nicht)."""
    C, d = modell.strahl(p)
    dh = float(d @ modell.hoch)
    if dh > -1e-3:
        return None
    return C + d * (-float(C @ modell.hoch) / dh)


def fusspunkt(seg, andere, modell):
    """Unteres Ende einer senkrechten Kante = wo das Möbel auf dem Boden steht.

    Oft verschwindet die Kante kurz vor dem Boden (Schatten, Sockel). Dann wird sie nach unten verlängert, bis sie
    auf eine andere Kante trifft (die Unterkante des Möbels). Rückgabe: (fusspunkt, oberes_ende, sicher)."""
    a, b = np.array(seg[:2], float), np.array(seg[2:4], float)
    if modell is None:
        return None, None, False
    ba, bb = boden_schnitt(modell, a), boden_schnitt(modell, b)
    if ba is None and bb is None:
        return None, None, False
    # unten ist das Ende, dessen Bodenpunkt näher an der Kamera liegt (das obere Ende „trifft“ den Boden dahinter)
    def weite(B):
        return np.inf if B is None else float(np.hypot(B[0] - modell.C[0], B[1] - modell.C[1]))
    unten, oben = (a, b) if weite(ba) <= weite(bb) else (b, a)
    L = float(np.linalg.norm(b - a))
    r = (unten - oben) / max(L, 1e-9)                  # zeigt nach unten
    beste, sicher = None, False
    for s2 in andere:
        if winkel(seg, s2) < WINKEL_MIN:
            continue
        x = schnitt(seg, s2)
        if x is None:
            continue
        t = float((x - unten) @ r)                       # wie weit unterhalb des Kantenendes
        if t < -(0.03 * L + 4.0) or t > 0.1 * L + 12.0:
            continue
        if abstand_segment(x, s2)[0] > 6.0:
            continue
        l2 = float(np.hypot(s2[2] - s2[0], s2[3] - s2[1]))
        if min(np.linalg.norm(x - np.asarray(s2[:2])), np.linalg.norm(x - np.asarray(s2[2:4]))) > max(8.0, 0.08 * l2):
            continue                                     # die Unterkante eines Möbels ENDET an der Ecke
        if beste is None or t < beste[0]:
            beste = (t, x)
    if beste is not None:
        unten, sicher = beste[1], True
    B = boden_schnitt(modell, unten)
    if B is None or np.hypot(B[0], B[1]) > VORSCHLAG_MAX_ENTFERNUNG:   # zu weit weg vom Board: kein Möbelfuß
        return None, oben, False
    return np.asarray(unten, float), oben, sicher


def vorschlaege(bild, modell=None, sperren=(), max_breite=VORSCHLAG_MAX_BREITE):
    """Alle Kanten und Eckenkandidaten des Fotos.

    Rückgabe: dict(linien=[(x0, y0, x1, y1, 'senkrecht'|'andere')],
                   ecken=[(x, y, 'fuss'|'moebel'|'ecke')]) - 'fuss' = Möbel steht hier auf dem Boden."""
    grau = grau_bild(bild)
    h, w = grau.shape[:2]
    s = min(1.0, float(max_breite) / max(h, w))
    g = cv2.resize(grau, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1.0 else grau
    segs = segmente(g, VORSCHLAG_MIN_LAENGE * s)
    if len(segs):
        segs = segs[kontrast(g, segs) >= VORSCHLAG_MIN_KONTRAST]   # Maserung, Stofffalten u. Ä. weglassen
        segs = (segs + 0.5) / s - 0.5                # zurück ins Roh-Bild
    if len(segs) and sperren:
        mitte = (segs[:, :2] + segs[:, 2:4]) / 2.0
        weg = np.array([im_polygon(m, sperren) or (im_polygon(a, sperren) and im_polygon(b, sperren))
                        for m, a, b in zip(mitte, segs[:, :2], segs[:, 2:4])], bool)
        segs = segs[~weg]
    if not len(segs):
        return {"linien": [], "ecken": []}
    senk = senkrecht_maske(segs, modell)
    klein = lambda sg: (sg + 0.5) * s - 0.5            # Roh-Bild -> verkleinertes Bild

    def gewicht(sg):
        """Lang, kontrastreich und HART (Möbelkante) zählt viel; weiche Kanten (Schatten, Stofffalten) und
        schmale Linien (Fugen, Holzstreifen) zählen weniger. Siehe kantenart()."""
        if not len(sg):
            return np.zeros(0)
        art = kantenart(g, klein(sg))
        f = np.where(art == "weich", 0.2, np.where(art == "schmal", 0.6, 1.0))
        return laengen(sg) * np.minimum(kontrast(g, klein(sg)), 80.0) * f

    # senkrechte: weiche (Schatten, Falten) ganz weglassen, Teilstücke zusammensetzen, die stärksten behalten
    sk = segs[senk]
    if len(sk):
        sk = sk[kantenart(g, klein(sk)) != "weich"]
        sk = verbinden(sk, max_luecke=max(25.0, 0.01 * math.hypot(w, h)))
        sk = sk[np.argsort(-gewicht(sk))][:VORSCHLAG_MAX_SENKRECHT]
    # übrige: erst die stärksten vorauswählen, dann zerstückelte Linien zusammensetzen
    an = segs[~senk]
    if len(an):
        an = verbinden(an[np.argsort(-gewicht(an))][:400])
        pool_andere = an                                # alle (auch schwächere) für die Fußpunkt-Suche
        an = an[np.argsort(-gewicht(an))][:VORSCHLAG_MAX_ANDERE]
    else:
        pool_andere = an
    segs = np.vstack([sk.reshape(-1, 4), an.reshape(-1, 4)])
    senk = np.concatenate([np.ones(len(sk), bool), np.zeros(len(an), bool)])
    if not len(segs):
        return {"linien": [], "ecken": []}
    L = laengen(segs)
    # Eckenkandidaten: ein Kantenende liegt (fast) auf einer anderen Kante, nicht zu flacher Winkel
    nah = np.maximum(6.0, 0.06 * L)                  # Fangweite je Kante
    enden = np.vstack([segs[:, :2], segs[:, 2:4]])
    eigen = np.concatenate([np.arange(len(segs)), np.arange(len(segs))])
    paare = []
    for k0 in range(0, len(enden), 800):             # in Blöcken: sonst wird die Abstands-Matrix sehr groß
        D = _abstaende_segmente(enden[k0:k0 + 800], segs)
        ks = np.arange(k0, min(k0 + 800, len(enden)))
        D[ks - k0, eigen[ks]] = np.inf
        for k, j in zip(*np.nonzero(D <= np.maximum(nah[eigen[ks]][:, None], nah[None, :]))):
            paare.append((k + k0, j))

    def am_ende(x, i, weite):
        return min(np.linalg.norm(x - segs[i, :2]), np.linalg.norm(x - segs[i, 2:4])) <= weite

    ecken, benutzt = [], np.zeros(len(segs), bool)
    for k, j in paare:
        i = eigen[k]
        if winkel(segs[i], segs[j]) < WINKEL_MIN:
            continue
        x = schnitt(segs[i], segs[j])
        weite = 2.5 * max(nah[i], nah[j])
        if x is None or np.linalg.norm(x - enden[k]) > weite:
            continue
        if not (0 <= x[0] <= w - 1 and 0 <= x[1] <= h - 1) or im_polygon(x, sperren):
            continue
        # Möbelecke: eine senkrechte Kante ENDET hier. Trifft eine Linie nur die Mitte einer senkrechten Kante
        # (z. B. Fliesenfuge am Möbel), ist das keine Ecke.
        moebel = (senk[i] and am_ende(x, i, weite)) or (senk[j] and am_ende(x, j, weite))
        ecken.append((x, "moebel" if moebel else "ecke", L[i] + L[j]))
        benutzt[i] = benutzt[j] = True
    # Fußpunkte (wichtigste Punkte: dort steht das Möbel auf dem Boden) und obere Enden senkrechter Kanten
    senk_idx = np.nonzero(senk)[0]

    def mitten_auf_anderer(fuss, i, oben):
        """Liegt der Punkt mitten auf einer ANDEREN senkrechten Kante, die noch weiter nach unten geht?
        Dann ist er kein Fußpunkt (z. B. Ende einer Schattierung mitten auf einem Tischbein)."""
        r = (fuss - oben) / max(np.linalg.norm(fuss - oben), 1e-9)
        for j in senk_idx:
            if j == i:
                continue
            a, b = segs[j, :2], segs[j, 2:4]
            d = (b - a) / max(np.linalg.norm(b - a), 1e-9)
            quer = abs(float((fuss - a) @ np.array([-d[1], d[0]])))       # Abstand zur verlängerten Kante j
            ta, tb = float((a - fuss) @ r), float((b - fuss) @ r)          # wie weit unterhalb von „fuss“
            if quer <= 5.0 and max(ta, tb) > 15.0 and min(ta, tb) < 40.0:  # j geht (fast lückenlos) weiter nach unten
                return True
        return False

    for i in senk_idx:
        fuss, oben, sicher = fusspunkt(segs[i], pool_andere, modell)
        if (fuss is not None and 0 <= fuss[0] <= w - 1 and 0 <= fuss[1] <= h - 1 and not im_polygon(fuss, sperren)
                and not mitten_auf_anderer(fuss, i, np.asarray(oben, float))):
            ecken.append((fuss, "fuss", (2.0 if sicher else 1.0) * L[i]))
        if oben is not None and 0 <= oben[0] <= w - 1 and 0 <= oben[1] <= h - 1 and not im_polygon(oben, sperren):
            ecken.append((np.array(oben, float), "moebel", 0.5 * L[i]))
    # doppelte zusammenfassen: Fußpunkte zuerst, dann Möbelecken, dann die stärkeren
    rang = {"fuss": 0, "moebel": 1, "ecke": 2}
    ecken.sort(key=lambda e: (rang[e[1]], -e[2]))
    weite = max(10.0, 0.004 * math.hypot(w, h))      # Punkte, die näher beieinander liegen, sind dieselbe Ecke
    rest = []
    for x, kl, st in ecken:
        if all(np.linalg.norm(x - r[0]) > weite for r in rest):
            rest.append((x, kl, st))
        if len(rest) >= VORSCHLAG_MAX_ECKEN:
            break
    # Linien: senkrechte immer, andere nur, wenn sie an einer Ecke beteiligt sind (sonst zu unruhig)
    linien = []
    for sg, sk, l, bn in zip(segs, senk, L, benutzt):
        if sk or bn:
            linien.append((float(sg[0]), float(sg[1]), float(sg[2]), float(sg[3]), "senkrecht" if sk else "andere"))
    return {"linien": linien, "ecken": [(float(x[0]), float(x[1]), kl) for x, kl, _ in rest]}


def fang_mit_vorschlaegen(grau, vors, p, radius):
    """Fang, wenn die Vorschläge eingeblendet sind: zuerst die gezeigten Eckpunkte (größerer Fangkreis),
    dann die gezeigten Linien, sonst der normale lokale Fang. Eckpunkte werden lokal nachgeschärft."""
    p = np.asarray(p, float)
    if vors:
        beste = None
        for x, y, kl in vors["ecken"]:
            d = math.hypot(x - p[0], y - p[1])
            if d <= 1.6 * radius and (beste is None or d < beste[0]):
                beste = (d, (x, y))
        if beste is not None:
            fein = fang_lokal(grau, beste[1], 5.0, nur_ecken=True)
            q = fein["punkt"] if fein else beste[1]
            return {"punkt": (float(q[0]), float(q[1])), "art": "ecke", "abstand": math.hypot(q[0] - p[0], q[1] - p[1]),
                    "segmente": fein["segmente"] if fein else [], "vorschlag": True}
    lokal = fang_lokal(grau, p, radius)
    if lokal is not None and lokal["art"] == "ecke":
        return lokal
    if vors:
        beste = None
        for x0, y0, x1, y1, kl in vors["linien"]:
            d, q = abstand_segment(p, (x0, y0, x1, y1))
            if d <= radius and (beste is None or d < beste[0]):
                beste = (d, q, [x0, y0, x1, y1])
        if beste is not None and (lokal is None or beste[0] < lokal["abstand"]):
            d, q, s = beste
            return {"punkt": (float(q[0]), float(q[1])), "art": "kante", "abstand": d, "segmente": [s], "vorschlag": True}
    return lokal
