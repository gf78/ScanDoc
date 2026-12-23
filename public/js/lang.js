// lang.js – runs first, before the page is drawn: picks the language
// (English unless set or the device says German) and points the page's
// language, title and manifest at it. app.js reads SCANDOC_LANG.
(function () {
  "use strict";
  // never inside another site's page (a host like GitHub Pages cannot send
  // frame-ancestors, and a <meta> tag cannot say it): nothing is shown there
  if (window.top !== window.self) { window.stop(); document.documentElement.replaceChildren(); return; }
  let set = "auto";
  try { set = JSON.parse(localStorage.getItem("scandoc.lang")) || "auto"; } catch { /* private mode */ }
  const nav = navigator.language || "", all = navigator.languages || [];
  const lang = set === "de" || set === "en" ? set : /^de\b/i.test(nav) || (all.some((l) => /^de\b/i.test(l)) && !/^en\b/i.test(nav)) ? "de" : "en";
  window.SCANDOC_LANG = lang;
  document.documentElement.lang = lang;
  if (lang !== "de") return;
  document.title = "ScanDoc – Dokumente scannen als PDF, privat und offline";
  const man = document.querySelector('link[rel="manifest"]');
  if (man) man.href = "manifest.de.webmanifest";
})();
