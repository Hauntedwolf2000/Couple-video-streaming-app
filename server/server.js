require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const cors = require("cors");
const helmet = require("helmet");
const { Server } = require("socket.io");
const { nanoid } = require("nanoid");

const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "*";
// Warn loudly if running in a real deployment without locking CORS down.
if (CLIENT_ORIGIN === "*" && process.env.NODE_ENV === "production") {
  console.warn(
    "[security] CLIENT_ORIGIN is not set — accepting connections from any origin. " +
      "Set CLIENT_ORIGIN in your environment to your app's real URL."
  );
}

const app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    // The client fetches its own fonts/scripts from a couple of CDNs and needs
    // camera/mic permissions, so we relax just enough of the default CSP for that.
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);
app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json({ limit: "10kb" }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CLIENT_ORIGIN },
  maxHttpBufferSize: 1e8,
});

// roomCode -> { members: Map<socketId, {isHost}>, host: socketId, hostToken: string, createdAt }
const rooms = new Map();
const ROOM_CODE_RE = /^[A-Z0-9]{6}$/;
const MAX_CHAT_LEN = 500;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000; // rooms older than this get swept even if "stuck"

// ---- very small in-memory rate limiter, keyed per socket, per event ----
const buckets = new Map(); // socketId -> { event -> [timestamps] }
function rateLimited(socket, event, max, windowMs) {
  const key = socket.id;
  if (!buckets.has(key)) buckets.set(key, {});
  const bucket = buckets.get(key);
  const now = Date.now();
  const arr = (bucket[event] || []).filter((t) => now - t < windowMs);
  arr.push(now);
  bucket[event] = arr;
  return arr.length > max;
}

function sweepStaleRooms() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.createdAt > ROOM_TTL_MS && room.members.size === 0) {
      rooms.delete(code);
    }
  }
}
setInterval(sweepStaleRooms, 30 * 60 * 1000).unref();

io.on("connection", (socket) => {
  socket.data.room = null;

  socket.on("create-room", (_, cb) => {
    if (typeof cb !== "function") return;
    if (rateLimited(socket, "create-room", 5, 60_000)) {
      return cb({ ok: false, error: "Too many rooms created — wait a moment and try again." });
    }

    let code;
    do {
      code = nanoid(6).toUpperCase().replace(/[^A-Z0-9]/g, "0");
    } while (rooms.has(code));

    const hostToken = nanoid(24);
    rooms.set(code, {
      members: new Map([[socket.id, { isHost: true }]]),
      host: socket.id,
      hostToken,
      createdAt: Date.now(),
    });
    socket.join(code);
    socket.data.room = code;
    cb({ ok: true, code, isHost: true, hostToken });
  });

  socket.on("join-room", (payload, cb) => {
    if (typeof cb !== "function") return;
    if (rateLimited(socket, "join-room", 10, 60_000)) {
      return cb({ ok: false, error: "Too many attempts — wait a moment and try again." });
    }

    const code = String(payload?.code || "")
      .toUpperCase()
      .trim();
    const token = typeof payload?.token === "string" ? payload.token : null;

    if (!ROOM_CODE_RE.test(code)) {
      return cb({ ok: false, error: "That doesn't look like a valid room code." });
    }
    const room = rooms.get(code);
    if (!room) return cb({ ok: false, error: "Room not found. Check the code." });

    const reclaimingHost = Boolean(token && room.hostToken === token);

    if (!reclaimingHost && room.members.size >= 2) {
      return cb({ ok: false, error: "This room is already full." });
    }

    room.members.set(socket.id, { isHost: reclaimingHost });
    if (reclaimingHost) room.host = socket.id;
    socket.join(code);
    socket.data.room = code;
    cb({ ok: true, code, isHost: reclaimingHost, hostToken: reclaimingHost ? room.hostToken : undefined });

    socket.to(code).emit("peer-joined", { peerId: socket.id, isHost: reclaimingHost });
  });

  socket.on("signal", ({ code, data } = {}) => {
    if (!ROOM_CODE_RE.test(String(code)) || socket.data.room !== code) return;
    socket.to(code).emit("signal", { from: socket.id, data });
  });

  socket.on("movie-meta", ({ code, meta } = {}) => {
    if (!ROOM_CODE_RE.test(String(code)) || socket.data.room !== code) return;
    socket.to(code).emit("movie-meta", meta);
  });

  socket.on("control", ({ code, action, time } = {}) => {
    if (!ROOM_CODE_RE.test(String(code)) || socket.data.room !== code) return;
    socket.to(code).emit("control", { action, time });
  });

  socket.on("chat", ({ code, text } = {}) => {
    if (!ROOM_CODE_RE.test(String(code)) || socket.data.room !== code) return;
    if (rateLimited(socket, "chat", 20, 10_000)) return;
    const clean = String(text || "").slice(0, MAX_CHAT_LEN).trim();
    if (!clean) return;
    socket.to(code).emit("chat", { text: clean, from: socket.id });
  });

  socket.on("leave-room", () => cleanup(socket));
  socket.on("disconnect", () => {
    cleanup(socket);
    buckets.delete(socket.id);
  });

  function cleanup(socket) {
    const code = socket.data.room;
    if (!code) return;
    const room = rooms.get(code);
    if (room) {
      room.members.delete(socket.id);
      socket.to(code).emit("peer-left");
      if (room.members.size === 0) rooms.delete(code);
    }
    socket.data.room = null;
  }
});

// Serve built React client in production
const clientDist = path.join(__dirname, "..", "client", "dist");
app.use(express.static(clientDist));
app.get("/*splat", (req, res) => {
  res.sendFile(path.join(clientDist, "index.html"));
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`Signaling server running on :${PORT}`));
