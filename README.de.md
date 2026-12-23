# ScanDoc

[English](README.md) · **App: [scandoc.gf78.net](https://scandoc.gf78.net)**

Papierdokumente mit dem Handy direkt im Browser zu sauberen PDFs scannen
(mit der optionalen Texterkennung auch durchsuchbar). ScanDoc ist eine
installierbare Web-App (PWA): kein Konto, keine Verarbeitung auf einem
Server, kein Tracking, funktioniert offline.

<p align="center">
  <img src="public/screenshots/de/home.png" width="190" alt="Start">
  <img src="public/screenshots/de/editor.png" width="190" alt="Seitenränder prüfen">
  <img src="public/screenshots/de/pages.png" width="190" alt="Seiten mit Werkzeugen">
  <img src="public/screenshots/de/pages-dark.png" width="190" alt="Seiten im dunklen Design">
</p>
<p align="center">
  <img src="public/screenshots/de/wide-pages.png" width="780" alt="Seiten am Desktop">
</p>

## Datenschutz-Versprechen

**Kein Byte eines Dokuments verlässt das Gerät** – außer du richtest selbst
ein Hochladen zu deinem eigenen Server ein (ab Werk aus, siehe unten). Fotos,
Seiten, erkannter Text und PDFs werden nur im Browser verarbeitet. Der Server liefert nur die
statischen Dateien der App aus. Es gibt keine Analyse, keine Cookies, keine
externen Schriften, CDNs oder Anfragen an Dritte. Das wird technisch
erzwungen, nicht nur versprochen:

- Content Security Policy mit `default-src 'none'` und Trusted Types;
  `connect-src 'self' https:`, damit das optionale Hochladen deinen Server
  erreicht. Die App selbst stellt keine solche Anfrage: Nichts wird von
  einem anderen Ursprung geladen.
- Jedes Skript und jedes Stylesheet ist per Subresource Integrity (sha384)
  festgelegt. Der Service Worker prüft jede Datei im Cache gegen dieselben
  Prüfwerte.
- Der End-to-End-Test (`tools/check.mjs`) schlägt fehl, sobald die App einen
  anderen Ursprung als den eigenen anfragt.
- Die Seite lässt sich nicht in fremde Seiten einbetten (`frame-ancestors
  'none'`, `X-Frame-Options: DENY`).

### Hochladen (optional)

Einstellungen → Hochladen schickt das PDF (auf Wunsch auch die Originalfotos)
an einen Server deiner Wahl, statt es zu speichern. Teilen bleibt, wie es
ist. Es gibt keine Anbieter-Anbindungen, die gepflegt werden müssten; zwei
allgemeine Wege decken sie ab:

- **WebDAV** (Nextcloud, ownCloud, die meisten NAS und Hoster): Basis-URL,
  Ordner mit `{YYYY} {MM} {DD}` (fehlende Ordner per MKCOL), PUT. Ein
  vergebener Name wird als „Name (2).pdf“ behalten (`If-None-Match: *`) oder
  ersetzt. Nextcloud: `https://cloud.example.com/remote.php/dav/files/BENUTZER/`
  mit einem App-Passwort.
- **HTTP**: POST / PUT / PATCH an eine beliebige URL (`{name}` und das Datum
  dürfen darin stehen), mit der Datei als Body, als Multipart-Formular oder
  als JSON aus einer editierbaren Vorlage (`{filename}`, `{content}` als
  Base64, `{contentType}`, `{size}`, `{images}`, das Datum; ersetzt nach dem
  Einlesen, Werte können sie nicht zerbrechen);
  Header, Basic- oder Bearer-Anmeldung. Jedes 2xx gilt als Erfolg; ein
  zweiter Versuch bei 429 / 5xx / Netzwerkfehler.

Nur https-Adressen. Der Server muss den Ursprung der App erlauben (CORS).
Einschalten verlangt eine Bestätigung, dass Dokumente damit das Gerät
verlassen. Passwörter und Tokens liegen verschlüsselt (AES-GCM) mit einem
nicht exportierbaren WebCrypto-Schlüssel in IndexedDB: Kopierter
Browser-Speicher nützt nichts, wer aber die App am entsperrten Gerät
benutzt, kann damit hochladen.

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
  (Doppelklick, Strg + Mausrad) zoomen und die Seite als Bild herunterladen,
  in der echten Auflösung der Seite (wie im PDF). Mit zwei Fingern dreht sich
  eine Seite schon in der Seitenansicht (rastet auf Vierteldrehungen ein);
  Spreizen öffnet das Vollbild. Seiten drehen sich sofort, ohne neues Entzerren.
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
  der den Entwurf löscht. Danach können die Seiten auch als Bilder hinaus,
  wie gescannt oder als Originalfotos (als Download: am Handy je Seite eine
  Datei, am Computer ein ZIP).
- Dateinamen nach Muster (Einstellungen): `{YYYY} {MM} {DD} {hh} {mm}` und
  ein Zähler `{n}` (001, 002 …), der mit jedem PDF weiterzählt, das die App
  verlässt; Standard `ScanDoc_{YYYY}-{MM}-{DD}_{n}`.
- PDFs ansehen: Vorschau des Scans und gespeicherte PDFs vom Gerät (im
  Viewer des Browsers oder mit PDF.js, wo es keinen gibt, z. B. Android).
- „Senden an ScanDoc“ (Share Target) für Fotos und PDFs am Handy, „Öffnen mit
  ScanDoc“ (File Handler) am Computer, jeweils in der installierten App.
- Offline, installierbar, aktualisiert sich beim Öffnen oder Zurückholen
  selbst (jede geänderte Datei ist eine neue Version).
- Englisch und Deutsch (Deutsch, wenn Gerät oder Einstellung es sagen;
  gewählt, bevor die Seite gezeichnet wird; Manifest je Sprache), hell und
  dunkel, fürs Handy gemacht. Am Computer
  zeigt die rechte Bildschirmhälfte, wie ScanDoc aufs Handy kommt (QR-Code),
  darunter eine Übersicht der Funktionen; jedes Panel lässt sich schließen
  und hinterlässt eine Lasche am Rand.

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
node tools/check.mjs [--shots] [--lang=de]   # End-to-End in Headless Chrome (Server muss laufen)
node tools/release.mjs           # Prüfwerte, kompletter Test, neue Screenshots, Prüfwert-Kontrolle
```

`release.mjs` startet einen eigenen Server und testet den ganzen Ablauf
offline (zwei Testfotos → Texterkennung → PDF mit Textebene und
Lesezeichen). Es prüft kleine Bildschirme (320×568, 360×640), dass kein
fremder Ursprung kontaktiert wurde, und erneuert die Screenshots für den
Installationsdialog und den Desktop-Streifen, auf Englisch
(`public/screenshots/`) und Deutsch (`public/screenshots/de/`), dazu das
Link-Vorschaubild `public/og.png` (`tools/og.mjs`).

Nach jeder Änderung an einer ausgelieferten Datei `node tools/hash.mjs`
(oder `release.mjs`) ausführen. Das schreibt die SRI-Prüfwerte in
`index.html` und die Dateiliste mit Prüfwerten in `sw.js` und erzeugt die
Lizenzseite neu. Eine neue Liste ist eine neue Version; installierte Apps
holen sie beim nächsten Öffnen.

## Fremdbibliotheken aktualisieren

```sh
node tools/update-vendor.mjs          # die festgelegten Versionen erneut: tesseract.js, Core, deu/eng-Modelle, qrcode-generator, PDF.js
node tools/update-vendor.mjs --accept pdfjs-dist@6.6.0   # andere Version festlegen
```

Die Pakete kommen aus der npm-Registry. Vor dem Schreiben nach
`public/vendor/` werden sie gegen die Versionen und sha512-Hashes in
`tools/vendor-lock.json` geprüft. Die Versionen stehen in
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

`.github/workflows/pages.yml` prüft die Prüfwerte, führt den
End-to-End-Test aus und veröffentlicht `public/` bei jedem Push auf `main`. Einmalig im Repository: Settings →
Pages → Source: „GitHub Actions“. Eine eigene Domain kommt an dieselbe
Stelle.
`cleanup.yml` löscht danach erfolgreiche Läufe, die älter als 30 Tage sind.

Pages kann keine HTTP-Header setzen. Die CSP steht zusätzlich als
`<meta>`-Tag in jeder Seite, und ab dem zweiten Aufruf setzt der Service
Worker alle Header selbst; nur beim allerersten Laden fehlt die
Permissions-Policy (Frames verhindert dort `js/lang.js`). `robots.txt`, `sitemap.xml` und `/.well-known/security.txt` zählen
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
| `public/js/ui.js` | was alle Screens nutzen: DOM-Helfer, Dialoge, Hinweise, Einstellungen |
| `public/js/doc.js` | das offene Dokument: Seiten, Speichern, Erzeugen, Lesen |
| `public/js/editor.js`, `camera.js`, `pages.js` | Ecken-Editor, Kamera, Seitenansicht |
| `public/js/app.js` | Export, Einstellungen, Startbildschirm, Updates |
| `public/js/scan.js`, `scan-worker.js` | Seitenerkennung, Entzerren, Filter, PDF-Erzeugung; der Worker, der die Seiten erzeugt |
| `public/js/ocr.js` | Texterkennung und Drehprüfung (Tesseract-Worker) |
| `public/js/store.js` | das offene Dokument in IndexedDB, Einstellungen |
| `public/js/upload.js` | optionales Hochladen: WebDAV, HTTP, sein Einstellungs-Sheet |
| `public/js/lang.js`, `zip.js` | Sprache vor dem ersten Zeichnen; ZIP der Bilder |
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
