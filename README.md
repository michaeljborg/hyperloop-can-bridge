# Hyperloop Main

Control and monitoring software for the hyperloop pod. It has two parts:

- **Web server** (`server/index.js`): a Node.js/Express app that serves the operator dashboard and runs a WebSocket server that relays messages between connected clients.
- **CAN bridge** (`can-bridge/main_can.c`): a C program that connects to the WebSocket server as a client, receives pod state commands from the dashboard, and talks to the pod over CAN FD. Every 10 seconds it sends sensor data (temperature and pressure) to the dashboard as JSON.

## Project structure

```
server/index.js         Express + WebSocket server
public/                 Dashboard pages (home, pod interface, simulator, logs, settings)
  pod-interface.html    Control panel for the real pod
  simulator.html        The same control panel, driving a simulated pod
  css/main.css          Shared styles for every page
  css/pod-interface.css Styles for the control panel (both modes)
  js/panel.js           The control panel UI, shared by both modes
  js/protocol.js        Messages between the panel and the pod (docs/protocol.md)
  js/pods/real-pod.js   Pod connection over the WebSocket to the server and C bridge
  js/pods/sim-pod.js    Pod connection to a pod simulated in the browser
  js/pod-interface.js   Starts the panel with the real pod
  js/simulator.js       Starts the panel with the simulated pod
  js/limits.js, js/settings.js  Upper limits, edited on Settings and used by the panel
  css/logs.css, js/logs.js  Logs page: a terminal of the shared log and WebSocket traffic
  js/log-store.js       Shared log that pages write to and the Logs page reads
can-bridge/main_can.c   Current CAN <-> WebSocket bridge
archive/old_main_can.c  Previous version of the bridge (kept for reference)
archive/dashboard-classic/  Previous dashboard design (kept for reference, not served)
archive/pod-interface-state-line/  Previous pod interface with the state line (not served)
docs/setup-notes.txt    Environment setup notes
docs/protocol.md        Messages between the dashboard and the pod
docs/plan.md            Roadmap: Vercel-hosted demo with a simulated pod, and backlog
```

## Requirements

- Node.js
- For the CAN bridge (Linux, with SocketCAN):
  - libwebsockets
  - json-c
  - OpenSSL (may only be needed on Windows)

## Running the server

```bash
npm install
npm start
```

The server listens on `http://localhost:3000` (set the `PORT` environment variable to change it).

Pages:

| Route                 | Page                     |
|-----------------------|--------------------------|
| `/`                   | Home screen              |
| `/pod-interface`      | Pod interface (real pod) |
| `/simulator`          | Simulator                |
| `/logs`               | Logs (terminal)          |
| `/settings`           | Settings                 |

The control panel steps the pod through its run with Proceed, with Emergency stop, critical warnings, confirmations, a launch checklist and live readouts on one screen. It comes in two modes that share the same panel code and the same messages ([docs/protocol.md](docs/protocol.md)):

- **Pod interface** (`/pod-interface`): the real pod. Commands go over the WebSocket to the server and on to the C CAN bridge; replies and readings come back the same way. Readings the bridge does not send yet show "No data".
- **Simulator** (`/simulator`): a pod simulated in the browser. Nothing is sent to the server or the bridge. Marked **Simulation** in the header, with buttons that cut the link or drop the next command, to show how the panel handles those failures.

Limits set on Settings and the Logs page are stored in the browser for now.

## Building the CAN bridge

On Linux with the libraries above installed:

```bash
gcc can-bridge/main_can.c -o main_can -lwebsockets -ljson-c
./main_can
```

The bridge connects to the WebSocket server at `localhost:3000` and opens three CAN interfaces:

- `can0`: pod states
- `can1`: sensor data
- `can2`: internal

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
