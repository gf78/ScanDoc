# ScanDoc

[Deutsch](README.de.md) · **App: [scandoc.gf78.net](https://scandoc.gf78.net)**

Scan paper documents into clean, searchable PDFs with your phone, and edit
finished PDFs: merge, split, reorder, turn, print. All of it right in the
browser. ScanDoc is an installable web app (PWA): no account, no
server-side processing, no tracking, and it works offline.

<p align="center">
  <img src="public/screenshots/home.png" width="190" alt="Start">
  <img src="public/screenshots/editor.png" width="190" alt="Checking the page edges">
  <img src="public/screenshots/pages.png" width="190" alt="Pages with tools">
</p>
<p align="center">
  <img src="public/screenshots/pdf.png" width="190" alt="Editing a PDF">
  <img src="public/screenshots/split.png" width="190" alt="Splitting a PDF">
  <img src="public/screenshots/preview.png" width="190" alt="Preview">
  <img src="public/screenshots/pages-dark.png" width="190" alt="Dark mode">
</p>
<p align="center">
  <img src="public/screenshots/wide-pages.png" width="780" alt="Pages on a desktop screen">
</p>

## Privacy promise

**No byte of a document leaves your device** – unless you set up an upload
to your own server yourself (off by default, see below). Photos, pages,
recognised text and PDFs are processed only in the browser. The server delivers the app's
own static files and nothing else; there are no analytics, cookies, external
fonts, CDNs or third-party requests. This is enforced, not just promised:

- Content Security Policy `default-src 'none'`, Trusted Types; `connect-src
  'self' https:` so the optional upload can reach your server. The app
  itself makes no such request: nothing is loaded from another origin.
- Every script and style is pinned with Subresource Integrity (sha384); the
  service worker verifies every cached file against the same hashes.
- The end-to-end test (`tools/check.mjs`) fails if the app contacts any
  origin but its own.

### Upload (optional)

Settings → Upload sends the PDF (optionally the original photos too) to a
server you choose, instead of saving it. Sharing stays as it is. There are
no provider integrations to keep up; two generic ways cover them:

- **WebDAV** (Nextcloud, ownCloud, most NAS and hosting): base URL, folder
  with `{YYYY} {MM} {DD}` (missing folders are made with MKCOL), PUT. A taken
  name is kept as "name (2).pdf" (`If-None-Match: *`), or replaced.
  Nextcloud: `https://cloud.example.com/remote.php/dav/files/USER/` with an
  app password.
- **HTTP**: POST / PUT / PATCH to any URL (`{name}` and the date may be part
  of it), with the file as body, as multipart form, or as JSON
  from an editable template (`{filename}`, `{content}` as base64,
  `{contentType}`, `{size}`, `{images}`, the date; filled in after parsing, so
  values cannot break it); headers,
  Basic or Bearer auth. Any 2xx is success; one retry on 429 / 5xx / network
  errors.

Only https URLs. The server must allow the app's origin (CORS). Switching it
on asks for a confirmation that documents then leave the device. Passwords
and tokens are stored encrypted (AES-GCM) with a non-extractable WebCrypto
key in IndexedDB: copied browser storage is of no use, but anyone using the
app on the unlocked device can upload with them.

## Features

- Camera scanning with automatic page detection, torch control (automatic
  when the picture is too dark, always off after a shot), or photos from
  the gallery / drag & drop.
- Auto shutter (off by default, switch right of the shutter): finds the
  page about seven times a second and says what is missing (closer, further
  away, flat above the page, turn until straight, hold still); once still, it focuses on the page
  and takes it at the sharpest moment.
- Corner editor with magnifier; straightening (perspective correction). No
  page found: the whole photo is taken.
- Dark pages (a blackboard) can be inverted.
- One editor for scans and for the pages of finished PDFs, also mixed in one
  document: turn (one page or all), drag to a new place (hold first; with
  the mouse pull up or down), duplicate, delete this page or all before or
  after it, with undo. Scanned pages can also be cropped, and get a new look.
- Swipe from page to page. A tap (or the magnifier, F, or spreading two
  fingers) opens a page full screen: pinch, double tap (double click,
  Ctrl + wheel) to zoom, crop, turn, delete, and save the page as a PDF or
  as a picture at its true resolution. Two fingers turn a page (snaps to
  quarter turns).
- Automatic turning: a quick text check makes sideways or upside-down pages
  upright, also with text recognition off.
- Keyboard on a computer: ← → pages, Ctrl + ← → move a page, R / Shift+R
  turn, Del delete, F full screen, + − 0 zoom, I properties, Ctrl+F search, Ctrl+S save,
  Ctrl+P print, Enter take a page, Space take a photo, Esc back.
- Looks per page: colour, grey, black & white (1-bit CCITT G4, like office scanners: small files), photo.
- A4 or US Letter; 300 dpi by default (200 / 150 dpi in the settings).
  Photos are never enlarged: a page with less detail keeps its own
  resolution (and a smaller file).
- Optional OCR in German and English (Tesseract, WebAssembly with SIMD,
  tessdata_fast models, on the device; on by default): an invisible text
  layer makes the PDF searchable. Each page is read once; turning it or a
  new look keeps the text.
- PDF/A-2b; with OCR, one bookmark per page from its main heading and the
  title from the first one; document properties (subject, keywords,
  language, tool URL).
- Share and save (Web Share API with the file); a clear finish that
  deletes the draft. Afterwards the pages can also go out as pictures, as
  scanned or the original photos (downloads: on a phone one per page, on a
  computer one ZIP).
- File names from a pattern (Settings): `{YYYY} {MM} {DD} {hh} {mm}` and a
  counter `{n}` (001, 002 …) that counts on with every PDF that leaves the
  app; default `ScanDoc_{YYYY}-{MM}-{DD}_{n}`.
- An interrupted scan goes on: finished pages and the photo still in the
  corner editor survive a reload or the phone ending the app. The screen
  stays on in the camera and while ScanDoc works (Wake Lock); the installed
  app shows the number of unsaved pages on its icon (App Badging: Chrome and
  Edge on Windows and macOS).
- The recognised text of one page or all, to read, share or copy (the
  T next to “searchable” or in full screen), also only a marked part of it;
  swipe, the arrows or ← → go from page to page. The text of scanned pages,
  one or all, can also be deleted: the PDF then holds only the pictures.
- Search as you type (the magnifier in the title bar, Ctrl+F): only the pages
  with the words stay in the strip, and they are marked on the page. Scans
  and PDFs; capitals and accents do not matter.
- Identity or bank card: two pages of that shape can go on one sheet, front
  above back, in their real size; and apart again.
- Open PDFs: one or several, on their own or behind the open scan. Merge
  them, split one in two or into single pages (as one ZIP or as single
  files), print, save under another name. The pages are copied as they are:
  nothing becomes a picture, text stays text. An unchanged PDF is passed on
  byte for byte. In a changed copy, bookmarks, attachments and the validity
  of signatures may be lost; protected PDFs can only be looked at. The
  original file stays as it is.
- Properties of the document and of each page (I): size, paper, resolution,
  text, title, dates.
- Preview of the finished PDF with PDF.js: zoom with two fingers or a double
  tap (Ctrl + wheel), a page number at the scroll bar to pull, and a reading
  mode where the bars slide away.
- "Send to ScanDoc" (share target) for photos and PDFs on the phone, "Open
  with ScanDoc" (file handlers) on a computer, once installed.
- Offline, installable, updates itself when opened or brought to the front
  (any change of a file is a new version).
- English and German (German when the device or the setting says so, picked
  before the page is drawn; manifest per language), light and dark, phone first; on desktop the right
  half shows how to get ScanDoc onto the phone (QR code) and, below it, an
  overview of the features; each panel can be closed and leaves a tab at the
  edge.

## Run locally

Needs Node.js 20+ (no dependencies, no build step).

```sh
node tools/serve.mjs          # http://127.0.0.1:8080/ (serves public/)
node tools/serve.mjs 8443 --lan  # HTTPS in the local network, for a phone (self-signed)
```

The camera needs a secure context: `localhost`/`127.0.0.1` work; on a phone
use HTTPS.

## Test and release

```sh
node tools/check.mjs [--shots] [--lang=de] # end-to-end in headless Chrome (server must run)
node tools/release.mjs         # hashes, full test, fresh screenshots, hash check
```

`release.mjs` starts its own server, runs the whole flow offline (two test
photos → OCR → PDF with text layer and bookmarks), checks small screens
(320×568, 360×640) and that no foreign origin was contacted, and refreshes
the screenshots used by the install dialog and the desktop strip, in English
(`public/screenshots/`) and German (`public/screenshots/de/`), and the link
preview `public/og.png` (`tools/og.mjs`).

After changing any file the app ships, run `node tools/hash.mjs` (or
`release.mjs`): it writes the SRI hashes into `index.html` and the file list
with hashes into `sw.js`. A new hash list is a new version; installed apps
pick it up the next time they are opened.

## Update third-party files

```sh
node tools/update-vendor.mjs          # the pinned versions again: tesseract.js, core, deu/eng models, qrcode-generator, PDF.js
node tools/update-vendor.mjs --accept pdfjs-dist@6.6.0   # pin another version
```

Packages come from the npm registry and are checked against the
versions and sha512 hashes in `tools/vendor-lock.json` before anything is written to `public/vendor/`. Versions are recorded in
`public/vendor/VERSIONS.json`; the licences page is generated from it. The app itself never contacts the registry.

## Deploy

Static files over HTTPS: only the contents of `public/`. The app works at
the root of a domain and in a sub-path (`https://user.github.io/ScanDoc/`).

- GitHub Pages: see below. This is how ScanDoc itself is published
  (scandoc.gf78.net), and the privacy policy in `public/legal/` is written for it.
- Your own server: set the security headers. Netlify / Cloudflare Pages read
  `_headers` as is; for nginx see `docs/nginx.conf`, for Caddy
  `docs/Caddyfile`. Then adapt the "Hosting" and "Recipients" sections of
  the privacy policy.

### GitHub Pages

`.github/workflows/pages.yml` checks the hashes, runs the end-to-end test
and publishes `public/` on every push to `main`. Once, in the repository: Settings → Pages → Source:
"GitHub Actions". A custom domain goes in the same place.
`cleanup.yml` then deletes successful runs older than 30 days.

Pages cannot set HTTP headers. The CSP is also in a `<meta>` tag of every
page, and from the second visit on the service worker adds all headers
itself; only the very first page load has no permissions policy
(`js/lang.js` keeps the app out of frames there). `robots.txt`, `sitemap.xml` and `/.well-known/security.txt` only count
at the root of a domain, so with a custom domain.

### Caddy

Caddy handles HTTPS by itself (certificate, redirect from http). It does
not set the security headers and does not read `_headers`; the Caddyfile
adds them.

1. Copy the contents of `public/` to `/var/www/scandoc`.
2. Put `docs/Caddyfile` in `/etc/caddy/Caddyfile` (or import it there) and
   replace `scan.example.org` with your domain.
3. `caddy validate --config /etc/caddy/Caddyfile`, then
   `systemctl reload caddy`.
4. Check: `curl -sI https://your.domain/` shows `Content-Security-Policy`
   and `Strict-Transport-Security`.

`public/.well-known/security.txt` names the security contact; renew its
`Expires` date every year. Both server examples let `/.well-known/`
through and block every other dot path.

Caddy writes no access log unless you add a `log` directive. With one,
keep logs as short as the privacy page says.

The service worker repeats the headers for the files it serves. An update
only downloads the files whose hash changed; the large OCR and PDF parts
are kept from the last version.

## Structure

| Path | What |
|---|---|
| `public/` | the website, exactly as it goes on the server |
| `public/index.html`, `app.css` | the page |
| `public/js/ui.js` | what all screens use: DOM helpers, dialogs, toasts, settings |
| `public/js/doc.js` | the open document: pages, storing, making, reading |
| `public/js/editor.js`, `camera.js`, `pages.js` | corner editor, camera, pages screen |
| `public/js/pdfedit.js`, `pdf-worker.js` | pages of finished PDFs: opening, drawing, copying into a new PDF (PDF.js) |
| `public/js/device.js` | screen stays on, kept storage, number on the app icon |
| `public/js/app.js` | export, preview, settings sheet, start screen, updates |
| `public/js/scan.js`, `scan-worker.js` | page detection, straightening, filters, PDF writer; the worker that makes the pages |
| `public/js/find.js` | where words stand on a page, for the search |
| `public/js/ocr.js` | text recognition and turn check (Tesseract worker) |
| `public/js/store.js` | the open document in IndexedDB, settings |
| `public/js/upload.js` | optional upload: WebDAV, HTTP, its settings sheet |
| `public/js/lang.js`, `zip.js` | language before the first paint; ZIP of pictures |
| `public/js/i18n.js`, `icons.js` | texts (de, en), icons |
| `public/sw.js` | offline cache, updates, headers, share target |
| `public/legal/` | imprint, privacy policy, terms, licences (de, en) |
| `public/vendor/` | self-hosted third-party files |
| `tools/` | dev server, tests, hashes, icons, vendor updates (not deployed) |
| `docs/` | nginx and Caddy examples, notes (not deployed) |
| `.github/` | GitHub Pages and cleanup workflows |

## Contributing

Pull requests are not accepted: the licence does not allow outside code
in the project. Please report bugs and ideas as an issue, and security
problems privately (see [SECURITY.md](SECURITY.md)).

## Licence

ScanDoc is source-available under the [PolyForm Strict License 1.0.0](LICENSE):
free for personal and other noncommercial use, as it is; no changes, no
redistribution, no commercial use. It comes without any warranty or
liability. Third-party components in `public/vendor/` keep their own licences;
see `public/LICENSES/THIRD_PARTY.md` and the licences page in the app.
