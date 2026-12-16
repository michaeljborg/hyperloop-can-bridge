# Pod protocol

How the dashboard and the pod talk. The pod interface (real pod) and the simulator speak exactly the same messages, so the panel has one code path. The browser side lives in `public/js/protocol.js`.

```
Pod interface ──WebSocket──> server/index.js ──relay──> can-bridge (C) ──CAN FD──> pod
Simulator     ──in the browser──> js/pods/sim-pod.js (same messages, no network)
```

All messages are WebSocket text frames. The server relays every message to every other connected client, so a screen can also receive commands sent by another screen.

## Panel to pod: commands

One state name per message, as plain text. These are the names the C bridge already maps to CAN IDs (`map_state_to_id` in `can-bridge/main_can.c`):

| Panel state         | Sent as               | CAN ID (bridge) |
|---------------------|-----------------------|-----------------|
| Init                | `INIT`                | `0x00001000`    |
| Track mounting      | `TRACK`               | `0x00001600`    |
| Safe to approach    | `SAFE_TO_APPROACH`    | `0x00001200`    |
| Ready to launch     | `READY`               | `0x00001700`    |
| Launch              | `LAUNCH`              | `0x0000FF00`    |
| Coast               | `COAST`               | `0x00001300`    |
| Brake               | `BRAKE`               | `0x00001400`    |
| Crawl               | `CRAWL`               | `0x00001500`    |
| Destination reached | `DESTINATION_REACHED` | none yet        |
| Fault (Emergency stop) | `FAULT`            | `0x00001100`    |

"Start a new run" sends `INIT`.

**Gap:** the bridge has no `DESTINATION_REACHED` state. It needs a CAN ID (or the panel needs to treat Crawl as the last commanded state).

## Pod to panel: replies

Exactly one reply per command, as plain text:

- `Success`: the pod accepted the command. The panel moves to the new state.
- `Fail`: the pod rejected it. The panel stays where it is, logs it and shows a warning.

The panel waits 2 seconds for a reply. With no reply it logs "No response", shows a warning and lets the operator retry. Only one command is in flight at a time, so replies need no ID.

## Pod to panel: readings

### `readings` (version 1, what the panel needs)

```json
{
  "type": "readings",
  "speed_kmh": 97.2,
  "distance_m": 114,
  "motor_temp_c": 55.2,
  "battery_temp_c": 35.6,
  "air_temp_c": 27.4,
  "battery_v": 47.0,
  "tank_kpa": 820
}
```

Every field is optional: send what the pod measures. Fields that never arrive show "No data" on the panel, and warnings for them stay off.

Send readings often. The simulator sends 10 per second. The panel treats the pod link as lost after 1 second of silence in the simulator and 12 seconds on the real pod, because the bridge currently reports every 10 seconds.

### Raw sensors (what the bridge sends today)

```json
{ "temperature_sensors": [22.5, 23.0, 21.9, 22.2], "pressure_sensors": [101.2, 100.8] }
```

The panel accepts this message: it keeps the link alive and is written to Logs. It does not fill any readouts, because nothing says which sensor is the motor, battery or air system. Once the mapping is known, the bridge should send the `readings` message above instead.

## Bridge work needed

- Send `Success` or `Fail` based on the real CAN send result. It always sends `Fail` today (`success_or_fail` is hard-coded to 0).
- Send `readings` with named fields, and more often than every 10 seconds.
- Add a `DESTINATION_REACHED` state, or agree that the panel stops at Crawl.
