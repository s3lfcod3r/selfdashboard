# AGENTS.md — selfdashboard

Kurze Orientierung für KI-Assistenten. **Diese Datei zuerst lesen, nicht die große README.**
Zum Finden: `rg -n "BEGRIFF"`. Große Dateien nur zeilenweise lesen (`sed -n`).

## Was ist das?
Dashboard für das Heimnetz mit Kacheln (Plugins) für viele Dienste. Ein Container, Port 3000, dazu eine Android-App.

## Aufbau
- `src/`: Next.js + React. Schutz vor Zugriffen auf fremde Adressen in `src/lib/security/ssrf.ts`.
- `plugins-pack/`: die Plugins. Die App lädt sie zur Laufzeit von GitHub aus genau diesem Ordner.
- `scripts/`: Bau der Plugins und der Plugin-Liste. `docs/PLUGIN_DEV.md` und `docs/PLUGIN_ARCHITECTURE.md` vor Plugin-Arbeit lesen.
- `STATUS.md`: offene Befunde.

## Ablauf bei jeder Änderung
1. Stand holen (`git fetch`, `git status -sb`). „behind“ heißt: erst nachholen, dann ändern.
2. Kleinste nötige Änderung, danach die Tests unten.
3. Neue Versionsnummer, überall gleich: `package.json`, Badge in `README.md`. Oben in `CHANGELOG.md` eine Zeile 🇬🇧 und eine 🇩🇪. Ausführliches und Plugin-Versionen in `docs/CHANGELOG.md`.
4. Hochladen nur, wenn der Besitzer es ausdrücklich sagt. Das Container-Image baut GitHub nach dem Push auf `main`, nie lokal für den Betrieb.

## Testen
- `npm ci`, `npm run lint`, `npm test`, `npm run build`. Nicht auf einem Netzlaufwerk bauen.
- Geändertes Plugin: im Browser ansehen, Konsole muss sauber sein.

## Regeln und Fallen
- **Plugin geändert = sofort bei allen Nutzern**, sobald es auf `main` liegt, ganz ohne neues Image. Entsprechend gründlich prüfen und die Plugin-Version hochzählen.
- `widget.js` im Plugin-Ordner ist ein fertig gebautes Paket. Nur mit den Skripten neu erzeugen.
- Heimnetz-Adressen sind ab Werk gesperrt. Meldung `private_ip_blocked` heißt: `SELFDASHBOARD_ALLOW_PRIVATE_URLS=1` fehlt am Container. Den Schutz im Code nicht lockern.
- Gemischte Zeilenenden: jede Datei behält ihre. Mit `core.autocrlf=false` arbeiten, sonst ändern sich Dutzende fremde Dateien.
- Löschen von Kacheln und Dashboards fragt absichtlich zweimal nach.
- `/app/data` und `/app/plugins/custom` gehören dem Nutzer und überleben jedes Update.

## Android-App
- Quellcode nur lokal in `_android-src/`. Nie auf GitHub, auch nicht mit `git add -f`. Dorthin kommt nur die fertige APK als Release.
- Bauen, prüfen, bedienen und testen mit den APK-Werkzeugen (`apk_bauen`, `apk_pruefen`, `apk_ansehen`, `apk_testen`), nie mit einem eigenen Gradle-Container.
- `enableV1Signing = true` in `app/build.gradle.kts` muss bleiben, sonst lässt sich die App auf alten Geräten nicht installieren.
- Neue App-Version: `versionCode` +1 und `versionName` neu. Signatur-Schlüssel nie ändern.
- Die App zeigt die Webseite des eigenen Servers. Neue Web-Funktionen auch in der App ansehen.

## Nie hochladen
- Nie ins Repo: Passwörter, Schlüssel, Tokens, `.env`, Datenbanken, echte Nutzerdaten, private Adressen.
