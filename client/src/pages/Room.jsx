import { useEffect, useRef, useState, useCallback } from "react";
import { socket } from "../socket";
import { usePeerConnection } from "../hooks/usePeerConnection";
import WebcamBubble from "../components/WebcamBubble";
import ChatPanel from "../components/ChatPanel";

export default function Room({ code, isHost, onLeave }) {
  const [localWebcamStream, setLocalWebcamStream] = useState(null);
  const [camError, setCamError] = useState("");
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [movieName, setMovieName] = useState("");
  const [remoteMovieName, setRemoteMovieName] = useState("");
  const [copied, setCopied] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);

  const hostVideoRef = useRef(null);
  const viewerVideoRef = useRef(null);
  const objectUrlRef = useRef(null);

  const {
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
  } = usePeerConnection({ code, isHost, localWebcamStream });

  // Grab webcam + mic once on entering the room
  useEffect(() => {
    let active = true;
    navigator.mediaDevices
      .getUserMedia({ video: true, audio: true })
      .then((stream) => {
        if (!active) return;
        setLocalWebcamStream(stream);
      })
      .catch(() => setCamError("Couldn't access your camera/microphone. Check browser permissions."));
    return () => {
      active = false;
    };
  }, []);

  // Publish webcam once both the stream and the connection exist
  useEffect(() => {
    if (localWebcamStream) publishStream(localWebcamStream, "webcam");
  }, [localWebcamStream, publishStream]);

  // Viewer: attach the incoming movie stream to its video element
  useEffect(() => {
    if (viewerVideoRef.current) viewerVideoRef.current.srcObject = remoteMovieStream || null;
  }, [remoteMovieStream]);

  // Host: react to remote "control" requests (viewer asking to pause/play)
  useEffect(() => {
    if (!isHost || !lastControl || !hostVideoRef.current) return;
    const v = hostVideoRef.current;
    if (lastControl.action === "request-play") v.play();
    if (lastControl.action === "request-pause") v.pause();
  }, [lastControl, isHost]);

  // Non-host: pick up the movie title the host announces
  useEffect(() => {
    if (!isHost && lastControl?.action === "meta") setRemoteMovieName(lastControl.meta?.name || "");
  }, [lastControl, isHost]);

  function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setMovieName(file.name);
    if (hostVideoRef.current) {
      hostVideoRef.current.src = url;
      hostVideoRef.current.load();
    }
  }

  function handleLoadedMetadata() {
    const video = hostVideoRef.current;
    if (!video) return;
    // captureStream (or the vendor-prefixed variant) turns local playback into a live, sendable stream
    const captureFn = video.captureStream || video.mozCaptureStream;
    if (!captureFn) {
      setCamError("This browser can't capture video playback for streaming. Try Chrome or Edge.");
      return;
    }
    const stream = captureFn.call(video);
    publishStream(stream, "movie");
    sendMovieMeta({ name: movieName });
  }

  const toggleCam = useCallback(() => {
    if (!localWebcamStream) return;
    localWebcamStream.getVideoTracks().forEach((t) => (t.enabled = !camOn));
    setCamOn((v) => !v);
  }, [localWebcamStream, camOn]);

  const toggleMic = useCallback(() => {
    if (!localWebcamStream) return;
    localWebcamStream.getAudioTracks().forEach((t) => (t.enabled = !micOn));
    setMicOn((v) => !v);
  }, [localWebcamStream, micOn]);

  function copyLink() {
    const link = `${window.location.origin}${window.location.pathname}?room=${code}`;
    navigator.clipboard.writeText(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }

  function leave() {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    localWebcamStream?.getTracks().forEach((t) => t.stop());
    socket.emit("leave-room");
    onLeave();
  }

  const displayTitle = isHost ? movieName : remoteMovieName;

  return (
    <div className="room">
      <header className="room-header">
        <div className="room-brand">
          <span className="marquee-small">Movie Night</span>
          <span className="room-code" title="Share this code">
            ROOM <strong>{code}</strong>
          </span>
        </div>
        <div className="room-header-actions">
          <span className={peerPresent && connected ? "status status-live" : "status"}>
            {peerPresent && connected ? "● Connected" : peerPresent ? "● Connecting…" : "○ Waiting for partner"}
          </span>
          <button className="btn btn-ghost" onClick={copyLink}>
            {copied ? "Link copied!" : "Copy invite link"}
          </button>
          <button className="btn btn-ghost" onClick={() => setChatOpen((v) => !v)}>
            {chatOpen ? "Hide chat" : "Chat"}
          </button>
          <button className="btn btn-danger" onClick={leave}>
            Leave
          </button>
        </div>
      </header>

      <div className="room-body">
        <div className="screen-area">
          <div className="screen">
            {isHost ? (
              <video
                ref={hostVideoRef}
                controls
                className="movie-video"
                onLoadedMetadata={handleLoadedMetadata}
              />
            ) : (
              <video ref={viewerVideoRef} autoPlay playsInline className="movie-video" />
            )}

            {isHost && !movieName && (
              <div className="upload-overlay">
                <div className="reel-icon">🎬</div>
                <p>Choose a movie file to start the show</p>
                <label className="btn btn-primary file-btn">
                  Upload movie
                  <input type="file" accept="video/*" onChange={handleFileChange} hidden />
                </label>
              </div>
            )}

            {!isHost && !remoteMovieStream && (
              <div className="upload-overlay">
                <div className="reel-icon">🍿</div>
                <p>Waiting for your partner to start the movie…</p>
              </div>
            )}

            {displayTitle && <div className="now-playing">Now playing · {displayTitle}</div>}

            <div className="webcam-tray">
              <WebcamBubble stream={localWebcamStream} label="You" mirrored muted />
              <WebcamBubble stream={remoteWebcamStream} label="Partner" />
            </div>
          </div>

          <div className="controls-bar">
            <button className="btn btn-ghost" onClick={toggleCam}>
              {camOn ? "📷 Camera on" : "🚫 Camera off"}
            </button>
            <button className="btn btn-ghost" onClick={toggleMic}>
              {micOn ? "🎙️ Mic on" : "🔇 Mic off"}
            </button>
            {!isHost && remoteMovieStream && (
              <>
                <button className="btn btn-ghost" onClick={() => sendControl("request-play")}>
                  ▶ Request play
                </button>
                <button className="btn btn-ghost" onClick={() => sendControl("request-pause")}>
                  ⏸ Request pause
                </button>
              </>
            )}
          </div>

          {camError && <div className="error-banner">{camError}</div>}
        </div>

        {chatOpen && <ChatPanel chatLog={chatLog} onSend={sendChat} />}
      </div>

      <div className="film-grain" aria-hidden="true" />
    </div>
  );
}
