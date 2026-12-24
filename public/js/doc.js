// doc.js – the open document: its pages and name, storing it, making its
// pages (scan.js' page, in a worker) and reading their text (ocr.js).
(function () {
  "use strict";

  const App = window.App;
  const {
    S, toast, t, Scan, TT, nextFrame, h, PHONE, modal, busy,
  } = App;
  // ------------------------------------------------------------ the document
  // Doc.pages: { id, src (the photo), q (corners), rot, mode, dpi, out (the
  // finished page: scan.js encode() plus ocr), view, thumb (object URLs) }
  // A page of a finished PDF has pdf: { src, i } instead of a photo, corners
  // and look (pdfedit.js). Doc.pdfName: the name an opened PDF came with
  const Doc = { name: null, pages: [], cur: 0, saidLow: false };
  // The name from the pattern in the settings: {YYYY} {MM} {DD} {hh} {mm}
  // and a counter {n} (001, 002 …). The counter counts on once a PDF leaves
  // the app, and starts again when the rest of the name changes (a new day).
  // Doc.auto: { key, n } while the name is the pattern's (not renamed)
  const NAME_DEF = "ScanDoc_{YYYY}-{MM}-{DD}_{n}";
  const pad = (v, k = 2) => String(v).padStart(k, "0");
  const fillName = (pat, d, n) => pat.replace(/\{(YYYY|MM|DD|hh|mm|n)\}/g, (m, k) => ({ YYYY: d.getFullYear(), MM: pad(d.getMonth() + 1), DD: pad(d.getDate()), hh: pad(d.getHours()), mm: pad(d.getMinutes()), n: n == null ? "#" : pad(n, 3) })[k]);
  const cleanName = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "ScanDoc";
  const lastNo = (key) => { const s = Store.get("nameNo", null); return s && s.key === key ? s.n : 0; };
  // the name by the pattern in the settings, with the next number
  function stdName() {
    const d = new Date(), key = fillName(S.namePat, d), n = lastNo(key) + 1;
    return { name: cleanName(fillName(S.namePat, d, n)), auto: { key, n } };
  }
  function defName() { const x = stdName(); Doc.auto = x.auto; return x.name; }
  const docName = () => Doc.name || (Doc.name = defName());
  // the counter of 1.0 (per day, default name only)
  { const old = Store.get("scanNo", null); if (old && !Store.get("nameNo", null)) Store.set("nameNo", { key: "ScanDoc_" + old.day + "_#", n: old.n }); }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  let saveT = 0;
  // What could not be stored (storage full, private mode) stays in memory
  // only: said once per document, and the app does not reload by itself then
  const Kept = { bad: new Set(), said: false };
  function notStored() { if (Kept.said) return; Kept.said = true; toast(t("storeFailed"), "err", 10000); }
  async function storePage(p) {
    const ok = await Store.savePage(p);
    if (ok) { Kept.bad.delete(p.id); App.keepStorage(); } else { Kept.bad.add(p.id); if (Doc.pages.includes(p)) notStored(); }
    return ok;
  }
  async function storeDoc() {
    const ok = await Store.saveDoc(Doc);
    if (!ok && Doc.pages.length) notStored();
    App.badge();
    return ok;
  }
  // The photo in the corner editor is kept too: the phone may end the app
  // meanwhile (a call). left: one found at the start and not used yet; it
  // stays while newer photos come and go. One after the other
  const Shot = { left: null, last: Promise.resolve() };
  function keepShot(src) { Shot.last = Shot.last.then(() => Store.saveShot(src || Shot.left)).then(App.badge); return Shot.last; }
  function docExported() { clearTimeout(saveT); saveT = 0; Doc.exported = true; storeDoc(); }
  // everything stored? (before a reload; tries again what failed)
  async function storeAll() {
    clearTimeout(saveT); saveT = 0;
    if (!Doc.pages.length) return true;
    for (const p of Doc.pages) if (Kept.bad.has(p.id)) await storePage(p);
    return await storeDoc() && !Doc.pages.some((p) => Kept.bad.has(p.id));
  }
  const saveDoc = () => { Doc.exported = false; clearTimeout(saveT); saveT = setTimeout(() => { saveT = 0; storeDoc(); }, 200); };
  function clearDoc() {
    for (const p of Doc.pages) for (const u of [p.view, p.thumb, p.full]) if (u) URL.revokeObjectURL(u);
    clearTimeout(saveT); saveT = 0;
    Doc.pages = []; Doc.cur = 0; Doc.name = null; Doc.auto = null; Doc.exported = false; Doc.pdfName = null;
    App.pdfFree();
    Doc.saidLow = false;
    Kept.bad.clear(); Kept.said = false;
    Store.clear().then(App.badge);
  }
  addEventListener("pagehide", () => { if (saveT) { clearTimeout(saveT); Store.saveDoc(Doc); } });

  const bitmap = (src) => Scan().bitmap(src);
  // the image work of a page (scan.js' page) in a worker; on this thread
  // where the browser has no worker canvas, or when the worker fails
  const Maker = { w: null, n: 0, wait: new Map(), off: !window.Worker || !window.OffscreenCanvas };
  function inWorker(job) {
    return new Promise((ok, fail) => {
      if (!Maker.w) {
        const url = "js/scan-worker.js";
        Maker.w = new Worker(TT ? TT.createScriptURL(url) : url);
        Maker.w.onmessage = (ev) => { const { n, res, error } = ev.data, x = Maker.wait.get(n); Maker.wait.delete(n); if (x) { if (res) x.ok(res); else x.fail(new Error(error)); } };
        Maker.w.onerror = () => { Maker.off = true; Maker.w.terminate(); Maker.w = null; for (const x of Maker.wait.values()) x.fail(new Error("worker")); Maker.wait.clear(); };
      }
      const n = ++Maker.n;
      Maker.wait.set(n, { ok, fail });
      Maker.w.postMessage({ n, job });
    });
  }
  async function makePage(job) {
    if (!Maker.off) try { return await inWorker(job); } catch { /* here, then */ }
    await nextFrame();
    return Scan().page(job);
  }
  // Pages are made one after the other, whoever asks (a turn by hand, the
  // automatic turn in the background, a new look)
  const Making = { last: Promise.resolve(), n: 0 };
  function renderPage(p) {
    Making.n++;
    const run = Making.last.then(() => renderNow(p)).finally(() => { Making.n--; });
    Making.last = run.catch(() => {});
    return run;
  }
  // what the text of a page was read from (new corners: read anew)
  const textKey = (p) => JSON.stringify(p.card ? p.card.map((c) => [c.q, c.rot]) : p.q);
  // until every page is as asked for
  async function pagesMade() { while (Making.n) await Making.last; }
  // a page made from its photo, corners, turn and look
  async function renderNow(p) {
    if (p.pdf) return App.pdfTurned(p);
    p.dpi = S.dpi; p.paper = S.paper;
    const q = p.q, rot = p.rot, inv = !!p.inv;
    const r = await makePage({ id: p.id, src: p.src, q, rot, mode: p.mode, inv, dpi: p.dpi, paper: p.paper, card: p.card || null });
    p.ar = r.ar;
    if (p.card) p.dark = false;
    if (p.dark == null) p.dark = r.light < 90;
    p.out = r.out;
    p.out.inv = inv;
    // the page's text is read once: a new look, turn or resolution keeps it
    // (scan.js turns and scales it into the page); new corners read anew
    if (!p.noText && p.text && p.textKey === textKey(p) && inv === !!p.text.inv) p.out.ocr = p.text;
    p.viewBlob = r.viewBlob;
    p.thumbBlob = r.thumbBlob;
    p.wide = r.wide;
    urls(p);
    storePage(p);
    saveDoc();
    ocrStart(p);
    if (!S.ocr) p.turnP = turnCheck(p).catch(() => false);
  }
  // the page as it goes into the PDF, every pixel at the set resolution
  // (JPEG; black and white as PNG): for the full-screen view and to save
  async function pageBlob(p, keep) {
    const o = p.out;
    if (!o || !o.bytes) return null;
    if (p.fullBlob && p.fullFor === o) return p.fullBlob;
    let blob;
    if (p.pdf) blob = (await App.pdfPicture(p, 2600)).blob;
    else if (o.kind === "jpeg") blob = new Blob([o.bytes], { type: "image/jpeg" });
    else {
      const raw = new Uint8Array(await new Response(new Blob([o.bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
      const row = (o.w + 7) >> 3, c = h("canvas", { width: o.w, height: o.h }), g = c.getContext("2d"), im = g.createImageData(o.w, o.h), d = im.data;
      for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) {
        const v = raw[y * row + (x >> 3)] & (0x80 >> (x & 7)) ? 255 : 0, i = (y * o.w + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
      }
      g.putImageData(im, 0, 0);
      blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
      c.width = c.height = 0;
    }
    if (p.out !== o || !blob) return null;
    if (keep) { // kept for the full-screen view (one copy, not for every page saved)
      if (p.full) URL.revokeObjectURL(p.full);
      p.full = null; p.fullBlob = blob; p.fullFor = o;
    }
    return blob;
  }
  async function sharpView(p) {
    if (p.full && p.fullFor === p.out) return p.full;
    const blob = await pageBlob(p, true);
    if (!blob || p.fullFor !== p.out) return null;
    p.full = URL.createObjectURL(blob);
    return p.full;
  }
  // a page as a file, as scanned
  async function pageFile(p, i) {
    const base = docName() + "_" + pad(i + 1, 2);
    await pagesMade();
    const b = await pageBlob(p);
    return b ? new File([b], base + (b.type === "image/png" ? ".png" : ".jpg"), { type: b.type }) : null;
  }
  // the photos a page was made from (two for both sides of a card)
  function photoFiles(p, i) {
    if (p.pdf) return [];
    return (p.card || [p]).map((c, k) => {
      const b = c.src, type = b.type || "image/jpeg", ext = type.split("/")[1].replace("jpeg", "jpg");
      return new File([b], docName() + "_" + pad(i + 1, 2) + (p.card ? "ab"[k] : "") + "." + ext, { type });
    });
  }
  // the words of a page, as lines; a wide gap between lines: an empty line
  function pageText(p) {
    if (p && p.pdf) return p.pdfText || "";
    const lines = (S.ocr && p && p.out && p.out.ocr && p.out.ocr.lines) || [];
    return lines.map((l, i) => { const b = lines[i - 1]; return (b && l.y - (b.y + b.h) > Math.max(l.h, b.h) * 0.9 ? "\n" : "") + l.words.map((w) => w.t).join(" "); }).join("\n");
  }
  // pictures saved (never the share sheet: only "Share" shares). A phone
  // gets each picture as its own download (they show as pictures there); a
  // computer one download, several in a ZIP
  // say(i, n): each file as it goes; several get time to be read about
  async function saveFiles(files, zipName, say, zip = !PHONE) {
    files = files.filter(Boolean);
    if (!files.length) return;
    if (files.length === 1 || !zip) {
      for (const [i, f] of files.entries()) { if (say) say(i + 1, files.length); App.download(f, f.name); await new Promise((r) => setTimeout(r, say && files.length < 4 ? 1200 : 400)); }
      return;
    }
    App.download(await window.Zip(files.map((f) => ({ name: f.name, blob: f }))), zipName);
  }
  // all pages as pictures (after the PDF left the app)
  async function pagesAsImages() {
    const v = await modal({ title: t("pagesAsImages"), body: h("p", { text: t("imagesText") }), buttons: [
      { label: t("imgScanned"), kind: "primary", value: "scan", icon: "doc" }, { label: t("imgPhotos"), kind: "tonal", value: "photo", icon: "picture" }] });
    if (!v) return;
    const files = [];
    try {
      for (let i = 0; i < Doc.pages.length; i++) {
        busy(true, t("imagesMaking"), { progress: i / Doc.pages.length });
        if (v === "photo" && !Doc.pages[i].pdf) files.push(...photoFiles(Doc.pages[i], i)); else files.push(await pageFile(Doc.pages[i], i));
      }
    } finally { busy(false); }
    await saveFiles(files, docName() + ".zip");
  }
  function urls(p) {
    for (const u of [p.view, p.thumb, p.full]) if (u) URL.revokeObjectURL(u);
    p.full = p.fullFor = p.fullBlob = null;
    p.view = p.viewBlob ? URL.createObjectURL(p.viewBlob) : "";
    p.thumb = p.thumbBlob ? URL.createObjectURL(p.thumbBlob) : "";
  }

  // ------------------------------------------------------------ text (OCR)
  // With "Recognise text" on, every page is read in the background as soon
  // as it is made (one at a time, while scanning goes on). The words stay
  // with the page's picture; a new look or turn reads it again. The PDF
  // waits for what is still being read.
  const Ocr = { wait: new Set(), paint: null };
  // once per page (not after a turn by hand): is the text upright? A quick
  // read of the small picture in four turns; also without text recognition
  async function turnCheck(p, out = p.out) {
    if (!S.autoRotate || p.autoRot || !p.viewBlob || !window.OCR || !window.OCR.orient || !window.Tesseract) return false;
    p.autoRot = true;
    let k = 0;
    try { k = await window.OCR.orient(p.viewBlob); } catch { k = 0; }
    // turned by hand meanwhile (perhaps still being made): that one counts
    if (!k || !Doc.pages.includes(p) || p.out !== out || p.rot !== (out.rot || 0)) { if (Doc.pages.includes(p)) storePage(p); return false; }
    p.rot = (p.rot + k) % 4;
    await renderPage(p);
    if (App.pagesView.paint) App.pagesView.paint();
    toast(t("autoTurned"), "", 2500);
    return true;
  }
  // now: also a dark page whose invert offer is still open (the PDF waits)
  function ocrStart(p, now) {
    const out = p.out, key = textKey(p);
    if (p.noText && out) { out.ocr = { lines: [] }; return null; } // its text was deleted
    if (!S.ocr || !out || out.ocr || out.ocrP || out.ocrFailed || !window.OCR || !window.Tesseract) return out && out.ocrP;
    // a dark page: read once it is clear whether it is inverted
    if (p.dark && !p.inv && !p.darkDone && !now) { clearTimeout(p.darkT); p.darkT = setTimeout(() => { p.darkDone = true; ocrStart(p); }, 9000); return null; }
    // still being read for an earlier picture of the same page: that result
    if (p.textP && p.textKey === key) {
      out.ocrP = p.textP.then((r) => { out.ocr = r || { lines: [] }; });
      return out.ocrP;
    }
    Ocr.wait.add(out);
    out.progress = 0;
    out.ocrP = (async () => {
      if (await (p.turnP = turnCheck(p, out).catch(() => false))) { // turned: the new picture is read on its own
        const r = await p.out.ocrP;
        out.ocr = p.out.ocr || r || { lines: [] };
        return;
      }
      p.textKey = key;
      p.textP = window.OCR.read(out, (f) => { out.progress = f; if (Ocr.paint) Ocr.paint(); })
        .then((r) => ({ w: out.w, h: out.h, dpi: out.dpi, ...r, rot: out.rot || 0, inv: out.inv == null ? !!p.inv : out.inv }));
      const read = await p.textP, text = p.noText ? { lines: [] } : read;
      p.textP = null;
      if (p.textKey === key) p.text = text;
      out.ocr = text;
      if (p.out !== out && p.out && p.textKey === key && !p.out.ocr) p.out.ocr = text; // turned meanwhile
      if (Doc.pages.includes(p)) storePage(p);
    })().catch(() => { out.ocrFailed = true; p.textP = null; }).finally(() => {
      Ocr.wait.delete(out);
      if (Ocr.paint) Ocr.paint();
    });
    if (Ocr.paint) Ocr.paint();
    return out.ocrP;
  }
  // the recognised text of scanned pages deleted: they are pictures only, also
  // after another turn, look or crop. Gives back a way to undo it
  function dropText(pages) {
    const was = pages.map((p) => [p, p.text, p.textKey]);
    for (const p of pages) { p.noText = true; p.text = null; if (p.out) p.out.ocr = { lines: [] }; storePage(p); }
    return () => { for (const [p, text, key] of was) if (Doc.pages.includes(p)) { p.text = text; p.textKey = key; readAgain([p]); } };
  }
  // and read again (or taken from what is still known)
  function readAgain(pages) {
    for (const p of pages) {
      p.noText = false;
      if (p.out) { p.out.ocr = p.out.ocrP = null; p.out.ocrFailed = false; if (p.text && p.textKey === textKey(p) && !!p.inv === !!p.text.inv) p.out.ocr = p.text; else ocrStart(p, true); }
      storePage(p);
    }
  }
  const ocrPending = (outs) => outs.filter((o) => o.ocrP && !o.ocr && !o.ocrFailed);

  Object.assign(App, {
    bitmap, Doc, renderPage, urls, storePage, saveDoc, clearDoc, pageFile, photoFiles, pageText, docName, stdName,
    sharpView, Ocr, Making, pagesMade, ocrStart, ocrPending, dropText, readAgain, lastNo, docExported,
    pagesAsImages, saveFiles, newId, Shot, keepShot, cleanName, fillName, NAME_DEF, storeAll,
  });
})();
