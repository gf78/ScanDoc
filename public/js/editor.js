// editor.js – the corner editor of a photo.
(function () {
  "use strict";

  const App = window.App;
  const {
    bitmap, toast, t, Scan, h, icon, layerClose, ibtn, S, layerOpen,
  } = App;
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
      const hint = h("span", { class: "edhint", role: "status" });
      if (opt.n > 1) hint.classList.add("long");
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
        // for screen readers: where each corner stands, in % of the photo
        handles.forEach((el, i) => { const [x, y] = [q[i][0] / W * 100, q[i][1] / H * 100].map(Math.round); el.setAttribute("aria-valuenow", x); el.setAttribute("aria-valuetext", x + " % / " + y + " %"); });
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
        : opt.n > 1 ? tbtn("forward", t("skipPhoto"), () => finish("skip")) : tbtn("picture", t("otherPhoto"), () => { finish(null); App.pickInput.click(); });
      // new pages: from now on take the found edges without this screen
      const autoBox = old ? null : h("input", { type: "checkbox" });
      const finish = (v) => {
        removeEventListener("resize", onResize);
        layerClose(onBack);
        // a new page: this screen stays until its page is made
        if (v && v.q && !old && !opt.ask) App.screenKeep(view); else App.screenOut(view);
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
      App.screenIn(view);
      layerOpen(onBack);
      addEventListener("resize", onResize);
      requestAnimationFrame(() => layout(false));
    });
  }

  Object.assign(App, {
    editCorners, wholePhoto,
  });
})();
