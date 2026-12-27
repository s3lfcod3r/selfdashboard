# 📰 Changelog

Newest version first. Detailed plugin and API notes (dated entries, plugin versions) are in [docs/CHANGELOG.md](docs/CHANGELOG.md).
Neueste Version zuerst. Ausführliche Plugin- und API-Notizen (datierte Einträge, Plugin-Versionen) stehen in [docs/CHANGELOG.md](docs/CHANGELOG.md).

> **⚠️ Update tip / Update-Hinweis:** Plugin updates need no new image — Plugin Store → **Update all** → **Ctrl+F5**. Core updates: pull the new image, keep `/app/data` and `/app/plugins/custom`. ·
> Plugin-Updates brauchen kein neues Image — Plugin-Store → **Alle aktualisieren** → **Strg+F5**. Kern-Updates: neues Image ziehen, `/app/data` und `/app/plugins/custom` behalten.

---

## 2.3.2 · December 2026 🛟
- 🇬🇧 **Two-step confirmation before deleting:** removing a tile (✕ in edit mode) or a whole dashboard now asks twice; Cancel is preselected, and Esc or a click outside deletes nothing. **New image.**
- 🇩🇪 **Doppelte Rückfrage vor dem Löschen:** Beim Entfernen einer Kachel (✕ im Bearbeitungsmodus) oder eines ganzen Dashboards wird jetzt zweimal nachgefragt; „Abbrechen“ ist vorausgewählt, Esc oder ein Klick daneben löscht nichts. **Neues Image.**
- 📄 [docs/CHANGELOG.md](docs/CHANGELOG.md)

---

## 2.3.1 · December 2026 📐
- 🇬🇧 **Size & appearance menu now opens next to the tile** (right, else left, below or above), so you see the tile change while adjusting it. Plugins: **App Bookmarks 1.8.0** — the grid fits every link into the tile at any size (text shrinks, very small tiles switch to icons only, no scrollbar; “fixed tile size” keeps the old behaviour), source restored to the repo; **Fritzbox Internet Verlauf 2.6.0** — compact view for small tiles: current down/up speed in large print over a mini chart, peak line when there is room; **Selfstream · Emby · Jellyfin 1.5.0** — adapts to the tile: one line, card with title, episode (S2E05 · name) or year and progress bar, or with device · app · playback method on large tiles. **New image + Plugin Store → Update.**
- 🇩🇪 **Menü „Größe & Darstellung“ öffnet jetzt neben der Kachel** (rechts, sonst links, darunter oder darüber), damit man die Kachel beim Einstellen sieht. Plugins: **App-Lesezeichen 1.8.0** — das Raster passt alle Links in jeder Größe in die Kachel (Schrift wird kleiner, sehr kleine Kacheln zeigen nur Symbole, kein Scrollbalken; „feste Kachelgröße“ behält das alte Verhalten), Quelle wieder im Repo; **Fritzbox Internet Verlauf 2.6.0** — Kompakt-Ansicht für kleine Kacheln: aktueller Down-/Upload groß über einem Mini-Verlauf, Peak-Zeile wenn Platz ist; **Selfstream · Emby · Jellyfin 1.5.0** — passt sich der Kachel an: eine Zeile, Karte mit Titel, Folge (S2E05 · Name) oder Jahr und Fortschrittsbalken, oder groß mit Gerät · App · Wiedergabeart. **Neues Image + Plugin-Store → Aktualisieren.**
- 📄 [docs/CHANGELOG.md](docs/CHANGELOG.md)

---

## 2.3.0 · December 2026 📐
- 🇬🇧 **Every tile freely resizable:** finer grid (48 columns, quarter row height) — every plugin can now be made as small or as large as you like; the old per-plugin minimum sizes are gone (they are only the start size when adding). Existing layouts stay pixel-identical. New **“Size & appearance”** menu per tile in edit mode: width/height in fine steps, content size 30–200 % in 5 % steps, inner padding, background normal / see-through / none, reset. **New image.**
- 🇩🇪 **Jede Kachel frei skalierbar:** feineres Raster (48 Spalten, Viertel-Zeilenhöhe) — jedes Plugin lässt sich jetzt beliebig klein oder groß ziehen; die alten Mindestgrößen pro Plugin entfallen (sie sind nur noch die Startgröße beim Hinzufügen). Bestehende Layouts bleiben pixelgenau gleich. Neues Menü **„Größe & Darstellung“** pro Kachel im Bearbeitungsmodus: Breite/Höhe in Feinschritten, Inhaltsgröße 30–200 % in 5-%-Schritten, Innenabstand, Hintergrund normal / durchsichtig / ohne, Zurücksetzen. **Neues Image.**
- 📄 [docs/CHANGELOG.md](docs/CHANGELOG.md)

