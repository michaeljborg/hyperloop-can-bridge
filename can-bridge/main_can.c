// Queen's Hyperloop CAN bridge
//
// Links the control panel to the pod. It connects to the dashboard server as
// a WebSocket client (libwebsockets) and to the pod's three CAN FD buses
// (SocketCAN). See docs/protocol.md for every message.
//
//   States bus (can0)    A state command from the panel, such as "LAUNCH", is
//                        sent as a frame with that state's extended ID. Each
//                        follower answers with one frame; data[0] = 0 means
//                        accepted. The panel gets "Success" once every
//                        follower has accepted, and "Fail" otherwise.
//   Sensors bus (can1)   Every second the bridge sends a sensor request
//                        (0xFF01 + follower) to each follower in turn, which
//                        answers with 4 packets. The decoded readings go to
//                        the panel as JSON.
//   Internal bus (can2)  Only listened to.
//
// Every frame sent or received on any bus is also forwarded to the server,
// for the CAN dumps page.
//
// Build:  gcc can-bridge/main_can.c -o main_can -lwebsockets -ljson-c
// Run:    ./main_can
//
// Settings, from environment variables:
//   QH_SERVER_HOST    dashboard server host (default localhost)
//   QH_SERVER_PORT    dashboard server port (default 3000)
//   QH_CAN_STATES     states bus interface (default can0)
//   QH_CAN_SENSORS    sensors bus interface (default can1)
//   QH_CAN_INTERNAL   internal bus interface (default can2)
// For testing without hardware, use virtual buses: QH_CAN_STATES=vcan0, ...

#define _DEFAULT_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <net/if.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <linux/can.h>
#include <linux/can/raw.h>

#include <json-c/json.h>
#include <libwebsockets.h>

// ---------- CAN IDs (extended) ----------

// Was the #define INIT, FAULT, ... list in the original main_can.c
static const struct {
    const char *name; // as sent by the panel
    uint32_t id;
} STATES[] = {
    {"INIT", 0x00001000},
    {"FAULT", 0x00001100},
    {"SAFE_TO_APPROACH", 0x00001200},
    {"COAST", 0x00001300},
    {"BRAKE", 0x00001400},
    {"CRAWL", 0x00001500},
    {"TRACK", 0x00001600},
    {"READY", 0x00001700},
    {"LAUNCH", 0x0000FF00},
};
#define STATE_COUNT (sizeof(STATES) / sizeof(STATES[0]))
#define READY_ID 0x00001700 // was READY

// Sensor request to follower n is SENSOR_REQUEST + n (0xFF01 is the first)
#define SENSOR_REQUEST 0x0000FF01 // was MASTER_REQUEST in old_main_can.c

// ---------- Timing and sizes ----------

#define FOLLOWERS 1                 // nodes on the pod that answer the bridge (was "#define FOLLOWERS 1;")
#define PACKETS_PER_FOLLOWER 4      // sensor packets each follower sends
#define STATE_REPLY_TIMEOUT_MS 1000 // followers must accept a state within this
#define SENSOR_PERIOD_MS 1000       // how often sensors are requested
#define SENSOR_REPLY_TIMEOUT_MS 200 // per follower
#define RECONNECT_MS 3000           // wait before reconnecting to the server
#define OUTBOX_SIZE 512             // messages waiting to go to the server

// ---------- Buses ----------

enum { BUS_STATES, BUS_SENSORS, BUS_INTERNAL, BUS_COUNT };
static const char *BUS_ROLE[BUS_COUNT] = {"states", "sensors", "internal"};

static struct {
    const char *ifname;
    int fd; // -1 if the interface could not be opened
} bus[BUS_COUNT];

// ---------- Server connection ----------

static struct {
    const char *host;
    int port;
} server;

static struct lws_context *context;
static struct lws *ws_conn;   // NULL while not connected
static int64_t reconnect_at;  // 0 if no reconnect is scheduled
static volatile sig_atomic_t running = 1;

// Messages waiting to be written to the server, oldest first.
// Replaces the sensor_flag and response_flag globals of the original.
static char *outbox[OUTBOX_SIZE];
static int out_head, out_count;

// ---------- Commands and sensors in progress ----------

static struct {
    int active;
    const char *name;
    int replies;
    int accepted; // stays 1 while every reply so far has data[0] = 0
    int64_t deadline;
} pending_state;

static struct {
    int active;
    int follower;
    int packet;
    int64_t deadline;
} sensor_poll;

