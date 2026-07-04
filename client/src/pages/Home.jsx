import { useState } from "react";
import { socket } from "../socket";

export default function Home({ onEnter, initialCode }) {
  const [joinCode, setJoinCode] = useState(initialCode || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function ensureConnected(cb) {
    if (socket.connected) return cb();
    socket.connect();
    socket.once("connect", cb);
  }

  function createRoom() {
    setBusy(true);
    setError("");
    ensureConnected(() => {
      socket.emit("create-room", null, (res) => {
        setBusy(false);
        if (res.ok) onEnter({ code: res.code, isHost: true });
      });
    });
  }

  function joinRoom(e) {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setBusy(true);
    setError("");
    ensureConnected(() => {
      socket.emit("join-room", joinCode.trim(), (res) => {
        setBusy(false);
        if (res.ok) onEnter({ code: res.code, isHost: false });
        else setError(res.error);
      });
    });
  }

  return (
    <div className="home">
      <div className="film-grain" aria-hidden="true" />
      <div className="home-card">
        <div className="eyebrow">reel for two</div>
        <h1 className="marquee">
          Movie Night<span className="marquee-dot">.</span>
        </h1>
        <p className="tagline">
          Pick a film, open a room, and press play together — cameras on, in sync, wherever you both are.
        </p>

        <div className="split">
          <div className="pane">
            <h2>Start a room</h2>
            <p className="hint">You'll upload the movie. Your partner joins with a code.</p>
            <button className="btn btn-primary" onClick={createRoom} disabled={busy}>
              {busy ? "Opening the theater…" : "Create a room"}
            </button>
          </div>

          <div className="divider">
            <span>or</span>
          </div>

          <div className="pane">
            <h2>Join a room</h2>
            <p className="hint">Enter the 6-character code they sent you.</p>
            <form onSubmit={joinRoom} className="join-form">
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                maxLength={6}
                placeholder="ABC123"
                autoCapitalize="characters"
                className="code-input"
              />
              <button className="btn btn-secondary" type="submit" disabled={busy}>
                Join
              </button>
            </form>
          </div>
        </div>

        {error && <div className="error-banner">{error}</div>}
      </div>
    </div>
  );
}
