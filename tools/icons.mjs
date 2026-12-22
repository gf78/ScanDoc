// Draws the app icons (PNG, SVG) without any library: a white page with
// blue scanner corner marks on light grey and the blue "PDF" tag (as on the
// start screen). The letters are strokes, not a font: the same everywhere.
// node tools/icons.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(fileURLToPath(import.meta.url), "..", "..", "public", "icons");
const BG_T = [243, 245, 248], BG_B = [228, 232, 238], WHITE = [255, 255, 255], LINE = [196, 202, 212], MARK = [37, 99, 235], SHADOW = [15, 23, 42];

// the picture in a 100 × 100 box; shapes: rounded rect, capsule (line with round ends)
const inRRect = (x, y, r) => {
  const dx = Math.max(r.x + r.r - x, 0, x - (r.x + r.w - r.r)), dy = Math.max(r.y + r.r - y, 0, y - (r.y + r.h - r.r));
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && dx * dx + dy * dy <= r.r * r.r;
};
const inCaps = (x, y, c) => {
  const vx = c.x2 - c.x1, vy = c.y2 - c.y1, t = Math.max(0, Math.min(1, ((x - c.x1) * vx + (y - c.y1) * vy) / (vx * vx + vy * vy)));
  const px = c.x1 + vx * t - x, py = c.y1 + vy * t - y;
  return px * px + py * py <= c.w * c.w / 4;
};
const PAGE = { x: 30, y: 19, w: 40, h: 56.5, r: 3 };
const LINES = [[37, 32, 63], [37, 40, 63], [37, 48, 57], [37, 56, 63], [37, 64, 52]].map(([x1, y, x2]) => ({ x1, y1: y, x2, y2: y, w: 3.4 }));
// the PDF tag over the foot of the page (the last line makes room for it)
const TAG = { x: 38.5, y: 61, w: 23, h: 9.6, r: 4.8 };
const TY0 = 63.4, TY1 = 67.8, TYM = 65.7, TW = 1.3;
const seg = (pts) => pts.slice(1).map((q, i) => ({ x1: pts[i][0], y1: pts[i][1], x2: q[0], y2: q[1], w: TW }));
const GLYPHS = [
  ...seg([[43.2, TY1], [43.2, TY0], [45.6, TY0], [46.7, TY0 + 1], [46.7, TYM - 1], [45.6, TYM], [43.2, TYM]]), // P
  ...seg([[48.6, TY0], [48.6, TY1], [50.4, TY1], [52, TY1 - 1.4], [52, TY0 + 1.4], [50.4, TY0], [48.6, TY0]]), // D
  ...seg([[57, TY0], [54, TY0], [54, TY1]]), ...seg([[54, TYM], [56.4, TYM]]), // F
];
const M = 5.5, L = 9, MW = 4.4; // corner marks: offset from the page, arm length, width
const marks = [];
for (const [cx, cy, sx, sy] of [[PAGE.x - M, PAGE.y - M, 1, 1], [PAGE.x + PAGE.w + M, PAGE.y - M, -1, 1], [PAGE.x - M, PAGE.y + PAGE.h + M, 1, -1], [PAGE.x + PAGE.w + M, PAGE.y + PAGE.h + M, -1, -1]]) {
  marks.push({ x1: cx, y1: cy, x2: cx + sx * L, y2: cy, w: MW }, { x1: cx, y1: cy, x2: cx, y2: cy + sy * L, w: MW });
}

