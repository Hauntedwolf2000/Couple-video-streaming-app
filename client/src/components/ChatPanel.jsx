import { useState, useRef, useEffect } from "react";

export default function ChatPanel({ chatLog, onSend }) {
  const [text, setText] = useState("");
  const logRef = useRef(null);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [chatLog]);

  function submit(e) {
    e.preventDefault();
    if (!text.trim()) return;
    onSend(text.trim());
    setText("");
  }

  return (
    <div className="chat-panel">
      <div className="chat-log" ref={logRef}>
        {chatLog.length === 0 && <div className="chat-empty">Say something before the lights go down.</div>}
        {chatLog.map((m, i) => (
          <div key={i} className={m.mine ? "chat-bubble mine" : "chat-bubble theirs"}>
            {m.text}
          </div>
        ))}
      </div>
      <form className="chat-form" onSubmit={submit}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Whisper something…"
        />
        <button type="submit" className="btn btn-ghost">Send</button>
      </form>
    </div>
  );
}
