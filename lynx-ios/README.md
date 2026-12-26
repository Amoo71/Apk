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

Standardmäßig liegt dort `Alle.txt`: damit sind **alle** eingebauten Plugins sichtbar. Wer nur eine Auswahl will,
löscht `Alle.txt` und legt Dateien wie oben an. Änderungen gelten beim nächsten Öffnen eines Plugin-Menüs.

## Live-Modus (Grooveboxen im Vollbild)

Mit **vier Fingern tippen** (oder im Kanal-Fenster eines Tekk-/Techno-Synths auf **LIVE**) wird der Bildschirm zur
Groovebox, aufgebaut und bedient wie die Hardware, mit der man allein ganze Techno-Tracks macht. Im Live-Modus ist
die Touch-Bedienung immer direkt (kein Mauszeiger). Mit **DEVICE** wählt man eines von acht Geräten (eigene
Zeichnungen, ohne Herstellernamen und Logos):

- *Groove Synth* und *Groove Sampler*: Display mit VALUE und TEMPO, Cursor-, MENU- und EXIT-Tasten, Transport,
  Touchpad (Cutoff/Resonanz oder Noten), fünf Regler-Sektionen (Oscillator, Filter, Modulation, Amp/EG, Insert FX),
  Pad-Modus-Tasten und 2 × 8 Pads. Gehäusefarbe Rot, Blau oder Graphit (im Display unter BODY).
- *Tube Groove* und *Tube Sampler*: zwei Reglerreihen, Display mit Röhren-Glühen, 16 Part-Tasten, 16 Step-Tasten.
- *Acid Box*: sechs Regler (Tuning, Cutoff, Resonanz, Env Mod, Decay, Accent), Tastatur über eine Oktave,
  Down/Up, Accent, Slide, Back/Next und 16 Step-Lichter.
- *Studio Groove*: Display, zwei Reglerreihen, acht Spuren mit Pegel, Auswahl und Mute, 16 Pads.
- *Grid Tracks*: acht Makro-Regler, Part-Tasten links, 4 × 8 Pad-Raster (oben Steps, unten Noten).
- *Trig Station*: OLED-Display, acht Encoder auf den Seiten SRC / FLTR / AMP / LFO, 16 Trig-Tasten.

Alle Geräte spielen dieselben **16 Parts gleichzeitig** (je ein Kanal: Tekk Drum, Tekk- oder Techno-Synth). Beim
ersten Öffnen läuft sofort ein Groove aus Kick, Clap, Hi-Hats, Bass und Melodie. Pad-Modi: Trigger (Part wählen),
Sequencer (Step an/aus, hoch/runter ziehen = Tonhöhe), Keyboard (Skala, mit Rec ins laufende Pattern), Chord,
Pattern Set (128 Basslines, 96 Melodien, 48 Drum-Rhythmen), Part Mute, Part Erase, dazu Random, Accent, Slide.
Das Gerät kann mitten im Track gewechselt werden. Alles landet sofort im Projekt: als Pattern „LIVE“ und als Klang
der Kanäle. Schließen mit EXIT oder wieder vier Fingern.

**Tekk Drum**: eigene Drum-Maschine für die Drum-Parts mit 13 Stimmen (Kick, Rumble Kick, Snare, Clap, Closed/Open
Hat, Rim, Tom, Ride, Crash, Perc, Cowbell, Zap) und 42 Kits.

## LYNX Tekk Synths (20 eigene Groovebox-Synths)

Im Kanal-Rack unter Hinzufügen: *Hoover Storm*, *Tekk Hammer*, *Dark Drone*, *Metal FM*, *Ring Siren*, *Sync Lead*,
*Fold Bass*, *Lo-Fi Lead*, *Rubber Bass*, *Noise Forge*, *Psy Roller*, *Hardcore Saw*, *Minimal Pluck*, *Abyss Pad*,
*Formant Vox*, *Dub Chord*, *Chip Pulse*, *Wobble Bass*, *Laser Zap* und *Rave Organ*. Eigene Designs im Stil der
Grooveboxen (kein Nachbau eines Geräts). Alle haben dieselben 30 Knöpfe (Character, Unison, Sub, Noise, Multimode-
Filter, zwei Hüllkurven, Pitch-Hüllkurve, tempo-synchroner LFO, Drive, Bit Crush, Glide, Accent, Poly/Mono/Legato).

Jeder Tekk-Synth und jeder LYNX-Techno-Synth hat 28 fertige Presets (zusammen 725): Bässe (Rolling Tekk, Offbeat Pump,
Dark Rumble, Acid Squelch, Sub Weight, Hard Distort, Kick Bass …) und Melodie-Sounds (Rave Lead, Pluck Hook, Dark
Pad, Stab Hit, Glass Arp, Tekk Bell, Screamer …). Mit den Pfeilen im Kanal-Fenster durchblättern und bearbeiten.

