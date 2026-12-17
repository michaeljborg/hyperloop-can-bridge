// CAN dumps: traffic on the pod's three CAN buses, one tab per bus.
//
// Frames come from can-store.js, which keeps everything this tab has seen:
// the whole run shows here even if this page is opened afterwards.
// Real pod: the C bridge forwards every frame it sends or receives through
// the server's WebSocket (see docs/protocol.md), and this page listens too.
// Simulator: the tab's simulated pod, which runs on every simulator page.

(function () {
  const MAX = 2000; // lines shown
  let active = "states";
  let paused = false;

  const output = document.getElementById("output");
  const terminal = document.getElementById("terminal");
  const tabs = [...document.querySelectorAll(".bus")];
  const pauseButton = document.getElementById("pauseDumps");

  output.dataset.empty = qhMode.sim
    ? "No frames yet on this bus."
    : "No frames yet. They appear here while the CAN bridge is running and connected to the server.";

  const pad = (n, w = 2) => String(n).padStart(w, "0");
  function stamp(t) {
    const d = new Date(t);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }

  // 15:12:03.412  TX  00001000  [1]   00                       State LAUNCH
  function render(frame) {
    const row = document.createElement("div");
    row.className = "frame";
    row.dataset.dir = frame.dir;
    const data = (frame.data.match(/../g) || []).join(" ");
    const parts = [
      ["frame__time", stamp(frame.t) + "  "],
      ["frame__dir", frame.dir.toUpperCase() + "  "],
      ["frame__id", frame.id.padStart(8) + "  "],
      ["frame__len", `[${frame.len}]`.padEnd(5) + " "],
      ["frame__data", data.padEnd(24) + "  "],
      ["frame__label", qhProtocol.describeFrame(frame)],
    ];
    for (const [cls, text] of parts) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      row.append(span);
    }
    return row;
  }

  const atBottom = () => terminal.scrollHeight - terminal.scrollTop - terminal.clientHeight < 24;

  function showActive() {
    output.replaceChildren(...qhCan.all(active).slice(-MAX).map(render));
    terminal.scrollTop = terminal.scrollHeight;
  }

  function updateCounts() {
    for (const tab of tabs) {
      const list = qhCan.all(tab.dataset.bus);
      tab.querySelector(".bus__count").textContent = list.length.toLocaleString();
      // Show the interface names actually in use (can0 or vcan0, ...)
      const last = list[list.length - 1];
      if (last && last.ifname) tab.querySelector(".bus__if").textContent = last.ifname;
    }
  }

  function showFrame(frame) {
    if (frame.bus !== active || paused) return;
    const follow = atBottom();
    output.append(render(frame));
    while (output.childElementCount > MAX) output.firstElementChild.remove();
    if (follow) terminal.scrollTop = terminal.scrollHeight;
  }

  // Counts are redrawn a few times a second rather than on every frame.
  setInterval(updateCounts, 250);

  // ---------- Controls ----------

  function select(tab) {
    active = tab.dataset.bus;
    for (const t of tabs) {
      const selected = t === tab;
      t.setAttribute("aria-selected", String(selected));
      t.tabIndex = selected ? 0 : -1;
    }
    terminal.setAttribute("aria-labelledby", tab.id);
    showActive();
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => select(tab));
    // Arrow keys move between the bus tabs
    tab.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
      next.focus();
      select(next);
    });
  }

  // While paused, frames are still collected; resuming shows them.
  pauseButton.addEventListener("click", () => {
    paused = !paused;
    pauseButton.setAttribute("aria-pressed", String(paused));
    pauseButton.textContent = paused ? "Resume" : "Pause";
    if (!paused) showActive();
  });

  document.getElementById("clearDumps").addEventListener("click", () => {
    qhCan.clear(active);
    output.replaceChildren();
    updateCounts();
  });

  // ---------- Frame sources ----------

  qhCan.subscribe(showFrame);
  updateCounts();
  showActive();

  // Simulator: the tab's simulated pod adds frames by itself.
  if (qhMode.sim) return;

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${location.host}`);
    ws.addEventListener("message", async (e) => {
      const text = typeof e.data === "string" ? e.data : await e.data.text();
      const message = qhProtocol.parse(text);
      if (message.type === "can") qhCan.add(message.frame);
    });
    ws.addEventListener("close", () => setTimeout(connect, 3000));
  }
  connect();
})();
