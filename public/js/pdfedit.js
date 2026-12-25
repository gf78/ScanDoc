// pdfedit.js – pages of finished PDFs in the document, beside scanned ones.
// Such a page points to its PDF and is copied as it is (text, fonts,
// pictures, links): nothing is made a picture. pdf.js draws and copies the
// pages; the turns are written here, as an addition at the end of the file.
(function () {
  "use strict";

  const App = window.App;
  const {
    h, t, toast, modal, busy, Doc, LANG, storePage, saveDoc, clearDoc, urls, docName, newId,
  } = App;

  // ------------------------------------------------------------ pdf.js, once needed
  let lib = null;
  async function pdfjs() {
    if (lib) return lib;
    if (!Math.sumPrecise) Math.sumPrecise = (list) => { let s = 0; for (const x of list) s += x; return s; };
    const m = await import(new URL("vendor/pdfjs/pdf.min.mjs", document.baseURI).href);
    m.GlobalWorkerOptions.workerSrc = new URL("js/pdf-worker.js", document.baseURI).href;
    return (lib = m);
  }
  async function openDoc(data) {
    const m = await pdfjs();
    const task = m.getDocument({ data, isEvalSupported: false, wasmUrl: new URL("vendor/pdfjs/wasm/", document.baseURI).href });
    return { task, doc: await task.promise };
  }

  // ------------------------------------------------------------ the PDFs behind the pages
  // src: { id, blob, name, n (pages), signed, open }; page.pdf: { src, i }.
  // Opened when first needed, closed with the document
  const opened = new Set();
  function openSrc(src) {
    if (!src.open) {
      opened.add(src);
      src.open = src.blob.arrayBuffer().then((b) => openDoc(new Uint8Array(b)));
      src.open.catch(() => shut(src));
    }
    return src.open;
  }
  function shut(src) { const o = src.open; src.open = null; opened.delete(src); if (o) o.then((x) => x.task.destroy()).catch(() => {}); }
  const pdfFree = () => { for (const s of [...opened]) shut(s); };

  // ------------------------------------------------------------ writing
  const latin = (b) => { let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return s; };
  const bytes = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
  const str = (s) => { let x = "<FEFF"; for (let i = 0; i < s.length; i++) x += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase(); return x + ">"; };
  // The new file as pdf.js writes it ends with a cross-reference stream. An
  // incremental update (PDF 32000-1, 7.5.6) replaces single objects: the
  // page dictionaries that turn, and the document information.
  // turns: [{ num, deg }], info: { Title, Author, … }
  function addUpdate(file, turns, info) {
    const s = latin(file), prev = +(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(s) || [])[1];
    const head = prev ? /^\d+ 0 obj\s*(<<[\s\S]*?>>)\s*stream/.exec(s.slice(prev, prev + 4000)) : null;
    if (!head) throw new Error("xref");
    const get = (re) => (re.exec(head[1]) || [])[1];
    const size = +get(/\/Size (\d+)/), root = get(/\/Root (\d+ \d+ R)/), infoNum = +get(/\/Info (\d+) \d+ R/) || size;
    if (!size || !root || /\/Encrypt/.test(head[1])) throw new Error("trailer");
    let out = "\n";
    const at = new Map(), put = (n, body) => { at.set(n, file.length + out.length); out += n + " 0 obj\n" + body + "\nendobj\n"; };
    for (const { num, deg } of turns) {
      // the page's dictionary (its entries come in any order; the same bytes
      // inside a picture would not be a page)
      const mark = "\n" + num + " 0 obj\n";
      let old = "";
      for (let i = s.indexOf(mark); i >= 0 && !old; i = s.indexOf(mark, i + 1)) {
        const from = i + mark.length, j = s.indexOf("\nendobj", from), x = j < 0 ? "" : s.slice(from, j);
        if (x.startsWith("<<") && x.trimEnd().endsWith(">>") && /\/Type\s*\/Page\b/.test(x)) old = x;
      }
      if (!old) throw new Error("page");
      // (whether the page stands as asked is read back below)
      const now = /\/Rotate -?\d+/.test(old) ? old.replace(/\/Rotate -?\d+/, "/Rotate " + deg) : old.replace("<<", "<< /Rotate " + deg);
      put(num, now);
    }
    put(infoNum, "<< " + Object.entries(info).filter((x) => x[1]).map(([k, v]) => "/" + k + " " + (k.endsWith("Date") ? "(" + v + ")" : str(String(v)))).join(" ") + " >>");
    // the table: [type, offset (4 bytes), generation] per object, itself too
    const self = Math.max(size, infoNum + 1), start = file.length + out.length;
    at.set(self, start);
    const nums = [...at.keys()].sort((x, y) => x - y), rows = nums.map((n) => { const o = at.get(n); return String.fromCharCode(1, (o >>> 24) & 255, (o >>> 16) & 255, (o >>> 8) & 255, o & 255, 0); }).join("");
    const id = get(/\/ID (\[(?:\s*(?:<[0-9A-Fa-f]*>))+\s*\])/); // left out when it is not plain hex
    out += self + " 0 obj\n<< /Type /XRef /Size " + (self + 1) + " /Root " + root + " /Info " + infoNum + " 0 R /Prev " + prev + (id ? " /ID " + id : "") +
      " /W [1 4 1] /Index [" + nums.map((n) => n + " 1").join(" ") + "] /Length " + rows.length + " >>\nstream\n" + rows + "\nendstream\nendobj\nstartxref\n" + start + "\n%%EOF\n";
    return new Blob([file, bytes(out)], { type: "application/pdf" });
  }

  // pages: [{ src, i (its page there), turn (degrees added) }]
  async function write(pages) {
    // the first real PDF is the base (its title, author and dates stay); the scans join it
    const srcs = [...new Set(pages.map((p) => p.src))].sort((x, y) => !!x.temp - !!y.temp), base = await openSrc(srcs[0]);
    // a page that is there twice comes from its PDF once more: pdf.js takes each page of a file only once
    const infos = (await Promise.all(srcs.map(async (src) => {
      const rounds = [], times = new Map();
      for (const x of pages.map((p, at) => ({ p, at })).filter((x) => x.p.src === src).sort((x, y) => x.p.i - y.p.i || x.at - y.at)) {
        const k = times.get(x.p.i) || 0;
        times.set(x.p.i, k + 1);
        (rounds[k] = rounds[k] || []).push(x);
      }
      return Promise.all(rounds.map(async (list, k) => ({ document: src === srcs[0] && !k ? null : new Uint8Array(await src.blob.arrayBuffer()), includePages: list.map((x) => x.p.i), pageIndices: list.map((x) => x.at) })));
    }))).flat();
    const file = await base.doc.extractPages(infos);
    if (!file) throw new Error("extract");
    // which object each new page is, and how it stands
    let x = await openDoc(file.slice());
    const turns = [];
    try {
      if (x.doc.numPages !== pages.length) throw new Error("pages");
      for (const [i, p] of pages.entries()) if (p.turn % 360) { const pg = await x.doc.getPage(i + 1); turns.push({ num: pg.ref.num, deg: (pg.rotate + p.turn) % 360, page: i + 1 }); }
    } finally { x.task.destroy().catch(() => {}); }
    const was = ((await base.doc.getMetadata().catch(() => null)) || {}).info || {}, d = new Date(), z = (v) => String(v).padStart(2, "0");
    const now = "D:" + d.getUTCFullYear() + z(d.getUTCMonth() + 1) + z(d.getUTCDate()) + z(d.getUTCHours()) + z(d.getUTCMinutes()) + z(d.getUTCSeconds()) + "Z";
    const born = /^D:[\d+\-Z']+$/.test(was.CreationDate || "") ? was.CreationDate : now;
    const blob = addUpdate(file, turns, { Title: was.Title, Author: was.Author, Subject: was.Subject, Keywords: was.Keywords, Creator: was.Creator, Producer: "ScanDoc", CreationDate: born, ModDate: now });
    // read again before it leaves the app: every page there and as shown
    x = await openDoc(new Uint8Array(await blob.arrayBuffer()));
    try {
      if (x.doc.numPages !== pages.length) throw new Error("pages");
      for (const u of turns) if ((await x.doc.getPage(u.page)).rotate !== u.deg) throw new Error("turn");
    } finally { x.task.destroy().catch(() => {}); }
    return blob;
  }

  // ------------------------------------------------------------ pages of a PDF in the document
  // a PDF as a source of pages; else why not: "locked" or "bad"
  async function source(blob, name) {
    const src = { id: newId(), blob: new Blob([blob], { type: "application/pdf" }), name, n: 0, signed: false, open: null };
    try {
      const { doc } = await openSrc(src);
      if (await doc.getPermissions()) { shut(src); return "locked"; } // protected against changes: left as it is
      const fields = (await doc.getFieldObjects().catch(() => null)) || {};
      src.n = doc.numPages;
      const v = (await doc.getPage(1)).getViewport({ scale: 1 });
      src.shape = v.width / v.height; // most pages have the shape of the first
      src.signed = Object.values(fields).flat().some((f) => f && f.type === "signature");
      return src;
    } catch (e) { shut(src); return e && e.name === "PasswordException" ? "locked" : "bad"; }
  }
  // out: what goes into the document's PDF; a new one after a turn (app.js compares them)
  const outOf = (p) => ({ kind: "pdf", src: p.pdf.src, i: p.pdf.i, rot: p.rot, bytes: { length: p.pdf.src.blob.size / p.pdf.src.n }, ocr: { lines: [] } });
  const pageOf = (src, i) => { const p = { id: newId(), pdf: { src, i }, rot: 0, autoRot: true, shape: src.shape, wide: src.shape > 1 }; p.out = outOf(p); return p; };

  // a page drawn, long: pixels of its longer side
  async function draw(p, long) {
    const { doc } = await openSrc(p.pdf.src), pg = await doc.getPage(p.pdf.i + 1);
    const rotation = (pg.rotate + p.rot * 90) % 360, v1 = pg.getViewport({ scale: 1, rotation });
    const vp = pg.getViewport({ scale: long / Math.max(v1.width, v1.height), rotation });
    // its shape is known now: the empty sheet on screen takes it while the page is drawn
    p.shape = v1.width / v1.height;
    if (App.pagesView.stage) App.pagesView.stage(p);
    const c = h("canvas", { width: Math.max(1, Math.round(vp.width)), height: Math.max(1, Math.round(vp.height)) });
    await pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    return c;
  }
  async function picture(p, long, q = 0.92) {
    const c = await draw(p, long), wide = c.width > c.height;
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", q));
    c.width = c.height = 0;
    if (!blob) throw new Error("canvas");
    return { blob, wide };
  }
  // The pictures of a page are made when it is looked at (a PDF may have
  // hundreds of pages): what is "view" (the large one) or "thumb"
  function pdfLook(p, what) {
    if (p[what]) return Promise.resolve(false);
    const busyKey = what + "P";
    return p[busyKey] = p[busyKey] || (async () => {
      let r, rot;
      do { rot = p.rot; r = await picture(p, what === "view" ? 2000 : 240, what === "view" ? 0.9 : 0.8); } while (rot !== p.rot);
      if (p[what]) return true; // turned meanwhile: made there
      p[what + "Blob"] = r.blob; p.wide = r.wide;
      p[what] = URL.createObjectURL(r.blob);
      return true;
    })().catch(() => false).finally(() => { p[busyKey] = null; });
  }
  // turned (doc.js renderNow)
  async function pdfTurned(p) {
    p.out = outOf(p);
    const [v, s] = [await picture(p, 2000, 0.9), await picture(p, 240, 0.8)];
    p.viewBlob = v.blob; p.thumbBlob = s.blob; p.wide = v.wide;
    urls(p);
    storePage(p);
    saveDoc();
  }
  // large pictures of pages far from the open one are let go
  function pdfTidy(cur) {
    Doc.pages.forEach((p, i) => { if (p.pdf && p.view && Math.abs(i - cur) > 6) { URL.revokeObjectURL(p.view); p.view = p.viewBlob = null; } });
  }
  // a piece of text on its page v, as find.js wants it. It stands on its base
  // line: a little of its height is below
  function spot(it, v, style) {
    const [a, b, c, d, e, f] = it.transform, along = Math.hypot(a, b) || 1, up = Math.hypot(c, d) || 1, hh = it.height || up;
    const at = (s, r) => { const [x, y] = v.convertToViewportPoint(e + a / along * s + c / up * r, f + b / along * s + d / up * r); return [x / v.width, y / v.height]; };
    const [x, y] = at(0, -0.22 * hh), [x1, y1] = at(it.width, -0.22 * hh), [x2, y2] = at(0, 0.88 * hh);
    return { t: it.str + (it.hasEOL ? " " : ""), x, y, ux: x1 - x, uy: y1 - y, vx: x2 - x, vy: y2 - y, font: style && style.fontFamily };
  }
  // the text of the pages, one after the other, in the background
  let reading = false;
  async function pdfTexts() {
    if (reading) return;
    reading = true;
    try {
      for (let p; (p = Doc.pages.find((x) => x.pdf && x.pdfText == null));) {
        let s = "", y = null;
        const spots = []; // where the pieces stand, for the search (find.js)
        try {
          const { doc } = await openSrc(p.pdf.src);
          const pg = await doc.getPage(p.pdf.i + 1), v = pg.getViewport({ scale: 1 }), { items, styles } = await pg.getTextContent();
          for (const it of items) {
            if (it.str == null) continue;
            if (it.str || it.hasEOL) spots.push(spot(it, v, styles[it.fontName]));
            if (it.str.trim()) { if (y != null && Math.abs(y - it.transform[5]) > it.height * 1.9) s += "\n"; y = it.transform[5]; }
            s += it.str + (it.hasEOL ? "\n" : "");
          }
        } catch { /* no text, then */ }
        p.pdfText = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
        p.pdfSpots = spots;
      }
    } finally { reading = false; }
    if (App.pagesView.ocrPaint) App.pagesView.ocrPaint();
  }

  // The PDF of pages with some from PDFs. scans(outs): the PDF of the scanned
  // ones. A PDF that is still as it came is handed on byte for byte (a signature stays valid)
  const whole = (outs) => { const s = outs.length && outs[0].src; return s && outs.length === s.n && outs.every((o, i) => o.src === s && o.i === i && !o.rot) ? s.blob : null; };
  async function mixPdf(outs, scans, step) {
    const as = whole(outs);
    if (as) return as;
    const mine = outs.filter((o) => o.kind !== "pdf");
    const temp = mine.length ? { temp: true, blob: await scans(mine), open: null } : null;
    try {
      if (step) await step();
      return await write(outs.map((o) => (o.kind === "pdf" ? { src: o.src, i: o.i, turn: o.rot * 90 } : { src: temp, i: mine.indexOf(o), turn: 0 })));
    } finally { if (temp) shut(temp); }
  }
  // an opened PDF nothing was changed in
  const untouched = () => !!Doc.pdfName && docName() === Doc.pdfName && Doc.pages.every((p) => p.out) && !!whole(Doc.pages.map((p) => p.out));

  // PDFs from the device: their pages behind the open ones (add), else as the
  // open document. True when there are pages now
  async function openPdfs(files, add) {
    const srcs = [], left = [];
    // onto an empty table: the editor stands there at once, its sheet still blank
    const bare = !add && !Doc.pages.length ? App.pagesBare(files[0].name || "PDF") : null;
    if (!bare) busy(true, t("pdfOpening"));
    try { for (const f of files) { const s = await source(f, f.name || "PDF"); if (typeof s === "string") left.push([f, s]); else srcs.push(s); } } finally { if (bare) { if (srcs.length) setTimeout(() => bare.remove(), 0); else bare.remove(); } else busy(false); }
    if (!srcs.length) {
      if (!left.length) return false;
      // protected: to be looked at only
      if (left[0][1] === "locked" && !add) App.showPdf(left[0][0], left[0][0].name);
      toast(t(left[0][1] === "locked" ? "pdfLocked" : "pdfUnreadable"), "err", 6000);
      return false;
    }
    if (left.length) toast(t(left[0][1] === "locked" ? "pdfLocked" : "pdfUnreadable"), "err", 6000);
    if (!add && Doc.pages.length) {
      const v = Doc.exported || untouched() ? "new" : await modal({ title: t("openDocTitle"), body: h("p", { text: t("openDocText", { n: Doc.pages.length }) }), buttons: [
        { label: t("openDocAdd"), kind: "primary", value: "add", icon: "plus" }, { label: t("openDocNew"), kind: "tonal", value: "new", icon: "doc" }] });
      if (!v) { srcs.forEach(shut); return false; }
      if (v === "new") clearDoc();
    }
    if (!Doc.pages.length) { Doc.name = Doc.pdfName = srcs[0].name.replace(/\.pdf$/i, "").trim() || "PDF"; Doc.auto = null; }
    const at = Doc.pages.length, fresh = srcs.flatMap((s) => Array.from({ length: s.n }, (_, i) => pageOf(s, i)));
    Doc.pages.push(...fresh);
    Doc.cur = at;
    for (const p of fresh) storePage(p);
    saveDoc();
    App.pages();
    pdfTexts();
    if (srcs.some((s) => s.signed)) toast(t("pdfSigned"), "", 8000);
    return true;
  }

  // a size in mm, with its name where it has one
  function paperName(w, hh) {
    const mm = [w, hh].map(Math.round), [lo, hi] = [...mm].sort((x, y) => x - y);
    const known = [["A3", 297, 420], ["A4", 210, 297], ["A5", 148, 210], ["A6", 105, 148], ["Letter", 216, 279], ["Legal", 216, 356]].find((x) => Math.abs(x[1] - lo) <= 2 && Math.abs(x[2] - hi) <= 2);
    return (known ? known[0] + " · " : "") + mm[0] + " × " + mm[1] + " mm";
  }
  const factSheet = (rows, note) => modal({ title: t("pdfFacts"), wide: true, body: h("div", {}, h("dl", { class: "facts" }, rows.filter((x) => x[1] && String(x[1]).trim()).map(([k, x]) => [h("dt", { text: t(k) }), h("dd", { text: String(x) })]).flat()), note ? h("p", { class: "muted factnote", text: note }) : null), buttons: [] });
  // of a scanned page: what the PDF will be
  function scanFacts(p) {
    const o = p.out, made = App.pdfReady(), look = App.LOOKS.find((x) => x[0] === p.mode), read = o && o.ocr;
    return factSheet([["pFile", docName() + ".pdf"], ["pPages", String(Doc.pages.length)], ["pFormat", o && paperName(o.w / o.dpi * 25.4, o.h / o.dpi * 25.4)], ["pDpi", o && o.dpi + " dpi"], ["pLook", look && t(look[1])],
      ["pText", t(!App.S.ocr ? "ocrOff" : read ? (read.lines.length ? "yes" : "textNone") : o && o.ocrFailed ? "ocrSomeFailed" : "textReading")],
      ["pSize", made && App.size(made.size)], ["pVersion", Doc.pages.some((x) => x.pdf) ? "" : "PDF/A-2b"], ["pProducer", "ScanDoc"]]);
  }
  // of a page from a PDF: what the file says about itself, and what can be seen of it
  // of a file that is only looked at (a protected one)
  async function fileFacts(file, name) {
    const src = { id: newId(), blob: file, name, n: 0, signed: false, open: null };
    try {
      const { doc } = await openSrc(src);
      src.n = doc.numPages;
      const fields = (await doc.getFieldObjects().catch(() => null)) || {};
      src.signed = Object.values(fields).flat().some((f) => f && f.type === "signature");
      await pdfFacts({ pdf: { src, i: 0 }, rot: 0 }, (await doc.getPermissions()) ? "factLocked" : null);
    } catch (e) {
      if (!e || e.name !== "PasswordException") throw e;
      await factSheet([["pFile", name], ["pSize", App.size(file.size)]], t("factPassword")); // more it does not tell
    } finally { shut(src); }
  }
  async function pdfFacts(p, note = "pdfKeeps") {
    if (!p.pdf) return scanFacts(p);
    const src = p.pdf.src, { doc } = await openSrc(src), m = (await doc.getMetadata().catch(() => null)) || {}, f = m.info || {};
    const day = (s) => { const x = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:([+\-Z])(\d\d)?'?(\d\d)?)?/.exec(s || ""); if (!x) return "";
      const off = x[7] === "+" || x[7] === "-" ? (x[7] === "+" ? 1 : -1) * (+(x[8] || 0) * 60 + +(x[9] || 0)) : 0;
      const d = new Date(Date.UTC(+x[1], (x[2] || 1) - 1, +(x[3] || 1), +(x[4] || 0), +(x[5] || 0), +(x[6] || 0)) - off * 60000);
      return isNaN(d) ? "" : d.toLocaleString(LANG === "de" ? "de" : "en", { dateStyle: "medium", timeStyle: "short" }); };
    const pg = await doc.getPage(p.pdf.i + 1), v = pg.getViewport({ scale: 1, rotation: (pg.rotate + p.rot * 90) % 360 });
    const rows = [["pFile", src.name], ["pTitle", f.Title], ["pAuthor", f.Author], ["pSubject", f.Subject], ["pKeywords", f.Keywords], ["pPages", String(src.n)],
      ["pFormat", paperName(v.width * 25.4 / 72, v.height * 25.4 / 72)], ["pSize", App.size(src.blob.size)], ["pCreated", day(f.CreationDate)], ["pChanged", day(f.ModDate)],
      ["pCreator", f.Creator], ["pProducer", f.Producer], ["pVersion", f.PDFFormatVersion], ["pSigned", src.signed ? t("yes") : ""]];
    if (note !== "pdfKeeps") rows.find((x) => x[0] === "pFormat")[0] = "pFormat1"; // no page is chosen: the first
    await factSheet(rows, note && t(note));
  }

  Object.assign(App, { pdfjs, pdfFree, pdfLook, pdfTurned, pdfTidy, pdfTexts, pdfPicture: picture, pdfOut: outOf, pdfFacts, fileFacts, mixPdf, untouched, openPdfs });
})();
