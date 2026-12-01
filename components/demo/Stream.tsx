import React, { useEffect, useRef, useState } from "react";
import styles from "./demo.module.css";

type Point = { x: number; y: number };
type Region = { x: number; y: number; w: number; h: number };
const colors = ["Grey", "Grey inverted", "Hot", "Jet"];
const histograms = ["None", "Histogram", "CLAHE"];
const filters = ["None", "Lowpass", "Highpass"];
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
const fullFrame: Region = { x: 0, y: 0, w: 100, h: 100 };

export default function Stream() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scale = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: Point; mode: "roi" | "line" | "move"; index?: number; original?: Region } | null>(null);
  const draftRegion = useRef<Region | null>(null);
  const previous = useRef<Uint8ClampedArray | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [selected, setSelected] = useState(-1);
  const [draft, setDraft] = useState<Region | null>(null);
  const [line, setLine] = useState<Point[]>([]);
  const [menu, setMenu] = useState(false);
  const [menuGroup, setMenuGroup] = useState("");
  const [menuAt, setMenuAt] = useState({ x: 12, y: 12 });
  const [bitDepth, setBitDepth] = useState(16);
  const [color, setColor] = useState(0);
  const [histogram, setHistogram] = useState(0);
  const [filter, setFilter] = useState(0);
  const [fixed, setFixed] = useState(false);
  const [limits, setLimits] = useState({ low: 0, high: 255 });
  const [oversaturation, setOversaturation] = useState(false);
  const [zoom, setZoom] = useState<Region | null>(null);
  const [binning, setBinning] = useState(1);
  const [fan, setFan] = useState(0);
  const [playing, setPlaying] = useState(true);
  const crop = zoom ?? fullFrame;
  const countsMax = 2 ** bitDepth - 1;
  const counts = (value: number) => Math.round(value * countsMax / 255);

  useEffect(() => {
    let frame = 0;
    let lastTime = -1;
    previous.current = null;
    const draw = () => {
      const v = video.current;
      const c = canvas.current;
      const ctx = c?.getContext("2d", { willReadFrequently: true });
      if (v && c && ctx && v.readyState >= 2 && v.currentTime !== lastTime) {
        lastTime = v.currentTime;
        const width = c.width / binning, height = c.height / binning;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(v, crop.x * v.videoWidth / 100, crop.y * v.videoHeight / 100,
          Math.max(1, crop.w * v.videoWidth / 100), Math.max(1, crop.h * v.videoHeight / 100),
          0, 0, width, height);
        if (binning > 1) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(c, 0, 0, width, height, 0, 0, c.width, c.height);
        }
        const pixels = ctx.getImageData(0, 0, c.width, c.height);
        const data = pixels.data;
        const gray = new Uint8ClampedArray(data.length / 4);
        const counts = new Uint32Array(256);
        for (let p = 0, j = 0; p < data.length; p += 4, j++) {
          const value = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
          gray[j] = value;
          counts[value]++;
        }
        // CLAHE's local contrast is represented by a clipped histogram in this browser demo.
        if (histogram === 2) {
          const limit = Math.max(1, Math.floor(gray.length / 80));
          let extra = 0;
          for (let i = 0; i < 256; i++) if (counts[i] > limit) { extra += counts[i] - limit; counts[i] = limit; }
          for (let i = 0; i < 256; i++) counts[i] += Math.floor(extra / 256);
        }
        let sum = 0;
        const lookup = new Uint8ClampedArray(256);
        for (let i = 0; i < 256; i++) { sum += counts[i]; lookup[i] = clamp(Math.round(sum * 255 / gray.length), 0, 255); }
        for (let p = 0, j = 0; p < data.length; p += 4, j++) {
          let value = histogram ? lookup[gray[j]] : gray[j];
          if (filter && previous.current) {
            value = filter === 1 ? (value + previous.current[j]) / 2 : clamp(128 + value - previous.current[j], 0, 255);
          }
          if (fixed) value = clamp((value - limits.low) * 255 / (limits.high - limits.low), 0, 255);
          const x = value / 255;
          if (oversaturation && gray[j] >= 250) {
            data[p] = 255; data[p + 1] = 30; data[p + 2] = 50;
          } else if (color === 1) {
            data[p] = data[p + 1] = data[p + 2] = 255 - value;
          } else if (color === 2) {
            data[p] = clamp(3 * x, 0, 1) * 255;
            data[p + 1] = clamp(3 * x - 1, 0, 1) * 255;
            data[p + 2] = clamp(3 * x - 2, 0, 1) * 255;
          } else if (color === 3) {
            data[p] = clamp(1.5 - Math.abs(4 * x - 3), 0, 1) * 255;
            data[p + 1] = clamp(1.5 - Math.abs(4 * x - 2), 0, 1) * 255;
            data[p + 2] = clamp(1.5 - Math.abs(4 * x - 1), 0, 1) * 255;
          } else data[p] = data[p + 1] = data[p + 2] = value;
        }
        previous.current = gray;
        ctx.putImageData(pixels, 0, 0);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [color, histogram, filter, fixed, limits, oversaturation, crop, binning]);

  useEffect(() => {
    const bar = scale.current;
    if (!bar || !fixed || menu) return;
    const wheel = (event: WheelEvent) => {
      const rect = bar.getBoundingClientRect();
      const position = (event.clientY - rect.top) / rect.height;
      if (position >= 1 / 3 && position <= 2 / 3) return;
      event.preventDefault();
      const step = event.deltaY > 0 ? -8 : 8;
      setLimits(({ low, high }) => position < 1 / 3 ?
        { low, high: clamp(high + step, low + 1, 255) } :
        { low: clamp(low + step, 0, high - 1), high });
    };
    bar.addEventListener("wheel", wheel, { passive: false });
    return () => bar.removeEventListener("wheel", wheel);
  }, [fixed, menu]);

  const point = (event: React.PointerEvent<SVGSVGElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: crop.x + crop.w * clamp((event.clientX - box.left) / box.width, 0, 1),
      y: crop.y + crop.h * clamp((event.clientY - box.top) / box.height, 0, 1) };
  };
  const start = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    (event.currentTarget.closest('[tabindex="0"]') as HTMLElement | null)?.focus();
    if (menu) { setMenu(false); return; }
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = point(event);
    const target = (event.target as SVGElement).dataset.region;
    if (target !== undefined && event.button === 0) {
      const i = Number(target);
      setSelected(i);
      drag.current = { start: p, mode: "move", index: i, original: regions[i] };
    } else if (event.button === 1) {
      drag.current = { start: p, mode: "line" };
      setLine([p]);
    } else {
      drag.current = { start: p, mode: "roi" };
      draftRegion.current = { x: p.x, y: p.y, w: 0, h: 0 };
      setDraft(draftRegion.current);
    }
  };
  const move = (event: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = point(event);
    if (d.mode === "line") setLine(old => [...old, p]);
    else if (d.mode === "move" && d.original) {
      const r = d.original;
      setRegions(old => old.map((item, i) => i === d.index
        ? { ...r, x: clamp(r.x + p.x - d.start.x, 0, 100 - r.w), y: clamp(r.y + p.y - d.start.y, 0, 100 - r.h) } : item));
    } else {
      draftRegion.current = { x: Math.min(p.x, d.start.x), y: Math.min(p.y, d.start.y),
        w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) };
      setDraft(draftRegion.current);
    }
  };
  const end = (event: React.PointerEvent<SVGSVGElement>) => {
    const drawn = draftRegion.current;
    if (event.type !== "pointercancel" && drag.current?.mode === "roi" && drawn &&
        drawn.w > crop.w / 100 && drawn.h > crop.h / 100 && regions.length < 8) {
      setRegions(old => [...old, drawn]);
      setSelected(regions.length);
    }
    draftRegion.current = null;
    setDraft(null);
    drag.current = null;
  };
  const remove = () => { setRegions(old => old.filter((_, i) => i !== selected)); setSelected(-1); };
  const zoomToRegion = () => {
    const region = regions[selected] ?? regions[0];
    if (region) setZoom(region);
  };
  const shift = (x: number, y: number) => {
    if (!zoom) return;
    const dx = 800 / (video.current?.videoWidth || 640);
    const dy = 800 / (video.current?.videoHeight || 360);
    setZoom({ ...zoom, x: clamp(zoom.x + x * dx, 0, 100 - zoom.w), y: clamp(zoom.y + y * dy, 0, 100 - zoom.h) });
  };
  const shortcut = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const key = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", "delete", "backspace", "+", "-", "f8", "f11"].includes(key)) e.preventDefault();
    if (key === "delete" || key === "backspace") remove();
    else if (key === "c") setColor(n => (n + 1) % colors.length);
    else if (key === "h") setHistogram(n => (n + 1) % histograms.length);
    else if (key === "f") setFilter(n => (n + 1) % filters.length);
    else if (key === "s") setFixed(n => !n);
    else if (key === "o") setOversaturation(n => !n);
    else if (key === "m") { setFixed(true); setLimits(({ low, high }) => ({ low, high: Math.max(low + 1, Math.round(high / 2)) })); }
    else if (key === "n") { setFixed(true); setLimits(({ low, high }) => ({ low, high: Math.min(255, high * 2) })); }
    else if (key === "z") zoomToRegion();
    else if (key === "x") setZoom(null);
    else if (key === "r") { if (video.current) video.current.currentTime = 0; }
    else if (key === "+") setBinning(n => Math.min(4, n * 2));
    else if (key === "-") setBinning(n => Math.max(1, n / 2));
    else if (key === "arrowleft") shift(-1, 0);
    else if (key === "arrowright") shift(1, 0);
    else if (key === "arrowup") shift(0, -1);
    else if (key === "arrowdown") shift(0, 1);
    else if (key === "f8") setFan(n => (n + 1) % 3);
    else if (key === "f11") { if (document.fullscreenElement) document.exitFullscreen(); else e.currentTarget.requestFullscreen?.(); }
    else if (key === "p" && canvas.current) {
      const a = document.createElement("a"); a.download = "luminos-demo-snap.png"; a.href = canvas.current.toDataURL(); a.click();
    }
  };

  return <div className={styles.stream} tabIndex={0} onKeyDown={shortcut} aria-label="Interactive camera stream">
    <div className={styles.streamTitle}><strong>Live image · Simulated Cam</strong><span>Click image to focus shortcuts</span></div>
    <div className={styles.streamBody}>
      <div className={styles.imageArea} onContextMenu={e => {
        e.preventDefault();
        const bounds = e.currentTarget.getBoundingClientRect();
        setMenuAt({ x: Math.max(2, Math.min(e.clientX - bounds.left, bounds.width - 285)), y: Math.max(2, Math.min(e.clientY - bounds.top, bounds.height - 160)) });
        setMenuGroup(""); setMenu(true);
      }}>
        <video ref={video} src="/stream-sample.mp4" autoPlay muted loop playsInline className={styles.sourceVideo} />
        <canvas ref={canvas} width={640} height={360} aria-label="Looping microscopy sample" />
        <svg viewBox={`${crop.x} ${crop.y} ${crop.w} ${crop.h}`} preserveAspectRatio="none" className={styles.overlay} onPointerDown={start}
          onPointerMove={move} onPointerUp={end} onPointerCancel={end} aria-label="Draw regions on the stream">
          {regions.map((r, i) => <g key={i} data-region={i}>
            <rect data-region={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="transparent" stroke={selected === i ? "#ffe66d" : "#55e1ff"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <rect data-region={i} x={r.x} y={r.y} width={crop.w * .04} height={crop.h * .06} fill={selected === i ? "#ffe66d" : "#55e1ff"} />
            <text data-region={i} x={r.x + crop.w * .013} y={r.y + crop.h * .045} fontSize={crop.h * .04} fill="#102030">{i + 1}</text>
          </g>)}
          {draft && <rect x={draft.x} y={draft.y} width={draft.w} height={draft.h} fill="none" stroke="#ffe66d" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
          {line.length > 1 && <polyline points={line.map(p => p.x + "," + p.y).join(" ")} fill="none" stroke="#ff99ee" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
        </svg>
        {menu && <div className={styles.streamMenu} style={{ left: menuAt.x, top: menuAt.y }} role="menu" aria-label="Camera stream settings">
          {([
            { key: "Binning", value: String(binning), choices: ["1", "2", "4"], selected: [1, 2, 4].indexOf(binning), choose: (n: number) => setBinning([1, 2, 4][n]) },
            { key: "Bit depth", value: `${bitDepth}-bit`, choices: ["8-bit (Emulated)", "12-bit (Emulated)", "16-bit (Emulated)"], selected: [8, 12, 16].indexOf(bitDepth), choose: (n: number) => setBitDepth([8, 12, 16][n]) },
            { key: "Colormap", value: colors[color], choices: colors, selected: color, choose: setColor },
            { key: "Filtering", value: filters[filter], choices: filters, selected: filter, choose: setFilter },
            { key: "Equalization", value: histograms[histogram], choices: histograms, selected: histogram, choose: setHistogram },
            { key: "Cmap range", value: fixed ? "Fixed" : "Auto", choices: ["Auto", "Fixed"], selected: fixed ? 1 : 0, choose: (n: number) => setFixed(n === 1) },
          ]).map((group) => <React.Fragment key={group.key}>
            <button type="button" role="menuitem" onClick={() => setMenuGroup(menuGroup === group.key ? "" : group.key)}><span>{group.key}</span><span>{group.value} {menuGroup === group.key ? "▾" : "▸"}</span></button>
            {menuGroup === group.key && group.choices.map((choice, index) => <button type="button" role="menuitem" className={styles.streamMenuChild} key={choice} onClick={() => group.choose(index)}><span>{choice}</span><span>{group.selected === index ? "[x]" : "[ ]"}</span></button>)}
          </React.Fragment>)}
          <button type="button" role="menuitem" onClick={() => setOversaturation(!oversaturation)}><span>Oversat. marker</span><span>{oversaturation ? "[x]" : "[ ]"}</span></button>
          <button type="button" role="menuitem" onClick={() => { setZoom(null); setMenu(false); }}><span>Zoom out (full frame)</span></button>
          <button type="button" role="menuitem" onClick={() => { setRegions([]); setSelected(-1); }}><span>Clear ROIs</span><span>{regions.length}</span></button>
          <button type="button" role="menuitem" onClick={() => setMenu(false)}><span>Close menu</span></button>
        </div>}
      </div>
      <div ref={scale} className={styles.scale} aria-label="Camera color limits">
        <span>{counts(fixed ? limits.high : 255)}</span><div data-colormap={color} /><span>{counts(fixed ? limits.low : 0)}</span><small>Wheel in fixed mode</small>
      </div>
    </div>
    <div className={styles.streamActions}>
      <button onClick={() => { if (video.current) { playing ? video.current.pause() : video.current.play(); setPlaying(!playing); } }}>{playing ? "Pause" : "Play"}</button>
      <button onClick={() => setMenu(!menu)}>Settings</button>
      <button onClick={zoomToRegion}>Zoom to ROI</button>
      <button onClick={() => setZoom(null)}>Zoom out</button>
      <button onClick={remove}>Delete ROI</button>
      <span>{regions.length}/8 ROIs · {colors[color]} · {histograms[histogram]} · {filters[filter]}</span>
    </div>
    <p className={styles.hint}>Draw an ROI with the left button and move it by its tag. Middle-drag draws a contour. Right-click for settings. Use C for color, H for equalization, F for filtering, S for fixed scale, O for saturation, Z/X to zoom and P to save a frame. Press Delete to remove a region. The arrow keys shift a zoomed view and +/− changes binning.</p>
    <p className={styles.hint}>{bitDepth}-bit scale · Binning {binning} · Fan {["Off", "Low", "High"][fan]} · The sample uses clipped global equalization to approximate the CLAHE setting.</p>
  </div>;
}
