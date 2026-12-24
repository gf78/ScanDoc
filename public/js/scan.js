// scan.js – the scanner's image work, in plain JS without libraries:
//   detect   finds the page in a photo (its four corners)
//   render   straightens the page to A4 (300, 200 or 150 dpi) and cleans
//            it up: white balance and shadows from the paper's colour,
//            sharper text, black and white with a local threshold
//   pdf      writes the pages as a PDF/A-2b (sRGB output intent, XMP)
//   page     all of render for one photo, with its small pictures: runs in
//            scan-worker.js, so the app stays responsive while it works
// Runs in the page and in a worker (no window, no document there).
// The page's text (OCR) comes from ocr.js (Tesseract in the browser): pdf()
// writes it as an invisible text layer per page (see textLayer below).
(function () {
  "use strict";

  const canvas = (w, h) => {
    if (typeof document === "undefined") return new OffscreenCanvas(w, h);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  };

  const toBlob = (c, type, quality) => (c.convertToBlob ? c.convertToBlob({ type, quality })
    : new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("no picture"))), type, quality)));

  // ------------------------------------------------------------------ detect
  // Two ways to find the page, the better one wins:
  //  - the largest bright, grey area (paper on a darker desk): a threshold
  //    (Otsu) on a "paper" value, the largest connected area, the
  //    quadrilateral of largest area on its hull, each side refitted;
  //  - straight edges (works on a light desk too): gradients, a Hough
  //    transform, four of the strongest lines that make a quadrilateral.
  // Each candidate, and each with one corner rebuilt from the other three
  // (a corner that ran off into a bright object), is scored by how much of
  // its outline runs along real edges of the photo. Too little: null (no
  // clear page; the editor then offers an A4 frame to place by hand).
  // src: an image, canvas, bitmap or video; w, h its size.
  function detect(src, w, h, opts = {}) {
    const max = opts.size || 360;
    const k = Math.min(1, max / Math.max(w, h));
    const W = Math.max(16, Math.round(w * k)), H = Math.max(16, Math.round(h * k));
    const c = canvas(W, H), g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(src, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    const n = W * H, v = new Float32Array(n), L = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = d[p], gg = d[p + 1], b = d[p + 2];
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      L[i] = 0.299 * r + 0.587 * gg + 0.114 * b;
      v[i] = L[i] - 0.7 * (mx - mn);
    }
    boxBlur(v, W, H, 2); boxBlur(v, W, H, 2);
    boxBlur(L, W, H, 1); boxBlur(L, W, H, 1);
    const ed = edges(L, W, H);
    const cands = [];
    const mq = maskQuad(v, W, H);
    if (mq) cands.push(mq);
    const hq = houghQuads(ed, W, H);
    for (const q of hq) cands.push(q);
    let best = null;
    const dbg = opts.debug ? { mask: mq, hough: cands.length - (mq ? 1 : 0), info: hq.info, why: {}, top: [] } : null;
    const no = (k) => { if (dbg) dbg.why[k] = (dbg.why[k] || 0) + 1; };
    const tryQ = (q) => {
      q = order(q);
      if (!convex(q) || polyArea(q) < n * 0.08) return no("small");
      // within the photo (a little outside is clamped)
      if (q.some(([x, y]) => x < -W * 0.04 || y < -H * 0.04 || x > W * 1.04 || y > H * 1.04)) return no("outside");
      if (!pageShape(q)) return no("shape");
      if (!brighterInside(q, L, W, H)) return no("step");
      const s = support(q, ed);
      if (dbg) { dbg.top.push({ q: q.map((p) => p.map((x) => Math.round(x / k))), s }); dbg.top.sort((a, b) => b.s.mean - a.s.mean); dbg.top.length = Math.min(dbg.top.length, 5); }
      const a4 = a4ness(q);
      // a page's side in a shadow or on a light table can be faint: let
      // one side be weak if the shape is that of a page
      if (s.min < (a4 > 0.9 ? 0.12 : 0.3)) { no("support"); return s; }
      const score = s.mean * Math.sqrt(polyArea(q) / n) * a4;
      if (!best || score > best.score) best = { q, score, s };
      return s;
    };
    // three good sides: the fourth placed as on an A4 page (portrait or
    // landscape), along the two sides next to the base side
    const complete = (q, s) => {
      for (let b = 0; b < 4; b++) {
        const j = (b + 2) % 4;
        if ([0, 1, 2, 3].some((x) => x !== j && s.side[x] < 0.6)) continue;
        const p0 = q[b], p1 = q[(b + 1) % 4], p2 = q[(b + 2) % 4], p3 = q[(b + 3) % 4];
        const base = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const u = (a, c) => { const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [(c[0] - a[0]) / l, (c[1] - a[1]) / l]; };
        const u2 = u(p1, p2), u3 = u(p0, p3);
        const PR = PAPER[1] / PAPER[0];
        for (const L of [base * PR, base / PR]) {
          const t = q.map((p) => p.slice());
          t[(b + 2) % 4] = [p1[0] + u2[0] * L, p1[1] + u2[1] * L];
          t[(b + 3) % 4] = [p0[0] + u3[0] * L, p0[1] + u3[1] * L];
          tryQ(t);
        }
      }
    };
    for (const q of cands) {
      const s0 = tryQ(q);
      if (s0) complete(order(q), s0);
      for (let i = 0; i < 4; i++) { // one corner rebuilt as a parallelogram of the other three
        const t = q.map((p) => p.slice()), a = q[(i + 1) % 4], b = q[(i + 2) % 4], cc = q[(i + 3) % 4];
        t[i] = [a[0] + cc[0] - b[0], a[1] + cc[1] - b[1]];
        tryQ(t);
      }
    }
    if (dbg) return Object.assign(dbg, { best, k, edges: ed.on.reduce((a, b) => a + b, 0) });
    if (!best || best.s.mean < 0.5) return null;
    const rough = order(best.q.map(([x, y]) => [x / k, y / k]));
    const fine = refine(src, w, h, rough);
    if (fine) return fine;
    // a little in from the edge: a thin line of the desk at the border is worse than a pixel less paper
    return inset(rough, 2.2 / k).map(([x, y]) => [Math.max(0, Math.min(w, x)), Math.max(0, Math.min(h, y))]);
  }
  const inset = (q, by) => {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    return q.map(([x, y]) => { const dd = Math.hypot(x - cx, y - cy) || 1, s = Math.max(0, dd - by) / dd; return [cx + (x - cx) * s, cy + (y - cy) * s]; });
  };
  // The sides at a finer scale (1600 px): along each side, the strongest
  // step from bright (inside) to darker (outside) near it, a straight line
  // through those points (outliers dropped), the corners where they meet.
  // The rough sides from 360 px can be off by a few photo pixels, which
  // shows as a thin line of the desk at the page's border. null: no better.
  function refine(src, w, h, q) {
    const k = Math.min(1, 1600 / Math.max(w, h)), W = Math.round(w * k), H = Math.round(h * k);
    const c = canvas(W, H), g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(src, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data, L = new Float32Array(W * H);
    for (let i = 0, p = 0; i < L.length; i++, p += 4) L[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    c.width = c.height = 0;
    boxBlur(L, W, H, 1);
    const at = (x, y) => { const xi = Math.round(x), yi = Math.round(y); return xi < 0 || yi < 0 || xi >= W || yi >= H ? null : L[yi * W + xi]; };
    const Q = q.map(([x, y]) => [x * k, y * k]);
    const cx = Q.reduce((s, p) => s + p[0], 0) / 4, cy = Q.reduce((s, p) => s + p[1], 0) / 4;
    const reach = Math.max(6, Math.round(Math.max(W, H) * 0.012));
    const lines = [];
    for (let s = 0; s < 4; s++) {
      const a = Q[s], b = Q[(s + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      let nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
      if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; } // inwards
      let pts = [];
      for (let t = 0.08; t <= 0.92; t += 0.84 / 40) {
        const bx = a[0] + (b[0] - a[0]) * t, by = a[1] + (b[1] - a[1]) * t;
        let best = null, bv = 8;
        for (let o = -reach; o <= reach; o++) {
          const i1 = at(bx + nx * (o + 2), by + ny * (o + 2)), o1 = at(bx + nx * (o - 2), by + ny * (o - 2));
          if (i1 == null || o1 == null) continue;
          if (i1 - o1 > bv) { bv = i1 - o1; best = o; }
        }
        if (best != null) pts.push([bx + nx * best, by + ny * best]);
      }
      let line = null;
      for (let round = 0; round < 3 && pts.length >= 8; round++) {
        line = fitLine(pts);
        const keep = pts.filter(([x, y]) => Math.abs((x - line.x) * line.dy - (y - line.y) * line.dx) < 1.5);
        if (keep.length === pts.length) break;
        pts = keep;
      }
      lines.push(pts.length >= 8 ? line : null);
    }
    if (lines.every((l) => !l)) return null;
    const out = Q.map((p, i) => {
      const l1 = lines[(i + 3) % 4], l2 = lines[i], m = l1 && l2 ? meet(l1, l2) : null;
      return m && Math.hypot(m[0] - p[0], m[1] - p[1]) < reach * 2 ? m : p;
    });
    if (!convex(out)) return null;
    // one pixel in (at 1600 px): the edge's own blur
    return order(inset(out, 1).map(([x, y]) => [Math.max(0, Math.min(w, x / k)), Math.max(0, Math.min(h, y / k))]));
  }
  // the least squares line through points: { x, y, dx, dy }
  function fitLine(pts) {
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; }
    const n = pts.length, mx = sx / n, my = sy / n, ang = 0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my));
    return { x: mx, y: my, dx: Math.cos(ang), dy: Math.sin(ang) };
  }
  // the bright area's quadrilateral (or null)
  function maskQuad(v, W, H) {
    const n = W * H, th = otsu(v);
    let m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = v[i] > th ? 1 : 0;
    // apart from thin bridges (a cable, a shadow edge), holes (text) filled
    m = dilate(erode(m, W, H, 1), W, H, 1);
    m = erode(dilate(m, W, H, 2), W, H, 2);
    const comp = largest(m, W, H);
    if (!comp || comp.area < n * 0.08) return null;
    const hull = convexHull(comp.edge);
    if (hull.length < 4) return null;
    const q = maxQuad(hull);
    if (!q) return null;
    return fitSides(q, comp.edge) || q;
  }
  // gradients (Sobel): magnitude, direction, and which pixels are edges
  function edges(L, W, H) {
    const n = W * H, mag = new Float32Array(n), ang = new Float32Array(n), on = new Uint8Array(n);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const gx = L[i - W + 1] + 2 * L[i + 1] + L[i + W + 1] - L[i - W - 1] - 2 * L[i - 1] - L[i + W - 1];
      const gy = L[i + W - 1] + 2 * L[i + W] + L[i + W + 1] - L[i - W - 1] - 2 * L[i - W] - L[i - W + 1];
      mag[i] = Math.hypot(gx, gy); ang[i] = Math.atan2(gy, gx);
    }
    const s = Array.from(mag).filter((x) => x > 0).sort((a, b) => a - b);
    // text makes many strong edges; a page side on a light desk or in a
    // shadow is weaker: a low threshold (the scoring sorts it out)
    const T = Math.max(10, s.length ? s[Math.floor(s.length * 0.85)] * 0.3 : 10);
    // thin: only the strongest across the edge (non-maximum suppression)
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x, m = mag[i];
      if (m < T) continue;
      const dx = Math.round(Math.cos(ang[i])), dy = Math.round(Math.sin(ang[i])), j = dy * W + dx;
      if (m >= mag[i + j] && m >= mag[i - j]) on[i] = 1;
    }
    return { mag, ang, on, W, H };
  }
  // the strongest straight lines, and quadrilaterals of two roughly
  // parallel pairs of them
  function houghQuads(ed, W, H) {
    const D = Math.ceil(Math.hypot(W, H)), NT = 180, NR = 2 * D + 1;
    const acc = new Float32Array(NT * NR), cs = new Float32Array(NT), sn = new Float32Array(NT);
    for (let t = 0; t < NT; t++) { cs[t] = Math.cos(t * Math.PI / NT); sn[t] = Math.sin(t * Math.PI / NT); }
    for (let i = 0; i < ed.on.length; i++) {
      if (!ed.on[i]) continue;
      const x = i % ed.W, y = (i / ed.W) | 0;
      let t0 = Math.round(((ed.ang[i] % Math.PI) + Math.PI) % Math.PI / Math.PI * NT);
      // the local direction of a slanted edge at this size is rough (its
      // pixels form steps, ±7° and more): each votes in a wide fan
      for (let dt = -10; dt <= 10; dt++) {
        const t = (t0 + dt + NT) % NT, r = Math.round(x * cs[t] + y * sn[t]) + D;
        acc[t * NR + r] += 1;
      }
    }
    // peaks: the best in its neighbourhood (±6°, ±8 px)
    const peaks = [];
    const minVotes = Math.min(W, H) * 0.25;
    for (let t = 0; t < NT; t++) for (let r = 0; r < NR; r++) {
      const a = acc[t * NR + r];
      if (a < minVotes) continue;
      let top = true;
      for (let dt = -6; dt <= 6 && top; dt++) for (let dr = -8; dr <= 8; dr++) {
        let tt = t + dt, rr = r + dr;
        if (tt < 0) { tt += NT; rr = 2 * D - rr; } else if (tt >= NT) { tt -= NT; rr = 2 * D - rr; }
        if (rr < 0 || rr >= NR || (dt === 0 && dr === 0)) continue;
        const b = acc[tt * NR + rr];
        if (b > a || (b === a && (dt < 0 || (dt === 0 && dr < 0)))) { top = false; break; }
      }
      if (top) peaks.push({ t: t * Math.PI / NT, r: r - D, a });
    }
    peaks.sort((x, y) => y.a - x.a);
    const lines = peaks.slice(0, 14);
    const angDiff = (a, b) => { const x = Math.abs(a - b) % Math.PI; return Math.min(x, Math.PI - x); };
    const pairs = [];
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      if (angDiff(a.t, b.t) > 0.5) continue; // about 30°
      pairs.push([a, b]);
    }
    const meetL = (a, b) => {
      const det = Math.cos(a.t) * Math.sin(b.t) - Math.sin(a.t) * Math.cos(b.t);
      if (Math.abs(det) < 1e-6) return null;
      return [(a.r * Math.sin(b.t) - b.r * Math.sin(a.t)) / det, (Math.cos(a.t) * b.r - Math.cos(b.t) * a.r) / det];
    };
    const out = [];
    out.info = { peaks: peaks.length, pairs: pairs.length, lines: lines.map((l) => [Math.round(l.t * 180 / Math.PI), l.r, l.a]) };
    for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
      const [a, b] = pairs[i], [c2, d2] = pairs[j];
      if (angDiff(a.t, c2.t) < 0.7) continue; // the two pairs cross (at least about 40°)
      const pts = [meetL(a, c2), meetL(a, d2), meetL(b, d2), meetL(b, c2)];
      if (pts.some((p) => !p)) continue;
      out.push(pts);
      if (out.length > 600) return out;
    }
    return out;
  }
  // how much of each side runs along an edge of the photo that has the
  // side's direction: { mean, min } over the four sides (0..1)
  function support(q, ed) {
    let sum = 0, min = 1;
    const side = [];
    for (let s = 0; s < 4; s++) {
      const a = q[s], b = q[(s + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, nx = -uy, ny = ux;
      const steps = Math.max(8, Math.floor(len / 2));
      let hit = 0, all = 0;
      for (let k = 1; k < steps; k++) {
        const x = a[0] + (b[0] - a[0]) * k / steps, y = a[1] + (b[1] - a[1]) * k / steps;
        if (x < 1 || y < 1 || x >= ed.W - 1 || y >= ed.H - 1) continue; // outside the photo: not counted
        all++;
        for (let o = -2; o <= 2; o++) {
          const px = Math.round(x + nx * o), py = Math.round(y + ny * o);
          if (px < 0 || py < 0 || px >= ed.W || py >= ed.H) continue;
          const i = py * ed.W + px;
          if (ed.on[i] && Math.abs(Math.cos(ed.ang[i]) * nx + Math.sin(ed.ang[i]) * ny) > 0.85) { hit++; break; }
        }
      }
      const f = all > steps * 0.3 ? hit / all : 0;
      sum += f; min = Math.min(min, f); side.push(f);
    }
    return { mean: sum / 4, min, side };
  }
  // along each side a strip just inside is brighter than one just outside
  // (paper on the desk; a line through the text has paper on both sides)
  function brighterInside(q, L, W, H) {
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    for (let s = 0; s < 4; s++) {
      const a = q[s], b = q[(s + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      let nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
      if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; } // n points inwards
      let sin = 0, sout = 0, cnt = 0;
      // inside: the brightest of three depths (a dark seam of shadow along
      // the paper's edge is common on light desks)
      const px = (x, y) => { const xi = Math.round(x), yi = Math.round(y); return xi < 0 || yi < 0 || xi >= W || yi >= H ? null : L[yi * W + xi]; };
      for (let t = 0.1; t <= 0.9; t += 0.02) {
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        const ins = [4, 7, 10].map((o) => px(x + nx * o, y + ny * o)), out = px(x - nx * 4, y - ny * 4);
        if (out == null || ins.some((v) => v == null)) continue;
        sin += Math.max(...ins); sout += out; cnt++;
      }
      if (cnt > 8 && (sin - sout) / cnt < 4) return false; // a side at the photo's edge has nothing outside: fine
    }
    return true;
  }
  // a page in perspective: no very sharp or blunt corner, opposite sides
  // not too different, long side to short side not too far from A4 (√2)
  function pageShape(q) {
    const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const s = [0, 1, 2, 3].map((i) => len(q[i], q[(i + 1) % 4]));
    if (Math.min(s[0], s[2]) / Math.max(s[0], s[2]) < 0.55 || Math.min(s[1], s[3]) / Math.max(s[1], s[3]) < 0.55) return false;
    for (let i = 0; i < 4; i++) {
      const p = q[(i + 3) % 4], c = q[i], nx = q[(i + 1) % 4];
      const v1 = [p[0] - c[0], p[1] - c[1]], v2 = [nx[0] - c[0], nx[1] - c[1]];
      const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2));
      if (Math.abs(cos) > 0.6) return false; // corners between about 53° and 127°
    }
    const r = Math.max(s[0] + s[2], s[1] + s[3]) / Math.min(s[0] + s[2], s[1] + s[3]);
    return r < 3.2; // A4 is 1.41; receipts and slips are longer
  }
  // how close to A4 (√2): 1 for A4 (US letter 0.96), less the farther off
  function a4ness(q) {
    const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const w = len(q[0], q[1]) + len(q[2], q[3]), hh = len(q[1], q[2]) + len(q[3], q[0]);
    const r = Math.max(w, hh) / Math.min(w, hh);
    return Math.max(0.6, 1 - 1.2 * Math.abs(Math.log(r / (PAPER[1] / PAPER[0]))));
  }
  // no page found: an A4 frame in the middle of the photo, to place by hand
  function fallback(w, h) {
    let fw = w * 0.84, fh = fw * Math.SQRT2;
    if (fh > h * 0.84) { fh = h * 0.84; fw = fh / Math.SQRT2; }
    const x = (w - fw) / 2, y = (h - fh) / 2;
    return [[x, y], [x + fw, y], [x + fw, y + fh], [x, y + fh]];
  }
  function boxBlur(a, w, h, r) {
    const t = new Float32Array(a.length);
    for (let y = 0; y < h; y++) {
      let s = 0, o = y * w;
      for (let x = -r; x <= r; x++) s += a[o + Math.max(0, Math.min(w - 1, x))];
      for (let x = 0; x < w; x++) {
        t[o + x] = s / (2 * r + 1);
        s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += t[Math.max(0, Math.min(h - 1, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s / (2 * r + 1);
        s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
  }
  function otsu(v) {
    const hist = new Float64Array(256);
    for (const x of v) hist[Math.max(0, Math.min(255, Math.round(x)))]++;
    let sum = 0, tot = 0;
    for (let i = 0; i < 256; i++) { sum += i * hist[i]; tot += hist[i]; }
    let sb = 0, wb = 0, best = 0, th = 128;
    for (let i = 0; i < 256; i++) {
      wb += hist[i];
      if (!wb) continue;
      const wf = tot - wb;
      if (!wf) break;
      sb += i * hist[i];
      const mb = sb / wb, mf = (sum - sb) / wf, between = wb * wf * (mb - mf) ** 2;
      if (between > best) { best = between; th = i; }
    }
    return th;
  }
  // val 1: dilate (any neighbour set), 0: erode (all set); a square of
  // radius r, in two passes; outside the picture does not count
  function morph(m, w, h, r, val) {
    const t = new Uint8Array(m.length), o = new Uint8Array(m.length);
    const pass = (src, dst, step, lenA, lenB, idx) => {
      for (let i = 0; i < lenB; i++) for (let j = 0; j < lenA; j++) {
        let hit = val ? 0 : 1;
        for (let k = Math.max(0, j - r); k <= Math.min(lenA - 1, j + r); k++) {
          const v = src[idx(i, k)];
          if (val ? v : !v) { hit = val; break; }
        }
        dst[idx(i, j)] = hit;
      }
    };
    pass(m, t, 1, w, h, (y, x) => y * w + x);
    pass(t, o, w, h, w, (x, y) => y * w + x);
    return o;
  }
  const dilate = (m, w, h, r) => morph(m, w, h, r, 1);
  const erode = (m, w, h, r) => morph(m, w, h, r, 0);
  // the largest 4-connected area: its size and its outline (the first and
  // last pixel of each row and column)
  function largest(m, w, h) {
    const lab = new Int32Array(m.length), stack = new Int32Array(m.length);
    let best = null, id = 0;
    for (let s = 0; s < m.length; s++) {
      if (!m[s] || lab[s]) continue;
      id++;
      let sp = 0, area = 0;
      stack[sp++] = s; lab[s] = id;
      while (sp) {
        const p = stack[--sp], x = p % w;
        area++;
        if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (p >= w && m[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
        if (p < m.length - w && m[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      if (!best || area > best.area) best = { id, area };
    }
    if (!best) return null;
    const edge = [];
    for (let y = 0; y < h; y++) {
      let a = -1, b = -1;
      for (let x = 0; x < w; x++) if (lab[y * w + x] === best.id) { if (a < 0) a = x; b = x; }
      if (a >= 0) { edge.push([a, y]); if (b !== a) edge.push([b + 1, y]); }
    }
    for (let x = 0; x < w; x++) {
      let a = -1, b = -1;
      for (let y = 0; y < h; y++) if (lab[y * w + x] === best.id) { if (a < 0) a = y; b = y; }
      if (a >= 0) { edge.push([x, a]); if (b !== a) edge.push([x, b + 1]); }
    }
    return { area: best.area, edge };
  }
  function convexHull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }
  const polyArea = (q) => { let s = 0; for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
  function convex(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(z) < 1e-9) return false;
      if (sign && Math.sign(z) !== sign) return false;
      sign = Math.sign(z);
    }
    return true;
  }
  // the four hull points that span the largest area: start at the extreme
  // corners, then move each between its neighbours while the area grows
  function maxQuad(hull) {
    const n = hull.length;
    const ext = (f) => { let b = 0; for (let i = 1; i < n; i++) if (f(hull[i]) > f(hull[b])) b = i; return b; };
    let idx = [ext((p) => -p[0] - p[1]), ext((p) => p[0] - p[1]), ext((p) => p[0] + p[1]), ext((p) => p[1] - p[0])];
    if (new Set(idx).size < 4) return null;
    idx.sort((a, b) => a - b);
    const area = (ix) => polyArea(ix.map((i) => hull[i]));
    let best = area(idx);
    for (let it = 0; it < 12; it++) {
      let changed = false;
      for (let j = 0; j < 4; j++) {
        const prev = idx[(j + 3) % 4], next = idx[(j + 1) % 4];
        for (let i = (prev + 1) % n; i !== next; i = (i + 1) % n) {
          const t = idx.slice(); t[j] = i;
          const a = area(t);
          if (a > best + 1e-6) { best = a; idx = t; changed = true; }
        }
      }
      if (!changed) break;
    }
    return idx.map((i) => hull[i].slice());
  }
  // each side as the straight line through the outline points near it
  // (corners cut off or rounded do not pull the corner in)
  function fitSides(q, pts) {
    const lines = [];
    for (let s = 0; s < 4; s++) {
      const a = q[s], b = q[(s + 1) % 4];
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
      if (len < 8) return null;
      const ux = dx / len, uy = dy / len;
      let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, c = 0;
      for (const p of pts) {
        const px = p[0] - a[0], py = p[1] - a[1], t = (px * ux + py * uy) / len;
        if (t < 0.12 || t > 0.88 || Math.abs(px * uy - py * ux) > 2.5) continue;
        sx += p[0]; sy += p[1]; sxx += p[0] * p[0]; syy += p[1] * p[1]; sxy += p[0] * p[1]; c++;
      }
      if (c < 6) { lines.push(null); continue; }
      const mx = sx / c, my = sy / c, cxx = sxx / c - mx * mx, cyy = syy / c - my * my, cxy = sxy / c - mx * my;
      // the direction of the least squares line (largest eigenvector)
      const ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      lines.push({ x: mx, y: my, dx: Math.cos(ang), dy: Math.sin(ang) });
    }
    const out = [];
    const diag = Math.hypot(q[2][0] - q[0][0], q[2][1] - q[0][1]);
    for (let i = 0; i < 4; i++) {
      const l1 = lines[(i + 3) % 4], l2 = lines[i];
      const p = l1 && l2 ? meet(l1, l2) : null;
      out.push(p && Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) < diag * 0.08 ? p : q[i]);
    }
    return out;
  }
  function meet(l1, l2) {
    const den = l1.dx * l2.dy - l1.dy * l2.dx;
    if (Math.abs(den) < 1e-6) return null;
    const t = ((l2.x - l1.x) * l2.dy - (l2.y - l1.y) * l2.dx) / den;
    return [l1.x + t * l1.dx, l1.y + t * l1.dy];
  }
  // top left, top right, bottom right, bottom left
  function order(q) {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    const s = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    let tl = 0;
    for (let i = 1; i < 4; i++) if (s[i][0] + s[i][1] < s[tl][0] + s[tl][1]) tl = i;
    return [0, 1, 2, 3].map((i) => s[(tl + i) % 4]);
  }

  // ------------------------------------------------------------------ render
  // the sheet (A4 210 × 297 mm or US Letter 8.5 × 11 in) in pixels at dpi;
  // a page wider than high lies sideways
  let PAPER = [210, 297];
  const paper = (k) => { PAPER = k === "letter" ? [215.9, 279.4] : [210, 297]; };
  const a4px = (dpi) => [Math.round(PAPER[0] / 25.4 * dpi), Math.round(PAPER[1] / 25.4 * dpi)];
  // the resolution the photo has for the page: never more than asked, and
  // never more than the photo holds (no upscaling: same picture, larger file)
  function fitDpi(q, sw, sh, dpi = 300) {
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), box = outSize(q, sw, sh, dpi);
    const k = Math.max(Math.max(d(q[0], q[1]), d(q[3], q[2])) / box.W, Math.max(d(q[0], q[3]), d(q[1], q[2])) / box.H);
    return k >= 1 ? dpi : Math.max(72, Math.floor(dpi * k / 10) * 10);
  }
  // how dark the flat page is (0 black … 255 white): a blackboard, a
  // negative; the app then offers to invert it
  function lightness(flat) {
    const d = flat.data, step = Math.max(1, Math.floor(d.length / 4 / 20000)) * 4;
    let s = 0, n = 0;
    for (let i = 0; i < d.length; i += step) { s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
    return n ? s / n : 255;
  }
  // The page's real width : height. A photo from an angle shrinks the far
  // side; from the four corners and the photo's middle the camera's focal
  // length and with it the true ratio follow (Zhang & He, "Whiteboard
  // scanning and image enhancement", 2007). No sensible focal length (the
  // photo taken straight from above): the mean side lengths.
  function aspect(q, sw, sh) {
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const simple = (d(q[0], q[1]) + d(q[3], q[2])) / (d(q[0], q[3]) + d(q[1], q[2]));
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const m1 = [q[0][0], q[0][1], 1], m2 = [q[1][0], q[1][1], 1], m3 = [q[3][0], q[3][1], 1], m4 = [q[2][0], q[2][1], 1];
    const k2 = dt(cr(m1, m4), m3) / dt(cr(m2, m4), m3), k3 = dt(cr(m1, m4), m2) / dt(cr(m3, m4), m2);
    const n2 = m2.map((x, i) => k2 * x - m1[i]), n3 = m3.map((x, i) => k3 * x - m1[i]);
    const u0 = sw / 2, v0 = sh / 2, z = n2[2] * n3[2];
    if (!isFinite(z) || Math.abs(n2[2]) < 1e-3 || Math.abs(n3[2]) < 1e-3) return simple;
    const f2 = -((n2[0] * n3[0] - (n2[0] * n3[2] + n2[2] * n3[0]) * u0 + z * u0 * u0) + (n2[1] * n3[1] - (n2[1] * n3[2] + n2[2] * n3[1]) * v0 + z * v0 * v0)) / z;
    const big = Math.max(sw, sh);
    if (!(f2 > (0.3 * big) ** 2 && f2 < (5 * big) ** 2)) return simple;
    const len2 = (n) => ((n[0] - u0 * n[2]) ** 2 + (n[1] - v0 * n[2]) ** 2) / f2 + n[2] * n[2];
    const r = Math.sqrt(len2(n2) / len2(n3));
    return isFinite(r) && r > 0.2 && r < 5 ? r : simple;
  }
  // the A4 sheet (portrait or landscape like the page) and where on it the
  // page goes: as big as fits, in the middle, never stretched; within
  // 2.5 % of A4 the page fills the sheet (the ratio from a photo is not
  // exact; that little does not show)
  function outSize(q, sw, sh, dpi = 300) {
    const A4 = a4px(dpi);
    const r = aspect(q, sw, sh), [PW, PH] = r <= 1 ? [A4[0], A4[1]] : [A4[1], A4[0]];
    if (Math.abs(Math.log(r / (PW / PH))) < 0.025) return { PW, PH, x: 0, y: 0, W: PW, H: PH };
    const W = Math.round(Math.min(PW, PH * r)), H = Math.round(Math.min(PH, PW / r));
    return { PW, PH, x: Math.round((PW - W) / 2), y: Math.round((PH - H) / 2), W, H };
  }
  // the homography from the output (u, v) to the photo (x, y): the four
  // corners of the output to q (TL, TR, BR, BL)
  function homography(W, H, q) {
    const src = [[0, 0], [W, 0], [W, H], [0, H]], A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [u, v] = src[i], [x, y] = q[i];
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
    }
    for (let c = 0; c < 8; c++) { // Gauss with pivoting
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        if (!f) continue;
        for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    return b.map((v, i) => v / A[i][i]);
  }
  // The page: src (bitmap, canvas) with its corners q, turned by rot
  // quarter turns clockwise; mode: "color", "gray", "bw" or "original";
  // dpi: 300 (default), 200 or 150. Returns a canvas of the page (A4).
  // The page in two steps: flatten (the slow part: straighten the photo,
  // upright = rot 0) and finish (turn, look, on the sheet). A new look or a
  // turn only repeats finish when the flat page is kept (see app.js).
  const turnQ = (q, rot) => { q = order(q); for (let i = 0; i < ((rot % 4) + 4) % 4; i++) q = [q[3], q[0], q[1], q[2]]; return q; };
  function flatten(src, q, dpi = 300) {
    q = turnQ(q, 0);
    const box = outSize(q, src.width, src.height, dpi);
    return { W: box.W, H: box.H, data: warp(src, q, box.W, box.H), sw: src.width, sh: src.height };
  }
  // turn pixels by k quarter turns clockwise
  function turnPixels(d, W, H, k) {
    if (!k) return new Uint8ClampedArray(d);
    const odd = k % 2 === 1, W2 = odd ? H : W, H2 = odd ? W : H, o = new Uint8ClampedArray(W2 * H2 * 4);
    const s32 = new Uint32Array(d.buffer, d.byteOffset, W * H), o32 = new Uint32Array(o.buffer);
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
      const sx = k === 1 ? y : k === 2 ? W - 1 - x : W - 1 - y, sy = k === 1 ? H - 1 - x : k === 2 ? H - 1 - y : x;
      o32[y * W2 + x] = s32[sy * W + sx];
    }
    return o;
  }
  function finish(flat, q, rot, mode, dpi = 300, inv = false) {
    const k = ((rot % 4) + 4) % 4, box = outSize(turnQ(q, rot), flat.sw, flat.sh, dpi);
    const W = k % 2 ? flat.H : flat.W, H = k % 2 ? flat.W : flat.H;
    if (W !== box.W || H !== box.H) return null; // rounding: the caller renders in full
    const O = turnPixels(flat.data, flat.W, flat.H, k);
    return place(O, W, H, box, mode, dpi, inv);
  }
  function render(src, q, rot, mode, dpi = 300, inv = false) {
    q = turnQ(q, rot);
    const sw = src.width, sh = src.height;
    const box = outSize(q, sw, sh, dpi), W = box.W, H = box.H;
    return place(warp(src, q, W, H), W, H, box, mode, dpi, inv);
  }
  function warp(src, q, W, H) {
    const sw = src.width, sh = src.height;
    const sc = canvas(sw, sh), sg = sc.getContext("2d", { willReadFrequently: true });
    sg.drawImage(src, 0, 0);
    const S = sg.getImageData(0, 0, sw, sh).data;
    sc.width = sc.height = 0;
    const O = new Uint8ClampedArray(W * H * 4);
    const m = homography(W, H, q);
    if (!m) throw new Error("no page");
    const [a, b, c, d, e, f, g, hh] = m;
    for (let v = 0; v < H; v++) {
      let nx = b * (v + 0.5) + c + a * 0.5, ny = e * (v + 0.5) + f + d * 0.5, dn = hh * (v + 0.5) + 1 + g * 0.5;
      let o = v * W * 4;
      for (let u = 0; u < W; u++, nx += a, ny += d, dn += g, o += 4) {
        const x = nx / dn - 0.5, y = ny / dn - 0.5;
        const x0 = Math.max(0, Math.min(sw - 2, Math.floor(x))), y0 = Math.max(0, Math.min(sh - 2, Math.floor(y)));
        const fx = Math.max(0, Math.min(1, x - x0)), fy = Math.max(0, Math.min(1, y - y0));
        const p = (y0 * sw + x0) * 4, p2 = p + sw * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        O[o] = S[p] * w00 + S[p + 4] * w10 + S[p2] * w01 + S[p2 + 4] * w11;
        O[o + 1] = S[p + 1] * w00 + S[p + 5] * w10 + S[p2 + 1] * w01 + S[p2 + 5] * w11;
        O[o + 2] = S[p + 2] * w00 + S[p + 6] * w10 + S[p2 + 2] * w01 + S[p2 + 6] * w11;
        O[o + 3] = 255;
      }
    }
    return O;
  }
  // the look, then on a white A4 sheet when the page is not A4
  function place(O, W, H, box, mode, dpi, inv) {
    if (inv) for (let i = 0; i < O.length; i += 4) { O[i] = 255 - O[i]; O[i + 1] = 255 - O[i + 1]; O[i + 2] = 255 - O[i + 2]; }
    if (mode !== "original") clean(O, W, H, mode, dpi / 300);
    const out = canvas(W, H), og = out.getContext("2d");
    og.putImageData(new ImageData(O, W, H), 0, 0);
    if (W === box.PW && H === box.PH) return out;
    // not A4: on a white A4 sheet
    const sheet = canvas(box.PW, box.PH), pg = sheet.getContext("2d");
    pg.fillStyle = "#fff"; pg.fillRect(0, 0, box.PW, box.PH);
    pg.drawImage(out, box.x, box.y);
    out.width = out.height = 0;
    return sheet;
  }
  // The paper as white: the background (the bright part of each 24 px
  // cell that looks like paper, smoothed) per colour divides the picture, which takes out
  // the light's colour (white balance) and the shadows; then the ink is
  // made darker (levels). gray and bw: sharpened (unsharp mask), bw: a
  // threshold against the local surroundings.
  // z: the resolution against 300 dpi (the sizes below are tuned for 300)
  function clean(O, W, H, mode, z = 1) {
    const C = Math.max(8, Math.round(24 * z)), cw = Math.ceil(W / C), ch = Math.ceil(H / C);
    const bg = [new Float32Array(cw * ch), new Float32Array(cw * ch), new Float32Array(cw * ch)];
    const lum = new Float32Array(cw * ch);
    for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
      // the 90th percentile of the cell's brightness (a speck of glare is not the paper)
      const hist = new Uint16Array(256);
      let cnt = 0;
      for (let y = cy * C; y < Math.min(H, cy * C + C); y += 2) for (let x = cx * C; x < Math.min(W, cx * C + C); x += 2) {
        const p = (y * W + x) * 4;
        hist[(O[p] * 77 + O[p + 1] * 150 + O[p + 2] * 29) >> 8]++; cnt++;
      }
      let lim = cnt * 0.9, t = 0, acc = 0;
      for (; t < 255; t++) { acc += hist[t]; if (acc >= lim) break; }
      let r = 0, g = 0, b = 0, k = 0;
      for (let y = cy * C; y < Math.min(H, cy * C + C); y += 2) for (let x = cx * C; x < Math.min(W, cx * C + C); x += 2) {
        const p = (y * W + x) * 4;
        if (((O[p] * 77 + O[p + 1] * 150 + O[p + 2] * 29) >> 8) >= t) { r += O[p]; g += O[p + 1]; b += O[p + 2]; k++; }
      }
      const i = cy * cw + cx;
      bg[0][i] = r / k; bg[1][i] = g / k; bg[2][i] = b / k; lum[i] = t;
    }
    // Only cells that look like paper count (bright, little colour, as
    // most cells are): a photo, a coloured box or a dark border would turn
    // white otherwise. The others take the paper of their neighbours.
    const nc = cw * ch, chroma = new Float32Array(nc);
    for (let i = 0; i < nc; i++) chroma[i] = Math.max(bg[0][i], bg[1][i], bg[2][i]) - Math.min(bg[0][i], bg[1][i], bg[2][i]);
    const pct = (arr, f) => { const s = Array.from(arr).sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * f))]; };
    const P = pct(lum, 0.8), PC = pct(chroma, 0.5);
    const ok = new Uint8Array(nc);
    let left = 0;
    for (let i = 0; i < nc; i++) { ok[i] = lum[i] > P * 0.55 && chroma[i] < PC + 35 ? 1 : 0; if (!ok[i]) left++; }
    if (left === nc) ok.fill(1);
    for (let round = 0; left && round < 400; round++) {
      const add = [];
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        if (ok[i]) continue;
        let r = 0, g = 0, b = 0, k = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy, xx = x + dx, j = yy * cw + xx;
          if (yy >= 0 && yy < ch && xx >= 0 && xx < cw && ok[j]) { r += bg[0][j]; g += bg[1][j]; b += bg[2][j]; k++; }
        }
        if (k) add.push([i, r / k, g / k, b / k]);
      }
      if (!add.length) break;
      for (const [i, r, g, b] of add) { bg[0][i] = r; bg[1][i] = g; bg[2][i] = b; ok[i] = 1; left--; }
    }
    for (const a of bg) { boxBlur(a, cw, ch, 1); for (let i = 0; i < a.length; i++) a[i] = Math.max(40, a[i]); }
    // the levels: what was ink gets dark, the paper white
    const lut = new Uint8ClampedArray(512);
    for (let i = 0; i < 512; i++) { const x = Math.min(1, i / 256); lut[i] = 255 * Math.pow(Math.max(0, (x - 0.12) / 0.8), 1.25); }
    const gray = mode === "gray" || mode === "bw";
    const Y = gray ? new Float32Array(W * H) : null;
    for (let y = 0; y < H; y++) {
      const fy = Math.max(0, Math.min(ch - 1.001, (y + 0.5) / C - 0.5)), y0 = Math.floor(fy), ty = fy - y0;
      for (let x = 0; x < W; x++) {
        const fx = Math.max(0, Math.min(cw - 1.001, (x + 0.5) / C - 0.5)), x0 = Math.floor(fx), tx = fx - x0;
        const i00 = y0 * cw + x0, i10 = i00 + (x0 + 1 < cw ? 1 : 0), i01 = i00 + (y0 + 1 < ch ? cw : 0), i11 = i01 + (i10 - i00);
        const p = (y * W + x) * 4;
        let r = 0, g = 0, b = 0;
        for (let c = 0; c < 3; c++) {
          const a = bg[c], back = (a[i00] * (1 - tx) + a[i10] * tx) * (1 - ty) + (a[i01] * (1 - tx) + a[i11] * tx) * ty;
          const val = lut[Math.min(511, Math.round(O[p + c] / back * 256))];
          if (c === 0) r = val; else if (c === 1) g = val; else b = val;
        }
        if (gray) Y[y * W + x] = 0.299 * r + 0.587 * g + 0.114 * b;
        else {
          // almost grey (paper, black ink): exactly grey, which the JPEG
          // stores in a fraction (colour noise costs the most)
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if (mx - mn < 22) { const l = mn > 235 ? 255 : (r * 77 + g * 150 + b * 29) >> 8; O[p] = O[p + 1] = O[p + 2] = l; } else { O[p] = r; O[p + 1] = g; O[p + 2] = b; }
        }
      }
    }
    if (!gray) return;
    // sharper text: the picture plus its difference to a blurred copy
    const blur = Y.slice();
    boxBlur(blur, W, H, Math.max(1, Math.round(2 * z)));
    for (let i = 0; i < Y.length; i++) Y[i] = Y[i] + 0.8 * (Y[i] - blur[i]);
    if (mode === "bw") {
      // dark against its surroundings (about 1.5 mm): ink, the rest paper
      const loc = Y.slice();
      boxBlur(loc, W, H, Math.max(3, Math.round(9 * z)));
      for (let i = 0, p = 0; i < Y.length; i++, p += 4) {
        const ink = Y[i] < Math.min(loc[i] - 12, 215) || Y[i] < 90;
        O[p] = O[p + 1] = O[p + 2] = ink ? 0 : 255;
      }
      return;
    }
    // near white: white (smaller JPEG, a clean page)
    for (let i = 0, p = 0; i < Y.length; i++, p += 4) { const v = Y[i] < 0 ? 0 : Y[i] > 238 ? 255 : Y[i]; O[p] = O[p + 1] = O[p + 2] = v; }
  }

  // ------------------------------------------------------------------ encode
  // A page for the PDF: JPEG (colour, grey) or, black and white, 1 bit per
  // pixel, deflated and as CCITT G4 (the PDF takes the smaller; JPEG where the browser has no
  // CompressionStream). { kind, w, h, comps, bytes, dpi }
  async function encode(cv, mode, dpi = 300) {
    const w = cv.width, h = cv.height;
    if (mode === "bw" && self.CompressionStream) {
      const d = cv.getContext("2d").getImageData(0, 0, w, h).data, row = (w + 7) >> 3, bits = new Uint8Array(row * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4] > 127) bits[y * row + (x >> 3)] |= 0x80 >> (x & 7);
      const z = await new Response(new Blob([bits]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
      return { kind: "bits", w, h, comps: 1, bytes: new Uint8Array(z), g4: g4(bits, w, h), dpi };
    }
    const blob = await toBlob(cv, "image/jpeg", mode === "gray" ? 0.6 : mode === "original" ? 0.72 : 0.66);
    const bytes = new Uint8Array(await blob.arrayBuffer()), info = jpegInfo(bytes);
    return { kind: "jpeg", w: info ? info.w : w, h: info ? info.h : h, comps: info ? info.comps : 3, bytes, dpi };
  }
  // a photo as a bitmap of at most 4000 px on its long side
  async function bitmap(src) {
    const bm = await createImageBitmap(src), big = Math.max(bm.width, bm.height);
    if (big <= 4000) return bm;
    const k = 4000 / big, c = canvas(Math.round(bm.width * k), Math.round(bm.height * k));
    c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
    bm.close();
    return c;
  }
  // Both sides of an identity or bank card on one upright sheet, in their
  // real size (ISO/IEC 7810 ID-1), the front above the back. Then the sheet
  // is turned (job.rot). job.card: [{ src, q, rot }, { src, q, rot }]
  const CARD = [85.6, 53.98];
  async function cardSheet(job) {
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), sides = [];
    let dpi = 72;
    for (const c of job.card) {
      const bm = await bitmap(c.src), q = turnQ(c.q, c.rot), mm = aspect(q, bm.width, bm.height) >= 1 ? CARD : [CARD[1], CARD[0]];
      const has = Math.max(Math.max(d(q[0], q[1]), d(q[3], q[2])) / mm[0], Math.max(d(q[0], q[3]), d(q[1], q[2])) / mm[1]) * 25.4;
      dpi = Math.max(dpi, Math.min(job.dpi, Math.floor(has / 10) * 10)); // never more than the better photo has
      sides.push({ bm, q, mm });
    }
    paper(job.paper);
    const [PW, PH] = a4px(dpi), px = (v) => Math.round(v / 25.4 * dpi), gap = px(15);
    const sheet = canvas(PW, PH), g = sheet.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, PW, PH);
    let y = Math.round((PH - gap - sides.reduce((s, x) => s + px(x.mm[1]), 0)) / 2);
    for (const { bm, q, mm } of sides) {
      const W = px(mm[0]), H = px(mm[1]), one = place(warp(bm, q, W, H), W, H, { PW: W, PH: H }, job.mode, dpi, job.inv);
      g.drawImage(one, Math.round((PW - W) / 2), y);
      one.width = one.height = 0;
      if (bm.close) bm.close();
      y += H + gap;
    }
    const k = ((job.rot % 4) + 4) % 4;
    if (!k) return { cv: sheet, dpi };
    const cv = canvas(k % 2 ? PH : PW, k % 2 ? PW : PH);
    cv.getContext("2d").putImageData(new ImageData(turnPixels(g.getImageData(0, 0, PW, PH).data, PW, PH, k), cv.width, cv.height), 0, 0);
    sheet.width = sheet.height = 0;
    return { cv, dpi };
  }
  // A page made from its photo, corners, turn and look. job: { id, src, q,
  // rot, mode, inv, dpi, paper, card (see above) }; resolves { out (see
  // encode), viewBlob, thumbBlob, wide, light (0 black … 255 white), ar (the
  // page's long side : short side) }.
  // The flat (straightened) page of the last one made is kept: a new look or
  // a turn of that page starts from it instead of the photo (one page only:
  // about 35 MB at 300 dpi). It is never read again after an await: another
  // page may have taken its place by then
  let kept = null;
  async function page(job) {
    paper(job.paper);
    const { q, rot, mode, inv } = job, key = job.id + "|" + JSON.stringify(q) + "|" + job.dpi + "|" + job.paper;
    let own = !job.card && kept && kept.key === key ? kept : null, cv = own && finish(own.flat, q, rot, mode, own.dpi, inv);
    if (job.card) {
      kept = null;
      const s = await cardSheet(job);
      cv = s.cv; own = { dpi: s.dpi, light: 255, ar: 0 };
    }
    if (!cv) {
      kept = own = null; // free the old one first
      const bm = await bitmap(job.src);
      paper(job.paper);
      const dpi = fitDpi(q, bm.width, bm.height, job.dpi), flat = flatten(bm, q, dpi), r = aspect(turnQ(q, 0), bm.width, bm.height);
      kept = own = { key, flat, dpi, light: lightness(flat), ar: Math.max(r, 1 / r) };
      cv = finish(flat, q, rot, mode, dpi, inv) || render(bm, q, rot, mode, dpi, inv);
      if (bm.close) bm.close();
    }
    const out = await encode(cv, mode, own.dpi);
    out.rot = rot;
    const small = (max, quality) => {
      const k = Math.min(1, max / Math.max(cv.width, cv.height)), c = canvas(Math.round(cv.width * k), Math.round(cv.height * k)), g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(cv, 0, 0, c.width, c.height);
      return toBlob(c, "image/jpeg", quality);
    };
    const viewBlob = await small(2000, 0.85), thumbBlob = await small(240, 0.8), wide = cv.width > cv.height;
    cv.width = cv.height = 0;
    return { out, viewBlob, thumbBlob, wide, light: own.light, ar: own.ar };
  }
  // ------------------------------------------------------------------ CCITT G4
  // Black and white pages as CCITT Group 4 (ITU-T T.6), what fax machines and
  // office scanners use: each line coded against the one above, about half
  // the size of deflated bits. In: 1 bit per pixel, 1 = white, rows padded
  // to bytes (as encode() makes them). Out: the G4 data with its end mark
  const TW = "00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100".split(" ");
  const MW = "11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011".split(" ");
  const TB = "0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111".split(" ");
  const MB = "0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101".split(" ");
  const MX = "00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111".split(" "); // 1792 … 2560, both colours
  const VERT = { "-3": "0000010", "-2": "000010", "-1": "010", 0: "1", 1: "011", 2: "000011", 3: "0000011" };
  function g4(bits, w, h) {
    let buf = new Uint8Array(Math.max(1024, bits.length >> 2)), n = 0, acc = 0, nb = 0;
    const put = (code) => {
      for (let i = 0; i < code.length; i++) {
        acc = (acc << 1) | (code.charCodeAt(i) & 1);
        if (++nb === 8) { if (n === buf.length) { const b = new Uint8Array(buf.length * 2); b.set(buf); buf = b; } buf[n++] = acc; acc = 0; nb = 0; }
      }
    };
    const run = (len, black) => {
      const T = black ? TB : TW, M = black ? MB : MW;
      while (len >= 2624) { put(MX[12]); len -= 2560; }
      if (len >= 64) { const m = len >> 6; put(m <= 27 ? M[m - 1] : MX[m - 28]); len &= 63; }
      put(T[len]);
    };
    const row = (n) => (n + 7) >> 3;
    let ref = new Uint8Array(w), cur = new Uint8Array(w); // 0 white, 1 black
    for (let y = 0; y < h; y++) {
      const o = y * row(w);
      for (let x = 0; x < w; x++) cur[x] = (bits[o + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0 : 1;
      let a0 = -1, c = 0;
      while (a0 < w) {
        let a1 = a0 < 0 ? 0 : a0 + 1;
        while (a1 < w && cur[a1] === c) a1++;
        let b1 = a0 < 0 ? 0 : a0 + 1;
        while (b1 < w && !(ref[b1] !== c && (b1 ? ref[b1 - 1] : 0) === c)) b1++;
        let b2 = b1;
        if (b2 < w) { b2++; while (b2 < w && ref[b2] === ref[b1]) b2++; }
        if (b2 < a1) { put("0001"); a0 = b2; continue; }
        const d = a1 - b1;
        if (d >= -3 && d <= 3) { put(VERT[d]); a0 = a1; c ^= 1; continue; }
        let a2 = a1;
        if (a2 < w) { a2++; while (a2 < w && cur[a2] === cur[a1]) a2++; }
        put("001"); run(a1 - (a0 < 0 ? 0 : a0), c === 1); run(a2 - a1, c === 0);
        a0 = a2;
      }
      [ref, cur] = [cur, ref];
    }
    put("000000000001000000000001"); // end of block
    if (nb) put("0".repeat(8 - nb));
    return buf.subarray(0, n);
  }
  function jpegInfo(b) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
      i += 2 + len;
    }
    return null;
  }

  // ------------------------------------------------------------------ PDF/A
  // An sRGB ICC profile (v2, display class), built here instead of shipped:
  // the sRGB primaries adapted to D50 and the sRGB tone curve as a table.
  // PDF/A needs it as the output intent of the document.
  function iccSRGB() {
    const tags = [];
    const be32 = (a, o, v) => { a[o] = v >>> 24; a[o + 1] = (v >>> 16) & 255; a[o + 2] = (v >>> 8) & 255; a[o + 3] = v & 255; };
    const sig = (a, o, s) => { for (let i = 0; i < 4; i++) a[o + i] = s.charCodeAt(i); };
    const fix = (v) => Math.round(v * 65536) | 0;
    const xyz = (x, y, z) => { const a = new Uint8Array(20); sig(a, 0, "XYZ "); be32(a, 8, fix(x)); be32(a, 12, fix(y)); be32(a, 16, fix(z)); return a; };
    const desc = (s) => { const a = new Uint8Array(12 + s.length + 1 + 78); sig(a, 0, "desc"); be32(a, 8, s.length + 1); for (let i = 0; i < s.length; i++) a[12 + i] = s.charCodeAt(i); return a; };
    const text = (s) => { const a = new Uint8Array(8 + s.length + 1); sig(a, 0, "text"); for (let i = 0; i < s.length; i++) a[8 + i] = s.charCodeAt(i); return a; };
    const N = 1024, curv = new Uint8Array(12 + N * 2);
    sig(curv, 0, "curv"); be32(curv, 8, N);
    for (let i = 0; i < N; i++) {
      const x = i / (N - 1), y = x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4), v = Math.round(y * 65535);
      curv[12 + i * 2] = v >> 8; curv[13 + i * 2] = v & 255;
    }
    tags.push(["desc", desc("sRGB IEC61966-2.1")], ["cprt", text("No copyright, use freely")], ["wtpt", xyz(0.9642, 1, 0.8249)],
      ["rXYZ", xyz(0.4360747, 0.2225045, 0.0139322)], ["gXYZ", xyz(0.3850649, 0.7168786, 0.0971045)], ["bXYZ", xyz(0.1430804, 0.0606169, 0.7141733)],
      ["rTRC", curv], ["gTRC", curv], ["bTRC", curv]);
    let off = 128 + 4 + tags.length * 12;
    const pos = new Map(), place = [];
    for (const [, data] of tags) {
      if (pos.has(data)) continue;
      off = (off + 3) & ~3;
      pos.set(data, off); place.push(data); off += data.length;
    }
    const size = (off + 3) & ~3, p = new Uint8Array(size);
    be32(p, 0, size); be32(p, 8, 0x02100000); sig(p, 12, "mntr"); sig(p, 16, "RGB "); sig(p, 20, "XYZ ");
    const dt = [2026, 1, 1, 0, 0, 0];
    dt.forEach((v, i) => { p[24 + i * 2] = v >> 8; p[25 + i * 2] = v & 255; });
    sig(p, 36, "acsp"); be32(p, 68, fix(0.9642)); be32(p, 72, fix(1)); be32(p, 76, fix(0.8249));
    be32(p, 128, tags.length);
    tags.forEach(([s, data], i) => { sig(p, 132 + i * 12, s); be32(p, 136 + i * 12, pos.get(data)); be32(p, 140 + i * 12, data.length); });
    for (const data of place) p.set(data, pos.get(data));
    return p;
  }
  // The invisible text of a page (OCR, see ocr.js): every word drawn
  // in text render mode 3 (invisible) over its place in the picture, so the
  // text can be found, selected and copied in any viewer. page.ocr.lines:
  // [{ x, y, w, h, words: [{ x, y, w, h, t }] }] in pixels of the page, y
  // from the top. The font is a Type 3 font with one empty glyph, 500/1000
  // wide, for every code, and a ToUnicode map from the codes to the
  // characters (up to 255 different characters a page; a word with more is
  // left out). Font size: the line's height; each word is squeezed (Tz) to
  // its width up to the next word, with a space after it, so copied text
  // has its spaces. { ops, chars: [[char, code]] } or null.
  // headings: lines clearly taller than the page's body text, short, with
  // letters (OCR knows no styles; size is what a scan shows reliably).
  // Two levels: the tallest headings of the document, and the rest.
  // Bookmarks: one per page, named after the page's main heading (the
  // largest clearly bigger line; a letterhead at the very top only when
  // there is nothing else). Pages without one, and a heading the page before
  // already had (a repeated letterhead), get none. Fewer than two pages or
  // no heading at all: no bookmarks
  function mainHeading(pg) {
      const lines = (pg.ocr && pg.ocr.lines) || [];
      if (lines.length < 4) return null;
      const size = (l) => l.rh || l.h;
      const hs = lines.map(size).sort((a, b) => a - b), body = hs[Math.floor(hs.length / 2)];
      const cand = [];
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i], text = ln.words.map((w) => w.t).join(" ").replace(/^[|!:;.,'"\s]+/, "").replace(/\s+/g, " ").trim();
        if (size(ln) < body * 1.25 || ln.words.length > 10 || text.length < 4 || text.length > 70) continue;
        if (!/\p{L}{3}/u.test(text) || /[,;:]$/.test(text) || /^[^\p{L}\d]/u.test(text)) continue;
        const prev = cand[cand.length - 1];
        // a heading over two lines: one entry
        if (prev && prev.last === i - 1 && ln.y - prev.y2 < ln.h * 0.8 && Math.abs(size(ln) - prev.s) < body * 0.15) { prev.title += " " + text; prev.last = i; prev.y2 = ln.y + ln.h; continue; }
        cand.push({ y: ln.y, y2: ln.y + ln.h, s: size(ln), title: text, last: i, head: ln.y < ((pg.ocr && pg.ocr.h) || pg.h || 1) * 0.12 });
      }
      const pool = cand.some((c) => !c.head) ? cand.filter((c) => !c.head) : cand;
      return pool.length ? pool.reduce((m, c) => (c.s > m.s * 1.05 ? c : m)) : null;
  }
  function headings(pages) {
    if (pages.length < 2) return [];
    const found = [];
    pages.forEach((pg, pi) => {
      const best = mainHeading(pg);
      if (!best) return;
      const prev = found[found.length - 1];
      if (prev && prev.title.toLowerCase() === best.title.toLowerCase()) return;
      found.push({ page: pi, y: best.y, title: best.title, level: 1 });
    });
    return found;
  }
  // The text keeps the frame it was read in (ocr.w, h, dpi, rot): a page
  // turned or made at another resolution since gets it turned and scaled by
  // one matrix (cm) instead of being read again
  const turnOf = (page) => (page.ocr && page.ocr.rot != null ? ((page.rot || 0) - page.ocr.rot + 4) % 4 : 0);
  function textLayer(page) {
    const o = page.ocr, lines = o && o.lines;
    if (!lines || !lines.length) return null;
    const k = 72 / (o.dpi || page.dpi || 300), W = (o.w || page.w) * k, H = (o.h || page.h) * k, f = (v) => +v.toFixed(2);
    const codes = new Map();
    const code = (ch) => {
      if (!codes.has(ch)) { if (codes.size >= 255) return -1; codes.set(ch, codes.size + 1); }
      return codes.get(ch);
    };
    let ops = "";
    for (const ln of lines) {
      const fs = Math.max(1, ln.h * k), base = H - (ln.y + ln.h) * k + fs * 0.2;
      ln.words.forEach((wd, i) => {
        const next = ln.words[i + 1], text = next ? wd.t + " " : wd.t;
        let hex = "";
        for (const ch of text) {
          const c = code(ch);
          if (c < 0) return;
          hex += c.toString(16).padStart(2, "0");
        }
        const width = Math.max(1, ((next ? next.x : wd.x + wd.w) - wd.x) * k);
        const tz = width / ((hex.length / 2) * 0.5 * fs) * 100;
        ops += "BT 3 Tr /T1 " + f(fs) + " Tf " + f(tz) + " Tz 1 0 0 1 " + f(wd.x * k) + " " + f(base) + " Tm <" + hex + "> Tj ET\n";
      });
    }
    if (!ops) return null;
    // into the page: quarter turns clockwise, then the page's own scale
    const turn = turnOf(page), pk = 72 / (page.dpi || 300), PW = page.w * pk, PH = page.h * pk;
    const fw = turn % 2 ? H : W, fh = turn % 2 ? W : H, sx = f(PW / fw), sy = f(PH / fh);
    const m = [[1, 0, 0, 1, 0, 0], [0, -1, 1, 0, 0, W], [-1, 0, 0, -1, W, H], [0, 1, -1, 0, H, 0]][turn];
    const cm = sx + " 0 0 " + sy + " 0 0 cm " + m.map(f).join(" ") + " cm\n";
    return { ops: "q " + cm + ops + "Q\n", chars: [...codes] };
  }
  function toUnicode(chars) {
    let s = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" +
      "1 begincodespacerange\n<00> <FF>\nendcodespacerange\n";
    for (let i = 0; i < chars.length; i += 100) {
      const part = chars.slice(i, i + 100);
      s += part.length + " beginbfchar\n" + part.map(([ch, c]) => "<" + c.toString(16).padStart(2, "0") + "> <" + utf16(ch) + ">").join("\n") + "\nendbfchar\n";
    }
    return s + "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";
  }
  function utf16(s) {
    let h = "";
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      const u = cp > 0xffff ? [0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)] : [cp];
      for (const v of u) h += v.toString(16).padStart(4, "0").toUpperCase();
    }
    return h;
  }
  async function deflate(bytes) {
    if (!self.CompressionStream) return null;
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  }

  // pdf(pages, meta): a Blob, PDF/A-2b. pages: from encode(); meta: { title, author }
  async function pdf(pages, meta = {}) {
    // meta.step: in the background, waits for a quiet moment (or throws)
    const step = meta.step || (() => {});
    const enc = new TextEncoder();
    const parts = [], offsets = [];
    let len = 0;
    const put = (x) => { const b = typeof x === "string" ? latin1(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body, stream) => {
      offsets[n] = len;
      put(n + " 0 obj\n");
      if (stream) { put(body.replace(/>>\s*$/, "") + " /Length " + stream.length + " >>\nstream\n"); put(stream); put("\nendstream\nendobj\n"); } else put(body + "\nendobj\n");
    };
    const heads = headings(pages);
    const now = new Date(), author = String(meta.author || "").trim();
    // the name the user gave; for an unnamed scan, the main heading of the
    // first page that has one
    let main = null;
    for (const pg of pages) if ((main = mainHeading(pg))) break;
    const title = String(meta.named || !main ? meta.title || "Scan" : main.title);
    const subject = String(meta.subject || (heads.length > 1 ? heads.slice(0, 3).map((x) => x.title).join(" – ") : main ? main.title : ""));
    const keywords = ["Scan", "PDF"].concat(pages.some((p) => p.ocr && p.ocr.lines && p.ocr.lines.length) ? ["OCR"] : []).join(", ");
    const lang = String(meta.lang || "");
    const tz = -now.getTimezoneOffset(), tzs = (tz >= 0 ? "+" : "-") + String(Math.floor(Math.abs(tz) / 60)).padStart(2, "0") + ":" + String(Math.abs(tz) % 60).padStart(2, "0");
    const p2 = (v) => String(v).padStart(2, "0");
    const iso = now.getFullYear() + "-" + p2(now.getMonth() + 1) + "-" + p2(now.getDate()) + "T" + p2(now.getHours()) + ":" + p2(now.getMinutes()) + ":" + p2(now.getSeconds()) + tzs;
    const pdfDate = "D:" + iso.replace(/[-:T]/g, "").slice(0, 14) + tzs.replace(":", "'") + "'";
    const producer = "ScanDoc" + (meta.version ? " " + meta.version : ""), creator = "ScanDoc" + (meta.url ? " – " + meta.url : "");
    const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const xmp = enc.encode('<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n' +
      '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">\n' +
      "<pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>\n" +
      "<dc:format>application/pdf</dc:format>\n" +
      '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">' + xml(title) + "</rdf:li></rdf:Alt></dc:title>\n" +
      (author ? "<dc:creator><rdf:Seq><rdf:li>" + xml(author) + "</rdf:li></rdf:Seq></dc:creator>\n" : "") +
      (subject ? '<dc:description><rdf:Alt><rdf:li xml:lang="x-default">' + xml(subject) + "</rdf:li></rdf:Alt></dc:description>\n" : "") +
      (lang ? "<dc:language><rdf:Bag><rdf:li>" + xml(lang) + "</rdf:li></rdf:Bag></dc:language>\n" : "") +
      "<pdf:Keywords>" + xml(keywords) + "</pdf:Keywords>\n" +
      "<xmp:CreateDate>" + iso + "</xmp:CreateDate><xmp:ModifyDate>" + iso + "</xmp:ModifyDate><xmp:MetadataDate>" + iso + "</xmp:MetadataDate>\n" +
      "<xmp:CreatorTool>" + creator + "</xmp:CreatorTool><pdf:Producer>" + producer + "</pdf:Producer>\n" +
      "</rdf:Description></rdf:RDF></x:xmpmeta>\n" + " ".repeat(200) + '\n<?xpacket end="w"?>');
    const icc = iccSRGB();
    // 1 catalog, 2 pages, 3 metadata, 4 ICC, 5 info, 6 the empty glyph of
    // the text font, then per page: page, content, picture and, with text,
    // its font and ToUnicode map
    const layers = [];
    for (const pg of pages) { await step(); layers.push(textLayer(pg)); }
    let next = 7;
    const nums = layers.map((t) => { const n = next; next += t ? 5 : 3; return n; }), kids = nums;
    // the outline (bookmarks) from the headings: 1 root, then one per entry
    const outRoot = heads.length ? next : 0;
    if (heads.length) next += 1 + heads.length;
    put("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n");
    obj(1, "<< /Type /Catalog /Pages 2 0 R /Metadata 3 0 R" + (outRoot ? " /Outlines " + outRoot + " 0 R /PageMode /UseOutlines" : "") +
      (lang ? " /Lang " + pdfText(lang) : "") + " /ViewerPreferences << /DisplayDocTitle true >> /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB IEC61966-2.1) /Info (sRGB IEC61966-2.1) /DestOutputProfile 4 0 R >>] >>");
    obj(2, "<< /Type /Pages /Kids [" + kids.map((k) => k + " 0 R").join(" ") + "] /Count " + pages.length + " >>");
    obj(3, "<< /Type /Metadata /Subtype /XML >>", xmp);
    obj(4, "<< /N 3 >>", icc);
    obj(5, "<< /Title " + pdfText(title) + (author ? " /Author " + pdfText(author) : "") + (subject ? " /Subject " + pdfText(subject) : "") + " /Keywords " + pdfText(keywords) + " /Creator " + pdfText(creator) + " /Producer " + pdfText(producer) + " /CreationDate (" + pdfDate + ") /ModDate (" + pdfDate + ") >>");
    obj(6, "<< >>", latin1("500 0 d0"));
    for (let i = 0; i < pages.length; i++) {
      await step();
      const pg = pages[i], tl = layers[i], n = nums[i], dpi = pg.dpi || 300;
      const W = +(pg.w * 72 / dpi).toFixed(3), H = +(pg.h * 72 / dpi).toFixed(3);
      const raw = latin1("q " + W + " 0 0 " + H + " 0 0 cm /Im0 Do Q\n" + (tl ? tl.ops : "")), z = tl ? await deflate(raw) : null;
      const font = tl ? " /Font << /T1 " + (n + 3) + " 0 R >>" : "";
      obj(n, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + W + " " + H + "] /Resources << /XObject << /Im0 " + (n + 2) + " 0 R >>" + font + " >> /Contents " + (n + 1) + " 0 R >>");
      obj(n + 1, z ? "<< /Filter /FlateDecode >>" : "<< >>", z || raw);
      if (tl) {
        const c = tl.chars.length;
        obj(n + 3, "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 0 0] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << /g 6 0 R >> " +
          "/Encoding << /Type /Encoding /Differences [1" + " /g".repeat(c) + "] >> /FirstChar 1 /LastChar " + c + " /Widths [" + Array(c).fill(500).join(" ") + "] " +
          "/Resources << >> /ToUnicode " + (n + 4) + " 0 R >>");
        obj(n + 4, "<< >>", latin1(toUnicode(tl.chars)));
      }
      const fax = pg.kind === "bits" && (pg.g4 || await g4From(pg));
      const img = fax && fax.length < pg.bytes.length
        ? "<< /Type /XObject /Subtype /Image /Width " + pg.w + " /Height " + pg.h + " /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns " + pg.w + " /Rows " + pg.h + " /BlackIs1 false >> >>"
        : pg.kind === "bits"
        ? "<< /Type /XObject /Subtype /Image /Width " + pg.w + " /Height " + pg.h + " /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode >>"
        : "<< /Type /XObject /Subtype /Image /Width " + pg.w + " /Height " + pg.h + " /ColorSpace /" + (pg.comps === 1 ? "DeviceGray" : "DeviceRGB") + " /BitsPerComponent 8 /Filter /DCTDecode >>";
      obj(n + 2, img, fax && fax.length < pg.bytes.length ? fax : pg.bytes);
    }
    if (outRoot) {
      const id = (i) => outRoot + 1 + i;
      const tops = heads.map((x, i) => i).filter((i) => heads[i].level === 1);
      const kidsOf = (t) => { const out = []; for (let j = t + 1; j < heads.length && heads[j].level === 2; j++) out.push(j); return out; };
      // level-2 entries before the first level-1 one stay at the top
      const roots = heads.map((x, i) => i).filter((i) => heads[i].level === 1 || !tops.some((t) => t < i));
      const item = (i, parent, sibs) => {
        const x = heads[i], pg = pages[x.page], k = 72 / ((pg.ocr && pg.ocr.dpi) || pg.dpi || 300), y = turnOf(pg) ? +(pg.h * 72 / (pg.dpi || 300)).toFixed(2) : +(((pg.ocr && pg.ocr.h) || pg.h) * k - x.y * k + 6).toFixed(2), kids = x.level === 1 ? kidsOf(i) : [];
        const at = sibs.indexOf(i);
        obj(id(i), "<< /Title " + pdfText(x.title) + " /Parent " + parent + " 0 R" + (at > 0 ? " /Prev " + id(sibs[at - 1]) + " 0 R" : "") + (at < sibs.length - 1 ? " /Next " + id(sibs[at + 1]) + " 0 R" : "") +
          (kids.length ? " /First " + id(kids[0]) + " 0 R /Last " + id(kids[kids.length - 1]) + " 0 R /Count " + kids.length : "") +
          " /Dest [" + nums[x.page] + " 0 R /XYZ 0 " + y + " 0] >>");
        kids.forEach((c) => item(c, id(i), kids));
      };
      obj(outRoot, "<< /Type /Outlines /First " + id(roots[0]) + " 0 R /Last " + id(roots[roots.length - 1]) + " 0 R /Count " + roots.length + " >>");
      roots.forEach((i) => item(i, outRoot, roots));
    }
    const size = next;
    const xref = len;
    let x = "xref\n0 " + size + "\n0000000000 65535 f\r\n";
    for (let i = 1; i < size; i++) x += String(offsets[i]).padStart(10, "0") + " 00000 n\r\n";
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    put(x + "trailer\n<< /Size " + size + " /Root 1 0 R /Info 5 0 R /ID [<" + id + "> <" + id + ">] >>\nstartxref\n" + xref + "\n%%EOF\n");
    return new Blob(parts, { type: "application/pdf" });
  }
  function latin1(s) {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255;
    return b;
  }
  // a text string: ASCII as it is, anything else as UTF-16BE (hex)
  function pdfText(s) {
    if (/^[\x20-\x7e]*$/.test(s)) return "(" + s.replace(/[\\()]/g, (c) => "\\" + c) + ")";
    return "<FEFF" + utf16(s) + ">";
  }

  // a page stored before G4 (or without it): coded now from its bits
  async function g4From(pg) {
    if (!self.DecompressionStream) return null;
    const bits = new Uint8Array(await new Response(new Blob([pg.bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    return g4(bits, pg.w, pg.h);
  }
  // ocrImage(page): the page as Tesseract reads it: the JPEG as it is, the
  // black-and-white page as a binary PBM (1 = black; Leptonica reads it).
  async function ocrImage(pg) {
    if (pg.kind !== "bits") return new Blob([pg.bytes], { type: "image/jpeg" });
    const bits = new Uint8Array(await new Response(new Blob([pg.bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    for (let i = 0; i < bits.length; i++) bits[i] = ~bits[i];
    return new Blob([latin1("P4\n" + pg.w + " " + pg.h + "\n"), bits], { type: "image/x-portable-bitmap" });
  }

  self.Scan = { page, bitmap, headings, detect, fallback, order, render, flatten, finish, encode, pdf, ocrImage, iccSRGB, outSize, aspect, homography, paper, fitDpi, lightness, g4 };
})();
