const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const path = require('path');
const app = express();

const PUBLIC_DIR = path.join(__dirname, '..', 'public');


app.use(express.static(PUBLIC_DIR));

app.get('/', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'home-screen.html'));
  });
  
app.get('/pod-interface', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'pod-interface.html'));
});

app.get('/simulator', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'simulator.html'));
});

app.get('/logs', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'logs.html'));
});

// Old address of the Logs page
app.get('/error-log-warnings', (req, res) => {
    res.redirect(301, '/logs');
});

app.get('/settings', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'settings.html'));
});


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
