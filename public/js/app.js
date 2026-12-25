// app.js – ScanDoc's PDF export, adding pages, settings, start screen,
// updates and start. Everything runs on this device; image work is in scan.js,
// text recognition in ocr.js, persistence in store.js, the screens in ui.js,
// doc.js, editor.js, camera.js and pages.js.
(function () {
  "use strict";

  const App = window.App;
  const {
    Making, busy, t, pagesMade, Doc, S, ocrStart, ocrPending, Ocr, pagesView, nextFrame,
    docName, Scan, LANG, lastNo, toast, layerClose, h, ibtn, icon, layerOpen, navIdle, toFirstEntry, modal,
    pageFile, photoFiles, Shot, keepShot, docExported, pagesAsImages, saveDoc, clearDoc, Cam, pages, bitmap,
    wholePhoto, editCorners, newId, newLook, renderPage, cleanName, fillName, NAME_DEF,
    applyPaper, LOOKS, PHONE, applyTheme, storeAll, app, camera, urls, storePage,
    setHTML, layers, Busy, TT, PROFILE, SHARED,
  } = App;
  const VERSION = "1.5.0";

  // ------------------------------------------------------------ PDF, save, share
  const canShare = () => { try { return !!(navigator.canShare && navigator.canShare({ files: [new File(["%PDF-"], "a.pdf", { type: "application/pdf" })] })); } catch { return false; } };
  // the pages as they go into the PDF; with text recognition on it waits for
  // those still being read (with the progress, and a way out: null)
  async function outsReady(quiet, only) {
    // a page just turned or changed may still be in the making
    if (Making.n) { if (!quiet) busy(true, t("pageWorking")); await pagesMade(); }
    const pages = only ? [only] : Doc.pages.slice(), outs = pages.map((p) => p.out);
    if (S.ocr) {
      pages.forEach((p) => ocrStart(p, true));
      const pend = ocrPending(outs);
      if (pend.length) {
        let stop = false;
        const all = Promise.all(pend.map((o) => o.ocrP));
        const show = () => {
          const left = ocrPending(outs), done = pend.length - left.length;
          const cur = left[0];
          busy(true, t("ocrReading", { i: Math.min(done + 1, pend.length), c: pend.length }), {
            progress: (done + (cur ? cur.progress || 0 : 0)) / pend.length, cancel: () => { stop = true; },
          });
        };
        show();
        Ocr.paint = show;
        await Promise.race([all, new Promise((r) => { const tick = setInterval(() => { if (stop) { clearInterval(tick); r(); } }, 100); all.then(() => clearInterval(tick)); })]);
        Ocr.paint = null;
        if (pagesView.paint) Ocr.paint = pagesView.ocrPaint;
        if (stop) { busy(false); return null; }
      }
    }
    await Promise.all(pages.map((p) => p.turnP)); // a page may be turned yet
    await pagesMade();
    const outsNow = pages.map((p) => p.out);
    if (S.ocr && ocrPending(outsNow).length) await Promise.all(ocrPending(outsNow).map((o) => o.ocrP));
    return outsNow;
  }
  // a changed PDF does not take the name of the one it came from
  const pdfName = () => docName() + (Doc.pdfName === docName() && !App.untouched() ? t("pdfEdited") : "") + ".pdf";
  const pdfError = (e) => { console.warn("PDF:", e); toast(t("pdfFailed"), "err", 6000); };
  // the PDF of the document
  // (quiet: the screen shows by itself that something is coming)
  async function makePdf(quiet) {
    const outs = await outsReady(quiet);
    if (!outs) return null;
    const name = pdfName();
    const had = pdfReady(outs); // made in the background already
    if (had) { busy(false); return { name, blob: had }; }
    if (quiet) busy(false); else busy(true, t("pdfMaking"));
    await nextFrame();
    const key = pdfKey(outs), blob = await buildPdf(outs);
    pdfDrop();
    Ready.key = key; Ready.blob = blob;
    if (pagesView.paint) pagesView.ocrPaint();
    busy(false);
    return { name, blob };
  }
  const buildPdf = (outs, step) => (outs.some((o) => o.kind === "pdf") ? App.mixPdf(outs, (list) => scanPdf(list, step), step) : scanPdf(outs, step));
  const scanPdf = (outs, step) => Scan().pdf(outs.map((o) => (S.ocr ? o : { ...o, ocr: null })), { title: docName(), named: !Doc.auto, lang: LANG === "de" ? "de" : "en", url: appUrl(), version: VERSION, step });
  // The PDF is made in the background once the pages rest: its size is then
  // the real one, and sharing starts at once. It is made in idle moments
  // only, page by page; what the user does comes first, and any change stops it.
  const Ready = { key: null, blob: null, making: null, n: 0, timer: 0, off: {} };
  const pdfKey = (outs) => [docName(), !Doc.auto, S.ocr, ...outs, ...outs.map((o) => S.ocr && o.ocr)];
  const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
  const outsOf = () => Doc.pages.map((p) => p.out);
  const pdfReady = (outs = outsOf()) => (Ready.blob && same(Ready.key, pdfKey(outs)) ? Ready.blob : null);
  // How large it will be, as long as it is not made: pictures, text and what
  // a PDF needs besides (measured). Pages of a PDF share fonts and pictures:
  // some of them weigh more than their part of the file. What was off the
  // last time in this document is made up for
  function pdfGuess(outs = outsOf(), plain) {
    const from = new Map();
    let n = 0, scans = 0;
    for (const o of outs) {
      if (!o) continue;
      if (o.kind === "pdf") { const x = from.get(o.src) || new Set(); x.add(o.i); from.set(o.src, x); continue; }
      const chars = o.ocr ? o.ocr.lines.reduce((s, l) => s + l.words.reduce((m, w) => m + w.t.length, 0), 0) : 1500;
      n += Math.min(o.bytes.length, o.g4 ? o.g4.length : Infinity) + 470 + (S.ocr && chars ? 2100 + chars * 1.6 : 0);
      scans++;
    }
    if (scans && !from.size) n += 4800; // what a PDF made of scans alone says about itself
    for (const [src, x] of from) n += src.blob.size * Math.pow(x.size / src.n, 0.7);
    return n * (plain ? 1 : Ready.off[Doc.pages.length && Doc.pages[0].id] || 1);
  }
  const idle = () => new Promise((r) => (self.requestIdleCallback ? requestIdleCallback(r) : setTimeout(r, 60)));
  function pdfDrop() { clearTimeout(Ready.timer); Ready.n++; Ready.key = Ready.blob = Ready.making = null; }
  function pdfSoon() {
    const outs = outsOf();
    // (large PDFs only when asked for)
    if (!outs.length || outs.some((o) => !o) || outs.reduce((s, o) => s + (o.kind === "pdf" ? o.bytes.length : 0), 0) > 4e7) { pdfDrop(); return; }
    const key = pdfKey(outs);
    if (same(Ready.key, key) || same(Ready.making, key)) return;
    pdfDrop();
    if (S.ocr && outs.some((o) => o.kind !== "pdf" && !o.ocr && !o.ocrFailed)) return; // the text is still missing; asked again then
    Ready.making = key;
    const n = Ready.n;
    const step = async () => {
      do {
        await idle();
        if (n !== Ready.n) throw new Error("stale");
        if (Busy.el || Cam.view || Making.n) await new Promise((r) => setTimeout(r, 300));
        else return;
      } while (true);
    };
    Ready.timer = setTimeout(async () => {
      try {
        await step();
        const blob = await buildPdf(outs, step);
        if (n !== Ready.n) return;
        Ready.key = key; Ready.blob = blob; Ready.making = null;
        Ready.off = { [Doc.pages[0].id]: Math.max(0.6, Math.min(1.8, blob.size / pdfGuess(outs, true))) };
        if (pagesView.paint) pagesView.ocrPaint();
      } catch { /* stopped, or it fails again, and says so, when asked for */ }
    }, 500);
  }
  // the counter counts on once a PDF leaves the app (not for a preview)
  function counted(name) {
    const a = Doc.auto;
    if (a && name === Doc.name + ".pdf" && a.n > lastNo(a.key)) Store.set("nameNo", { key: a.key, n: a.n });
  }
  // A PDF on its own screen with a way back: in the browser's own viewer
  // where it has one (desktop browsers, Safari), else drawn by pdf.js
  // (Android). For the open document (preview) and for PDFs on the device
  const nativePdf = () => navigator.pdfViewerEnabled === true;
  // print: the pages as pictures in the size of the paper, and the browser's
  // own print dialog. Phones have no way to print a PDF from a page
  async function printPdf(blob) {
    for (const o of document.querySelectorAll(".printbox")) { for (const im of o.children) URL.revokeObjectURL(im.src); o.remove(); }
    let task = null;
    const box = h("div", { class: "printbox", "aria-hidden": "true" });
    busy(true, t("printing"));
    try {
      const lib = await App.pdfjs();
      task = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, wasmUrl: new URL("vendor/pdfjs/wasm/", document.baseURI).href });
      const doc = await task.promise;
      for (let i = 1; i <= doc.numPages; i++) {
        const pg = await doc.getPage(i), v1 = pg.getViewport({ scale: 1 });
        const vp = pg.getViewport({ scale: 2600 / Math.max(v1.width, v1.height) }); // about 220 dpi on A4
        const c = h("canvas", { width: Math.round(vp.width), height: Math.round(vp.height) });
        await pg.render({ canvasContext: c.getContext("2d"), viewport: vp, intent: "print" }).promise;
        const im = h("img", { alt: "", src: URL.createObjectURL(await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92))) });
        c.width = c.height = 0;
        await im.decode();
        box.append(im);
        busy(true, t("printing"), { progress: i / doc.numPages });
      }
    } catch { busy(false); toast(t("printFailed"), "err", 6000); return; } finally { if (task) task.destroy().catch(() => {}); }
    busy(false);
    document.body.append(box); // stays until the next print: phones print after print() has returned
    document.body.classList.add("printing");
    addEventListener("afterprint", () => document.body.classList.remove("printing"), { once: true });
    await nextFrame();
    try { window.print(); } catch { toast(t("printFailed"), "err", 6000); }
  }
  async function printDoc() {
    let r = null;
    try { r = await makePdf(); } catch (e) { busy(false); pdfError(e); }
    if (r) printPdf(r.blob);
  }
  // a finished PDF to the user's own server: true, or null (said why; saved
  // on the device instead, if wanted)
  async function uploadFile(f) {
    try {
      busy(true, t("uploading"), { progress: 0 });
      await Upload.upload(t, f, [], (x) => busy(true, t("uploading"), { progress: x }));
    } catch (e) {
      busy(false);
      const v = await modal({ title: t("uploadFailed"), body: h("p", { text: e.message }), buttons: [
        { label: t("retry"), kind: "primary", value: "again", icon: "refresh" }, { label: t("saveOnDevice"), kind: "tonal", value: "save", icon: "download" }] });
      if (v === "again") return uploadFile(f);
      if (v === "save") { download(f, f.name); return true; }
      return null;
    } finally { busy(false); }
    toast(t("doneUploaded"), "ok");
    return true;
  }
  // the open document: the screen is there at once, with empty sheets in the
  // shape of its pages, while the PDF is being made
  function previewPdf() {
    if (!Doc.pages.length) return;
    const made = nextFrame().then(() => makePdf(true)).catch((e) => { busy(false); pdfError(e); return null; });
    viewPdf(null, pdfName(), made);
  }
  async function showPdf(file, name) {
    // only a real PDF, and always as one: a file from outside may be named
    // .pdf and still be a web page
    let blob = null;
    try { if (new TextDecoder("latin1").decode(await file.slice(0, 1024).arrayBuffer()).includes("%PDF-")) blob = new Blob([file], { type: "application/pdf" }); } catch { /* unreadable */ }
    if (!blob) { toast(t("pdfUnreadable"), "err", 6000); return; }
    viewPdf(blob, name, null);
  }
  // A phone that is turned while a PDF is looked at: the screen stays as it
  // was on the glass (a page lying on its side is read by turning the phone).
  // The installed app stays upright by itself; in a browser the screen is
  // turned back against it. Returns what ends it
  function holdStill(view) {
    if (!PHONE) return () => {};
    const angle = () => (screen.orientation ? screen.orientation.angle : +window.orientation || 0), from = angle();
    const fix = () => {
      const by = (angle() - from + 360) % 360, side = by % 180 !== 0, w = innerWidth, hh = innerHeight;
      Object.assign(view.style, by ? { inset: "auto", left: "50%", top: "50%", width: (side ? hh : w) + "px", height: (side ? w : hh) + "px", transform: "translate(-50%, -50%) rotate(" + -by + "deg)" }
        : { inset: "", left: "", top: "", width: "", height: "", transform: "" });
      view.classList.toggle("held", !!by);
    };
    addEventListener("resize", fix);
    if (screen.orientation) screen.orientation.addEventListener("change", fix);
    return () => { removeEventListener("resize", fix); if (screen.orientation) screen.orientation.removeEventListener("change", fix); };
  }
  // The page of the editor grows into its place in the preview, and goes back
  // to it on closing (when it is still in sight): one and the same page
  function flyPage(view, box, life, home) {
    const big = document.querySelector(".pages:not(.gone):not(.focus) .pgbig"), el = box.querySelectorAll(".pdfpage")[life.at];
    if (!big || !el || (!home && !big.naturalWidth) || !Doc.pages[life.at] || Doc.cur !== life.at) return null;
    if (!home) {
      const src = big.currentSrc;
      life.pic = (x) => { x.style.background = '#fff url("' + src + '") 0 0 / 100% 100% no-repeat'; x.classList.remove("load"); };
      life.pic(el);
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || view.classList.contains("held") || box.classList.contains("zoomed")) return null;
    // (on the way back the editor's picture may still be loading: where it will be)
    const b = el.getBoundingClientRect(), a = home ? pagesView.sheet(b.width / b.height) : big.getBoundingClientRect(), r = box.getBoundingClientRect();
    if (!a.width || !b.width || Math.abs(a.width / a.height - b.width / b.height) > .05 || b.bottom < r.top + 40 || b.top > r.bottom - 40) return null;
    el.style.position = "relative"; el.style.zIndex = "1"; el.style.transformOrigin = "0 0";
    const there = { transform: "translate(" + (a.left - b.left) + "px, " + (a.top - b.top) + "px) scale(" + a.width / b.width + ")" }, here = { transform: "none" };
    const run = el.animate(home ? [here, there] : [there, here], { duration: home ? 200 : 260, easing: "cubic-bezier(.3, 0, .2, 1)", fill: home ? "forwards" : "none" });
    return run.finished.then(() => {}, () => {});
  }
  // reading: after a while without a touch the bars above and below slide
  // away; a tap, a scroll, a key or the mouse brings them back. The box grows
  // under them by as much as its padding does, so the pages stay where they are
  function readMode(view, box, ready) {
    const wait = 4000, top = view.querySelector(".topbar"), low = view.querySelector(".bottom");
    let timer = 0, back = 0, at = 0;
    const room = (on) => {
      const a = on ? top.offsetHeight : 0, b = on && low ? low.offsetHeight : 0;
      Object.assign(box.style, on ? { marginTop: -a + "px", paddingTop: a + 12 + "px", marginBottom: -b + "px", paddingBottom: b + 12 + "px" } : { marginTop: "", paddingTop: "", marginBottom: "", paddingBottom: "" });
    };
    const rest = () => {
      const f = document.activeElement;
      if (!ready() || document.hidden || document.querySelector(".veil:not(.out)") || (f && f.closest(".topbar, .bottom") && view.contains(f) && f.matches(":focus-visible"))) { timer = setTimeout(rest, wait); return; }
      clearTimeout(back);
      at = box.scrollTop;
      room(true);
      view.classList.add("read");
    };
    const wake = () => {
      clearTimeout(timer); timer = setTimeout(rest, wait);
      if (!view.classList.contains("read")) return;
      view.classList.remove("read");
      back = setTimeout(() => room(false), 260); // when the bars are there again
    };
    for (const k of ["pointerdown", "pointermove", "wheel", "keydown", "focusin"]) view.addEventListener(k, wake, { capture: true, passive: true });
    box.addEventListener("scroll", () => { if (Math.abs(box.scrollTop - at) > 2) { at = box.scrollTop; wake(); } }, { passive: true });
    wake();
    return () => { clearTimeout(timer); clearTimeout(back); };
  }
  // the page in the middle of the box (at the very start and end the first and the last)
  function pageAt(box) {
    const all = [...box.querySelectorAll(".pdfpage")], n = all.length, mid = box.scrollTop + box.offsetTop + box.clientHeight / 2;
    if (box.scrollTop < 8) return 0;
    if (box.scrollHeight - box.clientHeight - box.scrollTop < 8) return n - 1;
    let i = 0;
    while (i < n - 1 && all[i + 1].offsetTop <= mid) i++;
    return i;
  }
  // beside the scroll bar: which page one is on, while scrolling; and the bars
  // above and below cast a shadow where pages go on under them
  function whereTag(view, box, own) {
    const tag = h("span", { class: "pagetag", "aria-hidden": "true" });
    let timer = 0, held = null, over = false;
    view.append(tag);
    // it can be taken and pulled along the bar: the pages go with it
    const way = () => box.clientHeight - tag.offsetHeight - 16;
    const free = () => { if (held == null) return; held = null; tag.classList.remove("held"); paint(); };
    tag.addEventListener("pointerdown", (ev) => { if (ev.button) return; ev.preventDefault(); held = ev.clientY - tag.offsetTop; tag.classList.add("held"); try { tag.setPointerCapture(ev.pointerId); } catch { /* */ } clearTimeout(timer); });
    tag.addEventListener("pointermove", (ev) => {
      if (held == null || way() < 1) return;
      box.scrollTop = Math.max(0, Math.min(1, (ev.clientY - held - box.offsetTop - 8) / way())) * (box.scrollHeight - box.clientHeight);
    });
    for (const k of ["pointerup", "pointercancel"]) tag.addEventListener(k, free);
    tag.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") { over = true; clearTimeout(timer); } });
    tag.addEventListener("pointerleave", () => { if (over) { over = false; if (held == null) paint(); } });
    const paint = () => {
      const n = box.querySelectorAll(".pdfpage").length, room = box.scrollHeight - box.clientHeight;
      view.classList.toggle("under", box.scrollTop > 4);
      view.classList.toggle("over", room - box.scrollTop > 4);
      if (n < 2 || room < 8) { tag.classList.remove("on"); return; }
      const i = pageAt(box);
      tag.textContent = i + 1 + " / " + n;
      tag.style.top = box.offsetTop + 8 + (box.clientHeight - tag.offsetHeight - 16) * Math.min(1, box.scrollTop / room) + "px";
      tag.classList.add("on");
      clearTimeout(timer);
      if (held == null && !over) timer = setTimeout(() => {
        tag.classList.remove("on");
        if (own && Doc.pages[i] && Doc.pages[i].pdf) App.pdfLook(Doc.pages[i], "view"); // for the way back to the editor
      }, 1800);
    };
    box.addEventListener("scroll", paint, { passive: true });
    box.where = paint;
    return () => clearTimeout(timer);
  }
  // the preview starts at the page that was shown in the editor
  function toPage(box, life) {
    const el = life.at ? box.querySelectorAll(".pdfpage")[life.at] : null;
    if (el) box.scrollTop = el.offsetTop - box.offsetTop - 12;
    life.top = box.scrollTop;
  }
  // made: the open document (always our own view: the browser's would bring a
  // second set of buttons, and takes a while to start)
  function viewPdf(blob, name, made) {
    const own = !!made, u = !own && nativePdf() ? URL.createObjectURL(blob) : null;
    const life = { stop: false, ends: [] }; // ends: what frees pdf.js' worker and pages
    const close = () => {
      if (own && pagesView.paint && body.querySelector("canvas") && Math.abs(body.scrollTop - (life.top || 0)) > 2) { // the editor goes on at the page seen last
        const i = pageAt(body);
        if (Doc.pages[i]) { life.at = i; if (Doc.cur !== i) { Doc.cur = i; pagesView.paint(); } }
      }
      if (own) flyPage(view, body, life, true); life.stop = true; if (pagesView.preview === close) pagesView.preview = null; for (const f of life.ends) try { f(); } catch { /* */ } layerClose(close); App.screenOut(view); if (u) URL.revokeObjectURL(u); };
    const body = u ? h("iframe", { class: "pdfframe", src: u, title: name }) : h("div", { class: "pdfpages" }, h("p", { class: "sr", role: "status", text: t("pdfOpening") }), (own ? Doc.pages : [0, 1]).map((p) => {
      const el = h("div", { class: "pdfpage blank load" }), k = p && (p.pdf ? p.shape : p.out && p.out.w / p.out.h);
      if (k) el.style.aspectRatio = String(k);
      return el;
    }));
    // below: on to other apps or the own server; the open document goes the
    // same way as from its own screen (there it can be saved too)
    const up = Upload.active(), big = (kind, ic, key, fn) => h("button", { class: "btn big " + kind, type: "button", disabled: !blob, onclick: fn }, icon(ic), h("span", { text: t(key) }));
    const asFile = () => new File([blob], name, { type: "application/pdf" });
    const ways = own ? [up ? big("tonal", "upload", "upload", () => uploadPdf({ blob, name })) : big("tonal", "download", "save", () => savePdf({ blob, name })),
        big("primary", "shareSheet", "share", () => sharePdf({ blob, name }))]
      : [up ? big("tonal", "upload", "upload", () => uploadFile(asFile())) : null,
        big("primary", "shareSheet", "share", async () => { const x = canShare() ? await shareFile(asFile()) : "none"; if (x && x !== "ok" && x !== "AbortError" && await pdfNoShare()) download(blob, name); })].filter(Boolean);
    close.keys = (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "p") { ev.preventDefault(); if (blob) printPdf(blob); } };
    const printBtn = u ? null : ibtn("print", t("print"), () => printPdf(blob));
    if (printBtn) printBtn.disabled = !blob;
    const view = h("div", { class: "screen preview", role: "dialog", "aria-modal": "true", "aria-label": name },
      h("div", { class: "topbar" }, ibtn("back", t("back"), () => close()), h("span", { class: "title", text: name }),
        // (the browser's own viewer has a print button)
        printBtn,
        // (the open document has it in the editor)
        own ? null : ibtn("info", t("pdfFacts"), () => { App.fileFacts(blob, name).catch(() => toast(t("pdfUnreadable"), "err", 6000)); }, "aboutfile")),
      body, ways.length ? h("div", { class: "bottom" }, h("div", { class: "row2" }, ways)) : null);
    App.screenIn(view);
    if (!u) life.ends.push(whereTag(view, body, own), readMode(view, body, () => !!blob));
    if (own) { pagesView.preview = close; life.at = Doc.cur; toPage(body, life); life.flight = flyPage(view, body, life); }
    life.ends.push(holdStill(view));
    layerOpen(close);
    const draw = () => drawPdf(blob, body, life).catch(() => { if (!life.stop) body.replaceChildren(h("p", { class: "pdfmsg", text: t("pdfUnreadable") })); });
    if (made) made.then(async (r) => { await life.flight; return r; }).then((r) => {
      if (life.stop) return;
      if (!r) { close(); return; } // failed, or reading the text was stopped
      blob = r.blob; name = r.name;
      for (const b of [printBtn, ...ways]) b.disabled = false;
      draw();
    });
    else if (!u) draw();
  }
  // pdf.js: the pages one under the other, each drawn when it comes into
  // view; a double tap zooms in (and out again)
  async function drawPdf(blob, box, life) {
    const pdfjs = await App.pdfjs();
    const data = new Uint8Array(await blob.arrayBuffer());
    if (life.stop) return;
    const task = pdfjs.getDocument({ data, isEvalSupported: false, wasmUrl: new URL("vendor/pdfjs/wasm/", document.baseURI).href });
    life.ends.push(() => { task.destroy().catch(() => {}); });
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 1 });
      const c = h("canvas", { class: "pdfpage load", "aria-label": t("pageN", { n: i }) });
      c.style.aspectRatio = vp.width + " / " + vp.height;
      pages.push({ pg, c, w: 0 });
    }
    const top = box.scrollTop, moved = Math.abs(top - (life.top || 0)) > 2; // scrolled meanwhile: stay there
    if (life.pic && pages[life.at]) life.pic(pages[life.at].c); // seen until it is drawn
    box.replaceChildren(...pages.map((p) => p.c));
    if (moved) box.scrollTop = top; else toPage(box, life);
    if (box.where) box.where();
    let zoom = 1;
    const draw = async (p) => {
      const w = Math.round(Math.min(2400, p.c.clientWidth * Math.min(2, devicePixelRatio || 1)));
      if (!w || p.w === w || p.busy) return;
      p.busy = true;
      const vp = p.pg.getViewport({ scale: w / p.pg.getViewport({ scale: 1 }).width });
      const off = document.createElement("canvas"); off.width = Math.round(vp.width); off.height = Math.round(vp.height);
      try { await p.pg.render({ canvasContext: off.getContext("2d"), viewport: vp }).promise; p.c.width = off.width; p.c.height = off.height; p.c.getContext("2d").drawImage(off, 0, 0); p.w = w; p.c.classList.remove("load"); p.c.style.background = ""; } catch { /* stays empty */ }
      p.busy = false;
    };
    const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) draw(pages.find((p) => p.c === e.target)); }, { root: box, rootMargin: "100% 0px" });
    life.ends.push(() => seen.disconnect());
    if (life.stop) { seen.disconnect(); return; }
    pages.forEach((p) => seen.observe(p.c));
    // A point on the glass in the box's own terms (it may be turned, see holdStill)
    const inBox = (cx, cy) => {
      const r = box.getBoundingClientRect(), m = new DOMMatrix(getComputedStyle(box.parentElement).transform), dx = cx - r.left - r.width / 2, dy = cy - r.top - r.height / 2;
      return [dx * m.a + dy * m.b + box.offsetWidth / 2, dx * m.c + dy * m.d + box.offsetHeight / 2];
    };
    // the spot of a page that lies there, to be held while the size changes
    const spot = (x, y) => {
      const px = x + box.scrollLeft + box.offsetLeft, py = y + box.scrollTop + box.offsetTop;
      const p = pages.find((q) => q.c.offsetTop + q.c.offsetHeight >= py) || pages.at(-1);
      return { c: p.c, fx: (px - p.c.offsetLeft) / p.c.offsetWidth, fy: (py - p.c.offsetTop) / p.c.offsetHeight };
    };
    const size = (to, on, x, y) => {
      zoom = Math.max(1, Math.min(4, to));
      box.classList.toggle("zoomed", zoom > 1);
      box.style.setProperty("--z", zoom);
      box.classList.toggle("wider", on.c.offsetWidth > box.clientWidth - 24);
      box.scrollLeft = on.c.offsetLeft - box.offsetLeft + on.fx * on.c.offsetWidth - x;
      box.scrollTop = on.c.offsetTop - box.offsetTop + on.fy * on.c.offsetHeight - y;
    };
    const sharp = () => {
      const r = box.getBoundingClientRect();
      pages.forEach((p) => { p.w = 0; });
      for (const p of pages) { const pr = p.c.getBoundingClientRect(); if (pr.bottom > r.top - r.height && pr.top < r.bottom + r.height && pr.right > r.left - r.width && pr.left < r.right + r.width) draw(p); }
    };
    // two fingers: larger and smaller, what lies between them stays there
    let two = null, ended = -1e4;
    const pair = (ev) => { const [a, b] = ev.touches; return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, at: inBox((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2) }; };
    box.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 2) return;
      if (ev.cancelable) ev.preventDefault();
      const p = pair(ev);
      two = { d: p.d, z: zoom, on: spot(...p.at) };
    }, { passive: false });
    box.addEventListener("touchmove", (ev) => {
      if (!two || ev.touches.length !== 2) return;
      if (ev.cancelable) ev.preventDefault();
      const p = pair(ev);
      size(two.z * p.d / two.d, two.on, ...p.at);
    }, { passive: false });
    for (const k of ["touchend", "touchcancel"]) box.addEventListener(k, (ev) => {
      if (!two || ev.touches.length > 1) return;
      two = null; ended = ev.timeStamp;
      if (zoom < 1.08) size(1, spot(box.clientWidth / 2, box.clientHeight / 2), box.clientWidth / 2, box.clientHeight / 2);
      sharp();
    });
    // the same on a touchpad, and with Ctrl and the wheel
    let calm = 0;
    box.addEventListener("wheel", (ev) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      const at = inBox(ev.clientX, ev.clientY);
      size(zoom * Math.exp(-Math.max(-60, Math.min(60, ev.deltaY)) / 150), spot(...at), ...at);
      clearTimeout(calm); calm = setTimeout(sharp, 200);
    }, { passive: false });
    life.ends.push(() => clearTimeout(calm));
    let lastTap = 0;
    box.addEventListener("pointerup", (ev) => {
      if (two || ev.timeStamp - ended < 400) { lastTap = 0; return; } // fingers of a zoom, no taps
      if (ev.timeStamp - lastTap > 300) { lastTap = ev.timeStamp; return; }
      lastTap = 0;
      const at = inBox(ev.clientX, ev.clientY);
      size(zoom === 1 ? 2.5 : 1, spot(...at), ...at);
      sharp();
    });
  }
  // a PDF from the device: the system's file picker (recent files first on
  // Android; in the downloads folder, where ours go, on desktop Chrome)
  // Several at once are put together. add: behind the open pages
  let pdfAdds = false;
  const pdfInput = h("input", { type: "file", accept: "application/pdf", multiple: true, hidden: true, onchange: () => { const fs = [...pdfInput.files]; pdfInput.value = ""; if (fs.length) App.openPdfs(fs, pdfAdds); } });
  async function openPdf(add) {
    pdfAdds = add;
    if (window.showOpenFilePicker && matchMedia("(pointer: fine)").matches) {
      try {
        const hds = await window.showOpenFilePicker({ id: "pdfs", multiple: true, startIn: "downloads", types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }], excludeAcceptAllOption: true });
        App.openPdfs(await Promise.all(hds.map((x) => x.getFile())), add);
      } catch (e) { if (e && e.name !== "AbortError") pdfInput.click(); }
      return;
    }
    pdfInput.click();
  }
  function download(blob, name) {
    const a = h("a", { href: URL.createObjectURL(blob), download: name, hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  // On a computer, where the browser can: the system's "Save as" (folder and
  // name). A file handle, null (not wanted after all) or false: an ordinary download
  async function saveAs(name) {
    if (!window.showSaveFilePicker || !matchMedia("(pointer: fine)").matches) return false;
    try { return await window.showSaveFilePicker({ id: "pdfs", startIn: "downloads", suggestedName: name, types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] }); } catch (e) { return e && e.name === "AbortError" ? null : false; }
  }
  // save and share are equal ways out; after one, the other is still offered
  // (with the same PDF)
  async function savePdf(r, done = new Set()) {
    if (!Doc.pages.length) return;
    try {
      // asked first: the browser allows it only right after the click
      const to = await saveAs(r ? r.name : pdfName());
      if (to === null) return;
      r = r || await makePdf();
      if (!r) return;
      const was = r.name;
      if (to) {
        const w = await to.createWritable();
        await w.write(r.blob);
        await w.close();
        r = { ...r, name: to.name };
      } else App.download(r.blob, r.name);
      counted(was);
      done.add("saved");
      await afterExport(r, "saved", done);
    } catch (e) { busy(false); pdfError(e); }
  }
  async function sharePdf(r, done = new Set()) {
    if (!Doc.pages.length) return;
    if (!canShare()) { if (await pdfNoShare()) savePdf(r, done); return; }
    try { r = r || await makePdf(); } catch (e) { busy(false); pdfError(e); return; }
    if (!r) return;
    const res = await shareFile(new File([r.blob], r.name, { type: "application/pdf" }));
    if (res === "ok") { counted(r.name); done.add("shared"); await afterExport(r, "shared", done); }
    else if (res && res !== "AbortError" && await pdfNoShare()) savePdf(r, done);
  }
  // No share sheet here (many browsers on a computer), or it refused: said
  // the same way behind every share button, with what works instead
  const noShare = (key, buttons) => modal({ title: t("share"), body: h("p", { text: t(key) }), buttons });
  const pdfNoShare = () => noShare("noSharePdf", [{ label: t("savePdf"), icon: "download", kind: "primary", value: true }]);
  // a text or a link: "ok", or null
  async function shareText(data, key, copyKey) {
    if (navigator.share) try { await navigator.share(data); return "ok"; } catch (e) { if (e.name === "AbortError") return null; }
    const s = data.url || data.text;
    const v = await noShare(key, [{ label: t(copyKey), icon: "copy", kind: "primary", value: "copy" }, { label: t("byMail"), icon: "mail", kind: "tonal", value: "mail" }]);
    if (v === "copy") copy(s, copyKey === "copyLink" ? "copied" : "textCopied");
    if (v === "mail") mail(data.title, data.url ? data.text + "\n" + data.url : s);
    return null;
  }
  async function copy(s, said) { try { await navigator.clipboard.writeText(s); toast(t(said), "ok"); } catch { toast(t("copyFailed"), "err"); } }
  // an e-mail's address takes only so much text: a long one is copied, to be pasted there
  async function mail(subject, s) {
    const url = (body) => "mailto:?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body.replace(/\n/g, "\r\n"));
    let u = url(s);
    if (u.length > 1900) {
      try { await navigator.clipboard.writeText(s); } catch { toast(t("copyFailed"), "err"); return; }
      u = url("");
      toast(t("mailPaste"), "", 9000);
    }
    const a = h("a", { href: u, hidden: true });
    document.body.append(a); a.click(); a.remove();
  }
  // the share sheet with a PDF: "ok", the error's name, or null (not wanted after all)
  async function shareFile(f) {
    const data = { files: [f], title: f.name.replace(/\.pdf$/i, "") };
    const go = async () => {
      try { await navigator.share(data); return "ok"; } catch (e) { return e.name; }
    };
    let res = await go();
    // making the PDF took longer than the browser's tap allowance: one more tap
    if (res === "NotAllowedError") {
      if (!(await modal({ title: t("pdfReady"), body: h("p", { text: f.name + " · " + size(f.size) }), buttons: [{ label: t("share"), icon: "shareSheet", kind: "primary", value: true }] }))) return null;
      res = await go();
    }
    return res;
  }
  // to the user's own server (Settings → Upload), instead of saving
  async function uploadPdf(r, done = new Set()) {
    if (!Doc.pages.length) return;
    try { r = r || await makePdf(); } catch (e) { busy(false); pdfError(e); return; }
    if (!r) return;
    const pdf = new File([r.blob], r.name, { type: "application/pdf" });
    let where;
    try {
      const photos = [];
      if (Upload.photos()) for (let i = 0; i < Doc.pages.length; i++) photos.push(...photoFiles(Doc.pages[i], i));
      busy(true, t("uploading"), { progress: 0 });
      where = await Upload.upload(t, pdf, photos, (x) => busy(true, t("uploading"), { progress: x }), r.sent = r.sent || new Map());
    } catch (e) {
      busy(false);
      const v = await modal({ title: t("uploadFailed"), body: h("p", { text: e.message }), buttons: [
        { label: t("retry"), kind: "primary", value: "again", icon: "refresh" }, { label: t("saveOnDevice"), kind: "tonal", value: "save", icon: "download" }] });
      if (v === "again") return uploadPdf(r, done);
      if (v === "save") return savePdf(r, done);
      return;
    } finally { busy(false); }
    counted(r.name);
    done.add("uploaded");
    await afterExport(r, "uploaded", done, where);
  }
  const size = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + " KB" : (b / 1048576).toFixed(1).replace(".", LANG === "de" ? "," : ".") + " MB");
  // done: start a new document or keep this one
  async function afterExport(r, how, done, where) {
    docExported();
    const text = h("div", { class: "donebox" }, h("div", { class: "donecheck", html: ICONS.check }),
      h("p", { class: "donename", text: r.name }),
      h("p", { class: "muted", text: t("pdfInfo", { n: Doc.pages.length, size: size(r.blob.size) }) + (S.ocr && Doc.pages.some((p) => p.out && p.out.ocr && p.out.ocr.lines.length) ? " · " + t("pdfSearchable") : "") }),
      where ? h("p", { class: "muted upwhere", text: where }) : null);
    const up = Upload.active();
    // done first; the other way out of the app; then, quietly, the same again
    // with Upload on, it takes the place of saving (saving stays, quietly)
    const second = how !== "shared" ? { label: t("share"), kind: "tonal", value: "share", icon: "shareSheet" }
      : up ? { label: t("upload"), kind: "tonal", value: "upload", icon: "upload" } : { label: t("save"), kind: "tonal", value: "save", icon: "download" };
    const v = await modal({ title: t(how === "shared" ? "doneShared" : how === "uploaded" ? "doneUploaded" : "doneSaved"), body: text,
      buttons: [{ label: t("done"), kind: "primary", value: "new", icon: "check" }, second,
        how === "shared" ? { label: t("shareAgain"), value: "share" } : null,
        up && how !== "saved" ? { label: t("saveOnDevice"), value: "save" } : null,
        { label: t("pagesAsImages"), value: "images" }] });
    if (v === "images") { await pagesAsImages(); return afterExport(r, how, done, where); }
    if (v === "share") return sharePdf(r, done);
    if (v === "upload") return uploadPdf(r, done);
    if (v === "save") return savePdf(r, done);
    if (v !== "new") { saveDoc(); return; } // closed: back to the open document (kept over a reload)
    if (pagesView.preview) pagesView.preview(); // (what is on top first)
    clearDoc(); if (pagesView.close) pagesView.close(); home();
    afterDone();
  }
  // back on the start screen after a finished document: install the app
  // (where the browser offers it), else now and then: tell friends
  function afterDone() {
    const n = Store.get("doneCount", 0) + 1;
    Store.set("doneCount", n);
    paintHome();
    if (Install.can()) setTimeout(() => toast(t("doneInstall"), "", 9000, { label: t("install"), run: () => Install.run() }), 500);
    else if (n === 2 || n % 5 === 0) setTimeout(() => toast(t("doneRecommend"), "", 9000, { label: t("share"), run: shareApp }), 500);
  }

  // ------------------------------------------------------------ add pages
  // photos from the phone (several at once): one after the other through
  // the corner editor (or straight in with the editor switched off)
  const pickInput = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: () => { const fs = [...pickInput.files]; pickInput.value = ""; if (fs.length && Cam.view && Cam.close) Cam.close(); addFiles(fs); } });
  const camInput = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: () => { const f = camInput.files[0]; camInput.value = ""; if (f) addFiles([f], "camera"); } });
  document.body.append(pickInput, camInput);
  document.body.append(pdfInput);
  async function addFiles(files, from = "pick") {
    files = files.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i.test(f.name || ""));
    if (!files.length) return;
    let added = 0;
    for (let i = 0; i < files.length; i++) {
      const r = await addPage(files[i], { from, i, n: files.length });
      if (r === "stop") break;
      if (r === true) added++;
    }
    if (added) pages();
    App.screenLet();
  }
  // a new page from a photo; true when one was made, "again" (another
  // photo), "stop" (closed)
  async function addPage(src, opt = {}) {
    // a photo of our own camera is nowhere else: kept until it is a page (or not wanted)
    const mine = opt.from === "camera" || opt.from === "left";
    if (mine) keepShot(src);
    const r = await photoToPage(src, opt);
    if (mine) { if (r !== true) keepShot(null); else storeAll().then((ok) => { if (ok) keepShot(null); }); }
    return r;
  }
  // the photo found at the start (the app was ended while it was open)
  async function takeLeft() {
    const src = Shot.left;
    Shot.left = null;
    paintHome();
    if (await addPage(src, { from: "left" }) === true) pages();
    App.screenLet();
  }
  function dropLeft() {
    const src = Shot.left;
    Shot.left = null; keepShot(null); paintHome();
    toast(t("photoDropped"), "", 5000, () => { Shot.left = src; keepShot(null); paintHome(); });
  }
  async function photoToPage(src, opt) {
    let found = null;
    if (!S.review) {
      busy(true, t("pageFinding"));
      try { const bm = await bitmap(src); found = Scan().detect(bm, bm.width, bm.height); if (bm.close) bm.close(); } catch { found = null; }
      busy(false);
    }
    let res;
    if (found) res = { q: found, rot: 0 };
    else if (!S.review) {
      // no page found, and no editor wanted: the frame's area, to fix later
      try { const bm = await bitmap(src); res = { q: wholePhoto(bm.width, bm.height), rot: 0 }; if (bm.close) bm.close(); toast(t("pageGuessed"), "", 4500); }
      catch { toast(t("noImage"), "err"); return false; }
    } else res = await editCorners(src, null, opt);
    if (!res || res === "again" || res === "skip") return res === "again" ? "again" : res === "skip" ? false : "stop";
    const p = { id: newId(), src, q: Scan().order(res.q), rot: res.rot, mode: newLook(), autoRot: !!res.rot }; // turned by hand: as it is
    busy(true, t("pageWorking"));
    try { await renderPage(p); } catch (e) { busy(false); toast(t("pageFailed") + " " + (e.message || ""), "err"); return false; }
    busy(false);
    Doc.pages.push(p);
    Doc.cur = Doc.pages.length - 1;
    saveDoc();
    pageNotes(p);
    if ("done" in res) opt.done = res.done;
    return true;
  }
  // after a new page: a photo with less resolution than asked (kept as it
  // is, not blown up), and a dark page (a blackboard): offered inverted
  // the resolution note once per document (every photo of a camera is alike)
  function pageNotes(p) {
    if (p.out && p.out.dpi < p.dpi && !Doc.saidLow) { Doc.saidLow = true; toast(t("lowRes", { dpi: p.out.dpi }), "", 5000); }
    if (p.dark && !p.inv) toast(t("darkPage"), "", 8000, { label: t("invert"), run: () => setInvert(p, true) });
  }
  async function setInvert(p, on) {
    if (!Doc.pages.includes(p)) return;
    p.inv = on; p.darkDone = true; clearTimeout(p.darkT);
    busy(true, t("pageWorking"));
    try { await renderPage(p); } catch { /* keeps its picture */ }
    busy(false);
    if (pagesView.paint) pagesView.paint();
    if (Cam.paint) Cam.paint();
    if (on) toast(t("inverted"), "ok", 5000, () => setInvert(p, false));
  }

  // ------------------------------------------------------------ settings
  // jump: the setting to show (scrolled to and marked): "dpi", "ocr", "legal"
  async function settings(jump) {
    Store.set("tipHome", true); // found: no need to point at them
    if (Home.tip) { Home.tip = false; paintHome(); }
    const seg = (name, value, opts, onchange) => h("div", { class: "seg wide", role: "radiogroup", "aria-label": name },
      ...opts.map(([v, label]) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(v === value), class: v === value ? "on" : "", text: label,
          onclick: () => { for (const x of b.parentNode.children) { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", String(x === b)); } onchange(v); } });
        return b;
      }));
    const sw = (label, sub, on, onchange, key) => {
      const box = h("input", { type: "checkbox", class: "switch", checked: on, onchange: () => onchange(box.checked) });
      return h("label", { class: "setrow", "data-key": key || null }, h("span", { class: "settext" }, h("b", { text: label }), sub ? h("small", { class: "muted", text: sub }) : null), box);
    };
    let reload = false;
    const group = (label, key, ...kids) => h("div", { class: "setgroup", "data-key": key || null }, h("div", { class: "setlabel", text: label }), ...kids);
    const section = (label, ic, note) => h("h3", { class: "setsection" }, h("span", { text: label }), note ? h("small", { class: "setnote", text: note }) : null);
    // Upload: its own sheet (upload.js); here only where it goes
    function upRow() {
      const say = () => (Upload.active() ? t("upOn", { to: Upload.label(t) }) : t("upHint")), sub = h("small", { class: "muted", text: say() });
      return h("button", { class: "setrow setlink upload", type: "button", "data-key": "upload", onclick: async () => {
        if (await Upload.edit({ h, t, modal, icon })) { sub.textContent = say(); if (pagesView.paint) pagesView.paint(); }
      } }, h("span", { class: "featic", "aria-hidden": "true", html: ICONS.upload }), h("span", { class: "settext" }, h("b", { text: t("upTitle") }), sub), icon("chevronDown"));
    }
    // the file name: a pattern, its parts inserted with a tap (no braces to
    // type on a phone), the next name shown below
    function nameGroup() {
      const input = h("input", { class: "input", value: S.namePat, "aria-label": t("setName"), autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
      const next = h("small", { class: "muted namenext" });
      const show = () => { const d = new Date(); next.textContent = "→ " + cleanName(fillName(S.namePat, d, lastNo(fillName(S.namePat, d)) + 1)) + ".pdf"; };
      const set = (v) => {
        S.namePat = v.trim() || NAME_DEF;
        Store.set("namePat", S.namePat);
        // the open document takes the new pattern (unless renamed by hand)
        if (Doc.auto && Doc.pages.length) { Doc.name = null; docName(); saveDoc(); if (pagesView.paint) pagesView.paint(); }
        show();
      };
      input.addEventListener("input", () => set(input.value));
      const tok = (label, k) => h("button", { class: "chip", type: "button", text: label, onclick: () => {
        const a = input.selectionStart == null ? input.value.length : input.selectionStart, b = input.selectionEnd == null ? a : input.selectionEnd;
        input.setRangeText(k, a, b, "end"); input.focus(); set(input.value);
      } });
      show();
      return group(t("setName"), "name", input,
        h("div", { class: "chips" }, tok(t("tokYear"), "{YYYY}"), tok(t("tokMonth"), "{MM}"), tok(t("tokDay"), "{DD}"), tok(t("tokHour"), "{hh}"), tok(t("tokMinute"), "{mm}"), tok(t("tokCount"), "{n}"),
          h("button", { class: "chip plain", type: "button", text: t("setNameReset"), onclick: () => { input.value = NAME_DEF; set(NAME_DEF); } })),
        next, h("small", { class: "muted", text: t("setNameHint") }));
    }
    const body = h("div", { class: "settings" },
      section(t("setDocs"), "doc"),
      group(t("setDpi"), "dpi", seg(t("setDpi"), S.dpi, [[300, "300 dpi"], [200, "200 dpi"], [150, "150 dpi"]], (v) => { S.dpi = v; Store.set("dpi", v); }), h("small", { class: "muted", text: t("setDpiHint") })),
      group(t("setPaper"), "paper", seg(t("setPaper"), S.paper, [["a4", "A4"], ["letter", "Letter"]], (v) => { S.paper = v; Store.set("paper", v); applyPaper(); })),
      group(t("setLook"), "", seg(t("setLook"), S.look, LOOKS.map(([m, k]) => [m, t(k)]), (v) => { S.look = v; Store.set("look", v); })),
      nameGroup(),
      sw(t("setAutoShot"), t("setAutoShotHint"), S.autoShot, (v) => { S.autoShot = v; Store.set("autoShot", v); }),
      sw(t("setReview"), t("setReviewHint"), S.review, (v) => { S.review = v; Store.set("review", v); }),
      sw(t("setAutoRotate"), t("setAutoRotateHint"), S.autoRotate, (v) => { S.autoRotate = v; Store.set("autoRotate", v); }),
      sw(t("ocrLabel"), t("setOcrHint"), S.ocr, (v) => { S.ocr = v; Store.set("ocr", v); if (v) Doc.pages.forEach((p) => ocrStart(p)); if (pagesView.paint) pagesView.paint(); }, "ocr"),
      upRow(),
      section(t("setApp"), "phone", "v" + VERSION),
      PHONE ? sw(t("setQuick"), t("setQuickHint"), S.quick, (v) => { S.quick = v; Store.set("quick", v); }) : null,
      group(t("setLang"), "", seg(t("setLang"), S.lang, [["auto", t("auto")], ["de", "Deutsch"], ["en", "English"]], (v) => { S.lang = v; Store.set("lang", v); reload = true; })),
      group(t("setTheme"), "", seg(t("setTheme"), S.theme, [["auto", t("auto")], ["light", t("light")], ["dark", t("dark")]], (v) => { S.theme = v; Store.set("theme", v); applyTheme(); })),
      Install.can() ? h("button", { class: "btn tonal", type: "button", onclick: () => Install.run() }, icon("install"), h("span", { text: t("install") })) : null,
      h("button", { class: "btn tonal", type: "button", onclick: shareApp }, icon("shareSheet"), h("span", { text: t("shareApp") })),
      // privacy, imprint, terms: also here (with quick start the start screen is skipped)
      h("div", { class: "setlegal", "data-key": "legal" }, legalLinks()));
    const onOpen = () => {
      const el = jump && body.querySelector('[data-key="' + jump + '"]');
      if (!el) return;
      setTimeout(() => { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1800); }, 250);
    };
    await modal({ title: t("settings"), body, buttons: [], wide: true, onOpen, size: jump ? "l" : undefined });
    // a new resolution: the pages of the open document are made again with it
    const redo = Doc.pages.filter((p) => p.out && !p.pdf && (p.dpi !== S.dpi || (p.paper || "a4") !== S.paper));
    if (redo.length) {
      for (let i = 0; i < redo.length; i++) {
        busy(true, t("pagesRedo", { i: i + 1, c: redo.length }));
        try { await renderPage(redo[i]); } catch { /* the page keeps its picture */ }
      }
      busy(false);
      if (pagesView.paint) pagesView.paint();
    }
    if (reload) { await pagesMade(); if (!(await storeAll())) { toast(t("reloadLater"), "err", 8000); return; } sessionStorage.setItem("scandoc.view", pagesView.paint ? "pages" : ""); location.reload(); }
  }
  // what ScanDoc does, in short points: the promises first (the line on the
  // start screen shows some of them; a tap opens all), then the features
  const TRUST = [["phone", "trustLocal"], ["offline", "trustOffline"], ["eyeOff", "trustNoTrack"], ["userOff", "trustNoAccount"]];
  const FEATS = [["pageFind", 1], ["text", 2], ["search", 9], ["invert", 3], ["edit", 4], ["shareSheet", 5], ["picture", 6], ["lock", 7], ["install", 8]];
  const point = (ic, title, text) => h("li", null, h("span", { class: "featic", "aria-hidden": "true", html: ICONS[ic] }), h("div", null, h("b", { text: t(title) }), h("span", { class: "muted", text: t(text) })));
  const allFeats = async () => { if (await modal({ title: t("featTitle"), wide: true, buttons: [{ label: t("shareApp"), kind: "primary", value: true, icon: "shareSheet" }],
    body: h("ul", { class: "featlist" }, TRUST.map(([ic, k]) => point(ic, k, k + "Text")), FEATS.slice(0, 7).map(([ic, n]) => point(ic, "f" + n, "f" + n + "t"))) })) shareApp(); };

  // ------------------------------------------------------------ install
  // Chrome/Edge/Samsung: the browser's own prompt (beforeinstallprompt);
  // iPhone/iPad Safari: a short how-to (Share → Add to Home Screen).
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const Install = {
    ev: null,
    // only on phones and tablets: on a computer the page is the app
    can: () => PHONE && !standalone() && (!!Install.ev || ios),
    async run() {
      if (Install.ev) {
        const e = Install.ev;
        Install.ev = null;
        e.prompt();
        try { await e.userChoice; } catch { /* */ }
        paintHome();
        return;
      }
      if (ios) {
        await modal({ title: t("installTitle"), body: h("ol", { class: "steps" },
          h("li", {}, h("span", { text: t("iosStep1") }), h("span", { class: "inlineic", html: ICONS.shareSheet })),
          h("li", { text: t("iosStep2") }), h("li", { text: t("iosStep3") })), buttons: [{ label: t("ok"), kind: "primary", value: true, icon: "check" }] });
      }
    },
  };
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); Install.ev = e; paintHome(); });
  addEventListener("appinstalled", () => { Install.ev = null; toast(t("installed"), "ok"); paintHome(); });

  // ------------------------------------------------------------ drag and drop
  // files from outside (dropped, sent to ScanDoc, opened with it): PDFs are
  // opened (in the open document: added), photos become pages
  async function takeFiles(fs) {
    const pdfs = fs.filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name || "")), rest = fs.filter((f) => !pdfs.includes(f));
    if (pdfs.length && !(await App.openPdfs(pdfs, !!pagesView.paint))) return;
    if (rest.length) addFiles(rest, "share");
  }
  // photos sent to the app go through the editor, or are asked for first
  async function takeShared(fs) {
    const pdf = fs.some((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
    if (fs.length && !pdf && !S.review && !(await modal({ title: t("sharedTitle"), body: h("p", { text: t("sharedText", { n: fs.length }) }), buttons: [{ label: t("sharedAdd"), kind: "primary", value: true, icon: "plus" }] }))) return;
    takeFiles(fs);
  }
  // shared to the app: the service worker kept the files in its inbox
  async function fromInbox() {
    const cache = await caches.open("inbox"), fs = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      fs.push(new File([await res.blob()], decodeURIComponent(res.headers.get("X-Name") || "") || "scan", { type: res.headers.get("Content-Type") || "" }));
    }
    await caches.delete("inbox");
    return fs;
  }
  function dropTarget(el) {
    let depth = 0;
    el.addEventListener("dragenter", (ev) => { if ([...(ev.dataTransfer && ev.dataTransfer.types) || []].includes("Files")) { ev.preventDefault(); depth++; document.body.classList.add("dropping"); } });
    el.addEventListener("dragover", (ev) => { if ([...(ev.dataTransfer && ev.dataTransfer.types) || []].includes("Files")) ev.preventDefault(); });
    el.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; document.body.classList.remove("dropping"); } });
    el.addEventListener("drop", (ev) => {
      ev.preventDefault(); depth = 0; document.body.classList.remove("dropping");
      takeFiles([...(ev.dataTransfer && ev.dataTransfer.files) || []]);
    });
  }

  // ------------------------------------------------------------ home
  // The start screen: what the app does, the two ways in, the promise
  // (stays on the device, offline, free) and, when it can, installing.
  const Home = { el: null };
  function home() { paintHome(); }
  function paintHome() {
    if (!Home.el) {
      Home.el = h("main", { class: "screen home" });
      app.replaceChildren(Home.el);
      dropTarget(Home.el);
    }
    const n = Doc.pages.length, last = Doc.pages[n - 1];
    if (last && last.pdf && !last.thumb && !last.thumbP) App.pdfLook(last, "thumb").then((made) => { if (made && Doc.pages.includes(last)) { storePage(last); paintHome(); } });
    const resume = n ? h("div", { class: "card resume" },
      h("button", { class: "resopen", type: "button", onclick: pages },
        h("span", { class: "resthumb" + (last.thumb ? "" : " load") }, h("img", { src: last.thumb || "", alt: "" })),
        h("span", { class: "restext" }, h("b", { text: t("resumeTitle") }), h("small", { class: "muted", text: t("resumeText", { n }) }))),
      ibtn("trash", t("discardTitle"), discardDoc)) : null;
    // a photo that was open when the app was ended
    const left = Shot.left ? h("div", { class: "card resume" },
      h("button", { class: "resopen left", type: "button", onclick: takeLeft },
        h("span", { class: "restext" }, h("b", { text: t("leftTitle") }), h("small", { class: "muted", text: t("leftText") }))),
      ibtn("trash", t("discardPhoto"), dropLeft)) : null;
    // a document to continue: no install card (the hero would be pushed off)
    const inst = !n && !left && Install.can() && !Home.noInstall ? h("div", { class: "card install" },
      h("span", { class: "instic", html: ICONS.install }),
      h("span", { class: "restext" }, h("b", { text: t("installTitle") }), h("small", { class: "muted", text: t("installText") })),
      h("button", { class: "btn primary small", type: "button", text: t("install"), onclick: () => Install.run() }),
      ibtn("close", t("notNow"), () => { Home.noInstall = true; paintHome(); }, "small")) : null;
    // once, after the first finished document and when nothing else is up:
    // there are settings
    if (!n && !left && !inst && !Store.get("tipHome", false) && Store.get("doneCount", 0)) { Home.tip = true; Store.set("tipHome", true); }
    const tip = Home.tip && !n && !left && !inst ? h("div", { class: "card resume tipset" },
      h("button", { class: "resopen", type: "button", onclick: () => settings() },
        h("span", { class: "instic", html: ICONS.settings }),
        h("span", { class: "restext" }, h("b", { text: t("tipSetTitle") }), h("small", { class: "muted", text: t("tipSetText") }))),
      ibtn("close", t("notNow"), () => { Home.tip = false; paintHome(); }, "small")) : null;
    Home.el.replaceChildren(
      h("header", { class: "topbar" }, h("span", { class: "brand" }, h("img", { src: "icons/icon.svg", alt: "", width: 28, height: 28 }), h("b", { text: t("appName") })),
        h("span", { class: "topend" }, ghLink("ibtn ghtop"), ibtn("settings", t("settings"), settings))),
      h("section", { class: "hero" },
        heroArt(),
        h("h1", { text: t("heroTitle") }),
        h("p", { class: "muted", text: t("heroText") })),
      h("div", { class: "homecards" }, left, resume, inst, tip),
      h("div", { class: "homeactions" },
        h("button", { class: "btn primary big", type: "button", onclick: camera }, icon("camera"), h("span", { text: t("scanCamera") })),
        h("button", { class: "btn big", type: "button", onclick: () => pickInput.click() }, icon("picture"), h("span", { text: t("pickPhotos") })),
        h("div", { class: "homemore" }, h("small", { class: "muted drophint", text: t("dropHint") }),
          h("div", { class: "pdflinks" },
            h("button", { class: "linkbtn small", type: "button", onclick: () => openPdf(false) }, icon("doc"), h("span", { text: t("openPdf") }))))),
      h("footer", { class: "promise" },
        // "Features: …", a link with a few of them behind; a tap opens all
        h("button", { class: "trust", type: "button", onclick: allFeats, "aria-haspopup": "dialog" }, h("b", { text: t("trustLink") }),
          ["trustLocal", "trustOffline", "trustNoAccount"].map((k, i) => [i ? h("i", { "aria-hidden": "true", text: "·" }) : null, h("span", { text: t(k) })]).flat().filter(Boolean)),
        legalLinks()));
    const side = sidePanels();
    Home.el.classList.toggle("withpromo", side.some((x) => x.tagName === "ASIDE"));
    Home.el.classList.toggle("withtabs", side.some((x) => x.classList.contains("promotabs")));
    Home.el.append(...side);
  }
  // throw the unsaved document away (asks first)
  // no question first: the toast brings the document back
  async function discardDoc() {
    const keep = { pages: Doc.pages.slice(), cur: Doc.cur, name: Doc.name, auto: Doc.auto, pdfName: Doc.pdfName };
    clearDoc();
    if (pagesView.close) pagesView.close();
    paintHome();
    toast(t("discarded"), "", 8000, () => {
      if (Doc.pages.length) return; // a new document was started meanwhile
      Doc.name = keep.name; Doc.auto = keep.auto; Doc.pdfName = keep.pdfName;
      Doc.pages = keep.pages;
      Doc.cur = keep.cur;
      for (const p of Doc.pages) { urls(p); storePage(p); }
      saveDoc();
      paintHome();
      pages();
    });
    return true;
  }
  // imprint, privacy, terms (static pages, German and English)
  const LEGAL = [["imprint", "imprint"], ["privacy", "privacyTitle"], ["terms", "terms"], ["licenses", "licenses"]];
  const legalLinks = () => h("nav", { class: "legal", "aria-label": t("legalTitle") }, LEGAL.slice(0, 3).map(([f, k]) =>
    h("a", { href: "legal/" + f + ".html", text: t(k), onclick: (ev) => { if (!LegalTT && window.trustedTypes) return; ev.preventDefault(); legal(f); } })));

  // the legal pages, shown in a sheet: our own static pages, parsed inert and
  // copied element by element through an allow-list (no markup is inserted as is)
  let LegalTT = null;
  if (window.trustedTypes && trustedTypes.createPolicy) try { LegalTT = trustedTypes.createPolicy("scandoc-legal", { createHTML: (x) => x }); } catch { /* not allowed: legal links open as pages */ }
  const ALLOWED = new Set(["H1", "H2", "H3", "P", "UL", "OL", "LI", "B", "STRONG", "EM", "I", "A", "SPAN", "BR", "HR", "DETAILS", "SUMMARY"]);
  const CLASSES = new Set(["gh", "ph", "muted", "badge", "lic", "lic-name", "count", "terms", "yes", "no", "used"]);
  function cleanNode(n, open) {
    if (n.nodeType === 3) return document.createTextNode(n.nodeValue);
    if (n.nodeType !== 1) return null;
    const kids = [...n.childNodes].map((c) => cleanNode(c, open)).filter(Boolean);
    if (!ALLOWED.has(n.tagName)) return kids.length ? h("span", {}, kids) : null;
    const el = document.createElement(n.tagName === "H1" ? "h3" : n.tagName === "H2" ? "h4" : n.tagName === "H3" ? "h5" : n.tagName.toLowerCase());
    const cls = (n.getAttribute("class") || "").split(/\s+/).filter((c) => CLASSES.has(c));
    if (cls.length) el.className = cls.join(" ");
    if (n.tagName === "A") {
      const href = n.getAttribute("href") || "", inApp = href.match(/^(imprint|privacy|terms|licenses)\.html(?:#(de|en|texts))?$/), lang = href.match(/^#(de|en|texts)$/);
      if (inApp || lang) { el.href = "legal/" + (inApp ? inApp[1] : "") + ".html"; el.addEventListener("click", (ev) => { ev.preventDefault(); open(inApp ? inApp[1] : null, inApp ? inApp[2] : lang[1]); }); }
      else if (/^https:\/\//.test(href)) { el.href = href; el.target = "_blank"; el.rel = "noopener noreferrer"; }
      else return h("span", {}, kids);
    }
    el.append(...kids);
    return el;
  }
  async function legal(file, jump) {
    const tabs = h("div", { class: "legaltabs", role: "tablist" });
    const langs = h("div", { class: "legallangs", role: "radiogroup", "aria-label": t("setLang") });
    let shown = LANG === "de" ? "de" : "en";
    const doc = h("div", { class: "legaldoc", lang: "" });
    const body = h("div", { class: "legalwrap" }, tabs, doc);
    const open = async (f, to) => {
      f = f || file; file = f;
      tabs.replaceChildren(...LEGAL.map(([x, k]) => h("button", { type: "button", role: "tab", class: x === f ? "on" : "", "aria-selected": String(x === f), text: t(x === "terms" ? "termsShort" : x === "privacy" ? "privacyShort" : x === "licenses" ? "licensesShort" : k), onclick: () => open(x) })));
      let html;
      try { html = await (await fetch("legal/" + f + ".html")).text(); } catch { doc.replaceChildren(h("p", { text: t("offlineLegal") })); return; }
      const parsed = new DOMParser().parseFromString(LegalTT ? LegalTT.createHTML(html) : html, "text/html");
      const arts = ["de", "en"].map((l) => parsed.getElementById(l)).filter(Boolean), texts = parsed.getElementById("texts");
      // one language at a time, with a switch; the licence texts (English) under both
      const paint = () => {
        const art = arts.find((x) => x.id === shown) || arts[0];
        doc.replaceChildren(...[art, texts].filter(Boolean).map((a) => h("section", { id: "legal-" + a.id, lang: a.id === "texts" ? "en" : a.id }, [...a.childNodes].map((c) => cleanNode(c, open)).filter(Boolean))));
        langs.replaceChildren(...arts.map((a) => h("button", { type: "button", role: "radio", class: a.id === shown ? "on" : "", "aria-checked": String(a.id === shown), lang: a.id,
          text: a.id.toUpperCase(), title: a.id === "de" ? "Deutsch" : "English", onclick: () => { shown = a.id; paint(); const sc = doc.closest(".sheetbody"); if (sc) sc.scrollTop = 0; } })));
      };
      paint();
      doc.parentElement && (doc.closest(".sheetbody").scrollTop = 0);
      if (to) jumpTo(to);
    };
    const jumpTo = (l) => { if (l === "de" || l === "en") { if (shown !== l) { shown = l; open(file); } return; } const sec = doc.querySelector("#legal-" + l), sc = doc.closest(".sheetbody"); if (sec && sc) sc.scrollTo({ top: sec.offsetTop - sc.offsetTop - 8, behavior: "smooth" }); };
    await modal({ title: t("legalTitle"), body, size: matchMedia("(min-width: 700px) and (min-height: 560px)").matches ? "m" : "l", buttons: [],
      onOpen: (a) => {
        // the language switch beside the title, in one row
        a.box.querySelector(".sheetx").before(langs);
        open(file, jump);
      } });
  }
  const appUrl = () => location.origin + location.pathname.replace(/index\.html$/, "");
  // tell others about ScanDoc
  const shareApp = () => shareText({ title: t("appName"), text: t("shareAppText"), url: appUrl() }, "noShareLink", "copyLink");
  // desktop, right half: two panels on top of each other. "Best on your
  // phone" on top; closed, the features below show. Each closed panel
  // leaves a tab at the edge that brings it to the front again.
  function sidePanels() {
    if (standalone() || !window.qrcode) return [];
    const phoneOff = Store.get("promoHide", false), featOff = Store.get("featHide", false);
    const tab = (ic, label, run) => h("button", { class: "promotab", type: "button", onclick: () => { run(); paintHome(); } }, icon(ic), h("span", { text: label }));
    const tabs = [phoneOff ? tab("phone", t("phoneTab"), () => Store.set("promoHide", false)) : null,
      featOff ? tab("features", t("featTab"), () => { Store.set("featHide", false); Store.set("promoHide", true); }) : null].filter(Boolean);
    const panel = !phoneOff ? phonePromo() : !featOff ? featPanel() : null;
    return [panel, tabs.length ? h("div", { class: "promotabs" }, tabs) : null].filter(Boolean);
  }
  // the footer of both panels: GitHub left, sharing right
  const panelBtns = () => h("div", { class: "promobtns" },
    ghLink("btn small ghost"),
    h("button", { class: "btn small", type: "button", onclick: shareApp }, icon("shareSheet"), h("span", { text: t("shareApp") })));
  // what ScanDoc does, in short points
  function featPanel() {
    return h("aside", { class: "promo feat", "aria-label": t("featTitle") },
      ibtn("close", t("notNow"), () => { Store.set("featHide", true); paintHome(); }, "promoclose"),
      h("div", { class: "promohead" },
        h("span", { class: "promobadge" }, icon("github"), h("span", { text: t("featBadge") })),
        h("h2", { text: t("featTitle") })),
      h("ul", { class: "featlist" }, FEATS.map(([ic, n]) => point(ic, "f" + n, "f" + n + "t"))),
      panelBtns());
  }
  // ScanDoc is made for the phone: the app in a phone, and the way to get it there
  function phonePromo() {
    const url = appUrl();
    const qr = qrcode(0, "M");
    qr.addData(url); qr.make();
    const n = qr.getModuleCount();
    const qrCanvas = (cls, px) => {
      const c = h("canvas", { class: cls, width: (n + 4) * px, height: (n + 4) * px, role: "img", "aria-label": "QR: " + url });
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#0f172a";
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + 2) * px, (y + 2) * px, px, px);
      return c;
    };
    // a click: the code large, easier for the phone's camera
    const cv = h("button", { class: "qrbtn", type: "button", title: t("qrBig"), "aria-label": t("qrBig"),
      onclick: () => modal({ title: t("phoneTitle"), body: h("div", { class: "qrlarge" }, qrCanvas("qr big", 12), h("b", { class: "url", text: url.replace(/^https?:\/\//, "").replace(/\/$/, "") })),
        buttons: [] }) }, qrCanvas("qr", 8));
    const box = h("aside", { class: "promo", "aria-label": t("phoneTitle") },
      ibtn("close", t("notNow"), () => { Store.set("promoHide", true); paintHome(); }, "promoclose"),
      // headline and text on top, the phone with its code in the middle,
      // the links at the foot (GitHub left, sharing right)
      h("div", { class: "promohead" },
        h("span", { class: "promobadge" }, icon("phone"), h("span", { text: t("phoneBadge") })),
        h("h2", { text: t("phoneTitle") }),
        h("p", { class: "muted", text: t("phoneText") })),
      h("div", { class: "promorow" },
        h("div", { class: "phone", "aria-hidden": "true" }, h("div", { class: "phonescreen" },
          ["home", "editor", "pages"].map((x) => h("img", { src: "screenshots/" + (LANG === "de" ? "de/" : "") + x + ".png", alt: "", width: 563, height: 1218, decoding: "async" })))),
        h("div", { class: "promoqr" }, cv, h("span", { class: "promoqrcap" }, icon("phone"), h("span", { text: t("phoneScan") })))),
      panelBtns());
    return box;
  }
  // the source code on GitHub (the classic mark)
  const REPO = "https://github.com/gf78/ScanDoc";
  const ghLink = (cls) => { const a = h("a", { class: cls, href: REPO, target: "_blank", rel: "noopener", title: "GitHub", "aria-label": "GitHub – " + t("sourceCode") }); setHTML(a, ICONS.github + (cls.startsWith("btn") ? "<span>GitHub</span>" : "")); return a; };
  // a page with its corners marked, in the app's colours; in a slow loop
  // the corners find the page, a light reads it, done (still with reduced
  // motion; HERO_ANIM false: the still picture)
  const HERO_ANIM = !/[?&]hero=still/.test(location.search);
  function heroArt() {
    const d = h("div", { class: "heroart" + (HERO_ANIM ? " anim" : ""), "aria-hidden": "true" });
    setHTML(d, '<svg viewBox="0 0 160 120" width="160" height="120"><defs><linearGradient id="hscan" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity="0"/><stop offset="1" stop-color="currentColor" stop-opacity=".35"/></linearGradient>' +
      '<clipPath id="hclip"><rect x="44" y="10" width="72" height="100" rx="6"/></clipPath></defs>' +
      '<rect x="44" y="10" width="72" height="100" rx="6" class="hpage"/><path d="M56 32h48M56 44h48M56 56h36M56 68h44M56 80h28" class="hline"/>' +
      '<g clip-path="url(#hclip)"><rect x="44" y="-14" width="72" height="24" class="hscan" fill="url(#hscan)"/></g>' +
      '<path d="M36 22V8h14" class="hmark m1"/><path d="M110 8h14v14" class="hmark m2"/><path d="M124 98v14h-14" class="hmark m3"/><path d="M50 112H36V98" class="hmark m4"/>' +
      // done: a PDF
      '<g class="hpdf"><rect x="64" y="86" width="32" height="15" rx="7.5"/><text x="80" y="97" text-anchor="middle">PDF</text></g></svg>');
    return d;
  }

  // ------------------------------------------------------------ updates
  // On every start (and back in front) the browser checks sw.js for a new version.
  // A new version installs and takes over by itself; the page reloads at
  // once on the start screen, else as soon as nothing is open (the
  // document is kept in store.js, nothing is lost).
  const Upd = { pending: false };
  // a new version waits until nothing is open (no camera, dialog, undo or
  // work under way; the app may be hidden by a share sheet or file picker):
  // checked every few seconds
  const idleNow = () => !(document.hidden || layers.length || !navIdle() || Busy.el || Cam.view || Making.n || document.querySelector(".toastbtn"));
  async function reloadIfIdle() {
    if (!Upd.pending || Upd.busy || Date.now() < (Upd.wait || 0) || !idleNow()) return;
    Upd.busy = true;
    // not while something is in memory only: tried again in a minute
    try { if (!(await storeAll())) { Upd.wait = Date.now() + 60000; return; } } finally { Upd.busy = false; }
    if (!idleNow()) return;
    Upd.pending = false;
    try { sessionStorage.setItem("scandoc.updated", "1"); } catch { /* private mode: no note */ }
    location.reload();
  }
  // after that reload: a short note, with the version only when it is a new one
  function updateNote() {
    try {
      let is = sessionStorage.getItem("scandoc.updated");
      sessionStorage.removeItem("scandoc.updated");
      // 1.2.0 and before left no mark: a reload, not the first visit, and no
      // version noted yet
      if (localStorage.getItem("scandoc.version") == null) {
        const nav = performance.getEntriesByType("navigation")[0];
        is = is || (nav && nav.type === "reload" && navigator.serviceWorker && navigator.serviceWorker.controller);
      }
      const was = localStorage.getItem("scandoc.version"), now = JSON.stringify(VERSION);
      if (was !== now) localStorage.setItem("scandoc.version", now);
      if (is) toast(t(was && was !== now ? "updatedTo" : "updated", { v: VERSION }), "ok", 4500);
    } catch { /* private mode */ }
  }
  function serviceWorker() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!had) return; // the first install: nothing to reload
      Upd.pending = true;
      reloadIfIdle();
      setInterval(reloadIfIdle, 3000);
    });
    // sw.js carries a hash of all files: any change is a new version, also
    // under the same version number. Checked at the start and whenever the
    // app comes back to the front (an installed app may stay open for days)
    navigator.serviceWorker.register(TT ? TT.createScriptURL("sw.js") : "sw.js", { scope: "./", updateViaCache: "none" })
      .then((reg) => {
        let last = Date.now();
        const check = () => { last = Date.now(); reg.update().catch(() => {}); };
        check();
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden && Date.now() - last > 60000) check();
        });
        // a failed install (a file not yet fresh on the server) is tried again
        setInterval(() => { if (!document.hidden && Date.now() - last > 5 * 60000) check(); }, 60000);
      })
      .catch(() => { /* no offline use; the app still works */ });
  }

  // ------------------------------------------------------------ start
  // phones: always upright. The installed app is locked by the manifest;
  // in a browser tab the lock only holds in full screen (the camera), so a
  // phone turned sideways sees a short note instead of a squeezed screen
  function upright() {
    if (!matchMedia("(pointer: coarse)").matches) return;
    if (screen.orientation && screen.orientation.lock) screen.orientation.lock("portrait-primary").catch(() => {});
    document.body.append(h("div", { class: "turnback", role: "alert" }, h("span", { class: "turnic", html: ICONS.phone }), h("p", { text: t("turnPhone") })));
  }
  async function boot() {
    await toFirstEntry();
    const saved = await Store.load();
    if (saved && saved.shot) Shot.left = saved.shot;
    if (saved && saved.pages.length) {
      Doc.name = saved.name;
      // a document of 1.0 named by default: its counter still counts
      const old = !saved.auto && /^ScanDoc_(\d{4}-\d\d-\d\d)_(\d{3,})$/.exec(saved.name || "");
      Doc.auto = saved.auto || (old ? { key: "ScanDoc_" + old[1] + "_#", n: +old[2] } : null);
      Doc.pdfName = saved.pdfName;
      Doc.pages = saved.pages.map((p) => { const x = { ...p }; if (x.pdf) x.out = App.pdfOut(x); urls(x); return x; });
      Doc.cur = Doc.pages.length - 1;
      if (S.ocr) Doc.pages.forEach((p) => { if (p.out && !p.out.ocr) ocrStart(p); });
    }
    paintHome();
    upright();
    const want = sessionStorage.getItem("scandoc.view");
    sessionStorage.removeItem("scandoc.view");
    if (want === "pages" && Doc.pages.length) pages();
    // start parameters (manifest: ?source=pwa, shortcuts: ?profile=…): the
    // address stays clean; a profile opens the camera
    if (location.search) history.replaceState(null, "", location.pathname);
    if (PROFILE && !Shot.left) camera();
    // quick start: straight into the camera (not with a document in progress
    // or when the app was opened for something else)
    else if (S.quick && PHONE && !SHARED && !want && !Doc.pages.length && !Shot.left) camera();
    if (SHARED && window.caches) fromInbox().then(takeShared, () => {});
    // "Open with ScanDoc" on a computer (manifest file_handlers)
    if ("launchQueue" in window) window.launchQueue.setConsumer(async (p) => {
      if (p.files && p.files.length) takeFiles(await Promise.all(p.files.map((x) => x.getFile())));
    });
    updateNote();
    serviceWorker();
    if (Doc.pages.length || Shot.left) App.keepStorage();
    App.badge();
  }
  boot();

  Object.assign(App, {
    reloadIfIdle, makePdf, outsReady, buildPdf, counted, showPdf, shareText, copy, openPdf, printPdf, printDoc, uploadFile, pdfReady, pdfGuess, pdfSoon, pdfDrop, canShare, shareFile, download, pickInput, camInput, addPage, paintHome, size, settings,
    sharePdf, uploadPdf, savePdf, discardDoc, previewPdf, dropTarget,
  });
})();
