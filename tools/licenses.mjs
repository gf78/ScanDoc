// Builds legal/licenses.html: ScanDoc's own licence, every third-party
// component with version and licence (from vendor/VERSIONS.json, which
// tools/update-vendor.mjs writes), and the full licence texts.
// Runs as part of tools/hash.mjs, so the page never falls behind.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const web = join(root, "public"); // what goes on the web server
const read = (p) => readFileSync(join(p === "LICENSE" ? root : web, p), "utf8").replace(/\r/g, "");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const versions = JSON.parse(read("vendor/VERSIONS.json"));
const v = (name) => versions[name] || { version: "?", license: "?", homepage: "" };

// grouped by what they do; the npm packages bundle the rest (no entry of their own)
const OCR = { de: "Texterkennung (OCR)", en: "Text recognition (OCR)" }, QR = { de: "QR-Code (Desktop)", en: "QR code (desktop)" }, PDF = { de: "PDF-Ansicht", en: "PDF viewing" };
const COMPONENTS = [
  { group: OCR, name: "tesseract.js", ...v("tesseract.js"), copy: "© 2016 Kevin Kwok, Guillermo Webster and contributors",
    what: { de: "Steuert die Texterkennung im Browser.", en: "Runs text recognition in the browser." } },
  { group: OCR, name: "tesseract.js-core", ...v("tesseract.js-core"), copy: "© Jerome Wu and contributors",
    what: { de: "Tesseract als WebAssembly, läuft direkt auf dem Gerät.", en: "Tesseract as WebAssembly, runs right on the device." } },
  { group: OCR, name: "Tesseract OCR", version: "5", license: "Apache-2.0", homepage: "https://github.com/tesseract-ocr/tesseract", copy: "© Google Inc. and the Tesseract contributors",
    what: { de: "Die eigentliche Texterkennung, im Kern enthalten.", en: "The recognition engine itself, inside the core." } },
  { group: OCR, name: "Leptonica", version: "", license: "BSD-2-Clause", homepage: "http://www.leptonica.org/", copy: "© Dan Bloomberg and contributors",
    what: { de: "Bildverarbeitung für Tesseract, im Kern enthalten.", en: "Image processing for Tesseract, inside the core." } },
  { group: OCR, name: "libjpeg, libpng, libtiff, zlib", version: "", license: "IJG, libpng, libtiff, zlib", homepage: "", copy: "This software is based in part on the work of the Independent JPEG Group.",
    what: { de: "Bildformate und Kompression, im Kern enthalten.", en: "Image formats and compression, inside the core." } },
  { group: OCR, name: "Sprachmodelle deu, eng", ...v("tessdata_fast"), copy: "© Google Inc. (tessdata_fast)",
    nameEn: "Language models deu, eng", what: { de: "Trainierte Modelle für Deutsch und Englisch.", en: "Trained models for German and English." } },
  { group: OCR, name: "regenerator-runtime, zlib.js, buffer, ieee754", version: "", license: "MIT, BSD-3-Clause", homepage: "", copy: "© Facebook, Inc.; © 2012 imaya; © Feross Aboukhadijeh",
    what: { de: "Hilfsbibliotheken, in tesseract.js enthalten.", en: "Helper libraries, bundled in tesseract.js." } },
  { group: PDF, name: "PDF.js (pdfjs-dist)", ...v("pdfjs-dist"), copy: "© Mozilla Foundation and contributors",
    what: { de: "Zeigt PDFs an, wo der Browser keine eigene Ansicht hat (Android).", en: "Shows PDFs where the browser has no viewer of its own (Android)." } },
  { group: PDF, name: "PDFium JBIG2/CCITT", version: "", license: "BSD-3-Clause, Apache-2.0", homepage: "https://pdfium.googlesource.com/pdfium/", copy: "© 2014 The PDFium Authors; WebAssembly build © Mozilla Foundation",
    what: { de: "Dekodiert Schwarz-Weiß-Seiten (CCITT) in der PDF-Ansicht.", en: "Decodes black-and-white pages (CCITT) in the PDF viewer." } },
  { group: QR, name: "qrcode-generator", ...v("qrcode-generator"), copy: "© 2009 Kazuhiko Arase. \u201eQR Code\u201c is a registered trademark of DENSO WAVE INCORPORATED.",
    what: { de: "Zeichnet den QR-Code auf dem Startbildschirm am Computer.", en: "Draws the QR code on the start screen on a computer." } },
];
const TEXTS = [
  ["PolyForm Strict 1.0.0", "ScanDoc", "LICENSE"],
  ["Apache License 2.0", "tesseract.js, Tesseract, models, PDF.js", "LICENSES/Apache-2.0.txt"],
  ["MIT License", "qrcode-generator, models, helpers", "LICENSES/MIT.txt"],
  ["BSD 2-Clause", "Leptonica", "LICENSES/BSD-2-Clause.txt"],
  ["BSD 3-Clause", "ieee754", "LICENSES/BSD-3-Clause.txt"],
];
const L = {
  de: { title: "Lizenzen", own: "ScanDoc selbst", ok: "Private, nicht kommerzielle Nutzung", no: "Änderungen, Weitergabe, kommerzielle Nutzung",
    ownText: "ScanDoc steht unter der PolyForm Strict License 1.0.0. Die App wird so bereitgestellt, wie sie ist – ohne Gewähr und ohne Haftung.",
    used: "Verwendete Software", usedText: "Alle Teile kommen von diesem Server und laufen auf deinem Gerät. Jedes behält seine eigene Lizenz.",
    home: "Projektseite", n: (k) => k + (k === 1 ? " Teil" : " Teile") },
  en: { title: "Licenses", own: "ScanDoc itself", ok: "Personal, noncommercial use", no: "Changes, redistribution, commercial use",
    ownText: "ScanDoc is licensed under the PolyForm Strict License 1.0.0. The app is provided as it is – no warranty, no liability.",
    used: "Third-party software", usedText: "Every part comes from this server and runs on your device. Each keeps its own license.",
    home: "Project page", n: (k) => k + (k === 1 ? " part" : " parts") },
};
const link = (u) => '<a href="' + esc(u) + '" rel="noopener noreferrer">' + esc(u.replace(/^https?:\/\//, "").replace(/#.*$/, "").replace(/\/$/, "")) + "</a>";
const item = (c, l) => '<details class="lic">\n<summary><b>' + esc(l === "en" && c.nameEn ? c.nameEn : c.name) + "</b>" +
  (c.version ? ' <span class="badge">' + esc(c.version) + "</span>" : "") + ' <span class="badge lic-name">' + esc(c.license) + "</span></summary>\n" +
  "<p>" + esc(c.what[l]) + "</p>\n" + '<p class="muted">' + esc(c.copy) + "</p>\n" +
  (c.homepage ? '<p class="muted">' + L[l].home + ": " + link(c.homepage) + "</p>\n" : "") + "</details>";
const groups = (l) => [OCR, PDF, QR].map((g) => { const cs = COMPONENTS.filter((c) => c.group === g);
  return '<h3>' + esc(g[l]) + ' <span class="count">' + L[l].n(cs.length) + "</span></h3>\n" + cs.map((c) => item(c, l)).join("\n"); }).join("\n");
const article = (l) => `<article id="${l}" lang="${l}">
<h1>${L[l].title}</h1>
<h2>${L[l].own}</h2>
<p>${L[l].ownText}</p>
<ul class="terms"><li class="yes">${L[l].ok}</li><li class="no">${L[l].no}</li></ul>
<h2>${L[l].used}</h2>
<p>${L[l].usedText}</p>
${groups(l)}
</article>`;
const paras = (t) => t.split(/\n\s*\n/).map((p) => "<p>" + esc(p.replace(/\s*\n\s*/g, " ").trim()) + "</p>").join("\n");

const html = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>Lizenzen / Licenses – ScanDoc</title>
<meta name="description" content="Lizenz von ScanDoc und der enthaltenen Bibliotheken. Licence of ScanDoc and of the libraries in it.">
<link rel="icon" href="../icons/favicon-32.png" type="image/png" sizes="32x32">
<link rel="stylesheet" href="legal.css">
</head>
<body>
<main>
<!-- generated by tools/licenses.mjs – do not edit -->
<nav><a class="back" href="../">← ScanDoc</a><a href="imprint.html">Impressum</a><a href="privacy.html">Datenschutz</a><a href="terms.html">Nutzungsbedingungen</a><a href="licenses.html">Lizenzen</a></nav>
<p class="langs"><a href="#de" hreflang="de">Deutsch</a> · <a href="#en" hreflang="en">English</a> · <a href="#texts">Lizenztexte / License texts</a></p>

${article("de")}

<hr>

${article("en")}

<hr>

<section id="texts" lang="en">
<h2>Lizenztexte / License texts</h2>
${TEXTS.map(([title, used, file]) => '<details class="lic">\n<summary><b>' + esc(title) + '</b> <span class="used">' + esc(used) + "</span></summary>\n" +
  paras(read(file).replace(/^#+ .*$/gm, "").replace(/<(https?:[^>]+)>/g, "$1")) + "\n</details>").join("\n")}
</section>
</main>
</body>
</html>
`;
const file = join(web, "legal", "licenses.html");
let old = "";
try { old = readFileSync(file, "utf8"); } catch { /* first run */ }
if (old !== html) { writeFileSync(file, html); console.log("updated: legal/licenses.html"); }
