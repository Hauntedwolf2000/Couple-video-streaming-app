const express = require("express");
const http = require("http");
const path = require("path");
const cors = require("cors");
const { Server } = require("socket.io");
const { nanoid } = require("nanoid");

const app = express();
app.use(cors());
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
  maxHttpBufferSize: 1e8,
});

// roomCode -> { members: Set<socketId>, host: socketId }
const rooms = new Map();

function roomInfo(code) {
  const room = rooms.get(code);
  if (!room) return null;
  return { code, size: room.members.size, host: room.host };
}

io.on("connection", (socket) => {
  socket.data.room = null;

  socket.on("create-room", (_, cb) => {
    let code;
    do {
      code = nanoid(6).toUpperCase();
    } while (rooms.has(code));

    rooms.set(code, { members: new Set([socket.id]), host: socket.id });
    socket.join(code);
    socket.data.room = code;
    cb({ ok: true, code, isHost: true });
  });

  socket.on("join-room", (code, cb) => {
    code = (code || "").toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return cb({ ok: false, error: "Room not found. Check the code." });
    if (room.members.size >= 2) return cb({ ok: false, error: "This room is already full." });

    room.members.add(socket.id);
    socket.join(code);
    socket.data.room = code;
    cb({ ok: true, code, isHost: false });

    // Tell the existing peer someone joined so it can initiate the WebRTC offer
    socket.to(code).emit("peer-joined", { peerId: socket.id });
  });

  socket.on("signal", ({ code, data }) => {
    socket.to(code).emit("signal", { from: socket.id, data });
  });

  socket.on("movie-meta", ({ code, meta }) => {
    socket.to(code).emit("movie-meta", meta);
  });

  socket.on("control", ({ code, action, time }) => {
    socket.to(code).emit("control", { action, time });
  });

  socket.on("chat", ({ code, text }) => {
    socket.to(code).emit("chat", { text, from: socket.id });
  });

  socket.on("leave-room", () => cleanup(socket));
  socket.on("disconnect", () => cleanup(socket));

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
