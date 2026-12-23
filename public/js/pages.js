// pages.js – the pages screen: look, turn, order, zoom, delete.
(function () {
  "use strict";

  const App = window.App;
  const {
    Doc, h, t, icon, busy, renderPage, toast, urls, storePage, saveDoc, clearDoc,
    editCorners, camera, pageFile, layerClose, layerOpen, S, docName, modal, ibtn,
    sharpView, Ocr,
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
        if (last) { Doc.name = name; Doc.auto = auto; }
        urls(p);
        storePage(p); // its record went with the page
        Doc.pages.splice(Math.min(at, Doc.pages.length), 0, p);
        Doc.cur = Doc.pages.indexOf(p);
        saveDoc();
        if (last) { if (Doc.pages.length === 1) { App.paintHome(); pages(); } } else paint();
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
    const fromPhone = plusBtn("picture", t("addPhotos"), () => App.pickInput.click());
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
      if (f) App.download(f, f.name); // saved, also on a phone (not the share sheet)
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
    // what the PDF will be: pages, size, searchable (text recognition is
    // switched in the settings)
    const info = h("p", { class: "pdfinfo muted" });
    function ocrPaint() {
      const outs = Doc.pages.map((p) => p.out).filter(Boolean), pend = outs.filter((o) => !o.ocr && !o.ocrFailed); // being read or still to read
      const bytes = outs.reduce((s, o) => s + Math.min(o.bytes.length, o.g4 ? o.g4.length : Infinity), 0);
      const dpis = outs.map((o) => o.dpi), lo = Math.min(...dpis), hi = Math.max(...dpis);
      const parts = [t("pdfInfo", { n: outs.length, size: App.size(bytes * 1.02 + 4000) }).replace(/ · /, " ≈ ")];
      // the resolution and the text lead to their place in the settings
      const link = (text, key) => h("button", { class: "inlink", type: "button", text, title: t("settings"), onclick: () => App.settings(key) });
      parts.push(link(outs.length ? (lo === hi ? lo : lo + "–" + hi) + " dpi" : S.dpi + " dpi", "dpi"));
      parts.push(!S.ocr ? link(t("ocrOff"), "ocr") : pend.length ? t("ocrBusy", { n: pend.length }) : outs.some((o) => o.ocrFailed) ? t("ocrSomeFailed") : link(t("pdfSearchable"), "ocr"));
      info.replaceChildren(...parts.flatMap((x, i) => (i ? [" · ", x] : [x])));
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
      const p = modal({ title: t("fileName"), body, buttons: [{ label: t("ok"), kind: "primary", value: true, validate: () => !!okName() }, { label: t("cancel"), value: false }] });
      const ok = document.querySelector(".veil:last-of-type .btn.primary");
      if (await p) { const v = okName(); if (v !== Doc.name) { Doc.name = v; Doc.auto = null; } saveDoc(); paint(); }
    }
    const setBtn = ibtn("settings", t("settings"), () => { setBtn.classList.remove("pulse"); App.settings(); });
    const discard = () => App.discardDoc();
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
      App.paintHome();
    }
    // the keyboard: ← → pages, Ctrl + ← → move the page, Home / End,
    // R / Shift+R turn, Del delete, Ctrl+S save
    close.keys = (ev) => {
      const ctl = ev.ctrlKey || ev.metaKey, k = ev.key;
      const run = (fn) => { ev.preventDefault(); fn(); };
      if (ctl && (k === "s" || k === "S")) return run(() => App.savePdf());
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
      h("div", { class: "bottom" }, h("div", { class: "inforow" }, info, h("button", { class: "linkbtn small", type: "button", onclick: App.previewPdf }, icon("eye"), h("span", { text: t("preview") }))),
        h("div", { class: "row2" }, save, share)));
    App.dropTarget(view);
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

  Object.assign(App, {
    pagesView, pages, LOOKS,
  });
})();
