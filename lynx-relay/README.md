# LYNX MCP-Relay

Damit Claude in der Cloud (claude.ai, Claude-App) LYNX auf dem iPhone steuern kann. Die App fragt das Relay selbst
über HTTPS nach Aufträgen, es muss also kein Port am iPhone erreichbar sein.

## Einmal einrichten

1. Kostenloses Konto bei Cloudflare anlegen und einmal *Workers & Pages* öffnen (legt die `workers.dev`-Adresse an).
2. API-Token erstellen: *My Profile → API Tokens → Create Token → Vorlage „Edit Cloudflare Workers“*.
3. Im GitHub-Repo unter *Settings → Secrets and variables → Actions* zwei Secrets anlegen:
   `CLOUDFLARE_API_TOKEN` (der Token) und `CLOUDFLARE_ACCOUNT_ID` (steht rechts auf der Workers-Übersicht).
4. *Actions → Deploy LYNX MCP relay → Run workflow*. In der Zusammenfassung steht die Relay-Adresse,
   z. B. `https://lynx-relay.<name>.workers.dev`.
5. Diese Adresse in LYNX unter `Dokumente/relay.txt` speichern und LYNX neu starten.
6. Der Overlay-Knopf *MCP* zeigt dann die Internet-Adresse `https://…/mcp/<token>`: als Remote-MCP-Server
   (Custom Connector) in Claude eintragen.

LYNX muss dafür geöffnet sein. Wer die Adresse samt Token kennt, kann LYNX steuern: nicht weitergeben.
