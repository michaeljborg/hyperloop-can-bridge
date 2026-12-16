// Real pod: a pod connection over the server's WebSocket.
//
// Commands go to server/index.js, which relays them to the C CAN bridge; the
// bridge's replies and readings come back the same way (see docs/protocol.md).
// Reconnects by itself if the server goes away.

window.createRealPod = function createRealPod() {
  const RETRY_MS = 3000;
  const listeners = { message: [], status: [] };
  let ws = null;
  let status = { connected: false, text: "Connecting to the server" };

  function setStatus(next) {
    status = next;
    listeners.status.forEach((fn) => fn(status));
  }

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${protocol}//${location.host}`);
    ws.addEventListener("open", () => setStatus({ connected: true }));
    ws.addEventListener("message", async (e) => {
      const text = typeof e.data === "string" ? e.data : await e.data.text();
      listeners.message.forEach((fn) => fn(text));
    });
    ws.addEventListener("close", () => {
      setStatus({ connected: false, text: "Server disconnected" });
      setTimeout(connect, RETRY_MS);
    });
  }
  connect();

  return {
    kind: "real",
    // The bridge reports readings every 10 s today; allow for that.
    dataTimeout: 12000,

    onMessage: (fn) => listeners.message.push(fn),
    onStatus(fn) {
      listeners.status.push(fn);
      fn(status);
    },

    // Returns false if the command could not be sent at all.
    send(text) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      ws.send(text);
      return true;
    },
  };
};
