import React, { useEffect, useRef, useState } from "react";
import Stream from "./Stream";
import styles from "./demo.module.css";

/** The interface is a captured Luminos session; its controls are browser-only. */
export default function SnapshotDemo() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [stream, setStream] = useState(false);
  useEffect(() => {
    const message = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.source === frame.current?.contentWindow && event.data?.type === "luminos-demo-open-stream") setStream(true);
    };
    window.addEventListener("message", message);
    return () => window.removeEventListener("message", message);
  }, []);
  useEffect(() => {
    if (!stream) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setStream(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [stream]);
  return <div className={styles.demo}>
    <div className={styles.snapshotIntro}>
      <div><strong>Luminos · example rig</strong><span>Actual interface captured from an emulated session</span></div>
    </div>
    <iframe ref={frame} className={styles.snapshotFrame} src="/demo/rig-snapshot.html" title="Interactive Luminos interface snapshot" sandbox="allow-scripts allow-same-origin" />
    {stream && <div className={styles.streamOverlay} role="dialog" aria-modal="true" aria-label="Example camera stream">
      <div className={styles.streamDialog}>
        <div className={styles.streamDialogHeader}><span>Simulated camera stream</span><button type="button" aria-label="Close camera stream" onClick={() => setStream(false)}>×</button></div>
        <Stream />
      </div>
    </div>}
  </div>;
}