## LYNX Techno Synths (5 eigene Instrumente)

Im Kanal-Rack unter Hinzufügen (LYNX): *Acid Line* (Acid-Bass: Saw/Square, resonanter Filter, Env Mod, Accent bei
lauten Noten, Slide bei überlappenden Noten), *Rave Stab* (Akkord-Stabs pro Taste: Moll, Dur, Moll 7, Quinte,
Oktaven), *Sub Pulse* (Sub-/Techno-Bass mit Pitch-Drop und Klick), *Reese Bass* (schwebende verstimmte Saws mit Sub)
und *Velvet Poly* (polyfoner Analog-Synth mit zwei Oszillatoren, PWM, Filter- und Lautstärke-Hüllkurve, Vibrato,
für Melodien, Pads und Leads). Alle Knöpfe sind automatisierbar und werden im Projekt gespeichert.

## LYNX Techno (10 eigene Effekte)

Im Effekt-Menü unter LYNX: *Acid Squelch* (Acid-Filter, das sich vom Signal selbst öffnet), *Spool Echo*
(Bandecho, tempo-synchron), *Spring Tank* (Federhall), *Rumble Forge* (Techno-Rumble unter der Kick, im Takt
geduckt), *Grit Sampler* (12-Bit-Sampler-Körnung), *Valve Heat* (Röhrensättigung), *Phase Four* (Analog-Phaser),
*Club Clip* (Clipper für Lautheit), *Step Gate* (16-Step-Gate mit Mustern) und *Kick Pump* (Sidechain-Pumpen im
Takt, ohne Sidechain).

## Touch-Steuerung (Touch-Maus)

Der Bildschirm ist ein Trackpad: Der Finger bewegt einen Mauszeiger, statt dort zu klicken, wo man tippt.

- Finger bewegen → Zeiger bewegen (schnelle Bewegungen gehen weiter)
- Tippen → Linksklick, zweimal tippen → Doppelklick
- Gedrückt halten → Rechtsklick
- Tippen, dann sofort wieder aufsetzen und bewegen → Ziehen mit gedrückter linker Taste (Noten malen, Clips
  verschieben, Regler drehen)
- Zwei Finger bewegen → scrollen, zwei Finger auseinander/zusammen → zoomen
- Mit zwei Fingern tippen → Rechtsklick
- Mit drei Fingern tippen → vorderstes Fenster schließen (Plugin, Dialog, Menü, Panel)
- Drei Finger nach links/rechts wischen → zum nächsten Fenster wechseln (ohne Zusatzfenster: Playlist, Rack,
  Piano Roll, Mixer)
- Drei Finger 0,6 s still halten → Direkt-Touch an/aus: Der Finger ist dann selbst die Maus (Regler, Fader und
  Plugins direkt anfassen und ziehen, Tippen klickt dort). Zwei und drei Finger funktionieren weiter wie oben.
  Die Einstellung bleibt nach einem Neustart erhalten.

Alle Fenster und Panels werden automatisch ganz im Bildschirm gehalten, damit Titelleiste und Schließen-Knopf
immer erreichbar sind.

Systemfenster (Datei-Auswahl, Teilen) bedient man direkt mit dem Finger, solange sie offen sind.

## MCP (Claude steuert LYNX)

Die App startet einen MCP-Server (Streamable HTTP) auf Port 8765. Die Adressen samt geheimem Token stehen in
`Dokumente/mcp.txt`:

- auf dem Gerät: `http://127.0.0.1:8765/mcp/<token>`
- im WLAN / über LocalDevVPN: `http://<IP des iPhones>:8765/mcp/<token>`

Über das Internet (Claude in der Cloud): das Relay aus `lynx-relay/` einmal einrichten (Anleitung in
`lynx-relay/README.md`) und seine Adresse in `Dokumente/relay.txt` speichern. Nach dem Neustart steht in `mcp.txt` auch die
Internet-Adresse `https://…/mcp/<token>`.

Diese Adresse als MCP-Server (Typ HTTP) im Client eintragen. Werkzeuge: `lynx_guide` (Anleitung), `lynx_api`
(Patterns, Noten, Kanäle, Mixer, Effekte, Playlist, Transport, Rückgängig), `lynx_screenshot`, `lynx_tap`,
`lynx_drag`, `lynx_key`. Die Adresse nicht weitergeben: wer sie hat, kann LYNX steuern.

## Update

Beim Start prüft die App, ob es einen neueren Build gibt, und fragt dann „Update verfügbar“. *Installieren* öffnet LiveContainer mit dem festen Release-Link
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
