// Pod interface: the control panel connected to the real pod, through the
// server's WebSocket and the C CAN bridge (see docs/protocol.md).

startPanel({ pod: createRealPod(), source: "pod-interface" });
