// device.js – what ScanDoc asks of the device: the screen stays on while
// scanning, storage that is not cleared, the number on the app's icon.
// All of it is optional: a browser without it leaves it out.
(function () {
  "use strict";

  const App = window.App;

  // ------------------------------------------------------------ the screen stays on
  // awake(why, on, ms): while there is at least one reason. ms: the reason
  // ends by itself (a camera left open must not drain the battery). The
  // browser drops the lock when the app is hidden: asked for again after
  const why = new Map();
  let lock = null, asking = false;
  async function sync() {
    if (!navigator.wakeLock || asking) return;
    const want = () => why.size > 0 && !document.hidden;
    if (want() === !!lock) return;
    if (!want()) { const l = lock; lock = null; l.release().catch(() => {}); return; }
    asking = true;
    let failed = false;
    try {
      const l = await navigator.wakeLock.request("screen");
      l.addEventListener("release", () => { if (lock === l) lock = null; });
      lock = l;
    } catch { failed = true; } // low battery, or not allowed
    asking = false;
    if (!failed) sync(); // the reason may be gone by now
  }
  function awake(k, on, ms) {
    clearTimeout(why.get(k));
    if (on) why.set(k, ms ? setTimeout(() => awake(k, false), ms) : 0); else why.delete(k);
    sync();
  }
  document.addEventListener("visibilitychange", sync);

  // ------------------------------------------------------------ storage
  // once there is something to lose: do not clear it under pressure
  let asked = false;
  function keepStorage() {
    if (asked || !navigator.storage || !navigator.storage.persist) return;
    asked = true;
    navigator.storage.persist().catch(() => {});
  }

  // ------------------------------------------------------------ the app's icon
  // the pages not saved yet, of all windows (installed app on a computer; no
  // permission is asked for it where the system wants one)
  async function badge() {
    if (!navigator.setAppBadge) return;
    const n = await Store.unsaved();
    try { await (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()); } catch { /* not allowed */ }
  }

  Object.assign(App, { awake, keepStorage, badge });
})();
