// Simulated pod: a pod connection that runs entirely in the browser.
//
// It speaks the same messages as the real pod (see docs/protocol.md): it
// takes state commands, replies "Success" after a short delay, and streams
// `readings` ten times a second from simple physics. Two controls create
// failures on purpose: cutting the link, and ignoring the next command.
//
// It also plays the CAN traffic the real bridge would see (state frames and
// follower answers, sensor requests and packets, an internal heartbeat) and
// keeps it for the CAN dumps page (see can-store.js).
//
// In simulator mode the pod runs on every page, not just the pod interface:
// its state is saved for this tab, so a run keeps going while you look at
// CAN dumps, Logs or Settings. Each tab is its own simulation.

window.createSimPod = function createSimPod() {
  const TRACK_LENGTH = 1000; // m

  const initial = () => ({
    state: "INIT",
    v: 0, // m/s
    x: 0, // m
    batteryTemp: 28,
    motorTemp: 35,
    airTemp: 24,
    batteryVoltage: 52,
    tankPressure: 820,
  });
  let pod = initial();
  // Temperatures and voltage carry over between runs; position and tank reset.
  const newRun = () => Object.assign(pod, { state: "INIT", v: 0, x: 0, tankPressure: 820 });

  const listeners = { message: [], status: [] };
  const emit = (text) => listeners.message.forEach((fn) => fn(text));

  let linkCut = false;
  let ignoreNext = false;
  const ignoreUsed = []; // called when an ignored command has been dropped

  // ---------- CAN traffic, for the CAN dumps page ----------

  const IFNAMES = { states: "can0", sensors: "can1", internal: "can2" };
  const hex = (bytes) => bytes.map((b) => (b & 0xff).toString(16).padStart(2, "0").toUpperCase()).join("");
  const le16 = (value) => {
    const v = Math.round(value) & 0xffff;
    return [v & 0xff, v >> 8];
  };

  function frame(bus, dir, id, bytes) {
    // A cut link means nothing comes back from the pod.
    if (dir === "rx" && linkCut) return;
    qhCan.add({
      type: "can", bus, ifname: IFNAMES[bus], dir, id: id.toString(16).toUpperCase().padStart(8, "0"),
      ext: true, fd: true, len: bytes.length, data: hex(bytes), t: Date.now(),
    });
  }

  // Each second, like the bridge: a sensor request and the follower's 4 packets
  // (placeholder layout from main_can.c), and a heartbeat on the internal bus.
  let heartbeat = 0;

  // ---------- Saved state, so the pod keeps running across pages ----------

  const SAVE_KEY = qhMode.storageKey("pod");

  function save() {
    try {
      sessionStorage.setItem(SAVE_KEY, JSON.stringify({ pod, linkCut, ignoreNext, heartbeat, savedAt: Date.now() }));
    } catch {
      // Storage blocked: the pod starts over on the next page.
    }
  }

  // Carry on from the saved state, catching up on the moment between pages.
  function restore() {
    let saved;
    try {
      saved = JSON.parse(sessionStorage.getItem(SAVE_KEY));
    } catch {
      saved = null;
    }
    if (!saved) return;
    Object.assign(pod, saved.pod);
    linkCut = Boolean(saved.linkCut);
    ignoreNext = Boolean(saved.ignoreNext);
    heartbeat = saved.heartbeat || 0;
    for (let gap = Math.min((Date.now() - saved.savedAt) / 1000, 600); gap > 0; gap -= 0.1) step(Math.min(gap, 0.1));
  }

  restore();
  window.addEventListener("pagehide", save);

  setInterval(() => {
    frame("sensors", "tx", qhProtocol.SENSOR_REQUEST, [0]);
    setTimeout(() => {
      const temps = [pod.motorTemp, pod.batteryTemp, pod.airTemp, pod.airTemp].flatMap((t) => le16(t * 10));
      frame("sensors", "rx", 0x0000ff81, temps);
      frame("sensors", "rx", 0x0000ff82, [...le16(pod.tankPressure), ...le16(101), 0, 0, 0, 0]);
      frame("sensors", "rx", 0x0000ff83, [0, 0, 0, 0, 0, 0, 0, 0]);
      frame("sensors", "rx", 0x0000ff84, [0, 0, 0, 0, 0, 0, 0, 0]);
    }, 15);
    frame("internal", "rx", 0x00002000, [heartbeat++ & 0xff]);
  }, 1000);

  function step(dt) {
    const id = pod.state;
    const toward = (value, target, rate) =>
      value + Math.sign(target - value) * Math.min(Math.abs(target - value), rate * dt);

    // Motion
    if (id === "LAUNCH") pod.v = Math.min(pod.v + 3.2 * dt, 45);
    else if (id === "COAST") pod.v = Math.max(pod.v - 0.15 * dt, 0);
    else if (id === "BRAKE") pod.v = Math.max(pod.v - 4 * dt, 0);
    else if (id === "CRAWL") pod.v = toward(pod.v, pod.x < TRACK_LENGTH - 5 ? 1.5 : 0, 1);
    else if (id === "FAULT") pod.v = Math.max(pod.v - 7 * dt, 0);
    else pod.v = toward(pod.v, 0, 4);

    pod.x = Math.min(pod.x + pod.v * dt, TRACK_LENGTH);
    if (pod.x >= TRACK_LENGTH) pod.v = 0;

    // Thermal, electrical and pneumatic
    const driving = id === "LAUNCH";
    pod.motorTemp = toward(pod.motorTemp, driving ? 95 : 35, driving ? 2.4 : 0.35);
    pod.batteryTemp = toward(pod.batteryTemp, driving ? 70 : 28, driving ? 0.9 : 0.1);
    pod.airTemp = toward(pod.airTemp, 24 + pod.v * 0.25, 0.4);
    pod.batteryVoltage = toward(pod.batteryVoltage, driving ? 47 : 52, driving ? 0.6 : 0.3);
    if ((id === "BRAKE" || id === "FAULT") && pod.v > 0) pod.tankPressure = Math.max(pod.tankPressure - 22 * dt, 300);
  }

  // Physics and readings, ten times a second
  setInterval(() => {
    step(0.1);
    save();
    if (linkCut) return;
    emit(
      qhProtocol.encodeReadings({
        speed: pod.v * 3.6,
        distance: pod.x,
        motorTemp: pod.motorTemp,
        batteryTemp: pod.batteryTemp,
        airTemp: pod.airTemp,
        batteryVoltage: pod.batteryVoltage,
        tankPressure: pod.tankPressure,
      })
    );
  }, 100);

  return {
    kind: "sim",
    dataTimeout: 1000, // readings arrive every 100 ms

    onMessage: (fn) => listeners.message.push(fn),
    onStatus(fn) {
      listeners.status.push(fn);
      fn({ connected: true });
    },

    // Commands are always "sent"; a cut link or an ignored command simply
    // never gets a reply, like a real pod that has gone quiet.
    send(text) {
      const state = qhProtocol.stateFromCommand(text);
      if (!state) return true;
      const canId = qhProtocol.CAN_STATE_IDS[text];
      if (canId) frame("states", "tx", canId, text === "READY" ? [0, 0, 0, 0] : [0]);
      if (linkCut) return true;
      if (ignoreNext) {
        ignoreNext = false;
        ignoreUsed.forEach((fn) => fn());
        return true;
      }
      setTimeout(() => {
        if (state === "INIT") newRun();
        else pod.state = state;
        if (canId) frame("states", "rx", canId + 1, [0]); // follower 1 accepts
        emit("Success");
      }, state === "FAULT" ? 150 : 300 + Math.random() * 600);
      return true;
    },

    // Failures on purpose, for the simulator's header buttons
    controls: {
      setLinkCut: (on) => (linkCut = on),
      ignoreNextCommand: (on) => (ignoreNext = on),
      get linkCut() {
        return linkCut;
      },
      get ignoringNext() {
        return ignoreNext;
      },
      onIgnoreUsed: (fn) => ignoreUsed.push(fn),
    },
  };
};

// In simulator mode every page runs the tab's simulated pod.
if (qhMode.sim) window.qhSimPod = createSimPod();
