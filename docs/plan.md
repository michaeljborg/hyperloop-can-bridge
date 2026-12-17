# Hyperloop CAN files: plan

As of 2026-12-15.

## Goal

Present the repo as a public demo: the operator dashboard hosted on Vercel, driving a simulated pod where the real C CAN bridge runs on a real Linux system. The C side must not be faked in JavaScript; CAN frames should pass through the Linux kernel's SocketCAN layer.

The simulation is one track of work. The repo also has independent cleanup and feature work (see [Other repo backlog](#other-repo-backlog)) that goes ahead whether or not the simulation pans out.

## Done so far

All of this is on `main` on GitHub, every commit authored with the GitHub noreply email.

| Date | Commit | Change |
| --- | --- | --- |
| 2026-12-15 | `e31ca80` | chore(deps): remove unused `node-libcurl`; `npm install` now works on Node 26 |
| 2026-12-15 | `c1e067c` | refactor(dashboard): rebuild the 4 pages as plain HTML with one shared `css/main.css`; same look, flexible layout, one logo file, real inputs on Settings, demo data only with `?demo` |
| 2026-12-15 | `59ea149` | chore(assets): remove 294 images no page used |
| 2026-12-15 | `d7f62e8` | refactor(structure): move code into `server/`, `can-bridge/`, `archive/` and `docs/`; add `npm start` |
| 2026-12-15 | force push | Rewrote the 2 older commits to the noreply email, keeping their dates |

## Architecture

The dashboard is a static site on Vercel; the pod is a Vercel Sandbox VM where the existing C bridge and a new C pod simulator exchange real CAN frames through the kernel.

```mermaid
flowchart TB
    browser["Browser<br/><small>Operator dashboard</small>"]

    subgraph vercel["Vercel project"]
        direction LR
        static["Static dashboard<br/><small>public/ pages, css, js</small>"]
        api["/api/pod function<br/><small>starts or resumes the VM</small>"]
        static --> api
    end

    subgraph sandbox["Vercel Sandbox: Linux microVM (Ubuntu)"]
        direction TB
        relay["WebSocket relay<br/><small>server/index.js</small>"]
        bridge["main_can (C bridge)<br/><small>existing C code, built with gcc</small>"]
        kernel["Linux kernel: SocketCAN<br/><small>vcan0 states · vcan1 sensors · vcan2 internal</small>"]
        sim["pod_sim (new, C)<br/><small>simulated pod boards<br/>acks states, sends sensors</small>"]
        relay <-- WebSocket --> bridge
        bridge <-- CAN frames --> kernel
        kernel <-- CAN frames --> sim
    end

    browser -- HTTPS --> static
    api -- "create / resume" --> sandbox
    browser <-- "WebSocket (wss)" --> relay

    style kernel stroke-width:2px
```

The dashboard asks `/api/pod` for a pod, which creates or resumes the sandbox and returns its public `wss://…vercel.run` address; from then on the browser talks to the sandbox directly. Inside, the relay passes state commands to `main_can`, which sends them on `vcan0`; `pod_sim` acknowledges them and sends sensor frames on `vcan1`. A live `candump` panel on the dashboard can show the raw frames to prove the CAN traffic is real.

## Why Vercel Sandbox

Vercel Sandbox is the only Vercel product that both gives a real Linux kernel with root access and accepts inbound connections from the browser.

| Option | Real Linux kernel + root | Browser can connect | Fit |
| --- | --- | --- | --- |
| Vercel Sandbox | Yes: Firecracker microVM, Ubuntu, `sudo` | Yes: up to 15 public ports at `*.vercel.run` | Chosen |
| Vercel Daemons (Public Beta) | Container, not a VM | No inbound traffic at all | Ruled out |
| Vercel Functions | No | Request/response only; no long-lived WebSocket server | Only for the `/api/pod` launcher |

Sandbox limits that shape the design: a session lasts at most 45 minutes on Hobby (24 hours on Pro), so the pod is powered on demand rather than always on. Persistent sandboxes snapshot on stop, so a prepared image (compiled binaries, packages installed) resumes quickly. Source: [Vercel Sandbox docs](https://vercel.com/docs/vercel-sandbox).

## Risks and fallbacks

The whole design rests on one unverified fact: whether the sandbox's kernel can load the `vcan` module. That gets tested first, before any other simulation work.

| Risk | Impact | Fallback |
| --- | --- | --- |
| Sandbox kernel has no `vcan` / CAN support | No SocketCAN, so the C code can't open its interfaces | 1) `LD_PRELOAD` shim that maps `AF_CAN` sockets onto local UDP; the C code stays unchanged but frames skip the kernel CAN layer. 2) Run the pod VM elsewhere (Fly.io Machine or a small VPS) and keep only the dashboard on Vercel |
| 45-minute session cap on Hobby | Pod shuts down mid-demo | Show a session timer; let visitors power it on again; upgrade to Pro if needed |
| Cost of many visitors each starting a VM | Usage bill | One shared pod per time window instead of one per visitor; cap concurrent sessions |
| Public pod URL | Anyone with it can send states | Short-lived sessions, a token issued by `/api/pod`, nothing real attached |

Open question: one shared pod for all visitors, or one pod per visitor?

## C bridge fixes and protocol alignment

**Done:** `can-bridge/main_can.c` has been rewritten. It compiles cleanly against libwebsockets 4.3 and json-c, and every item below is fixed. It has not been run against a CAN bus yet. The format it follows, and what is still placeholder, is in [protocol.md](protocol.md). The notes below are kept for the record.

`can-bridge/main_can.c` did not compile, and when it did it never sent a CAN frame. These fixes are needed for the simulation and are worth doing regardless.

**Compile errors**

- Missing `;` after `connect_info.host = lws_canonical_hostname(context)`
- `#define FOLLOWERS 1;` has a trailing semicolon
- Callback takes `const struct lws *wsi`; libwebsockets expects a non-const pointer
- Declarations directly after `case` labels (an error before C23)
- `response` is never declared

**Runtime bugs**

- `lws_write` needs `LWS_PRE` bytes of headroom before the buffer
- `create_socket` ignores the `ioctl` result and leaks the socket when `bind` fails
- `canfd_frame` is filled using `can_dlc` (the field is `len`), and frames are read with `sizeof(struct can_frame)`, which cuts CAN FD frames to 8 bytes

**Missing behaviour**

- On a state message: map it to its CAN ID and call `send_state` on `can0`, then reply `Success` or `Fail` based on the follower's acknowledgement
- Read sensor frames from `can1` into `sensors_data` instead of always sending zeros
- Make the interface names (`can0` vs `vcan0`) and the server address configurable

**Dashboard and bridge disagree**

| Item | Dashboard sends / expects | C bridge sends / expects |
| --- | --- | --- |
| State names | `TRACK_MOUNTING`, `READY_TO_LAUNCH`, `DESTINATION_REACHED` | `TRACK`, `READY`; no destination-reached state |
| Sensor JSON keys | `temperatures`, `pressures` | `temperature_sensors`, `pressure_sensors` |
| Relay | Server broadcasts every message to every other client, so other dashboards receive state commands | Expects only replies meant for it |

Open question: which side's state names are canonical? They should match the pod firmware.

**Update:** the dashboard now follows the bridge. It sends `TRACK` and `READY`, accepts `temperature_sensors`/`pressure_sensors`, and ignores commands relayed from other screens. It also defines a `readings` message with named fields that the bridge should send instead. See [protocol.md](protocol.md), including the bridge work still needed.

## Milestones

Start with the vcan feasibility test (step 0): it takes about 2 minutes and decides how steps 3 to 5 are built.

```mermaid
flowchart LR
    subgraph free["No dependency on the test"]
        direction LR
        s1["1 · Fix C bridge<br/><small>compile, send frames,<br/>align with dashboard</small>"]
        s2["2 · pod_sim in C<br/><small>simulated pod boards,<br/>test on local vcan</small>"]
        s1 --> s2
    end

    subgraph gated["Gated on the vcan test"]
        direction LR
        s0["0 · vcan test<br/><small>throwaway sandbox:<br/>modprobe, cansend</small>"]
        gate{"vcan in<br/>Sandbox?"}
        s3["3 · Sandbox image<br/><small>build script, gcc,<br/>snapshot for resume</small>"]
        s4["4 · Launcher + UI<br/><small>/api/pod, Power on,<br/>timer, candump panel</small>"]
        s5["5 · Deploy + show<br/><small>Vercel production,<br/>README demo GIF</small>"]
        fb["Fallback<br/><small>UDP shim, or an<br/>external Linux VM</small>"]
        s0 --> gate
        gate -- yes --> s3
        gate -- no --> fb
        fb -- adapt --> s3
        s3 --> s4 --> s5
    end

    s2 --> s3

    style gate stroke-width:2px
```

Steps 1 and 2 run on any Linux machine with `vcan`, so they go ahead in parallel with the test and are useful even if the Vercel hosting changes. Step 0 needs the `sandbox` CLI installed and logged in to the project's Vercel account.

## Other repo backlog

This work does not depend on the simulation and can be picked up in any order.

**Dashboard**

- [ ] Wire the Emergency Stop button. It does nothing yet, and the CAN protocol defines no stop message; decide what it should send (for example the `FAULT` state)
- [ ] Save Settings thresholds (server endpoint or browser storage) and use them to flag readings
- [ ] Replace the placeholder Error 1 to Error 8 list with real warnings from threshold breaches and `Fail` replies
- [ ] Fill the empty sensor-graph panel with a live chart of temperatures and pressures
- [ ] Make the trip panel real: duration and distance instead of the fixed `00:00 Hr` and `000 Km`

**Server**

- [ ] Stop the relay from echoing state commands to other dashboards: route dashboard messages to the bridge and bridge messages to dashboards
- [ ] Drop the hard-coded `WebSocket connection established` greeting, or make it JSON

**Repo presentation**

- [ ] Restyle the README in the showcase format: demo GIF, features, setup, stack
- [ ] Remove or narrow `.gitattributes`, which marks the hand-written HTML, CSS and JS as vendored and hides them from GitHub's language stats
- [ ] Add a license, GitHub description and topics
- [ ] Add basic tests: server routes, and a C build check in CI

**Local cleanup**

- [ ] Delete the `backup/pre-email-rewrite` branch and `refs/original/`, which still hold the old email addresses
