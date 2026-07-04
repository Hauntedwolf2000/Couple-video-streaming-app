import { useEffect, useRef } from "react";

export default function WebcamBubble({ stream, label, mirrored, muted }) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream || null;
  }, [stream]);

  return (
    <div className="webcam-bubble">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        className={mirrored ? "webcam-video mirrored" : "webcam-video"}
      />
      <span className="webcam-label">{label}</span>
      {!stream && <div className="webcam-empty">Camera off</div>}
    </div>
  );
}
