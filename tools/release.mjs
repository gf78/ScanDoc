// One command before a deploy: hashes (SRI + service worker list), the full
// end-to-end test on a private server, fresh screenshots (install dialog,
// desktop strip, link preview og.png), and a last check that every hash is current.
//   node tools/release.mjs
import { spawn, execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const node = (script, ...args) => execFileSync(process.execPath, [join(root, "tools", script), ...args], { stdio: "inherit", cwd: root });
const port = 8000 + Math.floor(Math.random() * 900) + 100;

node("icons.mjs"); // every picture the app ships is made by a script
node("hash.mjs");
const server = spawn(process.execPath, [join(root, "tools", "serve.mjs"), String(port)], { cwd: root, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
try {
  // English first (the default), then German: both sets of screenshots
  node("check.mjs", "http://127.0.0.1:" + port + "/", "--shots", "--lang=en");
  node("check.mjs", "http://127.0.0.1:" + port + "/", "--shots", "--lang=de");
  node("og.mjs"); // link preview from the fresh English screenshot
  node("hash.mjs");
  node("hash.mjs", "--check");
  console.log("Release ready: review public/screenshots/, then commit and deploy public/.");
} catch {
  console.error("Release stopped: fix the failure above.");
  process.exitCode = 1;
} finally {
  server.kill();
}
