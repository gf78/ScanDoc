// upload.js – optional: the PDF to the user's own server instead of saving
// it. Two generic ways, no provider of our own (nothing to keep up):
//   WebDAV  folders made with MKCOL, the file sent with PUT (Nextcloud,
//           ownCloud, most NAS and hosting)
//   HTTP    POST/PUT/PATCH to any address: the file as it is, as a form
//           (multipart) or as JSON from an editable template (base64)
// Passwords, tokens, headers, fields and the JSON template are kept encrypted (AES-GCM) with a key the browser
// keeps in IndexedDB and never hands out (not extractable): the stored
// settings alone are no use to anyone. Off by default; switching it on
// needs a confirmation that documents then leave the device.
(function () {
  "use strict";

  // ------------------------------------------------------------ secrets
  let keyP = null;
  function key() {
    if (keyP) return keyP;
    keyP = new Promise((ok, fail) => {
      const r = indexedDB.open("scandoc-keys", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("k");
      r.onerror = () => fail(r.error);
      r.onsuccess = () => {
        const db = r.result, get = db.transaction("k").objectStore("k").get("upload");
        get.onerror = () => fail(get.error);
        get.onsuccess = async () => {
          if (get.result) return ok(get.result);
          try {
            const k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
            const tx = db.transaction("k", "readwrite");
            tx.objectStore("k").put(k, "upload");
            tx.oncomplete = () => ok(k);
            tx.onerror = () => fail(tx.error);
          } catch (e) { fail(e); }
        };
      };
    });
    keyP.catch(() => { keyP = null; });
    return keyP;
  }
  const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function seal(text) {
    if (!text) return "";
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(text)));
    return b64(iv) + "." + b64(c);
  }
  async function unseal(sealed) {
    if (!sealed) return "";
    // never "" for something that was there: it would be sent without a
    // sign-in, and saving would overwrite it
    try {
      const [iv, c] = sealed.split(".");
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await key(), unb64(c)));
    } catch { throw new Error(LOST); }
  }
  const LOST = "secret_lost";

  // ------------------------------------------------------------ settings
  // the JSON body: any structure; placeholders in its strings are filled in
  // after it is read, so no value can break it. A string that is only
  // "{images}" or "{size}" becomes a list or a number.
  const JSON_DEF = '{\n  "filename": "{filename}",\n  "contentType": "{contentType}",\n  "content": "{content}"\n}';
  const JSON_IMG = JSON_DEF.replace('"{content}"\n', '"{content}",\n  "images": "{images}"\n'); // the same with the photos
  const DEF = {
    target: "off", consent: false, secretOk: false,
    webdav: { url: "", folder: "ScanDoc/{YYYY}", user: "", pass: "", conflict: "rename", photos: false },
    http: { url: "", method: "POST", auth: "none", user: "", pass: "", token: "", body: "form", field: "file", fields: "", json: JSON_DEF, headers: "", photos: false },
  };
  const SECRETS = { webdav: ["pass"], http: ["pass", "token", "headers", "fields", "json"] };
  const PLAIN_V1 = ["headers", "fields", "json"]; // not encrypted up to 1.1.2 (settings without v)
  function load() {
    const c = window.Store.get("upload", null) || {};
    return { ...DEF, ...c, webdav: { ...DEF.webdav, ...(c.webdav || {}) }, http: { ...DEF.http, ...(c.http || {}) } };
  }
  // the settings with their secrets readable; lost(k, f): called for one
  // that cannot be read (else it throws)
  async function unlocked(c, only, lost) {
    const out = { ...c, webdav: { ...c.webdav }, http: { ...c.http } };
    for (const k of only) for (const f of SECRETS[k]) {
      if (!c.v && PLAIN_V1.includes(f)) continue;
      try { out[k][f] = await unseal(c[k][f]); } catch (e) { if (!lost) throw e; out[k][f] = ""; lost(k, f); }
    }
    return out;
  }
  // settings of 1.1.2 and before: what was plain gets encrypted too
  async function migrate() {
    const old = window.Store.get("upload", null);
    if (!old || old.v || !old.http) return;
    const http = { ...old.http };
    for (const f of PLAIN_V1) http[f] = await seal(http[f]);
    if (JSON.stringify(window.Store.get("upload", null)) === JSON.stringify(old)) window.Store.set("upload", { ...old, http, v: 2 });
  }
  migrate().catch(() => { /* next time */ });
  const active = () => { const c = load(); return c.consent && (c.target === "webdav" || c.target === "http") && !!c[c.target].url; };
  const host = (u) => { try { return new URL(u).host; } catch { return u; } };

  // {YYYY} {MM} {DD} {hh} {mm} and {name} (the file name without .pdf)
  const pad = (v) => String(v).padStart(2, "0");
  function fill(s, name, enc) {
    const d = new Date(), e = enc ? encodeURIComponent : (x) => x;
    return String(s || "").replace(/\{(YYYY|MM|DD|hh|mm|name)\}/g, (m, k) => (k === "name" ? e(name) : String({ YYYY: d.getFullYear(), MM: pad(d.getMonth() + 1), DD: pad(d.getDate()), hh: pad(d.getHours()), mm: pad(d.getMinutes()) }[k])));
  }
  // "Name: value" / "name=value", one per line
  const lines = (s, sep) => String(s || "").split(/\r?\n/).map((l) => { const i = l.indexOf(sep); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : null; }).filter((x) => x && x[0]);

  // ------------------------------------------------------------ requests
  // XMLHttpRequest for the upload's progress (fetch has none)
  // timeout: ms without any progress, not for the whole transfer (a large
  // document on a slow line takes its time)
  // size: a download, worth it only if it is that long
  function send(method, url, { headers = {}, body = null, progress, timeout = 120000, size = 0 } = {}) {
    return new Promise((ok, fail) => {
      const x = new XMLHttpRequest();
      try { x.open(method, url, true); } catch { ok({ status: 0, text: "" }); return; }
      for (const [k, v] of Object.entries(headers)) if (v != null && v !== "") x.setRequestHeader(k, v);
      if (size) {
        x.responseType = "arraybuffer";
        x.onreadystatechange = () => { const n = x.readyState === 2 && !x.getResponseHeader("Content-Encoding") && x.getResponseHeader("Content-Length"); if (n && +n !== size) x.abort(); };
      }
      let timer = 0, late = false;
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => { late = true; x.abort(); }, timeout); };
      const end = (r) => { clearTimeout(timer); ok(r); };
      if (progress && x.upload) x.upload.onprogress = (e) => { alive(); if (e.lengthComputable) progress(e.loaded / e.total); };
      x.onprogress = alive;
      x.onload = () => end({ status: x.status, text: size ? "" : x.responseText.slice(0, 300), data: size ? x.response : null });
      x.onerror = () => end({ status: 0, text: "" });
      x.onabort = () => end({ status: late ? -1 : 0, text: "" });
      alive();
      try { x.send(body); } catch (e) { clearTimeout(timer); fail(e); }
    });
  }
  // once more after a short wait when the server is busy (429, 503: it did
  // not take the request). When the line dropped or a gateway gave up, the
  // server may have it already: repeated only if again: true, where twice
  // is the same as once
  const UNSURE = [0, 502, 504];
  async function request(method, url, opt = {}) {
    let r = await send(method, url, opt);
    if ([429, 503].includes(r.status) || (opt.again && UNSURE.includes(r.status))) { await new Promise((w) => setTimeout(w, 2000)); r = await send(method, url, opt); }
    return r;
  }
  function failure(t, r) {
    const s = r.status;
    const why = s === 0 ? t("errNoConn", { origin: location.origin }) : s === -1 ? t("errTimeout") : s === 401 || s === 403 ? t("errAuth", { status: s })
      : s === 404 ? t("errNotFound") : s === 413 ? t("errTooBig") : s === 507 ? t("errFull") : t("errStatus", { status: s });
    return new Error(why);
  }
  const ok2xx = (r) => r.status >= 200 && r.status < 300;
  const basic = (u, p) => "Basic " + b64(new TextEncoder().encode(u + ":" + p));

  const davAuth = (c) => (c.user || c.pass ? { Authorization: basic(c.user, c.pass) } : {});
  const davBase = (c) => c.url.trim().replace(/\/*$/, "/");
  // the folder, made where missing (a folder that is there answers 405)
  async function davFolder(t, c, auth, name) {
    let at = davBase(c);
    for (const d of fill(c.folder, name).split("/").map((x) => x.trim()).filter((x) => x && x !== "." && x !== "..")) {
      at += encodeURIComponent(d) + "/";
      const r = await request("MKCOL", at, { headers: auth, timeout: 30000, again: true });
      if (!(ok2xx(r) || r.status === 405 || r.status === 301)) throw failure(t, r);
    }
    return at;
  }
  // is this very file on the server? (after a PUT without an answer)
  async function davHas(url, auth, blob) {
    const r = await request("GET", url, { headers: auth, size: blob.size });
    if (!ok2xx(r) || !r.data || r.data.byteLength !== blob.size) return false;
    const a = new Uint8Array(r.data), b = new Uint8Array(await blob.arrayBuffer());
    return a.every((v, i) => v === b[i]);
  }
  // "Keep both": If-None-Match: * fails (412) where the name is taken, then
  // "name (2).pdf" and so on; "Replace" writes over it
  async function davPut(t, c, auth, at, name, blob, progress) {
    const dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
    for (let i = 1; i < 100; i++) {
      const n = i === 1 ? name : stem + " (" + i + ")" + ext;
      const both = c.conflict === "rename", url = at + encodeURIComponent(n);
      const put = () => request("PUT", url, { headers: { ...auth, "Content-Type": blob.type || "application/octet-stream", "If-None-Match": both ? "*" : "" }, body: blob, progress, again: !both });
      let r = await put();
      // no answer: it may have arrived all the same, and sending it again
      // would make a second copy
      if (both && (UNSURE.includes(r.status) || r.status === -1)) {
        await new Promise((w) => setTimeout(w, 2000));
        if (await davHas(url, auth, blob)) return n;
        if (r.status !== -1) r = await put();
      }
      // taken: perhaps by this very file, as browsers repeat a PUT by
      // themselves when the line drops
      if (r.status === 412 && both) { if (await davHas(url, auth, blob)) return n; continue; }
      if (!ok2xx(r)) throw failure(t, r);
      return n;
    }
    throw new Error(t("errStatus", { status: 412 }));
  }
  async function viaWebdav(t, c, pdf, photos, progress, sent) {
    const auth = davAuth(c), name = pdf.name.replace(/\.pdf$/i, "");
    const at = await davFolder(t, c, auth, name);
    const total = pdf.size + photos.reduce((s, f) => s + f.size, 0) || 1;
    let done = 0;
    const part = (f) => (x) => progress((done + x * f.size) / total);
    // sent: what an earlier try brought there already (a photo failed after the PDF)
    const once = async (f) => { const k = at + f.name; if (!sent.has(k)) sent.set(k, await davPut(t, c, auth, at, f.name, f, part(f))); done += f.size; return sent.get(k); };
    const saved = await once(pdf);
    for (const f of photos) await once(f);
    sent.clear();
    return host(c.url) + " · " + decodeURIComponent(at.slice(davBase(c).length)) + saved;
  }

  async function jsonBody(tpl, pdf, photos) {
    const enc = async (f) => ({ filename: f.name, contentType: f.type, content: b64(new Uint8Array(await f.arrayBuffer())), size: f.size });
    const doc = await enc(pdf), name = pdf.name.replace(/\.pdf$/i, "");
    const whole = { "{images}": await Promise.all(photos.map(enc)), "{size}": doc.size };
    const walk = (v) => typeof v === "string" ? (v in whole ? whole[v] : fill(v, name).replace(/\{(filename|contentType|content|size)\}/g, (m, k) => String(doc[k])))
      : Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
    return JSON.stringify(walk(JSON.parse(tpl || JSON_DEF)));
  }
  const jsonError = (tpl) => { try { JSON.parse(tpl || JSON_DEF); return ""; } catch (e) { return e.message; } };
  async function httpRequest(c, pdf, photos) {
    const name = pdf.name.replace(/\.pdf$/i, "");
    const headers = Object.fromEntries(lines(c.headers, ":").map(([k, v]) => [k, fill(v, name)]));
    if (c.auth === "basic") headers.Authorization = basic(c.user, c.pass);
    if (c.auth === "bearer") headers.Authorization = "Bearer " + c.token;
    const fields = lines(c.fields, "=").map(([k, v]) => [k, fill(v, name)]);
    let body;
    if (c.body === "file") {
      body = pdf;
      if (!Object.keys(headers).some((k) => /^content-type$/i.test(k))) headers["Content-Type"] = "application/pdf";
      if (!Object.keys(headers).some((k) => /^x-file-name$/i.test(k))) headers["X-File-Name"] = encodeURIComponent(pdf.name);
    } else if (c.body === "json") {
      body = await jsonBody(c.json, pdf, photos);
      if (!Object.keys(headers).some((k) => /^content-type$/i.test(k))) headers["Content-Type"] = "application/json";
    } else {
      body = new FormData();
      for (const [k, v] of fields) body.append(k, v);
      body.append(c.field || "file", pdf, pdf.name);
      for (const f of photos) body.append("images", f, f.name);
    }
    return { url: fill(c.url.trim(), name, true), method: c.method || "POST", headers, body };
  }
  async function viaHttp(t, c, pdf, photos, progress) {
    const q = await httpRequest(c, pdf, photos);
    const r = await request(q.method, q.url, { headers: q.headers, body: q.body, progress, again: q.method === "PUT" });
    if (!ok2xx(r)) throw failure(t, r);
    return host(c.url) + " · " + r.status;
  }
  // the PDF (and, if set, the photos) to the server; resolves to where it went
  // sent: a Map kept by the caller over a second try
  async function upload(t, pdf, photos, progress = () => {}, sent = new Map()) {
    if (!active()) throw new Error("off");
    const stored = load(), k = stored.target;
    let c;
    try { c = (await unlocked(stored, [k]))[k]; } catch (e) { throw e.message === LOST ? new Error(t("errSecret")) : e; }
    return k === "webdav" ? viaWebdav(t, c, pdf, photos, progress, sent) : viaHttp(t, c, pdf, photos, progress);
  }
  // the smallest valid PDF: one empty page (for "Send test file")
  function testPdf() {
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>"];
    let s = "%PDF-1.4\n";
    const at = objs.map((o, i) => { const p = s.length; s += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; return p; });
    const x = s.length;
    s += "xref\n0 4\n0000000000 65535 f \n" + at.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("") + "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" + x + "\n%%EOF\n";
    return new File([s], "ScanDoc-Test.pdf", { type: "application/pdf" });
  }

  // ------------------------------------------------------------ the sheet
  // One sheet, made for a phone: one field under the other, the rarely
  // needed ones folded away, WebDAV and HTTP each with their own settings
  // (switching keeps both). Saved only with the confirmations ticked.
  async function edit(kit) {
    const { h, t, modal, icon } = kit;
    // the secrets as typed (shown as dots); stored sealed. One that cannot be
    // read is asked for again and stays as it is until typed anew
    const stored = load(), lost = [];
    const c = await unlocked(stored, ["webdav", "http"], (k, f) => lost.push([k, f]));
    const seg = (label, value, opts, on) => h("div", { class: "seg wide", role: "radiogroup", "aria-label": label },
      ...opts.map(([v, text]) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(v === value), class: v === value ? "on" : "", text,
          onclick: () => { for (const x of b.parentNode.children) { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", String(x === b)); } on(v); } });
        return b;
      }));
    const field = (label, input, hint) => h("label", { class: "upfield" }, h("span", { class: "setlabel", text: label }), input, hint ? h("small", { class: "muted", text: hint }) : null);
    const text = (obj, k, attrs = {}) => {
      const el = h("input", { class: "input", value: obj[k] || "", autocomplete: "off", autocapitalize: "none", spellcheck: "false", ...attrs });
      el.addEventListener("input", () => { obj[k] = el.value; paint(); });
      return el;
    };
    const area = (obj, k, ph) => {
      const el = h("textarea", { class: "input area", rows: 3, placeholder: ph, autocapitalize: "none", spellcheck: "false" });
      el.value = obj[k] || "";
      el.addEventListener("input", () => { obj[k] = el.value; });
      return el;
    };
    const secret = (obj, k, label) => {
      const el = text(obj, k, { type: "password", autocomplete: "new-password" });
      const eye = h("button", { class: "ibtn small upeye", type: "button", title: t("upShowPass"), "aria-label": t("upShowPass"), onclick: () => { el.type = el.type === "password" ? "text" : "password"; } }, icon("eye"));
      return field(label, h("div", { class: "uppass" }, el, eye));
    };
    const check = (label, on, set) => {
      const box = h("input", { type: "checkbox", checked: !!on, onchange: () => { set(box.checked); paint(); } });
      return h("label", { class: "upcheck" }, box, h("span", { text: label }));
    };
    const toggle = (label, hint, obj, k, after) => {
      const box = h("input", { type: "checkbox", class: "switch", checked: !!obj[k], onchange: () => { obj[k] = box.checked; if (after) after(); } });
      return h("label", { class: "setrow" }, h("span", { class: "settext" }, h("b", { text: label }), hint ? h("small", { class: "muted", text: hint }) : null), box);
    };
    const chips = (input, obj, k, toks) => h("div", { class: "chips" }, ...toks.map(([label, tok]) => h("button", { class: "chip", type: "button", text: label, onclick: () => {
      const a = input.selectionStart == null ? input.value.length : input.selectionStart, b = input.selectionEnd == null ? a : input.selectionEnd;
      input.setRangeText(tok, a, b, "end"); input.focus(); obj[k] = input.value;
    } })));

    // WebDAV
    const w = c.webdav;
    const folder = text(w, "folder");
    const davBox = h("div", { class: "upform" },
      field(t("upUrl"), text(w, "url", { type: "url", inputmode: "url", placeholder: "https://" }), t("upUrlDavHint")),
      field(t("upFolder"), folder),
      chips(folder, w, "folder", [[t("tokYear"), "{YYYY}"], [t("tokMonth"), "{MM}"], [t("tokDay"), "{DD}"]]),
      h("small", { class: "muted", text: t("upFolderHint") }),
      field(t("upUser"), text(w, "user", { autocomplete: "off" })),
      secret(w, "pass", t("upPass")),
      h("div", { class: "upfield" }, h("span", { class: "setlabel", text: t("upConflict") }), seg(t("upConflict"), w.conflict, [["rename", t("upRename")], ["overwrite", t("upOverwrite")]], (v) => { w.conflict = v; })),
      toggle(t("upPhotos"), t("upPhotosDav"), w, "photos"));
    // HTTP
    const q = c.http;
    const authBox = h("div", { class: "upform" });
    const fieldBox = h("div", { class: "upform" });
    const fieldsBox = field(t("upFields"), area(q, "fields", "category=scan"), t("upFieldsHint")); // form only
    const headersArea = area(q, "headers", "X-Api-Key: …");
    headersArea.addEventListener("input", () => { secretOk.hidden = !hasSecret(); });
    const httpBox = h("div", { class: "upform" },
      field(t("upHttpUrl"), text(q, "url", { type: "url", inputmode: "url", placeholder: "https://" }), t("upHttpUrlHint")),
      h("div", { class: "upfield" }, h("span", { class: "setlabel", text: t("upMethod") }), seg(t("upMethod"), q.method, [["POST", "POST"], ["PUT", "PUT"], ["PATCH", "PATCH"]], (v) => { q.method = v; })),
      h("div", { class: "upfield" }, h("span", { class: "setlabel", text: t("upAuth") }), seg(t("upAuth"), q.auth, [["none", t("upAuthNone")], ["basic", "Basic"], ["bearer", "Bearer"]], (v) => { q.auth = v; paint(); })),
      authBox,
      h("div", { class: "upfield" }, h("span", { class: "setlabel", text: t("upBody") }), seg(t("upBody"), q.body, [["file", t("upBodyFile")], ["form", t("upBodyForm")], ["json", "JSON"]], (v) => { q.body = v; paint(); })),
      fieldBox,
      h("details", { class: "upmore" }, h("summary", { text: t("upMore") }),
        field(t("upHeaders"), headersArea),
        fieldsBox));
    const authParts = { basic: [field(t("upUser"), text(q, "user")), secret(q, "pass", t("upPass"))], bearer: [secret(q, "token", t("upToken"))] };
    // JSON: the template, its placeholders a tap away, checked as it is typed
    const tpl = area(q, "json", "");
    tpl.rows = 7;
    tpl.classList.add("tpl");
    const tplErr = h("p", { class: "msg err", hidden: true });
    const tplCheck = () => { const e = jsonError(q.json); tplErr.textContent = e ? t("upJsonBad", { error: e }) : ""; tplErr.hidden = !e; return !e; };
    // the photos: {images} is only offered while they are sent along; the
    // standard template then has it, an own one is told when it is missing
    const tplNote = h("p", { class: "msg", hidden: true, text: t("upNoImages") }), imgHint = h("small", { class: "muted", text: t("upImagesHint") });
    const tplPhotos = () => {
      if (q.json === JSON_DEF && q.photos) q.json = JSON_IMG; else if (q.json === JSON_IMG && !q.photos) q.json = JSON_DEF;
      if (tpl.value !== q.json) tpl.value = q.json;
      for (const b of tplChips.children) if (b.textContent === t("upTokImages")) b.hidden = !q.photos;
      imgHint.hidden = !q.photos;
      tplNote.hidden = !q.photos || q.json.includes("{images}");
    };
    tpl.addEventListener("input", () => { tplCheck(); tplNote.hidden = !q.photos || q.json.includes("{images}"); });
    const tplChips = chips(tpl, q, "json", [[t("upTokFile"), "{filename}"], [t("upTokContent"), "{content}"], [t("upTokType"), "{contentType}"], [t("upTokSize"), "{size}"], [t("upTokImages"), "{images}"], [t("tokYear"), "{YYYY}"], [t("tokMonth"), "{MM}"], [t("tokDay"), "{DD}"]]);
    tplChips.addEventListener("click", () => { tplCheck(); tplPhotos(); });
    tplChips.append(h("button", { class: "chip plain", type: "button", text: t("setNameReset"), onclick: () => { tpl.value = q.json = q.photos ? JSON_IMG : JSON_DEF; tplCheck(); } }));
    const fieldParts = { form: [field(t("upField"), text(q, "field")), toggle(t("upPhotos"), t("upPhotosHttp"), q, "photos")],
      json: [toggle(t("upPhotos"), t("upPhotosJson"), q, "photos", tplPhotos), field(t("upJson"), tpl), tplChips, tplErr, tplNote, h("small", { class: "muted", text: t("upJsonHint") }), imgHint] };

    const consent = check(t("upConsent"), c.consent, (v) => { c.consent = v; });
    const secretOk = check(t("upSecret"), c.secretOk, (v) => { c.secretOk = v; });
    const note = h("p", { class: "msg err", hidden: true });
    const result = h("p", { class: "uptest muted", hidden: true });
    const testBtn = h("button", { class: "btn tonal", type: "button", onclick: () => test() }, icon("refresh"), h("span"));
    const cors = h("small", { class: "muted", text: t("upCors", { origin: location.origin }) });
    const hasSecret = () => c.target !== "off" && SECRETS[c.target].some((f) => (c.target === "http" ? ({ token: q.auth === "bearer", pass: q.auth === "basic", headers: true })[f] : true) && !!c[c.target][f]);
    function paint() {
      const on = c.target !== "off";
      davBox.hidden = c.target !== "webdav";
      httpBox.hidden = c.target !== "http";
      authBox.replaceChildren(...(authParts[q.auth] || []));
      if (q.body === "json") tplPhotos();
      for (const x of [fieldParts.form[1], fieldParts.json[0]]) x.querySelector("input").checked = !!q.photos; // one and the same choice
      fieldBox.replaceChildren(...(fieldParts[q.body] || []));
      fieldsBox.hidden = q.body !== "form";
      consent.hidden = !on;
      secretOk.hidden = !hasSecret();
      testBtn.hidden = cors.hidden = !on;
      testBtn.lastChild.textContent = t(c.target === "http" ? "upTestHttp" : "upTest");
    }
    async function test() {
      const k = c.target;
      result.hidden = false; result.classList.remove("err"); result.textContent = t("upTesting");
      if (!/^https:\/\//i.test(c[k].url.trim())) { result.textContent = t("upNeedHttps"); result.classList.add("err"); return; }
      try {
        const plain = c[k]; // with the secrets as typed
        if (k === "webdav") {
          const r = await request("PROPFIND", davBase(plain), { headers: { ...davAuth(plain), Depth: "0" }, timeout: 20000, again: true });
          if (!(ok2xx(r) || r.status === 207)) throw failure(t, r);
          result.textContent = t("upTestOk");
        } else {
          const qq = await httpRequest(plain, testPdf(), []);
          const r = await request(qq.method, qq.url, { headers: qq.headers, body: qq.body, timeout: 30000 });
          if (!ok2xx(r)) throw failure(t, r);
          result.textContent = t("upTestSent", { status: r.status });
        }
      } catch (e) { result.textContent = e.message; result.classList.add("err"); }
    }
    const body = h("div", { class: "upsheet" },
      h("p", { class: "muted", text: t("upIntro") }),
      seg(t("upTitle"), c.target, [["off", t("upOff")], ["webdav", "WebDAV"], ["http", "HTTP"]], (v) => { c.target = v; note.hidden = true; result.hidden = true; paint(); }),
      davBox, httpBox, consent, secretOk, note, testBtn, result, cors);
    paint();
    if (lost.length) { note.textContent = t("errSecret"); note.hidden = false; }
    const valid = () => {
      if (c.target === "off") return true;
      const why = !/^https:\/\//i.test(c[c.target].url.trim()) ? t("upNeedHttps")
        : c.target === "http" && q.body === "json" && !tplCheck() ? t("upJsonBad", { error: jsonError(q.json) }) : !c.consent || (hasSecret() && !c.secretOk) ? t("upNeedConsent") : "";
      note.textContent = why; note.hidden = !why;
      if (why) note.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return !why;
    };
    const v = await modal({ title: t("upTitle"), body, size: "l", wide: true, buttons: [{ label: t("upSave"), kind: "primary", value: true, icon: "check", validate: valid }] });
    if (!v) return false;
    if (!hasSecret()) c.secretOk = false;
    for (const k of ["webdav", "http"]) for (const f of SECRETS[k]) c[k][f] = !c[k][f] && lost.some(([a, b]) => a === k && b === f) ? stored[k][f] : await seal(c[k][f]);
    c.v = 2;
    window.Store.set("upload", c);
    return true;
  }

  window.Upload = {
    active,
    photos: () => { const c = load(); return active() && !!c[c.target].photos && !(c.target === "http" && c.http.body === "file"); },
    // for the settings row: "Off" or "WebDAV · cloud.example.com"
    label: (t) => { const c = load(); return active() ? (c.target === "webdav" ? "WebDAV" : "HTTP") + " · " + host(c[c.target].url) : t("upOff"); },
    upload, edit,
  };
})();
