// Pod protocol: the messages between the panel and the pod (see docs/protocol.md).
//
// The real pod and the simulator use the same messages, so the panel parses
// both with the same code.

(function () {
  // Panel state id -> name sent to the pod (the names the C bridge knows)
  const WIRE = {
    INIT: "INIT",
    TRACK_MOUNTING: "TRACK",
    SAFE_TO_APPROACH: "SAFE_TO_APPROACH",
    READY_TO_LAUNCH: "READY",
    LAUNCH: "LAUNCH",
    COAST: "COAST",
    BRAKE: "BRAKE",
    CRAWL: "CRAWL",
    DESTINATION_REACHED: "DESTINATION_REACHED",
    FAULT: "FAULT",
  };
  const FROM_WIRE = Object.fromEntries(Object.entries(WIRE).map(([id, wire]) => [wire, id]));

  // `readings` message field -> panel reading
  const FIELDS = {
    speed_kmh: "speed",
    distance_m: "distance",
    motor_temp_c: "motorTemp",
    battery_temp_c: "batteryTemp",
    air_temp_c: "airTemp",
    battery_v: "batteryVoltage",
    tank_kpa: "tankPressure",
  };

  window.qhProtocol = {
    // Text to send for a panel state id
    command: (stateId) => WIRE[stateId],

    // Panel state id for a command's text, or undefined
    stateFromCommand: (text) => FROM_WIRE[text],

    // Text the pod sends for a set of panel readings (used by the simulator)
    encodeReadings(readings) {
      const message = { type: "readings" };
      for (const [field, key] of Object.entries(FIELDS)) {
        if (readings[key] != null) message[field] = Math.round(readings[key] * 10) / 10;
      }
      return JSON.stringify(message);
    },

    // Turn an incoming text message into one of:
    //   { type: "reply", ok }                    Success / Fail
    //   { type: "readings", readings }           named readings (may be empty)
    //   { type: "rawSensors", temperatures, pressures }  the bridge's current format
    //   { type: "command", state }               another screen's command, relayed
    //   { type: "other", text }                  anything else (e.g. the server's welcome)
    parse(text) {
      if (text === "Success") return { type: "reply", ok: true };
      if (text === "Fail") return { type: "reply", ok: false };
      if (FROM_WIRE[text]) return { type: "command", state: FROM_WIRE[text] };

      let data;
      try {
        data = JSON.parse(text);
      } catch {
        return { type: "other", text };
      }
      if (data && data.type === "readings") {
        const readings = {};
        for (const [field, key] of Object.entries(FIELDS)) {
          const value = Number(data[field]);
          if (data[field] != null && Number.isFinite(value)) readings[key] = value;
        }
        return { type: "readings", readings };
      }
      if (data && (Array.isArray(data.temperature_sensors) || Array.isArray(data.pressure_sensors))) {
        return { type: "rawSensors", temperatures: data.temperature_sensors || [], pressures: data.pressure_sensors || [] };
      }
      return { type: "other", text };
    },
  };
})();
