# Glyph

GIFs und die iPhone-Kamera live in Mosaik, Raster-Formen und ASCII verwandeln – direkt im Browser, ohne Server, ohne Build-Schritt.

**Pipeline** (jede Stufe einzeln schaltbar und einstellbar):

1. **Freistellen** – Hintergrund entfernen: *Auto* (erkennt einfarbige Hintergründe bzw. berechnet bei GIFs den statischen Hintergrund aus allen Frames), *Farbe* (Chroma-Key mit Pipette), *Bewegung* (Differenz zu einem aufgenommenen Hintergrund), *Person* (On-Device-Segmentierung, optional).
2. **Extract** – Luma-Key: nur einen Helligkeitsbereich behalten.
3. **Mosaik** – Bild in Kacheln zerlegen, Abstand, Rundung, Farbstufen.
4. **Raster** – jede Zelle als Form (Quadrat, Kreis, Raute, Dreieck, Plus, Ring, Sechseck, Linie), Größe/Drehung nach Helligkeit.
5. **Matte** – Set Matte: Maske aus Freistellung/Helligkeit, umkehren, Schwelle, Hintergrund (Farbe, Original, weich, transparent).
6. **ASCII** – Zeichensätze (Klassik, Dicht, Blöcke, Braille, …) oder eigene Zeichen, Kanten-Zeichen `| / - \`, editierbarer Text-Export.
7. **Farbe** – Original, Mono, Verlauf; Auto-Tonwert, Belichtung, Kontrast, Sättigung, Gamma.
8. **3D** – Zellen wandern nach Helligkeit in die Tiefe, Orbit, Welle, Steuerung per Gyroskop oder Ziehen.

Alle Effekte laufen als WebGL2-Shader auf der GPU – dadurch funktioniert dieselbe Kette live mit der Kamera.

## Funktionen

- GIF-Suche über **Wikimedia Commons** (ohne Key), optional **GIPHY** / **Tenor** mit eigenem API-Key (wird nur lokal gespeichert)
- Eigene GIFs, Bilder und Videos aus Fotos/Dateien, GIF-Link einfügen, Drag & Drop
- **Kamera-Modus** mit Front-/Rückkamera und Hintergrund-Aufnahme (Countdown)
- Export: PNG (auch transparent), Video-Aufnahme (MP4 auf dem iPhone, bei GIFs automatisch eine Schleife), ASCII-Text kopieren/teilen
- Looks: Alles, ASCII, Mono, Raster, Mosaik, Braille, Blöcke, Tiefe, Rauten, Negativ, Sticker
- Für iPhone gebaut: Dark Mode, Safe Areas, Bottom-Sheets mit Wischgeste, als App zum Home-Bildschirm hinzufügbar (PWA, offline-fähig)

Bedienung: Ebene antippen → Einstellungen. Ebene lange drücken → an/aus. Doppeltipp auf einen Regler-Namen → zurücksetzen.

## Starten

Statische Seite – irgendein Webserver reicht:

```sh
python3 -m http.server 8000
# http://localhost:8000
```

Die Kamera braucht HTTPS (oder `localhost`). Auf dem iPhone daher über GitHub Pages öffnen.

## Deployment (GitHub Pages)

Der Workflow `.github/workflows/pages.yml` veröffentlicht die Seite bei jedem Push auf `main`.
Einmalig unter *Settings → Pages → Build and deployment → Source* **GitHub Actions** auswählen.

## Struktur

```
index.html          App-Gerüst, Icons
styles.css          Glas-UI, Dark Mode
js/main.js          App-Logik, Quellen, Kamera, Export
js/renderer.js      WebGL2-Pipeline (Freistellen → Zellen → Formen/Glyphen → 3D)
js/gif.js           eigener GIF-Decoder (LZW, Disposal)
js/sources.js       GIF-Suche (Commons, GIPHY, Tenor)
js/analysis.js      Hintergrundfarbe, Median-Hintergrund
js/person.js        optionale Personen-Segmentierung (MediaPipe, lazy)
js/state.js         Parameter, Looks, Panel-Schema
js/ui.js            Sheet, Regler, Schalter
sw.js               Service Worker (offline)
```

Datenschutz: Alles wird lokal berechnet. Kamerabilder verlassen das Gerät nicht. Nur der Modus *Person* lädt einmalig das MediaPipe-Modell von jsDelivr/Google.
