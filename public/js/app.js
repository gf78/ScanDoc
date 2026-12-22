// app.js – ScanDoc's UI: camera, corner editor, pages, PDF export.
// Everything runs on this device; image work is in scan.js, text
// recognition in ocr.js, persistence in store.js.
(function () {
  "use strict";

  const VERSION = "1.1.1";
  const Scan = () => window.Scan;

  // ------------------------------------------------------------ trusted types
  // Only our own SVG icons may become markup. The default policy only lets
  // tesseract.js start its worker from vendor/tesseract on this origin.
  const vendorURL = (u) => {
    const url = new URL(u, document.baseURI), ok = ["vendor/tesseract/", "vendor/pdfjs/"].some((d) => url.pathname.startsWith(new URL(d, document.baseURI).pathname));
    if (url.origin !== location.origin || !ok) throw new TypeError("script URL not allowed: " + u);
    return url.href;
  };
  const safeHTML = (s) => {
    if (typeof s !== "string" || !/^<svg[\s>]/.test(s) || /<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(s)) throw new TypeError("markup not allowed");
    return s;
  };
  let TT = null;
  if (window.trustedTypes && trustedTypes.createPolicy) {
    TT = trustedTypes.createPolicy("scandoc", { createHTML: safeHTML, createScriptURL: (u) => { if (u !== "sw.js") throw new TypeError("script URL not allowed"); return u; } });
    try { trustedTypes.createPolicy("default", { createScriptURL: vendorURL }); } catch { /* already there */ }
  }
  const setHTML = (el, s) => { el.innerHTML = TT ? TT.createHTML(s) : safeHTML(s); };

  // ------------------------------------------------------------ app feel
  // no browser context menu (text fields keep theirs, for paste); no pinch
  // or double-tap zoom of the whole app (iOS ignores user-scalable=no)
  document.addEventListener("contextmenu", (ev) => { if (!ev.target.closest("input, textarea, .legaldoc")) ev.preventDefault(); });
  for (const g of ["gesturestart", "gesturechange"]) document.addEventListener(g, (ev) => ev.preventDefault(), { passive: false });
  document.addEventListener("touchmove", (ev) => { if (ev.touches.length > 1 && !ev.target.closest(".edstage")) ev.preventDefault(); }, { passive: false });
  document.addEventListener("dblclick", (ev) => { if (!ev.target.closest("input, .edstage, .pgbig")) ev.preventDefault(); });

  // ------------------------------------------------------------ settings, text
  const S = {
    lang: Store.get("lang", "auto"), // auto, de, en
    theme: Store.get("theme", "auto"), // auto, light, dark
    dpi: Store.get("dpi", 300), // 300, 200, 150
    paper: Store.get("paper", "a4"), // the sheet: a4, letter
    ocr: Store.get("ocr", true), // searchable PDFs; each page is read once, in the background
    autoRotate: Store.get("autoRotate", true), // turn pages by their text
    review: Store.get("review", true), // the corner editor after every shot
    look: Store.get("look", "color"), // the look of a new page
    quick: Store.get("quick", false), // phones: the app opens straight into the camera
    autoShot: Store.get("autoShot", false), // the camera takes the page by itself once it is found, fills the frame and is sharp
    namePat: Store.get("namePat", "ScanDoc_{YYYY}-{MM}-{DD}_{n}"), // the file name: date, time and a counter
  };
  // a scan profile from a home-screen shortcut (?profile=bw|color): the look
  // of new pages while the app stays open
  const PROFILE = new URLSearchParams(location.search).get("profile");
  const SHARED = new URLSearchParams(location.search).has("shared");
  const PHONE = matchMedia("(pointer: coarse)").matches; // a touch screen (phone, tablet)
  const newLook = () => (["bw", "gray", "color", "original"].includes(PROFILE) ? PROFILE : S.look);
  const LANG = window.SCANDOC_LANG || "en"; // chosen by lang.js before the page was drawn
  const T = window.I18N[LANG] || window.I18N.en;
  function t(k, v) {
    let s = T[k];
    if (v && typeof v.n === "number" && T[k + (v.n === 1 ? "_one" : "_other")] != null) s = T[k + (v.n === 1 ? "_one" : "_other")];
    if (s == null) s = window.I18N.en[k] != null ? window.I18N.en[k] : k;
    return v ? s.replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : s;
  }
  document.documentElement.lang = LANG;
  document.title = t("pageTitle");
  function applyTheme() {
    const root = document.documentElement;
    if (S.theme === "auto") delete root.dataset.theme; else root.dataset.theme = S.theme;
    setTimeout(() => syncBar(), 0); // the system bar follows (after the styles apply)
  }
  applyTheme();
  // the sheet's height : width, for the viewfinder, the pages and the thumbnails
  function applyPaper() {
    document.documentElement.style.setProperty("--paper", S.paper === "letter" ? "1.2941" : "1.4142");
    if (window.Scan) window.Scan.paper(S.paper);
  }
  applyPaper();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => setTimeout(() => syncBar(), 0));

  // ------------------------------------------------------------ DOM helpers
  function h(tag, attrs, ...kids) {
    const el = tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.setAttribute("class", v);
      else if (k === "text") el.textContent = v;
      else if (k === "html") setHTML(el, v);
      else if (k === "style") Object.assign(el.style, v);
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "hidden" || k === "disabled" || k === "checked" || k === "multiple") el[k] = !!v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
    return el;
  }
  const icon = (n) => h("span", { class: "ico", html: ICONS[n] });
  const ibtn = (ic, label, fn, cls) => h("button", { class: "ibtn" + (cls ? " " + cls : ""), type: "button", title: label, "aria-label": label, html: ICONS[ic], onclick: fn });
  const nextFrame = () => new Promise((r) => setTimeout(r, 30));
  const app = document.getElementById("app");

  // Back (Android's back gesture, the browser's back): closes the top layer.
  // Each layer has a history entry. Steps back by a button are gathered and
  // made at once, and a layer opened meanwhile takes over an entry that was
  // about to go: history.back() is asynchronous, so a close and an open in a
  // row would otherwise leave the entries out of step (and a later back
  // would leave the app)
  const layers = [];
  let backN = 0, pushN = 0, moving = false, flushT = 0;
  function flush() {
    flushT = 0;
    if (moving) return;
    if (backN) { moving = true; const n = backN; backN = 0; history.go(-n); return; }
    for (; pushN; pushN--) history.pushState({ layer: layers.length }, "");
  }
  const later = () => { if (!flushT) flushT = setTimeout(flush, 0); };
  // the system bar (status bar of the installed app): black over the camera
  // and the editor, else the app's background (also with a chosen theme)
  let barT = 0;
  function syncBar() {
    barT = 0;
    const dark = document.querySelector(".screen.dark");
    // the page itself black too: an installed app draws edge to edge, and
    // under the navigation bar the page's own background shows
    document.documentElement.classList.toggle("black", !!dark);
    const c = dark ? "#000000" : getComputedStyle(document.body).backgroundColor;
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute("content", c);
  }
  const bar = () => { if (!barT) barT = requestAnimationFrame(syncBar); };
  function layerOpen(onBack) {
    bar();
    layers.push(onBack);
    if (backN) backN--; // keep the entry that was about to go
    else if (moving || flushT) { pushN++; later(); }
    else history.pushState({ layer: layers.length }, "");
  }
  function layerClose(onBack) {
    bar();
    const i = layers.lastIndexOf(onBack);
    if (i < 0) return;
    layers.splice(i, 1);
    if (pushN) pushN--; // its entry was not made yet
    else { backN++; later(); }
    setTimeout(reloadIfIdle, 300);
  }
  addEventListener("popstate", () => {
    if (moving) { moving = false; flush(); return; } // our own steps back
    const f = layers.pop();
    if (f) f();
    setTimeout(reloadIfIdle, 300);
  });

  // the keyboard: Escape goes back one step (dialogs handle it first); the
  // top screen may take other keys (close.keys)
  addEventListener("keydown", (ev) => {
    if (ev.defaultPrevented || ev.isComposing || (ev.target.closest && ev.target.closest("input, textarea, select, [contenteditable]"))) return;
    const top = layers[layers.length - 1];
    if (!top) return;
    if (ev.key === "Escape") { ev.preventDefault(); top(); return; }
    if (top.keys) top.keys(ev);
  });

  // toast: a short note at the top; act: a function behind an "Undo" button
  // (or { label, run })
  function toast(text, kind, ms = 3500, act = null) {
    const undo = act && (act.run || act), label = act && act.label;
    let box = document.querySelector(".toasts");
    if (!box) { box = h("div", { class: "toasts", role: "status", "aria-live": "polite" }); document.body.append(box); }
    let gone = false;
    const end = () => { if (gone) return; gone = true; el.classList.add("out"); setTimeout(() => el.remove(), 250); };
    const el = h("div", { class: "toast" + (kind ? " " + kind : "") }, h("span", { text }),
      undo ? h("button", { class: "toastbtn", type: "button", text: label || t("undo"), onclick: () => { end(); undo(); } }) : null);
    // one note at a time: a new one takes the place of the last
    for (const o of box.querySelectorAll(".toast:not(.out)")) if (o.end) o.end();
    el.end = end;
    box.append(el);
    // with an undo: time to read it and change one's mind (a finger on it
    // keeps it)
    let left = undo ? Math.max(ms, 10000) : ms, at = Date.now(), timer = setTimeout(end, left);
    if (undo) {
      el.addEventListener("pointerenter", () => { clearTimeout(timer); left -= Date.now() - at; });
      el.addEventListener("pointerleave", () => { at = Date.now(); timer = setTimeout(end, Math.max(left, 3000)); });
    }
    return end;
  }
  // A dialog: a sheet from the bottom on phones, a box in the middle on
  // larger screens. buttons: [{ label, kind, value, validate }]; resolves
  // with the value (Back, Escape, the veil: null).
  // every sheet has a grip: drag it to small, medium or large (full screen),
  // or down to close; a tap on the grip steps through the sizes
  // two or more plain ways out side by side, in one quiet row
  const linkRow = (bs) => {
    const links = bs.filter((b) => b.classList.contains("link"));
    return links.length < 2 ? bs : [...bs.filter((b) => !links.includes(b)), h("div", { class: "linkrow" }, links)];
  };
  function modal({ title, body, buttons, wide, size, onOpen, stack }) {
    return new Promise((resolve) => {
      const prev = document.activeElement;
      const done = (v) => {
        layerClose(onBack);
        bg.classList.add("out");
        setTimeout(() => bg.remove(), 180);
        document.removeEventListener("keydown", key, true);
        if (prev && prev.focus) try { prev.focus({ preventScroll: true }); } catch { /* */ }
        resolve(v);
      };
      const onBack = () => done(null);
      // the main action full width on top; a plain way out (no kind) as a text link below
      const bs = (buttons || []).filter(Boolean).map((b) => h("button", { class: "btn " + (b.kind || "link"), type: "button",
        onclick: () => { if (b.validate && !b.validate()) return; done(b.value); } }, b.icon ? icon(b.icon) : null, h("span", { text: b.label })));
      const grip = h("button", { class: "grip", type: "button", "aria-label": t("resize") });
      const head = title ? h("h2", { text: title }) : null;
      const box = h("div", { class: "sheet" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title },
        grip, head,
        body ? h("div", { class: "sheetbody" }, body) : null,
        bs.length ? h("div", { class: "sheetbtns" + (stack ? " stack" : "") }, linkRow(bs)) : null);
      const bg = h("div", { class: "veil", onclick: (ev) => { if (ev.target === bg) done(null); } }, box);
      const key = (ev) => {
        if (ev.key === "Escape") { ev.stopPropagation(); done(null); }
        if (ev.key === "Tab") { // focus stays in the dialog
          const f = [...box.querySelectorAll("button, input, select, a[href], [tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && x.offsetParent);
          if (!f.length) return;
          if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); } else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
        }
      };
      // Sizes on a phone: small (42 %), medium (72 %), full screen, each only
      // where the content needs it (a short sheet: its own height, no drag).
      // A drag or flick always ends on one of them; pulling down never
      // closes (Back, the veil or a button do). The content scrolls only at
      // full screen; below that a swipe moves the sheet.
      const phone = () => !matchMedia("(min-width: 700px) and (min-height: 560px)").matches;
      const sbody = box.querySelector(".sheetbody");
      let fit = 0, stops = [];
      function measure() {
        const H = bg.clientHeight, keep = box.style.height;
        box.style.height = "";
        box.classList.add("measure");
        fit = Math.min(H, Math.ceil(box.getBoundingClientRect().height + (sbody ? sbody.scrollHeight - sbody.clientHeight : 0)));
        box.classList.remove("measure");
        box.style.height = keep;
        stops = [0.42 * H, 0.72 * H].map(Math.round).filter((x) => x < fit - 24);
        if (fit < 0.72 * H - 24) stops.push(fit); // the content fits below medium
        stops.push(H);
        if (fit <= 0.42 * H + 24) stops = [fit]; // short: as it is
        stops = [...new Set(stops)].sort((x, y) => x - y);
      }
      function snap(hpx) {
        const H = bg.clientHeight, full = hpx >= H - 1;
        box.classList.toggle("full", full);
        box.dataset.size = full ? "l" : hpx >= 0.72 * H - 1 ? "m" : "s";
        box.style.height = stops.length > 1 ? (full ? "100%" : hpx + "px") : "";
        if (sbody) sbody.style.touchAction = full || stops.length < 2 ? "" : "none";
      }
      const setSize = (k) => { // "s" | "m" | "l" (the nearest stop there is)
        if (!phone()) return;
        measure();
        const want = { s: 0.42, m: 0.72, l: 1 }[k] * bg.clientHeight;
        snap(stops.reduce((x, y) => (Math.abs(y - want) < Math.abs(x - want) ? y : x)));
      };
      let drag = null, dragged = 0;
      const start = (y) => { measure(); drag = { y, h: box.getBoundingClientRect().height, moved: false, pts: [{ y, t: performance.now() }] }; };
      const to = (y) => {
        const dy = y - drag.y;
        if (!drag.moved && Math.abs(dy) < 6) return false;
        drag.moved = true;
        box.classList.add("dragging");
        // a little give beyond the first and last stop
        let hh = drag.h - dy;
        const lo = stops[0], hi = stops[stops.length - 1];
        if (hh < lo) hh = lo - (lo - hh) / 4; else if (hh > hi) hh = hi + (hh - hi) / 4;
        box.style.height = Math.max(60, Math.min(bg.clientHeight, hh)) + "px";
        const now = performance.now();
        drag.pts.push({ y, t: now });
        while (drag.pts.length > 2 && now - drag.pts[0].t > 100) drag.pts.shift();
        return true;
      };
      const end = () => {
        const d = drag; drag = null;
        box.classList.remove("dragging");
        if (!d || !d.moved) return;
        dragged = performance.now(); // the click after a drag is no tap
        const p0 = d.pts[0], p1 = d.pts[d.pts.length - 1];
        const v = (p0.y - p1.y) / Math.max(16, p1.t - p0.t); // px/ms, + = up
        const hNow = box.getBoundingClientRect().height;
        // from the stop it started at: a flick or a clear pull (40 px) goes
        // one stop that way, else the nearest
        const from = stops.reduce((x, y) => (Math.abs(y - d.h) < Math.abs(x - d.h) ? y : x)), i = stops.indexOf(from);
        const way = v > 0.3 || (v > -0.1 && hNow - d.h > 40) ? 1 : v < -0.3 || (v < 0.1 && d.h - hNow > 40) ? -1 : 0;
        let k = way ? stops[Math.max(0, Math.min(stops.length - 1, i + way))] : stops.reduce((x, y) => (Math.abs(y - hNow) < Math.abs(x - hNow) ? y : x));
        // a long pull may skip a stop
        if (way > 0) for (const s of stops) if (s > k && hNow > s - 40) k = s;
        if (way < 0) for (const s of [...stops].reverse()) if (s < k && hNow < s + 40) k = s;
        snap(k);
      };
      const canDrag = () => phone() && stops.length > 1;
      for (const el of [grip, head].filter(Boolean)) {
        el.addEventListener("pointerdown", (ev) => { if (ev.button > 0 || !canDrag()) return; start(ev.clientY); drag.id = ev.pointerId; el.setPointerCapture(ev.pointerId); });
        el.addEventListener("pointermove", (ev) => { if (drag && ev.pointerId === drag.id) to(ev.clientY); });
        el.addEventListener("pointerup", (ev) => { if (drag && ev.pointerId === drag.id) end(); });
        el.addEventListener("pointercancel", (ev) => { if (drag && ev.pointerId === drag.id) end(); });
      }
      // the content: touch events, so a drag can be told from a scroll
      if (sbody) {
        let ty = null, mode = null; // "sheet" or "scroll", fixed on the first move
        sbody.addEventListener("touchstart", (ev) => { ty = ev.touches.length === 1 && canDrag() ? ev.touches[0].clientY : null; mode = null; }, { passive: true });
        sbody.addEventListener("touchmove", (ev) => {
          if (ty == null) return;
          const y = ev.touches[0].clientY, dy = y - ty;
          if (!mode) {
            if (Math.abs(dy) < 6) return;
            const full = box.classList.contains("full");
            mode = !full || (dy > 0 && sbody.scrollTop <= 0) ? "sheet" : "scroll";
            if (mode === "sheet") start(ty);
          }
          if (mode === "sheet") { if (ev.cancelable) ev.preventDefault(); to(y); }
        }, { passive: false });
        const tEnd = () => { if (mode === "sheet") end(); ty = null; mode = null; };
        sbody.addEventListener("touchend", tEnd);
        sbody.addEventListener("touchcancel", tEnd);
      }
      grip.addEventListener("click", () => {
        if (performance.now() - dragged < 400 || !canDrag()) return;
        const hNow = box.getBoundingClientRect().height, next = stops.find((s) => s > hNow + 4);
        snap(next != null ? next : stops[0]);
      });
      document.addEventListener("keydown", key, true);
      document.body.append(bg);
      layerOpen(onBack);
      if (phone()) { measure(); if (size) setSize(size); else if (stops.length > 1) snap(stops.find((s) => s >= 0.72 * bg.clientHeight - 1 || s === fit) || stops[stops.length - 1]); }
      const sb = box.querySelector(".sheetbody");
      if (sb) {
        // more below: a fade and a small button that scrolls on
        const pill = h("button", { class: "morepill", type: "button", tabindex: "-1", "aria-hidden": "true", onclick: () => sb.scrollBy({ top: sb.clientHeight * 0.7, behavior: "smooth" }) }, icon("chevronDown"), h("span", { text: t("moreBelow") }));
        sb.append(pill);
        const more = () => sb.classList.toggle("more", sb.scrollTop + sb.clientHeight < sb.scrollHeight - 4);
        sb.addEventListener("scroll", more, { passive: true });
        // the box and what is in it: content that shrinks (a part hidden) counts too
        const ro = new ResizeObserver(more);
        ro.observe(sb);
        if (sb.firstElementChild !== pill) ro.observe(sb.firstElementChild);
      }
      if (onOpen) onOpen({ box, setTitle: (x) => { if (head) head.textContent = x; box.setAttribute("aria-label", x); }, close: done });
      requestAnimationFrame(() => {
        bg.classList.add("in");
        const first = box.querySelector(".btn.primary") || box.querySelector("button");
        if (first) first.focus({ preventScroll: true });
      });
    });
  }
  // busy: a veil with a spinner (and the progress, a cancel button)
  const Busy = { el: null, cancel: null };
  function busy(on, text, opt = {}) {
    if (!on) { if (Busy.el) Busy.el.remove(); Busy.el = null; Busy.cancel = null; return; }
    if (!Busy.el) {
      Busy.el = h("div", { class: "busy", role: "status", "aria-live": "polite" },
        h("div", { class: "spinner" }), h("span", { class: "busytext" }), h("div", { class: "bar", hidden: true }, h("i")),
        h("button", { class: "btn ghost", type: "button", hidden: true, text: t("cancel"), onclick: () => { if (Busy.cancel) Busy.cancel(); } }));
      document.body.append(Busy.el);
    }
    Busy.el.querySelector(".busytext").textContent = text || t("working");
    const bar = Busy.el.querySelector(".bar");
    bar.hidden = opt.progress == null;
    if (opt.progress != null) bar.firstChild.style.width = Math.round(Math.max(0, Math.min(1, opt.progress)) * 100) + "%";
    Busy.cancel = opt.cancel || null;
    Busy.el.querySelector("button").hidden = !opt.cancel;
  }

  // ------------------------------------------------------------ the document
  // Doc.pages: { id, src (the photo), q (corners), rot, mode, dpi, out (the
  // finished page: scan.js encode() plus ocr), view, thumb (object URLs) }
  const Doc = { name: null, pages: [], cur: 0 };
  // The name from the pattern in the settings: {YYYY} {MM} {DD} {hh} {mm}
  // and a counter {n} (001, 002 …). The counter counts on once a PDF leaves
  // the app, and starts again when the rest of the name changes (a new day).
  // Doc.auto: { key, n } while the name is the pattern's (not renamed)
  const NAME_DEF = "ScanDoc_{YYYY}-{MM}-{DD}_{n}";
  const pad = (v, k = 2) => String(v).padStart(k, "0");
  const fillName = (pat, d, n) => pat.replace(/\{(YYYY|MM|DD|hh|mm|n)\}/g, (m, k) => ({ YYYY: d.getFullYear(), MM: pad(d.getMonth() + 1), DD: pad(d.getDate()), hh: pad(d.getHours()), mm: pad(d.getMinutes()), n: n == null ? "#" : pad(n, 3) })[k]);
  const cleanName = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "ScanDoc";
  const lastNo = (key) => { const s = Store.get("nameNo", null); return s && s.key === key ? s.n : 0; };
  function defName() {
    const d = new Date(), key = fillName(S.namePat, d), n = lastNo(key) + 1;
    Doc.auto = { key, n };
    return cleanName(fillName(S.namePat, d, n));
  }
  const docName = () => Doc.name || (Doc.name = defName());
  // the counter of 1.0 (per day, default name only)
  { const old = Store.get("scanNo", null); if (old && !Store.get("nameNo", null)) Store.set("nameNo", { key: "ScanDoc_" + old.day + "_#", n: old.n }); }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  let saveT = 0;
  const saveDoc = () => { Doc.exported = false; clearTimeout(saveT); saveT = setTimeout(() => Store.saveDoc(Doc), 200); };
  function clearDoc() {
    for (const p of Doc.pages) for (const u of [p.view, p.thumb, p.full]) if (u) URL.revokeObjectURL(u);
    clearTimeout(saveT); saveT = 0;
    Doc.pages = []; Doc.cur = 0; Doc.name = null; Doc.auto = null; Doc.exported = false;
    saidLow = false;
    Store.clear();
  }
  addEventListener("pagehide", () => { if (saveT) { clearTimeout(saveT); Store.saveDoc(Doc); } });

  // a photo as a bitmap of at most 4000 px on its long side
  async function bitmap(src) {
    let bm = await createImageBitmap(src);
    const big = Math.max(bm.width, bm.height);
    if (big > 4000) {
      const k = 4000 / big, c = h("canvas", { width: Math.round(bm.width * k), height: Math.round(bm.height * k) });
      c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
      bm.close();
      bm = c;
    }
    return bm;
  }
  // a page made from its photo, corners, turn and look
  // the flat (straightened) page of the last one made, kept: a new look or
  // a turn of that page starts from it instead of the photo (one page only:
  // about 35 MB at 300 dpi)
  const Flat = { p: null, key: "", flat: null };
  async function renderPage(p) {
    p.dpi = S.dpi; p.paper = S.paper;
    Scan().paper(S.paper);
    const key = JSON.stringify(p.q) + "|" + p.dpi + "|" + p.paper;
    let cv = null, dpi = p.dpi;
    if (Flat.p === p && Flat.key === key) { await nextFrame(); dpi = Flat.dpi; cv = Scan().finish(Flat.flat, p.q, p.rot, p.mode, dpi, p.inv); }
    if (!cv) {
      const bm = await bitmap(p.src);
      await nextFrame();
      Flat.p = null; Flat.flat = null; // free the old one first
      dpi = Scan().fitDpi(p.q, bm.width, bm.height, p.dpi);
      const flat = Scan().flatten(bm, p.q, dpi);
      if (bm.close) bm.close();
      Object.assign(Flat, { p, key, flat, dpi });
      if (p.dark == null) p.dark = Scan().lightness(flat) < 90;
      cv = Scan().finish(flat, p.q, p.rot, p.mode, dpi, p.inv) || (await (async () => { const b2 = await bitmap(p.src); const c = Scan().render(b2, p.q, p.rot, p.mode, dpi, p.inv); if (b2.close) b2.close(); return c; })());
    }
    p.out = await Scan().encode(cv, p.mode, dpi);
    p.out.rot = p.rot;
    // the page's text is read once: a new look, turn or resolution keeps it
    // (scan.js turns and scales it into the page); new corners read anew
    if (p.text && p.textKey === JSON.stringify(p.q) && !p.inv === !p.text.inv) p.out.ocr = p.text;
    const small = (max, q) => {
      const k = Math.min(1, max / Math.max(cv.width, cv.height)), c = h("canvas", { width: Math.round(cv.width * k), height: Math.round(cv.height * k) });
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(cv, 0, 0, c.width, c.height);
      return new Promise((ok) => c.toBlob(ok, "image/jpeg", q));
    };
    p.viewBlob = await small(2000, 0.85);
    p.thumbBlob = await small(240, 0.8);
    p.wide = cv.width > cv.height;
    cv.width = cv.height = 0;
    urls(p);
    Store.savePage(p);
    saveDoc();
    ocrStart(p);
    if (!S.ocr) p.turnP = turnCheck(p);
  }
  // the page as it goes into the PDF, every pixel at the set resolution
  // (JPEG; black and white as PNG): for the full-screen view and to save
  async function pageBlob(p, keep) {
    const o = p.out;
    if (!o || !o.bytes) return null;
    if (p.fullBlob && p.fullFor === o) return p.fullBlob;
    let blob;
    if (o.kind === "jpeg") blob = new Blob([o.bytes], { type: "image/jpeg" });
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
  // a page as a file: as scanned, or the photo it was made from
  async function pageFile(p, i, photo) {
    const base = docName() + "_" + pad(i + 1, 2);
    if (photo) { const b = p.src, ext = ((b.type || "").split("/")[1] || "jpg").replace("jpeg", "jpg"); return new File([b], base + "." + ext, { type: b.type || "image/jpeg" }); }
    const b = await pageBlob(p);
    return b ? new File([b], base + (b.type === "image/png" ? ".png" : ".jpg"), { type: b.type }) : null;
  }
  // pictures out of the app: on a phone through the share sheet (where
  // "Save images" puts them in the gallery, one dialog for all), on a
  // computer as one download (several in a ZIP)
  async function giveFiles(files, zipName) {
    files = files.filter(Boolean);
    if (!files.length) return;
    let can = false;
    try { can = PHONE && !!(navigator.canShare && navigator.canShare({ files })); } catch { /* */ }
    if (can) {
      const go = async () => { try { await navigator.share({ files }); return "ok"; } catch (e) { return e.name; } };
      let res = await go();
      // preparing took longer than the browser's tap allowance: one more tap
      if (res === "NotAllowedError") {
        if (!(await modal({ title: t("imagesReady"), body: h("p", { text: t("imagesN", { n: files.length }) }), buttons: [{ label: t("share"), icon: "shareSheet", kind: "primary", value: true }, { label: t("cancel"), value: false }] }))) return;
        res = await go();
      }
      if (res !== "ok" && res !== "AbortError") toast(t("shareFailed"), "err", 6000);
      return;
    }
    if (files.length === 1) download(files[0], files[0].name);
    else download(await window.Zip(files.map((f) => ({ name: f.name, blob: f }))), zipName);
  }
  // all pages as pictures (after the PDF left the app)
  async function pagesAsImages() {
    const v = await modal({ title: t("pagesAsImages"), body: h("p", { text: t("imagesText") }), buttons: [
      { label: t("imgScanned"), kind: "primary", value: "scan" }, { label: t("imgPhotos"), kind: "tonal", value: "photo" }, { label: t("cancel"), value: null }], stack: true });
    if (!v) return;
    const files = [];
    try {
      for (let i = 0; i < Doc.pages.length; i++) {
        busy(true, t("imagesMaking"), { progress: i / Doc.pages.length });
        files.push(await pageFile(Doc.pages[i], i, v === "photo"));
      }
    } finally { busy(false); }
    await giveFiles(files, docName() + ".zip");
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
    if (!k || !Doc.pages.includes(p) || p.out !== out) { Store.savePage(p); return false; }
    p.rot = (p.rot + k) % 4;
    await renderPage(p);
    if (pagesView.paint) pagesView.paint();
    toast(t("autoTurned"), "", 2500);
    return true;
  }
  // now: also a dark page whose invert offer is still open (the PDF waits)
  function ocrStart(p, now) {
    const out = p.out, key = JSON.stringify(p.q);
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
      if (await turnCheck(p, out)) { // turned: the new picture is read on its own
        const r = await p.out.ocrP;
        out.ocr = p.out.ocr || r || { lines: [] };
        return;
      }
      p.textKey = key;
      p.textP = window.OCR.read(out, (f) => { out.progress = f; if (Ocr.paint) Ocr.paint(); })
        .then((r) => ({ w: out.w, h: out.h, dpi: out.dpi, ...r, rot: out.rot || 0, inv: !!p.inv }));
      const text = await p.textP;
      p.textP = null;
      if (p.textKey === key) p.text = text;
      out.ocr = text;
      if (p.out !== out && p.out && p.textKey === key && !p.out.ocr) p.out.ocr = text; // turned meanwhile
      if (Doc.pages.includes(p)) Store.savePage(p);
    })().catch(() => { out.ocrFailed = true; p.textP = null; }).finally(() => {
      Ocr.wait.delete(out);
      if (Ocr.paint) Ocr.paint();
    });
    if (Ocr.paint) Ocr.paint();
    return out.ocrP;
  }
  const ocrPending = (outs) => outs.filter((o) => o.ocrP && !o.ocr && !o.ocrFailed);

  // ------------------------------------------------------------ PDF, save, share
  const canShare = () => { try { return !!(navigator.canShare && navigator.canShare({ files: [new File(["%PDF-"], "a.pdf", { type: "application/pdf" })] })); } catch { return false; } };
  // the PDF of the document; with text recognition on it waits for the
  // pages still being read (with the progress, and a way out)
  async function makePdf() {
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
  function showPdf(blob, name) {
    const u = nativePdf() ? URL.createObjectURL(blob) : null;
    let stop = false;
    const close = () => { stop = true; layerClose(close); view.remove(); if (u) URL.revokeObjectURL(u); };
    const body = u ? h("iframe", { class: "pdfframe", src: u, title: name }) : h("div", { class: "pdfpages" }, h("p", { class: "pdfmsg", text: t("pdfOpening") }));
    const view = h("div", { class: "screen preview", role: "dialog", "aria-modal": "true", "aria-label": name },
      h("div", { class: "topbar" }, ibtn("back", t("back"), () => close()), h("span", { class: "title", text: name }),
        h("button", { class: "btn primary closebtn", type: "button", onclick: () => close() }, icon("close"), h("span", { text: t("close") }))),
      body);
    document.body.append(view);
    layerOpen(close);
    if (!u) drawPdf(blob, body, () => stop).catch(() => { body.replaceChildren(h("p", { class: "pdfmsg", text: t("pdfUnreadable") })); });
  }
  // pdf.js: the pages one under the other, each drawn when it comes into
  // view; a double tap zooms in (and out again)
  let pdfjs = null;
  async function drawPdf(blob, box, stopped) {
    if (!pdfjs) {
      pdfjs = await import(new URL("vendor/pdfjs/pdf.min.mjs", document.baseURI).href);
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.min.mjs", document.baseURI).href;
    }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, wasmUrl: new URL("vendor/pdfjs/wasm/", document.baseURI).href }).promise;
    if (stopped()) { doc.destroy(); return; }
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
      where = await Upload.upload(t, pdf, photos, (x) => busy(true, t("uploading"), { progress: x }));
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
    Doc.exported = true; Store.saveDoc(Doc);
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
    if (v === "keep") return;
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
  let saidLow = false;
  function pageNotes(p) {
    if (p.out && p.out.dpi < p.dpi && !saidLow) { saidLow = true; toast(t("lowRes", { dpi: p.out.dpi }), "", 5000); }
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

  // no page found: the whole photo (nothing is cut off; Crop can narrow it)
  const wholePhoto = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
  // ------------------------------------------------------------ the corner editor
  // src: the photo; old: a page whose corners change (else a new one).
  // The view starts at the page (zoomed in on it) and can be zoomed (two
  // fingers, the wheel), moved and turned; a corner moves by the finger's
  // way, not to its place, and a magnifier above the finger shows it.
  // Resolves { q, rot } (Use), "again"/"skip" (another photo) or null.
  async function editCorners(src, old, opt = {}) {
    let bm;
    try { bm = await bitmap(src); } catch { toast(t("noImage"), "err"); return opt.n > 1 ? "skip" : null; }
    const W = bm.width, H = bm.height;
    let found = old ? null : Scan().detect(bm, W, H);
    let q = (old ? old.q : found || wholePhoto(W, H)).map((p) => p.slice());
    let rot = old ? old.rot : 0;
    return new Promise((resolve) => {
      const pic = h("canvas", { class: "edpic" });
      const svg = h("svg", { class: "edlines", "aria-hidden": "true" });
      const handles = [0, 1, 2, 3].map((i) => h("div", { class: "edh", "data-i": i, role: "slider", tabindex: "0", "aria-label": t("corner", { n: i + 1 }) }, h("i")));
      const lens = h("canvas", { class: "edlens", width: 300, height: 300, hidden: true });
      const stage = h("div", { class: "edstage" }, pic, svg, ...handles, lens);
      const hint = h("span", { class: "edhint" });
      const sayHint = (k) => { hint.textContent = (opt.n > 1 ? t("photoOf", { i: opt.i + 1, c: opt.n }) + " · " : "") + t(k); };
      sayHint(old ? "cornersHint" : found ? "pageFound" : "pageNotFound");
      // the view: photo point p shows at mid + s·R(rot)·(p − c)
      const V = { s: 1, c: [W / 2, H / 2], fit: 1, sw: 0, sh: 0 };
      // quarter turns clockwise, as Scan.render turns the page
      const R = () => [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]][((rot % 4) + 4) % 4];
      const toScreen = ([x, y]) => { const [a, b, c, d] = R(), dx = x - V.c[0], dy = y - V.c[1]; return [V.sw / 2 + V.s * (a * dx + b * dy), V.sh / 2 + V.s * (c * dx + d * dy)]; };
      const toPhotoDeltaS = ([dx, dy], s) => { const [a, b, c, d] = R(); return [(a * dx + c * dy) / s, (b * dx + d * dy) / s]; }; // R⁻¹ = Rᵀ
      const toPhotoDelta = (dx, dy) => toPhotoDeltaS([dx, dy], V.s);
      function home(onPage) {
        const turned = rot % 2 !== 0, pw = turned ? H : W, ph = turned ? W : H, M = 28; // room round the photo for the corners
        V.fit = Math.min((V.sw - 2 * M) / pw, (V.sh - 2 * M) / ph);
        if (!onPage) { V.s = V.fit; V.c = [W / 2, H / 2]; return; }
        const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
        const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
        const rw = (turned ? bh : bw) * 1.18, rh = (turned ? bw : bh) * 1.18;
        V.s = Math.max(V.fit, Math.min(V.sw / rw, V.sh / rh, V.fit * 6));
        V.c = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
        clampView();
      }
      function clampView() {
        V.s = Math.max(V.fit * 0.9, Math.min(V.fit * 10, V.s));
        const m = 0.5 / V.s;
        V.c = [Math.max(-V.sw * m + W * 0.1, Math.min(W * 0.9 + V.sw * m, V.c[0])), Math.max(-V.sh * m + H * 0.1, Math.min(H * 0.9 + V.sh * m, V.c[1]))];
      }
      const dpr = Math.min(2, devicePixelRatio || 1);
      const NS = "http://www.w3.org/2000/svg";
      const shade = document.createElementNS(NS, "path"), edge = document.createElementNS(NS, "path");
      shade.setAttribute("class", "shade"); shade.setAttribute("fill-rule", "evenodd"); edge.setAttribute("class", "edge");
      svg.append(shade, edge);
      function draw() {
        const g = pic.getContext("2d"), [a, b, c, d] = R();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.fillStyle = "#000"; g.fillRect(0, 0, pic.width, pic.height);
        g.imageSmoothingQuality = "high";
        const k = V.s * dpr;
        g.setTransform(k * a, k * c, k * b, k * d, (V.sw / 2) * dpr, (V.sh / 2) * dpr);
        g.translate(-V.c[0], -V.c[1]);
        g.drawImage(bm, 0, 0);
        const pts = q.map(toScreen), photo = [[0, 0], [W, 0], [W, H], [0, H]].map(toScreen);
        const path = (ps) => "M" + ps.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L") + "Z";
        svg.setAttribute("viewBox", "0 0 " + V.sw + " " + V.sh);
        shade.setAttribute("d", path(photo) + path(pts));
        edge.setAttribute("d", path(pts));
        handles.forEach((el, i) => { el.style.left = pts[i][0] + "px"; el.style.top = pts[i][1] + "px"; });
      }
      function layout(again) {
        const r = stage.getBoundingClientRect();
        V.sw = r.width; V.sh = r.height;
        pic.width = Math.round(r.width * dpr); pic.height = Math.round(r.height * dpr);
        if (!again) home(true); else { const s = V.s / V.fit; home(false); V.s = V.fit * s; clampView(); }
        draw();
      }
      // the magnifier: the photo around the corner, a cross on it
      const showLens = (i, cx, cy) => {
        const g = lens.getContext("2d"), SZ = 300, z = Math.max(1.5, V.s * 6), [a, b, c, d] = R();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.fillStyle = "#000"; g.fillRect(0, 0, SZ, SZ);
        g.setTransform(z * a, z * c, z * b, z * d, SZ / 2, SZ / 2);
        g.translate(-q[i][0], -q[i][1]);
        g.drawImage(bm, 0, 0);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.strokeStyle = "#ffd60a"; g.lineWidth = 2;
        g.beginPath(); g.moveTo(SZ / 2, SZ / 2 - 22); g.lineTo(SZ / 2, SZ / 2 + 22); g.moveTo(SZ / 2 - 22, SZ / 2); g.lineTo(SZ / 2 + 22, SZ / 2); g.stroke();
        const sr = stage.getBoundingClientRect(), size = 150;
        let ly = cy - sr.top - size - 70;
        if (ly < 4) ly = cy - sr.top + 70;
        const lx = Math.max(8, Math.min(sr.width - size - 8, cx - sr.left - size / 2));
        lens.style.left = lx + "px"; lens.style.top = ly + "px";
        lens.hidden = false;
      };
      // fingers: on a corner it moves the corner; elsewhere one finger moves
      // the view, two zoom it; a double tap goes back to the page
      const pts = new Map();
      let drag = null, pinch = null, pan = null, lastTap = 0;
      stage.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        try { stage.setPointerCapture(ev.pointerId); } catch { /* */ }
        const hd = ev.target.closest(".edh");
        if (hd && !drag && !pinch) {
          const i = +hd.dataset.i;
          drag = { i, id: ev.pointerId, x: ev.clientX, y: ev.clientY, q: q[i].slice(), el: hd };
          hd.classList.add("on");
          showLens(i, ev.clientX, ev.clientY);
          return;
        }
        pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
        if (pts.size === 2) {
          const [a, b] = [...pts.values()];
          if (drag) { drag.el.classList.remove("on"); q[drag.i] = drag.q; drag = null; lens.hidden = true; }
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s: V.s, c: V.c.slice(), mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
          pan = null;
        } else if (pts.size === 1 && !drag) pan = { x: ev.clientX, y: ev.clientY, c: V.c.slice(), moved: false };
      });
      stage.addEventListener("pointermove", (ev) => {
        if (drag && ev.pointerId === drag.id) {
          const [dx, dy] = toPhotoDelta(ev.clientX - drag.x, ev.clientY - drag.y);
          q[drag.i] = [Math.max(0, Math.min(W, drag.q[0] + dx)), Math.max(0, Math.min(H, drag.q[1] + dy))];
          draw();
          showLens(drag.i, ev.clientX, ev.clientY);
          return;
        }
        if (!pts.has(ev.pointerId)) return;
        pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
        if (pinch && pts.size >= 2) {
          const [a, b] = [...pts.values()], r = stage.getBoundingClientRect();
          V.s = Math.max(V.fit * 0.9, Math.min(V.fit * 10, pinch.s * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d));
          const m0 = [pinch.mx - r.left - V.sw / 2, pinch.my - r.top - V.sh / 2], m1 = [(a[0] + b[0]) / 2 - r.left - V.sw / 2, (a[1] + b[1]) / 2 - r.top - V.sh / 2];
          const at0 = toPhotoDeltaS(m0, pinch.s), at1 = toPhotoDeltaS(m1, V.s);
          V.c = [pinch.c[0] + at0[0] - at1[0], pinch.c[1] + at0[1] - at1[1]];
          clampView(); draw();
        } else if (pan) {
          const dx = ev.clientX - pan.x, dy = ev.clientY - pan.y;
          if (!pan.moved && Math.hypot(dx, dy) < 6) return;
          pan.moved = true;
          const [px, py] = toPhotoDelta(dx, dy);
          V.c = [pan.c[0] - px, pan.c[1] - py];
          clampView(); draw();
        }
      });
      const up = (ev) => {
        if (drag && ev.pointerId === drag.id) { drag.el.classList.remove("on"); drag = null; lens.hidden = true; return; }
        if (!pts.has(ev.pointerId)) return;
        pts.delete(ev.pointerId);
        if (pinch) { if (pts.size < 2) pinch = null; pan = null; return; }
        if (pan && !pan.moved && ev.type === "pointerup") {
          const now = Date.now();
          if (now - lastTap < 320) { lastTap = 0; home(true); draw(); } else lastTap = now;
        }
        pan = null;
      };
      stage.addEventListener("pointerup", up);
      stage.addEventListener("pointercancel", up);
      stage.addEventListener("wheel", (ev) => {
        ev.preventDefault();
        const r = stage.getBoundingClientRect(), m = [ev.clientX - r.left - V.sw / 2, ev.clientY - r.top - V.sh / 2];
        const before = toPhotoDeltaS(m, V.s);
        V.s = Math.max(V.fit * 0.9, Math.min(V.fit * 10, V.s * Math.exp(-ev.deltaY * 0.0015)));
        const after = toPhotoDeltaS(m, V.s);
        V.c = [V.c[0] + before[0] - after[0], V.c[1] + before[1] - after[1]];
        clampView(); draw();
      }, { passive: false });
      // the keyboard: arrows move the focused corner (Shift: farther)
      stage.addEventListener("keydown", (ev) => {
        const hd = ev.target.closest(".edh");
        const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
        if (!hd || !k) return;
        ev.preventDefault();
        const i = +hd.dataset.i, [dx, dy] = toPhotoDelta(k[0] * (ev.shiftKey ? 20 : 2), k[1] * (ev.shiftKey ? 20 : 2));
        q[i] = [Math.max(0, Math.min(W, q[i][0] + dx)), Math.max(0, Math.min(H, q[i][1] + dy))];
        draw();
      });
      const turn = (dir) => { rot = (rot + dir + 4) % 4; home(true); draw(); };
      const tbtn = (ic, label, fn) => h("button", { class: "tbtn", type: "button", onclick: fn }, icon(ic), h("span", { text: label }));
      const autoBtn = tbtn("pageFind", t("findPage"), () => {
        found = Scan().detect(bm, W, H);
        q = (found || wholePhoto(W, H)).map((p) => p.slice());
        sayHint(found ? "pageFound" : "pageNotFound");
        home(true); draw();
      });
      const wholeBtn = tbtn("fullscreen", t("wholePhoto"), () => { q = [[0, 0], [W, 0], [W, H], [0, H]]; sayHint("cornersHint"); home(false); draw(); });
      const againBtn = old ? null : opt.from === "camera" ? tbtn("camera", t("retake"), () => finish("again"))
        : opt.n > 1 ? tbtn("forward", t("skipPhoto"), () => finish("skip")) : tbtn("picture", t("otherPhoto"), () => { finish(null); pickInput.click(); });
      // new pages: from now on take the found edges without this screen
      const autoBox = old ? null : h("input", { type: "checkbox" });
      const finish = (v) => {
        removeEventListener("resize", onResize);
        layerClose(onBack);
        view.remove();
        if (bm.close) bm.close();
        resolve(v);
      };
      const onBack = () => finish(null);
      const onResize = () => layout(true);
      const view = h("div", { class: "screen dark editor", role: "dialog", "aria-modal": "true", "aria-label": t("cornersHint") },
        h("div", { class: "topbar" }, ibtn("close", t(old ? "cancel" : "discardPhoto"), () => finish(null)), hint,
          ibtn("rotateLeft", t("rotateLeft"), () => turn(-1)), ibtn("rotateRight", t("rotateRight"), () => turn(1))),
        stage,
        h("div", { class: "bottom" },
          h("div", { class: "tools3" }, againBtn, autoBtn, wholeBtn),
          autoBox ? h("label", { class: "edauto" }, autoBox, h("span", { text: t("autoEdges") })) : null,
          h("button", { class: "btn primary big", type: "button", onclick: async () => {
            const v = { q: Scan().order(q), rot };
            if (autoBox && autoBox.checked) { S.review = false; Store.set("review", false); toast(t("autoEdgesSet"), "", 4000); }
            // from the camera: one more page or done, asked over the page
            if (opt.ask) { const a = await opt.ask(); if (!a) return; v.done = a === "done"; }
            finish(v);
          } }, icon("check"), h("span", { text: t("use") }))));
      // the keyboard: Enter takes the page, R / Shift+R turn
      onBack.keys = (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        if (ev.key === "Enter" && !ev.target.closest("button, label")) { ev.preventDefault(); view.querySelector(".bottom .btn.primary").click(); }
        else if (ev.key === "r" || ev.key === "R") { ev.preventDefault(); turn(ev.shiftKey ? -1 : 1); }
      };
      document.body.append(view);
      layerOpen(onBack);
      addEventListener("resize", onResize);
      requestAnimationFrame(() => layout(false));
    });
  }

  // ------------------------------------------------------------ the camera
  // The back camera, full screen: a guide for the page, tap to focus, the
  // torch where there is one; the shutter focuses (where tapped in the last
  // 10 s, else the middle), takes the photo (full sensor size where the
  // browser can) and opens the corner editor. Left: photos from the phone;
  // right: the pages so far ("Done"). Without camera access: the phone's
  // camera app (<input capture>).
  const Cam = { view: null };
  async function camera() {
    if (Cam.view) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camInput.click(); return; }
    // the first time: why the camera is asked for (before the browser asks)
    let granted = false;
    try { granted = (await navigator.permissions.query({ name: "camera" })).state === "granted"; } catch { /* not offered */ }
    if (!granted && !Store.get("camExplained", false)) {
      const ok = await modal({ title: t("camAskTitle"), body: h("div", { class: "explain" }, h("div", { class: "explainic", html: ICONS.shieldCheck }), h("p", { text: t("camAskText") })),
        buttons: [{ label: t("camAskGo"), kind: "primary", value: true, icon: "camera" }, { label: t("cancel"), value: false }] });
      if (!ok) return;
      Store.set("camExplained", true);
    }
    const C = { stream: null, track: null, ic: null, caps: {}, pcaps: null, busy: false, torch: false, focus: null, seq: 0, mode: Store.get("torch", "auto"), dark: false };
    const video = h("video", { class: "camvideo", autoplay: true, muted: true, playsinline: true });
    const ring = h("span", { class: "camring", hidden: true });
    const blink = h("span", { class: "camblink" });
    const msg = h("div", { class: "cammsg", hidden: true });
    const guide = h("div", { class: "camguide", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"));
    const finder = h("div", { class: "camfinder" }, video, guide, ring, blink, msg);
    // torch: auto (on when the picture is too dark), on, off
    const torchBtn = ibtn("flashOff", t("torch"), () => {
      C.mode = { auto: "on", on: "off", off: "auto" }[C.mode] || "auto";
      C.glare = C.autoLit = false;
      Store.set("torch", C.mode);
      setTorch(C.mode === "on" || (C.mode === "auto" && C.dark));
    }, "torchbtn");
    torchBtn.hidden = true;
    const camHint = h("span", { class: "edhint", text: t("camHint") });
    const shutter = h("button", { class: "shutter", type: "button", "aria-label": t("takePage"), onclick: () => snap() }, h("span"));
    // photos instead: the camera rests (no torch) while the picker is open
    const galBtn = h("button", { class: "camside", type: "button", "aria-label": t("pickPhotos"), title: t("pickPhotos"), onclick: () => { pause(); pickInput.addEventListener("cancel", resume, { once: true }); pickInput.click(); } }, icon("picture"), h("small", { text: t("photos") }));
    // auto shutter: on, the page is taken once found, filling the frame, still and sharp
    const autoBtn = h("button", { class: "camside camauto", type: "button", onclick: () => { S.autoShot = !S.autoShot; Store.set("autoShot", S.autoShot); autoLook(); } }, icon("auto"), h("small", { text: t("autoShort") }));
    const autoLook = () => {
      autoBtn.classList.toggle("on", S.autoShot);
      autoBtn.setAttribute("aria-pressed", String(S.autoShot));
      autoBtn.title = t(S.autoShot ? "autoOn" : "autoOff");
      if (!S.autoShot) { quad.classList.add("off"); shutter.style.removeProperty("--auto"); tip.hidden = true; }
    };
    const tip = h("div", { class: "camtip", role: "status", hidden: true });
    const quad = h("svg", { class: "camquad off", "aria-hidden": "true" }), quadPoly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    quad.append(quadPoly);
    const doneBtn = h("button", { class: "camdone", type: "button", onclick: () => { close(); pages(); } });
    const view = h("div", { class: "screen dark camera", role: "dialog", "aria-modal": "true", "aria-label": t("takePage") },
      h("div", { class: "topbar" }, ibtn("close", t("close"), () => close()), camHint, torchBtn),
      finder,
      h("div", { class: "cambar" }, h("div", { class: "camleft" }, galBtn), shutter, h("div", { class: "camright" }, autoBtn, doneBtn)));
    finder.insertBefore(quad, ring);
    finder.append(tip);
    function paint() {
      const n = Doc.pages.length, last = Doc.pages[n - 1];
      doneBtn.replaceChildren(...(n ? [h("span", { class: "camthumb" }, h("img", { src: last.thumb, alt: "" }), h("b", { text: String(n) })), h("small", { text: t("done") })] : []));
      doneBtn.classList.toggle("none", !n);
      doneBtn.setAttribute("aria-label", n ? t("donePages", { n }) : "");
      doneBtn.tabIndex = n ? 0 : -1;
    }
    async function start() {
      const seq = ++C.seq;
      stop();
      msg.hidden = true;
      try {
        const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 4096 }, height: { ideal: 4096 } } });
        if (seq !== C.seq || !Cam.view) { st.getTracks().forEach((x) => x.stop()); return; }
        C.stream = st;
      } catch (e) { return noCam(e); }
      C.track = C.stream.getVideoTracks()[0];
      video.srcObject = C.stream;
      C.caps = (C.track.getCapabilities && C.track.getCapabilities()) || {};
      C.ic = window.ImageCapture ? new ImageCapture(C.track) : null;
      C.pcaps = null;
      if (C.ic) try { C.pcaps = await C.ic.getPhotoCapabilities(); } catch { C.ic = null; }
      torchBtn.hidden = !C.caps.torch;
      torchLook();
      if (C.mode === "on") setTorch(true);
      try { await C.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch { /* not offered */ }
      clearInterval(C.meter);
      C.meter = setInterval(meter, 700);
      lookLoop();
    }
    // auto shutter: the live picture is searched for the page about seven
    // times a second. The hint says what is missing (closer, further away,
    // straight above, still); once the page fills the frame and keeps still,
    // the camera focuses on its middle and the photo is taken at the
    // sharpest moment (well under a second). The next one only after the
    // page was moved or taken away, or the next page was asked for
    const sharpC = h("canvas", { width: 160, height: 160 });
    const QS = { last: null, still: 0, armed: true, shot: null, focusAt: 0, sharp: [], hint: "" };
    function sharpness(q, vw, vh) {
      const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
      const x0 = Math.max(0, Math.min(...xs)), y0 = Math.max(0, Math.min(...ys)), bw = Math.min(vw, Math.max(...xs)) - x0, bh = Math.min(vh, Math.max(...ys)) - y0;
      if (bw < 8 || bh < 8) return 0;
      const g = sharpC.getContext("2d", { willReadFrequently: true });
      g.drawImage(video, x0 + bw * 0.2, y0 + bh * 0.2, bw * 0.6, bh * 0.6, 0, 0, 160, 160);
      const d = g.getImageData(0, 0, 160, 160).data, Y = new Float32Array(160 * 160);
      for (let i = 0; i < Y.length; i++) Y[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      let s = 0, s2 = 0, n = 0;
      for (let y = 1; y < 159; y++) for (let x = 1; x < 159; x++) {
        const i = y * 160 + x, l = 4 * Y[i] - Y[i - 1] - Y[i + 1] - Y[i - 160] - Y[i + 160];
        s += l; s2 += l * l; n++;
      }
      return s2 / n - (s / n) * (s / n); // the variance of the Laplacian
    }
    const polyArea = (q) => Math.abs(q.reduce((a, p, i) => { const n = q[(i + 1) % 4]; return a + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const moved = (a, b, vw, vh) => Math.max(...a.map((p, i) => dist(p, b[i]))) / Math.hypot(vw, vh);
    // the instruction, large on the picture
    // (a new one only once it was seen twice in a row: no flicker)
    const say = (k) => {
      const again = k === QS.want;
      QS.want = k;
      if (k && QS.hint && k !== QS.hint && !again && k !== "autoFocus" && k !== "autoHold") return;
      QS.hint = k;
      tip.hidden = !k;
      if (!k) return;
      tip.textContent = t(k);
      tip.classList.toggle("ok", k === "autoHold" || k === "autoFocus");
    };
    const unarm = () => { quad.classList.add("off"); shutter.style.removeProperty("--auto"); };
    function lookLoop() {
      clearTimeout(C.lookT);
      if (!Cam.view || !C.track) return;
      const t0 = performance.now();
      try { look(); } catch { /* the next one */ }
      C.lookT = setTimeout(lookLoop, Math.max(60, 140 - (performance.now() - t0)));
    }
    function look() {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!S.autoShot || C.busy || C.paused || !C.track || !vw) { unarm(); if (!S.autoShot && QS.hint) say(""); return; }
      let q = null;
      try { q = Scan().detect(video, vw, vh, { size: 280 }); } catch { q = null; }
      if (!q) { unarm(); Object.assign(QS, { last: null, still: 0, armed: true, focusAt: 0, sharp: [] }); say("autoFind"); return; }
      q = Scan().order(q);
      // on the screen (the video covers the finder)
      const fr = finder.getBoundingClientRect(), k = Math.max(fr.width / vw, fr.height / vh), ox = (fr.width - vw * k) / 2, oy = (fr.height - vh * k) / 2;
      const pts = q.map(([x, y]) => [ox + x * k, oy + y * k]);
      const gr = guide.getBoundingClientRect(), fill = polyArea(pts) / Math.max(1, gr.width * gr.height);
      const m = 6, cut = pts.some(([x, y]) => x < m || y < m || x > fr.width - m || y > fr.height - m);
      // seen at an angle: opposite sides of clearly different length
      const tilt = Math.max(dist(q[0], q[1]) / dist(q[3], q[2]), dist(q[3], q[2]) / dist(q[0], q[1]), dist(q[0], q[3]) / dist(q[1], q[2]), dist(q[1], q[2]) / dist(q[0], q[3]));
      // turned in the picture: the angle of the top and bottom edge to the
      // nearest axis (a page held sideways counts as straight)
      const ang = (a, b) => { const d = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) % 90; return Math.min(d, 90 - d); };
      const turn = (ang(q[0], q[1]) + ang(q[3], q[2])) / 2;
      if (QS.shot && moved(q, QS.shot, vw, vh) > 0.12) QS.armed = true;
      const still = QS.last && moved(q, QS.last, vw, vh) < 0.02;
      QS.still = still ? QS.still + 1 : 0;
      QS.last = q;
      quad.setAttribute("viewBox", "0 0 " + fr.width + " " + fr.height);
      quadPoly.setAttribute("points", pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" "));
      quad.classList.remove("off");
      const hint = !QS.armed || performance.now() < (QS.rest || 0) ? "autoNext" : cut ? "autoFar" : turn > 10 ? "autoTurn" : tilt > 1.3 ? "autoTilt" : fill < 0.45 ? "autoNear" : QS.still < 2 ? "autoHold" : "autoFocus";
      const good = hint === "autoHold" || hint === "autoFocus";
      quad.classList.toggle("ok", good);
      say(hint);
      if (!good) {
        // focused on a page that went away: back to following the picture
        if (QS.focusAt) C.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
        QS.focusAt = 0; QS.sharp = []; shutter.style.setProperty("--auto", "0"); return;
      }
      // still: focus on the page once, then wait for the sharpest picture
      const now = performance.now();
      if (hint === "autoFocus" && !QS.focusAt) {
        QS.focusAt = now; QS.sharp = [];
        const c = [(pts[0][0] + pts[2][0]) / 2 / fr.width, (pts[0][1] + pts[2][1]) / 2 / fr.height];
        const fm = C.caps.focusMode || [];
        if (fm.includes("single-shot")) C.track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x: c[0], y: c[1] }], focusMode: "single-shot" }] }).catch(() => {});
        else QS.focusAt = now - 300; // focuses by itself: judge the sharpness at once
      }
      const since = QS.focusAt ? now - QS.focusAt : 0, sh = QS.focusAt ? sharpness(q, vw, vh) : 0;
      if (QS.focusAt) QS.sharp.push(sh);
      shutter.style.setProperty("--auto", String(QS.focusAt ? Math.min(1, 0.35 + since / 900) : Math.min(1, QS.still / 2) * 0.35));
      if (!QS.focusAt || since < 280) return;
      // sharp: as sharp as the best since focusing and no longer getting sharper (or time is up)
      const best = Math.max(...QS.sharp), n = QS.sharp.length;
      const settled = n >= 2 && sh >= 0.9 * best && QS.sharp[n - 1] <= QS.sharp[n - 2] * 1.04;
      if ((settled && sh > 20) || since > 1100) {
        QS.armed = false; QS.shot = q; QS.still = 0; QS.focusAt = 0;
        shutter.style.setProperty("--auto", "1");
        snap(true);
      }
    }
    // after a shot the camera rests: torch off, the picture still (no
    // flicker, no light while the page is made); on again for the next one
    function pause() {
      C.paused = true;
      quad.classList.add("off");
      if (C.torch) setTorch(false);
      if (C.track) C.track.enabled = false;
      view.classList.add("paused");
    }
    function resume() {
      if (!Cam.view) return;
      C.paused = false;
      view.classList.remove("paused");
      if (C.track) { C.track.enabled = true; video.play().catch(() => {}); }
      if (C.mode === "on") setTorch(true);
    }
    // how bright the picture is (a tiny copy of the live picture): too dark
    // switches the torch on in auto mode, or shows a hint without a torch
    const probe = h("canvas", { width: 32, height: 32 });
    function meter() {
      if (!C.track || !video.videoWidth || C.busy || C.paused) return;
      const g = probe.getContext("2d", { willReadFrequently: true });
      g.drawImage(video, 0, 0, 32, 32);
      const d = g.getImageData(0, 0, 32, 32).data;
      let sum = 0, hot = 0;
      for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; sum += y; if (y > 245) hot++; }
      const n = d.length / 4, mean = sum / n;
      if (!C.torch) C.dark = mean < 55; // with the torch on the picture is brighter: keep it on
      if (C.mode === "auto" && C.caps.torch) {
        // a light that glares (bright spots on glossy paper) makes the page
        // worse: off, and not on again by itself while the camera is open
        if (C.torch && C.autoLit && hot / n > 0.03) { C.glare = true; setTorch(false); }
        else if (C.dark && !C.torch && !C.glare) { setTorch(true); C.autoLit = true; }
      }
      camHint.classList.toggle("warn", C.dark && !C.torch);
      camHint.textContent = C.dark && !C.torch ? t("tooDark") : t("camHint");
    }
    function stop() {
      clearInterval(C.meter); clearTimeout(C.lookT);
      if (C.stream) for (const tr of C.stream.getTracks()) tr.stop();
      C.stream = C.track = C.ic = null;
      C.torch = false;
    }
    function noCam(e) {
      msg.hidden = false;
      msg.replaceChildren(h("div", { class: "explainic", html: ICONS.camera }), h("p", { text: t(e && e.name === "NotAllowedError" ? "camDenied" : "camNone") }),
        h("button", { class: "btn primary", type: "button", onclick: () => camInput.click() }, icon("camera"), h("span", { text: t("camApp") })),
        h("button", { class: "btn ghost", type: "button", onclick: () => pickInput.click() }, icon("picture"), h("span", { text: t("pickPhotos") })));
    }
    async function setTorch(on) {
      if (C.track && C.caps.torch) try { await C.track.applyConstraints({ advanced: [{ torch: on }] }); C.torch = on; } catch { C.torch = false; }
      torchLook();
    }
    function torchLook() {
      setHTML(torchBtn, ICONS[C.mode === "off" ? "flashOff" : "flash"]);
      torchBtn.dataset.mode = C.mode;
      torchBtn.classList.toggle("lit", C.torch);
      const label = t(C.mode === "auto" ? "torchAuto" : C.mode === "on" ? "torchOn" : "torchOff");
      torchBtn.title = label; torchBtn.setAttribute("aria-label", label);
    }
    // a tap: focus there
    finder.addEventListener("pointerup", async (ev) => {
      if (!C.track || !msg.hidden) return;
      const r = finder.getBoundingClientRect();
      ring.style.left = ev.clientX - r.left + "px"; ring.style.top = ev.clientY - r.top + "px";
      ring.hidden = false; ring.classList.remove("go"); void ring.offsetWidth; ring.classList.add("go");
      clearTimeout(C.ringT); C.ringT = setTimeout(() => { ring.hidden = true; }, 1200);
      C.focus = { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height, at: Date.now() };
      try { await C.track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x: C.focus.x, y: C.focus.y }], focusMode: "single-shot", exposureMode: "single-shot" }] }); } catch { /* not offered */ }
    });
    // auto: taken by the auto shutter, which focused already
    async function snap(auto) {
      if (!C.track || C.busy) return;
      C.busy = true;
      shutter.disabled = true;
      try {
        const f = C.focus && Date.now() - C.focus.at < 10000 ? C.focus : { x: 0.5, y: 0.5 };
        if (auto !== true) try {
          await C.track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x: f.x, y: f.y }], focusMode: "single-shot" }] });
          await new Promise((r) => setTimeout(r, 350));
        } catch { /* the camera focuses itself */ }
        blink.classList.remove("go"); void blink.offsetWidth; blink.classList.add("go");
        if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* */ }
        let blob = null;
        if (C.ic) {
          try {
            const o = {};
            if (C.pcaps && C.pcaps.imageWidth && C.pcaps.imageWidth.max) o.imageWidth = C.pcaps.imageWidth.max;
            // the flash: as the torch setting says (not while the torch is on)
            const fl = (C.pcaps && C.pcaps.fillLightMode) || [];
            // a flash on paper mostly glares: only when chosen
            const want = C.mode === "on" && !C.torch ? "flash" : "off";
            if (fl.includes(want)) o.fillLightMode = want;
            blob = await upright(await C.ic.takePhoto(o));
          } catch { blob = null; }
        }
        if (!blob) blob = await frame();
        if (!blob) return;
        pause(); // the light is off after every shot
        const o = { from: "camera", ask: () => askMore(Doc.pages.length + 1) };
        const r = await addPage(blob, o);
        if (r === true) {
          paint();
          // asked in the editor already; else (edges taken as found) here
          if ("done" in o ? o.done : (await askMore(Doc.pages.length, Doc.pages[Doc.pages.length - 1].thumb)) === "done") { close(); pages(); }
        }
      } finally {
        C.busy = false; shutter.disabled = false;
        // the next page: everything from the start (it may look like the
        // last), after a moment to lay it down
        Object.assign(QS, { last: null, still: 0, armed: true, shot: null, focusAt: 0, sharp: [], rest: performance.now() + 1500 });
        resume();
        if (C.track) try { await C.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch { /* */ }
      }
    }
    // after each page: one more, or done (the clear way out of the camera)
    async function askMore(n, thumb) {
      const body = h("div", { class: "morebox" }, thumb ? h("img", { src: thumb, alt: "" }) : null,
        h("p", { class: "muted", text: t("moreQ") }));
      const v = await modal({ title: t("pageAdded", { n }), body, buttons: [
        { label: t("donePages", { n }), kind: "primary", value: "done", icon: "check" },
        { label: t("morePage"), kind: "tonal", value: "more", icon: "camera" }] });
      return v;
    }
    // the live picture as a photo (no ImageCapture)
    function frame() {
      const w = video.videoWidth, hh = video.videoHeight;
      if (!w || !hh) return Promise.resolve(null);
      const c = h("canvas", { width: w, height: hh });
      c.getContext("2d").drawImage(video, 0, 0, w, hh);
      return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.95));
    }
    // takePhoto gives the sensor's picture: when it lies the other way than
    // the live picture (phone upright, sensor sideways), it is turned
    async function upright(blob) {
      if (!blob) return null;
      let bm;
      try { bm = await createImageBitmap(blob); } catch { return blob; }
      const turn = (video.videoHeight > video.videoWidth) !== (bm.height > bm.width) && !!video.videoWidth;
      if (!turn && blob.type === "image/jpeg") { bm.close(); return blob; }
      const c = h("canvas", { width: turn ? bm.height : bm.width, height: turn ? bm.width : bm.height });
      const g = c.getContext("2d");
      if (turn) { g.translate(c.width, 0); g.rotate(Math.PI / 2); }
      g.drawImage(bm, 0, 0);
      bm.close();
      return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.95));
    }
    const onVis = () => { if (document.hidden) stop(); else if (Cam.view && !C.stream) start(); };
    // held sideways, as in a phone's camera app: the screen stays upright
    // (full screen and locked where the browser allows it) and only the
    // buttons turn. Where it cannot be locked (iOS) the turned window gets
    // its own landscape layout (app.css)
    const fs = { entered: false, locked: false };
    const lock = async () => {
      if (fs.locked || !screen.orientation || !screen.orientation.lock) return;
      try { await screen.orientation.lock("portrait-primary"); fs.locked = true; } catch { /* not offered (yet) */ }
    };
    async function goFull() {
      if (!Cam.view || !matchMedia("(pointer: coarse)").matches) return;
      await lock(); // the installed app; a browser tab only in full screen, whose note would get in the way
    }
    const fsTap = () => { if (!document.fullscreenElement && !fs.locked) goFull(); };
    const onFs = () => { if (!document.fullscreenElement) { fs.locked = false; fs.entered = false; lock(); } };
    const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    let rot = 0, rotRaf = 0;
    const onMotion = (ev) => {
      const g = ev.accelerationIncludingGravity;
      if (!g || g.x == null || rotRaf) return;
      rotRaf = requestAnimationFrame(() => {
        rotRaf = 0;
        const x = iOS ? -g.x : g.x, y = iOS ? -g.y : g.y;
        let r = rot;
        if (innerHeight < innerWidth) r = 0; // a turned window has turned itself
        else if (Math.abs(x) > 6.5 && Math.abs(y) < 5.5) r = x > 0 ? 90 : -90;
        else if (y > 6.5) r = 0;
        if (r !== rot) { rot = r; view.dataset.rot = String(r); }
      });
    };
    view.dataset.rot = "0";
    view.addEventListener("pointerdown", fsTap);
    document.addEventListener("fullscreenchange", onFs);
    addEventListener("devicemotion", onMotion);
    function close() {
      if (!Cam.view) return;
      Cam.view = null;
      removeEventListener("devicemotion", onMotion);
      document.removeEventListener("fullscreenchange", onFs);
      if (fs.locked) try { screen.orientation.unlock(); } catch { /* */ }
      if (fs.entered && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      document.removeEventListener("visibilitychange", onVis);
      C.seq++;
      stop();
      layerClose(close);
      view.remove();
      paintHome();
    }
    Cam.view = view;
    Cam.paint = paint;
    Cam.close = close;
    autoLook();
    // the keyboard: Space or Enter takes the photo
    close.keys = (ev) => { if ((ev.key === " " || ev.key === "Enter") && !ev.target.closest("button:not(.shutter)")) { ev.preventDefault(); shutter.click(); } };
    document.body.append(view);
    layerOpen(close);
    document.addEventListener("visibilitychange", onVis);
    paint();
    start();
    goFull();
  }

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
    const big = h("img", { class: "pgbig", alt: "", draggable: "false" });
    const counter = h("span", { class: "pgcount" });
    const strip = h("div", { class: "strip" });
    const sortHint = h("small", { class: "sorthint", text: t(matchMedia("(pointer: fine)").matches ? "sortHintMouse" : "sortHint"), hidden: true });
    const titleBtn = h("button", { class: "titlebtn", type: "button", onclick: rename }, h("span"), icon("edit"));
    const look = h("div", { class: "seg", role: "radiogroup", "aria-label": t("look") },
      ...LOOKS.map(([m, k]) => h("button", { type: "button", role: "radio", "data-m": m, text: t(k), onclick: () => setLook(m) })));
    const cur = () => Doc.pages[Doc.cur];
    async function again(p, text = "pageWorking") {
      busy(true, t(text));
      try { await renderPage(p); } catch (e) { toast(t("pageFailed") + " " + (e.message || ""), "err"); }
      busy(false);
      paint();
    }
    function setLook(m) { const p = cur(); if (p && p.mode !== m) { p.mode = m; again(p, "pageLook"); } }
    // the sheet turns at once; the page is made again behind it (no wait)
    let spin = 0, spinTok = 0;
    // from: where the page stands now (degrees, turned by two fingers)
    async function turn(dir, from = 0) {
      const p = cur();
      if (!p) return;
      p.autoRot = true;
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
    async function delPage() {
      const p = cur();
      if (!p) return;
      const at = Doc.cur, name = Doc.name, auto = Doc.auto, last = Doc.pages.length === 1;
      Doc.pages.splice(at, 1);
      Doc.cur = Math.max(0, Math.min(Doc.cur, Doc.pages.length - 1));
      const back = () => {
        if (last) { Doc.name = name; Doc.auto = auto; urls(p); Store.savePage(p); }
        Doc.pages.splice(Math.min(at, Doc.pages.length), 0, p);
        Doc.cur = Doc.pages.indexOf(p);
        saveDoc();
        if (last) { if (Doc.pages.length === 1) { paintHome(); pages(); } } else paint();
      };
      if (last) { clearDoc(); close(); toast(t("docDeleted"), "", 5000, back); return; }
      saveDoc();
      toast(t("pageDeleted"), "", 5000, back);
      paint();
    }
    async function corners() {
      const p = cur();
      if (!p) return;
      const r = await editCorners(p.src, p);
      if (!r || typeof r !== "object") return;
      p.q = r.q; p.rot = r.rot;
      await again(p);
    }
    const tool = (ic, label, fn) => h("button", { class: "tool", type: "button", title: label, "aria-label": label, onclick: fn }, icon(ic), h("small", { text: label }));
    const tools = h("div", { class: "tools" },
      tool("edit", t("toolCorners"), corners),
      tool("rotateLeft", t("toolLeft"), () => turn(-1)),
      tool("rotateRight", t("toolRight"), () => turn(1)),
      tool("trash", t("toolDelete"), delPage));
    const plusBtn = (ic, label, fn) => h("button", { class: "addbtn", type: "button", title: label, "aria-label": label, onclick: fn }, icon("plus"), h("span", { class: "badge", html: ICONS[ic] }));
    const more = plusBtn("camera", t("addCamera"), () => { close(); camera(); });
    const fromPhone = plusBtn("picture", t("addPhotos"), () => pickInput.click());
    // Hold a page in the strip, then drag it to its new place. While a page
    // is lifted the strip must not scroll (the browser would cancel the
    // pointer): touchmove is stopped. The others move aside with transforms.
    let hold = null, skipClick = false;
    const thumbsOf = () => [...strip.querySelectorAll(".thumb")];
    strip.addEventListener("pointerdown", (ev) => {
      const th = ev.target.closest(".thumb");
      if (!th || (ev.pointerType === "mouse" && ev.button !== 0)) return;
      const thumbs = thumbsOf(), from = thumbs.indexOf(th);
      hold = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, cx: ev.clientX, from, to: from, th, on: false, mouse: ev.pointerType === "mouse" };
      hold.lift = () => {
        if (!hold || hold.on) return;
        clearTimeout(hold.t);
        hold.on = true;
        const sl = strip.scrollLeft;
        hold.slots = thumbs.map((x) => { const r = x.getBoundingClientRect(); return r.left + sl + r.width / 2; });
        hold.step = thumbs.length > 1 ? Math.abs(hold.slots[1] - hold.slots[0]) : 54;
        hold.x0 = hold.x + sl;
        th.classList.add("lift");
        strip.classList.add("sorting");
        try { strip.setPointerCapture(hold.id); } catch { /* */ }
        if (navigator.vibrate) try { navigator.vibrate(15); } catch { /* */ }
      };
      // touch: hold first (a swipe scrolls the strip); a mouse drags at once
      hold.t = setTimeout(hold.lift, 350);
    });
    strip.addEventListener("dragstart", (ev) => ev.preventDefault()); // not the browser's own image drag
    strip.addEventListener("touchmove", (ev) => { if (hold && hold.on) ev.preventDefault(); }, { passive: false });
    const place = () => {
      const dx = hold.cx + strip.scrollLeft - hold.x0;
      hold.th.style.transform = "translateX(" + dx + "px) scale(1.08)";
      const centre = hold.slots[hold.from] + dx;
      let to = 0;
      for (let i = 0; i < hold.slots.length; i++) if (centre > hold.slots[i] - hold.step / 2) to = i;
      hold.to = to;
      thumbsOf().forEach((x, i) => {
        if (i === hold.from) return;
        const w = hold.th.offsetWidth + 10; // the lifted page's room (pages may be upright or wide)
        const d = hold.from < to && i > hold.from && i <= to ? -w : to < hold.from && i >= to && i < hold.from ? w : 0;
        x.style.transform = d ? "translateX(" + d + "px)" : "";
      });
    };
    const edgeScroll = () => {
      if (!hold || !hold.on) return;
      const r = strip.getBoundingClientRect(), zone = 44;
      const v = hold.cx < r.left + zone ? -1 : hold.cx > r.right - zone ? 1 : 0;
      if (v) { strip.scrollLeft += v * 6; place(); }
      hold.raf = requestAnimationFrame(edgeScroll);
    };
    strip.addEventListener("pointermove", (ev) => {
      if (!hold || ev.pointerId !== hold.id) return;
      if (!hold.on) {
        const moved = Math.hypot(ev.clientX - hold.x, ev.clientY - hold.y);
        if (hold.mouse && moved > 5) hold.lift();
        else { if (moved > 10) { clearTimeout(hold.t); hold = null; } return; }
      }
      ev.preventDefault();
      hold.cx = ev.clientX;
      place();
      if (!hold.raf) hold.raf = requestAnimationFrame(edgeScroll);
    });
    const drop = (ev) => {
      if (!hold || ev.pointerId !== hold.id) return;
      clearTimeout(hold.t);
      if (hold.raf) cancelAnimationFrame(hold.raf);
      const hd = hold;
      hold = null;
      strip.classList.remove("sorting");
      if (!hd.on) return;
      ev.preventDefault();
      if (hd.to !== hd.from) {
        const [p] = Doc.pages.splice(hd.from, 1);
        Doc.pages.splice(hd.to, 0, p);
        saveDoc();
      }
      Doc.cur = hd.to;
      skipClick = true;
      setTimeout(() => { skipClick = false; }, 400);
      paint();
    };
    strip.addEventListener("pointerup", drop);
    strip.addEventListener("pointercancel", drop);
    strip.addEventListener("contextmenu", (ev) => ev.preventDefault());
    // The big page: swipe to the next or previous one; two fingers turn it
    // (snaps to quarter turns); a tap, or spreading two fingers, shows it
    // full screen, and there it zooms (pinch, double tap, double click,
    // Ctrl + wheel), is dragged around and turns too
    const fullBtn = h("button", { class: "pgfullx", type: "button", title: t("close"), "aria-label": t("close"), onclick: () => unfull() }, icon("close"));
    const zoomBtn = h("button", { class: "pgzoom", type: "button", title: t("zoomPage"), "aria-label": t("zoomPage"), onclick: () => toFull() }, icon("zoomIn"));
    // full screen: the page as a picture (as it looks, every pixel)
    const picBtn = h("button", { class: "pgsave", type: "button", title: t("saveImage"), "aria-label": t("saveImage"), onclick: async (ev) => {
      ev.stopPropagation();
      const p = cur(), f = p && await pageFile(p, Doc.cur, false);
      if (f) download(f, f.name); // saved, also on a phone (not the share sheet)
    } }, icon("download"));
    // full screen: zoom by buttons too (a mouse has no pinch)
    const zbtn = (ic, label, fn) => h("button", { type: "button", title: label, "aria-label": label, onclick: (ev) => { ev.stopPropagation(); fn(); } }, icon(ic));
    const zoomCtl = h("div", { class: "pgzoomctl" },
      zbtn("zoomOut", t("zoomOut"), () => zoomAt(1 / 1.5, ...centerOf(), true)),
      zbtn("zoomFit", t("zoomFit"), () => unzoom()),
      zbtn("zoomIn", t("zoomIn"), () => zoomAt(1.5, ...centerOf(), true)));
    const mid = h("div", { class: "pgmid" }, big, counter, zoomBtn, picBtn, fullBtn, zoomCtl);
    // the magnifier sits in the page's lower right corner
    const placeZoom = () => {
      if (!big.offsetWidth) return;
      zoomBtn.style.left = big.offsetLeft + big.offsetWidth - 50 + "px";
      zoomBtn.style.top = big.offsetTop + big.offsetHeight - 50 + "px";
    };
    big.addEventListener("load", placeZoom);
    new ResizeObserver(placeZoom).observe(mid);
    let full = false;
    function unfull() { if (!full) return; full = false; zoomTo(1); view.classList.remove("focus"); view.classList.remove("dark"); layerClose(unfull); paint(); }
    function toFull() {
      if (full) return;
      full = true;
      view.classList.add("focus", "dark");
      layerOpen(unfull);
      unfull.keys = (ev) => close.keys(ev);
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
      mid.classList.toggle("zoomed", zoomed());
    }
    const unzoom = () => { if (zoomed()) zoomTo(1, 0, 0, true); };
    // zoom by a factor around a point on screen
    const zoomAt = (f, cx, cy, smooth) => {
      const r = mid.getBoundingClientRect(), ox = cx - (r.left + r.width / 2), oy = cy - (r.top + r.height / 2);
      const s = Math.max(1, Math.min(5, z.s * f)), k = s / z.s;
      zoomTo(s, ox - (ox - z.x) * k, oy - (oy - z.y) * k, smooth);
    };
    const pts = new Map();
    let sw = null, pinch = null, pan = null, tap = 0, tapT = 0;
    const centre = () => { const [a1, b1] = [...pts.values()]; return { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2, d: Math.hypot(a1.x - b1.x, a1.y - b1.y) || 1, a: Math.atan2(b1.y - a1.y, b1.x - a1.x) * 180 / Math.PI }; };
    mid.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY });
      try { mid.setPointerCapture(ev.pointerId); } catch { /* */ }
      if (pts.size === 2) {
        if (sw) { big.style.transform = ""; sw = null; }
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
      if (pan && ev.pointerId === pan.id) { zoomTo(z.s, ev.clientX - pan.x, ev.clientY - pan.y); return; }
      if (!sw || ev.pointerId !== sw.id) return;
      sw.dx = ev.clientX - sw.x;
      const n = Doc.pages.length, atEnd = (Doc.cur === 0 && sw.dx > 0) || (Doc.cur === n - 1 && sw.dx < 0);
      big.style.transition = "none";
      big.style.transform = "translateX(" + (atEnd ? sw.dx / 4 : sw.dx) + "px)";
    });
    const swEnd = (ev) => {
      const pt = pts.get(ev.pointerId);
      if (!pt) return;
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
        sw = pan = null;
        if (!full) { big.style.transform = ""; toFull(); return; }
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
      const dx = sw.dx;
      sw = null;
      big.style.transition = "transform .18s ease-out";
      const go = Math.abs(dx) > Math.min(80, mid.clientWidth / 5) && ev.type === "pointerup" ? (dx < 0 ? 1 : -1) : 0;
      if (!goPage(go)) big.style.transform = "";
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
    function goPage(go) {
      const to = Doc.cur + go;
      if (!go || to < 0 || to >= Doc.pages.length) return false;
      zoomTo(1);
      big.style.transition = "transform .15s ease-in";
      big.style.transform = "translateX(" + -go * mid.clientWidth + "px)";
      setTimeout(() => {
        Doc.cur = to;
        big.style.transition = "none";
        big.style.transform = "translateX(" + go * mid.clientWidth / 3 + "px)";
        paint();
        requestAnimationFrame(() => { big.style.transition = "transform .18s ease-out"; big.style.transform = ""; });
      }, 150);
      return true;
    }
    const centerOf = () => { const r = mid.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    // move the current page one place (Ctrl + arrow)
    function movePage(go) {
      const to = Doc.cur + go;
      if (to < 0 || to >= Doc.pages.length) return;
      const [p] = Doc.pages.splice(Doc.cur, 1);
      Doc.pages.splice(to, 0, p);
      Doc.cur = to;
      saveDoc();
      paint();
    }
    mid.addEventListener("pointerup", swEnd);
    mid.addEventListener("pointercancel", swEnd);
    // what the PDF will be: pages, size, searchable (text recognition is
    // switched in the settings)
    const info = h("p", { class: "pdfinfo muted" });
    function ocrPaint() {
      const outs = Doc.pages.map((p) => p.out).filter(Boolean), pend = outs.filter((o) => !o.ocr && !o.ocrFailed); // being read or still to read
      const bytes = outs.reduce((s, o) => s + Math.min(o.bytes.length, o.g4 ? o.g4.length : Infinity), 0);
      const dpis = outs.map((o) => o.dpi), lo = Math.min(...dpis), hi = Math.max(...dpis);
      const parts = [t("pdfInfo", { n: outs.length, size: size(bytes * 1.02 + 4000) }).replace(/ · /, " ≈ ")];
      // the resolution and the text lead to their place in the settings
      const link = (text, key) => h("button", { class: "inlink", type: "button", text, title: t("settings"), onclick: () => settings(key) });
      parts.push(link(outs.length ? (lo === hi ? lo : lo + "–" + hi) + " dpi" : S.dpi + " dpi", "dpi"));
      parts.push(!S.ocr ? link(t("ocrOff"), "ocr") : pend.length ? t("ocrBusy", { n: pend.length }) : outs.some((o) => o.ocrFailed) ? t("ocrSomeFailed") : link(t("pdfSearchable"), "ocr"));
      info.replaceChildren(...parts.flatMap((x, i) => (i ? [" · ", x] : [x])));
      info.classList.toggle("busytext", !!(S.ocr && pend.length));
    }
    // sharing is the main way; saving the second
    const share = h("button", { class: "btn big primary", type: "button", onclick: () => sharePdf() }, icon("shareSheet"), h("span", { text: t("share") }));
    const save = h("button", { class: "btn big tonal", type: "button", onclick: () => (Upload.active() ? uploadPdf() : savePdf()) });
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
      const p = modal({ title: t("fileName"), body, buttons: [{ label: t("ok"), kind: "primary", value: true, validate: () => !!okName() }, { label: t("cancel"), value: false }] });
      const ok = document.querySelector(".veil:last-of-type .btn.primary");
      if (await p) { const v = okName(); if (v !== Doc.name) { Doc.name = v; Doc.auto = null; } saveDoc(); paint(); }
    }
    const setBtn = ibtn("settings", t("settings"), () => { setBtn.classList.remove("pulse"); settings(); });
    const discard = () => discardDoc();
    function paint() {
      const n = Doc.pages.length, p = cur();
      if (!n) return close();
      titleBtn.firstChild.textContent = docName() + ".pdf";
      saveFace();
      counter.textContent = t("pageNo", { i: Doc.cur + 1, c: n });
      // full screen: the page at its true resolution (once made)
      const src = p && (full && p.full && p.fullFor === p.out ? p.full : p.view);
      if (p && full && !(p.full && p.fullFor === p.out)) sharpView(p).then((u) => { if (u && full && cur() === p) paint(); }).catch(() => {});
      if (p && big.getAttribute("src") !== src) { if (big.dataset.page !== String(Doc.cur) && !spin) zoomTo(1); big.src = src; }
      big.dataset.page = String(Doc.cur);
      big.alt = t("pageOf", { i: Doc.cur + 1, c: n });
      for (const b of look.children) { const on = !!p && b.dataset.m === p.mode; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
      strip.replaceChildren(...Doc.pages.map((x, i) => h("button", { type: "button", class: "thumb" + (i === Doc.cur ? " on" : "") + (x.wide ? " wide" : ""), "aria-label": t("pageOf", { i: i + 1, c: n }), "aria-current": i === Doc.cur ? "true" : null,
        onclick: () => { if (skipClick) return; zoomTo(1, 0, 0, Doc.cur === i); Doc.cur = i; paint(); } }, h("img", { src: x.thumb, alt: "", draggable: "false", onload: (ev) => { const im = ev.target; x.wide = im.naturalWidth > im.naturalHeight; im.parentNode.classList.toggle("wide", x.wide); } }), h("span", { text: String(i + 1) }))), more, fromPhone);
      const on = strip.children[Doc.cur];
      if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" });
      sortHint.hidden = n < 2 || Store.get("sorted", false);
      ocrPaint();
    }
    function close() {
      if (!pagesView.paint) return;
      pagesView.paint = pagesView.close = pagesView.ocrPaint = null;
      Ocr.paint = null;
      layerClose(close);
      view.remove();
      paintHome();
    }
    // the keyboard: ← → pages, Ctrl + ← → move the page, Home / End,
    // R / Shift+R turn, Del delete, Ctrl+S save
    close.keys = (ev) => {
      const ctl = ev.ctrlKey || ev.metaKey, k = ev.key;
      const run = (fn) => { ev.preventDefault(); fn(); };
      if (ctl && (k === "s" || k === "S")) return run(() => savePdf());
      if (ev.altKey) return;
      if (k === "ArrowRight" || k === "ArrowLeft") { const d = k === "ArrowRight" ? 1 : -1; return run(() => (ctl ? movePage(d) : goPage(d))); }
      if (ctl) return;
      if (k === "PageDown") return run(() => goPage(1));
      if (k === "PageUp") return run(() => goPage(-1));
      if (k === "Home") return run(() => { Doc.cur = 0; paint(); });
      if (k === "End") return run(() => { Doc.cur = Doc.pages.length - 1; paint(); });
      if (k === "r" || k === "R") return run(() => turn(ev.shiftKey ? -1 : 1));
      if (k === "Delete") return run(delPage);
      if (k === "f" || k === "F") return run(() => (full ? unfull() : toFull()));
      if ((k === "+" || k === "=") && !full) return run(toFull);
      if (!full) return;
      if (k === "+" || k === "=") return run(() => zoomAt(1.5, ...centerOf()));
      if (k === "-") return run(() => zoomAt(1 / 1.5, ...centerOf()));
      if (k === "0") return run(unzoom);
    };
    const view = h("div", { class: "screen pages", role: "dialog", "aria-modal": "true", "aria-label": t("pagesTitle") },
      h("div", { class: "topbar" }, ibtn("back", t("back"), () => close()), titleBtn, ibtn("trash", t("discardTitle"), discard), setBtn),
      mid,
      h("div", { class: "pgtools" }, tools, look),
      h("div", { class: "stripwrap" }, strip, sortHint),
      h("div", { class: "bottom" }, h("div", { class: "inforow" }, info, h("button", { class: "linkbtn small", type: "button", onclick: previewPdf }, icon("eye"), h("span", { text: t("preview") }))),
        h("div", { class: "row2" }, save, share)));
    dropTarget(view);
    document.body.append(view);
    layerOpen(close);
    pagesView.paint = paint;
    pagesView.close = close;
    pagesView.ocrPaint = ocrPaint;
    Ocr.paint = ocrPaint;
    paint();
    // once: what the settings hold
    if (!Store.get("tipSettings", false)) {
      Store.set("tipSettings", true);
      setBtn.classList.add("pulse");
      setTimeout(() => toast(t("tipSettings"), "", 7000), 600);
    }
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
    if (reload) { await Store.saveDoc(Doc); sessionStorage.setItem("scandoc.view", pagesView.paint ? "pages" : ""); location.reload(); }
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
      for (const p of Doc.pages) { urls(p); Store.savePage(p); }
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
    let api = null;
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
        api = a;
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
  function reloadIfIdle() {
    if (!Upd.pending || document.hidden || layers.length || Busy.el || Cam.view || document.querySelector(".toastbtn")) return;
    Upd.pending = false;
    Store.saveDoc(Doc).then(() => location.reload());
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
    const saved = await Store.load();
    if (saved && saved.exported) Store.clear(); // finished last time (saved or shared)
    else if (saved && saved.pages.length) {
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
    if (SHARED && window.caches) fromInbox().then(takeFiles, () => {});
    // "Open with ScanDoc" on a computer (manifest file_handlers)
    if ("launchQueue" in window) window.launchQueue.setConsumer(async (p) => {
      if (p.files && p.files.length) takeFiles(await Promise.all(p.files.map((x) => x.getFile())));
    });
    serviceWorker();
    // pages kept until saved: ask the browser not to clear them under pressure
    if (navigator.storage && navigator.storage.persist && Doc.pages.length) navigator.storage.persist().catch(() => {});
  }
  boot();
})();
