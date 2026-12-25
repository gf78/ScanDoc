// ui.js – what every screen of ScanDoc uses: trusted types, settings and
// texts, DOM helpers, layers (Back), toasts, dialogs, the busy veil.
// The parts of the app share one object, App: each file adds what it offers;
// App.x() calls something from a file that loads later.
(function () {
  "use strict";

  const App = window.App = {};
  const Scan = () => window.Scan;

  // ------------------------------------------------------------ trusted types
  // Only our own SVG icons may become markup. The default policy only lets
  // tesseract.js and pdf.js start their workers from this origin.
  const vendorURL = (u) => {
    const url = new URL(u, document.baseURI), ok = ["vendor/tesseract/", "vendor/pdfjs/", "js/pdf-worker.js"].some((d) => url.pathname.startsWith(new URL(d, document.baseURI).pathname));
    if (url.origin !== location.origin || !ok) throw new TypeError("script URL not allowed: " + u);
    return url.href;
  };
  const safeHTML = (s) => {
    if (typeof s !== "string" || !/^<svg[\s>]/.test(s) || /<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(s)) throw new TypeError("markup not allowed");
    return s;
  };
  let TT = null;
  if (window.trustedTypes && trustedTypes.createPolicy) {
    TT = trustedTypes.createPolicy("scandoc", { createHTML: safeHTML, createScriptURL: (u) => { if (u !== "sw.js" && u !== "js/scan-worker.js") throw new TypeError("script URL not allowed"); return u; } });
    try { trustedTypes.createPolicy("default", { createScriptURL: vendorURL }); } catch { /* already there */ }
  }
  const setHTML = (el, s) => { el.innerHTML = TT ? TT.createHTML(s) : safeHTML(s); };

  // ------------------------------------------------------------ app feel
  // no browser context menu (text fields keep theirs, for paste); no pinch
  // or double-tap zoom of the whole app (iOS ignores user-scalable=no)
  document.addEventListener("contextmenu", (ev) => { if (!ev.target.closest("input, textarea, .legaldoc, .pagetext")) ev.preventDefault(); });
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
  const icon = (n) => h("span", { class: "ico", "aria-hidden": "true", html: ICONS[n] });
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
  const depth = () => (history.state && history.state.layer) || 0; // of the entry we are on; 0: the app itself
  const entry = () => history.pushState({ layer: depth() + 1 }, "");
  // no step in the history under way (a reload would get in its way)
  const navIdle = () => !(moving || flushT || backN || pushN || depth());
  // After a reload with a layer open (by hand, a new language) the page
  // starts on that layer's entry, with the start screen's own below it: back
  // to that one first, or the start screen would be there twice
  async function toFirstEntry() {
    for (let i = 0; i < 5 && depth(); i++) {
      const there = await new Promise((ok) => {
        const tm = setTimeout(() => ok(false), 1000);
        addEventListener("popstate", () => { clearTimeout(tm); ok(true); }, { once: true });
        moving = true;
        history.go(-depth());
      });
      if (!there) { moving = false; history.replaceState(null, ""); }
    }
  }
  function flush() {
    flushT = 0;
    if (moving) return;
    if (backN) { moving = true; const n = backN; backN = 0; clearTimeout(lostT); lostT = setTimeout(lost, 1500); history.go(-n); return; }
    for (; pushN; pushN--) entry();
  }
  // a step back can get lost in the browser (a PDF in its own viewer closed
  // at that moment): then the entries are made to match what is open again
  let lostT = 0;
  function lost() {
    if (!moving) return;
    moving = false;
    const d = depth() - layers.length;
    backN = Math.max(0, d); pushN = Math.max(0, -d);
    flush();
  }
  const later = () => { if (!flushT) flushT = setTimeout(flush, 0); };
  // the system bar (status bar of the installed app): black over the camera
  // and the editor, else the app's background (also with a chosen theme)
  let barT = 0;
  function syncBar() {
    barT = 0;
    const dark = document.querySelector(".screen.dark:not(.gone)");
    // the page itself black too: an installed app draws edge to edge, and
    // under the navigation bar the page's own background shows
    document.documentElement.classList.toggle("black", !!dark);
    const c = dark ? "#000000" : getComputedStyle(document.body).backgroundColor;
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute("content", c);
  }
  const bar = () => { if (!barT) barT = requestAnimationFrame(syncBar); };
  // Screens change with one short, calm fade. The next screen is there at once,
  // ready for use; the last one fades out above it, so nothing below shines
  // through. Without a last one the new screen fades in itself.
  const FADE = 200;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  // Only the screen on top can be reached (Tab, screen readers); the focus
  // goes into it, and back to where it came from when it closes
  function reach() {
    const all = [...document.querySelectorAll(".screen:not(.gone)")];
    all.forEach((s, i) => { s.inert = i < all.length - 1; });
    return all[all.length - 1];
  }
  const focusOn = (el) => { if (!el) return; if (el.classList.contains("screen")) el.tabIndex = -1; try { el.focus({ preventScroll: true }); } catch { /* */ } };
  // a screen that stays while the next one is still in the making (or the
  // start screen would show in between); the next one, or screenLet, ends it
  let kept = null;
  function screenKeep(view) { screenLet(); kept = view; view.inert = true; }
  function screenLet() { const v = kept; kept = null; if (v) screenOut(v); }
  function screenIn(view) {
    screenLet();
    view.from = document.activeElement;
    if (!calm.matches && !document.querySelector(".screen.gone")) {
      view.classList.add("enter");
      setTimeout(() => view.classList.remove("enter"), FADE + 50);
    }
    document.body.append(view);
    reach();
    focusOn(view);
  }
  function screenLeft(view) {
    const top = reach(), from = view.from;
    if (document.querySelector(".veil:not(.out)")) return; // a dialog is open: it has the focus
    if (from && from !== document.body && from.isConnected && !from.closest("[inert]")) focusOn(from);
    if (!top || !top.contains(document.activeElement)) focusOn(top); // gone or hidden meanwhile
  }
  function screenOut(view) {
    if (calm.matches || document.hidden || !view.isConnected) { view.remove(); screenLeft(view); return; }
    view.classList.remove("enter");
    view.classList.add("gone");
    view.inert = true;
    screenLeft(view);
    setTimeout(() => view.remove(), FADE);
  }
  function layerOpen(onBack) {
    bar();
    layers.push(onBack);
    if (backN) backN--; // keep the entry that was about to go
    else if (moving || flushT) { pushN++; later(); }
    else entry();
  }
  function layerClose(onBack) {
    bar();
    const i = layers.lastIndexOf(onBack);
    if (i < 0) return;
    layers.splice(i, 1);
    if (pushN) pushN--; // its entry was not made yet
    else { backN++; later(); }
    setTimeout(App.reloadIfIdle, 300);
  }
  addEventListener("popstate", () => {
    if (moving) { moving = false; flush(); return; } // our own steps back
    // forward, to a layer closed long ago: there is nothing there any more
    if (depth() > layers.length) { moving = true; history.go(layers.length - depth()); return; }
    if (!pushN && !backN && depth() === layers.length) return; // a late one of our own: all is as it should be
    const f = layers.pop();
    if (f) f();
    setTimeout(App.reloadIfIdle, 300);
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

  // a row that scrolls sideways fades at the edge where it goes on
  function edgesX(row) {
    const look = () => {
      const left = row.scrollLeft, rest = row.scrollWidth - row.clientWidth - left;
      row.classList.toggle("morel", left > 4);
      row.classList.toggle("morer", rest > 4);
    };
    row.addEventListener("scroll", look, { passive: true });
    new ResizeObserver(look).observe(row);
    new MutationObserver(look).observe(row, { childList: true });
  }
  // a row that scrolls sideways, with a mouse: the wheel goes along it
  function wheelX(row) {
    row.addEventListener("wheel", (ev) => {
      if (ev.ctrlKey || Math.abs(ev.deltaY) <= Math.abs(ev.deltaX) || row.scrollWidth <= row.clientWidth + 1) return;
      ev.preventDefault();
      row.scrollLeft += ev.deltaY * (ev.deltaMode === 1 ? 24 : 1);
    }, { passive: false });
  }
  // and it can be pulled (a finger does that by itself); the click that ends a pull is none
  function pullX(row) {
    wheelX(row);
    let at = null, pulled = 0;
    row.addEventListener("pointerdown", (ev) => { if (ev.pointerType === "mouse" && ev.button === 0) at = { x: ev.clientX, left: row.scrollLeft, on: false }; });
    row.addEventListener("pointermove", (ev) => {
      if (!at) return;
      if (!at.on && Math.abs(ev.clientX - at.x) > 5) { at.on = true; row.classList.add("panning"); try { row.setPointerCapture(ev.pointerId); } catch { /* */ } }
      if (at.on) row.scrollLeft = at.left - (ev.clientX - at.x);
    });
    for (const k of ["pointerup", "pointercancel"]) row.addEventListener(k, () => { if (at && at.on) { pulled = performance.now(); row.classList.remove("panning"); } at = null; });
    row.addEventListener("click", (ev) => { if (performance.now() - pulled < 60) { ev.preventDefault(); ev.stopPropagation(); } }, true);
    row.addEventListener("dragstart", (ev) => ev.preventDefault());
    row.addEventListener("touchstart", (ev) => ev.stopPropagation(), { passive: true }); // not the sheet's drag
  }
  // A strip of pages (.thumb) to sort by hand, for scans and PDFs;
  // onDrop(from, to). Returns { moved }
  function sortStrip(strip, onDrop) {
  // Hold a page in the strip, then drag it to its new place. While a page
  // is lifted the strip must not scroll (the browser would cancel the
  // pointer): touchmove is stopped. The others move aside with transforms.
  let hold = null;
  const state = { moved: false }; // just dropped: the click after it is no tap
  const thumbsOf = () => [...strip.querySelectorAll(".thumb")];
  strip.addEventListener("pointerdown", (ev) => {
    const th = ev.target.closest(".thumb");
    if (!th || (ev.pointerType === "mouse" && ev.button !== 0)) return;
    const thumbs = thumbsOf(), from = thumbs.indexOf(th);
    hold = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, cx: ev.clientX, from, to: from, th, on: false, mouse: ev.pointerType === "mouse" };
    hold.lift = () => {
      if (!hold || hold.on || strip.classList.contains("found")) return; // only some of the pages are there: no sorting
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
    // hold first: a swipe, or a pull with the mouse, scrolls the strip (when
    // all pages are in sight there is nothing to scroll: a mouse drags at once).
    // A mouse also takes a page out at once when pulled up or down
    hold.t = setTimeout(hold.lift, hold.mouse ? 200 : 350);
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
      if (hold.mouse && hold.pan == null && moved > 5) {
        if (strip.scrollWidth <= strip.clientWidth + 1 || Math.abs(ev.clientY - hold.y) > Math.abs(ev.clientX - hold.x)) hold.lift();
        else { clearTimeout(hold.t); hold.pan = strip.scrollLeft; strip.classList.add("panning"); try { strip.setPointerCapture(hold.id); } catch { /* */ } }
      }
      if (hold.pan != null) { strip.scrollLeft = hold.pan - (ev.clientX - hold.x); return; }
      if (!hold.on) { if (moved > 10) { clearTimeout(hold.t); hold = null; } return; }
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
    strip.classList.remove("sorting", "panning");
    if (!hd.on && hd.pan == null) return;
    ev.preventDefault();
    state.moved = true;
    setTimeout(() => { state.moved = false; }, hd.on ? 400 : 60);
    if (!hd.on) return;
    onDrop(hd.from, hd.to);
  };
  wheelX(strip);
  strip.addEventListener("pointerup", drop);
  strip.addEventListener("pointercancel", drop);
  strip.addEventListener("contextmenu", (ev) => ev.preventDefault());
    return state;
  }

  // toast: a short note at the top; act: a function behind an "Undo" button
  // (or { label, run })
  const toasts = () => { const el = h("div", { class: "toasts", role: "status", "aria-live": "polite" }); document.body.append(el); return el; };
  toasts(); // there before the first note: else screen readers may miss it
  function toast(text, kind, ms = 3500, act = null) {
    const undo = act && (act.run || act), label = act && act.label;
    const box = document.querySelector(".toasts") || toasts();
    let gone = false;
    const end = () => { if (gone) return; gone = true; el.classList.add("out"); setTimeout(() => el.remove(), 250); };
    const el = h("div", { class: "toast" + (kind ? " " + kind : "") }, h("span", { text }),
      undo ? h("button", { class: "toastbtn", type: "button", text: label || t("undo"), onclick: () => { end(); undo(); } }) : null,
      undo || ms >= 5000 ? h("button", { class: "toastx", type: "button", title: t("close"), "aria-label": t("close"), onclick: () => end() }, icon("close")) : null);
    // gone at once: a tap on it, or a push up or to the side
    let sx = null;
    el.addEventListener("pointerdown", (ev) => { if (!ev.target.closest("button")) { sx = [ev.clientX, ev.clientY]; try { el.setPointerCapture(ev.pointerId); } catch { /* */ } } });
    el.addEventListener("pointermove", (ev) => { if (sx) el.style.translate = (ev.clientX - sx[0]) + "px " + Math.min(0, ev.clientY - sx[1]) + "px"; });
    el.addEventListener("pointerup", (ev) => { if (!sx) return; const dx = Math.abs(ev.clientX - sx[0]), dy = ev.clientY - sx[1]; sx = null; if (dx > 40 || dy < -20 || Math.hypot(dx, dy) < 8) end(); else el.style.translate = ""; });
    el.addEventListener("pointercancel", () => { sx = null; el.style.translate = ""; });
    // one note at a time: a new one takes the place of the last
    for (const o of box.querySelectorAll(".toast:not(.out)")) if (o.end) o.end();
    el.end = end;
    box.append(el);
    // with an undo: time to read it and change one's mind (a finger on it
    // keeps it)
    let left = undo ? Math.max(ms, 10000) : ms, at = Date.now(), timer = setTimeout(end, left);
    if (undo) {
      // a thin line shows how long there still is to take it back
      const line = label || matchMedia("(prefers-reduced-motion: reduce)").matches ? null : h("span", { class: "toastline", "aria-hidden": "true" });
      let run = null;
      if (line) { el.append(line); run = line.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], { duration: left, fill: "forwards" }); }
      el.addEventListener("pointerenter", () => { clearTimeout(timer); left -= Date.now() - at; if (run) run.pause(); });
      el.addEventListener("pointerleave", () => {
        at = Date.now(); left = Math.max(left, 3000); timer = setTimeout(end, left);
        if (run) { run.currentTime = Math.max(0, run.effect.getTiming().duration - left); run.play(); }
      });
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
    return links.length ? [h("div", { class: "linkrow" }, links), ...bs.filter((b) => !links.includes(b))] : bs;
  };
  function modal({ title, body, buttons, wide, size, onOpen }) {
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
      // Every sheet is built alike: the title and a cross in the corner (the
      // way out: nothing is done), then the content, then only what can be
      // done here: the quiet ones (no kind) as text links, under them,
      // near the thumb, the large buttons, the main one first. b.run: done with the sheet staying open
      const bs = (buttons || []).filter(Boolean).map((b) => h("button", { class: "btn " + (b.kind || "link"), type: "button",
        onclick: () => { if (b.run) { b.run(); return; } if (b.validate && !b.validate()) return; done(b.value); } }, b.icon ? icon(b.icon) : null, h("span", { text: b.label })));
      const grip = h("button", { class: "grip", type: "button", "aria-label": t("resize") });
      const h2 = h("h2", { text: title }), cross = h("button", { class: "ibtn sheetx", type: "button", title: t("close"), "aria-label": t("close"), onclick: () => done(null) }, icon("close"));
      const head = h("div", { class: "sheethead" }, h2, cross);
      const box = h("div", { class: "sheet" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title },
        grip, head,
        body ? h("div", { class: "sheetbody" }, body) : null,
        bs.length ? h("div", { class: "sheetbtns" }, linkRow(bs)) : null);
      const bg = h("div", { class: "veil", onclick: (ev) => { if (ev.target === bg) done(null); } }, box);
      const key = (ev) => {
        if ([...document.querySelectorAll(".veil:not(.out)")].pop() !== bg) return; // another sheet lies on this one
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
      for (const el of [grip, head]) {
        el.addEventListener("pointerdown", (ev) => { if (ev.button > 0 || !canDrag() || (el === head && ev.target.closest("button"))) return; start(ev.clientY); drag.id = ev.pointerId; el.setPointerCapture(ev.pointerId); });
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
        // more below: it fades out at the edge, and a slim bar at the side
        // shows where one is (phones hide theirs); a mouse can pull it
        const slide = h("div", { class: "slide", "aria-hidden": "true", hidden: true });
        box.append(slide);
        let gives = 0, room = 0;
        const more = () => {
          const ch = sb.clientHeight, len = Math.max(32, ch * ch / sb.scrollHeight);
          gives = sb.scrollHeight - ch; room = ch - len;
          slide.hidden = gives < 5;
          sb.classList.toggle("more", sb.scrollTop < gives - 4);
          if (gives < 5) return;
          slide.style.height = len + "px";
          slide.style.top = sb.offsetTop + room * Math.min(1, sb.scrollTop / gives) + "px";
        };
        let pull = null;
        slide.addEventListener("pointerdown", (ev) => { pull = { y: ev.clientY, at: sb.scrollTop }; slide.setPointerCapture(ev.pointerId); ev.preventDefault(); });
        slide.addEventListener("pointermove", (ev) => { if (pull && room > 0) sb.scrollTop = pull.at + (ev.clientY - pull.y) * gives / room; });
        for (const k of ["pointerup", "pointercancel"]) slide.addEventListener(k, () => { pull = null; });
        sb.addEventListener("scroll", more, { passive: true });
        // the box and what is in it: content that shrinks (a part hidden) counts too
        const ro = new ResizeObserver(more);
        ro.observe(sb); ro.observe(box);
        if (sb.firstElementChild) ro.observe(sb.firstElementChild);
      }
      if (onOpen) onOpen({ box, setTitle: (x) => { h2.textContent = x; box.setAttribute("aria-label", x); }, close: done });
      requestAnimationFrame(() => {
        bg.classList.add("in");
        const first = box.querySelector(".btn.primary") || cross;
        if (first) first.focus({ preventScroll: true });
      });
    });
  }
  // busy: a veil with a spinner (and the progress, a cancel button)
  const Busy = { el: null, cancel: null };
  function busy(on, text, opt = {}) {
    App.awake("busy", !!on);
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

  Object.assign(App, {
    S, toast, t, Scan, TT, nextFrame, h, PHONE, modal, busy, icon, layerClose, ibtn,
    sortStrip, pullX, edgesX, screenIn, screenOut, screenKeep, screenLet, layerOpen, navIdle, toFirstEntry, setHTML, LANG, newLook, applyPaper, applyTheme, app, layers, Busy,
    PROFILE, SHARED,
  });
})();
