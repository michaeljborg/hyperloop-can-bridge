const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const path = require('path');
const app = express();

const PUBLIC_DIR = path.join(__dirname, '..', 'public');


app.use(express.static(PUBLIC_DIR));

// Each page is served at its own address for the real pod, and under /sim
// for the simulator. Both use the same HTML; js/mode.js tells them apart.
const PAGES = {
    '': 'home-screen.html',
    '/pod-interface': 'pod-interface.html',
    '/logs': 'logs.html',
    '/settings': 'settings.html',
};
for (const [route, file] of Object.entries(PAGES)) {
    const send = (req, res) => res.sendFile(path.join(PUBLIC_DIR, file));
    app.get(route || '/', send);
    app.get('/sim' + route, send);
}

// Old addresses
app.get('/error-log-warnings', (req, res) => res.redirect(301, '/logs'));
app.get('/simulator', (req, res) => res.redirect(301, '/sim/pod-interface'));


// Create an HTTP server from the Express app
const server = http.createServer(app);

// Attach WebSocket server to the HTTP server
const wss = new WebSocketServer({ server });

wss.on('connection', function connection(ws) {
    ws.on('message', function incoming(message) {
        console.log('received: %s', message);
        // Broadcast the message to all clients except the sender
        wss.clients.forEach(function each(client) {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
                client.send(message);
            }
        });
    });

    // Send a welcome message to the newly connected client
    ws.send('WebSocket connection established');
});

// Listen on the same PORT for both HTTP and WebSocket
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
