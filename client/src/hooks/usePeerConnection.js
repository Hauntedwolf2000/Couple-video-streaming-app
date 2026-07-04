import { useEffect, useRef, useState, useCallback } from "react";
import Peer from "simple-peer";
import { socket } from "../socket";

const WEBCAM_WAIT_TIMEOUT_MS = 4000; // don't block the connection forever if permissions stall

/**
 * Manages the single P2P WebRTC connection for a room.
 *
 * Key design choice: we do NOT create the RTCPeerConnection the instant a
 * peer joins. Camera/mic permission prompts are asynchronous and can easily
 * take longer than the signaling handshake, so if we build the offer before
 * the webcam stream is ready, the initial connection carries no video track,
 * and simple-peer's renegotiation-on-addStream path is exactly the kind of
 * thing that flakes across browsers ("camera sometimes not visible").
 * Instead we wait (briefly) for the webcam, or time out and proceed without
 * it, and only then build the peer — so the very first offer/answer already
 * contains the right tracks.
 */
export function usePeerConnection({ code, isHost, localWebcamStream, webcamRequested }) {
  const peerRef = useRef(null);
  const streamBufferRef = useRef({}); // streamId -> MediaStream (waiting for role tag)
  const roleBufferRef = useRef({}); // streamId -> role (waiting for stream)
  const pendingSignalsRef = useRef([]); // signals received before we were ready to build a peer
  const pendingRoleRef = useRef(null); // "initiator" | "answerer" | null, queued until webcam settles
  const currentMovieStreamRef = useRef(null); // so we can remove it before adding a replacement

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

  const wireUpPeer = useCallback(
    (peer) => {
      peer.on("signal", (data) => socket.emit("signal", { code, data }));

      peer.on("connect", () => setConnected(true));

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
        currentMovieStreamRef.current = null;
        peerRef.current = null;
      });

      peer.on("error", (err) => console.error("Peer error:", err?.message || err));
    },
    [code, resolveBuffered]
  );

  const buildPeer = useCallback(
    (initiator) => {
      if (peerRef.current) return peerRef.current;
      const streams = localWebcamStream ? [localWebcamStream] : [];
      const peer = new Peer({ initiator, trickle: true, streams });
      wireUpPeer(peer);
      peerRef.current = peer;

      if (pendingSignalsRef.current.length) {
        pendingSignalsRef.current.forEach((data) => peer.signal(data));
        pendingSignalsRef.current = [];
      }
      return peer;
    },
    [localWebcamStream, wireUpPeer]
  );

  useEffect(() => {
    if (!pendingRoleRef.current) return;
    if (localWebcamStream === undefined && webcamRequested) return; // still waiting
    const role = pendingRoleRef.current;
    pendingRoleRef.current = null;
    buildPeer(role === "initiator");
  }, [localWebcamStream, webcamRequested, buildPeer]);

  useEffect(() => {
    function readyOrQueue(role) {
      if (peerRef.current) return;
      const webcamSettled = !webcamRequested || localWebcamStream !== undefined;
      if (webcamSettled) {
        buildPeer(role === "initiator");
      } else {
        pendingRoleRef.current = role;
      }
    }

    function onPeerJoined() {
      setPeerPresent(true);
      readyOrQueue("initiator");
    }
    function onSignal({ data }) {
      setPeerPresent(true);
      if (peerRef.current) {
        peerRef.current.signal(data);
      } else {
        pendingSignalsRef.current.push(data);
        readyOrQueue("answerer");
      }
    }
    function onPeerLeft() {
      setPeerPresent(false);
      setConnected(false);
      setRemoteMovieStream(null);
      setRemoteWebcamStream(null);
      currentMovieStreamRef.current = null;
      pendingSignalsRef.current = [];
      pendingRoleRef.current = null;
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
  }, [buildPeer, localWebcamStream, webcamRequested]);

  useEffect(() => {
    if (!webcamRequested || localWebcamStream !== undefined) return;
    const t = setTimeout(() => {
      if (pendingRoleRef.current) {
        const role = pendingRoleRef.current;
        pendingRoleRef.current = null;
        buildPeer(role === "initiator");
      }
    }, WEBCAM_WAIT_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [webcamRequested, localWebcamStream, buildPeer]);

  useEffect(() => {
    return () => {
      if (peerRef.current) peerRef.current.destroy();
      peerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const peer = peerRef.current;
    if (!peer || !localWebcamStream) return;
    const alreadyHasIt = peer.streams?.some((s) => s.id === localWebcamStream.id);
    if (alreadyHasIt) return;
    const publish = () => {
      peer.addStream(localWebcamStream);
      peer.send(JSON.stringify({ type: "stream-role", streamId: localWebcamStream.id, role: "webcam" }));
    };
    if (peer.connected) publish();
    else peer.once("connect", publish);
  }, [localWebcamStream]);

  /** Publish (or replace) the movie stream. Safe to call multiple times, e.g. on re-upload. */
  const publishMovieStream = useCallback((stream) => {
    const peer = peerRef.current;
    if (!peer) return;

    const doPublish = () => {
      if (currentMovieStreamRef.current && currentMovieStreamRef.current.id !== stream.id) {
        try {
          peer.removeStream(currentMovieStreamRef.current);
        } catch {
          // stream may already be gone; safe to ignore
        }
      }
      currentMovieStreamRef.current = stream;
      peer.addStream(stream);
      peer.send(JSON.stringify({ type: "stream-role", streamId: stream.id, role: "movie" }));
    };

    if (peer.connected) doPublish();
    else peer.once("connect", doPublish);
  }, []);

  const sendControl = useCallback((action, time) => {
    const peer = peerRef.current;
    if (peer && peer.connected) peer.send(JSON.stringify({ type: "control", action, time }));
  }, []);

  const sendMovieMeta = useCallback((meta) => {
    const peer = peerRef.current;
    if (peer && peer.connected) peer.send(JSON.stringify({ type: "movie-meta", meta }));
  }, []);

  const sendChat = useCallback((text) => {
    const peer = peerRef.current;
    if (peer && peer.connected) peer.send(JSON.stringify({ type: "chat", text }));
    setChatLog((log) => [...log, { text, mine: true }]);
  }, []);

  return {
    connected,
    peerPresent,
    remoteWebcamStream,
    remoteMovieStream,
    lastControl,
    chatLog,
    publishMovieStream,
    sendControl,
    sendMovieMeta,
    sendChat,
  };
}
