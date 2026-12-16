// Pod interface: sends pod states over the WebSocket and shows replies and sensor data.
//
// Messages from the server:
//   "Success" / "Fail"                         -> confirmation for the last state sent
//   { temperatures: [...], pressures: [...] }  -> sensor readings
//
// Add ?demo to the URL to feed in fake messages every 2 seconds (no pod needed).

(function () {
  const confirmation = document.getElementById("confirmationMessage");
  const currentState = document.getElementById("currentState");
  const liveTime = document.getElementById("liveTime");
  const temperatureReadings = document.getElementById("temperatureReadings");
  const pressureReadings = document.getElementById("pressureReadings");
  const stateLine = document.getElementById("stateLine");
  const stateButtons = Array.from(document.querySelectorAll(".state-button"));

  // Connect to the server that served this page.
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${protocol}//${location.host}`);

  ws.addEventListener("open", () => console.log("WebSocket connection established"));
  ws.addEventListener("error", (e) => console.log("WebSocket error", e));
  ws.addEventListener("message", (e) => handleMessage(e.data));

  function handleMessage(data) {
    console.log("Received: " + data);

    if (data === "Success" || data === "Fail") {
      confirmation.textContent = data;
      confirmation.dataset.result = data.toUpperCase();
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      return; // Not JSON (e.g. the server's welcome message or another client's state).
    }
    if (parsed && Array.isArray(parsed.temperatures) && Array.isArray(parsed.pressures)) {
      showReadings(temperatureReadings, "Temp", parsed.temperatures, "°C");
      showReadings(pressureReadings, "Pressure", parsed.pressures, "kPa");
    }
  }

  function showReadings(container, label, values, unit) {
    container.replaceChildren(
      ...values.map((value, i) => {
        const row = document.createElement("div");
        row.className = "reading";
        const name = document.createElement("span");
        name.textContent = `${label} ${i + 1}`;
        const reading = document.createElement("span");
        reading.className = "reading__value";
        reading.textContent = `${Number(value).toFixed(2)} ${unit}`;
        row.append(name, reading);
        return row;
      })
    );
  }

  function sendState(state) {
    if (ws.readyState !== WebSocket.OPEN) {
      console.log("WebSocket is not open.");
      return;
    }
    ws.send(state);
    console.log("Sent: " + state);
    confirmation.textContent = "Waiting for confirmation";
    delete confirmation.dataset.result;
    showState(state);
  }

  // Mark the last state sent and move the pod marker along the state line.
  function showState(state) {
    const index = stateButtons.findIndex((b) => b.dataset.state === state);
    stateButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    if (index === -1) return;
    currentState.textContent = stateButtons[index].querySelector(".station__name").textContent;
    stateLine.style.setProperty("--at", index);
    stateLine.dataset.state = state;
  }

  stateButtons.forEach((button) => {
    button.addEventListener("click", () => sendState(button.dataset.state));
  });

  // Live clock in the trip panel.
  function updateTime() {
    liveTime.textContent = new Date().toLocaleTimeString();
  }
  updateTime();
  setInterval(updateTime, 1000);

  // Demo mode: fake messages for testing without the CAN bridge.
  if (new URLSearchParams(location.search).has("demo")) {
    const testData = [
      "Success",
      "Fail",
      JSON.stringify({ temperatures: [22.5, 23.0, 21.9, 22.2], pressures: [101.2, 100.8] }),
    ];
    let index = 0;
    setInterval(() => {
      handleMessage(testData[index]);
      index = (index + 1) % testData.length;
    }, 2000);
  }
})();
