# ChArUco Messung App

Möbel mit dem Handy messen: gedruckte ChArUco-Boards auf den Boden legen, Foto machen, Ecken wählen. Die App zeigt Breite, Tiefe und Höhe.

## Installation: (Android, Chrome)

1. Den Link (https://benscuu.github.io/charuco-messung) in **Chrome** öffnen.
2. Warten, bis Download abgeschlossen ist (einmalig ~26 MB).
3. Oben rechts auf die **drei Punkte** tippen, dann auf **Installieren und Verknüpfung erstellen**.
4. Die App über das neue Symbol starten. Sie läuft jetzt offline.

## Vorbereitung:

1. **Boards drucken:** Board A und B auf A4, Größe 100 %.
2. **Druckgröße prüfen:** Alle 5 Felder nebeneinander sind zusammen 290 mm breit.
3. **Kamera kalibrieren:** einmal pro Handy, etwa 15 Minuten.

Die App führt durch alle drei Schritte.

## Datenschutz:

- Fotos und Maße bleiben auf dem Handy, nichts wird hochgeladen.
- Wer in Chrome die Websitedaten löscht, löscht auch die Messungen. Wichtiges sollte daher vorher als Bild oder PDF gespeichert werden.
- Getestet wurde die App auf dem Samsung Galaxy S25.

## Über das Projekt:

Die App ist im Forschungsprojekt **Digitale Werkstatt** entstanden. Sie wurde mit Hilfe von [Claude Code](https://claude.com/claude-code) programmiert.

Sie ist ein Forschungsprototyp. Alle Maße sind ohne Gewähr.

## Verwendete Software:

Diese Bausteine liegen nicht in diesem Repository. Die App lädt sie beim ersten Start von [jsDelivr](https://www.jsdelivr.com). Es gelten ihre eigenen Lizenzen.

| Baustein | Wofür | Lizenz |
|---|---|---|
| [Pyodide 0.29.0](https://github.com/pyodide/pyodide) | Python im Browser | [MPL 2.0](https://github.com/pyodide/pyodide/blob/0.29.0/LICENSE) |
| [OpenCV 4.11.0](https://github.com/opencv/opencv) | Board-Erkennung, Kameralage, Kalibrierung | [Apache 2.0](https://github.com/opencv/opencv/blob/4.11.0/LICENSE) |
| [opencv-python](https://github.com/opencv/opencv-python) | OpenCV für Python | [MIT](https://github.com/opencv/opencv-python/blob/4.x/LICENSE.txt), [weitere Bestandteile](https://github.com/opencv/opencv-python/blob/4.x/LICENSE-3RD-PARTY.txt) |
| [NumPy 2.2.5](https://github.com/numpy/numpy) | Rechnen | [BSD 3-Clause](https://github.com/numpy/numpy/blob/v2.2.5/LICENSE.txt) |
