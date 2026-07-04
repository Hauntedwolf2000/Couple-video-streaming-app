import { useEffect, useRef, useState, useCallback } from "react";
import Peer from "simple-peer";
import { socket } from "../socket";

/**
 * Manages the single P2P WebRTC connection for a room.
 * Handles: signaling handshake, local webcam publishing, receiving a tagged
 * remote "movie" stream and a tagged remote "webcam" stream, a lightweight
 * data-channel for playback control + chat.
 */
export function usePeerConnection({ code, isHost, localWebcamStream }) {
  const peerRef = useRef(null);
  const pendingLocalStreamsRef = useRef([]); // streams queued before peer exists
  const streamBufferRef = useRef({}); // streamId -> MediaStream (waiting for role tag)
  const roleBufferRef = useRef({}); // streamId -> role (waiting for stream)

  const [connected, setConnected] = useState(false);
  const [remoteWebcamStream, setRemoteWebcamStream] = useState(null);
  const [remoteMovieStream, setRemoteMovieStream] = useState(null);
  const [peerPresent, setPeerPresent] = useState(false);
  const [lastControl, setLastControl] = useState(null);
  const [chatLog, setChatLog] = useState([]);

  const resolveBuffered = useCallback((streamId) => {
    const stream = streamBufferRef.current[streamId];
    const role = roleBufferRef.current[streamId];
    if (!stream || !role) return;
    if (role === "movie") setRemoteMovieStream(stream);
    if (role === "webcam") setRemoteWebcamStream(stream);
    delete streamBufferRef.current[streamId];
    delete roleBufferRef.current[streamId];
  }, []);

  const createPeer = useCallback(
    (initiator) => {
      if (peerRef.current) return peerRef.current;

      const peer = new Peer({
        initiator,
        trickle: true,
        streams: localWebcamStream ? [localWebcamStream] : [],
      });

      peer.on("signal", (data) => {
        socket.emit("signal", { code, data });
      });

      peer.on("connect", () => {
        setConnected(true);
        // flush any streams queued before the connection was ready (e.g. the movie)
        pendingLocalStreamsRef.current.forEach(({ stream, role }) => {
          peer.addStream(stream);
          peer.send(JSON.stringify({ type: "stream-role", streamId: stream.id, role }));
        });
        pendingLocalStreamsRef.current = [];
      });

      peer.on("stream", (stream) => {
        streamBufferRef.current[stream.id] = stream;
        resolveBuffered(stream.id);
      });

      peer.on("data", (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === "stream-role") {
            roleBufferRef.current[msg.streamId] = msg.role;
            resolveBuffered(msg.streamId);
          } else if (msg.type === "control") {
            setLastControl({ action: msg.action, time: msg.time, ts: Date.now() });
          } else if (msg.type === "chat") {
            setChatLog((log) => [...log, { text: msg.text, mine: false }]);
          } else if (msg.type === "movie-meta") {
            setLastControl({ action: "meta", meta: msg.meta, ts: Date.now() });
          }
        } catch {
          // ignore malformed messages
        }
      });

      peer.on("close", () => {
        setConnected(false);
        setRemoteMovieStream(null);
        setRemoteWebcamStream(null);
        peerRef.current = null;
      });

      peer.on("error", (err) => {
        console.error("Peer error:", err.message);
      });

      peerRef.current = peer;
      return peer;
    },
    [code, localWebcamStream, resolveBuffered]
  );

  useEffect(() => {
    function onPeerJoined() {
      setPeerPresent(true);
      createPeer(true); // we were already in the room -> we initiate
    }
    function onSignal({ data }) {
      setPeerPresent(true);
      const peer = peerRef.current || createPeer(false);
      peer.signal(data);
    }
    function onPeerLeft() {
      setPeerPresent(false);
      setConnected(false);
      setRemoteMovieStream(null);
      setRemoteWebcamStream(null);
      if (peerRef.current) {
        peerRef.current.destroy();
        peerRef.current = null;
      }
    }

    socket.on("peer-joined", onPeerJoined);
    socket.on("signal", onSignal);
    socket.on("peer-left", onPeerLeft);

    return () => {
      socket.off("peer-joined", onPeerJoined);
      socket.off("signal", onSignal);
      socket.off("peer-left", onPeerLeft);
    };
  }, [createPeer]);

  useEffect(() => {
    return () => {
      if (peerRef.current) peerRef.current.destroy();
      peerRef.current = null;
    };
  }, []);

  const publishStream = useCallback((stream, role) => {
    const peer = peerRef.current;
    if (peer && peer.connected) {
      peer.addStream(stream);
      peer.send(JSON.stringify({ type: "stream-role", streamId: stream.id, role }));
    } else {
      pendingLocalStreamsRef.current.push({ stream, role });
    }
  }, []);

  const sendControl = useCallback((action, time) => {
    const peer = peerRef.current;
    if (peer && peer.connected) {
      peer.send(JSON.stringify({ type: "control", action, time }));
    }
  }, []);

  const sendMovieMeta = useCallback((meta) => {
    const peer = peerRef.current;
    if (peer && peer.connected) {
      peer.send(JSON.stringify({ type: "movie-meta", meta }));
    }
  }, []);

  const sendChat = useCallback((text) => {
    const peer = peerRef.current;
    if (peer && peer.connected) {
      peer.send(JSON.stringify({ type: "chat", text }));
    }
    setChatLog((log) => [...log, { text, mine: true }]);
  }, []);

  return {
    connected,
    peerPresent,
    remoteWebcamStream,
    remoteMovieStream,
    lastControl,
    chatLog,
    publishStream,
    sendControl,
    sendMovieMeta,
    sendChat,
  };
}
