import http from 'node:http';
import { Server } from 'socket.io';
import { createApp } from './app.js';
import { config } from './config.js';
import { setupMatchmaking } from './socket/matchmaking.js';

process.on('unhandledRejection', (err) => {
  console.error('[server] Unhandled promise rejection:', err?.message || err);
});

process.on('uncaughtException', (err) => {
  console.error('[server] Uncaught exception:', err?.message || err);
});

const app = createApp();
const server = http.createServer(app);
server.requestTimeout = 60_000;
server.headersTimeout = 65_000;

const io = new Server(server, {
  cors: {
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173', ...config.clientOrigins],
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

setupMatchmaking(io);

server.listen(config.port, () => {
  console.log(`Server running on port ${config.port}`);
});
