// camera.js – the camera screen: guide, torch, focus, auto shutter.
(function () {
  "use strict";

  const App = window.App;
  const {
    modal, t, h, ibtn, icon, S, Doc, Scan, setHTML, layerClose, layerOpen,
  } = App;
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
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { App.camInput.click(); return; }
    // the first time: why the camera is asked for (before the browser asks)
    let granted = false;
    try { granted = (await navigator.permissions.query({ name: "camera" })).state === "granted"; } catch { /* not offered */ }
    if (!granted && !Store.get("camExplained", false)) {
      const ok = await modal({ title: t("camAskTitle"), body: h("div", { class: "explain" }, h("div", { class: "explainic", html: ICONS.shieldCheck }), h("p", { text: t("camAskText") })),
        buttons: [{ label: t("camAskGo"), kind: "primary", value: true, icon: "camera" }] });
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
    const galBtn = h("button", { class: "camside", type: "button", "aria-label": t("pickPhotos"), title: t("pickPhotos"), onclick: () => { pause(); App.pickInput.addEventListener("cancel", resume, { once: true }); App.pickInput.click(); } }, icon("picture"), h("small", { text: t("photos") }));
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
    const doneBtn = h("button", { class: "camdone", type: "button", onclick: () => { close(); App.pages(); } });
    const view = h("div", { class: "screen dark camera", role: "dialog", "aria-modal": "true", "aria-label": t("takePage") },
      h("div", { class: "topbar" }, ibtn("close", t("close"), () => close()), camHint, torchBtn),
      finder,
      h("div", { class: "cambar" }, h("div", { class: "camleft" }, galBtn), shutter, h("div", { class: "camright" }, autoBtn, doneBtn)));
    finder.insertBefore(quad, ring);
    finder.append(tip);
    const stayOn = () => App.awake("camera", true, 180000); // three minutes after the last page or touch
    function paint() {
      stayOn();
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
        h("button", { class: "btn primary", type: "button", onclick: () => App.camInput.click() }, icon("camera"), h("span", { text: t("camApp") })),
        h("button", { class: "btn ghost", type: "button", onclick: () => App.pickInput.click() }, icon("picture"), h("span", { text: t("pickPhotos") })));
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
    const inTime = (job, ms) => { let tm; return Promise.race([job, new Promise((_, no) => { tm = setTimeout(() => no(new Error("late")), ms); })]).finally(() => clearTimeout(tm)); };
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
            blob = await upright(await inTime(C.ic.takePhoto(o), 8000));
          } catch (e) { blob = null; if (e.message === "late") C.ic = null; } // some cameras never answer: the live picture from now on
        }
        if (!blob) blob = await frame();
        if (!blob) return;
        pause(); // the light is off after every shot
        const o = { from: "camera", ask: () => askMore(Doc.pages.length + 1) };
        const r = await App.addPage(blob, o);
        if (r === true) {
          paint();
          // asked in the editor already; else (edges taken as found) here
          if ("done" in o ? o.done : (await askMore(Doc.pages.length, Doc.pages[Doc.pages.length - 1].thumb)) === "done") { close(); App.pages(); }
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
    view.addEventListener("pointerdown", stayOn);
    document.addEventListener("fullscreenchange", onFs);
    addEventListener("devicemotion", onMotion);
    function close() {
      if (!Cam.view) return;
      Cam.view = null;
      App.awake("camera", false);
      removeEventListener("devicemotion", onMotion);
      document.removeEventListener("fullscreenchange", onFs);
      if (fs.locked) try { screen.orientation.unlock(); } catch { /* */ }
      if (fs.entered && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      document.removeEventListener("visibilitychange", onVis);
      C.seq++;
      stop();
      layerClose(close);
      App.screenOut(view);
      App.paintHome();
    }
    Cam.view = view;
    Cam.paint = paint;
    Cam.close = close;
    autoLook();
    // the keyboard: Space or Enter takes the photo
    close.keys = (ev) => { if ((ev.key === " " || ev.key === "Enter") && !ev.target.closest("button:not(.shutter)")) { ev.preventDefault(); shutter.click(); } };
    App.screenIn(view);
    layerOpen(close);
    document.addEventListener("visibilitychange", onVis);
    paint();
    start();
    goFull();
  }

  Object.assign(App, {
    camera, Cam,
  });
})();
