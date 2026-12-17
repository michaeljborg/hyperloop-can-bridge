// Logs: a terminal view of the ground station log.
//
// Shows the shared log (see log-store.js), follows new lines live, and, for
// the real pod, also connects to the server's WebSocket and logs everything it
// receives, so CAN bridge traffic appears here too. The simulator has its own
// log and no server connection.

(function () {
  const output = document.getElementById("output");
  const terminal = document.getElementById("terminal");
  const clearButton = document.getElementById("clearLogs");

  const pad = (n, w = 2) => String(n).padStart(w, "0");
  function stamp(t) {
    const d = new Date(t);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }

  // Keep following the newest line unless the reader has scrolled up.
  const atBottom = () => terminal.scrollHeight - terminal.scrollTop - terminal.clientHeight < 24;

  function render(line) {
    const row = document.createElement("div");
    row.className = "term__line";
    row.dataset.level = line.level;
    const parts = [
      ["term__time", stamp(line.t)],
      ["term__level", line.level.padEnd(5)],
      ["term__source", line.source.padEnd(13)],
      ["term__text", line.text],
    ];
    for (const [cls, text] of parts) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      row.append(span);
    }
    return row;
  }

  function append(line) {
    const follow = atBottom();
    output.append(render(line));
    while (output.childElementCount > 2000) output.firstElementChild.remove();
    if (follow) terminal.scrollTop = terminal.scrollHeight;
  }

  function showAll() {
    output.replaceChildren(...qhLog.all().map(render));
    terminal.scrollTop = terminal.scrollHeight;
  }

  function add(level, source, text) {
    append(qhLog.add(level, source, text));
  }

  clearButton.addEventListener("click", () => {
    qhLog.clear();
    output.replaceChildren();
  });

  qhLog.subscribe(append, () => output.replaceChildren());
  showAll();

  // ---------- Server WebSocket ----------

  function levelFor(data) {
    if (data === "Success") return "OK";
    if (data === "Fail") return "ERROR";
    try {
      JSON.parse(data);
      return "DATA";
    } catch {
      return "INFO";
    }
  }

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${location.host}`);
    ws.addEventListener("open", () => add("OK", "websocket", `Connected to ${location.host}`));
    ws.addEventListener("message", async (e) => {
      const data = typeof e.data === "string" ? e.data : await e.data.text();
      // CAN frames go to the CAN dumps page, not the log
      if (data.startsWith('{"type":"can"')) {
        const message = qhProtocol.parse(data);
        if (message.type === "can") qhCan.add(message.frame);
        return;
      }
      add(levelFor(data), "websocket", `Received: ${data}`);
    });
    ws.addEventListener("close", () => {
      add("WARN", "websocket", "Disconnected from the server. Retrying in 5 s.");
      setTimeout(connect, 5000);
    });
  }
  // The simulator never talks to the server.
  if (!qhMode.sim) connect();
})();
