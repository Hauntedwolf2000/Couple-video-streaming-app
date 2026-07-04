import { useEffect, useState } from "react";
import Home from "./pages/Home";
import Room from "./pages/Room";
import { socket } from "./socket";

export default function App() {
  const [session, setSession] = useState(null); // { code, isHost }
  const [initialCode, setInitialCode] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const room = params.get("room");
    if (room) setInitialCode(room.toUpperCase());
  }, []);

  function enterRoom({ code, isHost }) {
    const url = new URL(window.location.href);
    url.searchParams.set("room", code);
    window.history.replaceState({}, "", url);
    setSession({ code, isHost });
  }

  function leaveRoom() {
    const url = new URL(window.location.href);
    url.searchParams.delete("room");
    window.history.replaceState({}, "", url);
    setSession(null);
  }

  useEffect(() => {
    return () => socket.disconnect();
  }, []);

  if (session) {
    return <Room code={session.code} isHost={session.isHost} onLeave={leaveRoom} />;
  }
  return <Home onEnter={enterRoom} initialCode={initialCode} />;
}
