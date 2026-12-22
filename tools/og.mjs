// The link preview picture (public/og.png, 1200 × 630): headline and the
// English pages screenshot in a phone frame, drawn by headless Chrome.
//   node tools/og.mjs   (release.mjs runs it after fresh screenshots)
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const web = join(root, "public");
const CHROME = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!CHROME) throw new Error("Chrome not found (set CHROME)");
const url = (p) => pathToFileURL(join(web, p)).href;

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1200px;height:630px;overflow:hidden;font-family:"Segoe UI",system-ui,sans-serif;background:linear-gradient(135deg,#eef3ff 0%,#f6f7f9 55%,#e8eefc 100%);color:#0f172a}
.wrap{display:flex;align-items:center;height:100%;padding:0 80px;gap:60px;box-sizing:border-box}
.txt{flex:1}
.brand{display:flex;align-items:center;gap:14px;font-weight:800;font-size:34px}
.brand img{width:56px;height:56px}
h1{font-size:62px;line-height:1.08;letter-spacing:-.03em;margin:30px 0 22px}
p{font-size:26px;color:#5b6474;margin:0 0 30px;line-height:1.4}
.chips{display:flex;gap:12px;flex-wrap:wrap}.chips span{background:#fff;border:1px solid #dbe3f0;border-radius:99px;padding:9px 18px;font-size:20px;font-weight:600;color:#2563eb}
.phone{width:262px;height:566px;padding:8px;border-radius:44px;background:linear-gradient(145deg,#1e293b,#0b1220);box-shadow:0 30px 60px -20px rgba(15,23,42,.5),inset 0 0 0 1px #475569;flex:none}
.phone img{width:100%;height:100%;border-radius:36px;object-fit:cover;object-position:top}
</style></head><body><div class="wrap"><div class="txt">
<div class="brand"><img src="${url("icons/icon.svg")}">ScanDoc</div>
<h1>Scan documents to PDF.<br>Privately.</h1>
<p>Free scanner app in the browser – searchable PDFs with OCR. Nothing leaves your phone.</p>
<div class="chips"><span>Offline</span><span>No account</span><span>No tracking</span><span>Free</span></div>
</div><div class="phone"><img src="${url("screenshots/pages.png")}"></div></div></body></html>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prof = mkdtempSync(join(tmpdir(), "scandoc-og-")), page = join(prof, "og.html");
writeFileSync(page, html);
const port = 9800 + Math.floor(Math.random() * 100);
const chrome = spawn(CHROME, ["--headless=new", "--allow-file-access-from-files", "--remote-debugging-port=" + port, "--user-data-dir=" + join(prof, "p"), "--no-first-run", "about:blank"], { stdio: "ignore" });
let ws;
try {
  let tabs;
  for (let i = 0; i < 40 && !tabs; i++) { await sleep(250); try { tabs = await (await fetch("http://127.0.0.1:" + port + "/json")).json(); } catch { /* starting */ } }
  ws = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const wait = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (wait[d.id]) { wait[d.id](d); delete wait[d.id]; } };
  const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; wait[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await cmd("Emulation.setDeviceMetricsOverride", { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  await cmd("Page.enable");
  await cmd("Page.navigate", { url: pathToFileURL(page).href });
  await sleep(1500);
  const r = await cmd("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(web, "og.png"), Buffer.from(r.result.data, "base64"));
  console.log("og.png written");
} finally {
  try { ws && ws.close(); } catch { /* */ }
  chrome.kill();
  setTimeout(() => { try { rmSync(prof, { recursive: true, force: true }); } catch { /* */ } }, 500);
}
