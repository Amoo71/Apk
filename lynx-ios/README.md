# LYNX SHARE für iOS

Baut [LYNX SHARE](https://github.com/Ka1-S/LYNX-SHARE) (AGPL-3.0) als unsignierte `.ipa` für iPhone und iPad.
Die Oberfläche ist die originale Lynx-Oberfläche im Querformat, herausgezoomt, damit alles auf den Bildschirm passt.

## Bauen

GitHub Actions → **Build LYNX iOS** → *Run workflow* (läuft auch bei jedem Push auf `lynx-ios/**`).
Das Ergebnis liegt als Artefakt **LYNX-iOS-ipa** am Lauf. Installieren z. B. mit LiveContainer, AltStore oder Sideloadly.

## Plugins

Im Dokumente-Ordner der App gibt es den Ordner `Plugins`. Jede Datei darin schaltet die eingebauten Plugins frei,
deren Name ein Wort enthält, das mit dem Dateinamen beginnt (die Endung zählt nicht):

- `EQ.txt` → alle EQs (Parametric EQ 2, EQUO, 7 Band EQ …)
- `Fruity Delay 3.txt` → nur Fruity Delay 3
- Datei löschen → Plugins wieder ausgeblendet

Standardmäßig angelegt: EQ, Reverb, Reeverb, LuxeVerb, Blood Overdrive, Bass Boost, Filter, Philter, Fast LP, 3x Osc,
Osc, Sampler. Änderungen gelten beim nächsten Öffnen eines Plugin-Menüs.

## Touch-Steuerung

- **Overlay** (rechts, Glas-Look, auf iOS 26+ Liquid Glass): am Griff oben verschieben, an den Rand ziehen oder antippen
  zum Einklappen. Knöpfe: *Navi* (nur schieben/zoomen, nichts bearbeiten), Werkzeuge (Zeichnen, Malen, Auswahl,
  Löschen, Schneiden, Stumm), Play, Zurück/Vor, Kopieren/Einfügen/Duplizieren, Shift/Strg/Alt zum Festhalten,
  Fenster (Playlist, Rack, Piano, Mixer, Browser).
- **Gesten** in Playlist und Piano Roll: gedrückt halten = Rechtsklick-Menü, zwei Finger = schieben, Pinch = zoomen.

## Update

In der App: Hilfe › *Check for updates...* öffnet LiveContainer mit dem festen Release-Link
(`livecontainer://install?url=...`), LiveContainer installiert die neueste Version (Dokumente bleiben).
Ohne LiveContainer öffnet sich der Download-Link im Browser.

## Logs

Im Dokumente-Ordner: `lynx-boot.log` (App geladen), `lynx-crash.log` (Absturz mit Aufrufliste),
`LYNX Settings/startup.log` (Startablauf).

## Zoom

Standard: so weit herausgezoomt, dass 1280 × 720 Punkte auf den Bildschirm passen. Eigener Wert: Datei `zoom.txt`
im Dokumente-Ordner mit einer Prozentzahl, z. B. `60`.

## Aufbau

- `LYNX_COMMIT` – die verwendete Lynx-Version
- `patches/` – die Änderungen für iOS (werden beim Bauen angewendet)
- `build.sh` – Bauskript (macOS mit Xcode)
