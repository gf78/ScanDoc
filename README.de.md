# ScanDoc

[English](README.md) · **App: [scandoc.gf78.net](https://scandoc.gf78.net)**

Papierdokumente mit dem Handy direkt im Browser zu sauberen PDFs scannen
(mit der optionalen Texterkennung auch durchsuchbar). ScanDoc ist eine
installierbare Web-App (PWA): kein Konto, keine Verarbeitung auf einem
Server, kein Tracking, funktioniert offline.

<p align="center">
  <img src="public/screenshots/home.png" width="190" alt="Start">
  <img src="public/screenshots/editor.png" width="190" alt="Seitenränder prüfen">
  <img src="public/screenshots/pages.png" width="190" alt="Seiten mit Werkzeugen">
  <img src="public/screenshots/pages-dark.png" width="190" alt="Seiten im dunklen Design">
</p>
<p align="center">
  <img src="public/screenshots/wide-pages.png" width="780" alt="Seiten am Desktop">
</p>

## Datenschutz-Versprechen

**Kein Byte eines Dokuments verlässt das Gerät.** Fotos, Seiten, erkannter
Text und PDFs werden nur im Browser verarbeitet. Der Server liefert nur die
statischen Dateien der App aus. Es gibt keine Analyse, keine Cookies, keine
externen Schriften, CDNs oder Anfragen an Dritte. Das wird technisch
erzwungen, nicht nur versprochen:

- Content Security Policy mit `connect-src 'self'`, `default-src 'none'` und
  Trusted Types: Der Browser blockiert jede Anfrage an einen anderen Ursprung.
- Jedes Skript und jedes Stylesheet ist per Subresource Integrity (sha384)
  festgelegt. Der Service Worker prüft jede Datei im Cache gegen dieselben
  Prüfwerte.
- Der End-to-End-Test (`tools/check.mjs`) schlägt fehl, sobald die App einen
  anderen Ursprung als den eigenen anfragt.
- Die Seite lässt sich nicht in fremde Seiten einbetten (`frame-ancestors
  'none'`, `X-Frame-Options: DENY`).

## Funktionen

- Scannen mit der Kamera und automatischer Seitenerkennung, Licht
  (automatisch, wenn es zu dunkel ist, nach jeder Aufnahme aus), oder Fotos
  aus der Galerie bzw. per Drag & Drop.
- Automatisch auslösen (standardmäßig aus, Schalter rechts vom Auslöser):
  sucht die Seite etwa siebenmal pro Sekunde und sagt, was fehlt (näher,
  weiter weg, flach über die Seite, gerade drehen, ruhig halten); liegt sie ruhig, stellt
  die Kamera auf die Seite scharf und löst im schärfsten Moment aus.
- Ecken-Editor mit Lupe, Entzerren (Perspektivkorrektur), Drehen,
  Reihenfolge per Ziehen (Touch und Maus), Löschen mit Rückgängig. Keine
  Seite erkannt: Das ganze Foto wird übernommen.
- Dunkle Seiten (eine Tafel) lassen sich invertieren.
- Seitenansicht: Ein Tipp (oder die Lupe, F) öffnet eine Seite im
  Vollbild; dort zwischen Seiten wischen, mit zwei Fingern oder Doppeltipp
  (Doppelklick, Strg + Mausrad) zoomen, in der echten Auflösung der Seite
  (wie im PDF). Seiten drehen sich sofort, ohne neues Entzerren.
- Automatisches Drehen: Ein kurzer Textcheck stellt quer oder verkehrt
  fotografierte Seiten auf, auch bei ausgeschalteter Texterkennung.
- Tastatur am Computer: ← → Seiten, Strg + ← → Seite verschieben,
  R / Umschalt+R drehen, Entf löschen, + − 0 Zoom, Strg+S speichern,
  Enter Seite übernehmen, Leertaste Foto aufnehmen, Esc zurück.
- Aussehen pro Seite: Farbe, Grau, Schwarz-Weiß (1 Bit, CCITT G4 wie Büroscanner: kleine Dateien),
  Foto.
- A4 oder US Letter; standardmäßig 300 dpi (200 oder 150 dpi in den
  Einstellungen). Fotos werden nie vergrößert: Eine Seite mit weniger
  Details behält ihre eigene Auflösung (und eine kleinere Datei).
- Optionale Texterkennung auf Deutsch und Englisch (Tesseract, WebAssembly
  mit SIMD, Modelle tessdata_fast, auf dem Gerät, standardmäßig ein): Eine
  unsichtbare Textebene macht das PDF durchsuchbar. Jede Seite wird einmal
  gelesen; Drehen oder ein anderes Aussehen behalten den Text.
- PDF/A-2b. Mit Texterkennung: ein Lesezeichen pro Seite aus ihrer
  Hauptüberschrift, der Titel aus der ersten. Dazu Dokumenteigenschaften
  (Betreff, Stichwörter, Sprache, URL des Werkzeugs).
- Teilen und Speichern (Web Share API mit der Datei), ein klarer Abschluss,
  der den Entwurf löscht.
- PDFs ansehen: Vorschau des Scans und gespeicherte PDFs vom Gerät (im
  Viewer des Browsers oder mit PDF.js, wo es keinen gibt, z. B. Android).
- „Senden an ScanDoc“ (Share Target) für Fotos und PDFs am Handy, „Öffnen mit
  ScanDoc“ (File Handler) am Computer, jeweils in der installierten App.
- Offline, installierbar, aktualisiert sich beim Öffnen oder Zurückholen
  selbst (jede geänderte Datei ist eine neue Version).
- Deutsch und Englisch, hell und dunkel, fürs Handy gemacht. Am Computer
  zeigt die rechte Bildschirmhälfte, wie ScanDoc aufs Handy kommt (QR-Code).

## Lokal starten

Braucht Node.js 20 oder neuer (keine Abhängigkeiten, kein Build-Schritt).

```sh
node tools/serve.mjs              # http://127.0.0.1:8080/ (liefert public/ aus)
node tools/serve.mjs 8443 --lan   # HTTPS im lokalen Netz, fürs Handy (selbst signiert)
```

Die Kamera braucht einen sicheren Kontext: `localhost` bzw. `127.0.0.1`
funktionieren, am Handy braucht es HTTPS.

## Testen und veröffentlichen

```sh
node tools/check.mjs [--shots]   # End-to-End in Headless Chrome (Server muss laufen)
node tools/release.mjs           # Prüfwerte, kompletter Test, neue Screenshots, Prüfwert-Kontrolle
```

`release.mjs` startet einen eigenen Server und testet den ganzen Ablauf
offline (zwei Testfotos → Texterkennung → PDF mit Textebene und
Lesezeichen). Es prüft kleine Bildschirme (320×568, 360×640), dass kein
fremder Ursprung kontaktiert wurde, und erneuert die Screenshots für den
Installationsdialog und den Desktop-Streifen.

Nach jeder Änderung an einer ausgelieferten Datei `node tools/hash.mjs`
(oder `release.mjs`) ausführen. Das schreibt die SRI-Prüfwerte in
`index.html` und die Dateiliste mit Prüfwerten in `sw.js` und erzeugt die
Lizenzseite neu. Eine neue Liste ist eine neue Version; installierte Apps
holen sie beim nächsten Öffnen.

## Fremdbibliotheken aktualisieren

```sh
node tools/update-vendor.mjs          # tesseract.js, Core, deu/eng-Modelle, qrcode-generator, PDF.js
node tools/update-vendor.mjs --qr-only
```

Die Pakete kommen aus der npm-Registry. Vor dem Schreiben nach
`public/vendor/` wird ihre sha512-Integrität geprüft. Die Versionen stehen in
`public/vendor/VERSIONS.json`, daraus entsteht die Lizenzseite. Die App
selbst kontaktiert die Registry nie.

## Veröffentlichen

Statische Dateien über HTTPS: nur der Inhalt von `public/`. Die App läuft
im Hauptverzeichnis einer Domain und in einem Unterpfad
(`https://user.github.io/ScanDoc/`).

- GitHub Pages: siehe unten. So wird ScanDoc selbst veröffentlicht
  (scandoc.gf78.net), und die Datenschutzerklärung in `public/legal/` ist darauf ausgelegt.
- Eigener Server: die Sicherheits-Header setzen. Netlify / Cloudflare Pages
  lesen `_headers` direkt; für nginx siehe `docs/nginx.conf`, für Caddy
  `docs/Caddyfile`. Danach in der Datenschutzerklärung die Abschnitte
  „Hosting“ und „Empfänger“ anpassen.

### GitHub Pages

`.github/workflows/pages.yml` prüft die Prüfwerte und veröffentlicht
`public/` bei jedem Push auf `main`. Einmalig im Repository: Settings →
Pages → Source: „GitHub Actions“. Eine eigene Domain kommt an dieselbe
Stelle.
`cleanup.yml` löscht danach die abgeschlossenen Läufe samt Logs.

Pages kann keine HTTP-Header setzen. Die CSP steht zusätzlich als
`<meta>`-Tag in jeder Seite, und ab dem zweiten Aufruf setzt der Service
Worker alle Header selbst; nur beim allerersten Laden fehlen Frame-Schutz
und Permissions-Policy. `robots.txt`, `sitemap.xml` und `/.well-known/security.txt` zählen
nur im Hauptverzeichnis einer Domain, also mit eigener Domain.

### Caddy

Caddy erledigt HTTPS selbst (Zertifikat, Umleitung von http). Die
Sicherheits-Header setzt er nicht, und `_headers` liest er nicht; das macht
die Caddyfile.

1. Den Inhalt von `public/` nach `/var/www/scandoc` kopieren.
2. `docs/Caddyfile` als `/etc/caddy/Caddyfile` ablegen (oder dort
   importieren) und `scan.example.org` durch die eigene Domain ersetzen.
3. `caddy validate --config /etc/caddy/Caddyfile`, dann
   `systemctl reload caddy`.
4. Prüfen: `curl -sI https://deine.domain/` zeigt
   `Content-Security-Policy` und `Strict-Transport-Security`.

`public/.well-known/security.txt` nennt den Sicherheitskontakt; das Datum
bei `Expires` jedes Jahr erneuern. Beide Server-Beispiele lassen
`/.well-known/` durch und sperren alle anderen Pfade mit Punkt.

Caddy schreibt kein Zugriffsprotokoll, solange keine `log`-Direktive
drinsteht. Mit einer die Protokolle nur so lange aufheben, wie es in der
Datenschutzerklärung steht.

Der Service Worker wiederholt die Header für die Dateien, die er ausliefert.
Ein Update lädt nur Dateien, deren Prüfwert sich geändert hat. Die großen
Teile für Texterkennung und PDF-Ansicht bleiben aus der letzten Version
erhalten.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `public/` | die Website, genau so, wie sie auf den Server kommt |
| `public/index.html`, `app.css` | die Seite |
| `public/js/app.js` | Oberfläche: Screens, Sheets, Kamera, Export |
| `public/js/scan.js` | Seitenerkennung, Entzerren, Filter, PDF-Erzeugung |
| `public/js/ocr.js` | Texterkennung und Drehprüfung (Tesseract-Worker) |
| `public/js/store.js` | das offene Dokument in IndexedDB, Einstellungen |
| `public/js/i18n.js`, `icons.js` | Texte (de, en), Icons |
| `public/sw.js` | Offline-Cache, Updates, Header, Share Target |
| `public/legal/` | Impressum, Datenschutz, Nutzungsbedingungen, Lizenzen (de, en) |
| `public/vendor/` | selbst gehostete Fremdbibliotheken |
| `tools/` | Dev-Server, Tests, Prüfwerte, Icons, Updates (wird nicht ausgeliefert) |
| `docs/` | Beispiele für nginx und Caddy, Notizen (wird nicht ausgeliefert) |
| `.github/` | Workflows für GitHub Pages und Aufräumen |

## Mitwirken

Pull Requests werden nicht angenommen: Die Lizenz lässt keinen fremden Code
im Projekt zu. Fehler und Ideen bitte als Issue melden, Sicherheitslücken
vertraulich (siehe [SECURITY.md](SECURITY.md)).

## Lizenz

ScanDoc ist quelloffen einsehbar unter der
[PolyForm Strict License 1.0.0](LICENSE): kostenlos für private und andere
nicht kommerzielle Nutzung, so wie es ist. Keine Änderungen, keine
Weitergabe, keine kommerzielle Nutzung. Ohne Gewähr und ohne Haftung.
Fremdbibliotheken in `public/vendor/` behalten ihre eigenen Lizenzen, siehe
`public/LICENSES/THIRD_PARTY.md` und die Lizenzseite in der App.