---

## 2.2.2 · December 2026 🔒
- 🇬🇧 **Security update:** kiosk requests may only reach the targets stored in the kiosk tiles (stored passwords can no longer be redirected to another server); mail settings, connection test and mailbox actions are **admin-only**, and changing the mail server or SelfMailer address no longer reuses the stored password/token; Spotify and Google Home logins are now **per user** (the existing login moves to the admin automatically), Alexa sign-in/sign-out admin-only; SSRF guard re-checks the address actually connected to (**DNS rebinding**), blocks `[::]`, IPv4-compatible/NAT64 addresses and multicast, treats `100.64/10` (VPN/CGNAT) like LAN and drops credentials on redirects to another host; Bambu camera proxy only passes images and no longer follows redirects; write requests marked cross-site/same-site by the browser are rejected (**CSRF**); bookmarks ignore `javascript:` links; dependencies updated (ws, http-proxy-middleware). Plugins: **Update all** in the Plugin Store.
- 🇩🇪 **Sicherheitsupdate:** Kiosk-Anfragen erreichen nur noch die Ziele aus den Kiosk-Kacheln (gespeicherte Passwörter lassen sich nicht mehr auf einen fremden Server umleiten); Mail-Einstellungen, Verbindungstest und Postfach-Aktionen **nur noch für Admins**, und ein neuer Mailserver bzw. eine neue SelfMailer-Adresse übernimmt das gespeicherte Passwort/Token nicht mehr; Spotify- und Google-Home-Anmeldungen jetzt **pro Nutzer** (die bestehende Anmeldung geht automatisch an den Admin), Alexa-An-/Abmeldung nur für Admins; SSRF-Schutz prüft die tatsächlich verbundene Adresse erneut (**DNS-Rebinding**), sperrt `[::]`, IPv4-kompatible/NAT64-Adressen und Multicast, behandelt `100.64/10` (VPN/CGNAT) wie LAN und verwirft Zugangsdaten bei Weiterleitung auf einen anderen Host; Bambu-Kamera-Proxy reicht nur noch Bilder durch und folgt keinen Weiterleitungen; vom Browser als cross-site/same-site markierte Schreibzugriffe werden abgelehnt (**CSRF**); Lesezeichen ignorieren `javascript:`-Links; Abhängigkeiten aktualisiert (ws, http-proxy-middleware). Plugins: im Plugin-Store **Alle aktualisieren**.
- 📄 [docs/CHANGELOG.md](docs/CHANGELOG.md)

---

## 2.2.1 · October 2026 🔒
- 🇬🇧 **CrowdSec without Docker socket:** CrowdSec plugin **1.6.0** unbans through the **CrowdSec Local API** with its own machine account (`CROWDSEC_LAPI_URL`, `CROWDSEC_LAPI_MACHINE_ID`, `CROWDSEC_LAPI_PASSWORD`) instead of `docker exec … cscli` over `/var/run/docker.sock`; clear error messages in the unban dialog, `CROWDSEC_CONTAINER` removed. **Plugin Store:** installed plugins that are not on any dashboard yet can be added again (previously stuck on “Ctrl+F5 after download”). **Unraid Docker 0.4.16:** minimum width 2 columns (was 4), so it can replace the socket-based Docker widget.
- 🇩🇪 **CrowdSec ohne Docker-Socket:** CrowdSec-Plugin **1.6.0** entsperrt über die **CrowdSec Local API** mit eigenem Maschinen-Konto (`CROWDSEC_LAPI_URL`, `CROWDSEC_LAPI_MACHINE_ID`, `CROWDSEC_LAPI_PASSWORD`) statt `docker exec … cscli` über `/var/run/docker.sock`; klare Fehlermeldungen im Entsperren-Dialog, `CROWDSEC_CONTAINER` entfällt. **Plugin-Store:** Installierte Plugins, die noch auf keinem Dashboard liegen, lassen sich wieder hinzufügen (hingen bisher bei „Strg+F5 nach Download“). **Unraid Docker 0.4.16:** Mindestbreite 2 Spalten (vorher 4), damit es das Docker-Widget mit Socket ersetzen kann.
- 📄 [docs/CHANGELOG.md](docs/CHANGELOG.md)

---

