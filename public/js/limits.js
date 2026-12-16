// Upper limits for each pod reading, shared by Settings and the pod interface.
//
// Front end only for now: limits are saved in this browser's localStorage.
// Settings writes them; the pod interface reads them and follows changes made
// in other tabs.

(function () {
  const KEY = qhMode.storageKey("limits"); // separate limits for the real pod and the simulator

  const DEFAULTS = {
    speed: 150, // km/h
    batteryTemp: 60, // °C
    motorTemp: 80, // °C
    airTemp: 45, // °C
    batteryVoltage: 58, // V
    tankPressure: 900, // kPa
  };

  const LABELS = {
    speed: ["Speed", "km/h"],
    batteryTemp: ["Battery temperature", "°C"],
    motorTemp: ["Motor temperature", "°C"],
    airTemp: ["Air system temperature", "°C"],
    batteryVoltage: ["Battery voltage", "V"],
    tankPressure: ["Tank pressure", "kPa"],
  };

  function load() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(KEY)) || {};
    } catch {
      saved = {};
    }
    const limits = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS)) {
      const value = Number(saved[key]);
      if (Number.isFinite(value) && value > 0) limits[key] = value;
    }
    return limits;
  }

  function save(limits) {
    localStorage.setItem(KEY, JSON.stringify(limits));
  }

  window.qhLimits = {
    DEFAULTS,
    LABELS,
    load,
    save,
    // Called with the new limits when another tab changes them.
    subscribe(onChange) {
      window.addEventListener("storage", (e) => {
        if (e.key === KEY) onChange(load());
      });
    },
  };
})();
