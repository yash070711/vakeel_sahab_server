// server/index.js
import express, { json } from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import { registerUser, loginUser, setLawyerStatus, getAvailableLawyers } from './apiHandlers.js';
import { handleConnection } from './websocketHandler.js';
import { verifyToken } from './auth.js';

const app = express();
app.use(cors());
app.use(json());

// --- REST API Endpoints ---
app.post('/register', registerUser);
app.post('/login', loginUser);
app.post('/lawyers/status', verifyToken, setLawyerStatus); // Protected route
app.get('/lawyers/available', getAvailableLawyers);

// --- HTTP and WebSocket Server Setup ---
const server = createServer(app);
const wss = new WebSocketServer({ server });

handleConnection(wss); // Pass the wss instance to the handler

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Server is listening on port ${PORT}`);
});
