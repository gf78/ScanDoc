// End-to-end check in a real Chrome (headless, phone size) and the store
// screenshots. Needs Chrome and the local server (node tools/serve.mjs).
//   node tools/check.mjs [http://127.0.0.1:8080/] [--shots] [--part=1|2|3|4|5|6]
// Parts, to run side by side: 1 scan, text and PDF; 2 nothing gets lost;
// 3 photo left over, card, corners; 4 accessibility; 5 editing PDFs; 6 pictures of that (--shots). Without --part: all.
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
const FONT = (process.argv.find((a) => a.startsWith("--font=")) || "").slice(7);
const SHOTS = process.argv.includes("--shots");
// a small PDF drawn with lines and words, in the page: a report with a
// title, text, a chart, a table; nothing real in it. Two pages come from a second PDF
const demoPdf = async (lang) => {
  const de = lang === "de", W = 595, H = 842;
  const esc = (s) => s.replace(/[\\()]/g, "\\$&").replace(/–/g, "\x96").replace(/€/g, "\x80");
  const T = (x, y, size, s, c = "0.1 0.13 0.2", f = 1) => c + " rg BT /F" + f + " " + size + " Tf " + x + " " + y + " Td (" + esc(s) + ") Tj ET\n";
  const B = (x, y, w, hh, c) => c + " rg " + [x, y, w, hh].join(" ") + " re f\n";
  const blue = "0.15 0.39 0.92", pale = "0.89 0.93 1", grey = "0.4 0.45 0.55", line = "0.82 0.85 0.9";
  const words = de ? ["Der Umbau der Bibliothek liegt im Zeitplan. Im Frühjahr wurden", "die Fenster getauscht, im Sommer folgte das Dach. Die neuen", "Leseplätze werden gut angenommen, vor allem am Nachmittag.", "Für das kommende Jahr sind längere Öffnungszeiten geplant."]
    : ["The renewal of the library is on schedule. New windows were", "fitted in spring, and the roof followed in summer. The new", "reading places are well used, above all in the afternoon.", "Longer opening hours are planned for the coming year."];
  const head = (n, s) => T(60, 770, 22, s, blue, 2) + B(60, 756, 475, 1.5, blue) + T(60, 40, 9, de ? "Bibliothek Musterstadt – Jahresbericht" : "Sampletown Library – Annual report", grey) + T(525, 40, 9, String(n), grey);
  const text = (y, k = 1) => { let o = ""; for (let i = 0; i < k; i++) words.forEach((w, j) => { o += T(60, y - i * 88 - j * 17, 12, w); }); return o; };
  const bars = (x, y, w, hh, v) => { let o = ""; for (let i = 0; i <= 4; i++) o += B(x, y + i * hh / 4, w, 0.7, line); v.forEach((n, i) => { const bw = w / v.length; o += B(x + i * bw + bw * 0.2, y, bw * 0.6, hh * n, i === v.length - 1 ? blue : "0.58 0.73 0.98") + T(x + i * bw + bw * 0.3, y - 16, 10, String(2020 + i), grey); }); return o; };
  const table = (y, rows) => rows.map((r, i) => (i ? B(60, y - i * 28 - 9, 475, 0.7, line) : B(60, y - 9, 475, 28, pale)) + r.map((c, j) => T(72 + j * 160, y - i * 28, 12, c, undefined, i ? 1 : 2)).join("")).join("");
  const D = (a, b) => (de ? a : b);
  const one = [
    B(0, 0, W, H, "0.12 0.23 0.54") + B(0, 300, W, 8, "0.38 0.65 0.98") + T(60, 560, 40, D("Jahresbericht", "Annual report"), "1 1 1", 2) + T(60, 505, 40, "2025", "0.75 0.86 1", 2) + T(60, 340, 16, D("Bibliothek Musterstadt", "Sampletown Library"), "1 1 1"),
    head(2, D("Das Jahr im Überblick", "The year at a glance")) + text(715, 2) + B(60, 390, 225, 120, pale) + B(310, 390, 225, 120, pale) + T(80, 445, 34, "48 200", blue, 2) + T(80, 415, 12, D("Besuche", "visits"), grey) + T(330, 445, 34, "+12 %", blue, 2) + T(330, 415, 12, D("Entlehnungen", "loans"), grey) + text(340, 2),
    head(3, D("Besuche pro Jahr", "Visits per year")) + bars(60, 460, 475, 250, [0.42, 0.5, 0.63, 0.7, 0.81, 0.94]) + text(395, 3),
    head(4, D("Kosten des Umbaus", "Cost of the renewal")) + table(700, [[D("Bereich", "Area"), D("Geplant", "Planned"), D("Bezahlt", "Paid")], [D("Fenster", "Windows"), "42 000 €", "40 150 €"], [D("Dach", "Roof"), "68 000 €", "69 300 €"], [D("Leseplätze", "Places"), "15 500 €", "14 900 €"], [D("Technik", "Technology"), "9 000 €", "8 700 €"]]) + text(510, 4),
    head(5, D("Ausblick", "Outlook")) + text(715, 3) + bars(60, 160, 475, 230, [0.3, 0.45, 0.5, 0.66]),
  ];
  const two = [head(1, D("Beilage: Grundriss", "Annex: floor plan")) + [[60, 300, 300, 400], [360, 500, 175, 200], [360, 300, 175, 200]].map(([x, y, w, hh], i) => B(x, y, w, hh, grey) + B(x + 3, y + 3, w - 6, hh - 6, i ? "1 1 1" : pale) + T(x + 20, y + hh / 2, 13, D(["Lesesaal", "Eingang", "Büro"], ["Reading room", "Entrance", "Office"])[i])).join("") + text(250),
    head(2, D("Beilage: Zeitplan", "Annex: schedule")) + table(700, [[D("Schritt", "Step"), D("Beginn", "Start"), D("Ende", "End")], ...[1, 2, 3, 4, 5].map((i) => [D("Abschnitt ", "Phase ") + i, "0" + i + "/2026", "0" + (i + 2) + "/2026"])]) + text(480, 3)];
  const make = (pages, name) => {
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Count " + pages.length + " /Kids [" + pages.map((_, i) => 5 + i * 2 + " 0 R").join(" ") + "] >>",
      ...["Helvetica", "Helvetica-Bold"].map((f) => "<< /Type /Font /Subtype /Type1 /BaseFont /" + f + " /Encoding /WinAnsiEncoding >>")];
    pages.forEach((c, i) => objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + W + " " + H + "] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents " + (6 + i * 2) + " 0 R >>", "<< /Length " + c.length + " >>\nstream\n" + c + "\nendstream"));
    let s = "%PDF-1.4\n"; const at = objs.map((o, i) => { const a = s.length; s += i + 1 + " 0 obj\n" + o + "\nendobj\n"; return a; }), x = s.length;
    s += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + at.map((a) => String(a).padStart(10, "0") + " 00000 n \n").join("") + "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + x + "\n%%EOF";
    return new File([Uint8Array.from(s, (ch) => ch.charCodeAt(0))], name + ".pdf", { type: "application/pdf" });
  };
  await App.openPdfs([make(one, D("Jahresbericht 2025", "Annual report 2025")), make(two, D("Beilage", "Annex"))]);
  for (const p of App.Doc.pages) { await App.pdfLook(p, "view"); await App.pdfLook(p, "thumb"); }
  App.pagesView.paint();
  return true;
};
const PART = (process.argv.find((a) => a.startsWith("--part=")) || "").slice(7);
const part = (n) => !PART || PART === String(n);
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
let chrome, said = "";
const start = (...more) => {
  chrome = spawn(CHROME, [...more, "--headless=new", "--remote-debugging-port=" + port, "--user-data-dir=" + prof, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  chrome.stderr.on("data", (d) => { said = (said + d).slice(-2000); });
  chrome.on("error", (e) => { said += e.message; });
};
start();
let ws, id = 0;
const pending = new Map(), handlers = [];
const fail = (m) => { throw new Error(m); };
// Chrome's own way out: on Windows the process started here is not always the
// browser itself, and killing only that one left browsers running
let ending = false;
function cleanup(code) { if (ending) return; ending = true; try { ws.send(JSON.stringify({ id: ++id, method: "Browser.close" })); } catch { /* not connected */ } setTimeout(() => chrome.kill(), 1500); setTimeout(() => { try { rmSync(prof, { recursive: true, force: true }); } catch { /* */ } process.exit(code); }, 2000); }
// --limit=N: gives up after N seconds, and still closes its browser
const LIMIT = +((process.argv.find((a) => a.startsWith("--limit=")) || "").slice(8) || 0);
if (LIMIT) setTimeout(() => { console.log("FAIL not done after " + LIMIT + " s"); cleanup(1); }, LIMIT * 1000).unref();
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const i = ++id; pending.set(i, { ok, no, method }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
try {
  let ver;
  // the first start on a fresh CI machine can take long
  for (const t0 = Date.now(); !ver && Date.now() - t0 < 60000;) {
    try { ver = await (await fetch("http://127.0.0.1:" + port + "/json/version")).json(); } catch { await sleep(200); }
    if (ver || (chrome.exitCode == null && !chrome.signalCode)) continue;
    // it ended: some CI machines do not allow Chrome's own sandbox. Only
    // there, on a throwaway machine that opens nothing but our own page
    if (!process.env.CI || chrome.spawnargs.includes("--no-sandbox")) break;
    console.log("Chrome ended (" + (chrome.exitCode ?? chrome.signalCode) + "), again without its sandbox: " + said.trim().slice(-500));
    said = "";
    start("--no-sandbox");
  }
  if (!ver) fail("Chrome does not answer: " + (said.trim() || "no message"));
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
  const shot = async (name, notes) => {
    if (!SHOTS) return;
    await sleep(400);
    if (!notes) await js("document.querySelectorAll('.toast').forEach((t) => t.remove()), true"); // notes come and go: not in the pictures
    const { data } = await cmd("Page.captureScreenshot", { format: "png" });
    // app screenshots go to public/screenshots, test ones to shots/ (not published)
    const out = name.startsWith("test/") ? join(root, "shots", LANG, name.slice(5)) : join(web, "screenshots", LANG === "de" ? "de" : "", name);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out + ".png", Buffer.from(data, "base64"));
    console.log("  screenshot " + name + ".png");
  };
  const ok = (m) => console.log("ok  " + m);

  // no install card or question in the shots: the browser's offer is held back
  // --font=Verdana: as on systems with a wide font (Linux, the test on GitHub)
  if (FONT) await cmd("Page.addScriptToEvaluateOnNewDocument", { source: "addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('--font', " + JSON.stringify(FONT) + "))" });
  await cmd("Page.addScriptToEvaluateOnNewDocument", { source: "addEventListener('beforeinstallprompt', (e) => e.stopImmediatePropagation(), true); window.showSaveFilePicker = undefined;" }); // nobody answers a system dialog here; "Save as" has its own test
  // 1. start, service worker, offline cache
  await go(BASE + "?lang=" + LANG);
  await js("localStorage.setItem('scandoc.lang', '\"" + LANG + "\"'); localStorage.setItem('scandoc.tipHome', 'true'); localStorage.setItem('scandoc.ocr', 'true'); true");
  await until("navigator.serviceWorker.ready.then(() => true)", 60000, "service worker");
  await go(BASE);
  await until("!!navigator.serviceWorker.controller", 20000, "controlled by the service worker");
  await until("caches.keys().then(async (k) => k.length === 1 && (await (await caches.open(k[0])).keys()).length >= 25)", 90000, "offline cache filled");
  ok("service worker active, offline cache filled");
  await shot("home");

  // nothing may stick out of the screen or need page scrolling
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

  if (part(1)) {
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
    // the size: first estimated (≈), then that of the PDF made in the background
    await until("/ · [\\d.,]+ [KM]B · /.test(document.querySelector('.pdfinfo').textContent)", 20000, "real size of the PDF");
    const sizes = await js("(async () => { const b = App.pdfReady(), r = await App.makePdf(); return [document.querySelector('.pdfinfo').textContent.includes(' · ' + App.size(r.blob.size) + ' · '), r.blob === b].join(); })()");
    if (sizes !== "true,true") fail("size of the PDF: " + sizes);
    ok("real size of the PDF, made in the background");
    const info = await js("document.querySelector('.pdfinfo').textContent");
    if (!SAYS.searchable.test(info) || SAYS.not.test(info)) fail("OCR: " + info);
    ok("text recognised offline: " + info);
    await js("document.querySelector('.strip .thumb').click(), true");
    await shot("pages");

    { // the text of a page: shared and copied (full screen)
      await js("navigator.clipboard.writeText = async (s) => { window.__clip = s; }, navigator.share = async (d) => { window.__shared = d; }, true");
      // the small T next to "searchable"
      await js("document.querySelector('.pdfinfo .infotext').click(), true");
      await until("!!document.querySelector('.pagetext')", 3000, "text sheet from the small T");
      await js("history.back(), true");
      await until("!document.querySelector('.veil')", 3000, "text sheet closed by Back");
      await sleep(300);
      await js("document.querySelector('.pgzoom').click(), true");
      await until("!!document.querySelector('.pages.focus .pgtext:not([hidden])')", 5000, "button for the text");
      await js("window.__dl = App.download, App.download = (f) => { window.__pic = f.name; }, true");
      const tap = async (sel) => { // a real finger: the view under the buttons takes touches too
        const [x, y] = await js("(() => { const r = document.querySelector(`" + sel + "`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()");
        await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await sleep(40);
        await cmd("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(500);
      };
      for (const i of [0, 1]) { // this page: share; all pages: copy
        await tap(".pgtext");
        await until("!!document.querySelector('.textnav .seg')", 3000, "text sheet");
        if (i) await tap(".textnav .seg button:last-child");
        await until("/Jahresabrechnung/.test((document.querySelector('.pagetext') || {}).textContent || '')", 5000, "sheet with the text");
        await sleep(300);
        if (SHOTS && !i) await shot("test/page-text");
        if (!i) { // from page to page in the sheet
          const at = () => js("[document.querySelector('.textpage span').textContent, ...[...document.querySelectorAll('.textpage button')].map((b) => +(b.getAttribute('aria-disabled') === 'true')), App.Doc.cur].join('|')");
          const a = await at(), y = await js("document.querySelector('.textnav').getBoundingClientRect().top"), fwd = a.endsWith("|0");
          await tap(".textpage button:" + (fwd ? "last-child" : "first-child"));
          const b = await at(), y2 = await js("document.querySelector('.textnav').getBoundingClientRect().top");
          if (!/ 1 \/ 2\|1\|0\|0$/.test(fwd ? a : b) || !/ 2 \/ 2\|0\|1\|1$/.test(fwd ? b : a) || Math.abs(y - y2) > 1) fail("pages in the text sheet: " + a + " → " + b + ", " + y + " → " + y2);
          if (SHOTS) await shot("test/page-text-nav");
          // back by a swipe, and to and fro by the keys
          const swipe = async (d) => { const y0 = 500; await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 187 - d * 80, y: y0 }] }); for (let k = 1; k <= 6; k++) { await cmd("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 187 - d * 80 + d * 27 * k, y: y0 + k }] }); await sleep(20); } await cmd("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(300); };
          await swipe(fwd ? 1 : -1);
          if (await at() !== a) fail("swipe in the text sheet: " + await at());
          const key = async (k, mod = 0) => { for (const type of ["rawKeyDown", "keyUp"]) await cmd("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowRight: 39, a: 65 }[k], modifiers: mod }); await sleep(150); };
          await key(fwd ? "ArrowRight" : "ArrowLeft");
          if (await at() !== b) fail("arrow key in the text sheet");
          await key(fwd ? "ArrowLeft" : "ArrowRight");
          if (await at() !== a) fail("arrow key back in the text sheet");
          // marked text: only that is copied; Ctrl + A marks the text, not the app
          await key("a", 2);
          const s1 = await js("getSelection().toString().includes('Jahresabrechnung') + '|' + document.querySelector('.sheetbtns .btn.tonal').textContent + '|' + getSelection().toString().includes('Seite 1 /')");
          if (!/^true\|(Copy selection|Auswahl kopieren)\|false$/.test(s1)) fail("select all in the text: " + s1);
          await js("getSelection().setBaseAndExtent(document.querySelector('.pagetext p').firstChild, 0, document.querySelector('.pagetext p').firstChild, 6), true"); await sleep(100);
          await tap(".sheetbtns .btn.tonal");
          await until("(window.__clip || '').length === 6 && !!document.querySelector('.veil:not(.out)')", 4000, "marked text copied, the sheet still open");
          // "select all" turns round once all is marked
          const all = () => js("document.querySelector('.sheetbtns .btn.link').textContent + '|' + (getSelection().toString().length > 20)");
          await js("getSelection().removeAllRanges(), true"); await sleep(100); await tap(".sheetbtns .btn.link"); await sleep(150);
          const a1 = await all(); await tap(".sheetbtns .btn.link"); await sleep(150); const a2 = await all();
          if (!/^(Clear selection|Auswahl aufheben)\|true$/.test(a1) || !/^(Select all|Alles auswählen)\|false$/.test(a2)) fail("select all and back: " + a1 + " / " + a2);
        }
        if (i && await js("document.querySelectorAll('.pagetext hr').length") !== 1) fail("no line between the pages' texts");
        if (await js("getComputedStyle(document.querySelector('.pagetext p')).marginBottom") !== "8px") fail("no small gap between paragraphs");
        if (SHOTS && i) { await js("document.querySelector('.pagetext hr').scrollIntoView({ block: 'center' }), true"); await shot("test/all-text"); }
        await js("document.querySelectorAll('.sheetbtns .btn:not(.link)')[" + i + "].click(), true"); await sleep(200);
        await js("document.querySelector('.veil:not(.out) .sheetx').click(), true");
        await until("!document.querySelector('.veil')", 5000, "sheet closed");
      }
      await until("/Jahresabrechnung/.test((window.__shared || {}).text || '')", 5000, "text shared");
      await until("(window.__clip || '').split('Jahresabrechnung').length > 2 && __clip.length > __shared.text.length", 5000, "text of all pages copied");
      // no share sheet: an e-mail with the text; a long one by the clipboard
      await js("Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }), document.addEventListener('click', (ev) => { const a = ev.target.closest && ev.target.closest('a[href^=\"mailto:\"]'); if (a) { ev.preventDefault(); window.__mail = a.href; } }, true), true");
      for (const long of [false, true]) {
        await js("window.__was = window.__was || App.Doc.pages[App.Doc.cur].out.ocr, App.Doc.pages[App.Doc.cur].out.ocr = { ...__was, lines: Array.from({ length: " + (long ? 200 : 1) + " }, (_, i) => ({ x: 0, y: i * 10, h: 9, words: [{ t: 'kurzer' }, { t: 'Text' }] })) }, window.__mail = '', window.__clip = '', document.querySelectorAll('.toast').forEach((t) => t.remove()), true");
        await tap(".pgtext");
        await until("/kurzer Text/.test((document.querySelector('.pagetext') || {}).textContent || '')", 5000, "sheet with the text to send");
        await js("document.querySelector('.sheetbtns .btn.primary').click(), true");
        await until("document.querySelectorAll('.veil:not(.out)').length === 2", 3000, "said that this browser cannot share");
        if (SHOTS && !long) { await sleep(300); await shot("test/no-share"); }
        await js("document.querySelectorAll('.veil')[1].querySelector('.btn.tonal').click(), true");
        await until("!!window.__mail", 3000, "e-mail with the text");
        const m = await js("decodeURIComponent(__mail).split('body=')[1] + '|' + __clip.length");
        if (long ? !/^\|\d{4}$/.test(m) : m !== "kurzer Text|0") fail("e-mail: " + m.slice(0, 200));
        await until("document.querySelectorAll('.veil').length === 1", 3000, "back to the text"); await js("document.querySelector('.veil:not(.out) .sheetx').click(), true");
        await until("!document.querySelector('.veil')", 5000, "sheet closed");
      }
      await js("App.Doc.pages[App.Doc.cur].out.ocr = __was, true");
      // the bar: one row, nothing cut off or overlapping, also on small phones
      for (const w of [320, 344, 360, 375, 812]) {
        await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: w > 500 ? 375 : 740, deviceScaleFactor: 1.5, mobile: true });
        await sleep(200);
        const bar = JSON.parse(await js("JSON.stringify([...document.querySelectorAll('.pages.focus .pgsave:not(.pgprev, .pgnext, .pgfirst, .pglast), .pages.focus .pgfullx')].map((b) => b.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left, r.right, r.top]).sort((a, b) => a[0] - b[0]))"));
        if (bar.length !== 7 || bar[0][0] < 0 || bar[6][1] > w || bar.some((b, i) => i && (b[0] < bar[i - 1][1] || b[2] !== bar[0][2]))) fail("bar of the full view at " + w + ": " + JSON.stringify(bar));
        if (SHOTS && w < 400) await shot("test/full-" + w);
      }
      await cmd("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1.5, mobile: true });
      await sleep(200);
      // turn, crop and delete right there, and still in full screen after it
      const was = await js("document.querySelector('.pgbig').src");
      await tap(".pgright");
      await until("document.querySelector('.pgbig').src !== " + JSON.stringify(was) + " && !App.Making.n && !document.querySelector('.pgbig').getAnimations().length", 15000, "page turned in full screen");
      await tap(".pgleft");
      await sleep(600);
      await until("!App.Making.n && !document.querySelector('.pgbig').getAnimations().length", 15000, "page turned back");
      await tap(".pgcrop");
      await until("!!document.querySelector('.editor:not(.gone)')", 8000, "corner editor from full screen");
      await sleep(300);
      await tap(".editor .bottom .btn.primary");
      await until("!document.querySelector('.editor') && !App.Making.n && !!document.querySelector('.pages.focus')", 15000, "back in full screen after cropping");
      const many = await js("App.Doc.pages.length");
      await tap(".pgdel");
      await until("App.Doc.pages.length === " + (many - 1), 3000, "page deleted in full screen");
      await until("!!document.querySelector('.toast:not(.out) .toastbtn')", 3000, "undo");
      await js("document.querySelector('.toast:not(.out) .toastbtn').click(), true");
      await until("App.Doc.pages.length === " + many + " && !!document.querySelector('.pages.focus')", 3000, "page back");
      if (await js("!!document.querySelector('.pgzoomctl')")) fail("zoom buttons are back");
      await js("document.querySelectorAll('.toast').forEach((t) => t.remove()), true");
      ok("crop, turn and delete in full screen");
      await tap(".pgsave[title]:not(.pgtext):not(.pgdel):not(.pgcrop):not(.pgleft):not(.pgright)");
      // as a PDF or as a picture
      await until("document.querySelectorAll('.addmenu button').length === 2", 3000, "menu to save a page"); await sleep(250);
      if (await js("(() => { const r = document.querySelector('.addmenu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()") !== true) fail("the menu to save a page is cut off");
      if (SHOTS) await shot("test/ui-save-page");
      await js("window.__pagePdf = null, window.__dl2 = App.download, App.download = (f, n) => { window.__pagePdf = [f, n]; }, document.querySelector('.addmenu button').click(), true");
      await until("!!window.__pagePdf", 15000, "page saved as a PDF");
      const one = await js("(async () => { const [f, n] = __pagePdf, m = await App.pdfjs(), d = await m.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise; App.download = __dl2; return n.replace(/^.*(_\\d\\d\\.pdf)$/, '$1') + d.numPages; })()");
      if (!/^_\d\d\.pdf1$/.test(one)) fail("one page as a PDF: " + one);
      await tap(".pgsave[title]:not(.pgtext):not(.pgdel):not(.pgcrop):not(.pgleft):not(.pgright)"); await until("!!document.querySelector('.addmenu')", 3000, "menu again"); await sleep(200);
      await js("document.querySelectorAll('.addmenu button')[1].click(), true");
      await until("!!window.__pic && !!document.querySelector('.pages.focus')", 8000, "page saved as a picture by a tap");
      await js("App.download = window.__dl, true");
      await js("history.back(), true");
      await until("!document.querySelector('.pages.focus')", 5000, "out of full screen");
      ok("text of a page shared and copied");
      { // the search in scanned pages: a word is marked where it stands, also after a turn
        await js("App.Doc.cur = 1, App.pagesView.paint(), document.querySelector('.pages .findbtn').click(), true"); await sleep(200);
        await js("(() => { const i = document.querySelector('.findbox .input'); i.value = 'jahresab'; i.dispatchEvent(new Event('input')); return true; })()");
        const spot = "JSON.stringify((() => { const m = document.querySelector('.pgmarks i').getBoundingClientRect(), b = document.querySelector('.pgbig').getBoundingClientRect(); return [(m.left - b.left) / b.width, (m.top - b.top) / b.height, (m.right - b.left) / b.width, (m.bottom - b.top) / b.height]; })())";
        await until("!!document.querySelector('.pgmarks i')", 5000, "word marked on a scanned page"); await sleep(300);
        const a = JSON.parse(await js(spot));
        if (SHOTS) await shot("test/find-scan");
        const word = JSON.parse(await js("JSON.stringify((() => { const o = App.Doc.pages[App.Doc.cur].out.ocr, w = o.lines.flatMap((l) => l.words).find((x) => /jahresab/i.test(x.t)); return [w.x / o.w, w.y / o.h, (w.x + w.w) / o.w, (w.y + w.h) / o.h]; })())"));
        if ([0, 1, 3].some((i) => Math.abs(a[i] - word[i]) > 0.01) || !(a[2] < word[2] && a[2] > a[0])) fail("place of the word found: " + JSON.stringify([a, word]));
        await js("App.Doc.pages[App.Doc.cur].rot = 1, App.renderPage(App.Doc.pages[App.Doc.cur]).then(() => { App.pagesView.paint(); return true; })"); await sleep(600);
        const b = JSON.parse(await js(spot)), want = [1 - a[3], a[0], 1 - a[1], a[2]];
        if (want.some((v, i) => Math.abs(v - b[i]) > 0.01)) fail("place of the word on the turned page: " + JSON.stringify([b, want]));
        await js("App.Doc.pages[App.Doc.cur].rot = 0, App.renderPage(App.Doc.pages[App.Doc.cur]).then(() => { App.pagesView.paint(); return true; })"); await sleep(300);
        await js("history.back(), true"); await until("!document.querySelector('.pages.finding')", 3000, "search closed by Back"); await sleep(300);
        ok("search in scanned pages, the word marked, also on a turned page");
      }
      { // the text deleted: of one page, of all, taken back, read again; gone from the PDF too, and it stays gone after a turn
        const words = () => js("(async () => { const r = await App.makePdf(true), m = await App.pdfjs(), d = await m.getDocument({ data: new Uint8Array(await r.blob.arrayBuffer()) }).promise, o = []; for (let i = 1; i <= d.numPages; i++) o.push((await (await d.getPage(i)).getTextContent()).items.some((x) => x.str.trim()) ? 1 : 0); return o.join(''); })()");
        const press = async (n) => { await js("(() => { const b = document.querySelectorAll('.veil:not(.out) .sheetbtns .btn.link')[1]; if (b.disabled || b.hidden) throw new Error('no button to delete the text'); b.click(); return true; })()"); await sleep(250); };
        const face = () => js("document.querySelectorAll('.veil:not(.out) .sheetbtns .btn.link')[1].textContent + '|' + (document.querySelector('.pagetext .none') || {}).textContent"), T = (k) => js("App.t('" + k + "')");
        const undo = async () => { await js("[...document.querySelectorAll('.toast:not(.out) .toastbtn')].pop().click(), true"); await sleep(250); };
        await js("App.Doc.cur = 0, App.pagesView.paint(), document.querySelector('.pages .infotext:not(.about)').click(), true"); await until("!!document.querySelector('.textsheet')", 3000, "text sheet"); await sleep(300);
        const r = [await words()];
        if (SHOTS) await shot("test/ui-textdrop");
        await press(); r.push(await words());
        if (!await js("document.querySelector('.pdfinfo').textContent.includes(App.t('pdfPartly'))")) fail("text of one page deleted: " + await js("document.querySelector('.pdfinfo').textContent"));
        if (await face() !== await T("textAgain") + "|" + await T("textGone")) fail("sheet after deleting the text: " + await face());
        if (SHOTS) await shot("test/ui-textgone", true);
        await js("App.Doc.pages[0].rot = 1, App.renderPage(App.Doc.pages[0]).then(() => { App.Doc.pages[0].rot = 0; return App.renderPage(App.Doc.pages[0]); }).then(() => true)"); r.push(await words());
        await undo(); r.push(await words());
        await js("document.querySelectorAll('.textsheet .seg button')[1].click(), true"); await sleep(200); await press(); r.push(await words());
        const info = await js("document.querySelector('.pdfinfo').textContent"), T1 = await js("!!document.querySelector('.pages .infotext:not(.about)')");
        await press(); await until("App.Doc.pages.every((p) => p.out.ocr && p.out.ocr.lines.length)", 60000, "text read again"); r.push(await words());
        if (r.join() !== "11,01,01,11,00,11" || !info.includes(await T("ocrOff")) || !T1) fail("deleting the text: " + r + " " + info + T1);
        await js("document.querySelectorAll('.toast').forEach((x) => x.remove()), history.back(), true"); await until("!document.querySelector('.veil:not(.out)')", 3000, "text sheet closed"); await sleep(300);
        ok("text deleted from pages and PDF, taken back, read again");
      }
    }

    // 3. the PDF
    await js("[...document.querySelectorAll('.pages .row2 .btn')][0].click(), true");
    let pdf;
    for (let i = 0; i < 120 && !pdf; i++) { await sleep(500); pdf = readdirSync(dl).find((f) => f.endsWith(".pdf")); }
    if (!pdf) fail("no PDF downloaded");
    const buf = readFileSync(join(dl, pdf)), text = pdfText(buf);
    const pages = (buf.toString("latin1").match(/\/Type \/Page\b/g) || []).length;
    if (pages !== 2) fail("PDF pages: " + pages);
    const guess = await js("App.pdfGuess(undefined, true)") / buf.length;
    if (guess < 0.85 || guess > 1.15) fail("the estimated size of a scan with text is far off: " + guess);
    ok("estimated size of a scan with text / real size: " + guess.toFixed(2));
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
    await js("document.querySelector('.veil:not(.out) .sheetx').click(), true");
    await cmd("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    if (SHOTS) {
      await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] });
      await sleep(300);
      await shot("pages-dark");
      await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] }); // still pictures for the shots
    }

    // 4. small phones: nothing may stick out of the screen or need page scrolling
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
    await js("document.querySelector('.pages .topbar .ibtn[aria-label=\"" + (LANG === "de" ? "Dokument verwerfen" : "Discard document") + "\"]').click(), true");
    await sleep(600);
  }

  // 5. what once went wrong: pages lost or mixed up
  // plain test photos, told apart by the colour of a box; no text to read
  await js("localStorage.setItem('scandoc.ocr', 'false'); localStorage.setItem('scandoc.autoRotate', 'false'); localStorage.setItem('scandoc.review', 'false'); true");
  const lib = `window.__t = {
    photo: async (col) => { const c = document.createElement("canvas"); c.width = 1000; c.height = 1400; const g = c.getContext("2d"); g.fillStyle = "#5a3a20"; g.fillRect(0, 0, 1000, 1400); g.fillStyle = "#fff"; g.fillRect(120, 140, 760, 1075); g.fillStyle = col; g.fillRect(400, 500, 200, 300); return new File([await new Promise((r) => c.toBlob(r, "image/jpeg", 0.95))], "p.jpg", { type: "image/jpeg" }); },
    add: async (...cols) => { const dt = new DataTransfer(); for (const c of cols) dt.items.add(await __t.photo(c)); const i = document.querySelector("input[type=file][multiple]"); i.files = dt.files; i.dispatchEvent(new Event("change")); return true; },
    colours: async () => { const out = []; for (const im of document.querySelectorAll(".pages .thumb img")) { await im.decode(); const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext("2d"); g.drawImage(im, 0, 0); const d = g.getImageData(c.width / 2 | 0, c.height / 2 | 0, 1, 1).data; out.push(d[0] > d[2] + 50 ? "red" : d[2] > d[0] + 50 ? "blue" : "?"); } return out.join(); },
    n: () => document.querySelectorAll(".pages .thumb").length,
    tool: (i) => document.querySelectorAll(".pages .tools .tool")[i].click(),
    thumb: (i) => document.querySelectorAll(".pages .thumb")[i].click(),
  }; true`;
  const fresh = async () => { await go(BASE); await js(lib); };
  const settled = async () => { await sleep(100); await until("App.Making.n === 0", 30000, "pages made"); await sleep(700); }; // made and stored
  const resume = async (n, what) => { await fresh(); await until("!!document.querySelector('.resopen')", 5000, what + ": nothing to continue"); await js("document.querySelector('.resopen').click(), true"); await until("__t.n() > 0", 5000, what); const got = await js("__t.n()"); if (got !== n) fail(what + ": " + got + " of " + n + " pages"); };
  if (part(2)) {
    await fresh();
    await js("__t.add('#e00000', '#0000e0')");
    await until("__t.n() === 2", 30000, "two plain pages");
    await settled();
    await js("__t.tool(4), document.querySelector('.addmenu button').click(), true"); // delete the second page, and take it back
    await sleep(900);
    if (await js("__t.n()") !== 1) fail("page not deleted");
    await js("document.querySelector('.toastbtn').click(), true");
    await settled();
    await resume(2, "undo of a deleted page");
    ok("a page taken back is still there after a reload");
    for (const ms of [0, 5, 10, 15, 20, 25, 30, 40, 60]) { // two pages turned almost at once
      await js("(async () => { __t.thumb(1); __t.tool(2); do await new Promise((r) => setTimeout(r, 300)); while (App.Making.n); __t.thumb(0); __t.tool(2); await new Promise((r) => setTimeout(r, " + ms + ")); __t.thumb(1); __t.tool(2); return true; })()");
      await settled();
      const c = await js("__t.colours()");
      if (c !== "red,blue") fail("pages mixed up after " + ms + " ms: " + c);
    }
    ok("pages turned at once keep their own picture");
    { // turned and saved at once: the PDF has the page as turned (18 turns above: upside down, now sideways)
      for (const f of readdirSync(dl)) rmSync(join(dl, f));
      await js("__t.thumb(0), __t.tool(2), document.querySelectorAll('.pages .row2 .btn')[0].click(), true");
      let pdf2;
      for (let i = 0; i < 60 && !pdf2; i++) { await sleep(500); pdf2 = readdirSync(dl).find((f) => f.endsWith(".pdf")); }
      if (!pdf2) fail("no second PDF");
      const box = [...readFileSync(join(dl, pdf2)).toString("latin1").matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => +m[1] > +m[2]);
      const shown = await js("[...document.querySelectorAll('.pages .thumb img')].map((i) => i.naturalWidth > i.naturalHeight)");
      if (JSON.stringify(box) !== JSON.stringify(shown)) fail("PDF not as shown: " + box + " / " + shown);
      ok("a page turned right before saving is turned in the PDF");
    }
    await until("!!document.querySelector('.donebox')", 10000, "done sheet 2");
    await js("document.querySelector('.veil:not(.out) .sheetx').click(), true");
    await sleep(700);
    await resume(2, "keep editing after saving");
    ok("a document kept for editing is still there after a reload");
    { // a second tab: a document of its own, and the first one stays whole
      const { targetId: t2 } = await send("Target.createTarget", { url: "about:blank" });
      const { sessionId: S2 } = await send("Target.attachToTarget", { targetId: t2, flatten: true });
      const js2 = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, S2); if (r.exceptionDetails) throw new Error("tab 2: " + r.exceptionDetails.text); return r.result.value; };
      const until2 = async (expr, what) => { for (let i = 0; i < 80; i++) { if (await js2(expr).catch(() => false)) return; await sleep(250); } fail("timeout, tab 2: " + what); };
      await send("Page.navigate", { url: BASE }, S2);
      await until2("!!document.querySelector('.home .hero')", "start");
      if (await js2("!!document.querySelector('.resopen')")) fail("tab 2 opened the document of tab 1");
      await js2(lib); await js2("__t.add('#0000e0')");
      await until2("__t.n() === 1 && App.Making.n === 0", "a page");
      await sleep(900);
      await send("Target.closeTarget", { targetId: t2 });
      await resume(2, "document of tab 1 after work in tab 2");
      ok("two tabs keep their documents apart");
    }
    { // a web page named .pdf, sent to the app: not shown
      await js("(async () => { const c = await caches.open('inbox'); await c.put('/inbox/0', new Response('<h1>FAKE</h1>', { headers: { 'Content-Type': 'text/html', 'X-Name': 'invoice.pdf' } })); return true; })()");
      await go(BASE + "?shared=1");
      await until("!!document.querySelector('.toast.err')", 5000, "note about a broken PDF");
      if (await js("!!document.querySelector('.preview')")) fail("a web page was shown as a PDF");
      ok("a web page named .pdf is refused");
    }
    { // after an update the app says it is up to date, once
      const noted = "[...document.querySelectorAll('.toast')].some((e) => /up to date|neuesten Stand/.test(e.textContent))";
      await go(BASE);
      if (await js(noted)) fail("note about an update without one");
      await js("sessionStorage.setItem('scandoc.updated', '1'), true");
      await go(BASE);
      await until(noted, 5000, "note about the update");
      await go(BASE);
      await sleep(300);
      if (await js(noted)) fail("note about the update shown twice");
      ok("says once after an update that it is up to date");
    }
    { // the start screen is in the history once, also after a reload with a sheet open
      const depth = async () => { const x = await cmd("Page.getNavigationHistory"); return x.currentIndex; };
      await go(BASE);
      const at = await depth();
      await js("App.settings(), true"); await sleep(500);
      if (await depth() !== at + 1) fail("a sheet has no entry for Back");
      await js("window.__old = 1, setTimeout(() => location.reload(), 50), true");
      await until("window.__old === undefined && !!document.querySelector('.home')", 20000, "start screen after a reload");
      await sleep(500);
      if (await depth() !== at) fail("start screen twice in the history after a reload");
      // an update just as a sheet closes: starts again all the same, once in the history
      await js("App.settings(), true"); await sleep(500);
      await js("window.__old = 1, setTimeout(() => { App.layers.at(-1)(); navigator.serviceWorker.dispatchEvent(new Event('controllerchange')); }, 0), true");
      await until("window.__old === undefined && !!document.querySelector('.home')", 20000, "start again after an update");
      await sleep(500);
      if (await depth() !== at) fail("start screen twice in the history after an update");
      await js("history.forward(), true"); await sleep(800);
      if (await depth() !== at) fail("forward leads to a second start screen");
      ok("the start screen is in the history only once");
    }
  }

  if (part(3)) {
    { // the one hint at the settings: once, with nothing else on the start screen
      const kill = async () => { for (let i = 0; i < 5; i++) { await js("App.clearDoc(), true"); await sleep(600); await fresh(); if (!(await js("App.Doc.pages.length"))) return; } fail("documents left"); }; // also what other tabs left

      await kill();
      await js("localStorage.removeItem('scandoc.tipHome'), localStorage.setItem('scandoc.doneCount', '0'), true");
      await fresh();
      if (await js("!!document.querySelector('.tipset')")) fail("hint at the settings before the first document");
      await js("localStorage.setItem('scandoc.doneCount', '1'), true");
      await fresh();
      await until("!!document.querySelector('.tipset')", 3000, "hint at the settings");
      const bad = await js(fits); if (bad) fail("hint at the settings: " + bad);
      await fresh();
      if (await js("!!document.querySelector('.tipset')")) fail("hint at the settings shown twice");
      ok("points at the settings once");

      // the app ends while a photo is in the corner editor
      await js("localStorage.setItem('scandoc.review', 'true'), true");
      await fresh();
      await js("(async () => { App.addPage(await __t.photo('#e00000'), { from: 'camera' }); return true; })()");
      await until("!!document.querySelector('.editor .edh')", 10000, "corner editor");
      await sleep(400);
      if (await js("Store.unsaved()") !== 1) fail("photo not counted for the icon");
      await fresh();
      await until("!!document.querySelector('.resopen.left')", 5000, "photo to go on with");
      await js("document.querySelector('.resopen.left').click(), true");
      await until("!!document.querySelector('.editor .edh')", 10000, "corner editor again");
      await js("document.querySelector('.editor .btn.primary.big').click(), true");
      await until("__t.n() === 1", 20000, "page from that photo");
      await settled();
      if (await js("Store.unsaved()") !== 1) fail("count for the icon: " + await js("Store.unsaved()"));
      await resume(1, "page from a photo left over");
      await js("localStorage.setItem('scandoc.review', 'false'), history.back(), true");
      await sleep(400);
      if (await js("!!document.querySelector('.resopen.left')")) fail("photo offered again after use");
      await kill();
      if (await js("Store.unsaved()") !== 0) fail("count for the icon after discarding");
      ok("a photo in the corner editor survives the end of the app");

      // the screen stays on during work, and may go off after it
      const lockLog = await js("(async () => { const log = []; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { log.push('on'); const l = new EventTarget(); l.release = async () => { log.push('off'); l.dispatchEvent(new Event('release')); }; return l; } } }); App.awake('a', true); App.awake('b', true); await 0; await 0; App.awake('a', false); await new Promise((r) => setTimeout(r, 50)); App.awake('b', false); App.awake('c', true, 100); await new Promise((r) => setTimeout(r, 300)); return log.join(); })()");
      if (!/^on(,off,on)*,off$/.test(lockLog)) fail("screen lock: " + lockLog);
      ok("keeps the screen on while there is a reason: " + lockLog);
    }
    { // both sides of a card on one sheet, and apart again
      await fresh();
      await js("(async () => { const card = async (col) => { const c = document.createElement('canvas'); c.width = 1400; c.height = 1000; const g = c.getContext('2d'); g.fillStyle = '#5a3a20'; g.fillRect(0, 0, 1400, 1000); g.fillStyle = '#fff'; g.fillRect(150, 153, 1100, 694); g.fillStyle = col; g.fillRect(500, 350, 400, 300); return new File([await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95))], 'c.jpg', { type: 'image/jpeg' }); }; const dt = new DataTransfer(); dt.items.add(await card('#e00000')); dt.items.add(await card('#0000e0')); const i = document.querySelector('input[type=file][multiple]'); i.files = dt.files; i.dispatchEvent(new Event('change')); return true; })()");
      await until("__t.n() === 2 && App.Making.n === 0", 30000, "two cards");
      await until("!document.querySelector('.cardbtn').hidden", 3000, "offer: both sides on one sheet (" + await js("App.Doc.pages.map((p) => p.ar).join()") + ")");
      if (SHOTS) await shot("test/card-offer");
      await js("document.querySelector('.cardbtn').click(), true");
      await until("__t.n() === 1", 20000, "one sheet");
      await settled();
      // the sheet upright, red above blue, each 85.6 mm wide
      const look = await js("(async () => { const p = App.Doc.pages[0], b = await createImageBitmap(p.viewBlob), c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d'); g.drawImage(b, 0, 0); const mm = b.height / 297, y0 = (297 - 15 - 2 * 53.98) / 2, at = (y) => { const d = g.getImageData(b.width / 2 | 0, y * mm | 0, 1, 1).data; return d[0] > d[2] + 50 ? 'red' : d[2] > d[0] + 50 ? 'blue' : '?'; }; return [b.width < b.height, at(y0 + 27), at(y0 + 53.98 + 15 + 27), p.card.length].join(); })()");
      if (look !== "true,red,blue,2") fail("card sheet: " + look);
      await js("__t.tool(2), true"); await settled(); // turned as one sheet
      if (!(await js("App.Doc.pages[0].wide"))) fail("card sheet not turned");
      if (SHOTS) await shot("test/card-sheet");
      await resume(1, "card sheet");
      await js("document.querySelector('.cardbtn').click(), true");
      await until("__t.n() === 2 && App.Making.n === 0", 20000, "two pages again");
      const c = await js("__t.colours()");
      if (c !== "red,blue") fail("card sides after taking them apart: " + c);
      await js("App.clearDoc(), true"); await sleep(500);
      ok("both sides of a card on one sheet, and apart again");
    }
    { // from the corner editor straight to the pages: the start screen never shows in between
      await js("window.__rev = App.S.review, App.S.review = true, (async () => { const c = document.createElement('canvas'); c.width = 1500; c.height = 2000; const g = c.getContext('2d'); g.fillStyle = '#531'; g.fillRect(0, 0, 1500, 2000); g.fillStyle = '#fff'; g.fillRect(200, 250, 1100, 1500); const b = await new Promise((r) => c.toBlob(r, 'image/jpeg')), d = new DataTransfer(); d.items.add(new File([b], 'a.jpg', { type: 'image/jpeg' })); d.items.add(new File([b], 'b.jpg', { type: 'image/jpeg' })); App.pickInput.files = d.files; App.pickInput.dispatchEvent(new Event('change')); })(), true");
      await until("!!document.querySelector('.editor:not([inert])')", 8000, "corner editor for a new photo"); await sleep(300);
      await js("window.__bare = 0, window.__watch = () => { if (!document.querySelector('.screen')) __bare++; if (__watch) requestAnimationFrame(__watch); }, __watch(), document.querySelector('.editor .bottom .btn.primary').click(), true");
      await until("App.Doc.pages.length === 1 && !!document.querySelector('.editor:not([inert]):not(.gone)')", 15000, "corner editor for the second photo"); await sleep(300);
      await js("document.querySelector('.editor:not(.gone) .bottom .btn.primary').click(), true");
      await until("!!document.querySelector('.pages:not(.gone)') && !document.querySelector('.editor')", 15000, "pages after the corners"); await sleep(300);
      const bare = await js("(() => { const n = __bare; __watch = null; App.S.review = __rev; return n; })()");
      if (bare) fail("the start screen shows between the corners and the pages: " + bare + " frames");
      await js("App.clearDoc(), App.layers.at(-1) && App.layers.at(-1)(), true"); await sleep(500);
    }
  }
  if (part(5)) {
    { // the search: only the pages with the word stay in the strip, arrows go from one to the next, and it is marked
      await fresh();
      await js("(" + demoPdf + ")('" + LANG + "')"); await until("App.Doc.pages.every((p) => p.pdfText != null) && !!document.querySelector('.pages .findbtn:not(.off)')", 15000, "magnifier in the title bar");
      const look = (q) => js("(() => { const i = document.querySelector('.findbox .input'); i.value = " + JSON.stringify(q) + "; i.dispatchEvent(new Event('input')); return true; })()").then(() => sleep(400));
      const state = () => js("[[...document.querySelectorAll('.pages .thumb')].map((x) => +!x.hidden).join(''), App.Doc.cur, document.querySelectorAll('.pgmarks i').length, document.querySelector('.findsays').textContent.replace(/\\D/g, '')].join('|')");
      const key = async (k, code, modifiers = 0) => { for (const type of ["rawKeyDown", "keyUp"]) await cmd("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers }); await sleep(500); };
      await js("App.Doc.cur = 0, App.pagesView.paint(), document.querySelector('.pages .findbtn').click(), true"); await sleep(300);
      if (await js("document.activeElement !== document.querySelector('.findbox .input') || document.querySelector('.titlebtn').offsetWidth > 0")) fail("search field in place of the title");
      const got = [];
      await look("22,"); await look(LANG === "de" ? "grundriss" : "FLOOR  plan"); got.push(await state());
      await look(LANG === "de" ? "LESEPLATZE" : "places"); await js("document.querySelector('.findbox .input').blur(), true"); got.push(await state());
      if (!/^[1-6] (of|von) 7 /.test(await js("document.querySelector('.pdfinfo').textContent"))) fail("pages found, in the line below: " + await js("document.querySelector('.pdfinfo').textContent"));
      if (SHOTS) await shot("test/find");
      const bad = await js(fits); if (bad) fail("search: " + bad);
      await js("document.querySelector('.pages .pgzoom').click(), true"); await sleep(500);
      if (!await js("document.querySelectorAll('.pages.focus .pgmarks i').length")) fail("nothing marked in full screen");
      if (SHOTS) await shot("test/find-full");
      await key("End", 35); const last = await js("App.Doc.cur"); await key("ArrowRight", 39); const still = await js("App.Doc.cur"); await key("Home", 36); const first = await js("App.Doc.cur");
      await js("history.back(), true"); await sleep(500);
      const strip = (await state()).split("|")[0]; if (first !== strip.indexOf("1") || last !== strip.lastIndexOf("1") || still !== last) fail("from page to page in a search: " + [strip, first, last, still]);
      await look("qqqq"); got.push(await state());
      if (SHOTS) await shot("test/find-none");
      await js("document.querySelector('.findbar .ibtn').click(), true"); await sleep(400); got.push(await js("[...document.querySelectorAll('.pages .thumb')].every((x) => !x.hidden) + '|' + document.querySelectorAll('.pgmarks i').length + '|' + (document.querySelector('.titlebtn').offsetWidth > 0)"));
      await key("f", 70, 2); if (!await js("!!document.querySelector('.pages.finding')")) fail("Ctrl + F");
      await js("history.back(), true"); await sleep(400);
      if (!/^0000010\|5\|1\|1$/.test(got[0]) || !/^01+0*1*\|\d\|[1-9]\d*\|\d+$/.test(got[1]) || !/^0000000\|\d\|0\|$/.test(got[2]) || got[3] !== "true|0|true") fail("search: " + JSON.stringify(got));
      await js("App.pagesView.close(), App.clearDoc(), true"); await sleep(600);
      ok("search as you type: pages filtered, words marked, back to all pages");
    }
    { // pages of a finished PDF in the same editor: moved, turned, deleted, added; still text, not pictures
      await fresh();
      await js(`window.__pdf = (words, name) => { const o = [], n = words.length, objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [" + words.map((_, i) => 4 + i * 2 + " 0 R").join(" ") + "] /Count " + n + " >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]; let s = "%PDF-1.4\\n"; words.forEach((w, i) => { const c = "BT /F1 48 Tf 72 700 Td (" + w + ") Tj ET"; objs.push(w === "Delta" ? "<< /Contents " + (5 + i * 2) + " 0 R /Type /Page /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Parent 2 0 R >>" : "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate " + (w === "Beta" ? 90 : 0) + " /Resources << /Font << /F1 3 0 R >> >> /Contents " + (5 + i * 2) + " 0 R >>", "<< /Length " + c.length + " >>\\nstream\\n" + c + "\\nendstream"); }); objs.forEach((b, i) => { o.push(s.length); s += i + 1 + " 0 obj\\n" + b + "\\nendobj\\n"; }); const x = s.length; s += "xref\\n0 " + (objs.length + 1) + "\\n0000000000 65535 f \\n" + o.map((v) => String(v).padStart(10, "0") + " 00000 n \\n").join("") + "trailer << /Size " + (objs.length + 1) + " /Root 1 0 R >>\\nstartxref\\n" + x + "\\n%%EOF"; return new File([s], name || "words.pdf", { type: "application/pdf" }); }; App.download = (f) => { window.__out = f; }; window.__save = App.saveFiles; App.saveFiles = async (fs) => { window.__parts = fs; }; window.__read = async (f) => { const m = await App.pdfjs(), d = await m.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise, a = []; for (let i = 1; i <= d.numPages; i++) { const p = await d.getPage(i); a.push((await p.getTextContent()).items.map((x) => x.str).join('') + p.rotate); } return a.join(); }; { const w = [], box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [r.left, r.top, r.width, r.height].map(Math.round) : null; }; window.__steps = w; App.openPdfs([__pdf(["Alpha", "Beta", "Gamma"])]); const look = () => { const v = document.querySelector(".pages:not(.bare)") ? ".pages:not(.bare) " : ".bare "; const b = document.querySelector(v + ".pgblank"); w.push({ v, page: b && !b.hidden ? box(v + ".pgblank") : box(v + ".pgbig"), zoom: box(v + ".pgzoom"), tools: box(v + ".tools"), row: box(v + ".row2") }); if (w.length < 400 && !(v !== ".bare " && b.hidden)) requestAnimationFrame(look); }; look(); } true`);
      const N = (n) => "document.querySelectorAll('.pages .thumb').length === " + n;
      await until(N(3) + " && document.querySelector('.pages .pgbig').naturalWidth > 500", 15000, "pages of the PDF");
      // from the empty sheet to the drawn page nothing moves (more than a hair)
      await sleep(300);
      const steps = JSON.parse(await js("JSON.stringify(__steps)")), end = steps.at(-1);
      if (steps[0].v !== ".bare " || !steps[0].page) fail("no empty sheet while the PDF opens");
      for (const x of steps) for (const k of ["page", "zoom", "tools", "row"]) if (!x[k] || x[k].some((v, i) => Math.abs(v - end[k][i]) > 3)) fail("the screen jumps while a PDF opens: " + k + " " + JSON.stringify([x, end]));
      if (await js("!!document.querySelector('.bare')")) fail("the empty sheet stays");
      const act = (i) => js("__t.tool(" + i + "), true"), tap = (i) => js("document.querySelectorAll('.pages .thumb')[" + i + "].click(), true");
      const mouse = (type, x, y, buttons = 1) => cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
      const at = (sel, i = 0) => js("(() => { const r = document.querySelectorAll(`" + sel + "`)[" + i + "].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()");
      const calm = () => js("document.querySelectorAll('.toast').forEach((x) => x.remove()), true");
      const makes = async () => { await sleep(150); await until("App.Making.n === 0", 10000, "page turned"); await sleep(400); };
      const save = async () => { await js("window.__out = null, document.querySelector('.pages .row2 .btn').click(), true"); await until("!!window.__out", 20000, "PDF saved"); };
      const keep = async () => { await until("document.querySelectorAll('.sheetbtns .btn').length > 2", 5000, "saved"); await js("document.querySelector('.veil:not(.out) .sheetx').click(), true"); await until("!document.querySelector('.veil:not(.out)')", 3000, "editing on"); await sleep(300); };
      // unchanged: the very same file
      const same = await js("(async () => { const r = await App.makePdf(), a = new Uint8Array(await r.blob.arrayBuffer()), b = new Uint8Array(await __pdf(['Alpha', 'Beta', 'Gamma']).arrayBuffer()); return r.name + (a.length === b.length && a.every((x, i) => x === b[i])); })()");
      if (same !== "words.pdftrue") fail("an unchanged PDF: " + same);
      await until("App.Doc.pages.every((p) => p.pdfText)", 8000, "text of the PDF");
      if (await js("App.pageText(App.Doc.pages[1])") !== "Beta") fail("text of a PDF page");
      // what does not go is greyed, in its place
      const grey = await js("(() => { const b = [...document.querySelectorAll('.pages .tools .tool')].map((x) => +x.disabled).join(''), s = [...document.querySelectorAll('.pages .pgtools .seg button')].every((x) => x.disabled); return b + s; })()");
      if (grey !== "10000true") fail("tools for a PDF page: " + grey);
      // dragged: Alpha behind Beta
      const from = await at(".pages .thumb", 1), to = await at(".pages .thumb", 0);
      await mouse("mousePressed", ...from);
      for (let i = 1; i <= 8; i++) { await mouse("mouseMoved", from[0] + (to[0] - 12 - from[0]) * i / 8, from[1]); await sleep(20); }
      await mouse("mouseReleased", to[0] - 12, from[1], 0); await sleep(500);
      await calm();
      await tap(0); await sleep(300);
      { // many pages: a pull with the mouse goes along the strip, only holding moves a page; the wheel too
        const order = () => js("App.Doc.pages.map((p) => p.id).join() + App.Doc.cur"), was = await js("(() => { window.__few = App.Doc.pages.slice(); for (let i = 0; i < 9; i++) App.Doc.pages.push({ ...__few[0], id: 'many' + i }); App.pagesView.paint(); return App.Doc.pages.length; })()");
        await sleep(300); await js("document.querySelector('.pages .strip').scrollLeft = 0, true"); await sleep(200);
        const o = await order(), y = (await at(".pages .thumb"))[1], left = () => js("Math.round(document.querySelector('.pages .strip').scrollLeft)");
        await mouse("mousePressed", 250, y); for (let i = 1; i <= 6; i++) await mouse("mouseMoved", 250 - i * 30, y); await mouse("mouseReleased", 70, y, 0); await sleep(200);
        const l1 = await left(); await cmd("Input.dispatchMouseEvent", { type: "mouseWheel", x: 180, y, deltaX: 0, deltaY: 120 }); await sleep(400); const l2 = await left();
        if (l1 < 150 || l2 <= l1 || await order() !== o) fail("a pull along the strip of " + was + " pages: " + [l1, l2, await order() === o]);
        { // the strip fades only where pages go on; in full screen also to the first and last page
          const ends = async (x) => { await js("(() => { document.querySelector('.pages .strip').scrollLeft = " + x + "; return true; })()"); await sleep(150); return js("['morel', 'morer'].map((c) => +document.querySelector('.pages .strip').classList.contains(c)).join('')"); };
          const f = [await ends(0), await ends(200), await ends(99999)].join();
          if (SHOTS) { await ends(200); await shot("test/ui-strip-fade"); }
          await js("document.querySelector('.pages .pgzoom').click(), true"); await sleep(400);
          const go = async (s) => { await js("document.querySelector('.pages.focus " + s + "').click(), true"); await sleep(300); return js("App.Doc.cur"); };
          const jumps = [await go(".pglast"), await go(".pgprev"), await go(".pgfirst")].join();
          const line = JSON.parse(await js("JSON.stringify([...document.querySelectorAll('.pages.focus :is(.pgfirst, .pgprev, .pgcount, .pgnext, .pglast)')].map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.right]).sort((a, b) => a[0] - b[0]))"));
          if (SHOTS) await shot("test/ui-full-many");
          await js("history.back(), true"); await sleep(500); await ends(0);
          // pushed away in the strip the page stays the one shown; paging brings the strip back to it
          const inStrip = () => js("(() => { const s = document.querySelector('.pages .strip'), r = s.getBoundingClientRect(), c = s.querySelectorAll('.thumb')[App.Doc.cur].getBoundingClientRect(); return App.Doc.cur + (c.left >= r.left - 1 && c.right <= r.right + 1 ? ' in' : ' out'); })()");
          await ends(99999); const s1 = await inStrip(); await cmd("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 }); await sleep(900); const s2 = await inStrip();
          await js("App.Doc.cur = 0, App.pagesView.paint(), true"); await ends(0);
          if (s1 !== "0 out" || s2 !== "1 in") fail("the strip after paging: " + [s1, s2]);
          { // with motion: the strip starts and stops gently; deleted pages shrink away, the others move up, and back again
            const move = (value) => cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value }] });
            await js("App.Doc.cur = 0, App.pagesView.paint(), true"); await ends(0); await move("no-preference"); await sleep(100);
            const film = (start) => js("(async () => { const s = document.querySelector('.pages .strip'), at = [], t0 = performance.now(); " + start + "; const anim = [...document.querySelectorAll('.pages .thumb')].filter((x) => x.getAnimations().length).length, ghosts = document.querySelectorAll('.stripwrap > .ghost').length; await new Promise((ok) => { const f = () => { at.push([Math.round(performance.now() - t0), s.scrollLeft]); if (performance.now() - t0 < 1400) requestAnimationFrame(f); else ok(); }; f(); }); const c = s.querySelectorAll('.thumb')[App.Doc.cur].getBoundingClientRect(), r = s.getBoundingClientRect(); return JSON.stringify({ at, anim, ghosts, left: document.querySelectorAll('.stripwrap > .ghost').length, off: Math.round(Math.abs((c.left + c.right) / 2 - (r.left + r.right) / 2)) }); })()").then(JSON.parse);
            const ride = await film("App.Doc.cur = 7; App.pagesView.paint()");
            const a0 = ride.at[0][1], a1 = ride.at.at(-1)[1], part = (q) => { const end = ride.at.find((x) => Math.abs(x[1] - a1) < 0.6)[0], x = ride.at.find((y) => y[0] >= end * q); return (x[1] - a0) / (a1 - a0); };
            const soft = [part(0.2), part(0.5), part(0.8)];
            if (!(a1 - a0 > 150 && soft[0] < 0.15 && soft[1] > 0.3 && soft[1] < 0.8 && soft[2] > 0.85) || ride.at.some((x, i) => i && x[1] < ride.at[i - 1][1] - 1) || ride.off > 3) fail("the strip does not glide: " + JSON.stringify([a0, a1, soft, ride.off]));
            const del = await film("document.querySelectorAll('.pages .tools .tool')[4].click(); document.querySelectorAll('.addmenu button')[0].click()");
            const undone = await film("[...document.querySelectorAll('.toast:not(.out) .toastbtn')].pop().click()");
            await move("reduce"); await sleep(200);
            if (!del.anim || del.ghosts !== 1 || del.left || del.off > 3 || !undone.anim || undone.left || undone.off > 3 || await js("App.Doc.cur") !== 7) fail("deleting and taking back in the strip: " + JSON.stringify([del, undone].map((x) => [x.anim, x.ghosts, x.left, x.off])));
            await js("App.Doc.cur = 0, App.pagesView.paint(), document.querySelectorAll('.toast').forEach((x) => x.remove()), true"); await sleep(200); await ends(0);
          }
          { // a repaint leaves a pushed strip alone; a tap on the page number, a turn and closing full screen bring the page to its middle
            const off = () => js("(() => { const s = document.querySelector('.pages .strip'), r = s.getBoundingClientRect(), c = s.querySelectorAll('.thumb')[App.Doc.cur].getBoundingClientRect(); return Math.round(Math.abs((c.left + c.right) / 2 - (r.left + r.right) / 2)); })()");
            const push = async () => { await ends(99999); await sleep(600); await js("App.pagesView.paint(), true"); await sleep(200); return off(); };
            await js("App.Doc.cur = 4, App.pagesView.paint(), true"); await sleep(900); const got = [await off()];
            const kept = await push(); await mouse("mousePressed", ...await at(".pages .pgcount")); await mouse("mouseReleased", ...await at(".pages .pgcount"), 0); await sleep(700); got.push(await off());
            const closed = [await js("!document.querySelector('.pages.focus')")];
            const beside = await js("(() => { const m = document.querySelector('.pages .pgmid').getBoundingClientRect(), b = document.querySelector('.pages .pgbig').getBoundingClientRect(); return JSON.stringify(b.top - m.top > 20 ? [m.left + m.width / 2, m.top + 6] : [m.left + 6, m.top + m.height / 2]); })()").then(JSON.parse);
            await mouse("mousePressed", ...beside); await mouse("mouseReleased", ...beside, 0); await sleep(300); closed.push(await js("!document.querySelector('.pages.focus')"));
            await push(); await js("document.querySelector('.pages .pgzoom').click(), true"); await sleep(400); const last = await go(".pglast"); await go(".pgprev"); await js("history.back(), true"); await sleep(900); got.push(await js("App.Doc.cur") === last - 1 ? 0 : 999);
            await js("App.Doc.cur = 5, App.pagesView.paint(), true"); await sleep(700); await js("document.querySelector('.pages .pgzoom').click(), true"); await sleep(400); await go(".pgprev"); await go(".pgprev"); await js("history.back(), true"); await sleep(900); got.push(await off());
            await js("App.Doc.cur = 0, App.pagesView.paint(), true"); await sleep(700); await ends(0);
            if (got.some((x) => x > 3) || kept < 40 || closed.join() !== "true,true") fail("the strip comes back to the page: " + [got, kept, closed].join(" / "));
          }
          if (f !== "01,11,10") fail("fading edges of the strip: " + f);
          if (jumps !== [was - 1, was - 2, 0].join() || line.length !== 5 || line.some((r, i) => i && r[0] < line[i - 1][1])) fail("first and last page in full screen: " + jumps + " " + JSON.stringify(line));
        }
        { // delete: this page, all before, all after, only what there is; and back again
          const menu = async (i, k) => { await js("App.Doc.cur = " + i + ", App.pagesView.paint(), document.querySelectorAll('.pages .tools .tool')[4].click(), true"); await sleep(250); const w = await js("[...document.querySelectorAll('.addmenu button')].map((b) => b.textContent).join('|')"); if (SHOTS && i === 4) await shot("test/ui-delete"); await js("document.querySelectorAll('.addmenu button')[" + k + "].click(), true"); await sleep(400); return w + " > " + await js("App.Doc.pages.length + ':' + (App.Doc.cur + 1)"); };
          const undo = async () => { await js("[...document.querySelectorAll('.toast:not(.out) .toastbtn')].pop().click(), true"); await sleep(400); };
          const n = was, m1 = await menu(4, 1); if (SHOTS) await shot("test/ui-undo", true); const line = await js("(() => { const l = document.querySelector('.toast:not(.out) .toastline'); return matchMedia('(prefers-reduced-motion: reduce)').matches ? !l : !!l && l.getAnimations().length === 1; })()"); if (!line) fail("no line for the time to take it back"); await undo(); const u1 = await order(); const m2 = await menu(4, 2); await undo(); const m3 = await menu(0, 1); await undo(); const m4 = await menu(n - 1, 0); await undo(); await calm();
          const want = LANG === "de" ? ["Diese Seite|Alle davor (1–4)|Alle danach (6–" + n + ")", "Diese Seite|Alle danach (2–" + n + ")", "Diese Seite|Alle davor (1–" + (n - 1) + ")"] : ["This page|All before (1–4)|All after (6–" + n + ")", "This page|All after (2–" + n + ")", "This page|All before (1–" + (n - 1) + ")"];
          if (m1 !== want[0] + " > " + (n - 4) + ":1" || m2 !== want[0] + " > 5:5" || m3 !== want[1] + " > 1:1" || m4 !== want[2] + " > " + (n - 1) + ":" + (n - 1) || u1 !== o.slice(0, -1) + "4") fail("deleting pages: " + [m1, m2, m3, m4, u1, o].join(" / "));
          await js("App.Doc.cur = 0, App.pagesView.paint(), true"); await sleep(200);
        }
        { // where to cut: the same row can be pulled, and the pull chooses nothing
          await js("document.querySelectorAll('.pages .tools .tool')[3].click(), true"); await until("!!document.querySelector('.cutrow')", 3000, "how to split many pages"); await sleep(400);
          await js("document.querySelector('.cutrow').scrollLeft = 0, true"); await sleep(100);
          const says = () => js("document.querySelector('.cutbox p').textContent + '|' + Math.round(document.querySelector('.cutrow').scrollLeft)"), s0 = await says(), cy = (await at(".cutrow"))[1];
          await mouse("mousePressed", 260, cy); for (let i = 1; i <= 6; i++) await mouse("mouseMoved", 260 - i * 30, cy); await mouse("mouseReleased", 80, cy, 0); await sleep(200);
          const s1 = await says(); if (s0.split("|")[0] !== s1.split("|")[0] || +s1.split("|")[1] < 150) fail("a pull along the pages to split: " + s0 + " / " + s1);
          await js("history.back(), true"); await sleep(500);
        }
        { // a mouse pulls a page out upwards at once
          const x = (await at(".pages .thumb", 2))[0];
          await mouse("mousePressed", x, y); for (let i = 1; i <= 3; i++) await mouse("mouseMoved", x + i, y - i * 8); const up = await js("!!document.querySelector('.pages .thumb.lift')"); await mouse("mouseReleased", x, y, 0); await sleep(500);
          if (!up) fail("a page pulled up with the mouse is not lifted");
        }
        await js("App.Doc.cur = 5, App.pagesView.paint(), true"); await sleep(700);
        const x = (await at(".pages .thumb", 5))[0], id = await js("App.Doc.pages[5].id");
        await mouse("mousePressed", x, y); await sleep(450); for (let i = 1; i <= 6; i++) { await mouse("mouseMoved", x + i * 12, y); await sleep(20); } await mouse("mouseReleased", x + 72, y, 0); await sleep(500);
        if (await js("App.Doc.pages[5].id") === id) fail("holding a page and pulling does not move it");
        await js("App.Doc.pages.splice(0, App.Doc.pages.length, ...__few), App.Doc.cur = 0, App.pagesView.paint(), App.saveDoc(), true"); await sleep(300);
      }
      await mouse("mousePressed", ...await at(".pages .pgbig")); await mouse("mouseReleased", ...await at(".pages .pgbig"), 0);
      await until("!!document.querySelector('.pages.focus')", 3000, "PDF page full screen");
      await until("App.Doc.pages[0].full === document.querySelector('.pages .pgbig').getAttribute('src')", 8000, "PDF page sharp");
      if (SHOTS) await shot("test/pdf-full");
      await js("document.querySelector('.pages .pgright').click(), true"); await makes(); // Beta (stood at 90) to the right: 180
      await js("history.back(), true");
      await until("!document.querySelector('.focus') && !!document.querySelector('.pages')", 3000, "back from full screen");
      await tap(2); await act(4); await js("document.querySelector('.addmenu button').click(), true"); await sleep(400); // Gamma deleted
      { // a page duplicated: right behind it, chosen, in the PDF too, and taken back
        const say = () => js("App.Doc.pages.map((p) => p.pdf.i + '/' + p.rot).join() + ' ' + App.Doc.cur"), read = () => js("(async () => { const r = await App.makePdf(); return r ? __read(r.blob) : 'none'; })()");
        await tap(0); await sleep(200); const s0 = await say(), t0 = await read();
        await js("document.querySelector('.pages .addbtn').click(), document.querySelectorAll('.addmenu button')[3].click(), true"); await until("App.Doc.pages.length === 3", 4000, "page duplicated"); await sleep(400);
        const s1 = await say(), t1 = await read(), url = await js("App.Doc.pages[0].view !== App.Doc.pages[1].view && App.Doc.pages[0].id !== App.Doc.pages[1].id");
        await js("[...document.querySelectorAll('.toast:not(.out) .toastbtn')].pop().click(), true"); await sleep(400);
        const a = s0.split(" ")[0].split(","), b = t0.split(",");
        if (s1 !== [a[0], ...a].join() + " 1" || t1 !== [b[0], ...b].join() || !url || await say() !== s0 || await read() !== t0) fail("a page duplicated: " + [s0, s1, await say(), t0, t1, url].join(" | "));
        // pulled aside: the next page comes along, the magnifier is away; at rest one page only
        await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
        const look = () => js("(() => { const R = (e) => e.getBoundingClientRect(), s = document.querySelector('.pgside'), b = document.querySelector('.pages .pgbig'), m = R(document.querySelector('.pages .pgmid')); return JSON.stringify([App.Doc.cur, !s.hidden && R(s).left < m.right && R(s).right > m.left, s.hidden ? 0 : Math.round(R(s).left - R(b).right), +getComputedStyle(document.querySelector('.pages .pgzoom')).opacity, Math.round((R(b).left + R(b).right) / 2 - (m.left + m.right) / 2)]); })()").then(JSON.parse);
        const [x, y] = await at(".pages .pgbig"), pull = async (to) => { await mouse("mousePressed", x, y); for (let i = 1; i <= 6; i++) { await mouse("mouseMoved", x + (to * i) / 6, y); await sleep(25); } await sleep(200); };
        const hand = () => js("getComputedStyle(document.querySelector('.pages .pgbig')).cursor"), hands = [await hand()];
        const l = [await look()]; await pull(-40); l.push(await look()); hands.push(await hand()); await mouse("mouseReleased", x - 40, y, 0); hands.push(await hand());
        if (hands.join() !== "grab,grabbing,grab" || await js("getComputedStyle(document.querySelector('.pages .thumb')).cursor") !== "grab") fail("the mouse over the large page: " + hands); await sleep(700); l.push(await look());
        await pull(-150); l.push(await look()); if (SHOTS) await shot("test/ui-swipe"); await mouse("mouseReleased", x - 150, y, 0); await sleep(1500); l.push(await look());
        await pull(150); await mouse("mouseReleased", x + 150, y, 0); await sleep(1500); l.push(await look());
        await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
        const rest = (v, c) => v[0] === c && !v[1] && v[3] === 1 && Math.abs(v[4]) < 2;
        if (!rest(l[0], 0) || l[1][3] !== 0 || l[1][4] !== -40 || l[1][2] < 0 || !rest(l[2], 0) || !l[3][1] || l[3][2] < 0 || l[3][3] !== 0 || !rest(l[4], 1) || !rest(l[5], 0)) fail("pages pulled aside: " + JSON.stringify(l));
        await tap(1); await sleep(300);
      }
      // + : a menu; another PDF behind
      await js("document.querySelector('.pages .addbtn').click(), true");
      await until("document.querySelectorAll('.addmenu button').length === 4", 3000, "menu to add pages");
      await sleep(250);
      const menu = await js("(() => { const r = document.querySelector('.addmenu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()");
      if (!menu) fail("the menu to add pages is cut off");
      if (SHOTS) { await calm(); await shot("test/add-menu"); }
      await js("history.back(), true"); await until("!document.querySelector('.addmenu')", 3000, "menu closed");
      await js("App.openPdfs([__pdf(['Delta'])], true), true");
      await until(N(3) + " && App.Doc.cur === 2", 10000, "added PDF");
      await until("!!App.Doc.pages[2].view", 8000, "added page drawn");
      await act(1); await makes(); // Delta to the left: 270
      { // one page turned: all the others the same way, and taken back
        const rots = () => js("App.Doc.pages.map((p) => p.rot).join()"), read = () => js("(async () => { const r = await App.makePdf(); return r ? __read(r.blob) : 'none'; })()");
        const press = async (w) => { await until("[...document.querySelectorAll('.toast:not(.out) .toastbtn')].some((b) => b.textContent === App.t('" + w + "'))", 3000, "button " + w); await js("[...document.querySelectorAll('.toast:not(.out) .toastbtn')].find((b) => b.textContent === App.t('" + w + "')).click(), true"); await sleep(300); };
        const r0 = (await rots()).split(",").map(Number), t0 = (await read()).split(",");
        if (SHOTS) await shot("test/ui-turnall", true);
        await press("turnAll"); await makes();
        const r1 = await rots(), t1 = await read();
        await until("[...document.querySelectorAll('.pages .thumb img')].every((x) => x.complete && x.naturalWidth)", 5000, "small pages drawn anew");
        // the one before, turned by hand already: turned along, its picture too
        const lies = async (i) => { await tap(i); await until("App.Doc.cur === " + i + " && !!App.Doc.pages[" + i + "].view && document.querySelector('.pages .pgbig').getAttribute('src') === App.Doc.pages[" + i + "].view && document.querySelector('.pages .pgbig').naturalWidth > 0", 6000, "page drawn anew"); return js("(() => { const b = document.querySelector('.pages .pgbig'); return b.naturalWidth > b.naturalHeight; })()"); };
        const wides = [await lies(0), await lies(1), await lies(2)].map(Number).join("");
        if (wides !== t1.split(",").map((x) => (/\D(90|270)$/.test(x) ? 1 : 0)).join("")) fail("pictures after turning all: " + wides + " for " + t1);
        await press("undo"); await makes();
        const r2 = await rots(), t2 = await read(), on = (l, d) => l.map((x, i) => (i < 2 ? d(x) : x)).join();
        const deg = (s) => s.replace(/\d+$/, (v) => (+v + 270) % 360);
        if (r1 !== on(r0, (x) => (x + 3) % 4) || t1 !== on(t0, deg) || r2 !== r0.join() || t2 !== t0.join()) fail("all pages turned: " + [r0, r1, r2, t0, t1, t2].join(" | "));
        // there and back again: nothing to offer
        await js("document.querySelectorAll('.toast').forEach((x) => x.remove()), true");
        await act(1); await sleep(50); await act(2); await makes();
        if (await js("!!document.querySelector('.toast:not(.out) .toastbtn')") || await rots() !== r0.join()) fail("turned there and back: still a note");
      }
      const bad = await js(fits); if (bad) fail("PDF in the editor: " + bad);
      if (SHOTS) { await calm(); await shot("test/pdf-edit"); }
      await js("document.querySelector('.pages .infotext.about').click(), true");
      await until("/A4|Letter|\\d+ × \\d+ mm/.test((document.querySelector('.facts') || {}).textContent || '')", 4000, "document properties");
      await sleep(300);
      if (SHOTS) await shot("test/pdf-facts");
      await js("history.back(), true"); await until("!document.querySelector('.veil')", 3000, "properties closed");
      await save();
      const got = await js("(async () => { const m = await App.pdfjs(), d = await m.getDocument({ data: new Uint8Array(await __out.slice().arrayBuffer()) }).promise; return await __read(__out) + ' ' + (await d.getMetadata()).info.Producer + ' images:' + /\\/Subtype \\/Image/.test(await __out.text()); })()");
      if (got !== "Beta180,Alpha0,Delta270 ScanDoc images:false") fail("edited PDF: " + got);
      const nm = await js("document.querySelector('.donename').textContent");
      if (!/^words \((edited|bearbeitet)\)\.pdf$/.test(nm)) fail("name of the edited PDF: " + nm);
      await keep();
      // "Save as" where the browser has it and there is a mouse
      const as = await js("(async () => { const was = [window.showSaveFilePicker, window.matchMedia]; let got = null, asked = ''; window.matchMedia = (q) => (q === '(pointer: fine)' ? { matches: true } : was[1].call(window, q)); window.showSaveFilePicker = async (o) => { asked = o.suggestedName; return { name: 'mine.pdf', createWritable: async () => ({ write: async (b) => { got = b; }, close: async () => {} }) }; }; App.savePdf(); for (let i = 0; i < 100 && !document.querySelector('.donename'); i++) await new Promise((r) => setTimeout(r, 100)); window.showSaveFilePicker = was[0]; window.matchMedia = was[1]; return [asked, got && got.size > 500, document.querySelector('.donename').textContent].join(); })()");
      if (!/^words \((edited|bearbeitet)\)\.pdf,true,mine\.pdf$/.test(as)) fail("save as: " + as);
      await keep();
      // the same after a reload, from the storage
      await sleep(400);
      await js("window.__old = true, sessionStorage.setItem('scandoc.view', 'pages'), location.reload(), true");
      await until("!window.__old && !!window.App && !!document.querySelector('.pages .thumb') && document.querySelector('.pages .pgbig').naturalWidth > 500", 20000, "PDF pages after a reload");
      if (await js("App.Doc.pages.map((p) => p.pdf.i + '/' + p.rot).join() + App.docName()") !== "1/1,0/0,0/3words") fail("PDF pages after a reload: " + await js("App.Doc.pages.map((p) => p.pdf.i + '/' + p.rot).join() + App.docName()"));
      await js(`window.__pdf = (words, name) => { const o = [], n = words.length, objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [" + words.map((_, i) => 4 + i * 2 + " 0 R").join(" ") + "] /Count " + n + " >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]; let s = "%PDF-1.4\\n"; words.forEach((w, i) => { const c = "BT /F1 48 Tf 72 700 Td (" + w + ") Tj ET"; objs.push(w === "Delta" ? "<< /Contents " + (5 + i * 2) + " 0 R /Type /Page /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Parent 2 0 R >>" : "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate " + (w === "Beta" ? 90 : 0) + " /Resources << /Font << /F1 3 0 R >> >> /Contents " + (5 + i * 2) + " 0 R >>", "<< /Length " + c.length + " >>\\nstream\\n" + c + "\\nendstream"); }); objs.forEach((b, i) => { o.push(s.length); s += i + 1 + " 0 obj\\n" + b + "\\nendobj\\n"; }); const x = s.length; s += "xref\\n0 " + (objs.length + 1) + "\\n0000000000 65535 f \\n" + o.map((v) => String(v).padStart(10, "0") + " 00000 n \\n").join("") + "trailer << /Size " + (objs.length + 1) + " /Root 1 0 R >>\\nstartxref\\n" + x + "\\n%%EOF"; return new File([s], name || "words.pdf", { type: "application/pdf" }); }; App.download = (f) => { window.__out = f; }; window.__save = App.saveFiles; App.saveFiles = async (fs) => { window.__parts = fs; }; window.__read = async (f) => { const m = await App.pdfjs(), d = await m.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise, a = []; for (let i = 1; i <= d.numPages; i++) { const p = await d.getPage(i); a.push((await p.getTextContent()).items.map((x) => x.str).join('') + p.rotate); } return a.join(); }; true`);
      // split: after the first page in two
      await js("document.querySelectorAll('.pages .thumb')[0].click(), document.querySelectorAll('.pages .tools .tool')[3].click(), true");
      await until("document.querySelectorAll('.sheetbtns .btn').length === 2", 3000, "how to split");
      const cutSays = () => js("document.querySelector('.cutbox p').textContent + [...document.querySelectorAll('.cutgap')].map((g) => +g.classList.contains('on')).join('')");
      const cut1 = await cutSays(); await js("document.querySelectorAll('.cutgap')[1].click(), true"); const cut2 = await cutSays(); await js("document.querySelectorAll('.cutgap')[0].click(), true");
      if (!/(page 1 and pages 2–3|Seite 1 und Seiten 2–3)\.10$/.test(cut1) || !/(pages 1–2 and page 3|Seiten 1–2 und Seite 3)\.01$/.test(cut2)) fail("what splitting says: " + cut1 + " / " + cut2);
      if (SHOTS) { await sleep(300); await shot("test/pdf-cut"); }
      await js("window.__parts = null, document.querySelector('.sheetbtns .btn').click(), true");
      await until("!!window.__parts", 15000, "split PDF");
      const parts = await js("(async () => (await Promise.all(__parts.map(__read))).join('|'))()");
      if (parts !== "Beta180|Alpha0,Delta270") fail("split PDF: " + parts);
      // each page alone: as one ZIP file or one after the other, as chosen
      for (const [k, want] of [[0, /^words[^,]*\.zip$/], [1, /^(words[^,]*\.pdf,?){3}$/]]) {
        await js("document.querySelectorAll('.toast').forEach((x) => x.remove()), App.saveFiles = async (...x) => { const was = App.download; window.__got = []; App.download = (f, n) => { __got.push(n || f.name); }; try { await __save(...x); } finally { App.download = was; window.__ended = true; } }, window.__ended = false, document.querySelectorAll('.pages .tools .tool')[3].click(), true");
        await until("document.querySelectorAll('.veil:not(.out) .sheetbtns .btn').length === 2 && !!document.querySelector('.cutrow')", 4000, "split again"); await sleep(300);
        await js("document.querySelectorAll('.veil:not(.out) .sheetbtns .btn')[1].click(), true"); await until("!document.querySelector('.veil:not(.out) .cutrow') && document.querySelectorAll('.veil:not(.out) .sheetbtns .btn').length === 2", 4000, "ZIP or single files"); await sleep(200);
        if (SHOTS && !k) await shot("test/ui-zip");
        await js("document.querySelectorAll('.veil:not(.out) .sheetbtns .btn')[" + k + "].click(), true"); await until("window.__ended", 15000, "each page saved"); await sleep(200);
        const got = await js("__got.join()"); if (!want.test(got)) fail("each page as its own PDF: " + got);
      }
      await js("App.saveFiles = async (fs) => { window.__parts = fs; }, document.querySelectorAll('.toast').forEach((x) => x.remove()), true");
      await sleep(400);
      // a photo as a page between them: scan and PDF in one document, and in one file
      await js("(async () => { const c = document.createElement('canvas'); c.width = 900; c.height = 1270; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 1270); g.fillStyle = '#c00'; g.fillRect(200, 200, 400, 400); const src = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); const p = { id: App.newId(), src, q: [[0, 0], [900, 0], [900, 1270], [0, 1270]], rot: 0, mode: 'color', autoRot: true }; await App.renderPage(p); App.Doc.pages.splice(1, 0, p); App.Doc.cur = 1; App.saveDoc(); App.pages(); })()");
      await until(N(4), 20000, "a scan among PDF pages");
      const mixed = await js("[...document.querySelectorAll('.pages .tools .tool')].map((x) => +x.disabled).join('') + document.querySelectorAll('.pages .thumb i').length");
      await js("document.querySelector('.pages .infotext.about').click(), true"); await until("/Letter|A4|mm/.test((document.querySelector('.facts') || {}).textContent || '')", 3000, "properties of a scanned page");
      if (SHOTS) { await sleep(300); await shot("test/scan-facts"); }
      await js("history.back(), true"); await until("!document.querySelector('.veil:not(.out)')", 3000, "properties closed");
      if (!await js("document.querySelector('.pdfinfo').textContent.includes(App.t('pdfPartly'))")) fail("a scan without text beside pages with text: " + await js("document.querySelector('.pdfinfo').textContent"));
      { // the line about the PDF stays one line, also on small phones, also in a search
        const line = () => js("(() => { const i = document.querySelector('.pdfinfo'), s = i.firstChild.getBoundingClientRect(), t = i.lastChild.getBoundingClientRect(); return [i.textContent, s.height < 26 && s.left >= 0 && t.right <= innerWidth && i.scrollWidth <= i.clientWidth + 12].join('|'); })()"), seenLines = [];
        for (const w of [320, 360, 375]) {
          await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: 812, deviceScaleFactor: 1.5, mobile: true }); await sleep(300); seenLines.push(w + " " + await line());
          await js("document.querySelector('.pages .findbtn').click(), true"); await js("(() => { const i = document.querySelector('.findbox .input'); i.value = 'a'; i.dispatchEvent(new Event('input')); return true; })()"); await sleep(200);
          seenLines.push(w + " " + await line()); await js("history.back(), true"); await until("!document.querySelector('.pages.finding')", 3000, "search closed"); await js("App.Doc.cur = 1, App.pagesView.paint(), true"); await sleep(200);
        }
        if (seenLines.some((x) => !x.endsWith("|true") || !x.includes(LANG === "de" ? "tlw. durchsuchbar" : "partly searchable"))) fail("the line about the PDF: " + JSON.stringify(seenLines));
        console.log("    " + seenLines.join("  "));
      }
      { // nothing to search and text recognition off: the grey magnifier leads to the setting
        await js("window.__all = App.Doc.pages.slice(), App.Doc.pages = [__all[1]], App.Doc.cur = 0, App.pagesView.paint(), true"); await sleep(200);
        const grey = await js("document.querySelector('.findbtn').classList.contains('off')"); await js("document.querySelector('.findbtn').click(), true");
        await until("!!document.querySelector('.sheet [data-key=\"ocr\"]')", 3000, "from the grey magnifier to the setting"); await sleep(400);
        await js("history.back(), true"); await until("!document.querySelector('.veil:not(.out)')", 3000, "settings closed"); await sleep(300);
        await js("App.Doc.pages = __all, App.Doc.cur = 1, App.pagesView.paint(), true"); await sleep(300);
        if (!grey || await js("document.querySelector('.findbtn').classList.contains('off')")) fail("grey magnifier without text only");
      }
      if (mixed !== "000003") fail("tools for a scan among PDF pages: " + mixed);
      if (SHOTS) { await sleep(600); await calm(); await shot("test/pdf-mixed"); }
      const both = await js("(async () => { const r = await App.makePdf(); window.__mix = r.blob; return (await __read(r.blob)) + ' ' + /\\/Subtype ?\\/Image/.test(await r.blob.text()); })()");
      if (!/^Beta180,.*0,Alpha0,Delta270 true$/.test(both)) fail("scan and PDF in one file: " + both);
      { // turned all together, the scan too, and back
        const state = () => js("App.Doc.pages.map((p) => p.rot + (p.pdf ? '' : p.out.w > p.out.h ? 'wide' : 'high')).join()"), s0 = await state();
        const press = (w) => js("(() => { const b = [...document.querySelectorAll('.toast:not(.out) .toastbtn')].find((x) => x.textContent === App.t('" + w + "')); if (b) b.click(); return !!b; })()");
        const act = (i) => js("document.querySelectorAll('.pages .tools .tool')[" + i + "].click(), true");
        await tap(0); await sleep(300); await act(2); await makes(); const a = await press("turnAll"); await makes(); const s1 = await state();
        const b = await press("undo"); await makes(); await act(1); await makes(); const s2 = await state();
        if (!a || !b || !/wide/.test(s1) || s1.split(",").some((x, i) => (parseInt(x) + 3) % 4 !== parseInt(s0.split(",")[i])) || s2 !== s0) fail("scan and PDF pages turned together: " + [a, b, s0, s1, s2].join(" | "));
        await js("document.querySelectorAll('.toast').forEach((x) => x.remove()), true");
      }
      // print: only the pages, one on each sheet
      await js("window.print = () => { window.__printed = true; }, true");
      await js("document.querySelectorAll('.pages .inforow .pdflinks .linkbtn')[1].click(), true");
      await until("!!window.__printed", 20000, "print");
      const paper = Buffer.from((await cmd("Page.printToPDF", { preferCSSPageSize: false, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, printBackground: true })).data, "base64").toString("latin1");
      const sheets = (paper.match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
      if (sheets !== 4 || /\/Type\s*\/Font\b/.test(paper)) fail("printed: " + sheets + " sheets, or more than the pages");
      await js("dispatchEvent(new Event('afterprint')), true");
      // the preview: on to other apps below
      // (there at once, its empty sheets in the shape of the pages; nothing jumps)
      const first = JSON.parse(await js("(() => { document.querySelectorAll('.pages .inforow .pdflinks .linkbtn')[0].click(); const v = document.querySelector('.screen.preview'); return JSON.stringify(v && [...v.querySelectorAll('.pdfpage')].map((x) => Math.round(x.getBoundingClientRect().height))); })()"));
      await until("!!document.querySelector('.preview canvas.pdfpage:not(.load)')", 15000, "preview drawn");
      const last = JSON.parse(await js("JSON.stringify([...document.querySelectorAll('.preview .pdfpage')].map((x) => Math.round(x.getBoundingClientRect().height)))"));
      if (!first || first.length !== 4 || first.some((x, i) => Math.abs(x - last[i]) > 3)) fail("the preview jumps: " + JSON.stringify([first, last]));
      if (await js("!!document.querySelector('.preview iframe') || !!document.querySelector('.preview .btn:disabled')")) fail("the preview has the browser's own buttons, or its own stay off");
      await until("!!document.querySelector('.screen.preview')", 15000, "preview");
      await sleep(700);
      if (await js("(() => { const b = [...document.querySelectorAll('.preview .row2 .btn')], r = b.at(-1).getBoundingClientRect(); return b.length === 2 && r.bottom <= innerHeight; })()") !== true) fail("buttons below the preview");
      if (SHOTS) await shot("test/pdf-view");
      { // the phone is turned: the preview stays as it was on the glass
        const box = () => js("(() => { const v = document.querySelector('.screen.preview'), r = v.getBoundingClientRect(); return [v.offsetWidth, v.offsetHeight, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), innerWidth, innerHeight].join(); })()");
        const [w, hh] = (await box()).split(",").slice(6).map(Number);
        await cmd("Emulation.setDeviceMetricsOverride", { width: hh, height: w, deviceScaleFactor: 1.5, mobile: true, screenOrientation: { type: "landscapePrimary", angle: 90 } }); await sleep(500);
        const turned = await box();
        if (turned !== [w, hh, 0, 0, hh, w, hh, w].join()) fail("the preview turns with the phone: " + turned);
        const tapAt = await js("(() => { const p = document.querySelector('.preview .pdfpages'), r = p.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()");
        for (let i = 0; i < 2; i++) for (const type of ["mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x: tapAt[0], y: tapAt[1], button: "left", clickCount: 1 });
        await sleep(300);
        if (!(await js("document.querySelector('.preview .pdfpages.zoomed').scrollLeft > 50"))) fail("a double tap does not zoom in the turned preview: " + tapAt + " " + await js("(() => { const b = document.querySelector('.preview .pdfpages'); return [b.className, b.scrollLeft, b.scrollTop, b.scrollWidth, b.clientWidth, document.elementFromPoint(" + tapAt + ").className].join('|'); })()"));
        for (let i = 0; i < 2; i++) for (const type of ["mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x: tapAt[0], y: tapAt[1], button: "left", clickCount: 1 });
        if (SHOTS) { await sleep(300); await shot("test/pdf-turned"); }
        await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: hh, deviceScaleFactor: 1.5, mobile: true, screenOrientation: { type: "portraitPrimary", angle: 0 } }); await sleep(400);
        if (await box() !== [w, hh, 0, 0, w, hh, w, hh].join()) fail("the preview is not back upright: " + await box());
        // two fingers: larger and smaller; the spot between them stays; drawn anew, and no double tap by the way
        const seen = () => js("(() => { const b = document.querySelector('.preview .pdfpages'), R = b.getBoundingClientRect(), y = R.top + 200, x = R.left + 200, c = [...b.querySelectorAll('.pdfpage')].find((e) => e.getBoundingClientRect().bottom >= y), r = c.getBoundingClientRect(); return JSON.stringify({ z: +getComputedStyle(b).getPropertyValue('--z'), fx: (x - r.left) / r.width, fy: (y - r.top) / r.height, w: c.width / r.width, i: [...b.children].indexOf(c), x, y }); })()").then(JSON.parse);
        const fingers = async (from, to) => {
          const { x, y } = await seen(), pts = (d) => [{ x: x - d, y, id: 0 }, { x: x + d, y, id: 1 }];
          await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
          for (let i = 1; i <= 8; i++) { await cmd("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + (to - from) * i / 8) }); await sleep(20); }
          await cmd("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(700);
          return seen();
        };
        const p0 = await seen(), p1 = await fingers(40, 100), p2 = await fingers(120, 80), p3 = await fingers(130, 30);
        const same = (a, b) => a.i === b.i && Math.abs(a.fx - b.fx) < 0.02 && Math.abs(a.fy - b.fy) < 0.02;
        if (p0.z !== 1 || Math.abs(p1.z - 2.5) > 0.05 || !same(p0, p1) || p1.w < 1 || Math.abs(p2.z - 2.5 * 80 / 120) > 0.05 || !same(p1, p2) || p3.z !== 1 || await js("document.querySelector('.preview .pdfpages').scrollLeft") !== 0) fail("zooming the preview with two fingers: " + JSON.stringify([p0, p1, p2, p3]));
        const wheel = async (deltaY) => { for (let i = 0; i < 4; i++) await cmd("Input.dispatchMouseEvent", { type: "mouseWheel", x: p0.x, y: p0.y, deltaX: 0, deltaY, modifiers: 2 }); await sleep(500); return seen(); };
        const w1 = await wheel(-50), w2 = await wheel(60);
        if (w1.z < 2 || !same(p3, w1) || w2.z !== 1) fail("zooming the preview with Ctrl and the wheel: " + JSON.stringify([p3, w1, w2]));
      }
      await js("App.layers.at(-1)(), true"); await sleep(300);
      // the exact size, also with pages of PDFs and the text read
      await js("App.pagesView.ocrPaint(), true"); await until("!!App.pdfReady() && !/≈/.test(document.querySelector('.pdfinfo').textContent)", 15000, "the exact size of the PDF");
      // the estimate before that is near: for all pages, and for scans alone
      const near = await js("(async () => { const o = App.Doc.pages.map((p) => p.out), r = []; for (const x of [o, o.filter((y) => y.kind !== 'pdf'), o.filter((y) => y.kind === 'pdf')]) r.push([Math.round(App.pdfGuess(x, true)), (await App.buildPdf(x)).size]); return r; })()");
      ok("estimated size / real size: " + near.map((x) => x.join(" / ")).join(", "));
      if (near.some(([a, b]) => Math.abs(a - b) > Math.max(1500, b * 0.15))) fail("the estimated size is far off: " + near.join(" | ")); // (tiny test files)
      const edge = await js("(() => { const i = document.querySelector('.pages .infotext.about .ico').getBoundingClientRect(), p = document.querySelector('.pages .pgbig').getBoundingClientRect(); return p.right - i.right; })()");
      if (Math.abs(edge) > 2) fail("the i does not end with the page: " + edge);
      // a file that is only looked at: its properties are in the bar
      await js("App.showPdf(__pdf(['Alpha', 'Beta']), 'Vertrag mit einem langen Namen 2027.pdf'), true"); await until("!!document.querySelector('.preview .aboutfile')", 5000, "properties button");
      await js("document.querySelector('.preview .aboutfile').click(), true"); await until("/2/.test((document.querySelector('.facts') || {}).textContent || '')", 5000, "properties of a file only looked at");
      await js("history.back(), true"); await until("!document.querySelector('.veil:not(.out)')", 3000, "properties closed");
      if (await js("(() => { const b = document.querySelector('.preview .topbar'); return b.scrollWidth <= b.clientWidth && document.querySelector('.preview .title').offsetWidth > 60; })()") !== true) fail("bar of the preview too narrow");
      if (SHOTS) { await sleep(500); await shot("test/pdf-only"); }
      await js("App.layers.at(-1)(), true"); await sleep(300);
      // every way back is one step: saved from the preview, the sheet's cross
      // (Back, Escape) leads to the preview, from there to the pages, then home
      const where = () => js("[!!document.querySelector('.veil:not(.out)'), !!document.querySelector('.preview:not(.gone)'), !!document.querySelector('.pages:not(.gone)'), App.Doc.pages.length].map(Number).join('') + '/' + ((history.state && history.state.layer) || 0)");
      const esc = () => cmd("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      const cross = () => js("document.querySelector('.veil:not(.out) .sheetx').click(), true"), goBack = () => js("history.back(), true");
      for (const [how, away] of [["cross", cross], ["Back", goBack], ["Escape", esc]]) {
        await js("App.previewPdf(), true"); await until("!!document.querySelector('.preview .btn:not(:disabled)')", 8000, "preview ready");
        await js("document.querySelector('.preview .row2 .btn').click(), true"); await until("!!document.querySelector('.donename')", 8000, "saved from the preview"); await sleep(400);
        const be = async (w) => { let x; for (let i = 0; i < 40 && (x = await where()) !== w; i++) await sleep(100); await sleep(150); return x; }; // (the browser takes its time)
        const a = await be("1114/3"); await away();
        const b = await be("0114/2"); await (how === "cross" ? js("document.querySelector('.preview .topbar .ibtn').click(), true") : away());
        const c = await be("0014/1");
        if (a !== "1114/3" || b !== "0114/2" || c !== "0014/1") fail("ways back (" + how + "): " + [a, b, c]);
      }
      { // "Done" from there ends everything, and Back does not bring it up again
        await js("window.__docs = { pages: App.Doc.pages.slice(), name: App.Doc.name, pdfName: App.Doc.pdfName }, App.previewPdf(), true"); await until("!!document.querySelector('.preview .btn:not(:disabled)')", 8000, "preview ready");
        await js("document.querySelector('.preview .row2 .btn').click(), true"); await until("!!document.querySelector('.donename')", 8000, "saved from the preview"); await sleep(300);
        await js("App.clearDoc = App.clearDoc, document.querySelector('.sheetbtns .btn.primary').click(), true"); await sleep(900);
        const end = await where(); if (end !== "0000/0") fail("Done from the preview: " + end);
        // the document again, as it was
        await js("App.openPdfs([__pdf(['Beta', 'Alpha', 'Gamma', 'Delta'])]), true"); await until("App.Doc.pages.length === 4 && !!document.querySelector('.pages:not(.bare):not(.gone) .thumb')", 8000, "opened again"); await sleep(800);
        { // the page of the editor grows into its place in the preview and goes back to it (not with reduced motion)
          const motion = (value) => cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value }] });
          await motion("no-preference"); await js("App.Doc.cur = 2, App.pagesView.paint(), true"); await until("document.querySelector('.pages .pgbig').naturalWidth > 500 && !document.querySelector('.pages .pgblank:not([hidden])')", 8000, "page to fly"); await sleep(400);
          const fly = JSON.parse(await js("(async () => { const R = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }, near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 3), src = R(document.querySelector('.pages .pgbig')); App.previewPdf(); const v = document.querySelector('.preview:not(.gone)'), el = v.querySelectorAll('.pdfpage')[2], a = el.getAnimations()[0]; if (!a) return JSON.stringify(['no flight', src, R(el)]); a.pause(); a.currentTime = 0; const start = near(R(el), src), pic = /blob:/.test(el.style.background); a.play(); await a.finished; const end = R(el); await new Promise((r) => setTimeout(r, 2500)); const c = v.querySelectorAll('.pdfpage')[2], drawn = c.tagName === 'CANVAS' && !c.style.background && near(R(c), end); App.layers.at(-1)(); const b = c.getAnimations()[0]; let back = null; if (b) { b.pause(); b.currentTime = 199.9; back = near(R(c), src); } return JSON.stringify([start, pic, drawn, back]); })()"));
          await sleep(500);
          // scrolled on in the preview: the editor goes on there, and that page goes back into its place
          const on = JSON.parse(await js("(async () => { App.previewPdf(); await new Promise((r) => setTimeout(r, 1800)); const v = document.querySelector('.preview:not(.gone)'), b = v.querySelector('.pdfpages'), c = b.querySelectorAll('.pdfpage')[1]; b.scrollTop = c.offsetTop - b.offsetTop - 12; await new Promise((r) => setTimeout(r, 300)); const tag = v.querySelector('.pagetag').textContent; App.layers.at(-1)(); const a = c.getAnimations()[0]; let at = null; if (a) { a.pause(); a.currentTime = 199.9; const r = c.getBoundingClientRect(); at = [r.left, r.top, r.width, r.height]; } const cur = App.Doc.cur; await new Promise((r) => setTimeout(r, 1500)); const q = document.querySelector('.pages .pgbig').getBoundingClientRect(); return JSON.stringify([tag, cur, !!at && at.every((x, i) => Math.abs(x - [q.left, q.top, q.width, q.height][i]) < 3), at]); })()"));
          await motion("reduce"); await sleep(200);
          if (on[0] !== (on[1] + 1) + " / 4" || on[1] !== 1 || on[2] !== true) fail("back from the preview at another page: " + JSON.stringify(on));
          if (fly.some((x) => x !== true)) fail("the page does not grow into the preview: " + JSON.stringify(fly));
        }
        { // the preview starts at the page shown, also once the real pages are there
          const seen = () => js("(() => { const b = document.querySelector('.preview .pdfpages'), t = b.getBoundingClientRect().top; const at = Math.round(b.querySelectorAll('.pdfpage')[2].getBoundingClientRect().top - t); return Math.abs(at - 12) < 4 || (at > 0 && b.scrollTop + b.clientHeight >= b.scrollHeight - 2) ? 2 : 'at ' + [at, b.scrollTop, b.clientHeight, b.scrollHeight].join('/'); })()");
          await js("App.Doc.cur = 2, App.pagesView.paint(), App.previewPdf(), true"); const p0 = await seen();
          await until("!!document.querySelector('.preview canvas.pdfpage')", 10000, "preview at a later page"); await sleep(300); const p1 = await seen();
          const tag = await js("(async () => { const b = document.querySelector('.preview .pdfpages'), g = document.querySelector('.pagetag'), out = []; for (const y of [0, b.scrollHeight]) { b.scrollTop = y; await new Promise((r) => setTimeout(r, 150)); const r = g.getBoundingClientRect(), q = b.getBoundingClientRect(); out.push(g.textContent + (g.classList.contains('on') && r.top >= q.top && r.bottom <= q.bottom && r.right <= innerWidth ? '' : '!') + document.querySelector('.preview').className.replace(/[^ou]*(under|over)?.*/, ' $1')); } return out.join('|'); })()");
          if (SHOTS) await shot("test/pdf-tag");
          { // the tag is pulled to the end and back up
            const spot = (y) => js("(() => { const b = document.querySelector('.preview .pdfpages'); b.scrollTop = " + y + "; return true; })()"), tagAt = () => js("(() => { const r = document.querySelector('.pagetag').getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()").then(JSON.parse), says = () => js("(() => { const b = document.querySelector('.preview .pdfpages'); return document.querySelector('.pagetag').textContent + (b.scrollTop < 1 ? ' top' : b.scrollHeight - b.clientHeight - b.scrollTop < 2 ? ' end' : ''); })()");
            await spot(1); await sleep(200); const [x, y] = await tagAt();
            await mouse("mousePressed", x, y); for (let i = 1; i <= 8; i++) { await mouse("mouseMoved", x, y + i * 90); await sleep(20); } const low = await says();
            for (let i = 7; i >= -1; i--) { await mouse("mouseMoved", x, y + i * 90); await sleep(20); } const high = await says(); await mouse("mouseReleased", x, y - 90, 0); await mouse("mouseMoved", 60, 300, 0); await sleep(100);
            if (low !== "4 / 4 end" || high !== "1 / 4 top") fail("the tag cannot be pulled: " + [low, high]);
          }
          { // left alone: the bars slide away, the page stays; a tap brings them back
            const st = () => js("(() => { const v = document.querySelector('.preview'), b = v.querySelector('.pdfpages'), g = (s) => v.querySelector(s).getBoundingClientRect(); return JSON.stringify([v.classList.contains('read'), Math.round(v.querySelectorAll('.pdfpage')[1].getBoundingClientRect().top), Math.round(b.scrollTop), g('.topbar').bottom > 1, g('.bottom').top < innerHeight - 1, b.getBoundingClientRect().height >= innerHeight - 1]); })()").then(JSON.parse);
            await js("document.querySelector('.preview .pdfpages').scrollTop = 200, true"); await sleep(200); const s0 = await st();
            await until("document.querySelector('.preview').classList.contains('read')", 7000, "bars away while reading"); await sleep(400); const s1 = await st();
            if (SHOTS) await shot("test/pdf-read");
            await js("document.querySelector('.preview .pdfpages').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), true"); await sleep(450); const s2 = await st();
            if (s0[0] || !s1[0] || s2[0] || s1[1] !== s0[1] || s2[1] !== s0[1] || s1[2] !== s0[2] || s2[2] !== s0[2] || s1[3] || s1[4] || !s1[5] || !s2[3] || !s2[4]) fail("reading without the bars: " + JSON.stringify([s0, s1, s2]));
          }
          if (!/^1 \/ 4 over\|4 \/ 4 under$/.test(tag)) fail("the tag with the page in the preview: " + tag);
          if (p0 !== 2 || p1 !== 2) fail("the preview does not start at the page shown: " + [p0, p1]);
          await js("App.layers.at(-1)(), App.Doc.cur = 0, App.pagesView.paint(), true"); await sleep(500);
        }
        await js("document.querySelectorAll('.pages .tools .tool')[2].click(), true"); await makes();
      }
      // thrown away, and back again with its PDF
      await js("App.discardDoc(), true"); await sleep(600);
      await js("[...document.querySelectorAll('.toast:not(.out) .toastbtn')].pop().click(), true");
      await until(N(4), 5000, "document with PDF pages back");
      if (!(await js("App.makePdf().then((r) => r.blob.size > 1000)"))) fail("PDF after taking it back");
      // several PDFs opened together are one; with a document open it is asked
      await js("App.layers.at(-1)(), true"); await sleep(400);
      await js("App.openPdfs([__pdf(['One', 'Two']), __pdf(['Three'])]), true");
      await until("document.querySelectorAll('.sheetbtns .btn').length === 2", 8000, "asked what to do with the open document");
      if (SHOTS) { await sleep(300); await shot("test/pdf-open"); }
      await js("document.querySelectorAll('.sheetbtns .btn')[1].click(), true");
      await until(N(3) + " && App.docName() === 'words'", 10000, "two PDFs in one");
      if (await js("App.makePdf().then((r) => __read(r.blob))") !== "One0,Two0,Three0") fail("two PDFs in one");
      // looked at only: closed, not kept as an unsaved document
      await js("App.clearDoc(), App.pagesView.close(), true"); await sleep(400);
      await js("App.openPdfs([__pdf(['Seen'], 'seen.pdf')]), true");
      await until(N(1), 8000, "PDF opened"); await sleep(300);
      await js("App.layers.at(-1)(), true"); await sleep(500);
      if (await js("App.Doc.pages.length + document.querySelectorAll('.resopen').length") !== 0) fail("a PDF only looked at stays open");
      if (await js("document.querySelectorAll('.pdflinks button').length") !== 1) fail("one PDF link on the start screen");
      ok("PDF pages beside scans in one editor, split and merged without making pictures: " + got);
    }
  }
  // the pictures of the PDF editor, with a made-up report of six pages
  if (SHOTS && part(6)) {
    await go(BASE);
    await js("(" + demoPdf + ")(" + JSON.stringify(LANG) + ")");
    await until("App.Doc.pages.length === 7 && App.Doc.pages.every((p) => p.view && p.thumb)", 30000, "pages of the example");
    await js("App.Doc.cur = 2, App.pagesView.paint(), true"); await sleep(1200); await shot("pdf");
    await js("document.querySelectorAll('.pages .tools .tool')[3].click(), true"); await until("!!document.querySelector('.cutrow')", 4000, "split sheet of the example");
    await until("[...document.querySelectorAll('.cutrow img')].every((x) => x.complete && x.naturalWidth)", 5000, "small pages"); await sleep(500); await shot("split");
    await js("history.back(), true"); await until("!document.querySelector('.veil')", 4000, "split sheet closed"); await sleep(400);
    await js("document.querySelector('.pages .pdflinks .linkbtn').click(), true"); await until("!!document.querySelector('.pdfpages .pdfpage:not(.blank)')", 15000, "preview of the example"); await sleep(1500);
    await js("document.querySelector('.pdfpages').scrollTop -= 230, true"); await sleep(1200); await shot("preview");
  }
  // 5b. for screen readers and the keyboard: every screen, light and dark
  if (part(4)) {
    const look = `(() => {
      const bad = [], say = (el, m) => bad.push(m + ": " + (el.className && el.className.baseVal === undefined ? el.tagName.toLowerCase() + "." + el.className : el.tagName.toLowerCase()) + " " + JSON.stringify((el.textContent || "").trim().slice(0, 30)));
      const top = [...document.querySelectorAll(".veil:not(.out), .screen:not(.gone)")].pop(), roots = [top, document.querySelector(".toasts")].filter(Boolean);
      const seen = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && !el.closest("[hidden]"); };
      const name = (el) => { const by = el.getAttribute("aria-labelledby"); return (el.getAttribute("aria-label") || (by && (document.getElementById(by) || {}).textContent) || [...(el.labels || [])].map((l) => l.textContent).join(" ") || [...el.childNodes].map(function txt(n) { return n.nodeType === 3 ? n.nodeValue : n.nodeType !== 1 || n.getAttribute("aria-hidden") === "true" ? "" : n.tagName === "IMG" ? n.alt : [...n.childNodes].map(txt).join(" "); }).join(" ") || el.title || "").trim(); };
      const rgb = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return c.startsWith("color(srgb") ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] == null ? 1 : m[3]] : [m[0], m[1], m[2], m[3] == null ? 1 : m[3]]; };
      const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
      const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
      if (document.documentElement.lang !== "${LANG}") bad.push("language of the page");
      for (const root of roots) {
        for (const el of root.querySelectorAll("button, a[href], input, select, textarea, [role=button], [role=slider], [role=radio], [tabindex]")) {
          if (!seen(el) || el.tabIndex < 0) continue;
          if (!name(el)) say(el, "no name");
          if (el.getAttribute("role") === "slider" && !el.hasAttribute("aria-valuenow")) say(el, "slider without a value");
          // what is written on it is part of its name
          const l = el.getAttribute("aria-label"), w = (el.innerText || "").trim();
          if (l && w.length > 3 && !/^\\d/.test(w) && !l.toLowerCase().includes(w.toLowerCase().split("\\n")[0])) say(el, "name without its text (" + l + ")");
        }
        for (const el of root.querySelectorAll("img")) if (!el.hasAttribute("alt")) say(el, "picture without alt");
        for (const el of root.querySelectorAll("[role=radio], [role=tab]")) if (!el.hasAttribute("aria-checked") && !el.hasAttribute("aria-selected")) say(el, "state missing");
        // contrast of text (WCAG AA); not on pictures, not on what is switched off
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n; (n = walk.nextNode());) {
          const el = n.parentElement;
          if (!n.nodeValue.trim() || !seen(el) || el.closest(":disabled, [aria-disabled=true], [aria-hidden=true], .out, svg, .pgmid button, .camera, .edstage, .promo")) continue;
          let bg = [0, 0, 0, 0], chain = [], alpha = 1, pic = false;
          for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); chain.push(rgb(s.backgroundColor)); alpha *= +s.opacity; if (s.backgroundImage !== "none") pic = true; if (rgb(s.backgroundColor)[3] === 1) break; }
          if (pic) continue;
          bg = [255, 255, 255, 1]; for (const c of chain.reverse()) bg = over(c, bg);
          const s = getComputedStyle(el), c = rgb(s.color), fg = over([c[0], c[1], c[2], c[3] * alpha], bg), [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x), k = (a + .05) / (b + .05);
          const px = parseFloat(s.fontSize), large = px >= 24 || (px >= 18.6 && +s.fontWeight >= 700);
          if (k < (large ? 3 : 4.5) - .02) say(el, "contrast " + k.toFixed(2));
        }
      }
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id), twice = ids.filter((x, i) => ids.indexOf(x) !== i);
      if (twice.length) bad.push("id twice: " + twice);
      if (top && top.getAttribute("role") === "dialog" && !top.getAttribute("aria-label")) say(top, "dialog without a name");
      // the focus is in what is on top; behind it nothing is reachable
      if (document.querySelectorAll(".screen:not(.gone)").length > 1 && !top.contains(document.activeElement)) bad.push("focus is not in the top screen: " + document.activeElement.className);
      const all = [...document.querySelectorAll(".screen:not(.gone)")]; if (all.slice(0, -1).some((x) => !x.inert)) bad.push("the screen behind is reachable");
      if (all.length && all.at(-1).inert) bad.push("the top screen is not reachable");
      return [...new Set(bad)].join("\\n    ");
    })()`;
    const faults = [];
    const check = async (what) => { if (SHOTS) { await sleep(300); await shot("test/ui-" + what.replace(/ /g, "-")); }
      await sleep(350);
      for (const v of ["light", "dark"]) {
        await js("document.documentElement.dataset.theme = '" + v + "', true"); await sleep(250);
        let bad = await js(look);
        if (bad) { await sleep(800); bad = await js(look); } // colours may still be changing
        if (bad) faults.push(what + " (" + v + ")\n    " + bad);
      }
      await js("delete document.documentElement.dataset.theme, true");
    };
    const back = async () => { await js("history.back(), true"); await sleep(450); };
    const key = async (k, code, mod = 0) => { for (const type of ["rawKeyDown", "keyUp"]) await cmd("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers: mod }); await sleep(250); };
    await fresh();
    await check("start");
    await js("document.querySelector('.home .topend .ibtn:last-child').click(), true"); await check("settings"); if (SHOTS) { await js("document.querySelector('.setrow.upload').scrollIntoView({ block: 'center' }), true"); await shot("test/set-upload"); await js("(() => { const b = document.querySelector('.sheetbody'); b.scrollTop = b.scrollHeight; return true; })()"); await shot("test/set-end"); } await back();
    await js("document.querySelector('.trust').click(), true"); await until("document.querySelectorAll('.sheet .featlist li').length === 11", 3000, "all features"); await check("features"); if (SHOTS) await shot("test/features"); await back();
    // the line of promises in one row; with a wide font two are fine
    const wide = await js("(() => { const g = document.createElement('canvas').getContext('2d'); g.font = '500 12px ' + getComputedStyle(document.documentElement).getPropertyValue('--font'); return g.measureText('Features: On device only No internet No account').width > 270; })()");
    for (const w of [320, 344, 375]) {
      await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: 700, deviceScaleFactor: 1.5, mobile: true }); await sleep(250);
      const r = JSON.parse(await js("(() => { const b = document.querySelector('.trust').getBoundingClientRect(), k = [...document.querySelectorAll('.trust b, .trust span')].map((x) => x.getBoundingClientRect()); return JSON.stringify([b.left, b.right, new Set(k.map((x) => Math.round(x.top))).size, k.at(-1).right]); })()"));
      if (r[0] < 0 || r[1] > w || (r[2] !== 1 && !wide) || r[2] > 2 || r[3] > w) faults.push("promises at " + w + " px: " + r);
      if (SHOTS) await shot("test/start-" + w);
    }
    await cmd("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1.5, mobile: true });
    await js("__t.add('#e00000', '#0000e0')"); await until("__t.n() === 2 && App.Making.n === 0", 30000, "two pages"); await sleep(500);
    await js("document.querySelectorAll('.toast').forEach((x) => x.remove()), true");
    await check("pages");
    { // two fingers: from the editor into the large view, zooming on the way; there larger, smaller, and back to the whole page
      const st = () => js("(() => { const b = document.querySelector('.pages .pgbig'), m = document.querySelector('.pages .pgmid').getBoundingClientRect(), r = b.getBoundingClientRect(), x = m.left + m.width / 2 + 30, y = m.top + m.height / 2 - 40, s = /scale\\(([\\d.]+)\\)/.exec(b.style.transform); return JSON.stringify({ full: !!document.querySelector('.pages.focus'), s: s ? +s[1] : 1, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height, x, y, cur: App.Doc.cur, rot: App.Doc.pages[0].rot }); })()").then(JSON.parse);
      const two = async (from, to) => {
        const { x, y } = await st(), pts = (d) => [{ x: x - d, y, id: 0 }, { x: x + d, y, id: 1 }];
        await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
        for (let i = 1; i <= 8; i++) { await cmd("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + (to - from) * i / 8) }); await sleep(25); }
        await cmd("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(600);
        return st();
      };
      const a = await st(), small = await two(100, 60), open = await two(40, 110), more = await two(50, 80), less = await two(80, 60), whole = await two(130, 20);
      const near = (p, q) => Math.abs(p.fx - q.fx) < 0.03 && Math.abs(p.fy - q.fy) < 0.03;
      if (a.full || small.full || !open.full || open.s < 1.5 || !(more.s > open.s * 1.3) || !near(open, more) || !(less.s < more.s) || !near(more, less) || !whole.full || whole.s !== 1 || whole.cur !== a.cur || whole.rot !== a.rot) faults.push("two fingers on the page: " + JSON.stringify([a, small, open, more, less, whole]));
      await js("history.back(), true"); await until("!document.querySelector('.pages.focus')", 3000, "back in the editor"); await sleep(300);
    }
    // the keyboard alone: from page to page in the strip, the focus stays there
    await js("document.querySelectorAll('.pages .thumb')[0].focus(), true"); await key("Enter", 13);
    await js("document.activeElement.click(), true"); await sleep(200);
    if (await js("[...document.querySelectorAll('.pages .strip > *')].indexOf(document.activeElement)") !== 0) faults.push("the focus leaves the strip of pages");
    await key("ArrowRight", 39); await sleep(400);
    if (!/2 \/ 2/.test(await js("document.querySelector('.pgcount[role=status]').textContent"))) faults.push("a new page is not read out");
    // Tab goes round within the screen
    for (let i = 0; i < 40; i++) { await cmd("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }); if (await js("!!document.activeElement.closest('.home')")) { faults.push("Tab reaches the start screen behind the pages"); break; } }
    await js("document.querySelector('.pages .addbtn').click(), true"); await sleep(200);
    if (!(await js("!!document.activeElement.closest('.addmenu')"))) faults.push("the focus is not in the add menu");
    await check("add menu"); await back();
    if (!(await js("document.activeElement.classList.contains('addbtn')"))) faults.push("the focus does not return to the add button");
    await js("document.querySelector('.pages .pgzoom').click(), true"); await check("full screen");
    { // sending as JSON: {images} is offered, and in the standard template, only with the photos switched on
      await js("(() => { window.__edit = Upload.edit({ h: App.h, t: App.t, modal: App.modal, icon: App.icon }); return true; })()"); await until("!!document.querySelector('.upsheet')", 3000, "upload settings");
      const pick = (w) => js("(() => { const b = [...document.querySelectorAll('.upsheet .seg button')].find((x) => x.textContent === '" + w + "'); b.click(); return true; })()");
      await pick("HTTP"); await pick("JSON"); await sleep(200);
      const st = () => js("(() => { const v = document.querySelector('.upsheet .tpl').value, c = [...document.querySelectorAll('.upsheet .chip')].filter((b) => b.offsetWidth && [App.t('upTokImages')].includes(b.textContent)).length, n = [...document.querySelectorAll('.upsheet .msg')].some((x) => x.offsetWidth && x.textContent === App.t('upNoImages')); try { JSON.parse(v); } catch { return 'bad JSON'; } return [v.includes('{images}'), !!c, n].map(Number).join(''); })()");
      const flip = async () => { await js("(() => { [...document.querySelectorAll('.upsheet .switch')].find((x) => x.offsetWidth).click(); return true; })()"); await sleep(100); return st(); };
      const own = (v) => js("(() => { const x = document.querySelector('.upsheet .tpl'); x.value = '" + v + "'; x.dispatchEvent(new Event('input')); return true; })()");
      const r = [await st(), await flip(), await flip()]; await flip();
      if (SHOTS) { await js("document.querySelector('.upsheet .tpl').scrollIntoView({ block: 'center' }), true"); await shot("test/ui-json"); }
      await own('{"a": "{content}"}'); r.push(await st()); r.push(await flip());
      if (r.join() !== "000,110,000,011,000") fail("photos in the JSON template: " + r.join());
      await js("history.back(), true"); await sleep(500);
    }
    { // from page to page with the arrows; at an end one of them rests
      const at = () => js("document.querySelector('.pgcount').textContent.match(/\\d+/)[0] + [...document.querySelectorAll('.pgprev, .pgnext')].map((b) => (b.getAttribute('aria-disabled') === 'true' ? '-' : '+')).join('')");
      const go = async (k) => { await js("document.querySelector('.pg" + k + "').click(), true"); await sleep(500); return at(); };
      await js("App.Doc.cur = 0, App.pagesView.paint(), true"); const seen = [await at(), await go("next"), await go("next"), await go("prev"), await go("prev")].join(" ");
      if (seen !== "1-+ 2+- 2+- 1-+ 1-+") faults.push("arrows in full screen: " + seen);
    }
    await back();
    await js("document.querySelectorAll('.pages .tools .tool')[3].click(), true"); await check("split"); await back();
    await js("document.querySelector('.pages .titlebtn').click(), true"); await check("file name"); await back();
    await js("__t.tool(0), true"); await until("!!document.querySelector('.editor')", 8000, "corner editor"); await check("corners");
    const middle = (what) => js("(() => { const e = document.querySelector('" + what + " .topbar .edhint'), g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect(); return Math.round((r.left + r.right) / 2 - innerWidth / 2); })()");
    // all words of that bar are there in full, also on small phones and with several photos
    const words = await js("(() => { const e = document.querySelector('.editor .edhint'), bar = document.querySelector('.editor .topbar'), was = [e.textContent, bar.style.width], bad = []; for (const w of [360, 375]) for (const n of ['', App.t('photoOf', { i: 10, c: 12 }) + ' · ']) for (const k of ['cornersHint', 'pageFound', 'pageNotFound']) { bar.style.width = w + 'px'; e.classList.toggle('long', !!n); e.textContent = n + App.t(k); if (e.scrollHeight > e.clientHeight + 1 || bar.offsetHeight > " + (wide ? 66 : 57) + ") bad.push([w, k, n, e.scrollHeight, e.clientHeight, bar.offsetHeight].join(' ')); } e.classList.remove('long'); e.textContent = was[0]; bar.style.width = was[1]; return bad.join(' | '); })()");
    // (narrower than 360 the screen itself must be: the rules look at it)
    if (words) faults.push("words above the corners cut off: " + words);
    if (Math.abs(await middle(".editor")) > 2) faults.push("the words above the corners are not in the middle: " + await middle(".editor"));
    await back();
    await js("localStorage.setItem('scandoc.camExplained', 'true'), App.camera(), true"); await until("!!document.querySelector('.camera')", 5000, "camera"); await sleep(600);
    if (Math.abs(await middle(".camera")) > 2) faults.push("the words above the camera are not in the middle: " + await middle(".camera"));
    if (SHOTS) await shot("test/ui-camera");
    await back();
    await js("document.querySelectorAll('.toast').forEach((x) => x.remove()), App.toast('Praktisch? Teile ScanDoc mit Freunden', '', 9000, { label: 'Teilen', run: () => {} }), true"); await sleep(400);
    const apart = await js("(() => { const a = document.querySelector('.toastbtn').getBoundingClientRect(), b = document.querySelector('.toastx').getBoundingClientRect(); return b.left - a.right; })()");
    if (apart < 6) faults.push("the two buttons of a note are too close: " + apart);
    if (SHOTS) await shot("test/ui-toast", true);
    await js("document.querySelectorAll('.toast').forEach((x) => x.remove()), true");
    await js("App.savePdf(), true"); await until("!!document.querySelector('.donename')", 15000, "saved"); await check("saved");
    await js("document.querySelector('.veil:not(.out) .sheetx').click(), true"); await sleep(450); // back to the document
    await js("App.previewPdf(), true"); await until("!!document.querySelector('.screen.preview')", 15000, "preview"); await check("preview"); await back();
    if (!(await js("!!document.activeElement.closest('.pages')"))) faults.push("the focus does not return from the preview: " + await js("document.activeElement.tagName + '.' + document.activeElement.className + ' ' + [...document.querySelectorAll('.screen, .veil')].map((x) => x.className + (x.inert ? '!' : '')).join(' | ')"));
    if (faults.length) fail("accessibility:\n  " + faults.join("\n  "));
    ok("names, contrast, focus and keyboard on every screen, light and dark");
  }
  { // not inside another page
    const inside = await js("(async () => { const f = document.createElement('iframe'); f.src = '" + BASE + "'; f.style.display = 'none'; document.body.append(f); await new Promise((r) => setTimeout(r, 2000)); let n = 0; try { n = f.contentDocument.querySelectorAll('.home').length; } catch { /* blocked */ } f.remove(); return n; })()");
    if (inside) fail("the app runs inside a frame");
    ok("does not run inside a frame");
  }

  // 6. nothing but our own origin (blob: and data: stay on the device)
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