// colour at (x, y) in the 100 box; badge: "bw" or "color" for the shortcut
// icons (they show their lines in colour: no tag there)
function paint(x, y, { round, scale, badge }) {
  const tag = !badge;
  const bg = round ? inRRect(x, y, { x: 0, y: 0, w: 100, h: 100, r: 22 }) : x >= 0 && y >= 0 && x <= 100 && y <= 100;
  if (!bg) return null;
  const k = y / 100;
  let c = BG_T.map((v, i) => v + (BG_B[i] - v) * k);
  const u = 50 + (x - 50) / scale, v = 50 + (y - 50) / scale; // the content, scaled about the middle
  // a soft shadow under the page
  const dx = Math.max(PAGE.x - u, 0, u - (PAGE.x + PAGE.w)), dy = Math.max(PAGE.y + 2 - v, 0, v - (PAGE.y + PAGE.h + 2));
  const d = Math.hypot(dx, dy);
  if (d < 6) c = c.map((x, i) => x + (SHADOW[i] - x) * 0.13 * (1 - d / 6) ** 2);
  if (marks.some((m) => inCaps(u, v, m))) c = MARK;
  if (inRRect(u, v, PAGE)) {
    c = WHITE;
    const lines = tag ? LINES.slice(0, -1) : LINES;
    if (lines.some((l) => inCaps(u, v, l))) c = badge === "color" ? [[37, 99, 235], [22, 163, 74], [234, 88, 12], [219, 39, 119], [37, 99, 235]][LINES.findIndex((l) => inCaps(u, v, l))] : badge === "bw" ? [17, 24, 39] : LINE;
  }
  if (tag && inRRect(u, v, TAG)) c = GLYPHS.some((g) => inCaps(u, v, g)) ? WHITE : MARK;
  return c;
}
function png(size, opt) {
  const SS = 4, row = size * 4 + 1, raw = Buffer.alloc(row * size);
  for (let py = 0; py < size; py++) {
    raw[py * row] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = paint((px + (sx + 0.5) / SS) / size * 100, (py + (sy + 0.5) / SS) / size * 100, opt);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      const o = py * row + 1 + px * 4;
      raw[o] = a ? Math.round(r / a) : 0; raw[o + 1] = a ? Math.round(g / a) : 0; raw[o + 2] = a ? Math.round(b / a) : 0; raw[o + 3] = Math.round(a / (SS * SS) * 255);
    }
  }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (buf) => { let c = -1; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const files = [
  ["icon-192.png", 192, { round: true, scale: 1 }],
  ["icon-512.png", 512, { round: true, scale: 1 }],
  ["maskable-512.png", 512, { round: false, scale: 0.8 }], // content inside the 80 % safe zone
  ["apple-touch-icon.png", 180, { round: false, scale: 0.92 }], // iOS rounds it itself
  ["favicon-32.png", 32, { round: true, scale: 1.08 }],
  ["sc-bw-96.png", 96, { round: true, scale: 1, badge: "bw" }],
  ["sc-bw-192.png", 192, { round: true, scale: 1, badge: "bw" }],
  ["sc-color-96.png", 96, { round: true, scale: 1, badge: "color" }],
  ["sc-color-192.png", 192, { round: true, scale: 1, badge: "color" }],
];
for (const [name, size, opt] of files) writeFileSync(join(out, name), png(size, opt));

const cap = (c, col) => `<path d="M${c.x1} ${c.y1}L${c.x2} ${c.y2}" stroke="${col}" stroke-width="${c.w}" stroke-linecap="round"/>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3f5f8"/><stop offset="1" stop-color="#e4e8ee"/></linearGradient></defs>` +
  `<rect width="100" height="100" rx="22" fill="url(#g)"/><rect x="${PAGE.x - 1}" y="${PAGE.y + 1}" width="${PAGE.w + 2}" height="${PAGE.h + 2}" rx="${PAGE.r + 1}" fill="#0f172a" opacity=".07"/>${marks.map((m) => cap(m, "#2563eb")).join("")}` +
  `<rect x="${PAGE.x}" y="${PAGE.y}" width="${PAGE.w}" height="${PAGE.h}" rx="${PAGE.r}" fill="#fff"/>${LINES.slice(0, -1).map((l) => cap(l, "#c4cad4")).join("")}` +
  `<rect x="${TAG.x}" y="${TAG.y}" width="${TAG.w}" height="${TAG.h}" rx="${TAG.r}" fill="#2563eb"/>${GLYPHS.map((g) => cap(g, "#fff")).join("")}</svg>\n`;
writeFileSync(join(out, "icon.svg"), svg);
console.log("icons written: " + files.length + " PNG + icon.svg");
