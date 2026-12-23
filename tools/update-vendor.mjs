// Fetches the self-hosted third-party files in public/vendor from the npm
// registry (dev machine only; the app never loads anything from there).
// Versions and sha512 hashes are pinned in tools/vendor-lock.json: a package
// that does not match is refused, also if the registry says otherwise.
//   node tools/update-vendor.mjs                      the pinned versions again
//   node tools/update-vendor.mjs --small-only         only QR code and PDF.js
//   node tools/update-vendor.mjs --accept pdfjs-dist@6.6.0 [name@version …]
//     pins other versions: read their release notes first, then review the
//     changes to vendor-lock.json and public/vendor before committing
// Then: node tools/hash.mjs, test, commit.
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const web = join(root, "public"); // what goes on the web server
const vendor = join(web, "vendor", "tesseract");
const REG = "https://registry.npmjs.org/";
// the models: tessdata_fast (about twice as quick on a phone as
// tessdata_best, as good on printed pages), pinned to a tag and checked
const LANGS = { deu: "19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d", eng: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2" };
const TESSDATA = "https://github.com/tesseract-ocr/tessdata_fast/raw/4.1.0/";

const meta = async (name) => { const r = await fetch(REG + name.replace("/", "%2f")); if (!r.ok) throw new Error(name + ": " + r.status); return r.json(); };
const lockFile = join(root, "tools", "vendor-lock.json"), lock = JSON.parse(readFileSync(lockFile, "utf8"));
const accept = new Map(process.argv.slice(process.argv.includes("--accept") ? process.argv.indexOf("--accept") + 1 : Infinity).filter((a) => !a.startsWith("--")).map((a) => { const i = a.lastIndexOf("@"); return [a.slice(0, i), a.slice(i + 1)]; }));
for (const [name, v] of accept) if (!lock[name] || !/^\d+\.\d+\.\d+$/.test(v)) throw new Error("not a pinned package with a version: " + name + "@" + v);
const version = (m) => {
  const v = accept.get(m.name) || lock[m.name].version;
  if (!m.versions[v]) throw new Error("no such version: " + m.name + "@" + v);
  return v;
};
const info = (m, v, note) => {
  const p = m.versions[v], lic = typeof p.license === "string" ? p.license : (p.license && p.license.type) || "see package";
  const home = String(p.homepage || (p.repository && (p.repository.url || p.repository)) || "https://www.npmjs.com/package/" + m.name).replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:/, "https:");
  return { version: v + (note ? " (" + note + ")" : ""), license: lic, homepage: home };
};
async function tarball(m, version) {
  const d = m.versions[version].dist, r = await fetch(d.tarball);
  if (!r.ok) throw new Error(d.tarball + ": " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  const got = "sha512-" + createHash("sha512").update(buf).digest("base64");
  if (got !== (accept.has(m.name) ? d.integrity : lock[m.name].integrity)) throw new Error("integrity mismatch: " + d.tarball);
  lock[m.name] = { version, integrity: got }; // written at the end, when everything fits
  return untar(gunzipSync(buf));
}
// a minimal tar reader: { "package/path": Buffer }
function untar(b) {
  const files = {};
  for (let o = 0; o + 512 <= b.length;) {
    const name = b.toString("utf8", o, o + 100).replace(/\0.*$/s, ""), prefix = b.toString("utf8", o + 345, o + 500).replace(/\0.*$/s, "");
    if (!name) break;
    const size = parseInt(b.toString("utf8", o + 124, o + 136).replace(/\0.*$/s, "").trim() || "0", 8), type = String.fromCharCode(b[o + 156] || 48);
    if (type === "0") files[(prefix ? prefix + "/" : "") + name] = b.subarray(o + 512, o + 512 + size);
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
const put = (rel, data) => { const p = join(vendor, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); console.log("  " + rel + " (" + Math.round(data.length / 1024) + " KB)"); };
const saveLock = () => writeFileSync(lockFile, JSON.stringify(lock, null, 2) + "\n");
const need = (files, p) => { if (!files[p]) throw new Error("missing in package: " + p); return files[p]; };

const tjM = await meta("tesseract.js"), tjV = version(tjM);
const coreM = await meta("tesseract.js-core"), coreV = version(coreM);
console.log("tesseract.js " + tjV + ", tesseract.js-core " + coreV + " (it asks for " + tjM.versions[tjV].dependencies["tesseract.js-core"] + ")");

// the QR code on the desktop start screen (one small file, MIT)
const qrM = await meta("qrcode-generator"), qrV = version(qrM), qr = await tarball(qrM, qrV);
const qrDir = join(web, "vendor", "qrcode");
mkdirSync(qrDir, { recursive: true });
writeFileSync(join(qrDir, "qrcode.js"), need(qr, "package/dist/qrcode.js"));
console.log("  qrcode-generator " + qrV);
// pdf.js: shows PDFs where the browser has no viewer of its own (Android)
const pdfM = await meta("pdfjs-dist"), pdfV = version(pdfM), pdfT = await tarball(pdfM, pdfV);
const pdfDir = join(web, "vendor", "pdfjs");
rmSync(pdfDir, { recursive: true, force: true });
mkdirSync(pdfDir, { recursive: true });
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"]) writeFileSync(join(pdfDir, f), need(pdfT, "package/build/" + f));
// the CCITT / JBIG2 decoder (PDFium, WebAssembly): black-and-white pages
mkdirSync(join(pdfDir, "wasm"), { recursive: true });
writeFileSync(join(pdfDir, "wasm", "jbig2.wasm"), need(pdfT, "package/wasm/jbig2.wasm"));
console.log("  pdfjs-dist " + pdfV);
if (process.argv.includes("--qr-only") || process.argv.includes("--small-only")) {
  const old = JSON.parse(readFileSync(join(web, "vendor", "VERSIONS.json"), "utf8"));
  writeFileSync(join(web, "vendor", "VERSIONS.json"), JSON.stringify({ ...old, "qrcode-generator": info(qrM, qrV), "pdfjs-dist": info(pdfM, pdfV) }, null, 2) + "\n");
  saveLock();
  execFileSync(process.execPath, [join(root, "tools", "hash.mjs")], { stdio: "inherit" });
  process.exit(0);
}
const tj = await tarball(tjM, tjV), core = await tarball(coreM, coreV);
rmSync(vendor, { recursive: true, force: true });
put("tesseract.min.js", need(tj, "package/dist/tesseract.min.js"));
put("worker.min.js", need(tj, "package/dist/worker.min.js"));
for (const f of ["tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"]) put("core/" + f, need(core, "package/" + f));
const versions = { "tesseract.js": info(tjM, tjV), "tesseract.js-core": info(coreM, coreV), "qrcode-generator": info(qrM, qrV), "pdfjs-dist": info(pdfM, pdfV) };
for (const [l, sha] of Object.entries(LANGS)) {
  const r = await fetch(TESSDATA + l + ".traineddata");
  if (!r.ok) throw new Error(l + ": " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (createHash("sha256").update(buf).digest("hex") !== sha) throw new Error("checksum mismatch: " + l);
  put("lang/" + l + ".traineddata.gz", gzipSync(buf, { level: 9 }));
}
versions.tessdata_fast = { version: "4.1.0 (deu, eng)", license: "Apache-2.0", homepage: "https://github.com/tesseract-ocr/tessdata_fast" };
writeFileSync(join(web, "vendor", "VERSIONS.json"), JSON.stringify(versions, null, 2) + "\n");
saveLock();
execFileSync(process.execPath, [join(root, "tools", "hash.mjs")], { stdio: "inherit" });
console.log("Done. Test OCR in the app, check LICENSES/THIRD_PARTY.md, then commit.");
