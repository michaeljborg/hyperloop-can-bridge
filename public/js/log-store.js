// Shared log for the ground station.
//
// Any page can add a line with qhLog.add(level, source, text). Lines are kept
// in localStorage (the last 2,000) so the Logs page can show what happened
// before it was opened, and are broadcast live to Logs pages in other tabs.
//
// Levels: INFO, OK, WARN, ERROR, DATA (periodic readings).

(function () {
  const KEY = qhMode.storageKey("log"); // separate logs for the real pod and the simulator
  const MAX = 2000;
  const channel = "BroadcastChannel" in window ? new BroadcastChannel(KEY) : null;

  function read() {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || [];
    } catch {
      return [];
    }
  }

  function write(lines) {
    try {
      localStorage.setItem(KEY, JSON.stringify(lines.slice(-MAX)));
    } catch {
      // Storage full or blocked: the line is still broadcast live.
    }
  }

  // Several tabs can add lines at the same moment. Each change is a read,
  // modify and write of one stored list, so changes take a cross-tab lock
  // (Web Locks) and run one at a time; otherwise one tab's line could
  // overwrite another's.
  function locked(change) {
    if (navigator.locks) navigator.locks.request(KEY, () => change());
    else change();
  }

  window.qhLog = {
    // Returns the line straight away; storing it may finish a moment later.
    add(level, source, text) {
      const line = { t: Date.now(), level, source, text };
      locked(() => {
        const lines = read();
        lines.push(line);
        write(lines);
      });
      if (channel) channel.postMessage({ line });
      return line;
    },
    // Oldest first, by time (tabs can store lines slightly out of order)
    all: () => read().sort((a, b) => a.t - b.t),
    clear() {
      locked(() => write([]));
      if (channel) channel.postMessage({ clear: true });
    },
    // Lines and clears from other tabs
    subscribe(onLine, onClear) {
      if (!channel) return;
      channel.addEventListener("message", (e) => {
        if (e.data.clear) onClear();
        else if (e.data.line) onLine(e.data.line);
      });
    },
  };
})();
