// Real or simulator mode, for every page.
//
// Every page exists twice: at its usual address for the real pod, and under
// /sim for the simulator (/sim, /sim/pod-interface, /sim/logs, /sim/settings).
// Both serve the same HTML. This script, loaded in each page's <head>, works
// out the mode from the address so that:
//
// - links stay in the current mode,
// - the Simulator switch in the header moves to the same page in the other mode,
// - logs and limits are stored separately for each mode (qhMode.storageKey),
// - simulator pages are clearly marked.

(function () {
  const path = location.pathname;
  const sim = path === "/sim" || path.startsWith("/sim/");
  const toSim = (p) => "/sim" + (p === "/" ? "" : p);
  const toReal = (p) => p.replace(/^\/sim/, "") || "/";

  document.documentElement.dataset.mode = sim ? "sim" : "real";

  window.qhMode = {
    sim,
    // localStorage key for this mode, e.g. "qh-log" or "qh-sim-log"
    storageKey: (name) => (sim ? `qh-sim-${name}` : `qh-${name}`),
  };

  document.addEventListener("DOMContentLoaded", () => {
    if (sim) {
      document.title = `Simulator: ${document.title}`;
      // Keep page links inside the simulator
      for (const a of document.querySelectorAll("a[href^='/']:not([data-mode-link])")) {
        a.setAttribute("href", toSim(a.getAttribute("href")));
      }
      const badge = document.createElement("span");
      badge.className = "sim-badge";
      badge.textContent = "Simulation";
      document.getElementById("headerTools").prepend(badge);
    }

    const toggle = document.getElementById("modeSwitch");
    toggle.setAttribute("aria-checked", String(sim));
    toggle.addEventListener("click", () => {
      location.href = (sim ? toReal(path) : toSim(path)) + location.search;
    });
  });
})();
