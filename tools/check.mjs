// End-to-end check in a real Chrome (headless, phone size) and the store
// screenshots. Needs Chrome and the local server (node tools/serve.mjs).
//   node tools/check.mjs [http://127.0.0.1:8080/] [--shots]
// Checks: service worker and offline start, two pages from test photos,
// text recognition, the PDF (pages, text layer), no request to any other
// origin. --shots writes public/screenshots/*.png (563 × 1218); --lang=de
// runs it in German and writes public/screenshots/de/.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const web = join(root, "public"); // what goes on the web server
const BASE = process.argv.find((a) => /^https?:/.test(a)) || "http://127.0.0.1:8080/";
const SHOTS = process.argv.includes("--shots");
const LANG = ((process.argv.find((a) => a.startsWith("--lang=")) || "--lang=en").slice(7) === "de") ? "de" : "en";
// what the app says, in the language of this run
const SAYS = LANG === "de" ? { found: /erkannt/, searchable: /durchsuchbar/, not: /nicht/ } : { found: /found/, searchable: /searchable/, not: /not /i };
const origin = new URL(BASE).origin;
const CHROME = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!CHROME) throw new Error("Chrome not found (set CHROME)");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prof = mkdtempSync(join(tmpdir(), "scandoc-check-")), dl = join(prof, "downloads");
mkdirSync(dl);
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=" + port, "--user-data-dir=" + prof, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank"], { stdio: "ignore" });
let ws, id = 0;
const pending = new Map(), handlers = [];
const fail = (m) => { throw new Error(m); };
function cleanup(code) { try { ws && ws.close(); } catch { /* */ } chrome.kill(); setTimeout(() => { try { rmSync(prof, { recursive: true, force: true }); } catch { /* */ } process.exit(code); }, 500); }
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const i = ++id; pending.set(i, { ok, no, method }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
try {
  let ver;
  for (let i = 0; i < 50 && !ver; i++) { try { ver = await (await fetch("http://127.0.0.1:" + port + "/json/version")).json(); } catch { await sleep(200); } }
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.no(new Error(p.method + ": " + m.error.message)) : p.ok(m.result); return; }
    for (const h of handlers) h(m);
  });
  // every request of the page, its workers and the service worker
  const urls = new Set();
  handlers.push(async (m) => {
    if (m.method === "Network.requestWillBeSent") urls.add(m.params.request.url);
    if (m.method === "Target.attachedToTarget") {
      const s = m.params.sessionId;
      send("Network.enable", {}, s).catch(() => {});
      send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, s).catch(() => {});
      send("Runtime.runIfWaitingForDebugger", {}, s).catch(() => {});
    }
  });
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send("Target.setDiscoverTargets", { discover: true });
  handlers.push((m) => { if (m.method === "Target.targetCreated" && /worker/.test(m.params.targetInfo.type)) send("Target.attachToTarget", { targetId: m.params.targetInfo.targetId, flatten: true }).catch(() => {}); });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: S } = await send("Target.attachToTarget", { targetId, flatten: true });
  const cmd = (m, p) => send(m, p, S);
  await cmd("Page.enable"); await cmd("Network.enable"); await cmd("Runtime.enable");
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dl });
  await cmd("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1.5, mobile: true });
  await cmd("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] }); // still pictures for the shots
  const js = async (expr) => {
    const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error("page: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const until = async (expr, ms = 30000, what = expr) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(expr).catch(() => false)) return; await sleep(250); } throw new Error("timeout: " + what); };
  const go = async (url) => { await cmd("Page.navigate", { url }); await until("document.readyState === 'complete' && !!document.querySelector('.home')", 20000, "start screen"); };
  const shot = async (name) => {
    if (!SHOTS) return;
    await sleep(400);
    await js("document.querySelectorAll('.toast').forEach((t) => t.remove()), true"); // notes come and go: not in the pictures
    const { data } = await cmd("Page.captureScreenshot", { format: "png" });
    // app screenshots go to public/screenshots, test ones to shots/ (not published)
    const out = name.startsWith("test/") ? join(root, "shots", LANG, name.slice(5)) : join(web, "screenshots", LANG === "de" ? "de" : "", name);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out + ".png", Buffer.from(data, "base64"));
    console.log("  screenshot " + name + ".png");
  };
  const ok = (m) => console.log("ok  " + m);

  // no install card or question in the shots: the browser's offer is held back
  await cmd("Page.addScriptToEvaluateOnNewDocument", { source: "addEventListener('beforeinstallprompt', (e) => e.stopImmediatePropagation(), true);" });
  // 1. start, service worker, offline cache
  await go(BASE + "?lang=" + LANG);
  await js("localStorage.setItem('scandoc.lang', '\"" + LANG + "\"'); localStorage.setItem('scandoc.tipSettings', 'true'); localStorage.setItem('scandoc.ocr', 'true'); true");
  await until("navigator.serviceWorker.ready.then(() => true)", 60000, "service worker");
  await go(BASE);
  await until("!!navigator.serviceWorker.controller", 20000, "controlled by the service worker");
  await until("caches.keys().then(async (k) => k.length === 1 && (await (await caches.open(k[0])).keys()).length >= 25)", 90000, "offline cache filled");
  ok("service worker active, offline cache filled");
  await shot("home");

  // 2. two pages from test photos (offline from here on)
  await cmd("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await cmd("Page.reload", {});
  await until("!!document.querySelector('.home .hero')", 20000, "offline start");
  ok("starts offline");
  await cmd("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  // the sample maker is a test tool, not part of the site: put into the page
  await js(readFileSync(join(root, "tools", "sample-photo.js"), "utf8") + "; true");
  await js("Promise.resolve().then(async () => { window.__s = [await makeSample({}), await makeSample({ desk: 'light', q: [[300, 420], [2400, 520], [2350, 3300], [420, 3200]], seed: 7 })]; return true; })");
  await cmd("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const feed = (i) => js(`(() => { const dt = new DataTransfer(); dt.items.add(window.__s[${i}]); const inp = document.querySelector('input[type=file][multiple]'); inp.files = dt.files; inp.dispatchEvent(new Event('change')); return true; })()`);
  await feed(0);
  await until("!!document.querySelector('.editor .edh')", 20000, "corner editor");
  const hint = await js("document.querySelector('.editor .edhint').textContent");
  if (!SAYS.found.test(hint)) fail("page not found in test photo 1: " + hint);
  ok("page found: " + hint);
  await shot("editor");
  await js("document.querySelector('.editor .btn.primary.big').click(), true");
  await until("!!document.querySelector('.pages .thumb')", 30000, "pages screen");
  await feed(1);
  await until("!!document.querySelector('.editor .edh')", 20000, "corner editor 2");
  const hint2 = await js("document.querySelector('.editor .edhint').textContent");
  if (!SAYS.found.test(hint2)) fail("page not found in test photo 2 (light desk): " + hint2);
  ok("page found on a light desk: " + hint2);
  await js("document.querySelector('.editor .btn.primary.big').click(), true");
  await until("document.querySelectorAll('.pages .thumb').length === 2", 30000, "two pages");
  ok("two pages");
  await until("!document.querySelector('.pdfinfo.busytext')", 180000, "text recognition (offline)");
  const info = await js("document.querySelector('.pdfinfo').textContent");
  if (!SAYS.searchable.test(info) || SAYS.not.test(info)) fail("OCR: " + info);
  ok("text recognised offline: " + info);
  await js("document.querySelector('.strip .thumb').click(), true");
  await shot("pages");

  // 3. the PDF
  await js("[...document.querySelectorAll('.pages .row2 .btn')][0].click(), true");
  let pdf;
  for (let i = 0; i < 120 && !pdf; i++) { await sleep(500); pdf = readdirSync(dl).find((f) => f.endsWith(".pdf")); }
  if (!pdf) fail("no PDF downloaded");
  const buf = readFileSync(join(dl, pdf)), text = pdfText(buf);
  const pages = (buf.toString("latin1").match(/\/Type \/Page\b/g) || []).length;
  if (pages !== 2) fail("PDF pages: " + pages);
  if (!/Jahresabrechnung/.test(text) || !/Nachzahlung/.test(text)) fail("PDF text layer: " + text.slice(0, 200));
  // bookmarks from headings, and the document properties
  const lat = buf.toString("latin1");
  const str = (v) => v.startsWith("<FEFF") ? Buffer.from(v.slice(5, -1), "hex").swap16().toString("utf16le") : v.slice(1, -1).replace(/\\(.)/g, "$1");
  const marks = [...lat.matchAll(/<< \/Title (\([^)]*\)|<FEFF[0-9A-F]*>) \/Parent/g)].map((m) => str(m[1]));
  if (!/\/Outlines \d+ 0 R/.test(lat) || !marks.some((m) => /Jahresabrechnung/.test(m))) fail("no bookmarks for the headings: " + JSON.stringify(marks));
  ok("bookmarks: " + JSON.stringify(marks));
  const props = lat.match(/<< \/Title [\s\S]*?\/ModDate[^>]*>>/)[0];
  if (!/\/Subject/.test(props) || !/\/Keywords/.test(props) || !lat.includes(origin + "/")) fail("document properties: " + props);
  ok("properties: " + props.replace(/\s+/g, " ").slice(0, 300));
  ok("PDF " + pdf + ": " + pages + " pages, " + Math.round(buf.length / 1024) + " KB, text: " + JSON.stringify(text.slice(0, 90)) + "…");
  await until("!!document.querySelector('.donebox')", 10000, "done sheet");
  await js("document.querySelector('.sheetbtns .btn.link').click(), true");
  await cmd("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  if (SHOTS) {
    await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    await sleep(300);
    await shot("pages-dark");
    await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] }); // still pictures for the shots
  }

  // 4. small phones: nothing may stick out of the screen or need page scrolling
  const fits = `(() => {
    const W = innerWidth, H = innerHeight, bad = [];
    if (document.scrollingElement.scrollHeight > H + 1 || document.scrollingElement.scrollWidth > W + 1) bad.push("page scrolls");
    for (const el of document.querySelectorAll("button, a, input, .seg, h1, h2")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
      let p = el.parentElement, inScroller = false;
      for (; p; p = p.parentElement) { const o = getComputedStyle(p); if (/(auto|scroll)/.test(o.overflowY + o.overflowX)) { inScroller = true; break; } }
      if (inScroller) continue;
      if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) bad.push((el.className || el.tagName) + " " + (el.textContent || "").trim().slice(0, 20));
    }
    return bad.join("; ");
  })()`;
  for (const [w, hgt] of [[320, 568], [360, 640]]) {
    await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: hgt, deviceScaleFactor: 2, mobile: true });
    await sleep(400);
    let bad = await js(fits);
    if (bad) fail(w + "x" + hgt + " pages: " + bad);
    if (SHOTS) await shot("test/small-pages-" + w);
    await js("document.querySelector('.pages .topbar .ibtn:last-child').click(), true");
    await until("!!document.querySelector('.sheet')", 5000, "settings sheet");
    await sleep(400);
    bad = await js(fits);
    if (bad) fail(w + "x" + hgt + " settings: " + bad);
    if (SHOTS) await shot("test/small-settings-" + w);
    await js("history.back(), true");
    await sleep(500);
    await js("history.back(), true");
    await until("!!document.querySelector('.home .hero')", 5000, "home");
    await sleep(300);
    bad = await js(fits);
    if (bad) fail(w + "x" + hgt + " home: " + bad);
    if (SHOTS) await shot("test/small-home-" + w);
    await js("document.querySelector('.resopen').click(), true");
    await until("!!document.querySelector('.pages .thumb')", 5000, "pages again");
    ok(w + "x" + hgt + ": home, pages and settings fit");
  }
  // the install dialog on a computer shows "wide" screenshots
  if (SHOTS) {
    await cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(600);
    await shot("wide-pages");
  }
  await cmd("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1.5, mobile: true });

  // 5. nothing but our own origin (blob: and data: stay on the device)
  // (chrome:// and extensions are the browser's own pages, not the app's)
  const foreign = [...urls].filter((u) => !u.startsWith(origin + "/") && !/^(blob|data|chrome|chrome-extension|devtools):/.test(u));
  if (foreign.length) fail("requests to other origins:\n  " + foreign.join("\n  "));
  ok(urls.size + " requests, all to " + origin);
  console.log("PASS");
  cleanup(0);
} catch (e) { console.error("FAIL " + e.message); cleanup(1); }

