// CAN frames kept for this tab, for the CAN dumps page.
//
// Every page that sees CAN traffic adds it here: the simulated pod in
// simulator mode, and in real mode any page connected to the server (pod
// interface, Logs, CAN dumps). Frames are kept in sessionStorage, so the CAN
// dumps page shows the whole run even if you open it afterwards. Each tab
// keeps its own; each mode keeps its own (see mode.js).

(function () {
  const KEY = qhMode.storageKey("can");
  const MAX = 2000; // per bus
  const BUSES = ["states", "sensors", "internal"];
  const frames = { states: [], sensors: [], internal: [] };
  const listeners = [];
  let dirty = false;

  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY)) || {};
    for (const bus of BUSES) if (Array.isArray(saved[bus])) frames[bus].push(...saved[bus]);
  } catch {
    // Nothing saved, or storage blocked
  }

  // Saving thousands of frames on every one would be slow: save every few
  // seconds, and always when leaving the page.
  function save() {
    if (!dirty) return;
    dirty = false;
    try {
      sessionStorage.setItem(KEY, JSON.stringify(frames));
    } catch {
      // Storage full or blocked: frames stay on this page only.
    }
  }
  setInterval(save, 3000);
  window.addEventListener("pagehide", save);

  window.qhCan = {
    BUSES,
    add(frame) {
      const list = frames[frame.bus];
      if (!list) return;
      list.push(frame);
      if (list.length > MAX) list.splice(0, list.length - MAX);
      dirty = true;
      listeners.forEach((fn) => fn(frame));
    },
    // The bus's frames, oldest first (the same array each time)
    all: (bus) => frames[bus],
    clear(bus) {
      frames[bus].length = 0;
      dirty = true;
      save();
    },
    // Called with each new frame added on this page
    subscribe: (fn) => listeners.push(fn),
  };
})();
