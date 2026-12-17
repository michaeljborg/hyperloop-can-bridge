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

  // CAN extended IDs (as set in can-bridge/main_can.c)
  const CAN_STATE_IDS = {
    INIT: 0x1000, FAULT: 0x1100, SAFE_TO_APPROACH: 0x1200, COAST: 0x1300, BRAKE: 0x1400,
    CRAWL: 0x1500, TRACK: 0x1600, READY: 0x1700, LAUNCH: 0xff00,
  };
  const SENSOR_REQUEST = 0xff01; // + follower index (0xFF01 is follower 1)

  // Which bridge sensor is which panel reading, by position in
  // temperature_sensors and pressure_sensors. PLACEHOLDER until the pod's
  // sensor layout is confirmed; null means not shown.
  const SENSOR_MAP = {
    temperature_sensors: ["motorTemp", "batteryTemp", "airTemp", null],
    pressure_sensors: ["tankPressure", null],
  };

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

    CAN_STATE_IDS,
    SENSOR_REQUEST,

    // What a CAN frame is, for the CAN dumps page ("" if unknown)
    describeFrame(frame) {
      const id = parseInt(frame.id, 16);
      if (frame.bus === "states") {
        const state = Object.keys(CAN_STATE_IDS).find((k) => CAN_STATE_IDS[k] === id);
        if (frame.dir === "tx" && state) return `State ${state}`;
        if (frame.dir === "rx") return frame.data.slice(0, 2) === "00" ? "Accepted" : "Rejected";
      }
      if (frame.bus === "sensors") {
        if (frame.dir === "tx" && id >= SENSOR_REQUEST && id < SENSOR_REQUEST + 0xfe) return `Sensor request, follower ${id - SENSOR_REQUEST + 1}`;
        if (frame.dir === "rx") return "Sensor packet";
      }
      return "";
    },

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
    //   { type: "rawSensors", temperatures, pressures, readings }  the bridge's sensor message
    //   { type: "can", frame }                   a CAN frame, for the CAN dumps page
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
      if (data && data.type === "can") return { type: "can", frame: data };
      if (data && (Array.isArray(data.temperature_sensors) || Array.isArray(data.pressure_sensors))) {
        const readings = {};
        for (const [field, keys] of Object.entries(SENSOR_MAP)) {
          (data[field] || []).forEach((value, i) => {
            if (keys[i] && value != null && Number.isFinite(Number(value))) readings[keys[i]] = Number(value);
          });
        }
        return { type: "rawSensors", temperatures: data.temperature_sensors || [], pressures: data.pressure_sensors || [], readings };
      }
      return { type: "other", text };
    },
  };
})();
