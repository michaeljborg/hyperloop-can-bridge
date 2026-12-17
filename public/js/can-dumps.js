// CAN dumps: live traffic on the pod's three CAN buses, one tab per bus.
//
// Real pod: the C bridge forwards every frame it sends or receives through
// the server's WebSocket (see docs/protocol.md). Simulator: the simulated pod
// on the Pod interface page posts the same frames to this page.

(function () {
  const MAX = 2000; // frames kept per bus
  const BUSES = ["states", "sensors", "internal"];
  const frames = { states: [], sensors: [], internal: [] };
  let active = "states";
  let paused = false;

  const output = document.getElementById("output");
  const terminal = document.getElementById("terminal");
  const tabs = [...document.querySelectorAll(".bus")];
  const pauseButton = document.getElementById("pauseDumps");

  output.dataset.empty = qhMode.sim
    ? "No frames yet. The simulated pod runs on the Pod interface page: open it in another tab to see its traffic here."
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
    output.replaceChildren(...frames[active].map(render));
    terminal.scrollTop = terminal.scrollHeight;
  }

  function updateCounts() {
    for (const tab of tabs) tab.querySelector(".bus__count").textContent = frames[tab.dataset.bus].length.toLocaleString();
  }

  function addFrame(frame) {
    if (!BUSES.includes(frame.bus)) return;
    const list = frames[frame.bus];
    list.push(frame);
    if (list.length > MAX) list.shift();

    // Show the interface names the bridge actually uses (can0 or vcan0, ...)
    const tab = tabs.find((t) => t.dataset.bus === frame.bus);
    if (frame.ifname) tab.querySelector(".bus__if").textContent = frame.ifname;

    if (frame.bus === active && !paused) {
      const follow = atBottom();
      output.append(render(frame));
      while (output.childElementCount > MAX) output.firstElementChild.remove();
      if (follow) terminal.scrollTop = terminal.scrollHeight;
    }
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
    frames[active].length = 0;
    output.replaceChildren();
    updateCounts();
  });

  // ---------- Frame sources ----------

  if (qhMode.sim) {
    if ("BroadcastChannel" in window) {
      new BroadcastChannel(qhMode.storageKey("can")).addEventListener("message", (e) => addFrame(e.data));
    }
    return;
  }

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${location.host}`);
    ws.addEventListener("message", async (e) => {
      const text = typeof e.data === "string" ? e.data : await e.data.text();
      const message = qhProtocol.parse(text);
      if (message.type === "can") addFrame(message.frame);
    });
    ws.addEventListener("close", () => setTimeout(connect, 3000));
  }
  connect();
})();
