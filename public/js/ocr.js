// ocr.js – text recognition in the browser with tesseract.js (WebAssembly),
// German + English models (tessdata_fast), all self-hosted in vendor/tesseract.
// One worker, one page at a time; closed after a minute idle (~100 MB).
// OCR.read(page, onProgress) → { lines: [{ x, y, w, h, words: [...] }] } in
// page pixels, as scan.js' textLayer expects. Words < 30 % confidence are dropped.
(function () {
  "use strict";

  const LANGS = ["deu", "eng"];
  const base = () => new URL("vendor/tesseract/", document.baseURI).href;
  // WebAssembly SIMD (all current browsers): the faster core; the service
  // worker makes the same test to keep the matching core offline (sw.js)
  const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  const simd = () => { try { return WebAssembly.validate(SIMD_TEST); } catch { return false; } };
  const coreFile = () => base() + "core/" + (simd() ? "tesseract-core-simd-lstm.wasm.js" : "tesseract-core-lstm.wasm.js");

  let worker = null, starting = null, beat = null, idleT = 0, chain = Promise.resolve(), onLog = null;
  async function getWorker() {
    clearTimeout(idleT);
    if (worker) return worker;
    if (!starting) {
      if (!window.Tesseract) throw new Error("ocr_missing");
      starting = window.Tesseract.createWorker(LANGS, 1 /* OEM.LSTM_ONLY */, {
        workerPath: base() + "worker.min.js",
        corePath: coreFile(),
        langPath: base() + "lang",
        workerBlobURL: false, // a blob: worker would need a looser CSP
        cacheMethod: "none", // the service worker keeps the files offline
        gzip: true,
        logger: (m) => { if (beat) beat(); if (onLog) onLog(m); },
        errorHandler: () => {},
      }).then((w) => {
        if (starting !== mine) { w.terminate(); throw new Error("ocr_stopped"); } // given up meanwhile
        worker = w;
        return w;
      }, (e) => { if (starting === mine) starting = null; throw e; });
      const mine = starting;
    }
    return starting;
  }
  function idle() {
    clearTimeout(idleT);
    idleT = setTimeout(async () => {
      const w = worker;
      worker = null; starting = null;
      if (w) try { await w.terminate(); } catch { /* */ }
    }, 60000);
  }

  // A worker that no longer answers (the system may end it for its memory)
  // must not hold up the pages after it, and the PDF: without any sign of
  // life for 90 s it is given up, and the next page starts a new one.
  // Counted in ticks, so a phone that was asleep does not count
  const TICK = 5000, TICKS = 18;
  function inTime(job) {
    return new Promise((ok, fail) => {
      let n = 0;
      beat = () => { n = 0; };
      const tick = setInterval(() => {
        if (++n < TICKS) return;
        const w = worker;
        worker = null; starting = null;
        end();
        if (w) try { Promise.resolve(w.terminate()).catch(() => {}); } catch { /* */ }
        fail(new Error("ocr_timeout"));
      }, TICK);
      const end = () => { clearInterval(tick); beat = null; };
      job().then((r) => { end(); ok(r); }, (e) => { end(); fail(e); });
    });
  }

  // the page's picture as Tesseract reads it (scan.js: JPEG or PBM); a
  // photo page above 220 dpi is read smaller: as good, and much quicker.
  // The words come in the frame read: { lines, w, h, dpi }
  const OCR_DPI = 220;
  async function smaller(page) {
    const img = await window.Scan.ocrImage(page), dpi = page.dpi || 300;
    if (page.kind === "bits" || dpi <= OCR_DPI * 1.1) return { img, w: page.w, h: page.h, dpi };
    const bm = await createImageBitmap(img), k = OCR_DPI / dpi, c = document.createElement("canvas");
    c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(bm, 0, 0, c.width, c.height);
    bm.close();
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    return { img: blob, w: c.width, h: c.height, dpi: OCR_DPI };
  }
  async function read(page, onProgress) {
    const run = chain.then(async () => {
      const { img, w: fw, h: fh, dpi } = await smaller(page);
      onLog = (m) => {
        if (!onProgress) return;
        if (m.status === "recognizing text") onProgress(0.15 + 0.85 * (m.progress || 0));
        else if (/loading|initializ/i.test(m.status || "")) onProgress(0.15 * (m.progress || 0));
      };
      try {
        const r = await inTime(async () => {
          const w = await getWorker();
          await w.setParameters({ user_defined_dpi: String(dpi), preserve_interword_spaces: "1" });
          return w.recognize(img, {}, { text: false, blocks: true });
        });
        return { ...toLines(r.data), w: fw, h: fh, dpi };
      } finally { onLog = null; idle(); }
    });
    chain = run.catch(() => {});
    return run;
  }
  // how well a page reads: real words (3+ letters) read with confidence,
  // lying flat (wider than tall: text on its side may be read as upright
  // columns). Text on its side or upside down reads as a few unsure scraps
  function quality(data) {
    let good = 0, all = 0;
    for (const w of (data && data.words) || allWords(data)) {
      const t = (w.text || "").trim();
      if (!t) continue;
      all++;
      const b = w.bbox;
      if (w.confidence >= 70 && /\p{L}{3,}/u.test(t) && (!b || b.x1 - b.x0 > b.y1 - b.y0)) good++;
    }
    return { good, all };
  }
  const allWords = (data) => ((data && data.blocks) || []).flatMap((b) => (b.paragraphs || []).flatMap((p) => (p.lines || []).flatMap((l) => l.words || [])));
  function toLines(data) {
    const lines = [];
    for (const b of (data && data.blocks) || []) for (const par of b.paragraphs || []) for (const ln of par.lines || []) {
      const words = [];
      for (const w of ln.words || []) {
        const t = (w.text || "").trim();
        if (!t || w.confidence < 30) continue;
        if (!words.length && /^[|!]+$/.test(t)) continue; // a page edge read as a bar
        const { x0, y0, x1, y1 } = w.bbox;
        words.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, t });
      }
      if (!words.length) continue;
      const { x0, y0, x1, y1 } = ln.bbox;
      // rh: Tesseract's row height (from its baseline model): the font size
      // without stray marks, for finding headings
      const rh = ln.rowAttributes && ln.rowAttributes.rowHeight;
      lines.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, rh: rh > 0 ? rh : undefined, words });
    }
    return { lines, q: quality(data) };
  }
  // the page's turn (quarter turns clockwise) at which its text reads best:
  // the small picture read upright, on both sides and upside down. 0 unless
  // another turn reads clearly better
  async function orient(blob) {
    const run = chain.then(async () => {
      const bm = await createImageBitmap(blob);
      const k1 = Math.min(1, 1000 / Math.max(bm.width, bm.height)); // small: quick
      try {
        const w = await inTime(async () => {
          const x = await getWorker();
          await x.setParameters({ user_defined_dpi: "110" });
          return x;
        });
        const score = [0, 0, 0, 0];
        const read = async (k) => {
          const turned = k % 2 === 1, bw = Math.round(bm.width * k1), bh = Math.round(bm.height * k1), c = document.createElement("canvas");
          c.width = turned ? bh : bw; c.height = turned ? bw : bh;
          const g = c.getContext("2d");
          g.translate(c.width / 2, c.height / 2); g.rotate(k * Math.PI / 2); g.drawImage(bm, -bw / 2, -bh / 2, bw, bh);
          const img = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.9));
          const r = await inTime(() => w.recognize(img, {}, { text: false, blocks: true }));
          return (score[k] = quality(r.data).good);
        };
        if (await read(0) >= 25) return 0; // plainly upright
        // upside down first (the common slip), sideways only if neither reads
        if (await read(2) < 25) { await read(1); await read(3); }
        const best = score.indexOf(Math.max(...score));
        return best && score[best] >= 8 && score[best] >= 2 * score[0] ? best : 0;
      } finally { bm.close(); idle(); }
    });
    chain = run.catch(() => {});
    return run;
  }
  window.OCR = { read, orient, langs: LANGS, simd };
})();
