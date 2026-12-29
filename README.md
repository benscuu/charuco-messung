# ChArUco Messung Prototyp-App

Die App ist ein Forschungsprototyp und im Forschungsprojekt **Digitale Werkstatt** entstanden. Die Programmierung erfolgte mit Hilfe von Anthropic Claude Code.

## Installation: (Android, Chrome)

1. Den Link (https://benscuu.github.io/charuco-messung) in **Chrome** öffnen.
2. Warten, bis Download abgeschlossen ist (einmalig ~26 MB).
3. Oben rechts auf die **drei Punkte** tippen, dann auf **Installieren und Verknüpfung erstellen** und dann auf **Installieren**.
4. Die App über das neue Symbol starten. Sie läuft jetzt auch offline.

## Vorbereitung: (Hinweise/Anleitungen in der App)

1. **Boards drucken:** Board A und B auf A4, Größe 100 %.
2. **Druckgröße prüfen:** Alle 5 Felder nebeneinander sind zusammen 290 mm breit.
3. **Kamera kalibrieren:** einmal pro Handy, etwa 10 Minuten.

## Hinweise:

- Fotos und Maße bleiben auf dem Handy, nichts wird hochgeladen.
- Wenn in Chrome die Websitedaten gelöscht werden, entfernt es auch die Messungs-Historie und Kalibrierungen. Wichtiges sollte daher vorher exportiert werden.
- Getestet wurde die App auf dem Samsung Galaxy S25.

## Verwendete Software:

Diese Bausteine liegen nicht in diesem Repository. Die App lädt sie beim ersten Start von [jsDelivr](https://www.jsdelivr.com). Es gelten ihre eigenen Lizenzen.

| Baustein | Wofür | Lizenz |
|---|---|---|
| [Pyodide 0.29.0](https://github.com/pyodide/pyodide) | Python im Browser | [MPL 2.0](https://github.com/pyodide/pyodide/blob/0.29.0/LICENSE) |
| [OpenCV 4.11.0](https://github.com/opencv/opencv) | Board-Erkennung, Kameralage, Kalibrierung | [Apache 2.0](https://github.com/opencv/opencv/blob/4.11.0/LICENSE) |
| [opencv-python](https://github.com/opencv/opencv-python) | OpenCV für Python | [MIT](https://github.com/opencv/opencv-python/blob/4.x/LICENSE.txt), [weitere Bestandteile](https://github.com/opencv/opencv-python/blob/4.x/LICENSE-3RD-PARTY.txt) |
| [NumPy 2.2.5](https://github.com/numpy/numpy) | Rechnen | [BSD 3-Clause](https://github.com/numpy/numpy/blob/v2.2.5/LICENSE.txt) |
