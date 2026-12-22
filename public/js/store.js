// store.js – keeps the open document on this device (IndexedDB) so it
// survives a reload: one record per page, one for order and name.
// Settings go to localStorage.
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

  // a page as stored: no object URLs, no promises
  const plain = (p) => ({
    id: p.id, src: p.src, q: p.q, rot: p.rot, mode: p.mode, dpi: p.dpi, autoRot: !!p.autoRot, inv: !!p.inv, wide: !!p.wide, dark: p.dark == null ? null : !!p.dark, paper: p.paper || "a4",
    text: p.text || null, textKey: p.textKey || "",
    out: p.out ? { kind: p.out.kind, w: p.out.w, h: p.out.h, comps: p.out.comps, bytes: p.out.bytes, g4: p.out.g4 || null, dpi: p.out.dpi, rot: p.out.rot || 0, ocr: p.out.ocr || null } : null,
    viewBlob: p.viewBlob || null, thumbBlob: p.thumbBlob || null,
  });

  const Store = {
    // the whole document: { name, pages: [...] } (pages in their order) or null
    async load() {
      try {
        return await tx(["pages", "meta"], "readonly", (t) => {
          const res = { name: null, auto: null, pages: [], exported: false };
          const meta = t.objectStore("meta"), pages = t.objectStore("pages");
          req(meta.get("doc")).then((doc) => {
            if (!doc) return;
            res.name = doc.name || null;
            res.auto = doc.auto || null;
            res.exported = !!doc.exported;
            req(pages.getAll()).then((all) => {
              const by = new Map(all.map((p) => [p.id, p]));
              res.pages = (doc.order || []).map((id) => by.get(id)).filter(Boolean);
            });
          });
          return res;
        });
      } catch { return null; }
    },
    async savePage(p) {
      try { await tx(["pages"], "readwrite", (t) => { t.objectStore("pages").put(plain(p)); }); } catch { /* full or private mode: the pages stay in memory */ }
    },
    async saveDoc(doc) {
      try {
        await tx(["pages", "meta"], "readwrite", (t) => {
          t.objectStore("meta").put({ name: doc.name, auto: doc.auto || null, order: doc.pages.map((p) => p.id), exported: !!doc.exported }, "doc");
          // pages that are no longer in the document
          const keep = new Set(doc.pages.map((p) => p.id)), ps = t.objectStore("pages");
          req(ps.getAllKeys()).then((keys) => { for (const k of keys) if (!keep.has(k)) ps.delete(k); });
        });
      } catch { /* see savePage */ }
    },
    async clear() {
      try { await tx(["pages", "meta"], "readwrite", (t) => { t.objectStore("pages").clear(); t.objectStore("meta").clear(); }); } catch { /* */ }
    },
    // settings (small values)
    get(k, d) { try { const v = localStorage.getItem("scandoc." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("scandoc." + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  window.Store = Store;
})();