// the text of the PDF's invisible layer: hex strings mapped through each
// page's ToUnicode map (as written by scan.js)
function pdfText(buf) {
  const s = buf.toString("latin1"), objs = new Map();
  for (const m of s.matchAll(/(\d+) 0 obj\n([\s\S]*?)endobj/g)) objs.set(+m[1], m[2]);
  const stream = (body) => {
    const m = body.match(/stream\n([\s\S]*)\nendstream/);
    if (!m) return "";
    const raw = Buffer.from(m[1], "latin1");
    return /FlateDecode/.test(body) ? inflateSync(raw).toString("latin1") : raw.toString("latin1");
  };
  let out = "";
  for (const [, body] of objs) {
    if (!/\/Type \/Page\b/.test(body)) continue;
    const font = body.match(/\/T1 (\d+) 0 R/), content = body.match(/\/Contents (\d+) 0 R/);
    if (!font) continue;
    const tu = objs.get(+objs.get(+font[1]).match(/\/ToUnicode (\d+) 0 R/)[1]);
    const map = new Map([...stream(tu).matchAll(/<([0-9a-f]{2})> <([0-9A-F]{4,})>/g)].map((m) => [m[1], String.fromCharCode(...m[2].match(/.{4}/g).map((h) => parseInt(h, 16)))]));
    for (const m of stream(objs.get(+content[1])).matchAll(/<([0-9a-f]+)> Tj/g)) out += m[1].match(/../g).map((h) => map.get(h) || "?").join("");
    out += "\n";
  }
  return out;
}
