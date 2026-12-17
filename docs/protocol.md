# Pod protocol

How the dashboard and the pod talk: the WebSocket messages between the panel and the C bridge, and the CAN frames between the bridge and the pod. The real pod and the simulator use exactly the same messages, so the panel has one code path. The browser side lives in `public/js/protocol.js`, the bridge side in `can-bridge/main_can.c`.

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

**Gap:** the bridge has no `DESTINATION_REACHED` state, so it answers `Fail`. It needs a CAN ID (or the panel needs to treat Crawl as the last commanded state).

The bridge ignores any message that isn't an upper-case word, such as the server's welcome message.

## Pod to panel: replies

Exactly one reply per command, as plain text:

- `Success`: the pod accepted the command. The panel moves to the new state.
- `Fail`: the pod rejected it, the frame could not be sent, a follower didn't answer within 1 second, or the state is unknown. The panel stays where it is, logs it and shows a warning.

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

Send readings often. The simulator sends 10 per second. The panel treats the pod link as lost after 1 second of silence in the simulator and 3 seconds on the real pod (the bridge sends sensors every second).

### Sensors (what the bridge sends)

Once a second:

```json
{ "temperature_sensors": [38.2, 35.6, 28.4, 28.4], "pressure_sensors": [820, 101] }
```

A value whose CAN packet did not arrive is `null`. If no follower answers, nothing is sent.

The panel maps these positions to readouts in `SENSOR_MAP` in `public/js/protocol.js`. **Placeholder** until the sensor layout is confirmed:

| Field                    | Panel reading          |
|--------------------------|------------------------|
| `temperature_sensors[0]` | Motor temperature      |
| `temperature_sensors[1]` | Battery temperature    |
| `temperature_sensors[2]` | Air system temperature |
| `pressure_sensors[0]`    | Brake tank pressure    |

Speed, distance and battery voltage have no sensor yet, so they show "No data".

## Bridge to dashboard: CAN frames

Every frame the bridge sends or receives, on any bus, is forwarded for the CAN dumps page:

```json
{ "type": "can", "bus": "states", "ifname": "can0", "dir": "tx", "id": "00001000",
  "ext": true, "fd": true, "len": 1, "data": "00", "t": 1765901234567 }
```

- `bus`: `states`, `sensors` or `internal`; `ifname` is the interface it is on.
- `dir`: `tx` (sent by the bridge) or `rx` (received).
- `id`: hex, 8 digits for extended IDs, 3 for standard ones.
- `data`: hex bytes; `t`: milliseconds since 1970.

The panel and Logs page ignore these messages.

## Bridge and pod: CAN

Three CAN FD buses, all with extended IDs. The bridge sends CAN FD frames, so the interfaces need CAN FD enabled (MTU 72).

| Bus      | Default interface | Setting           |
|----------|-------------------|-------------------|
| States   | `can0`            | `QH_CAN_STATES`   |
| Sensors  | `can1`            | `QH_CAN_SENSORS`  |
| Internal | `can2`            | `QH_CAN_INTERNAL` |

The server address is `QH_SERVER_HOST` and `QH_SERVER_PORT` (default `localhost:3000`).

### States (can0)

1. The bridge sends the state's ID (table above). `READY` carries 4 zero bytes, every other state 1 zero byte.
2. Each follower answers with one frame on can0. `data[0] = 0` means accepted, anything else rejected.
3. Once every follower (`FOLLOWERS`, 1 for now) has answered, the bridge replies `Success` if all accepted, otherwise `Fail`. After 1 second without every answer it replies `Fail`.

### Sensors (can1)

Every second, for each follower in turn:

1. The bridge sends a sensor request, ID `0xFF01` for follower 1, `0xFF02` for follower 2, and so on, with 1 zero byte.
2. The follower answers with 4 packets (any ID, in order). After 200 ms the bridge moves on without the missing ones.

The bridge decodes follower 1's packets into the sensors message. **Placeholder** layout, in `publish_sensors()` in `main_can.c`:

| Packet | Bytes | Contents                                        |
|--------|-------|-------------------------------------------------|
| 1      | 0–7   | 4 temperatures, int16 little-endian, 0.1 °C     |
| 2      | 0–3   | 2 pressures, int16 little-endian, kPa           |
| 3, 4   |       | Not decoded yet                                 |

### Internal (can2)

Only listened to. Its frames appear on the CAN dumps page.

## Still to confirm with the pod firmware

- The follower answer format on can0 (is `data[0] = 0` "accepted"?) and the number of followers.
- The sensor packet layout on can1, and which sensor is which reading.
- A CAN ID for `DESTINATION_REACHED`.
- What runs on can2.
