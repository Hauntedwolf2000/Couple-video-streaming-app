# Movie Night — watch movies together, in sync, with webcams

A two-person "watch party" app: one of you uploads a movie file, opens a room,
and shares a code/link. Your partner joins, and the movie streams live to
them in sync — with both of your webcams on screen and a chat panel.

## How the streaming actually works

There's no video upload to a server. Instead:

1. The **host** picks a local video file. It plays in a real `<video>` element.
2. The browser's `video.captureStream()` API turns that *live playback* into
   a `MediaStream` — literally a real-time feed of whatever is currently on
   screen, audio included.
3. That stream is sent to the partner over a **direct WebRTC peer-to-peer
   connection** (via `simple-peer`).
4. Because the partner is watching a *live* feed of the host's playback,
   play/pause/seek on the host's side are automatically reflected — there's
   no separate "sync protocol" to get wrong or drift out of.
5. Both of you also send your webcam + mic over the same connection, shown
   as small picture-in-picture bubbles.

A small Node/Socket.io **signaling server** only exchanges the initial
WebRTC handshake (room codes, offers/answers/ICE candidates). No movie data
or webcam video ever touches the server — it's peer-to-peer.

## Requirements

- Node.js 18+
- Chrome or Edge recommended (best `captureStream` + WebRTC support).
  Firefox works too; Safari's support is patchier.
- Both people need a modern browser with camera/mic permissions.

## Running it locally

Open two terminals:

```bash
# Terminal 1 — signaling server
cd server
npm install
npm start          # runs on http://localhost:4000

# Terminal 2 — frontend (dev mode, hot reload)
cd client
npm install
npm run dev         # runs on http://localhost:5173
```

Open http://localhost:5173 in two browser tabs (or send the invite link to
your partner) to test on one machine, or on two different machines on the
same network (see "Sharing with a partner" below).

## Sharing with a partner over the internet

WebRTC needs the two browsers to reach each other and needs the signaling
server to be reachable by both.

Simplest path:

1. Deploy the `server/` folder (it also serves the built `client/`) to any
   Node host — Render, Railway, Fly.io, a VPS, etc.
2. Build the client for production and let the server serve it:
   ```bash
   cd client && npm run build
   cd ../server && npm start
   ```
   Now everything is served from one URL (e.g. `https://yourapp.onrender.com`).
3. Share that URL. Whoever creates the room gets a "Copy invite link" button
   with the room code baked in (`?room=ABC123`) — send that to your partner.

**About NAT/firewalls:** WebRTC usually connects directly, but some networks
(especially strict corporate/mobile ones) need a TURN relay server to punch
through. If a connection just spins on "Connecting…", add a TURN server
(e.g. from Twilio, Cloudflare, or metered.ca — many have free tiers) to the
`iceServers` config. That's set in
`client/src/hooks/usePeerConnection.js` inside the `new Peer({...})` call —
pass `config: { iceServers: [...] }`.

## Project structure

```
server/
  server.js          Express + Socket.io signaling server
client/
  src/
    App.jsx          Lightweight routing (home vs. room), no router lib needed
    socket.js         Socket.io client singleton
    hooks/
      usePeerConnection.js   All WebRTC logic (signaling, streams, data channel)
    pages/
      Home.jsx        Create / join room
      Room.jsx         The actual "theater": upload, playback, webcams, chat
    components/
      WebcamBubble.jsx
      ChatPanel.jsx
```

## Fixes in this version

- **Camera sometimes not showing (for either side):** the WebRTC connection
  used to get built the instant a peer joined, which could race ahead of the
  (async, permission-prompt-gated) webcam grab — so the very first offer
  sometimes carried no video track, and adding it later via renegotiation is
  exactly the kind of thing that flakes across browsers. The connection now
  waits briefly for the webcam (or gives up after 4s and proceeds without it)
  before building the peer, so the first offer/answer already has the right
  tracks.
- **Host rejoining a room couldn't upload:** joining a room always made you a
  guest, even if you were the original host reconnecting. The host now gets a
  private token when they create a room (kept in `localStorage`), and
  rejoining with the same code + token restores host privileges — and the
  upload button.
- **"Video capture/playback not available" appearing intermittently:**
  capture was triggered on `loadedmetadata`, which can fire before the
  browser actually has a decodable frame. It now waits for `loadeddata`,
  which is much more reliable, and camera errors vs. playback errors are now
  reported separately instead of overwriting each other.
- **Second video not streaming to the partner:** re-uploading a file (or
  starting a second movie) created a brand new captured stream without ever
  removing the old one from the connection, which could leave the peer
  connection in an inconsistent state. The old stream is now explicitly
  removed before the new one is added. There's also a manual **"Reconnect
  stream"** button for the host as a one-click recovery if a stream ever
  does get stuck.
- **Security hardening:** `helmet` security headers, CORS restricted via
  `CLIENT_ORIGIN` env var (was wide open), room codes and chat messages are
  validated/length-capped server-side, and basic rate limiting on room
  creation/joining/chat to prevent abuse. See `server/.env.example`.

## Notes & known limits

- Rooms are capped at 2 people (host + partner) — this is a couple's app,
  not a group watch party.
- Only the host can upload/control the source file (they're the only one
  with it on disk). The partner has "Request play" / "Request pause"
  buttons that ask the host's video to do so — which then streams live to
  them, so it stays in sync automatically.
- Large 4K files work, but very high bitrate sources may strain
  `captureStream` + WebRTC encoding on slower machines/networks — 1080p is
  the sweet spot.
- Rooms and connections live only in memory on the server and reset if it
  restarts; there's no database, accounts, or persistence by design.