// Replace sensors_data[6] (original) and sensors[FOLLOWERS][4][20] (old_main_can.c)
static uint8_t packets[FOLLOWERS][PACKETS_PER_FOLLOWER][CANFD_MAX_DLEN];
static uint8_t packet_len[FOLLOWERS][PACKETS_PER_FOLLOWER]; // 0 = not received

// ---------- Helpers ----------

static int64_t clock_ms(clockid_t clock) {
    struct timespec ts;
    clock_gettime(clock, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}
#define MONO_MS() clock_ms(CLOCK_MONOTONIC) // for timeouts
#define WALL_MS() clock_ms(CLOCK_REALTIME)  // for timestamps

static const char *env_or(const char *name, const char *fallback) {
    const char *value = getenv(name);
    return value && *value ? value : fallback;
}

// Was map_state_to_id()
static uint32_t state_id(const char *name) {
    for (size_t i = 0; i < STATE_COUNT; i++) {
        if (strcmp(name, STATES[i].name) == 0) return STATES[i].id;
    }
    return 0;
}

// Commands are upper case words, like "LAUNCH". Anything else from the server
// (such as its welcome message) is not meant for the bridge.
static int looks_like_command(const char *text) {
    if (!*text) return 0;
    for (const char *c = text; *c; c++) {
        if (!((*c >= 'A' && *c <= 'Z') || *c == '_')) return 0;
    }
    return 1;
}

static void on_signal(int sig) {
    (void)sig;
    running = 0;
}

// ---------- Messages to the server ----------

static void clear_outbox(void) {
    while (out_count) {
        free(outbox[out_head]);
        out_head = (out_head + 1) % OUTBOX_SIZE;
        out_count--;
    }
}

// Queue a text message for the server. Dropped if not connected; if the
// queue is full the oldest message is dropped.
// Replaces setting response_flag / sensor_flag and calling lws_callback_on_writable().
static void send_text(const char *text) {
    if (!ws_conn) return;
    if (out_count == OUTBOX_SIZE) {
        free(outbox[out_head]);
        out_head = (out_head + 1) % OUTBOX_SIZE;
        out_count--;
    }
    char *copy = strdup(text);
    if (!copy) return;
    outbox[(out_head + out_count) % OUTBOX_SIZE] = copy;
    out_count++;
    lws_callback_on_writable(ws_conn);
}

// Forward a frame to the CAN dumps page
static void report_frame(int b, const char *dir, const struct canfd_frame *f, int is_fd) {
    char data[CANFD_MAX_DLEN * 2 + 1] = "";
    uint8_t len = f->len > CANFD_MAX_DLEN ? CANFD_MAX_DLEN : f->len;
    for (int i = 0; i < len; i++) sprintf(data + i * 2, "%02X", f->data[i]);

    int ext = (f->can_id & CAN_EFF_FLAG) != 0;
    uint32_t id = ext ? (f->can_id & CAN_EFF_MASK) : (f->can_id & CAN_SFF_MASK);

    char msg[512];
    snprintf(msg, sizeof msg,
             "{\"type\":\"can\",\"bus\":\"%s\",\"ifname\":\"%s\",\"dir\":\"%s\",\"id\":\"%0*X\","
             "\"ext\":%s,\"fd\":%s,\"len\":%u,\"data\":\"%s\",\"t\":%lld}",
             BUS_ROLE[b], bus[b].ifname, dir, ext ? 8 : 3, id,
             ext ? "true" : "false", is_fd ? "true" : "false", len, data,
             (long long)WALL_MS());
    send_text(msg);
}

// ---------- CAN ----------

// Open a CAN FD raw socket on an interface. Returns -1 on failure, so the
// bridge can keep running with the buses it has.
// Was create_socket()
static int open_bus(const char *ifname) {
    int s = socket(PF_CAN, SOCK_RAW, CAN_RAW);
    if (s < 0) {
        perror("socket");
        return -1;
    }

    struct ifreq ifr;
    memset(&ifr, 0, sizeof ifr);
    strncpy(ifr.ifr_name, ifname, IFNAMSIZ - 1);
    if (ioctl(s, SIOCGIFINDEX, &ifr) < 0) {
        fprintf(stderr, "CAN interface %s not found: %s\n", ifname, strerror(errno));
        close(s);
        return -1;
    }

    int enable_fd = 1;
    if (setsockopt(s, SOL_CAN_RAW, CAN_RAW_FD_FRAMES, &enable_fd, sizeof enable_fd) < 0) {
        fprintf(stderr, "CAN FD not available on %s: %s\n", ifname, strerror(errno));
        close(s);
        return -1;
    }

    struct sockaddr_can addr;
    memset(&addr, 0, sizeof addr);
    addr.can_family = AF_CAN;
    addr.can_ifindex = ifr.ifr_ifindex;
    if (bind(s, (struct sockaddr *)&addr, sizeof addr) < 0) {
        fprintf(stderr, "Cannot bind to %s: %s\n", ifname, strerror(errno));
        close(s);
        return -1;
    }

    // Never block the loop: frames are read when poll() says they are there.
    fcntl(s, F_SETFL, fcntl(s, F_GETFL, 0) | O_NONBLOCK);
    return s;
}

// Sends one frame. The frame-writing part of the original send_state()
static int can_send(int b, uint32_t id, const uint8_t *data, uint8_t len) {
    if (bus[b].fd < 0) return -1;
    struct canfd_frame f;
    memset(&f, 0, sizeof f);
    f.can_id = id | CAN_EFF_FLAG;
    f.len = len;
    if (len) memcpy(f.data, data, len);
    if (write(bus[b].fd, &f, CANFD_MTU) != CANFD_MTU) {
        fprintf(stderr, "Cannot send frame %08X on %s: %s\n", id, bus[b].ifname, strerror(errno));
        return -1;
    }
    report_frame(b, "tx", &f, 1);
    return 0;
}

// ---------- States ----------

static void finish_state(int success) {
    printf("%s: %s\n", pending_state.name, success ? "Success" : "Fail");
    send_text(success ? "Success" : "Fail");
    pending_state.active = 0;
}

// A state command from the panel. Does what the original send_state() and
// the "DO WHATEVER ACTION WITH STATE HERE" placeholder in the callback were for.
static void handle_command(const char *text) {
    if (!looks_like_command(text)) return;
    printf("Received state: %s\n", text);

    uint32_t id = state_id(text);
    if (!id) {
        fprintf(stderr, "Unknown state: %s\n", text);
        send_text("Fail");
        return;
    }

    // A newer command replaces one still waiting for its followers.
    if (pending_state.active) finish_state(0);

    uint8_t data[4] = {0};
    uint8_t len = id == READY_ID ? 4 : 1; // READY carries 4 bytes, the rest 1
    if (can_send(BUS_STATES, id, data, len) < 0) {
        send_text("Fail");
        return;
    }

    for (size_t i = 0; i < STATE_COUNT; i++) {
        if (STATES[i].id == id) pending_state.name = STATES[i].name;
    }
    pending_state.active = 1;
    pending_state.replies = 0;
    pending_state.accepted = 1;
    pending_state.deadline = MONO_MS() + STATE_REPLY_TIMEOUT_MS;
}

// Was read_state_responses() in old_main_can.c (which waited on each read)
static void on_state_reply(const struct canfd_frame *f) {
    pending_state.replies++;
    if (f->len > 0 && f->data[0] != 0) pending_state.accepted = 0;
    if (pending_state.replies >= FOLLOWERS) finish_state(pending_state.accepted);
}

// ---------- Sensors ----------

static int16_t le16(const uint8_t *p) {
    return (int16_t)(p[0] | (p[1] << 8));
}

// Was serialize_sensors().
// Turn the packets into the readings JSON. PLACEHOLDER LAYOUT, from follower 1:
//   packet 1: 4 temperatures, int16 little-endian, 0.1 °C each (bytes 0-7)
//   packet 2: 2 pressures, int16 little-endian, kPa each (bytes 0-3)
//   packets 3 and 4: not decoded yet
// Change this to the firmware's real layout. A value whose packet did not
// arrive is sent as null.
static void publish_sensors(void) {
    int any = 0;
    for (int j = 0; j < PACKETS_PER_FOLLOWER; j++) any |= packet_len[0][j] != 0;
    if (!any) return; // no follower answered: send nothing rather than zeros

    json_object *root = json_object_new_object();
    json_object *temps = json_object_new_array();
    json_object *pressures = json_object_new_array();

    for (int i = 0; i < 4; i++) {
        int ok = packet_len[0][0] >= (i + 1) * 2;
        json_object_array_add(temps, ok ? json_object_new_double(le16(&packets[0][0][i * 2]) / 10.0) : NULL);
    }
    for (int i = 0; i < 2; i++) {
        int ok = packet_len[0][1] >= (i + 1) * 2;
        json_object_array_add(pressures, ok ? json_object_new_double(le16(&packets[0][1][i * 2])) : NULL);
    }

    json_object_object_add(root, "temperature_sensors", temps);
    json_object_object_add(root, "pressure_sensors", pressures);
    send_text(json_object_to_json_string(root));
    json_object_put(root);
}

// request_follower(), next_follower(), start_sensor_poll() and
// on_sensor_packet() together were master_request() in old_main_can.c
static void request_follower(int follower) {
    sensor_poll.follower = follower;
    sensor_poll.packet = 0;
    sensor_poll.deadline = MONO_MS() + SENSOR_REPLY_TIMEOUT_MS;
    memset(packet_len[follower], 0, sizeof packet_len[follower]);
    uint8_t data[1] = {0};
    // If the request cannot be sent, the timeout moves on to the next follower.
    can_send(BUS_SENSORS, SENSOR_REQUEST + follower, data, 1);
}

static void next_follower(void) {
    if (sensor_poll.follower + 1 < FOLLOWERS) {
        request_follower(sensor_poll.follower + 1);
    } else {
        sensor_poll.active = 0;
        publish_sensors();
    }
}

static void start_sensor_poll(void) {
    if (bus[BUS_SENSORS].fd < 0) return;
    sensor_poll.active = 1;
    request_follower(0);
}

static void on_sensor_packet(const struct canfd_frame *f) {
    int i = sensor_poll.follower, j = sensor_poll.packet;
    uint8_t len = f->len > CANFD_MAX_DLEN ? CANFD_MAX_DLEN : f->len;
    memcpy(packets[i][j], f->data, len);
    packet_len[i][j] = len ? len : 1;
    if (++sensor_poll.packet >= PACKETS_PER_FOLLOWER) next_follower();
}

// ---------- Reading frames ----------

static void read_bus(int b) {
    for (;;) {
        struct canfd_frame f;
        ssize_t n = read(bus[b].fd, &f, sizeof f);
        if (n < 0) {
            if (errno != EAGAIN && errno != EWOULDBLOCK) perror("read");
            return;
        }
        if (n != CAN_MTU && n != CANFD_MTU) continue; // not a CAN frame

        report_frame(b, "rx", &f, n == CANFD_MTU);
        if (b == BUS_STATES && pending_state.active) on_state_reply(&f);
        else if (b == BUS_SENSORS && sensor_poll.active) on_sensor_packet(&f);
    }
}

// ---------- WebSocket ----------

static void connect_server(void);

static void schedule_reconnect(void) {
    ws_conn = NULL;
    clear_outbox();
    reconnect_at = MONO_MS() + RECONNECT_MS;
}

// Was callback_websockets()
static int callback_bridge(struct lws *wsi, enum lws_callback_reasons reason,
                           void *user, void *in, size_t len) {
    (void)user;
    static char message[256];
    static size_t message_len;
    static int too_long;

    switch (reason) {
    case LWS_CALLBACK_CLIENT_ESTABLISHED:
        printf("Connected to %s:%d\n", server.host, server.port);
        ws_conn = wsi;
        break;

    case LWS_CALLBACK_CLIENT_RECEIVE:
        // A message can arrive in pieces: collect it, then handle it whole.
        if (lws_is_first_fragment(wsi)) {
            message_len = 0;
            too_long = 0;
        }
        if (message_len + len < sizeof message) {
            memcpy(message + message_len, in, len);
            message_len += len;
        } else {
            too_long = 1; // nothing that long is a command
        }
        if (lws_is_final_fragment(wsi) && !lws_remaining_packet_payload(wsi) && !too_long) {
            message[message_len] = '\0';
            handle_command(message);
        }
        break;

    case LWS_CALLBACK_CLIENT_WRITEABLE: {
        if (!out_count) break;
        char *text = outbox[out_head];
        out_head = (out_head + 1) % OUTBOX_SIZE;
        out_count--;

        size_t n = strlen(text);
        unsigned char *buf = malloc(LWS_PRE + n);
        if (!buf) {
            free(text);
            break;
        }
        memcpy(buf + LWS_PRE, text, n); // lws needs LWS_PRE bytes free before the data
        int written = lws_write(wsi, buf + LWS_PRE, n, LWS_WRITE_TEXT);
        free(buf);
        free(text);
        if (written < (int)n) return -1; // closes the connection
        if (out_count) lws_callback_on_writable(wsi);
        break;
    }

    case LWS_CALLBACK_CLIENT_CONNECTION_ERROR:
        fprintf(stderr, "Cannot connect to %s:%d: %s. Retrying in %d s.\n", server.host, server.port,
                in ? (char *)in : "unknown error", RECONNECT_MS / 1000);
        schedule_reconnect();
        break;

    case LWS_CALLBACK_CLIENT_CLOSED:
        fprintf(stderr, "Server connection closed. Retrying in %d s.\n", RECONNECT_MS / 1000);
        schedule_reconnect();
        break;

    default:
        break;
    }
    return 0;
}

static const struct lws_protocols protocols[] = {
    {"qh-bridge", callback_bridge, 0, 512, 0, NULL, 0}, // was "default-protocol"
    LWS_PROTOCOL_LIST_TERM,
};

// Was the connect_info block in the original main()
static void connect_server(void) {
    struct lws_client_connect_info ci;
    memset(&ci, 0, sizeof ci);
    ci.context = context;
    ci.address = server.host;
    ci.port = server.port;
    ci.path = "/";
    ci.host = server.host;
    ci.origin = server.host;
    ci.local_protocol_name = protocols[0].name; // our callback; no subprotocol is requested
    if (!lws_client_connect_via_info(&ci)) schedule_reconnect();
}

// ---------- Main ----------

int main(void) {
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    setvbuf(stdout, NULL, _IOLBF, 0);

    server.host = env_or("QH_SERVER_HOST", "localhost");
    server.port = atoi(env_or("QH_SERVER_PORT", "3000"));
    bus[BUS_STATES].ifname = env_or("QH_CAN_STATES", "can0");
    bus[BUS_SENSORS].ifname = env_or("QH_CAN_SENSORS", "can1");
    bus[BUS_INTERNAL].ifname = env_or("QH_CAN_INTERNAL", "can2");

    for (int b = 0; b < BUS_COUNT; b++) {
        bus[b].fd = open_bus(bus[b].ifname);
        printf("%s bus on %s: %s\n", BUS_ROLE[b], bus[b].ifname, bus[b].fd >= 0 ? "open" : "unavailable");
    }

    lws_set_log_level(LLL_ERR | LLL_WARN, NULL);
    struct lws_context_creation_info info;
    memset(&info, 0, sizeof info);
    info.port = CONTEXT_PORT_NO_LISTEN;
    info.protocols = protocols;
    info.gid = -1;
    info.uid = -1;
    context = lws_create_context(&info);
    if (!context) {
        fprintf(stderr, "libwebsockets init failed\n");
        return 1;
    }
    connect_server();

    int64_t next_sensor_poll = MONO_MS() + SENSOR_PERIOD_MS;

    while (running) {
        // Wait up to 10 ms for frames on any open bus
        struct pollfd fds[BUS_COUNT];
        int which[BUS_COUNT], nfds = 0;
        for (int b = 0; b < BUS_COUNT; b++) {
            if (bus[b].fd < 0) continue;
            fds[nfds].fd = bus[b].fd;
            fds[nfds].events = POLLIN;
            which[nfds++] = b;
        }
        if (nfds) poll(fds, nfds, 10);
        else usleep(10000);
        for (int i = 0; i < nfds; i++) {
            if (fds[i].revents & POLLIN) read_bus(which[i]);
        }

        // WebSocket events (connect, receive, write), without waiting
        lws_service(context, -1);

        int64_t now = MONO_MS();
        if (pending_state.active && now >= pending_state.deadline) {
            fprintf(stderr, "%s: %d of %d followers answered in time\n", pending_state.name,
                    pending_state.replies, FOLLOWERS);
            finish_state(0);
        }
        if (sensor_poll.active && now >= sensor_poll.deadline) next_follower();
        if (!sensor_poll.active && now >= next_sensor_poll) {
            next_sensor_poll = now + SENSOR_PERIOD_MS;
            start_sensor_poll();
        }
        if (!ws_conn && reconnect_at && now >= reconnect_at) {
            reconnect_at = 0;
            connect_server();
        }
    }

    printf("Stopping\n");
    for (int b = 0; b < BUS_COUNT; b++) {
        if (bus[b].fd >= 0) close(bus[b].fd);
    }
    clear_outbox();
    lws_context_destroy(context);
    return 0;
}
