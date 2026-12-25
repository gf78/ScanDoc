// find.js – words on pages: where they stand, for the search of the pages
// screen. Scanned pages: the words of ocr.js; pages of PDFs: the pieces of
// text of pdf.js (pdfedit.js keeps them in p.pdfSpots).
(function () {
  "use strict";

  const App = window.App;
  // A piece of text: { t, x, y, ux, uy, vx, vy, font }: the corner where it
  // begins, along its line (u) and across it (v), as parts of the page's
  // width and height (0 … 1), before any turn made here
  function pieces(p) {
    if (p.pdf) return p.pdfSpots || [];
    const o = App.S.ocr && p.out && p.out.ocr, W = o && (o.w || p.out.w), H = o && (o.h || p.out.h);
    return ((o && o.lines) || []).flatMap((l) => l.words.map((w) => ({ t: w.t + " ", x: w.x / W, y: w.y / H, ux: w.w / W, uy: 0, vx: 0, vy: w.h / H })));
  }
  // quarter turns clockwise since the text was read
  const turnOf = (p) => { const o = p.out && p.out.ocr; return p.pdf ? p.rot || 0 : o && o.rot != null ? ((p.out.rot || 0) - o.rot + 4) % 4 : 0; };

  // capitals, accents and ligatures do not matter: "buro" finds "Büro"
  const plain = (ch) => ch.normalize("NFKD").replace(/[\u0300-\u036f\u00ad]/g, "").toLowerCase().replace(/ß/g, "ss");
  const wanted = (q) => plain(q).replace(/\s+/g, " ").trim();
  // The page's text in one string (one space between words, also from line
  // to line), and for every character its piece and place there. Made once
  const known = new WeakMap();
  function index(p) {
    const key = p.pdf ? p.pdfSpots : App.S.ocr && p.out && p.out.ocr;
    if (!key) return null;
    if (known.has(key)) return known.get(key);
    const list = pieces(p), at = [];
    let s = "";
    list.forEach((pc, k) => {
      let i = 0;
      for (const ch of pc.t) {
        for (const c of plain(ch)) {
          const gap = /\s/.test(c);
          if (gap && (!s || s.endsWith(" "))) continue;
          s += gap ? " " : c;
          for (let n = 0; n < c.length; n++) at.push([k, i, i + ch.length]);
        }
        i += ch.length;
      }
    });
    const made = { s, at, list };
    known.set(key, made);
    return made;
  }

  // how far into a piece its first n characters reach (0 … 1): letters are not equally wide
  let pen = null;
  function reach(pc, n) {
    const t = pc.t.trimEnd();
    if (n <= 0) return 0;
    if (n >= t.length) return 1;
    pen = pen || document.createElement("canvas").getContext("2d");
    pen.font = "40px " + (pc.font || "sans-serif");
    return pen.measureText(t.slice(0, n)).width / (pen.measureText(t).width || 1);
  }
  // the places of q (as wanted() gives it) on a page: a list of finds, each
  // a list of boxes { x, y, w, h } on the page as it is shown now
  function find(p, q) {
    const ix = q ? index(p) : null, finds = [];
    if (!ix) return finds;
    const turn = turnOf(p);
    for (let i = ix.s.indexOf(q); i >= 0; i = ix.s.indexOf(q, i + q.length)) {
      const parts = new Map();
      for (const [k, a, b] of ix.at.slice(i, i + q.length)) { const x = parts.get(k); if (x) x[1] = b; else parts.set(k, [a, b]); }
      const boxes = [];
      for (const [k, [a, b]] of parts) {
        const pc = ix.list[k];
        if (!pc.t.slice(a, b).trim()) continue;
        const f = reach(pc, a), g = reach(pc, b);
        let c = [[pc.x + pc.ux * f, pc.y + pc.uy * f], [pc.x + pc.ux * g + pc.vx, pc.y + pc.uy * g + pc.vy]];
        for (let n = 0; n < turn; n++) c = c.map(([x, y]) => [1 - y, x]);
        const [[x0, y0], [x1, y1]] = c;
        boxes.push({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
      }
      if (boxes.length) finds.push(boxes);
    }
    return finds;
  }
  // its text is still being read
  const unread = (p) => (p.pdf ? p.pdfText == null : App.S.ocr && !!p.out && !p.out.ocr && !p.out.ocrFailed);

  Object.assign(App, { find, wanted, unread });
})();
