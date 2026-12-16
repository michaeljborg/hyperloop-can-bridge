# Hyperloop CAN Bridge

The link between the operator and the hyperloop pod. A C program carries the operator's state commands onto the pod's CAN FD bus and brings the pod's sensor readings back. A web control panel drives the pod through it, and a browser simulator lets anyone try the panel without the pod.

```
Control panel ──WebSocket──> server/index.js ──relay──> CAN bridge (C) ──CAN FD──> pod
```

## The CAN bridge

`can-bridge/main_can.c` connects to the server as a WebSocket client (libwebsockets) and to the pod through SocketCAN.

- **Commands in:** a state name from the panel, such as `LAUNCH`, is mapped to the state's CAN extended ID and sent on `can0`.
- **Replies out:** it answers each command with `Success` or `Fail`.
- **Readings out:** every 10 seconds it sends the sensor values to the panel as JSON (json-c):

  ```json
  { "temperature_sensors": [22.5, 23.0, 21.9, 22.2], "pressure_sensors": [101.2, 100.8] }
  ```

It opens three CAN interfaces:

| Interface | Carries     |
|-----------|-------------|
| `can0`    | Pod states  |
| `can1`    | Sensor data |
| `can2`    | Internal    |

### Pod states

| State              | CAN extended ID |
|--------------------|-----------------|
| `INIT`             | `0x00001000`    |
| `FAULT`            | `0x00001100`    |
| `SAFE_TO_APPROACH` | `0x00001200`    |
| `COAST`            | `0x00001300`    |
| `BRAKE`            | `0x00001400`    |
| `CRAWL`            | `0x00001500`    |
| `TRACK`            | `0x00001600`    |
| `READY`            | `0x00001700`    |
| `LAUNCH`           | `0x0000FF00`    |

The full message format between the panel and the bridge is in [docs/protocol.md](docs/protocol.md).

### Building

On Linux with SocketCAN, libwebsockets and json-c (OpenSSL may also be needed on Windows):

```bash
gcc can-bridge/main_can.c -o main_can -lwebsockets -ljson-c
./main_can
```

The bridge connects to the server at `localhost:3000`, so start the server first.

### Status

The bridge is work in progress. It doesn't compile yet, it doesn't send CAN frames yet, and it always replies `Fail`. [docs/plan.md](docs/plan.md) lists the fixes, and [docs/protocol.md](docs/protocol.md) lists what it still has to send for the panel to fill every readout.

## The control panel

The panel steps the pod through its run with Proceed and has an Emergency stop, critical warnings, confirmations, a launch checklist and live readouts on one screen.

The **Simulator** switch in the header flips the whole site between two modes:

- **Real pod** (`/`, `/pod-interface`, `/logs`, `/settings`): commands go through the server and the CAN bridge. Readings the bridge doesn't send yet show "No data".
- **Simulator** (the same pages under `/sim`): the pod is simulated in the browser and nothing goes to the server or the bridge. Every page is marked **Simulation**, and logs and limits are kept apart from the real pod's. On the pod interface, buttons in the header cut the link or drop the next command, to show how the panel handles those failures.

### Running it

Needs Node.js.

```bash
npm install
npm start
```

The server listens on `http://localhost:3000` (set `PORT` to change it). It serves the pages and relays WebSocket messages between the panel and the bridge.

| Real pod         | Simulator             | Page                                 |
|------------------|-----------------------|--------------------------------------|
| `/`              | `/sim`                | Home                                 |
| `/pod-interface` | `/sim/pod-interface`  | Control panel                        |
| `/logs`          | `/sim/logs`           | Logs, as a terminal                  |
| `/settings`      | `/sim/settings`       | Upper limits the panel warns against |

Limits and logs are stored in the browser for now. The hosted demo on Vercel serves the pages without the server, so only the simulator works there.

## Project structure

```
can-bridge/main_can.c   CAN FD <-> WebSocket bridge
server/index.js         Express server and WebSocket relay
public/                 Web pages
  pod-interface.html    Control panel (real pod or simulator)
  js/mode.js            Real or simulator mode, from the address (/sim/...)
  js/panel.js           Control panel UI, shared by both modes
  js/protocol.js        Messages between the panel and the pod
  js/pods/real-pod.js   Pod connection over the WebSocket to the bridge
  js/pods/sim-pod.js    Pod simulated in the browser
  js/pod-interface.js   Starts the panel with the real or simulated pod
  js/limits.js, js/settings.js  Upper limits, edited on Settings
  js/log-store.js       Shared log that every page writes to
  js/logs.js, css/logs.css      Logs page
  css/main.css          Shared styles
  css/pod-interface.css Control panel styles
docs/protocol.md        Messages between the panel and the bridge
docs/plan.md            Roadmap: bridge fixes and a hosted demo on a simulated CAN bus
docs/setup-notes.txt    Environment setup notes
archive/                Earlier bridge and dashboard versions, kept for reference
```
