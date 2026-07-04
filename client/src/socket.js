import { io } from "socket.io-client";

// In dev, Vite proxies /socket.io to the signaling server (see vite.config.js).
// In production, the client is served by the same server, so same-origin works too.
const URL = import.meta.env.VITE_SERVER_URL || undefined;

export const socket = io(URL, {
  autoConnect: false,
  transports: ["websocket", "polling"],
});
