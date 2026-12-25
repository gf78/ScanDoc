// pages.js – the pages screen: look, turn, order, zoom, delete.
(function () {
  "use strict";

  const App = window.App;
  const {
    Doc, h, t, icon, busy, renderPage, toast, urls, storePage, saveDoc, clearDoc,
    editCorners, camera, pageFile, layerClose, layerOpen, S, docName, modal, ibtn,
    sharpView, Ocr, newId, pagesMade, pageText, find, wanted, unread,
  } = App;
  // ------------------------------------------------------------ the pages
  // The page big (swipe to the next / previous), its tools (corners, turn,
  // delete) and look (Colour, Grey, B&W, Photo), the strip of all pages
  // (hold one and drag it to reorder; + camera, + photos), text recognition
  // on or off, and Share / Save as PDF.
  const pagesView = { paint: null, close: null, ocrPaint: null };
  const LOOKS = [["color", "lookColor"], ["gray", "lookGray"], ["bw", "lookBW"], ["original", "lookPhoto"]];
  function pages() {
    if (pagesView.paint) return pagesView.paint();
    if (!Doc.pages.length) return;
    App.pdfTexts(); // of pages from PDFs
    const big = h("img", { class: "pgbig", alt: "", draggable: "false" });
    const counter = h("span", { class: "pgcount", role: "status" }); // read out when the page changes
    const strip = h("div", { class: "strip" });
    const sortHint = h("small", { class: "sorthint", text: t("sortHint"), hidden: true });
    const titleBtn = h("button", { class: "titlebtn", type: "button", onclick: rename }, h("span"), icon("edit"));
    const look = h("div", { class: "seg", role: "radiogroup", "aria-label": t("look") },
      ...LOOKS.map(([m, k]) => h("button", { type: "button", role: "radio", "data-m": m, text: t(k), onclick: () => setLook(m) })));
    const cur = () => Doc.pages[Doc.cur];
    // The search: while something is looked for, only the pages with it are
    // there (strip, swipe, arrows), and it is marked on the page shown.
    // hits: page → its finds (find.js)
    const seek = { on: false, q: "", hits: new Map(), n: 0 };
    const isThere = (i) => !seek.q || seek.hits.has(Doc.pages[i]);
    // the next (1) or previous (-1) page that is there; -1: none
    function near(go, i = Doc.cur) { do i += go; while (Doc.pages[i] && !isThere(i)); return Doc.pages[i] ? i : -1; }
    const firstPage = () => near(1, -1), lastPage = () => near(-1, Doc.pages.length);
    async function again(p, text = "pageWorking") {
      busy(true, t(text));
      try { await renderPage(p); } catch (e) { toast(t("pageFailed") + " " + (e.message || ""), "err"); }
      busy(false);
      paint();
    }
    function setLook(m) { const p = cur(); if (p && !p.pdf && p.mode !== m) { p.mode = m; again(p, "pageLook"); } }
    // the sheet turns at once; the page is made again behind it (no wait)
    let spin = 0, spinTok = 0;
    // from: where the page stands now (degrees, turned by two fingers)
    // A page was turned: all the others the same way? Several turns of
    // it in a row count together; the others all turn by that, whatever was done to them before
    const hand = { id: null, n: 0, at: 0, end: null };
    function offerAll(p, dir) {
      const on = hand.id === p.id && performance.now() - hand.at < 11000;
      hand.n = ((on ? hand.n : 0) + dir + 4) % 4;
      hand.id = p.id; hand.at = performance.now();
      if (hand.end) hand.end();
      hand.end = null;
      const n = hand.n;
      if (!n || Doc.pages.length < 2) return;
      hand.end = toast(t("pageTurned"), "", 5000, { label: t("turnAll"), run: () => {
        const them = Doc.pages.filter((x) => x !== p).map((x) => [x, n]);
        hand.id = null;
        if (!them.length || !Doc.pages.includes(p)) return;
        turnThem(them);
        toast(t("allTurned", { n: Doc.pages.length }), "", 5000, () => turnThem(them.filter(([x]) => Doc.pages.includes(x)).map(([x, k]) => [x, 4 - k])));
      } });
    }
    async function turnThem(list) {
      zoomTo(1);
      const pdfs = list.filter(([x]) => x.pdf);
      // scans are made anew one after the other; pages of a PDF are drawn when they are looked at
      for (const [x, k] of list) {
        x.rot = (x.rot + k) % 4; x.autoRot = true;
        if (!x.pdf) renderPage(x).catch((e) => toast(t("pageFailed") + " " + (e.message || ""), "err")).then(() => { if (pagesView.paint) pagesView.paint(); });
      }
      for (const [x, k] of pdfs) {
        x.out = App.pdfOut(x);
        if (k % 2) { x.shape = x.shape ? 1 / x.shape : x.shape; x.wide = !x.wide; }
        x.viewBlob = x.thumbBlob = null;
        urls(x);
        storePage(x);
      }
      saveDoc();
      paint();
    }
    async function turn(dir, from = 0) {
      const p = cur();
      if (!p) return;
      offerAll(p, dir);
      p.autoRot = true;
      middle.want = true;
      p.rot = (p.rot + dir + 4) % 4;
      zoomTo(1);
      spin += dir;
      const odd = Math.abs(spin) % 2 === 1, bw = big.clientWidth || 1, bh = big.clientHeight || 1;
      // the room the page is laid out in (inside its insets), so the turned
      // page ends exactly where the new picture will lie: no jump
      const cs = getComputedStyle(big), mw = mid.clientWidth - parseFloat(cs.left) - parseFloat(cs.right), mh = mid.clientHeight - parseFloat(cs.top) - parseFloat(cs.bottom);
      const s = odd ? Math.min(mw / bh, mh / bw) : 1;
      // the turn: at every angle as large as fits, never past the edges
      const fit = (deg) => { const r = deg * Math.PI / 180, c = Math.abs(Math.cos(r)), n = Math.abs(Math.sin(r)); return Math.min(mw / (bw * c + bh * n), mh / (bw * n + bh * c)); };
      const S = (sp) => (Math.abs(sp) % 2 === 1 ? Math.min(mw / bh, mh / bw) : 1);
      const a0 = (spin - dir) * 90 + from, a1 = spin * 90, k0 = S(spin - dir) / fit(a0), k1 = s / fit(a1), frames = [];
      for (let i = 0; i <= 12; i++) { const u = i / 12, g = a0 + (a1 - a0) * u; frames.push({ transform: "rotate(" + g + "deg) scale(" + fit(g) * (k0 + (k1 - k0) * u) + ")" }); }
      for (const x of big.getAnimations()) x.cancel();
      big.style.transition = "none";
      big.animate(frames, { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
      // the magnifier: from its corner to the turned page's on an arc
      // round the page's middle, spinning once on the way
      const cx = big.offsetLeft + bw / 2, cy = big.offsetTop + bh / 2, m = mid.getBoundingClientRect(), zr = zoomBtn.getBoundingClientRect();
      const v0 = [zr.left + zr.width / 2 - m.left - cx, zr.top + zr.height / 2 - m.top - cy];
      const v1 = [(odd ? bh : bw) * s / 2 - 30, (odd ? bw : bh) * s / 2 - 30];
      const at = (v, sp) => { const g = Math.atan2(v[1], v[0]) * 180 / Math.PI; return "rotate(" + g + "deg) translateX(" + Math.hypot(v[0], v[1]) + "px) rotate(" + (sp - g) + "deg)"; };
      for (const x of zoomBtn.getAnimations()) x.cancel();
      zoomBtn.style.left = cx - 20 + "px"; zoomBtn.style.top = cy - 20 + "px";
      zoomBtn.animate([{ transform: at(v0, 0) }, { transform: at(v1, dir * 360) }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
      // the small page in the strip turns along
      const ti = strip.children[Doc.cur];
      if (ti) { ti.style.transition = "transform .28s cubic-bezier(.2,.8,.2,1)"; ti.style.transform = "rotate(" + spin * 90 + "deg)"; }
      const tok = ++spinTok;
      try { await renderPage(p); } catch (e) { toast(t("pageFailed") + " " + (e.message || ""), "err"); }
      if (tok !== spinTok) return; // turned again meanwhile: that one shows
      const settle = () => { big.style.transition = "none"; big.style.transform = ""; for (const x of big.getAnimations()) x.cancel(); spin = 0; placeZoom(); for (const x of zoomBtn.getAnimations()) x.cancel(); };
      if (cur() === p && big.getAttribute("src") !== p.view) big.addEventListener("load", settle, { once: true }); else settle();
      paint();
    }
    // deleted at once, with a few seconds to take it back
    // (the page shown, or those from a to b)
    function delPages(a = Doc.cur, b = a) {
      const gone = Doc.pages.slice(a, b + 1), was = cur();
      if (!gone.length) return;
      const name = Doc.name, auto = Doc.auto, pdfName = Doc.pdfName, last = Doc.pages.length === gone.length;
      Doc.pages.splice(a, gone.length);
      Doc.cur = Math.max(0, gone.includes(was) ? Math.min(a, Doc.pages.length - 1) : Doc.pages.indexOf(was));
      const back = () => {
        if (last) { Doc.name = name; Doc.auto = auto; Doc.pdfName = pdfName; }
        for (const p of gone) { urls(p); storePage(p); } // their records went with them
        Doc.pages.splice(Math.min(a, Doc.pages.length), 0, ...gone);
        Doc.cur = Math.max(0, Doc.pages.indexOf(was));
        saveDoc();
        if (last) { if (Doc.pages.length === gone.length) { App.paintHome(); pages(); } } else paint();
      };
      if (last) { unfull(); clearDoc(); close(); toast(t("docDeleted"), "", 5000, back); return; }
      saveDoc();
      toast(t(gone.length > 1 ? "pagesDeleted" : "pageDeleted", { n: gone.length }), "", 5000, back);
      paint();
    }
    const delPage = () => delPages();
    // the button: with several pages it asks which; only what there is to choose
    function delMenu() {
      const i = Doc.cur, n = Doc.pages.length, span = (a, b) => (a === b ? String(a) : a + "–" + b);
      if (n < 2) return delPage();
      menu(delBtn, t("toolDelete"), [["delThis", t("delThis"), () => delPage()],
        i > 0 ? ["delBefore", t("delBefore", { s: span(1, i) }), () => delPages(0, i - 1)] : null,
        i < n - 1 ? ["delAfter", t("delAfter", { s: span(i + 2, n) }), () => delPages(i + 1, n - 1)] : null]);
    }
    async function corners() {
      const p = cur();
      if (!p || p.pdf) return;
      if (p.card) { // both sides, one after the other
        const card = [];
        for (const c of p.card) { const r = await editCorners(c.src, c); if (!r || typeof r !== "object") return; card.push({ src: c.src, q: r.q, rot: r.rot }); }
        p.card = card; p.q = card[0].q;
        return again(p);
      }
      const r = await editCorners(p.src, p);
      if (!r || typeof r !== "object") return;
      p.q = r.q; p.rot = r.rot;
      await again(p);
    }
    // two pages in the shape of a bank or identity card (ID-1, 1.586 : 1;
    // the found edges are not exact, but A4 with 1.414 is not meant): offered as front and back on one sheet, and apart again
    const isCard = (p) => !!p && !p.card && p.ar > 0 && Math.abs(Math.log(p.ar / 1.5858)) < 0.08;
    const cardAt = () => { const a = Doc.pages, i = Doc.cur; return !isCard(a[i]) ? -1 : isCard(a[i + 1]) ? i : isCard(a[i - 1]) ? i - 1 : -1; };
    // new pages in the place of old ones (which must still be there, side by side)
    async function swap(old, fresh, what) {
      let ok = false;
      busy(true, t("pageWorking"));
      try {
        await Promise.all(old.map((p) => p.turnP)); // a side may be turned upright yet
        await pagesMade();
        fresh = fresh();
        for (const p of fresh) await renderPage(p);
        const at = Doc.pages.indexOf(old[0]);
        if (at >= 0 && old.every((p, i) => Doc.pages[at + i] === p)) { Doc.pages.splice(at, old.length, ...fresh); Doc.cur = at; ok = true; }
      } catch (e) { toast(t("pageFailed") + " " + (e.message || ""), "err"); }
      busy(false);
      saveDoc();
      paint();
      if (ok && what) toast(t(what), "ok", 5000, () => apart(fresh[0]));
    }
    function together() {
      const i = cardAt();
      if (i < 0) return;
      const two = [Doc.pages[i], Doc.pages[i + 1]];
      swap(two, () => [{ id: newId(), src: two[0].src, q: two[0].q, rot: 0, mode: two[0].mode, autoRot: true, noText: two.every((p) => p.noText), card: two.map((p) => ({ src: p.src, q: p.q, rot: p.rot })) }], "cardDone");
    }
    function apart(p) {
      if (!p || !p.card || !Doc.pages.includes(p)) return;
      swap([p], () => p.card.map((c) => ({ id: newId(), src: c.src, q: c.q, rot: c.rot, mode: p.mode, autoRot: true, noText: !!p.noText })));
    }
    const cardBtn = h("button", { class: "cardbtn", type: "button", hidden: true, onclick: (ev) => { ev.stopPropagation(); if (cur() && cur().card) apart(cur()); else together(); } });
    const tool = (ic, label, fn) => h("button", { class: "tool", type: "button", title: label, "aria-label": label, onclick: fn }, icon(ic), h("small", { text: label }));
    // the document in two after the page shown (the last one: before it), or page by page
    async function cut() {
      const n = Doc.pages.length, span = (a, b) => (a === b ? t("spanOne", { a }) : t("spanMany", { a, b }));
      if (n < 2) return;
      // all pages small in a row, and between them where to cut: tap another place
      let i = Math.min(Doc.cur + 1, n - 1);
      const says = h("p", { role: "status" }), gaps = [];
      const place = (to, go) => {
        i = Math.max(1, Math.min(n - 1, to));
        says.textContent = t("pdfCutText", { a: span(1, i), b: span(i + 1, n) });
        gaps.forEach((g, k) => { const on = k + 1 === i; g.classList.toggle("on", on); g.setAttribute("aria-checked", String(on)); g.tabIndex = on ? 0 : -1; });
        const g = gaps[i - 1];
        row.scrollTo({ left: g.offsetLeft + g.offsetWidth / 2 - row.clientWidth / 2, behavior: go ? "smooth" : "auto" });
        if (go) g.focus({ preventScroll: true });
      };
      const row = h("div", { class: "cutrow", role: "radiogroup", "aria-label": t("pdfCutTitle"), onkeydown: (ev) => { const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key]; if (d) { ev.preventDefault(); ev.stopPropagation(); place(i + d, true); } } },
        Doc.pages.flatMap((p, k) => {
          const im = h("img", { alt: "", src: p.thumb || null });
          if (!p.thumb && p.pdf) App.pdfLook(p, "thumb").then(() => { if (p.thumb) im.src = p.thumb; }).catch(() => {});
          const gap = k < n - 1 ? h("button", { class: "cutgap", type: "button", role: "radio", "aria-label": t("pdfCutAfter", { i: k + 1 }), title: t("pdfCutAfter", { i: k + 1 }), onclick: () => place(k + 1, true) }, icon("cut")) : null;
          if (gap) gaps.push(gap);
          return [h("span", { class: "cutpage" + (p.wide ? " wide" : ""), "aria-hidden": "true" }, im, h("span", { text: k + 1 })), gap].filter(Boolean);
        }));
      App.pullX(row); App.edgesX(row);
      place(i);
      const v = await modal({ title: t("pdfCutTitle"), body: h("div", { class: "cutbox" }, row, says), onOpen: () => place(i), buttons: [
        { label: t("pdfCutTwo"), kind: "primary", value: "two", icon: "download" }, n > 2 ? { label: t("pdfCutAll"), kind: "tonal", value: "all", icon: "download" } : null] });
      if (!v) return;
      // many files: how they are to come
      let zip = !App.PHONE;
      if (v === "all") {
        const how = await modal({ title: t("pdfCutAll"), body: h("p", { class: "muted", text: t("cutHow", { n }) }), buttons: [
          { label: t("cutAsZip"), kind: "primary", value: "zip", icon: "download" }, { label: t("cutSingle", { n }), kind: "tonal", value: "single", icon: "doc" }] });
        if (!how) return;
        zip = how === "zip";
      }
      const files = [], name = docName();
      try {
        const outs = await App.outsReady();
        if (!outs) return;
        const parts = v === "two" ? [outs.slice(0, i), outs.slice(i)] : outs.map((o) => [o]);
        for (const [k, os] of parts.entries()) {
          busy(true, t("cutMaking", { i: k + 1, c: parts.length }), { progress: k / parts.length });
          files.push(new File([await App.buildPdf(os)], name + t("pdfPart", { n: k + 1 }) + ".pdf", { type: "application/pdf" }));
        }
      } catch { files.length = 0; } finally { busy(false); }
      if (!files.length) { toast(t("pdfFailed"), "err", 6000); return; }
      await App.saveFiles(files, name + ".zip", (i, c) => toast(t("cutSaving", { i, c }), "", 20000), zip);
      App.counted(name + ".pdf");
      App.docExported();
      toast(t(zip ? "cutZip" : "cutDone", { n: files.length }), "ok");
    }
    // every tool keeps its place; what a page cannot do is greyed
    const delBtn = tool("trash", t("toolDelete"), delMenu);
    delBtn.setAttribute("aria-haspopup", "menu");
    const cropBtn = tool("crop", t("toolCorners"), corners), cutBtn = tool("cut", t("pdfCut"), cut);
    const tools = h("div", { class: "tools" },
      cropBtn,
      tool("rotateLeft", t("toolLeft"), () => turn(-1)),
      tool("rotateRight", t("toolRight"), () => turn(1)),
      cutBtn,
      delBtn);
    // + opens a small menu: camera, photos, PDF
    const more = h("button", { class: "addbtn", type: "button", title: t("addPage"), "aria-label": t("addPage"), "aria-haspopup": "menu", "aria-expanded": "false", onclick: () => addMenu() }, icon("plus"));
    const addMenu = () => menu(more, t("addPage"), [["camera", t("addCamera"), () => { close(true); camera(); }], ["picture", t("addPhotos"), () => App.pickInput.click()], ["doc", t("addPdf"), () => App.openPdf(true)], ["copy", t("addCopy"), dupPage]]);
    // the page shown once more, right behind it; nothing is drawn or read anew
    async function dupPage() {
      const p = cur();
      if (!p) return;
      await pagesMade();
      const at = Doc.pages.indexOf(p);
      if (at < 0) return;
      const q = { ...p, id: newId(), q: p.q && p.q.map((c) => c.slice()), card: p.card ? p.card.map((c) => ({ ...c })) : p.card, turnP: null, viewP: null, thumbP: null, view: "", thumb: "", full: null, fullFor: null, fullBlob: null };
      urls(q);
      if (q.pdf) q.out = App.pdfOut(q);
      Doc.pages.splice(at + 1, 0, q);
      Doc.cur = at + 1;
      storePage(q); saveDoc();
      paint();
      toast(t("pageCopied"), "", 5000, () => { const i = Doc.pages.indexOf(q); if (i < 0) return; Doc.pages.splice(i, 1); Doc.cur = Math.max(0, Doc.pages.includes(p) ? Doc.pages.indexOf(p) : i - 1); saveDoc(); paint(); });
    }
    // a small menu at its button: [icon, words, what it does]
    function menu(btn, label, items) {
      const box = h("div", { class: "addmenu", role: "menu", "aria-label": label },
        items.filter(Boolean).map(([ic, words, fn]) => h("button", { type: "button", role: "menuitem", onclick: () => { shutMenu(); fn(); } }, icon(ic), h("span", { text: words }))));
      const back = h("div", { class: "addback", onclick: (ev) => { if (ev.target === back) shutMenu(); } }, box);
      function shutMenu() { if (!back.isConnected) return; layerClose(shutMenu); back.remove(); btn.setAttribute("aria-expanded", "false"); if (btn.isConnected) btn.focus({ preventScroll: true }); }
      shutMenu.keys = (ev) => {
        const all = [...box.children], i = all.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
        if (d) { ev.preventDefault(); all[(i + d + all.length) % all.length].focus(); }
      };
      view.append(back);
      btn.setAttribute("aria-expanded", "true");
      // above the button, inside the screen
      const r = btn.getBoundingClientRect(), w = box.offsetWidth;
      box.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + "px";
      if (r.top > box.offsetHeight + 20) box.style.bottom = innerHeight - r.top + 8 + "px"; else box.style.top = r.bottom + 8 + "px"; // (or below it)
      layerOpen(shutMenu);
      box.firstChild.focus({ preventScroll: true });
    }
    // the pages in the strip: hold and drag to reorder
    App.edgesX(strip);
    const sorter = App.sortStrip(strip, (from, to) => { // (not while a search shows only some of them)
      if (to !== from) {
        const [p] = Doc.pages.splice(from, 1);
        Doc.pages.splice(to, 0, p);
        saveDoc();
      }
      Doc.cur = to;
      paint();
    });
    // The big page: swipe to the next or previous one; two fingers turn it
    // (snaps to quarter turns); a tap, or spreading two fingers, shows it
    // full screen, and there it zooms (pinch, double tap, double click,
    // Ctrl + wheel), is dragged around and turns too
    const fullBtn = h("button", { class: "pgfullx", type: "button", title: t("close"), "aria-label": t("close"), onclick: () => unfull() }, icon("close"));
    const zoomBtn = h("button", { class: "pgzoom", type: "button", title: t("zoomPage"), "aria-label": t("zoomPage"), onclick: () => toFull() }, icon("zoomIn"));
    // full screen: this page alone, as a PDF (text stays text) or as a
    // picture (as it looks, every pixel); saved, also on a phone
    const picBtn = h("button", { class: "pgsave", type: "button", title: t("savePage"), "aria-label": t("savePage"), "aria-haspopup": "menu", "aria-expanded": "false", onclick: (ev) => {
      ev.stopPropagation();
      menu(picBtn, t("savePage"), [["doc", t("asPdf"), pageAsPdf], ["picture", t("asImage"), async () => { const p = cur(), f = p && await pageFile(p, Doc.cur); if (f) App.download(f, f.name); }]]);
    } }, icon("download"));
    async function pageAsPdf() {
      const p = cur(), name = docName() + "_" + String(Doc.cur + 1).padStart(2, "0") + ".pdf";
      if (!p) return;
      try {
        const outs = await App.outsReady(false, p);
        if (outs) App.download(new File([await App.buildPdf(outs)], name, { type: "application/pdf" }), name);
      } catch { toast(t("pdfFailed"), "err", 6000); } finally { busy(false); }
    }
    // full screen: the page's recognised text, to read, share or copy
    const copyText = (s) => App.copy(s, "textCopied");
    const LINE = "\n\n" + "─".repeat(20) + "\n\n"; // between two pages
    const allText = () => Doc.pages.map(pageText).filter(Boolean).join(LINE);
    // One sheet: this page (paging by arrows, a swipe or the keys) or all pages;
    // a part of it can be marked, and then only that is shared or copied
    async function showText() {
      const many = Doc.pages.length > 1, title = t("textMenu");
      let all = false, text = "", sel = "", held = "", box = null;
      const area = h("div", { class: "pagetext", tabindex: "0", role: "document", "aria-label": title });
      const at = h("span", { class: "muted", role: "status" });
      const step = (d) => { const to = Doc.cur + d; if (all || to < 0 || to >= Doc.pages.length) return; Doc.cur = to; paint(); fill(true); };
      const prev = ibtn("back", t("textPrev"), () => step(-1)), next = ibtn("forward", t("textNext"), () => step(1));
      const seg = h("div", { class: "seg wide", role: "group", "aria-label": title }, ...[["textOne", false], ["textAll", true]].map(([k, v]) =>
        h("button", { type: "button", text: t(k), onclick: () => { if (all !== v) { all = v; fill(true); } } })));
      const btns = () => (box ? ["primary", "tonal", "link"].map((k) => box.querySelector(".sheetbtns .btn." + k)) : []); // share, copy, select all
      const label = () => btns().slice(0, 2).forEach((b, i) => { b.lastChild.textContent = t(i ? (sel ? "copySel" : "copyText") : sel ? "shareSel" : "shareText"); if (i) btns()[2].lastChild.textContent = t(isAll(sel) ? "selectNone" : "selectAll"); });
      const waiting = () => (all ? Doc.pages : [cur()]).some((p) => p && (p.pdf ? p.pdfText == null : S.ocr && p.out && !p.out.ocr && !p.out.ocrFailed));
      // the text of scanned pages can be deleted (a PDF keeps its own), and read again
      const scans = () => (all ? Doc.pages : [cur()]).filter((p) => p && !p.pdf), gone = () => scans().length > 0 && scans().every((p) => p.noText);
      const dropFace = () => {
        const b = box && box.querySelectorAll(".sheetbtns .btn.link")[1];
        if (!b) return;
        b.lastChild.textContent = t(gone() ? "textAgain" : "textDrop");
        b.hidden = !S.ocr || !scans().length;
        b.disabled = !gone() && (waiting() || !scans().some((p) => pageText(p)));
      };
      const drop = () => {
        if (gone()) { App.readAgain(scans()); paint(); fill(true); return; }
        const them = scans().filter((p) => !p.noText), undo = App.dropText(them);
        toast(t(them.length > 1 ? "textsDropped" : "textDropped", { n: them.length }), "", 5000, () => { undo(); if (pagesView.paint) paint(); if (area.isConnected) fill(true); });
        paint(); fill(true);
      };
      function fill(fresh) {
        text = all ? allText() : pageText(cur());
        const wait = waiting();
        // paragraphs with a small gap, a line between pages
        area.replaceChildren(...(text ? text.split(LINE).map((pg, i) => [i ? h("hr") : null, ...pg.split("\n\n").map((x) => h("p", { text: x }))]).flat().filter(Boolean) : []),
          ...(wait || !text ? [h("p", { class: "none", text: t(wait ? "textReading" : gone() ? "textGone" : "textNone") })] : []));
        area.classList.toggle("empty", !text);
        at.textContent = all ? t("textCount", { n: Doc.pages.length }) : t("pageNo", { i: Doc.cur + 1, c: Doc.pages.length });
        for (const [b, off] of [[prev, Doc.cur === 0], [next, Doc.cur === Doc.pages.length - 1]]) { b.style.visibility = all ? "hidden" : ""; b.setAttribute("aria-disabled", String(off)); }
        [...seg.children].forEach((b, i) => { b.classList.toggle("on", !!i === all); b.setAttribute("aria-pressed", String(!!i === all)); });
        for (const b of btns()) b.disabled = !text;
        dropFace();
        if (!fresh) return;
        sel = ""; label();
        const sb = area.closest(".sheetbody"); if (sb) sb.scrollTop = 0;
        area.classList.remove("new"); void area.offsetWidth; area.classList.add("new"); // a short fade
      }
      const selectAll = () => { if (text) getSelection().selectAllChildren(area); };
      // all of it marked: the same button takes the marking away
      const bare = (s) => s.replace(/\s+/g, ""), isAll = (s) => !!s && bare(s) === bare(area.textContent);
      const onSel = () => { const s = getSelection(); sel = s && !s.isCollapsed && area.contains(s.anchorNode) && area.contains(s.focusNode) ? s.toString().trim() : ""; label(); };
      const onKey = (ev) => {
        if (ev.altKey || ev.isComposing) return;
        const ctl = ev.ctrlKey || ev.metaKey, k = ev.key.toLowerCase(), run = (fn) => { ev.preventDefault(); ev.stopPropagation(); fn(); };
        if (ctl && k === "a") return run(selectAll);
        if (ctl && k === "c" && !sel && text) return run(() => copyText(text));
        if (!ctl && !ev.shiftKey && many && !all && (k === "arrowleft" || k === "arrowright")) return run(() => step(k === "arrowright" ? 1 : -1));
      };
      // a finger sideways: the next or the last page (not while text is
      // marked); up and down stays with the sheet
      let sw = null;
      const body = h("div", { class: "textsheet" }, many ? h("div", { class: "textnav" }, seg, h("div", { class: "textpage" }, prev, at, next)) : null, area);
      body.addEventListener("touchstart", (ev) => { sw = ev.touches.length === 1 && many && !all && !sel ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY, on: null, dx: 0 } : null; }, { passive: true });
      body.addEventListener("touchmove", (ev) => {
        if (!sw) return;
        const dx = ev.touches[0].clientX - sw.x, dy = ev.touches[0].clientY - sw.y;
        if (sw.on == null) { if (Math.hypot(dx, dy) < 6) { ev.stopPropagation(); return; } sw.on = Math.abs(dx) > Math.abs(dy) * 1.2; }
        if (!sw.on) return;
        if (sel) { sw = null; return; }
        ev.stopPropagation();
        if (ev.cancelable) ev.preventDefault();
        sw.dx = dx;
      }, { passive: false });
      body.addEventListener("touchend", () => { const x = sw; sw = null; if (x && x.on && !sel && Math.abs(x.dx) > 45) step(x.dx < 0 ? 1 : -1); });
      body.addEventListener("touchcancel", () => { sw = null; });
      fill();
      const ends = modal({ title, body, wide: true, buttons: [
        { label: t("shareText"), kind: "primary", icon: "shareSheet", run: () => App.shareText({ title: docName(), text: held || text }, "noShareText", "copyText") },
        { label: t("copyText"), kind: "tonal", icon: "copy", run: () => copyText(held || text) },
        { label: t("selectAll"), run: () => { if (isAll(held)) getSelection().removeAllRanges(); else selectAll(); } },
        { label: t("textDrop"), run: drop }] });
      box = body.closest(".sheet");
      const hold = () => { held = sel; }; // a press may take the marking away
      box.querySelector(".sheetbtns").addEventListener("pointerdown", hold, true);
      box.querySelector(".sheetbtns").addEventListener("keydown", hold, true);
      for (const b of btns()) b.disabled = !text;
      dropFace();
      document.addEventListener("selectionchange", onSel);
      document.addEventListener("keydown", onKey, true);
      const live = setInterval(() => { if (area.querySelector(".none") && !sel) fill(); }, 700); // text still being read
      await ends;
      clearInterval(live);
      document.removeEventListener("selectionchange", onSel);
      document.removeEventListener("keydown", onKey, true);
    }
    const textBtn = h("button", { class: "pgsave pgtext", type: "button", hidden: true, title: t("textMenu"), "aria-label": t("textMenu"), "aria-haspopup": "dialog", onclick: (ev) => { ev.stopPropagation(); showText(); } }, icon("text"));
    // the same, small, next to "searchable"
    const infoText = h("button", { class: "infotext", type: "button", title: t("textMenu"), "aria-label": t("textMenu"), "aria-haspopup": "dialog", onclick: () => showText() }, icon("text"));
    // full screen: crop, turn and delete too; delete on the other side, away from
    // the close button (zoom: two fingers, double tap or click, wheel, + and -)
    const fbtn = (cls, ic, label, fn) => h("button", { class: "pgsave " + cls, type: "button", title: label, "aria-label": label, onclick: (ev) => { ev.stopPropagation(); fn(); } }, icon(ic));
    const fullCrop = fbtn("pgcrop", "crop", t("toolCorners"), corners);
    // full screen: from page to page (as in the text sheet), beside the number
    const prevBtn = fbtn("pgprev", "back", t("textPrev"), () => goPage(-1)), nextBtn = fbtn("pgnext", "forward", t("textNext"), () => goPage(1));
    // many pages: also to the first and the last one
    const toEnd = (i) => { if (i < 0 || Doc.cur === i || spin) return; zoomTo(1); Doc.cur = i; paint(); };
    const firstBtn = fbtn("pgfirst", "first", t("pageFirst"), () => toEnd(firstPage())), lastBtn = fbtn("pglast", "last", t("pageLast"), () => toEnd(lastPage()));
    // about the document and this page: a small i at the right of the page number
    const facts = () => { const p = cur(); if (p) App.pdfFacts(p).catch(() => toast(t("pdfUnreadable"), "err", 6000)); };
    const infoBtn = h("button", { class: "infotext about", type: "button", title: t("pdfFacts"), "aria-label": t("pdfFacts"), "aria-haspopup": "dialog", onclick: (ev) => { ev.stopPropagation(); facts(); } }, icon("i"));
    const marks = h("div", { class: "pgmarks", "aria-hidden": "true" }); // what was found, on the page
    const mid = h("div", { class: "pgmid" }, big, marks, counter, infoBtn, zoomBtn, cardBtn,
      fbtn("pgdel", "trash", t("toolDelete"), delPage), fullCrop, fbtn("pgleft", "rotateLeft", t("rotateLeft"), () => turn(-1)), fbtn("pgright", "rotateRight", t("rotateRight"), () => turn(1)),
      textBtn, picBtn, fullBtn, firstBtn, prevBtn, nextBtn, lastBtn);
    // a page still being drawn: an empty sheet in its shape
    const blank = h("div", { class: "pgblank load", hidden: true, "aria-hidden": "true" });
    mid.prepend(blank);
    const side = h("div", { class: "pgside", hidden: true, "aria-hidden": "true" }); // the next page, coming in
    big.after(side);
    // where a page of this shape (width / height) lies in the middle
    function room(k) {
      const cs = getComputedStyle(big), px = (x) => parseFloat(cs[x]) || 0, w = mid.clientWidth - 2 * Math.max(px("left"), 0), hh = mid.clientHeight - px("top") - px("bottom");
      const width = Math.min(w, hh * k), height = width / k;
      return { left: (mid.clientWidth - width) / 2, top: px("top") + (hh - height) / 2, width, height };
    }
    function stage(p) {
      if (p !== cur()) return;
      if (p.view) { // the sheet goes once the picture is there (see "load" below)
        if (big.complete && big.getAttribute("src") === p.view) blank.hidden = true;
        return;
      }
      blank.hidden = false;
      const paper = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--paper")) || 1.4142;
      const { left, top, width: bw, height: bh } = room(p.shape || (p.wide ? paper : 1 / paper));
      Object.assign(blank.style, { width: bw + "px", height: bh + "px", left: left + "px", top: top + "px" });
      zoomBtn.style.left = left + bw - 50 + "px";
      zoomBtn.style.top = top + bh - 50 + "px";
      placeInfo((mid.clientWidth + bw) / 2);
    }
    // the i ends with the page's right edge (a narrow page: beside the number)
    function placeInfo(edge) { infoBtn.style.right = "auto"; infoBtn.style.left = Math.max((mid.clientWidth + counter.offsetWidth) / 2 + 2, edge - 26) + "px"; }
    // the magnifier sits in the page's lower right corner
    const placeZoom = () => {
      placeMarks();
      if (!blank.hidden) { const p = cur(); if (p) stage(p); return; }
      if (!big.offsetWidth) return;
      zoomBtn.style.left = big.offsetLeft + big.offsetWidth - 50 + "px";
      zoomBtn.style.top = big.offsetTop + big.offsetHeight - 50 + "px";
      placeInfo(big.offsetLeft + big.offsetWidth);
    };
    big.addEventListener("load", () => { const p = cur(); if (p && p.view) blank.hidden = true; placeZoom(); });
    new ResizeObserver(placeZoom).observe(mid);
    new ResizeObserver(placeZoom).observe(big);
    let wide = 0; // another width (the phone turned): the line below may need less, or have room for more
    new ResizeObserver(() => { const w = strip.clientWidth; if (w && w !== wide) { const was = wide; wide = w; if (was && pagesView.paint) ocrPaint(); } }).observe(strip);
    // the marks lie on the picture of the page, once that is the one shown
    function placeMarks() {
      const p = cur(), src = big.getAttribute("src"), all = p && seek.q && seek.hits.get(p);
      if (!all || spin || !blank.hidden || !src || !big.complete || (src !== p.view && src !== p.full)) { marks.replaceChildren(); return; }
      Object.assign(marks.style, { left: big.offsetLeft + "px", top: big.offsetTop + "px", width: big.offsetWidth + "px", height: big.offsetHeight + "px" });
      const pc = (v) => (v * 100).toFixed(3) + "%";
      marks.replaceChildren(...all.flat().map((b) => h("i", { style: { left: pc(b.x), top: pc(b.y), width: pc(b.w), height: pc(b.h) } })));
    }
    let full = false;
    function unfull() { if (!full) return; full = false; middle.want = true; zoomTo(1); view.classList.remove("focus"); view.classList.remove("dark"); layerClose(unfull); paint(); zoomBtn.focus({ preventScroll: true }); }
    function toFull() {
      if (full) return;
      full = true;
      view.classList.add("focus", "dark");
      layerOpen(unfull);
      unfull.keys = (ev) => close.keys(ev);
      fullBtn.focus({ preventScroll: true });
      paint();
    }
    const z = { s: 1, x: 0, y: 0, r: 0 }; // r: turned by two fingers (while they are down)
    const zoomed = () => z.s > 1.01;
    function zoomTo(s, x = z.x, y = z.y, smooth = false) {
      z.s = Math.max(1, Math.min(5, s));
      // keep the page on screen
      const mx = (big.clientWidth * (z.s - 1)) / 2, my = (big.clientHeight * (z.s - 1)) / 2;
      z.x = Math.max(-mx, Math.min(mx, x));
      z.y = Math.max(-my, Math.min(my, y));
      if (!zoomed()) { z.s = 1; z.x = z.y = 0; }
      big.style.transition = smooth ? "transform .2s ease-out" : "none";
      const rot = z.r ? " rotate(" + z.r + "deg)" : "";
      big.style.transform = zoomed() ? "translate(" + z.x + "px," + z.y + "px) scale(" + z.s + ")" + rot : rot.trim();
      marks.style.transition = big.style.transition; marks.style.transform = big.style.transform;
      mid.classList.toggle("zoomed", zoomed());
    }
    const unzoom = () => { if (zoomed()) zoomTo(1, 0, 0, true); };
    // zoom by a factor around a point on screen
    const zoomAt = (f, cx, cy, smooth) => {
      const r = mid.getBoundingClientRect(), ox = cx - (r.left + r.width / 2), oy = cy - (r.top + r.height / 2);
      const s = Math.max(1, Math.min(5, z.s * f)), k = s / z.s;
      zoomTo(s, ox - (ox - z.x) * k, oy - (oy - z.y) * k, smooth);
    };
    // is this point on the page itself (or its empty sheet)?
    const onPage = (x, y) => [big, blank].some((e) => { const r = e.hidden ? null : e.getBoundingClientRect(); return r && r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
    const pts = new Map();
    let sw = null, pinch = null, pan = null, tap = 0, tapT = 0;
    const centre = () => { const [a1, b1] = [...pts.values()]; return { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2, d: Math.hypot(a1.x - b1.x, a1.y - b1.y) || 1, a: Math.atan2(b1.y - a1.y, b1.x - a1.x) * 180 / Math.PI }; };
    mid.addEventListener("pointerdown", (ev) => {
      if (ev.target.closest("button, .pgcount")) return; // its own tap: capturing the finger would take it away
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      if (fly) fly();
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY });
      try { mid.setPointerCapture(ev.pointerId); } catch { /* */ }
      if (pts.size === 2) {
        if (sw) { sw = null; goBack(0); }
        const c = centre();
        // page view: turning or spreading decides; full screen: zoom at once
        pinch = { d: c.d, s: z.s, cx: c.x, cy: c.y, x: z.x, y: z.y, a: c.a, turn: false, page: !full, moved: 0 };
        pan = null;
      } else if (pts.size === 1) {
        if (zoomed()) pan = { id: ev.pointerId, x: ev.clientX - z.x, y: ev.clientY - z.y };
        else if (Doc.pages.length > 1) sw = { id: ev.pointerId, x: ev.clientX, dx: 0 };
      }
    });
    mid.addEventListener("pointermove", (ev) => {
      const pt = pts.get(ev.pointerId);
      if (!pt) return;
      pt.x = ev.clientX; pt.y = ev.clientY;
      if (pinch && pts.size >= 2) {
        const c = centre(), r = mid.getBoundingClientRect();
        // two fingers turning the page: it turns along (from 15°), and on
        // letting go it lands on the nearest quarter turn
        const da = ((c.a - pinch.a + 540) % 360) - 180;
        pinch.moved = Math.max(pinch.moved, Math.abs(da), Math.abs(c.d - pinch.d) / 4);
        if (!pinch.turn && Math.abs(da) > 15) pinch.turn = true;
        z.r = pinch.turn ? da : 0;
        if (pinch.page) {
          if (pinch.turn) { zoomTo(1); return; } // only turning, no zoom
          if (c.d / pinch.d < 1.15) return;
          // spread: on into full screen, zooming from here
          pinch.page = false;
          toFull();
          Object.assign(pinch, { d: c.d, cx: c.x, cy: c.y });
        }
        const s = Math.max(1, Math.min(5, pinch.s * c.d / pinch.d)), k = s / pinch.s;
        const ox = pinch.cx - (r.left + r.width / 2), oy = pinch.cy - (r.top + r.height / 2);
        zoomTo(s, ox - (ox - pinch.x) * k + (c.x - pinch.cx), oy - (oy - pinch.y) * k + (c.y - pinch.cy));
        return;
      }
      if (pan && ev.pointerId === pan.id) { mid.classList.add("held"); zoomTo(z.s, ev.clientX - pan.x, ev.clientY - pan.y); return; }
      if (!sw || ev.pointerId !== sw.id) return;
      sw.dx = ev.clientX - sw.x;
      const atEnd = near(sw.dx < 0 ? 1 : -1) < 0;
      if (Math.abs(sw.dx) > 6) { mid.classList.add("held"); calmDown.me = null; mid.classList.add("swiping"); }
      sw.at = atEnd ? sw.dx / 4 : sw.dx;
      slide(sw.at);
      sideAt(sw.dx < 0 ? 1 : -1, sw.dx);
    });
    const swEnd = (ev) => {
      const pt = pts.get(ev.pointerId);
      if (!pt) return;
      mid.classList.remove("held");
      pts.delete(ev.pointerId);
      if (pinch) {
        if (pts.size < 2) {
          const r = z.r, q = Math.abs(r) >= 45 ? Math.sign(r) : 0, tapped = pinch.page && pinch.moved < 6;
          pinch = null; z.r = 0;
          if (q) { turn(q, r); return; }
          if (tapped) { zoomTo(1); toFull(); return; } // a tap with two fingers
          if (r) zoomTo(z.s, z.x, z.y, true); // not far enough: back
        }
        if (!pts.size) zoomTo(z.s, z.x, z.y);
        return;
      }
      // a double tap with a finger: zoom in there, or back out
      const still = Math.hypot(pt.x - pt.x0, pt.y - pt.y0) < 10;
      if (ev.type === "pointerup" && still && !pts.size && !ev.target.closest("button")) {
        if (sw) goBack(0);
        sw = pan = null;
        if (!full) { if (onPage(ev.clientX, ev.clientY)) toFull(); return; }
        // full screen: a tap closes, a double tap zooms (in, or back out)
        const now = Date.now();
        clearTimeout(tapT);
        if (now - tap < 300) { tap = 0; if (zoomed()) unzoom(); else zoomAt(2.5, ev.clientX, ev.clientY, true); return; }
        tap = now;
        tapT = setTimeout(unfull, 300);
        return;
      }
      if (pan && ev.pointerId === pan.id) { pan = null; return; }
      if (!sw || ev.pointerId !== sw.id) return;
      const dx = sw.dx, shown = sw.at || 0;
      sw = null;
      const go = Math.abs(dx) > Math.min(80, mid.clientWidth / 5) && ev.type === "pointerup" ? (dx < 0 ? 1 : -1) : 0;
      if (!goPage(go, shown)) goBack(shown);
    };
    mid.addEventListener("pointerup", swEnd);
    mid.addEventListener("pointercancel", swEnd);
    mid.addEventListener("wheel", (ev) => {
      if (!full || (!ev.ctrlKey && !zoomed())) return; // plain wheel: nothing to scroll
      ev.preventDefault();
      if (ev.ctrlKey) zoomAt(Math.exp(-ev.deltaY / 300), ev.clientX, ev.clientY);
      else zoomTo(z.s, z.x - ev.deltaX, z.y - ev.deltaY);
    }, { passive: false });
    // to the next (1) or previous (-1) page, sliding
    // From page to page: the next one comes in from outside while the finger
    // (or the mouse) pulls; at rest there is only the one page, no edges of others
    let fly = null; // the change under way: called, it is at its end
    const slide = (dx) => { for (const e of [big, blank, marks]) { e.style.transition = "none"; e.style.transform = dx ? "translateX(" + dx + "px)" : ""; } };
    const px = (x) => "translateX(" + x + "px)";
    function sideAt(go, dx) {
      const p = Doc.pages[near(go)];
      side.hidden = !p;
      if (!p) return;
      if (side.page !== p.id) {
        side.page = p.id;
        const r = room((p.pdf ? p.shape : p.out && p.out.w / p.out.h) || (p.wide ? 1.4142 : 0.7071)), src = p.view || p.thumb;
        Object.assign(side.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", background: "#fff" + (src ? ' url("' + src + '") 0 0 / 100% 100% no-repeat' : "") });
      }
      side.style.transform = px(go * mid.clientWidth + dx);
    }
    // the neighbour goes once the picture of the page itself is there
    function calmDown() {
      const t0 = performance.now(), me = calmDown.me = {};
      const look = () => {
        if (calmDown.me !== me) return;
        const p = cur(), there = p && p.view && blank.hidden && big.complete && big.naturalWidth;
        if (!there && performance.now() - t0 < 1500) { setTimeout(look, 30); return; }
        (there && big.decode ? big.decode().catch(() => {}) : Promise.resolve()).then(() => { if (calmDown.me !== me) return; side.hidden = true; side.page = null; placeZoom(); mid.classList.remove("swiping"); });
      };
      look();
    }
    function run(from, to, sideFrom, sideTo, time, easing, end) {
      const how = { duration: time, easing, fill: "forwards" };
      const all = [big, blank].map((e) => e.animate([{ transform: px(from) }, { transform: px(to) }], how));
      if (!side.hidden) all.push(side.animate([{ transform: px(sideFrom) }, { transform: px(sideTo) }], how));
      const mine = fly = () => { if (fly !== mine) return; fly = null; end(); for (const a of all) a.cancel(); };
      setTimeout(mine, time);
    }
    function goPage(go, dx = 0) {
      if (fly) fly();
      const to = go ? near(go) : -1, w = mid.clientWidth;
      if (to < 0) return false;
      zoomTo(1);
      calmDown.me = null;
      sideAt(go, dx);
      mid.classList.add("swiping");
      const land = () => { slide(0); side.style.transform = ""; Doc.cur = to; paint(); calmDown(); };
      if (still()) land();
      else run(dx, -go * w, go * w + dx, 0, 260 - 90 * Math.min(1, Math.abs(dx) / w), dx ? "cubic-bezier(.2, .6, .3, 1)" : "cubic-bezier(.4, 0, .2, 1)", land);
      return true;
    }
    function goBack(dx) { // not far enough: the page springs back
      const go = dx < 0 ? 1 : -1, end = () => { slide(0); side.hidden = true; side.page = null; mid.classList.remove("swiping"); };
      if (!dx || still()) end();
      else run(dx, 0, go * mid.clientWidth + dx, go * mid.clientWidth, 200, "cubic-bezier(.2, .6, .3, 1)", end);
    }
    const centerOf = () => { const r = mid.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    // move the current page one place (Ctrl + arrow)
    function movePage(go) {
      const to = Doc.cur + go;
      if (seek.q || to < 0 || to >= Doc.pages.length) return;
      const [p] = Doc.pages.splice(Doc.cur, 1);
      Doc.pages.splice(to, 0, p);
      Doc.cur = to;
      saveDoc();
      paint();
    }
    // what the PDF will be: pages, size, searchable (text recognition is
    // switched in the settings)
    const info = h("p", { class: "pdfinfo muted" });
    function ocrPaint() {
      if (seek.q && lookUp()) return paint(); // more text was read: other pages are there now
      const some = !!allText(), gone = S.ocr && Doc.pages.some((p) => p.noText); // deleted text can be read again there
      textBtn.hidden = !some && !gone;
      const every = Doc.pages.map((p) => p.out).filter(Boolean), outs = every.filter((o) => o.kind !== "pdf"), pend = outs.filter((o) => !o.ocr && !o.ocrFailed); // being read or still to read
      const dpis = outs.map((o) => o.dpi), lo = Math.min(...dpis), hi = Math.max(...dpis);
      // first an estimate (≈), then the size of the PDF made in the background
      const made = App.pdfReady();
      // (a search: how many of the pages have it; the size stays that of the whole PDF)
      const size = t(seek.q && Doc.pages.length > 1 ? "pdfInfoFound" : "pdfInfo", { k: seek.hits.size, n: Doc.pages.length, size: App.size(made ? made.size : App.pdfGuess()) });
      const parts = [made ? size : size.replace(/ · /, " ≈ ")];
      App.pdfSoon();
      // the resolution and the text lead to their place in the settings
      const link = (text, key) => h("button", { class: "inlink", type: "button", text, title: t("settings"), onclick: () => App.settings(key) });
      if (!outs.length) { if (some) parts.push(t("pdfSearchable")); } // only pages of PDFs
      else {
      parts.push(link(outs.length ? (lo === hi ? lo : lo + "–" + hi) + " dpi" : S.dpi + " dpi", "dpi"));
      // some pages with text (of a PDF, say) beside scans without: partly searchable
      parts.push(!S.ocr ? link(t(some ? "pdfPartly" : "ocrOff"), "ocr") : pend.length ? t("ocrBusy", { n: pend.length }) : outs.some((o) => o.ocrFailed) ? t("ocrSomeFailed") : gone ? (some ? link(t("pdfPartly"), "ocr") : t("ocrOff")) : link(t("pdfSearchable"), "ocr"));
      }
      const line = () => info.replaceChildren(h("span", {}, parts.flatMap((x, i) => (i ? [" · ", x] : [x]))), ...(some || gone ? [infoText] : []));
      const long = () => info.firstChild.offsetHeight > 26;
      // always one line: in a search, or where it is too narrow, without dpi; then without the size
      if (seek.q && parts.length > 2) parts.splice(1, 1);
      line();
      if (long() && parts.length > 2) { parts.splice(1, 1); line(); }
      if (long()) { parts[0] = parts[0].replace(/ [·≈] .*/, ""); line(); }
      findBtn.classList.toggle("off", !some); // grey, in its place; a tap says why, or leads to the setting
      info.classList.toggle("busytext", !!(S.ocr && pend.length));
    }
    // sharing is the main way; saving the second
    const share = h("button", { class: "btn big primary", type: "button", onclick: () => App.sharePdf() }, icon("shareSheet"), h("span", { text: t("share") }));
    const save = h("button", { class: "btn big tonal", type: "button", onclick: () => (Upload.active() ? App.uploadPdf() : App.savePdf()) });
    // with Upload set up it sends the PDF there instead of saving it
    const saveFace = () => { const up = Upload.active(); save.replaceChildren(icon(up ? "upload" : "download"), h("span", { text: t(up ? "upload" : "save") })); };
    saveFace();
    async function rename() {
      const input = h("input", { class: "input", value: docName(), "aria-label": t("fileName"), autocomplete: "off", enterkeyhint: "done", spellcheck: "false" });
      const err = h("p", { class: "msg err", hidden: true });
      const okName = () => {
        const v = input.value.trim().replace(/\.pdf$/i, "").trim();
        const bad = !v || /[\\/:*?"<>|\u0000-\u001f]/.test(v) || v.length > 120;
        err.textContent = t("badName"); err.hidden = !bad;
        return bad ? null : v;
      };
      input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ok.click(); } });
      const body = h("div", { class: "form" }, h("div", { class: "fname" }, input, h("span", { text: ".pdf" })), err);
      setTimeout(() => { input.focus(); input.select(); }, 60);
      const p = modal({ title: t("fileName"), body, buttons: [{ label: t("ok"), kind: "primary", value: true, icon: "check", validate: () => !!okName() },
        { label: t("nameStd"), run: () => { input.value = App.stdName().name; okName(); input.focus(); input.select(); } }] });
      const ok = document.querySelector(".veil:last-of-type .btn.primary");
      if (await p) { const v = okName(); if (v !== Doc.name) { const std = App.stdName(); Doc.name = v; Doc.auto = v === std.name ? std.auto : null; } saveDoc(); paint(); }
    }
    const setBtn = ibtn("settings", t("settings"), () => App.settings());
    // ------------------------------------------------------ the search
    // a magnifier in the title bar; the field takes the place of that bar
    const findBtn = ibtn("search", t("find"), () => {
      if (allText()) return openFind();
      if (!S.ocr && Doc.pages.some((p) => !p.pdf)) return App.settings("ocr"); // text recognition is off
      if (Doc.pages.some(unread)) return toast(t("textReading"));
      if (Doc.pages.some((p) => p.noText)) return showText(); // deleted: read again there
      toast(t("textNone"));
    }, "findbtn");
    const findIn = h("input", { class: "input", type: "text", inputmode: "search", enterkeyhint: "search", placeholder: t("findHint"), "aria-label": t("find"), autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
    const findSays = h("span", { class: "findsays muted", role: "status" });
    const findBar = h("div", { class: "topbar findbar", role: "search", hidden: true }, h("div", { class: "findbox" }, findIn, findSays), ibtn("close", t("findClose"), () => shutFind()));
    // looks through the pages again; true: other pages than before have it
    function lookUp() {
      const was = Doc.pages.filter((p) => seek.hits.has(p));
      seek.hits = new Map(); seek.n = 0;
      if (seek.q) for (const p of Doc.pages) { const f = find(p, seek.q); if (f.length) { seek.hits.set(p, f); seek.n += f.length; } }
      const wait = Doc.pages.some(unread), says = !seek.q ? "" : seek.n ? t("findCount", { n: seek.n }) + (wait ? " …" : "") : t(wait ? "findReading" : "findNone");
      if (findSays.textContent !== says) findSays.textContent = says;
      const now = Doc.pages.filter((p) => seek.hits.has(p));
      return now.length !== was.length || now.some((p, i) => p !== was[i]);
    }
    // a page without it is not the one shown: the next that has it, else the first
    function toFound() { if (!seek.hits.size || isThere(Doc.cur)) return; const to = near(1); zoomTo(1); Doc.cur = to < 0 ? firstPage() : to; }
    function seekNow() {
      const q = wanted(findIn.value);
      if (q === seek.q) return;
      if (fly) fly();
      seek.q = q;
      lookUp(); toFound();
      middle.want = true;
      paint();
    }
    findIn.addEventListener("input", (ev) => { if (!ev.isComposing) seekNow(); });
    findIn.addEventListener("compositionend", seekNow);
    findIn.addEventListener("keydown", (ev) => {
      if (ev.isComposing) return;
      const run = (fn) => { ev.preventDefault(); ev.stopPropagation(); fn(); };
      if (ev.key === "Escape") return run(() => shutFind());
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "f") return run(() => findIn.select());
      if (ev.key !== "Enter") return;
      // a phone: the keyboard goes, the pages found are in sight; a computer: on to the next one, round and round
      run(() => { if (App.PHONE) findIn.blur(); else if (seek.hits.size > 1 && !goPage(ev.shiftKey ? -1 : 1)) toEnd(ev.shiftKey ? lastPage() : firstPage()); });
    });
    function openFind() {
      if (full) unfull();
      if (!seek.on) {
        seek.on = true;
        topBar.hidden = true; findBar.hidden = false;
        view.classList.add("finding");
        layerOpen(shutFind);
      }
      findIn.focus({ preventScroll: true }); findIn.select();
    }
    // all pages are there again; the one shown stays
    function shutFind() {
      if (!seek.on) return;
      seek.on = false; seek.q = ""; findIn.value = "";
      lookUp();
      topBar.hidden = false; findBar.hidden = true;
      view.classList.remove("finding");
      layerClose(shutFind);
      if (!pagesView.paint || !Doc.pages.length) return;
      middle.want = true;
      paint();
      findBtn.focus({ preventScroll: true });
    }
    shutFind.keys = (ev) => close.keys(ev);
    const discard = () => App.discardDoc();
    function paint() {
      const n = Doc.pages.length;
      if (!n) return close();
      // (a page whose text is being read anew, say after a crop, stays)
      if (seek.q) { lookUp(); if (!unread(cur())) toFound(); }
      const p = cur();
      titleBtn.firstChild.textContent = docName() + ".pdf";
      saveFace();
      const no = t("pageNo", { i: Doc.cur + 1, c: n });
      for (const [b, go, from] of [[prevBtn, -1, 2], [nextBtn, 1, 2], [firstBtn, -1, 5], [lastBtn, 1, 5]]) { b.hidden = n < from; b.setAttribute("aria-disabled", String(near(go) < 0)); }
      mid.classList.toggle("many", n >= 5);
      mid.classList.toggle("pulls", n > 1); // the mouse shows a hand: the page can be pulled aside
      if (counter.textContent !== no) counter.textContent = no;
      const isPdf = !!p.pdf;
      for (const b of [cropBtn, fullCrop, ...look.children]) b.disabled = isPdf;
      look.classList.toggle("off", isPdf);
      cutBtn.disabled = n < 2;
      // pages of a PDF are drawn when looked at: this one, then its neighbours
      if (isPdf && !p.view) App.pdfLook(p, "view").then((made) => { if (made && pagesView.paint && cur() === p) paint(); });
      else for (const x of [Doc.pages[near(1)], Doc.pages[near(-1)]]) if (x && x.pdf && !x.view) App.pdfLook(x, "view");
      App.pdfTidy(Doc.cur);
      big.classList.toggle("wait", !p.view);
      // full screen: the page at its true resolution (once made)
      const src = p && (full && p.full && p.fullFor === p.out ? p.full : p.view);
      if (p && full && !(p.full && p.fullFor === p.out)) sharpView(p).then((u) => { if (u && full && cur() === p) paint(); }).catch(() => {});
      if (p && src && big.getAttribute("src") !== src) { if (big.dataset.page !== String(Doc.cur) && !spin) zoomTo(1); big.src = src; }
      big.dataset.page = String(Doc.cur);
      big.alt = t("pageOf", { i: Doc.cur + 1, c: n });
      for (const b of look.children) { const on = !!p && !isPdf && b.dataset.m === p.mode; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
      cardBtn.hidden = !(p && (p.card || cardAt() >= 0));
      cardBtn.textContent = t(p && p.card ? "cardApart" : "cardJoin");
      seen.disconnect();
      const had = strip.contains(document.activeElement) ? [...strip.children].indexOf(document.activeElement) : -1;
      const left = strip.scrollLeft, before = wereAt();
      strip.replaceChildren(...Doc.pages.map((x, i) => h("button", { type: "button", class: "thumb" + (x.thumb ? "" : " load") + (i === Doc.cur ? " on" : "") + (x.wide ? " wide" : ""), "aria-label": t("pageOf", { i: i + 1, c: n }) + (x.pdf ? ", PDF" : ""), "aria-current": i === Doc.cur ? "true" : null, hidden: !isThere(i),
        onclick: () => { if (sorter.moved) return; zoomTo(1, 0, 0, Doc.cur === i); Doc.cur = i; paint(); } }, h("img", { src: x.thumb || null, alt: "", draggable: "false", onload: (ev) => { const im = ev.target; x.wide = im.naturalWidth > im.naturalHeight; im.parentNode.classList.toggle("wide", x.wide); } }), h("span", { text: String(i + 1) }), x.pdf ? h("i", { text: "PDF" }) : null)), more);
      strip.classList.toggle("found", !!seek.q);
      more.hidden = !!seek.q;
      Doc.pages.forEach((x, i) => { if (x.pdf && !x.thumb) seen.observe(strip.children[i]); });
      if (had >= 0) { const el = had < n ? strip.children[Doc.cur] : more; if (el) el.focus({ preventScroll: true }); } // the keyboard stays where it was
      // the strip can be pushed freely; another page, or work on this one,
      // brings the page back to its middle (in full screen it is not there)
      strip.scrollLeft = left;
      if (strip.clientWidth) {
        const first = middle.id == null;
        moveOn(before);
        if (middle.id !== p.id || middle.want || before) toMiddle(!first);
        middle.id = p.id;
      }
      sortHint.hidden = Store.get("sorted", false);
      sortHint.style.visibility = n < 2 || seek.q ? "hidden" : ""; // keeps its line: nothing moves when a page comes or goes
      ocrPaint();
      placeMarks();
      stage(p); // last: only now everything around it has its size
    }
    const middle = { id: null, want: false, run: 0 }; // run: the glide under way (a repaint does not end it, a finger does)
    const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    function toMiddle(glide) {
      const on = strip.children[Doc.cur];
      if (!on) return;
      middle.want = false;
      cancelAnimationFrame(middle.run); middle.run = 0;
      const goal = () => { const el = strip.children[Doc.cur]; return el ? Math.max(0, Math.min(strip.scrollWidth - strip.clientWidth, el.offsetLeft - strip.offsetLeft + el.offsetWidth / 2 - strip.clientWidth / 2)) : strip.scrollLeft; };
      const from = strip.scrollLeft, far = Math.abs(goal() - from);
      if (!glide || still() || far < 2) { strip.scrollLeft = goal(); return; }
      // speeds up and slows down gently; a long way takes a little longer
      const time = Math.min(900, 320 + far * 0.45);
      let t0 = 0;
      const step = (now) => {
        t0 = t0 || now;
        const k = Math.min(1, (now - t0) / time), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(2 - 2 * k, 3) / 2;
        strip.scrollLeft = from + (goal() - from) * e;
        middle.run = k < 1 && pagesView.paint ? requestAnimationFrame(step) : 0;
      };
      middle.run = requestAnimationFrame(step);
    }
    for (const k of ["pointerdown", "wheel"]) strip.addEventListener(k, () => { cancelAnimationFrame(middle.run); middle.run = 0; }, { capture: true, passive: true });
    // Pages that came, went or moved: the small pictures go to their new
    // places, a deleted one shrinks away, a new one (or one taken back) grows
    let shown = [];
    function wereAt() { // null: the same pages in the same order
      const ids = Doc.pages.map((x) => x.id), was = shown;
      shown = ids;
      if (!was.length || !strip.clientWidth || still() || (ids.length === was.length && ids.every((x, i) => x === was[i])) || !ids.some((x) => was.includes(x))) return null;
      return new Map(was.map((id, i) => [id, strip.children[i]]).filter(([, el]) => el).map(([id, el]) => [id, { el, r: el.getBoundingClientRect() }]));
    }
    function moveOn(before) {
      if (!before) return;
      const box = strip.getBoundingClientRect(), wrap = strip.parentElement.getBoundingClientRect(), how = { duration: 320, easing: "cubic-bezier(.45, 0, .2, 1)" };
      const near = (r) => r.right > box.left - 200 && r.left < box.right + 200;
      Doc.pages.forEach((x, i) => {
        const el = strip.children[i], r = el.getBoundingClientRect(), b = before.get(x.id);
        before.delete(x.id);
        if (!b) { if (near(r)) el.animate([{ transform: "scale(.5)", opacity: 0 }, { transform: "none", opacity: 1 }], how); return; }
        const dx = b.r.left - r.left;
        if (Math.abs(dx) > 1 && (near(r) || near(b.r))) el.animate([{ transform: "translateX(" + Math.max(-box.width - 200, Math.min(box.width + 200, dx)) + "px)" }, { transform: "none" }], how);
      });
      for (const { el, r } of before.values()) {
        if (r.right < box.left || r.left > box.right) continue;
        const ghost = h("span", { class: "ghost", "aria-hidden": "true" }, el.querySelector("img"));
        Object.assign(ghost.style, { left: r.left - wrap.left + "px", top: r.top - wrap.top + "px", width: r.width + "px", height: r.height + "px" });
        strip.parentElement.append(ghost);
        ghost.animate([{ transform: "none", opacity: 1 }, { transform: "scale(.5)", opacity: 0 }], { duration: 220, easing: "ease-in", fill: "forwards" }).finished.catch(() => {}).then(() => ghost.remove());
      }
    }
    counter.addEventListener("click", (ev) => { ev.stopPropagation(); if (!full) toMiddle(true); });
    for (const x of [tools, look]) x.addEventListener("click", () => { if (!full) toMiddle(true); }, true);
    // the small pictures of a PDF's pages: once they come into view
    const seen = new IntersectionObserver((es) => {
      for (const e of es) {
        const p = e.isIntersecting && Doc.pages[[...strip.children].indexOf(e.target)];
        if (p && p.pdf) App.pdfLook(p, "thumb").then(() => { const el = strip.children[Doc.pages.indexOf(p)], im = el && el.querySelector("img"); if (im && p.thumb) { im.src = p.thumb; el.classList.remove("load"); } });
      }
    }, { root: strip, rootMargin: "0px 100%" });
    // stay: the camera adds pages (or the screen comes back). Else an opened
    // PDF nothing was changed in is simply closed, not kept as an unsaved document
    function close(stay) {
      if (!pagesView.paint) return;
      seen.disconnect();
      if (seek.on) { seek.on = false; layerClose(shutFind); }
      if (stay !== true && Doc.pages.length && App.untouched()) clearDoc();
      pagesView.paint = pagesView.close = pagesView.ocrPaint = pagesView.stage = null;
      Ocr.paint = null;
      App.pdfDrop();
      layerClose(close);
      App.screenOut(view);
      App.paintHome();
    }
    // the keyboard: ← → pages, Ctrl + ← → move the page, Home / End,
    // R / Shift+R turn, Del delete, F full screen, I about the PDF, Ctrl+F search, Ctrl+S save, Ctrl+P print
    close.keys = (ev) => {
      const ctl = ev.ctrlKey || ev.metaKey, k = ev.key;
      const run = (fn) => { ev.preventDefault(); fn(); };
      if (ctl && (k === "s" || k === "S")) return run(() => App.savePdf());
      if (ctl && (k === "p" || k === "P")) return run(App.printDoc);
      if (ctl && (k === "f" || k === "F") && (seek.on || allText())) return run(openFind);
      if (full && ctl && (k === "c" || k === "C")) return run(copyText);
      if (ev.altKey) return;
      if (k === "ArrowRight" || k === "ArrowLeft") { const d = k === "ArrowRight" ? 1 : -1; return run(() => (ctl ? movePage(d) : goPage(d))); }
      if (ctl) return;
      if (k === "PageDown") return run(() => goPage(1));
      if (k === "PageUp") return run(() => goPage(-1));
      if (k === "Home") return run(() => toEnd(firstPage()));
      if (k === "End") return run(() => toEnd(lastPage()));
      if (k === "r" || k === "R") return run(() => turn(ev.shiftKey ? -1 : 1));
      if (k === "Delete") return run(delPage);
      if (k === "i" || k === "I") return run(facts);
      if (k === "f" || k === "F") return run(() => (full ? unfull() : toFull()));
      if ((k === "+" || k === "=") && !full) return run(toFull);
      if (!full) return;
      if (k === "+" || k === "=") return run(() => zoomAt(1.5, ...centerOf()));
      if (k === "-") return run(() => zoomAt(1 / 1.5, ...centerOf()));
      if (k === "0") return run(unzoom);
    };
    const topBar = h("div", { class: "topbar" }, ibtn("back", t("back"), () => close()), titleBtn, findBtn, ibtn("trash", t("discardTitle"), discard), setBtn);
    const view = h("div", { class: "screen pages", role: "dialog", "aria-modal": "true", "aria-label": t("pagesTitle") },
      topBar, findBar,
      mid,
      h("div", { class: "pgtools" }, tools, look),
      h("div", { class: "stripwrap" }, strip, sortHint),
      h("div", { class: "bottom" }, h("div", { class: "inforow" }, info, h("div", { class: "pdflinks" }, h("button", { class: "linkbtn small", type: "button", onclick: App.previewPdf }, icon("eye"), h("span", { text: t("preview") })),
        h("button", { class: "linkbtn small", type: "button", onclick: App.printDoc }, icon("print"), h("span", { text: t("print") })))),
        h("div", { class: "row2" }, save, share)));
    App.dropTarget(view);
    App.screenIn(view);
    layerOpen(close);
    pagesView.paint = paint;
    pagesView.close = close;
    pagesView.ocrPaint = ocrPaint;
    pagesView.stage = stage;
    pagesView.sheet = (k) => { const r = mid.getBoundingClientRect(), s = room(k); return { left: r.left + s.left, top: r.top + s.top, width: s.width, height: s.height }; };
    Ocr.paint = ocrPaint;
    paint();
  }

  // the same screen while a PDF is being opened: everything in its place,
  // nothing to press yet, an empty sheet
  function pagesBare(name) {
    const tool = (ic, k) => h("span", { class: "tool" }, icon(ic), h("small", { text: t(k) }));
    const link = (ic, k) => h("span", { class: "linkbtn small" }, icon(ic), h("span", { text: t(k) }));
    const up = Upload.active(), btn = (kind, ic, k) => h("span", { class: "btn big " + kind }, icon(ic), h("span", { text: t(k) }));
    const view = h("div", { class: "screen pages bare" }, h("p", { class: "sr", role: "status", text: t("pdfOpening") }),
      h("div", { class: "topbar" }, h("span", { class: "ibtn" }), h("span", { class: "titlebtn" }, h("span", { text: name })), h("span", { class: "ibtn" }), h("span", { class: "ibtn" }), h("span", { class: "ibtn" })),
      h("div", { class: "pgmid" }, h("div", { class: "pgblank fit load" }, h("span", { class: "pgzoom" }, icon("zoomIn"))), h("span", { class: "infotext about" }, icon("i"))),
      h("div", { class: "pgtools" }, h("div", { class: "tools" }, tool("crop", "toolCorners"), tool("rotateLeft", "toolLeft"), tool("rotateRight", "toolRight"), tool("cut", "pdfCut"), tool("trash", "toolDelete")),
        h("div", { class: "seg" }, LOOKS.map(([, k]) => h("button", { type: "button", disabled: true, tabindex: "-1", text: t(k) })))),
      h("div", { class: "stripwrap" }, h("div", { class: "strip" }, [0, 1, 2].map(() => h("span", { class: "thumb load" }))),
        Store.get("sorted", false) ? null : h("small", { class: "sorthint", text: "\u00a0" })),
      h("div", { class: "bottom" }, h("div", { class: "inforow" }, h("p", { class: "pdfinfo muted" }), h("div", { class: "pdflinks" }, link("eye", "preview"), link("print", "print"))),
        h("div", { class: "row2" }, btn("tonal", up ? "upload" : "download", up ? "upload" : "save"), btn("primary", "shareSheet", "share"))));
    document.body.append(view);
    return view;
  }

  Object.assign(App, {
    pagesView, pages, pagesBare, LOOKS,
  });
})();
