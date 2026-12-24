// store.js – keeps the open document on this device (IndexedDB) so it
// survives a reload: one record per page, one for order and name.
// Every open tab (or app window) has a document of its own, its "slot",
// held by a Web Lock while the tab is open: tabs never touch each other's
// pages. Settings go to localStorage.
(function () {
  "use strict";

  const DB = "scandoc", VER = 1;
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((ok, fail) => {
      let req;
      try { req = indexedDB.open(DB, VER); } catch (e) { fail(e); return; }
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("pages")) d.createObjectStore("pages", { keyPath: "id" });
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
      };
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
      req.onblocked = () => fail(new Error("blocked"));
    });
    dbp.catch(() => { dbp = null; });
    return dbp;
  }
  const tx = async (stores, mode, fn) => {
    const d = await db();
    return new Promise((ok, fail) => {
      const t = d.transaction(stores, mode);
      let out;
      t.oncomplete = () => ok(out);
      t.onerror = t.onabort = () => fail(t.error);
      out = fn(t);
    });
  };
  const req = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

  // the document of this tab. 1.1.2 and before had one for all: slot ""
  // (key "doc"; its pages have no slot)
  let slot = null;
  const known = new Set(); // the pages this tab loaded or stored: only these are deleted by it
  const kept = new Set(); // PDFs that pages come from, stored as records of their own beside the pages
  const metaKey = (s) => (s ? "doc:" + s : "doc");
  // a photo taken but not yet a page (its corners are being checked), per slot
  const shotKey = (s) => "shot:" + s;
  const slotOf = (k) => (k === "doc" ? "" : String(k).startsWith("doc:") ? String(k).slice(4) : null);
  // take a slot; false when another tab has it. wait: ms to wait for it (the
  // page before a reload may still be letting go)
  function claim(s, wait = 0) {
    if (!navigator.locks) return Promise.resolve(() => {}); // old browsers: one tab assumed
    return new Promise((ok) => {
      const stop = new AbortController(), opt = wait ? { signal: stop.signal } : { ifAvailable: true };
      if (wait) setTimeout(() => stop.abort(), wait); // no effect once the lock is ours
      navigator.locks.request("scandoc-doc:" + s, opt, (lock) => {
        if (!lock) { ok(null); return undefined; }
        return new Promise((free) => ok(free)); // held until free() or the tab closes
      }).catch(() => ok(null));
    });
  }
  function use(s) {
    slot = s;
    try { sessionStorage.setItem("scandoc.slot", s); } catch { /* private mode */ }
  }
  const newSlot = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  // a slot of our own, also when nothing could be loaded
  async function ensure() {
    if (slot != null) return;
    const s = newSlot(), free = await claim(s);
    if (slot == null) use(s); else if (free) free();
  }

  // a page as stored: no object URLs, no promises
  const plain = (p) => ({
    id: p.id, slot, src: p.src, q: p.q, rot: p.rot, mode: p.mode, dpi: p.dpi, autoRot: !!p.autoRot, inv: !!p.inv, wide: !!p.wide, dark: p.dark == null ? null : !!p.dark, paper: p.paper || "a4",
    text: p.text || null, textKey: p.textKey || "", noText: !!p.noText,
    out: p.out ? { kind: p.out.kind, w: p.out.w, h: p.out.h, comps: p.out.comps, bytes: p.out.bytes, g4: p.out.g4 || null, dpi: p.out.dpi, rot: p.out.rot || 0, ocr: p.out.ocr || null } : null,
    card: p.card || null, ar: p.ar || 0,
    ...(p.pdf ? { pdf: { id: p.pdf.src.id, i: p.pdf.i }, out: null } : null), // its page is drawn anew when looked at
    viewBlob: (!p.pdf && p.viewBlob) || null, thumbBlob: p.thumbBlob || null,
  });

  const Store = {
    // the document of this tab, { name, pages: [...], shot } (pages in their
    // order; shot: a photo that was not yet a page) or null: the one it had before a reload, else the latest that no
    // other tab has open
    async load() {
      try {
        const all = await tx(["pages", "meta"], "readonly", (t) => {
          const out = { metas: new Map(), pages: [], shots: new Map() };
          const meta = t.objectStore("meta");
          meta.openCursor().onsuccess = (ev) => { const c = ev.target.result; if (!c) return; if (slotOf(c.key) != null) out.metas.set(slotOf(c.key), c.value); else if (String(c.key).startsWith("shot:")) out.shots.set(String(c.key).slice(5), c.value.at); c.continue(); };
          // only which page belongs where: the pictures are read below
          t.objectStore("pages").openCursor().onsuccess = (ev) => { const c = ev.target.result; if (!c) return; out.pages.push({ id: c.value.id, slot: c.value.slot || "" }); c.continue(); };
          return out;
        });
        let last = null;
        try { last = sessionStorage.getItem("scandoc.slot"); } catch { /* private mode */ }
        const at = (s) => Math.max((all.metas.get(s) || {}).at || 0, all.shots.get(s) || 0);
        const slots = [...new Set([...all.metas.keys(), ...all.pages.map((p) => p.slot), ...all.shots.keys()])]
          .sort((x, y) => (y === last) - (x === last) || at(y) - at(x));
        let res = null;
        for (const s of slots) {
          const free = await claim(s, s === last ? 1500 : 0);
          if (!free) continue; // open in another tab
          // read again: the tab that had it may have changed it meanwhile
          const got = await tx(["pages", "meta"], "readwrite", (t) => {
            const out = { doc: null, pages: [], srcs: [], shot: null }, ps = t.objectStore("pages");
            if (!res) req(t.objectStore("meta").get(shotKey(s))).then((x) => { out.shot = x || null; });
            req(t.objectStore("meta").get(metaKey(s))).then((doc) => {
              const done = !doc || doc.exported || !(doc.order || []).length; // finished last time (saved or shared)
              if (!done && res) return; // one document is open already: this one waits
              out.doc = done ? null : doc;
              const order = new Set(done ? [] : doc.order || []), srcs = new Set(done ? [] : doc.srcs || []);
              if (done) t.objectStore("meta").delete(metaKey(s));
              for (const p of all.pages) if (p.slot === s && !order.has(p.id) && !srcs.has(p.id)) ps.delete(p.id); // left over
              for (const id of order) req(ps.get(id)).then((p) => { if (p) out.pages.push(p); });
              for (const id of srcs) req(ps.get(id)).then((x) => { if (x) out.srcs.push(x); });
            });
            return out;
          });
          if (res || !(got.shot || (got.doc && got.pages.length))) { free(); continue; }
          use(s);
          for (const p of got.pages) known.add(p.id);
          for (const x of got.srcs) { known.add(x.id); kept.add(x.id); }
          // a page and its PDF belong together
          got.pages = got.pages.filter((p) => { if (!p.pdf) return true; const x = got.srcs.find((v) => v.id === p.pdf.id); if (x) p.pdf = { src: (x.src = x.src || { id: x.id, blob: x.blob, name: x.name, n: x.n, signed: x.signed, open: null }), i: p.pdf.i }; return !!x; });
          const doc = got.doc || {};
          res = { name: doc.name || null, auto: doc.auto || null, pdfName: doc.pdfName || null, pages: got.pages, shot: got.shot ? got.shot.src : null };
        }
        return res;
      } catch { return null; }
    },
    // both resolve to whether it is stored (full or private mode: the pages
    // stay in memory, and app.js says so)
    async savePage(p) {
      try {
        await ensure();
        known.add(p.id);
        const s = p.pdf && !kept.has(p.pdf.src.id) ? p.pdf.src : null;
        if (s) { known.add(s.id); kept.add(s.id); }
        try {
          await tx(["pages"], "readwrite", (t) => { t.objectStore("pages").put(plain(p)); if (s) t.objectStore("pages").put({ id: s.id, slot, blob: s.blob, name: s.name, n: s.n, signed: s.signed }); });
        } catch (e) { if (s) kept.delete(s.id); throw e; }
        return true;
      } catch { return false; }
    },
    async saveDoc(doc) {
      try {
        await ensure();
        const order = doc.pages.map((p) => p.id), srcs = [...new Set(doc.pages.filter((p) => p.pdf).map((p) => p.pdf.src.id))], keep = new Set([...order, ...srcs]), gone = [...known].filter((id) => !keep.has(id));
        for (const id of gone) kept.delete(id);
        await tx(["pages", "meta"], "readwrite", (t) => {
          t.objectStore("meta").put({ name: doc.name, auto: doc.auto || null, pdfName: doc.pdfName || null, srcs, order, exported: !!doc.exported, at: Date.now() }, metaKey(slot));
          // pages of this tab that are no longer in the document
          for (const id of gone) t.objectStore("pages").delete(id);
        });
        return true;
      } catch { return false; }
    },
    async clear() {
      if (slot == null) return;
      const gone = [...known];
      kept.clear();
      try { await tx(["pages", "meta"], "readwrite", (t) => { for (const id of gone) t.objectStore("pages").delete(id); t.objectStore("meta").delete(metaKey(slot)); }); } catch { /* */ }
    },
    // the photo being worked on; null: it is a page now, or thrown away
    async saveShot(src) {
      try {
        if (!src && slot == null) return;
        await ensure();
        await tx(["meta"], "readwrite", (t) => { const m = t.objectStore("meta"); if (src) m.put({ src, at: Date.now() }, shotKey(slot)); else m.delete(shotKey(slot)); });
      } catch { /* full or private mode: in memory only */ }
    },
    // how many pages (and photos) wait to be saved, in all windows
    async unsaved() {
      try {
        return await tx(["meta"], "readonly", (t) => {
          const out = { n: 0 };
          t.objectStore("meta").openCursor().onsuccess = (ev) => {
            const c = ev.target.result;
            if (!c) return;
            if (slotOf(c.key) != null) { if (!c.value.exported) out.n += (c.value.order || []).length; } else if (String(c.key).startsWith("shot:")) out.n++;
            c.continue();
          };
          return out;
        }).then((x) => x.n);
      } catch { return 0; }
    },
    // settings (small values)
    get(k, d) { try { const v = localStorage.getItem("scandoc." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("scandoc." + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  window.Store = Store;
})();
