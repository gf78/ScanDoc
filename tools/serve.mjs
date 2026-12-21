// A small static server for local testing, with the headers from _headers.
//   node tools/serve.mjs [port]         → http://127.0.0.1:8080/
//   node tools/serve.mjs 8443 --lan     → https://<this computer>:8443/ for a
//     phone on the same network (camera, offline and install need HTTPS);
//     certificate in .cert/ (self-signed: the phone asks once to trust it)
// Only for development; serves this folder, nothing else.
import { createServer } from "node:http";
import { createServer as createSecure } from "node:https";
import { readFileSync, statSync, createReadStream } from "node:fs";
import { join, normalize, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const web = join(root, "public"); // what goes on the web server
const port = +(process.argv.find((a) => /^\d+$/.test(a)) || 8080);
const lan = process.argv.includes("--lan");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".gz": "application/gzip",
  ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".wasm": "application/wasm" };

// _headers: "path pattern" lines, then indented "Name: value" lines
const rules = [];
for (const line of readFileSync(join(web, "_headers"), "utf8").split("\n")) {
  if (!line.trim() || line.trim().startsWith("#")) continue;
  if (!/^\s/.test(line)) rules.push({ pat: line.trim(), headers: [] });
  else if (rules.length) { const i = line.indexOf(":"); rules[rules.length - 1].headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]); }
}
const matches = (pat, path) => (pat.endsWith("*") ? path.startsWith(pat.slice(0, -1)) : path === pat);

const handler = (req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
  const headers = {};
  for (const r of rules) if (matches(r.pat, path)) for (const [k, v] of r.headers) headers[k] = v;
  let file = normalize(join(web, path === "/" ? "index.html" : path));
  if (!file.startsWith(web + sep) || /[\\/]\.(?!well-known[\\/])/.test(file.slice(web.length))) { res.writeHead(404).end(); return; } // no dot files (but .well-known), nothing outside
  let st;
  try { st = statSync(file); } catch { st = null; }
  if (!st || !st.isFile()) { res.writeHead(404, headers).end("not found"); return; }
  headers["Content-Type"] = TYPES[extname(file)] || "application/octet-stream";
  headers["Content-Length"] = st.size;
  if (req.method === "HEAD") { res.writeHead(200, headers).end(); return; }
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
};
if (lan) {
  const tls = { key: readFileSync(join(root, ".cert", "key.pem")), cert: readFileSync(join(root, ".cert", "cert.pem")) };
  createSecure(tls, handler).listen(port, "0.0.0.0", () => console.log("ScanDoc on https://<this computer's address>:" + port + "/ (LAN)"));
} else createServer(handler).listen(port, "127.0.0.1", () => console.log("ScanDoc on http://127.0.0.1:" + port + "/"));
