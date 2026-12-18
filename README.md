# Hyperloop CAN Bridge

The link between the operator and the hyperloop pod. A C program carries the operator's state commands onto the pod's CAN FD bus and brings the pod's sensor readings back. A web control panel drives the pod through it, and a browser simulator lets anyone try the panel without the pod.

```
Control panel ──WebSocket──> server/index.js ──relay──> CAN bridge (C) ──CAN FD──> pod
```

## The CAN bridge

`can-bridge/main_can.c` connects to the server as a WebSocket client (libwebsockets) and to the pod's three CAN FD buses through SocketCAN.

- **States (`can0`):** a state command from the panel, such as `LAUNCH`, goes out as a frame with that state's extended ID. Each follower answers on `can0`, and the bridge replies `Success` to the panel once they have all accepted, or `Fail` if one rejects it or doesn't answer within 1 second.
- **Sensors (`can1`):** every second it sends a sensor request (`0xFF01` for follower 1) and collects the follower's 4 packets. The decoded values go to the panel as JSON (json-c):

  ```json
  { "temperature_sensors": [38.2, 35.6, 28.4, 28.4], "pressure_sensors": [820, 101] }
  ```

- **Internal (`can2`):** listened to only.
- **CAN dumps:** every frame sent or received on any bus is forwarded to the dashboard's CAN dumps page.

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

The full format, frame by frame, is in [docs/protocol.md](docs/protocol.md). The sensor packet layout and the follower answer format are placeholders until they're confirmed against the pod firmware; the doc lists what still needs confirming.

### Building and running

On Linux with SocketCAN, libwebsockets and json-c:

```bash
make -C can-bridge
./can-bridge/main_can
```

Start the server first. The bridge reconnects by itself if the server restarts, and keeps running with whichever buses it could open. Settings come from environment variables:

| Variable          | Default     |
|-------------------|-------------|
| `QH_SERVER_HOST`  | `localhost` |
| `QH_SERVER_PORT`  | `3000`      |
| `QH_CAN_STATES`   | `can0`      |
| `QH_CAN_SENSORS`  | `can1`      |
| `QH_CAN_INTERNAL` | `can2`      |

To try it without hardware, `scripts/start.sh` runs the whole chain on one Linux machine. It creates virtual CAN FD buses `vcan0`–`vcan2` (with `scripts/vcan-up.sh`), builds the bridge, and starts the server and the bridge. Ctrl+C stops everything it started.

```bash
scripts/start.sh                 # virtual buses
QH_CAN_REAL=1 scripts/start.sh   # real can0-can2
```

Nothing answers the bridge on virtual buses yet, so commands end in Fail and sensors show No data until the simulated follower boards (`pod_sim`) exist; the script starts them once they're built.

### Status

The bridge compiles, but hasn't been run against a CAN bus yet.

## The control panel

The panel steps the pod through its run with Proceed and has an Emergency stop, critical warnings, confirmations, a launch checklist and live readouts on one screen.

The **Simulator** switch in the header flips the whole site between two modes:

- **Real pod** (`/`, `/pod-interface`, `/logs`, `/can-dumps`, `/settings`): commands go through the server and the CAN bridge. Readings the bridge doesn't send yet show "No data".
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
| `/can-dumps`     | `/sim/can-dumps`      | Traffic on each CAN bus              |
| `/settings`      | `/sim/settings`       | Upper limits the panel warns against |

Limits and logs are stored in the browser for now. A run carries over as you move between pages in the same browser tab: the panel picks up where it was, the simulated pod keeps running on every simulator page, and CAN dumps shows every frame the tab has seen since the run began. The hosted demo on Vercel serves the pages without the server, so only the simulator works there.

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
  js/can-dumps.js, css/can-dumps.css  CAN dumps page
  css/main.css          Shared styles
  css/pod-interface.css Control panel styles
docs/protocol.md        Messages between the panel and the bridge
docs/plan.md            Roadmap: bridge fixes and a hosted demo on a simulated CAN bus
docs/setup-notes.txt    Environment setup notes
archive/                Earlier bridge and dashboard versions, kept for reference
```
