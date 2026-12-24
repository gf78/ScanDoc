// pdf-worker.js – starts pdf.js' worker, with what older phone browsers lack.
import "../vendor/pdfjs/pdf.worker.min.mjs";
if (!Math.sumPrecise) Math.sumPrecise = (list) => { let s = 0; for (const x of list) s += x; return s; };
