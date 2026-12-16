// Simulated pod: a pod connection that runs entirely in the browser.
//
// It speaks the same messages as the real pod (see docs/protocol.md): it
// takes state commands, replies "Success" after a short delay, and streams
// `readings` ten times a second from simple physics. Two controls create
// failures on purpose: cutting the link, and ignoring the next command.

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
      if (linkCut) return true;
      if (ignoreNext) {
        ignoreNext = false;
        ignoreUsed.forEach((fn) => fn());
        return true;
      }
      setTimeout(() => {
        if (state === "INIT") newRun();
        else pod.state = state;
        emit("Success");
      }, state === "FAULT" ? 150 : 300 + Math.random() * 600);
      return true;
    },

    // Failures on purpose, for the simulator's header buttons
    controls: {
      setLinkCut: (on) => (linkCut = on),
      ignoreNextCommand: (on) => (ignoreNext = on),
      onIgnoreUsed: (fn) => ignoreUsed.push(fn),
    },
  };
};
