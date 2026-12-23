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
  const metaKey = (s) => (s ? "doc:" + s : "doc");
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
    text: p.text || null, textKey: p.textKey || "",
    out: p.out ? { kind: p.out.kind, w: p.out.w, h: p.out.h, comps: p.out.comps, bytes: p.out.bytes, g4: p.out.g4 || null, dpi: p.out.dpi, rot: p.out.rot || 0, ocr: p.out.ocr || null } : null,
    viewBlob: p.viewBlob || null, thumbBlob: p.thumbBlob || null,
  });

  const Store = {
    // the document of this tab, { name, pages: [...] } (pages in their
    // order) or null: the one it had before a reload, else the latest that no
    // other tab has open
    async load() {
      try {
        const all = await tx(["pages", "meta"], "readonly", (t) => {
          const out = { metas: new Map(), pages: [] };
          const meta = t.objectStore("meta");
          meta.openCursor().onsuccess = (ev) => { const c = ev.target.result; if (!c) return; if (slotOf(c.key) != null) out.metas.set(slotOf(c.key), c.value); c.continue(); };
          // only which page belongs where: the pictures are read below
          t.objectStore("pages").openCursor().onsuccess = (ev) => { const c = ev.target.result; if (!c) return; out.pages.push({ id: c.value.id, slot: c.value.slot || "" }); c.continue(); };
          return out;
        });
        let last = null;
        try { last = sessionStorage.getItem("scandoc.slot"); } catch { /* private mode */ }
        const slots = [...new Set([...all.metas.keys(), ...all.pages.map((p) => p.slot)])]
          .sort((x, y) => (y === last) - (x === last) || ((all.metas.get(y) || {}).at || 0) - ((all.metas.get(x) || {}).at || 0));
        let res = null;
        for (const s of slots) {
          const free = await claim(s, s === last ? 1500 : 0);
          if (!free) continue; // open in another tab
          // read again: the tab that had it may have changed it meanwhile
          const got = await tx(["pages", "meta"], "readwrite", (t) => {
            const out = { doc: null, pages: [] }, ps = t.objectStore("pages");
            req(t.objectStore("meta").get(metaKey(s))).then((doc) => {
              const done = !doc || doc.exported || !(doc.order || []).length; // finished last time (saved or shared)
              if (!done && res) return; // one document is open already: this one waits
              out.doc = done ? null : doc;
              const order = new Set(done ? [] : doc.order || []);
              if (done) t.objectStore("meta").delete(metaKey(s));
              for (const p of all.pages) if (p.slot === s && !order.has(p.id)) ps.delete(p.id); // left over
              for (const id of order) req(ps.get(id)).then((p) => { if (p) out.pages.push(p); });
            });
            return out;
          });
          if (!got.doc || !got.pages.length || res) { free(); continue; }
          use(s);
          for (const p of got.pages) known.add(p.id);
          res = { name: got.doc.name || null, auto: got.doc.auto || null, pages: got.pages };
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
        await tx(["pages"], "readwrite", (t) => { t.objectStore("pages").put(plain(p)); });
        return true;
      } catch { return false; }
    },
    async saveDoc(doc) {
      try {
        await ensure();
        const order = doc.pages.map((p) => p.id), keep = new Set(order), gone = [...known].filter((id) => !keep.has(id));
        await tx(["pages", "meta"], "readwrite", (t) => {
          t.objectStore("meta").put({ name: doc.name, auto: doc.auto || null, order, exported: !!doc.exported, at: Date.now() }, metaKey(slot));
          // pages of this tab that are no longer in the document
          for (const id of gone) t.objectStore("pages").delete(id);
        });
        return true;
      } catch { return false; }
    },
    async clear() {
      if (slot == null) return;
      const gone = [...known];
      try { await tx(["pages", "meta"], "readwrite", (t) => { for (const id of gone) t.objectStore("pages").delete(id); t.objectStore("meta").delete(metaKey(slot)); }); } catch { /* */ }
    },
    // settings (small values)
    get(k, d) { try { const v = localStorage.getItem("scandoc." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("scandoc." + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  window.Store = Store;
})();
