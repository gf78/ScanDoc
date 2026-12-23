// scan-worker.js – makes the pages (scan.js' page) off the main thread.
// In: { n, job }; out: { n, res } or { n, error }.
"use strict";
importScripts("scan.js");
self.onmessage = async (ev) => {
  const { n, job } = ev.data;
  try { self.postMessage({ n, res: await self.Scan.page(job) }); } catch (e) { self.postMessage({ n, error: String((e && e.message) || e) }); }
};