## 2.2.0 · October 2026 ⚡
- 🇬🇧 **Much faster loading:** all widgets load in **one bundle**, central **read cache** for plugin APIs, **offline-host memory** (unreachable devices answer instantly instead of after ~3 s), stale-while-revalidate for Docker / AdGuard / CrowdSec / NetzWacht / project status, CrowdSec evaluation in a worker thread, large images from widget settings moved to `/app/data/blobs/` (measured: browser blocking 1.7 s → 0.07 s, dashboard state 2.2 MB → 13 KB); **unit system** metric / imperial / auto, also per widget (Weather, FRITZ!, Homematic, Google Home, Unraid °F); private LAN IPs are **blocked by default** (SSRF) — set `SELFDASHBOARD_ALLOW_PRIVATE_URLS=1` in a home network; new plugin **LLM-Cockpit** (token counter, LLM speed, project status in one tile); Shelly Plug with **Wake-on-LAN**; Unraid template with all new variables, Unraid README in English + German; license changed to **all rights reserved** (private, non-commercial use allowed).
- 🇩🇪 **Deutlich schnelleres Laden:** alle Widgets kommen in **einem Paket**, zentraler **Lese-Cache** für Plugin-APIs, **Offline-Merker** (nicht erreichbare Geräte antworten sofort statt nach ~3 s), Stale-while-revalidate für Docker / AdGuard / CrowdSec / NetzWacht / Projektstatus, CrowdSec-Auswertung im Worker-Thread, große Bilder aus Widget-Einstellungen nach `/app/data/blobs/` ausgelagert (gemessen: Browser-Blockade 1,7 s → 0,07 s, Dashboard-Zustand 2,2 MB → 13 KB); **Einheitensystem** metrisch / imperial / automatisch, auch pro Widget (Wetter, FRITZ!, Homematic, Google Home, Unraid °F); private LAN-IPs sind **standardmäßig blockiert** (SSRF) — im Heimnetz `SELFDASHBOARD_ALLOW_PRIVATE_URLS=1` setzen; neues Plugin **LLM-Cockpit** (Token-Zähler, LLM-Tempo, Projektstatus in einer Kachel); Shelly Plug mit **Wake-on-LAN**; Unraid-Template mit allen neuen Variablen, Unraid-README auf Englisch + Deutsch; Lizenz auf **alle Rechte vorbehalten** umgestellt (private, nicht-kommerzielle Nutzung erlaubt).
- 📄 [docs/CHANGELOG.md](docs/CHANGELOG.md)

---

## 2.0.0 · June 2026 🔒
- 🇬🇧 Security & hardening: **non-root container (PUID/PGID)**, all credentials **AES-256-GCM-encrypted**, **SSRF guard** in every proxy plugin, **TOTP replay protection**, reproducible `npm ci` build + **HEALTHCHECK**; new plugins **Philips Hue**, **Homematic / RaspberryMatic**, **FRITZ! Smart Home**, **Bambu Lab Camera**, **Jellyfin**, **Selfstream · Emby · Jellyfin** plus 8 Beta integrations (Plex, Proxmox VE, TrueNAS, Home Assistant, OPNsense, UniFi, Nginx Proxy Manager, OpenMediaVault) and **Speedtest Tracker**; **auto-index store**; CrowdSec 1.5.x with attack **world map** and separate local / community (CAPI) ban counts.
- 🇩🇪 Sicherheit & Härtung: **Container ohne Root (PUID/PGID)**, alle Zugangsdaten **AES-256-GCM-verschlüsselt**, **SSRF-Schutz** in jedem Proxy-Plugin, **TOTP-Replay-Schutz**, reproduzierbarer `npm ci`-Build + **HEALTHCHECK**; neue Plugins **Philips Hue**, **Homematic / RaspberryMatic**, **FRITZ! Smart Home**, **Bambu Lab Kamera**, **Jellyfin**, **Selfstream · Emby · Jellyfin** sowie 8 Beta-Integrationen (Plex, Proxmox VE, TrueNAS, Home Assistant, OPNsense, UniFi, Nginx Proxy Manager, OpenMediaVault) und **Speedtest Tracker**; **Auto-Index-Store**; CrowdSec 1.5.x mit Angriffs-**Weltkarte** und getrennten Zählern für lokale / Community-Banns (CAPI).
- 📄 [docs/CHANGELOG.md](docs/CHANGELOG.md)

---

### 📱 SelfDashboard App v1.0.4
Android app — versioned separately from the dashboard · Android-App — getrennt vom Dashboard versioniert. Download: [releases/latest](https://github.com/s3lfcod3r/selfdashboard/releases/latest)
- 🇬🇧 WebView app for wall tablets: **login mode** or **kiosk mode** (view-only), **screen saver**, **pull-to-refresh**, full screen; no backend code of its own.
- 🇩🇪 WebView-App für Wand-Tablets: **Login-Modus** oder **Kiosk-Modus** (nur Ansicht), **Bildschirmschoner**, **Pull-to-Refresh**, Vollbild; kein eigener Backend-Code.
