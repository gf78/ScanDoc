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
    pageFile, docExported, pagesAsImages, saveDoc, clearDoc, Cam, pages, bitmap,
    wholePhoto, editCorners, newId, newLook, renderPage, cleanName, fillName, NAME_DEF,
    applyPaper, LOOKS, PHONE, applyTheme, storeAll, app, camera, urls, storePage,
    setHTML, layers, Busy, TT, PROFILE, SHARED,
  } = App;
  const VERSION = "1.2.1";

  // ------------------------------------------------------------ PDF, save, share
  const canShare = () => { try { return !!(navigator.canShare && navigator.canShare({ files: [new File(["%PDF-"], "a.pdf", { type: "application/pdf" })] })); } catch { return false; } };
  // the PDF of the document; with text recognition on it waits for the
  // pages still being read (with the progress, and a way out)
  async function makePdf() {
    // a page just turned or changed may still be in the making
    if (Making.n) { busy(true, t("pageWorking")); await pagesMade(); }
    const pages = Doc.pages.slice(), outs = pages.map((p) => p.out);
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
    outs.splice(0, outs.length, ...outsNow);
    busy(true, t("pdfMaking"));
    await nextFrame();
    const name = docName() + ".pdf";
    const blob = await Scan().pdf(outs.map((o) => (S.ocr ? o : { ...o, ocr: null })), { title: docName(), named: !Doc.auto, lang: LANG === "de" ? "de" : "en", url: appUrl(), version: VERSION });
    busy(false);
    return { name, blob };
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
  async function previewPdf() {
    let r = null;
    try { r = await makePdf(); } catch (e) { busy(false); toast(t("pdfFailed") + " " + (e.message || ""), "err", 6000); }
    if (r) showPdf(r.blob, r.name);
  }
  async function showPdf(file, name) {
    // only a real PDF, and always as one: a file from outside may be named
    // .pdf and still be a web page
    let blob = null;
    try { if (new TextDecoder("latin1").decode(await file.slice(0, 1024).arrayBuffer()).includes("%PDF-")) blob = new Blob([file], { type: "application/pdf" }); } catch { /* unreadable */ }
    if (!blob) { toast(t("pdfUnreadable"), "err", 6000); return; }
    const u = nativePdf() ? URL.createObjectURL(blob) : null;
    const life = { stop: false, ends: [] }; // ends: what frees pdf.js' worker and pages
    const close = () => { life.stop = true; for (const f of life.ends) try { f(); } catch { /* */ } layerClose(close); view.remove(); if (u) URL.revokeObjectURL(u); };
    const body = u ? h("iframe", { class: "pdfframe", src: u, title: name }) : h("div", { class: "pdfpages" }, h("p", { class: "pdfmsg", text: t("pdfOpening") }));
    const view = h("div", { class: "screen preview", role: "dialog", "aria-modal": "true", "aria-label": name },
      h("div", { class: "topbar" }, ibtn("back", t("back"), () => close()), h("span", { class: "title", text: name }),
        h("button", { class: "btn primary closebtn", type: "button", onclick: () => close() }, icon("close"), h("span", { text: t("close") }))),
      body);
    document.body.append(view);
    layerOpen(close);
    if (!u) drawPdf(blob, body, life).catch(() => { if (!life.stop) body.replaceChildren(h("p", { class: "pdfmsg", text: t("pdfUnreadable") })); });
  }
  // pdf.js: the pages one under the other, each drawn when it comes into
  // view; a double tap zooms in (and out again)
  let pdfjs = null;
  async function drawPdf(blob, box, life) {
    if (!pdfjs) {
      pdfjs = await import(new URL("vendor/pdfjs/pdf.min.mjs", document.baseURI).href);
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.min.mjs", document.baseURI).href;
    }
    const data = new Uint8Array(await blob.arrayBuffer());
    if (life.stop) return;
    const task = pdfjs.getDocument({ data, isEvalSupported: false, wasmUrl: new URL("vendor/pdfjs/wasm/", document.baseURI).href });
    life.ends.push(() => { task.destroy().catch(() => {}); });
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 1 });
      const c = h("canvas", { class: "pdfpage", "aria-label": t("pageN", { n: i }) });
      c.style.aspectRatio = vp.width + " / " + vp.height;
      pages.push({ pg, c, w: 0 });
    }
    box.replaceChildren(...pages.map((p) => p.c));
    let zoom = 1;
    const draw = async (p) => {
      const w = Math.round(Math.min(2400, p.c.clientWidth * Math.min(2, devicePixelRatio || 1)));
      if (!w || p.w === w || p.busy) return;
      p.busy = true;
      const vp = p.pg.getViewport({ scale: w / p.pg.getViewport({ scale: 1 }).width });
      const off = document.createElement("canvas"); off.width = Math.round(vp.width); off.height = Math.round(vp.height);
      try { await p.pg.render({ canvasContext: off.getContext("2d"), viewport: vp }).promise; p.c.width = off.width; p.c.height = off.height; p.c.getContext("2d").drawImage(off, 0, 0); p.w = w; } catch { /* stays empty */ }
      p.busy = false;
    };
    const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) draw(pages.find((p) => p.c === e.target)); }, { root: box, rootMargin: "100% 0px" });
    life.ends.push(() => seen.disconnect());
    if (life.stop) { seen.disconnect(); return; }
    pages.forEach((p) => seen.observe(p.c));
    let lastTap = 0;
    box.addEventListener("pointerup", (ev) => {
      if (ev.timeStamp - lastTap > 300) { lastTap = ev.timeStamp; return; }
      lastTap = 0;
      const r = box.getBoundingClientRect(), fx = (box.scrollLeft + ev.clientX - r.left) / box.scrollWidth, fy = (box.scrollTop + ev.clientY - r.top) / box.scrollHeight;
      zoom = zoom === 1 ? 2.5 : 1;
      box.classList.toggle("zoomed", zoom > 1);
      box.style.setProperty("--z", zoom);
      box.scrollLeft = fx * box.scrollWidth - (ev.clientX - r.left); box.scrollTop = fy * box.scrollHeight - (ev.clientY - r.top);
      pages.forEach((p) => { p.w = 0; });
      for (const p of pages) { const pr = p.c.getBoundingClientRect(); if (pr.bottom > r.top - r.height && pr.top < r.bottom + r.height) draw(p); }
    });
  }
  // a PDF from the device: the system's file picker (recent files first on
  // Android; in the downloads folder, where ours go, on desktop Chrome)
  const pdfInput = h("input", { type: "file", accept: "application/pdf", hidden: true, onchange: () => { const f = pdfInput.files[0]; pdfInput.value = ""; if (f) showPdf(f, f.name); } });
  async function openPdf() {
    if (window.showOpenFilePicker && matchMedia("(pointer: fine)").matches) {
      try {
        const [hd] = await window.showOpenFilePicker({ id: "pdfs", startIn: "downloads", types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }], excludeAcceptAllOption: true });
        const f = await hd.getFile();
        showPdf(f, f.name);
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
  // save and share are equal ways out; after one, the other is still offered
  // (with the same PDF)
  async function savePdf(r, done = new Set()) {
    if (!Doc.pages.length) return;
    try {
      r = r || await makePdf();
      if (!r) return;
      download(r.blob, r.name);
      counted(r.name);
      done.add("saved");
      await afterExport(r, "saved", done);
    } catch (e) { busy(false); toast(t("pdfFailed") + " " + (e.message || ""), "err", 6000); }
  }
  async function sharePdf(r, done = new Set()) {
    if (!Doc.pages.length) return;
    if (!canShare()) { // e.g. most desktop browsers: no sharing of files
      if (await modal({ title: t("share"), body: h("p", { text: t("shareUnsupported") }), buttons: [{ label: t("savePdf"), icon: "download", kind: "primary", value: true }, { label: t("cancel"), value: false }] })) savePdf(r, done);
      return;
    }
    try { r = r || await makePdf(); } catch (e) { busy(false); toast(t("pdfFailed") + " " + (e.message || ""), "err", 6000); return; }
    if (!r) return;
    const data = { files: [new File([r.blob], r.name, { type: "application/pdf" })], title: r.name.replace(/\.pdf$/i, "") };
    const go = async () => {
      try { await navigator.share(data); return "ok"; } catch (e) { return e.name; }
    };
    let res = await go();
    // making the PDF took longer than the browser's tap allowance: one more tap
    if (res === "NotAllowedError") {
      if (!(await modal({ title: t("pdfReady"), body: h("p", { text: r.name + " · " + size(r.blob.size) }), buttons: [{ label: t("share"), icon: "shareSheet", kind: "primary", value: true }, { label: t("cancel"), value: false }] }))) return;
      res = await go();
    }
    if (res === "ok") { counted(r.name); done.add("shared"); await afterExport(r, "shared", done); }
    else if (res !== "AbortError") toast(t("shareFailed"), "err", 6000);
  }
  // to the user's own server (Settings → Upload), instead of saving
  async function uploadPdf(r, done = new Set()) {
    if (!Doc.pages.length) return;
    try { r = r || await makePdf(); } catch (e) { busy(false); toast(t("pdfFailed") + " " + (e.message || ""), "err", 6000); return; }
    if (!r) return;
    const pdf = new File([r.blob], r.name, { type: "application/pdf" });
    let where;
    try {
      const photos = [];
      if (Upload.photos()) for (let i = 0; i < Doc.pages.length; i++) photos.push(await pageFile(Doc.pages[i], i, true));
      busy(true, t("uploading"), { progress: 0 });
      where = await Upload.upload(t, pdf, photos, (x) => busy(true, t("uploading"), { progress: x }), r.sent = r.sent || new Map());
    } catch (e) {
      busy(false);
      const v = await modal({ title: t("uploadFailed"), body: h("p", { text: e.message }), buttons: [
        { label: t("retry"), kind: "primary", value: "again", icon: "refresh" }, { label: t("saveOnDevice"), kind: "tonal", value: "save", icon: "download" }, { label: t("cancel"), value: null }], stack: true });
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
    // done first; the other way out of the app; then, quietly: keep editing, or the same again
    // with Upload on, it takes the place of saving (saving stays, quietly)
    const second = how !== "shared" ? { label: t("share"), kind: "tonal", value: "share", icon: "shareSheet" }
      : up ? { label: t("upload"), kind: "tonal", value: "upload", icon: "upload" } : { label: t("save"), kind: "tonal", value: "save", icon: "download" };
    const v = await modal({ title: t(how === "shared" ? "doneShared" : how === "uploaded" ? "doneUploaded" : "doneSaved"), body: text,
      buttons: [{ label: t("done"), kind: "primary", value: "new", icon: "check" }, second,
        { label: t("keepDoc"), value: "keep" },
        how === "shared" ? { label: t("shareAgain"), value: "share" } : null,
        up && how !== "saved" ? { label: t("saveOnDevice"), value: "save" } : null,
        { label: t("pagesAsImages"), value: "images" }], stack: true });
    if (v === "images") { await pagesAsImages(); return afterExport(r, how, done, where); }
    if (v === "share") return sharePdf(r, done);
    if (v === "upload") return uploadPdf(r, done);
    if (v === "save") return savePdf(r, done);
    if (v === "keep") { saveDoc(); return; } // open again: kept over a reload
    clearDoc(); if (pagesView.close) pagesView.close(); home();
    afterDone();
  }
  // back on the start screen after a finished document: install the app
  // (where the browser offers it), else now and then: tell friends
  function afterDone() {
    const n = Store.get("doneCount", 0) + 1;
    Store.set("doneCount", n);
    if (Install.can()) setTimeout(() => toast(t("doneInstall"), "", 9000, { label: t("install"), run: () => Install.run() }), 500);
    else if (n === 2 || n % 5 === 0) setTimeout(() => toast(t("doneRecommend"), "", 9000, { label: t("recommend"), run: shareApp }), 500);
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
  }
  // a new page from a photo; true when one was made, "again" (another
  // photo), "stop" (closed)
  async function addPage(src, opt = {}) {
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
      const sub = h("small", { class: "muted", text: Upload.label(t) });
      return h("button", { class: "setrow setlink", type: "button", "data-key": "upload", onclick: async () => {
        if (await Upload.edit({ h, t, modal, icon })) { sub.textContent = Upload.label(t); if (pagesView.paint) pagesView.paint(); }
      } }, h("span", { class: "settext" }, h("b", { text: t("upTitle") }), sub), icon("chevronDown"));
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
      Install.can() ? h("button", { class: "btn", type: "button", onclick: () => Install.run() }, icon("install"), h("span", { text: t("install") })) : null,
      h("button", { class: "linkbtn", type: "button", onclick: shareApp, text: t("recommendApp") }),
      // privacy, imprint, terms: also here (with quick start the start screen is skipped)
      h("div", { class: "setlegal", "data-key": "legal" }, legalLinks()));
    const onOpen = () => {
      const el = jump && body.querySelector('[data-key="' + jump + '"]');
      if (!el) return;
      setTimeout(() => { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1800); }, 250);
    };
    await modal({ title: t("settings"), body, buttons: [{ label: t("close"), kind: "primary", value: true }], wide: true, onOpen, size: jump ? "l" : undefined });
    // a new resolution: the pages of the open document are made again with it
    const redo = Doc.pages.filter((p) => p.out && (p.dpi !== S.dpi || (p.paper || "a4") !== S.paper));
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
  async function about() {
    const body = h("div", { class: "prose" },
      h("p", { text: t("privacy1") }), h("p", { text: t("privacy2") }), h("p", { text: t("privacy3") }),
      h("p", {}, h("a", { href: "legal/privacy.html", text: t("privacyFull"), onclick: (ev) => { ev.preventDefault(); legal("privacy"); } })),
      h("p", {}, h("a", { href: "legal/licenses.html", text: t("licenses"), onclick: (ev) => { ev.preventDefault(); legal("licenses"); } })),
      legalLinks());
    await modal({ title: t("privacyTitle"), body, buttons: [{ label: t("close"), kind: "primary", value: true }], wide: true });
  }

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
          h("li", { text: t("iosStep2") }), h("li", { text: t("iosStep3") })), buttons: [{ label: t("ok"), kind: "primary", value: true }] });
      }
    },
  };
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); Install.ev = e; paintHome(); });
  addEventListener("appinstalled", () => { Install.ev = null; toast(t("installed"), "ok"); paintHome(); });

  // ------------------------------------------------------------ drag and drop
  // files from outside (dropped, sent to ScanDoc, opened with it): a PDF
  // is shown, photos become pages
  function takeFiles(fs) {
    const pdf = fs.find((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
    if (pdf) showPdf(pdf, pdf.name); else if (fs.length) addFiles(fs, "share");
  }
  // photos sent to the app go through the editor, or are asked for first
  async function takeShared(fs) {
    const pdf = fs.some((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
    if (fs.length && !pdf && !S.review && !(await modal({ title: t("sharedTitle"), body: h("p", { text: t("sharedText", { n: fs.length }) }), buttons: [{ label: t("sharedAdd"), kind: "primary", value: true }, { label: t("cancel"), value: false }] }))) return;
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
    const n = Doc.pages.length;
    const resume = n ? h("div", { class: "card resume" },
      h("button", { class: "resopen", type: "button", onclick: pages },
        h("span", { class: "resthumb" }, h("img", { src: Doc.pages[n - 1].thumb, alt: "" })),
        h("span", { class: "restext" }, h("b", { text: t("resumeTitle") }), h("small", { class: "muted", text: t("resumeText", { n }) }))),
      ibtn("trash", t("discardTitle"), discardDoc)) : null;
    // a document to continue: no install card (the hero would be pushed off)
    const inst = !n && Install.can() && !Home.noInstall ? h("div", { class: "card install" },
      h("span", { class: "instic", html: ICONS.install }),
      h("span", { class: "restext" }, h("b", { text: t("installTitle") }), h("small", { class: "muted", text: t("installText") })),
      h("button", { class: "btn primary small", type: "button", text: t("install"), onclick: () => Install.run() }),
      ibtn("close", t("notNow"), () => { Home.noInstall = true; paintHome(); }, "small")) : null;
    Home.el.replaceChildren(
      h("header", { class: "topbar" }, h("span", { class: "brand" }, h("img", { src: "icons/icon.svg", alt: "", width: 28, height: 28 }), h("b", { text: t("appName") })),
        h("span", { class: "topend" }, ghLink("ibtn ghtop"), ibtn("settings", t("settings"), settings))),
      h("section", { class: "hero" },
        heroArt(),
        h("h1", { text: t("heroTitle") }),
        h("p", { class: "muted", text: t("heroText") })),
      h("div", { class: "homecards" }, resume, inst),
      h("div", { class: "homeactions" },
        h("button", { class: "btn primary big", type: "button", onclick: camera }, icon("camera"), h("span", { text: t("scanCamera") })),
        h("button", { class: "btn big", type: "button", onclick: () => pickInput.click() }, icon("picture"), h("span", { text: t("pickPhotos") })),
        h("div", { class: "homemore" }, h("small", { class: "muted drophint", text: t("dropHint") }),
          h("button", { class: "linkbtn small", type: "button", onclick: openPdf }, icon("eye"), h("span", { text: t("openPdf") })))),
      h("footer", { class: "promise" },
        // one quiet line of promises; tap it for the details
        h("button", { class: "trust", type: "button", onclick: about, "aria-label": [t("promiseLocal"), t("promiseOffline"), t("promiseNoTrack"), t("promiseFree")].join(", ") },
          icon("lock"), ["trustLocal", "trustOffline", "trustNoTrack", "trustNoAccount"].map((k, i) => [i ? h("i", { "aria-hidden": "true", text: "·" }) : null, h("span", { text: t(k) })]).flat().filter(Boolean)),
        legalLinks()));
    const side = sidePanels();
    Home.el.classList.toggle("withpromo", side.some((x) => x.tagName === "ASIDE"));
    Home.el.classList.toggle("withtabs", side.some((x) => x.classList.contains("promotabs")));
    Home.el.append(...side);
  }
  // throw the unsaved document away (asks first)
  // no question first: the toast brings the document back
  async function discardDoc() {
    const keep = { pages: Doc.pages.slice(), cur: Doc.cur, name: Doc.name, auto: Doc.auto };
    clearDoc();
    if (pagesView.close) pagesView.close();
    paintHome();
    toast(t("discarded"), "", 8000, () => {
      if (Doc.pages.length) return; // a new document was started meanwhile
      Doc.name = keep.name; Doc.auto = keep.auto;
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
  const legalLinks = () => h("nav", { class: "legal" }, LEGAL.slice(0, 3).map(([f, k]) =>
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
    await modal({ title: t("legalTitle"), body, size: matchMedia("(min-width: 700px) and (min-height: 560px)").matches ? "m" : "l", buttons: [{ label: t("close"), kind: "primary", value: true }],
      onOpen: (a) => {
        // the language switch beside the title, in one row
        const t2 = a.box.querySelector("h2");
        if (t2) { const row = h("div", { class: "sheethead" }); t2.replaceWith(row); row.append(t2, langs); } else a.box.prepend(langs);
        open(file, jump);
      } });
  }
  const appUrl = () => location.origin + location.pathname.replace(/index\.html$/, "");
  // tell others about ScanDoc: the share sheet with the link, else copy it
  async function shareApp() {
    const url = appUrl();
    if (navigator.share) {
      try { await navigator.share({ title: t("appName"), text: t("shareAppText"), url }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); toast(t("copied")); } catch { toast(url, "", 8000); }
  }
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
  // what ScanDoc does, in eight short points
  function featPanel() {
    const items = [["pageFind", 1], ["text", 2], ["invert", 3], ["rotateRight", 4], ["shareSheet", 5], ["picture", 6], ["lock", 7], ["install", 8]];
    return h("aside", { class: "promo feat", "aria-label": t("featTitle") },
      ibtn("close", t("notNow"), () => { Store.set("featHide", true); paintHome(); }, "promoclose"),
      h("div", { class: "promohead" },
        h("span", { class: "promobadge" }, icon("github"), h("span", { text: t("featBadge") })),
        h("h2", { text: t("featTitle") })),
      h("ul", { class: "featlist" }, items.map(([ic, n]) => h("li", null, h("span", { class: "featic", html: ICONS[ic] }),
        h("div", null, h("b", { text: t("f" + n) }), h("span", { class: "muted", text: t("f" + n + "t") }))))),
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
        buttons: [{ label: t("close"), kind: "primary", value: true }] }) }, qrCanvas("qr", 8));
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
  const ghLink = (cls) => { const a = h("a", { class: cls, href: REPO, target: "_blank", rel: "noopener", title: "GitHub", "aria-label": t("sourceCode") + " (GitHub)" }); setHTML(a, ICONS.github + (cls.startsWith("btn") ? "<span>GitHub</span>" : "")); return a; };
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
  // after that reload: say why the app has just started again
  function updateNote() {
    try {
      let is = sessionStorage.getItem("scandoc.updated");
      sessionStorage.removeItem("scandoc.updated");
      // 1.2.0 and before left no mark: a reload, not the first visit, and no
      // version noted yet
      if (localStorage.getItem("scandoc.version") == null) {
        const nav = performance.getEntriesByType("navigation")[0];
        is = is || (nav && nav.type === "reload" && navigator.serviceWorker && navigator.serviceWorker.controller);
        localStorage.setItem("scandoc.version", JSON.stringify(VERSION));
      }
      if (is) toast(t("updated", { v: VERSION }), "", 7000);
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
    if (saved && saved.pages.length) {
      Doc.name = saved.name;
      // a document of 1.0 named by default: its counter still counts
      const old = !saved.auto && /^ScanDoc_(\d{4}-\d\d-\d\d)_(\d{3,})$/.exec(saved.name || "");
      Doc.auto = saved.auto || (old ? { key: "ScanDoc_" + old[1] + "_#", n: +old[2] } : null);
      Doc.pages = saved.pages.map((p) => { const x = { ...p }; urls(x); return x; });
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
    if (PROFILE) camera();
    // quick start: straight into the camera (not with a document in progress
    // or when the app was opened for something else)
    else if (S.quick && PHONE && !SHARED && !want && !Doc.pages.length) camera();
    if (SHARED && window.caches) fromInbox().then(takeShared, () => {});
    // "Open with ScanDoc" on a computer (manifest file_handlers)
    if ("launchQueue" in window) window.launchQueue.setConsumer(async (p) => {
      if (p.files && p.files.length) takeFiles(await Promise.all(p.files.map((x) => x.getFile())));
    });
    updateNote();
    serviceWorker();
    // pages kept until saved: ask the browser not to clear them under pressure
    if (navigator.storage && navigator.storage.persist && Doc.pages.length) navigator.storage.persist().catch(() => {});
  }
  boot();

  Object.assign(App, {
    reloadIfIdle, download, pickInput, camInput, addPage, paintHome, size, settings,
    sharePdf, uploadPdf, savePdf, discardDoc, previewPdf, dropTarget,
  });
})();
