// The master control panel, shared by the pod interface and the simulator.
//
// The panel knows nothing about where the pod is. It is given a pod
// connection (js/pods/real-pod.js or js/pods/sim-pod.js) with this shape:
//
//   kind          "real" or "sim"
//   dataTimeout   ms without readings or replies before the link counts as lost
//   send(text)    send a command; false if it could not be sent at all
//   onMessage(fn) fn(text) for every message from the pod
//   onStatus(fn)  fn({ connected, text }) when the connection itself changes
//
// Messages are parsed with js/protocol.js (see docs/protocol.md).
//
// Usage: startPanel({ pod, source }) fills <main id="panel">. `source` is the
// name used in the shared log.

window.startPanel = function startPanel({ pod, source }) {
  // ---------- States ----------

  const SEQUENCE = [
    { id: "INIT", name: "Init", what: "Pod powered on and running self-checks." },
    { id: "TRACK_MOUNTING", name: "Track mounting", what: "Pod is being placed on the track. Crew may handle it." },
    { id: "SAFE_TO_APPROACH", name: "Safe to approach", what: "Propulsion and brakes are inert. Crew can work near the pod." },
    { id: "READY_TO_LAUNCH", name: "Ready to launch", what: "Pod is armed. Clear the track before launching." },
    { id: "LAUNCH", name: "Launch", what: "Propulsion on and accelerating. Proceed to Coast at target speed." },
    { id: "COAST", name: "Coast", what: "Propulsion off. The pod is rolling." },
    { id: "BRAKE", name: "Brake", what: "Brakes applied. The pod is slowing down." },
    { id: "CRAWL", name: "Crawl", what: "Moving slowly toward the end of the track." },
    { id: "DESTINATION_REACHED", name: "Destination reached", what: "The pod has stopped. The run is complete." },
  ];
  const FAULT = { id: "FAULT", name: "Fault", what: "Emergency stop pressed. Emergency brakes on, propulsion cut." };
  const INIT = SEQUENCE[0];
  const SAFE_INDEX = SEQUENCE.findIndex((s) => s.id === "SAFE_TO_APPROACH");
  const SAFE_STATES = ["INIT", "TRACK_MOUNTING", "SAFE_TO_APPROACH", "DESTINATION_REACHED"];
  const RUNNING_STATES = ["LAUNCH", "COAST", "BRAKE", "CRAWL"];

  // ---------- Limits (set on the Settings page, see limits.js) ----------

  const LIMITS = qhLimits.load();
  const TRACK_LENGTH = 1000; // m
  const BRAKE_DECEL = 4; // m/s², what Brake achieves
  const BRAKE_MARGIN = 20; // m kept clear before the end of the track
  const COMMAND_TIMEOUT = 2000; // ms to wait for the pod to reply to a command
  const MIN_TANK_FOR_LAUNCH = 700; // kPa

  // ---------- What the panel knows ----------

  // Run state, as confirmed by the pod
  // stateSince is a Date.now() time so it still makes sense after a page change
  const run = { index: 0, fault: false, stateSince: Date.now(), topSpeed: 0, runTime: 0 };
  // Latest readings from the pod; null until the pod has sent them
  const readings = {
    speed: null, // km/h
    distance: null, // m
    motorTemp: null,
    batteryTemp: null,
    airTemp: null,
    batteryVoltage: null,
    tankPressure: null,
  };
  let lastData = performance.now(); // last reply or readings from the pod
  let gotData = false;
  let connection = { connected: false };

  const state = () => (run.fault ? FAULT : SEQUENCE[run.index]);
  const nextState = () => (run.fault ? SEQUENCE[SAFE_INDEX] : SEQUENCE[run.index + 1] || null);
  const has = (key) => readings[key] != null;
  const dataAge = () => performance.now() - lastData;
  const linkLost = () => !connection.connected || dataAge() > pod.dataTimeout;

  // The last position at which Brake can still stop the pod before the end.
  function brakePoint() {
    const v = (readings.speed || 0) / 3.6;
    return TRACK_LENGTH - BRAKE_MARGIN - (v * v) / (2 * BRAKE_DECEL);
  }

  // ---------- Markup ----------

  const main = document.getElementById("panel");
  main.innerHTML = `
    <div class="cp__left">
      <button class="cp__stop" type="button" id="emergencyStop">Emergency stop</button>
      <section class="face cp__control" id="control" aria-labelledby="currentLabel">
        <div class="current__head">
          <h2 class="face__label" id="currentLabel">Current state</h2>
          <span class="face__label">In state <span class="current__time" id="stateTime">00:00</span></span>
        </div>
        <div class="current">
          <p class="current__name" id="currentName">Init</p>
          <p class="current__what" id="currentWhat"></p>
        </div>
        <div class="next">
          <span class="face__label">Next</span>
          <span class="next__name" id="nextName">Track mounting</span>
        </div>
        <div class="actions">
          <button class="proceed" type="button" id="proceed">Proceed to track mounting</button>
          <button class="cancel" type="button" id="cancel" hidden>Cancel</button>
        </div>
        <ol class="sequence" id="sequence" aria-label="Run sequence"></ol>
        <!-- Shown instead of the sequence at Ready to launch -->
        <div class="checklist" id="checklist" hidden>
          <p class="checklist__title">Launch checklist</p>
          <ul class="checklist__items">
            <li id="ckTank"></li>
            <li id="ckLink"></li>
            <li id="ckBattery"></li>
            <li id="ckWarnings"></li>
            <li id="ckMotor"></li>
            <li id="ckTrack"><label><input type="checkbox" id="trackClear" /> Track is clear</label></li>
          </ul>
        </div>
      </section>
      <section class="face cp__log" aria-labelledby="logLabel">
        <h2 class="face__label" id="logLabel">Confirmations</h2>
        <ol class="entries" id="log" aria-live="polite" data-empty="No commands sent yet"></ol>
      </section>
    </div>

    <section class="face cp__warnings" id="warningsBox" aria-labelledby="warningsLabel">
      <div class="warnings__head">
        <h2 class="face__label" id="warningsLabel">Critical warnings</h2>
        <p class="link" id="link" role="status">
          <span class="link__dot" aria-hidden="true"></span><span id="linkText">Connecting</span>
        </p>
        <span class="warnings__count" id="warningsCount"></span>
      </div>
      <ul class="warnings" id="warnings" role="alert"></ul>
    </section>

    <section class="face cp__speed" aria-labelledby="speedLabel">
      <h2 class="face__label" id="speedLabel">Speed</h2>
      <p class="big"><span class="big__value" id="speed">0</span><span class="big__unit">km/h</span></p>
      <svg class="speed-chart" viewBox="0 0 600 120" preserveAspectRatio="none" role="img" aria-label="Speed over the last 30 seconds">
        <line id="speedLimitLine" x1="0" x2="600" stroke="#a6192e" stroke-width="1.5" stroke-dasharray="6 6" vector-effect="non-scaling-stroke" />
        <polyline id="speedLine" fill="none" stroke="#0b2a44" stroke-width="3" vector-effect="non-scaling-stroke" points="" />
      </svg>
    </section>

    <section class="face cp__trip" aria-labelledby="tripLabel">
      <h2 class="face__label" id="tripLabel">Trip</h2>
      <p class="big"><span class="big__value" id="distance">0</span><span class="big__unit">m</span></p>
      <div class="track" aria-hidden="true">
        <span class="track__rail"></span>
        <span class="track__end" style="left: 0"></span>
        <span class="track__end" style="right: 0"></span>
        <span class="track__brake" id="brakeZone" hidden></span>
        <span class="track__pod" id="trackPod" style="left: 25px">
          <!-- Side view of the pod: flat underside, centred on the rail, nose to the right (direction of travel) -->
          <svg viewBox="0 0 50 28" width="50" height="28">
            <path class="track__pod-body" d="M5 6 H28 C39 6 46 13 48 22 H5 Q2 22 2 19 V9 Q2 6 5 6 Z" />
            <path class="track__pod-window" d="M27 10 H31 C35.5 10.5 39 13.5 41 17 H27 Z" />
          </svg>
        </span>
      </div>
      <div class="track__labels"><span>Start</span><span>${TRACK_LENGTH.toLocaleString()} m</span></div>
      <dl class="readout">
        <dt>Run time</dt><dd id="runTime">00:00</dd>
        <dt>Remaining</dt><dd id="remaining"></dd>
        <dt>Top speed</dt><dd id="topSpeed"></dd>
        <dt>Brake by</dt><dd id="brakeBy"></dd>
      </dl>
    </section>

    <section class="face cp__temps" aria-labelledby="tempsLabel">
      <h2 class="face__label" id="tempsLabel">Temperatures</h2>
      <div class="gauges" id="tempGauges"></div>
    </section>

    <section class="face cp__power" aria-labelledby="powerLabel">
      <h2 class="face__label" id="powerLabel">Power and pressure</h2>
      <div class="gauges" id="powerGauges"></div>
    </section>`;

  const $ = (id) => document.getElementById(id);
  const els = {
    control: $("control"), currentName: $("currentName"), currentWhat: $("currentWhat"),
    nextName: $("nextName"), stateTime: $("stateTime"), link: $("link"), linkText: $("linkText"),
    checklist: $("checklist"), ckTank: $("ckTank"), ckLink: $("ckLink"), ckBattery: $("ckBattery"),
    ckMotor: $("ckMotor"), ckWarnings: $("ckWarnings"), ckTrack: $("ckTrack"), trackClear: $("trackClear"),
    brakeZone: $("brakeZone"), brakeBy: $("brakeBy"), proceed: $("proceed"), cancel: $("cancel"),
    sequence: $("sequence"), log: $("log"), warningsBox: $("warningsBox"), warnings: $("warnings"),
    warningsCount: $("warningsCount"), speed: $("speed"), speedLine: $("speedLine"),
    speedLimitLine: $("speedLimitLine"), distance: $("distance"), trackPod: $("trackPod"),
    runTime: $("runTime"), remaining: $("remaining"), topSpeed: $("topSpeed"),
    tempGauges: $("tempGauges"), powerGauges: $("powerGauges"),
  };

  // ---------- Helpers ----------

  const clock = () =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s) % 60).padStart(2, "0")}`;
  const NO_DATA = "No data";

  // ---------- Warnings ----------

  const activeWarnings = new Map(); // key -> { text, since }

  function raise(key, text) {
    const existing = activeWarnings.get(key);
    if (!existing) qhLog.add("WARN", source, text);
    activeWarnings.set(key, { text, since: existing ? existing.since : clock() });
  }

  function clear(key) {
    const existing = activeWarnings.get(key);
    if (existing) qhLog.add("INFO", source, `Cleared: ${existing.text}`);
    activeWarnings.delete(key);
  }

  // Checks on readings; a reading the pod has not sent is never a warning.
  function checkWarnings() {
    const r = readings;
    const moving = ["LAUNCH", "COAST"].includes(state().id);
    const over = (key, limit) => has(key) && r[key] > limit;
    const checks = [
      ["speed", over("speed", LIMITS.speed), () => `Speed ${r.speed.toFixed(0)} km/h is above the ${LIMITS.speed} km/h limit`],
      ["motorTemp", over("motorTemp", LIMITS.motorTemp), () => `Motor temperature ${r.motorTemp.toFixed(1)} °C is above the ${LIMITS.motorTemp} °C limit`],
      ["batteryTemp", over("batteryTemp", LIMITS.batteryTemp), () => `Battery temperature ${r.batteryTemp.toFixed(1)} °C is above the ${LIMITS.batteryTemp} °C limit`],
      ["airTemp", over("airTemp", LIMITS.airTemp), () => `Air system temperature ${r.airTemp.toFixed(1)} °C is above the ${LIMITS.airTemp} °C limit`],
      ["brakePoint", moving && has("speed") && has("distance") && r.speed > 20 && r.distance > brakePoint() - 50,
        () => r.distance < brakePoint()
          ? `Brake point in ${Math.round(brakePoint() - r.distance)} m at ${r.speed.toFixed(0)} km/h`
          : `Past the brake point by ${Math.round(r.distance - brakePoint())} m. Brake now.`],
      ["batteryVoltage", over("batteryVoltage", LIMITS.batteryVoltage), () => `Battery voltage ${r.batteryVoltage.toFixed(1)} V is above the ${LIMITS.batteryVoltage} V limit`],
      ["highTank", over("tankPressure", LIMITS.tankPressure), () => `Brake tank pressure ${r.tankPressure.toFixed(0)} kPa is above the ${LIMITS.tankPressure} kPa limit`],
      ["lowTank", has("tankPressure") && r.tankPressure < 450, () => `Brake tank pressure is low: ${r.tankPressure.toFixed(0)} kPa`],
    ];
    for (const [key, active, text] of checks) {
      if (active) raise(key, text());
      else clear(key);
    }
  }

  // ---------- Commands and replies ----------

  let pending = null; // { target, sentAt, emergency, timeout }
  let confirmingLaunch = false;

  const confirmations = []; // { kind, text, time }, oldest first, kept with the run

  function showEntry({ kind, text, time }) {
    const li = document.createElement("li");
    li.className = "entry";
    li.dataset.kind = kind;
    const stamp = document.createElement("time");
    stamp.textContent = time;
    const message = document.createElement("span");
    message.textContent = text;
    li.append(stamp, message);
    els.log.prepend(li);
  }

  function log(kind, text) {
    const entry = { kind, text, time: clock() };
    confirmations.push(entry);
    if (confirmations.length > 200) confirmations.shift();
    showEntry(entry);
    const level = { sent: "INFO", confirmed: "OK", failed: "ERROR", stop: "ERROR" }[kind] || "INFO";
    qhLog.add(level, source, text);
  }

  function send(target, { emergency = false } = {}) {
    const label = emergency ? "Emergency stop" : target.name;
    if (!pod.send(qhProtocol.command(target.id))) {
      log("failed", `${label} not sent: not connected to the server`);
      raise("notSent", `${label} was not sent: not connected to the server`);
      return render();
    }
    clear("notSent");
    log(emergency ? "stop" : "sent", `${emergency ? "Emergency stop: sent" : "Sent"} ${target.name}`);

    // No reply within COMMAND_TIMEOUT: give up, say so, allow a retry.
    const timeout = setTimeout(() => {
      if (!pending || pending.target !== target) return;
      pending = null;
      log("failed", `No response to ${target.name} after ${COMMAND_TIMEOUT / 1000} s`);
      raise(
        "noResponse",
        emergency
          ? "Pod did not confirm Emergency stop. Use the hardware stop."
          : `Pod did not confirm ${target.name}. Check the link, then try again.`
      );
      render();
    }, COMMAND_TIMEOUT);

    pending = { target, sentAt: performance.now(), emergency, timeout };
    render();
  }

  function onReply(ok) {
    if (!pending) {
      qhLog.add("WARN", source, `Unexpected reply from the pod: ${ok ? "Success" : "Fail"}`);
      return;
    }
    const { target, sentAt, timeout } = pending;
    clearTimeout(timeout);
    pending = null;
    clear("noResponse");
    const ms = Math.round(performance.now() - sentAt);

    if (!ok) {
      log("failed", `Pod rejected ${target.name}, ${ms} ms`);
      raise("rejected", `Pod rejected ${target.name}. Check the pod, then try again.`);
      return render();
    }
    clear("rejected");
    if (target.id === "FAULT") {
      run.fault = true;
    } else {
      run.fault = false;
      run.index = SEQUENCE.indexOf(target);
      if (target.id === "INIT") startNewRun();
    }
    run.stateSince = Date.now();
    els.trackClear.checked = false;
    log("confirmed", `${target.name} confirmed, ${ms} ms`);
    render();
  }

  function startNewRun() {
    run.topSpeed = 0;
    run.runTime = 0;
    speedHistory.length = 0;
  }

  // Everything the pod sends arrives here.
  pod.onMessage((text) => {
    const message = qhProtocol.parse(text);
    if (message.type === "reply") {
      lastData = performance.now();
      gotData = true;
      onReply(message.ok);
    } else if (message.type === "readings") {
      lastData = performance.now();
      gotData = true;
      Object.assign(readings, message.readings);
    } else if (message.type === "rawSensors") {
      // The bridge's sensor message; the readings it fills are set in protocol.js (SENSOR_MAP).
      lastData = performance.now();
      gotData = true;
      Object.assign(readings, message.readings);
    } else if (message.type === "can") {
      // Kept for the CAN dumps page (see can-store.js)
      qhCan.add(message.frame);
    } else if (message.type === "command") {
      const target = message.state === "FAULT" ? FAULT : SEQUENCE.find((s) => s.id === message.state);
      qhLog.add("INFO", source, `Another screen sent ${target ? target.name : message.state}`);
    }
  });

  pod.onStatus((status) => {
    const was = connection.connected;
    connection = status;
    if (pod.kind === "real" && was !== status.connected) {
      if (status.connected) qhLog.add("OK", source, "Connected to the server");
      else if (was) qhLog.add("ERROR", source, "Disconnected from the server");
    }
  });

  // ---------- Buttons ----------

  els.proceed.addEventListener("click", () => {
    const next = nextState();
    if (!next) return send(INIT); // "Start a new run"
    if (next.id === "LAUNCH" && !checklistPassed()) return;
    if (next.id === "LAUNCH" && !confirmingLaunch) {
      confirmingLaunch = true;
      return render();
    }
    confirmingLaunch = false;
    send(next);
  });

  els.cancel.addEventListener("click", () => {
    confirmingLaunch = false;
    render();
  });

  els.trackClear.addEventListener("change", () => updateChecklist());

  document.getElementById("emergencyStop").addEventListener("click", () => {
    if (run.fault || (pending && pending.target === FAULT)) return;
    confirmingLaunch = false;
    if (pending) clearTimeout(pending.timeout);
    pending = null;
    send(FAULT, { emergency: true });
  });

  // ---------- Rendering ----------

  const speedHistory = []; // km/h, one sample per 200 ms (30 s)

  function gauge(label, key, unit, decimals) {
    const limit = LIMITS[key];
    const max = limit * 1.25;
    if (!has(key)) {
      return `
      <div class="gauge">
        <div class="gauge__head"><span>${label}</span><span class="gauge__value gauge__value--none">${NO_DATA} <span class="gauge__limit-text">/ ${limit}</span></span></div>
        <div class="gauge__bar"><span class="gauge__limit" style="left:${(limit / max) * 100}%"></span></div>
      </div>`;
    }
    const value = readings[key];
    return `
      <div class="gauge"${value > limit ? " data-over" : ""}>
        <div class="gauge__head"><span>${label}</span><span class="gauge__value">${value.toFixed(decimals)} ${unit} <span class="gauge__limit-text">/ ${limit}</span></span></div>
        <div class="gauge__bar">
          <div class="gauge__fill" style="width:${Math.min(value / max, 1) * 100}%"></div>
          <span class="gauge__limit" style="left:${(limit / max) * 100}%"></span>
        </div>
      </div>`;
  }

  function renderSequence() {
    els.sequence.replaceChildren(
      ...SEQUENCE.map((s, i) => {
        const li = document.createElement("li");
        li.textContent = s.name;
        if (!run.fault && i === run.index) li.dataset.step = "current";
        else if (i < run.index) li.dataset.step = "done";
        return li;
      })
    );
  }

  // ---------- Launch checklist ----------

  function checklistItems() {
    const r = readings;
    return [
      [els.ckTank, has("tankPressure") && r.tankPressure >= MIN_TANK_FOR_LAUNCH, has("tankPressure") ? `Brake tank ${r.tankPressure.toFixed(0)} kPa` : "Brake tank: no data"],
      [els.ckLink, !linkLost(), linkLost() ? "Pod link lost" : "Pod link live"],
      [els.ckBattery, has("batteryTemp") && r.batteryTemp < LIMITS.batteryTemp, has("batteryTemp") ? `Battery ${r.batteryTemp.toFixed(0)} °C` : "Battery: no data"],
      [els.ckWarnings, activeWarnings.size === 0, activeWarnings.size ? `${activeWarnings.size} active warning${activeWarnings.size > 1 ? "s" : ""}` : "No warnings"],
      [els.ckMotor, has("motorTemp") && r.motorTemp < LIMITS.motorTemp, has("motorTemp") ? `Motor ${r.motorTemp.toFixed(0)} °C` : "Motor: no data"],
    ];
  }

  const checklistPassed = () => checklistItems().every(([, ok]) => ok) && els.trackClear.checked;
  const atLaunchGate = () => !run.fault && SEQUENCE[run.index].id === "READY_TO_LAUNCH";

  // Runs every tick: readings change, so the checklist and the Proceed button
  // follow them. A failing check also withdraws a pending launch confirm.
  function updateChecklist() {
    const show = atLaunchGate();
    els.checklist.hidden = !show;
    els.sequence.hidden = show;
    if (!show) return;
    for (const [li, ok, text] of checklistItems()) {
      li.textContent = text;
      if (ok) li.dataset.ok = "";
      else delete li.dataset.ok;
    }
    if (els.trackClear.checked) els.ckTrack.dataset.ok = "";
    else delete els.ckTrack.dataset.ok;
    if (confirmingLaunch && !checklistPassed()) confirmingLaunch = false;
    if (!pending) render();
  }

  function render() {
    const current = state();
    const next = nextState();

    // Banner colour: green while the pod is safe to approach, gold while it
    // is armed or moving, red on Fault.
    if (SAFE_STATES.includes(current.id) && !run.fault) els.control.dataset.safe = "";
    else delete els.control.dataset.safe;
    if (run.fault) els.control.dataset.fault = "";
    else delete els.control.dataset.fault;
    els.currentName.textContent = current.name;
    els.currentWhat.textContent = current.what;
    els.nextName.textContent = next ? next.name : "None";

    els.proceed.disabled = Boolean(pending);
    if (pending) els.proceed.dataset.waiting = "";
    else delete els.proceed.dataset.waiting;
    els.cancel.hidden = !confirmingLaunch;
    if (pending) {
      els.proceed.textContent = "Waiting for confirmation";
      delete els.proceed.dataset.confirming;
    } else if (confirmingLaunch) {
      els.proceed.textContent = "Confirm launch";
      els.proceed.dataset.confirming = "";
    } else {
      els.proceed.textContent = next ? `Proceed to ${next.name.toLowerCase()}` : "Start a new run";
      delete els.proceed.dataset.confirming;
    }
    if (!pending && atLaunchGate() && !checklistPassed()) {
      els.proceed.disabled = true;
      els.proceed.textContent = "Complete the launch checklist";
    }

    renderSequence();
  }

  const trackLeft = (m) => `calc(25px + (100% - 50px) * ${Math.min(Math.max(m / TRACK_LENGTH, 0), 1)})`;

  function renderReadouts() {
    const r = readings;
    els.speed.textContent = has("speed") ? r.speed.toFixed(0) : "--";
    els.distance.textContent = has("distance") ? Math.round(r.distance).toLocaleString() : "--";
    els.trackPod.style.left = trackLeft(r.distance || 0);
    els.remaining.textContent = has("distance") ? `${Math.round(TRACK_LENGTH - r.distance).toLocaleString()} m` : NO_DATA;
    els.topSpeed.textContent = has("speed") ? `${run.topSpeed.toFixed(0)} km/h` : NO_DATA;
    els.runTime.textContent = mmss(run.runTime);

    const id = state().id;
    const moving = (id === "LAUNCH" || id === "COAST") && has("speed") && r.speed > 2;
    const point = Math.max(brakePoint(), 0);
    els.brakeZone.hidden = !moving || !has("distance");
    if (!has("speed") || !has("distance")) {
      els.brakeBy.textContent = NO_DATA;
    } else if (moving) {
      els.brakeZone.style.left = trackLeft(point);
      els.brakeBy.textContent = r.distance < point ? `${Math.round(point).toLocaleString()} m` : "Now";
    } else {
      els.brakeBy.textContent = ["BRAKE", "CRAWL", "FAULT"].includes(id) ? "Braking" : "Not moving";
    }

    // Speed chart: last 30 s, 0 to 180 km/h (higher if the speed limit is)
    const yMax = Math.max(180, LIMITS.speed * 1.2);
    const y = (v) => 120 - (v / yMax) * 116;
    els.speedLimitLine.setAttribute("y1", y(LIMITS.speed));
    els.speedLimitLine.setAttribute("y2", y(LIMITS.speed));
    els.speedLine.setAttribute("points", speedHistory.map((v, i) => `${(i / 149) * 600},${y(v)}`).join(" "));

    els.tempGauges.innerHTML =
      gauge("Motor", "motorTemp", "°C", 1) + gauge("Battery", "batteryTemp", "°C", 1) + gauge("Air system", "airTemp", "°C", 1);
    els.powerGauges.innerHTML =
      gauge("Battery voltage", "batteryVoltage", "V", 1) + gauge("Brake tank pressure", "tankPressure", "kPa", 0);
  }

  function renderWarnings() {
    const list = [...activeWarnings.values()];
    if (list.length) els.warningsBox.dataset.active = "";
    else delete els.warningsBox.dataset.active;
    els.warningsCount.textContent = list.length ? `${list.length} active` : "";
    els.warnings.replaceChildren(
      ...list.map((w) => {
        const li = document.createElement("li");
        li.className = "warning";
        const text = document.createElement("span");
        text.textContent = w.text;
        const since = document.createElement("time");
        since.textContent = w.since;
        li.append(text, since);
        return li;
      })
    );
  }

  // ---------- Link status ----------

  let wasLost = false;
  function updateLink() {
    const lost = linkLost();
    const age = dataAge() / 1000;
    const waiting = connection.connected && !gotData && !lost;

    if (lost !== wasLost) {
      if (lost) qhLog.add("ERROR", source, connection.connected ? `Pod link lost: no data for ${(pod.dataTimeout / 1000).toFixed(0)} s` : "Pod link lost: not connected to the server");
      else qhLog.add("OK", source, "Pod link restored");
      wasLost = lost;
    }

    if (!connection.connected) {
      els.link.dataset.lost = "";
      els.linkText.textContent = connection.text || "Not connected";
      raise("linkLost", `${connection.text || "Not connected"}. Readouts are frozen.`);
    } else if (lost) {
      els.link.dataset.lost = "";
      els.linkText.textContent = `No data from pod for ${age.toFixed(1)} s`;
      raise("linkLost", `No data from the pod for ${age.toFixed(0)} s. Readouts are frozen.`);
    } else {
      delete els.link.dataset.lost;
      els.linkText.textContent = waiting ? "Waiting for pod data" : "Pod connected";
      clear("linkLost");
    }
    if (lost) main.dataset.stale = "";
    else delete main.dataset.stale;
    return lost;
  }

  // ---------- Loop ----------

  let sampleTimer = 0;
  let lastReadingsLog = 0;
  setInterval(() => {
    const lost = updateLink();
    const id = state().id;
    const running = RUNNING_STATES.includes(id) || (run.fault && (readings.speed || 0) > 0);

    // Readings only update while data arrives; warnings on them freeze too.
    if (!lost) {
      checkWarnings();
      if (running) run.runTime += 0.1;
      if (running && has("speed")) run.topSpeed = Math.max(run.topSpeed, readings.speed);
      sampleTimer += 0.1;
      if (sampleTimer >= 0.2 && has("speed")) {
        sampleTimer = 0;
        speedHistory.push(readings.speed);
        if (speedHistory.length > 150) speedHistory.shift();
      }
      renderReadouts();
    }
    // Time in state is kept here, so it keeps counting without the link.
    els.stateTime.textContent = mmss((Date.now() - run.stateSince) / 1000);
    renderWarnings();
    updateChecklist();

    // Once a second while the pod is running, a line of readings to the log
    const now = performance.now();
    if (!lost && running && now - lastReadingsLog >= 1000 && Object.values(readings).some((v) => v != null)) {
      lastReadingsLog = now;
      const r = readings;
      const f = (key, unit, d = 1) => (has(key) ? `${r[key].toFixed(d)} ${unit}` : "n/a");
      qhLog.add(
        "DATA",
        source,
        `speed ${f("speed", "km/h", 0)}  distance ${f("distance", "m", 0)}  motor ${f("motorTemp", "°C")}  ` +
          `battery ${f("batteryTemp", "°C")}  air ${f("airTemp", "°C")}  voltage ${f("batteryVoltage", "V")}  tank ${f("tankPressure", "kPa", 0)}`
      );
    }
  }, 100);

  qhLimits.subscribe((next) => {
    for (const key of Object.keys(next)) {
      if (next[key] !== LIMITS[key]) {
        const [label, unit] = qhLimits.LABELS[key];
        qhLog.add("INFO", source, `Now using ${label.toLowerCase()} limit ${next[key]} ${unit}`);
      }
    }
    Object.assign(LIMITS, next);
  });

  // ---------- Remembering the run ----------
  //
  // The run (state, confirmations, warnings, speed chart) is saved for this
  // tab, so leaving the page and coming back carries on where it was.
  // A command still waiting for its reply is not kept.

  const SAVE_KEY = qhMode.storageKey("panel");

  function saveRun() {
    try {
      sessionStorage.setItem(SAVE_KEY, JSON.stringify({ run, confirmations, warnings: [...activeWarnings], speedHistory, savedAt: Date.now() }));
    } catch {
      // Storage blocked: the run simply isn't remembered.
    }
  }

  function restoreRun() {
    let saved;
    try {
      saved = JSON.parse(sessionStorage.getItem(SAVE_KEY));
    } catch {
      saved = null;
    }
    if (!saved) return false;
    Object.assign(run, saved.run);
    // The pod kept going while this page was closed: count that time too.
    if (RUNNING_STATES.includes(state().id) && saved.savedAt) run.runTime += (Date.now() - saved.savedAt) / 1000;
    for (const entry of saved.confirmations || []) {
      confirmations.push(entry);
      showEntry(entry);
    }
    for (const [key, warning] of saved.warnings || []) activeWarnings.set(key, warning);
    speedHistory.push(...(saved.speedHistory || []));
    return true;
  }

  setInterval(saveRun, 500);
  window.addEventListener("pagehide", saveRun);

  const resumed = restoreRun();
  const opened = pod.kind === "sim" ? "Simulator" : "Pod interface";
  qhLog.add("INFO", source, resumed ? `${opened} reopened in ${state().name}` : `${opened} opened`);
  render();
  renderReadouts();
  renderWarnings();
  updateChecklist();
};
