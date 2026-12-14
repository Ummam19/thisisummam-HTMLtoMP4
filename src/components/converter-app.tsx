import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Moon, Sun } from "lucide-react";
import { renderMp4 } from "@/lib/convert/capture";
import { clockHtml, isolateHtml } from "@/lib/convert/clock";
import {
  cssFromHtml,
  guessDurationFromCss,
  outputSize,
  ratioName,
  type AspectChoice,
  type DurationGuess,
} from "@/lib/convert/css-metrics";
import { terminateEncoder } from "@/lib/convert/encode";
import { SAMPLE_HTML, SAMPLE_NAME } from "@/lib/convert/sample";
import { detectStage, sourceLabel, type StageSize } from "@/lib/convert/stage";
import { durationNote, measureDuration } from "@/lib/convert/timing";

type Theme = "dark" | "light";
type Mode = "live" | "capture";
type Preset = 720 | 1080;
type Fps = 30 | 60;

type Job = { label: string; pct: number };

function validateHtml(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return "That file is empty. Upload an HTML document with something to show.";
  if (!/<[a-z!/]/i.test(trimmed)) {
    return "This doesn't look like HTML. Choose a .html or .htm file.";
  }
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(trimmed, "text/html");
  const textLen = (doc.body?.textContent || "").replace(/\s+/g, "").length;
  const nodes = doc.body?.children.length ?? 0;
  const rich = doc.querySelector("style, canvas, svg, img, video");
  if (textLen === 0 && nodes === 0 && !rich) {
    return "This HTML file has no visible content.";
  }
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function mp4Name(filename: string): string {
  const base = filename.replace(/\.(html?|HTML?)$/i, "") || "animation";
  return `${base}.mp4`;
}

function messageOf(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") return "";
  if (error instanceof Error && error.message && error.message.length < 280) return error.message;
  return "Encoding failed. Try a shorter duration, or switch to 720p and 30 FPS.";
}

export function ConverterApp() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [html, setHtml] = useState("");
  const [filename, setFilename] = useState("");
  const [stage, setStage] = useState<StageSize | null>(null);
  const [duration, setDuration] = useState(5);
  const [reason, setReason] = useState<DurationGuess["reason"]>("unspecified");
  const [aspect, setAspect] = useState<AspectChoice>("auto");
  const [customW, setCustomW] = useState(1280);
  const [customH, setCustomH] = useState(720);
  const [preset, setPreset] = useState<Preset>(720);
  const [fps, setFps] = useState<Fps>(30);
  const [mode, setMode] = useState<Mode>("live");
  const [gen, setGen] = useState(0);
  const [hot, setHot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoBytes, setVideoBytes] = useState(0);
  const [scale, setScale] = useState(0.2);

  const inputRef = useRef<HTMLInputElement>(null);
  const fitRef = useRef<HTMLDivElement>(null);
  const modeRef = useRef<Mode>("live");
  const loadRef = useRef<((frame: HTMLIFrameElement) => void) | null>(null);
  const fileToken = useRef(0);
  const analyzedToken = useRef(-1);
  const durationDirty = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const videoRef = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("light", theme === "light");
    try {
      localStorage.setItem("kinetic-theme", theme);
    } catch {
      /* private mode */
    }
  }, [theme]);

  useEffect(() => {
    try {
      if (localStorage.getItem("kinetic-theme") === "light") setTheme("light");
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    videoRef.current = videoUrl;
  }, [videoUrl]);

  useEffect(() => {
    return () => {
      if (videoRef.current) URL.revokeObjectURL(videoRef.current);
    };
  }, []);

  const liveDoc = useMemo(() => (html ? isolateHtml(html) : ""), [html]);
  const steppedDoc = useMemo(() => (html ? clockHtml(html) : ""), [html]);

  const size = useMemo(() => {
    if (!stage) return null;
    return outputSize(aspect, stage.width, stage.height, customW, customH, preset);
  }, [aspect, stage, customW, customH, preset]);

  const frames = Math.max(1, Math.round(duration * fps));
  const note = durationNote(reason);

  useLayoutEffect(() => {
    const box = fitRef.current;
    if (!box || !stage) return;
    const measure = () => {
      const rect = box.getBoundingClientRect();
      const next = Math.min(rect.width / stage.width, rect.height / stage.height);
      if (Number.isFinite(next) && next > 0) {
        setScale((current) => (Math.abs(current - next) > 0.004 ? next : current));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [stage, html, mode]);

  function replaceVideo(next: string | null, bytes = 0) {
    setVideoUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return next;
    });
    setVideoBytes(bytes);
  }

  function loadHtml(name: string, raw: string) {
    const text = raw.replace(/^\uFEFF/, "");
    const problem = validateHtml(text);
    if (problem) {
      setError(problem);
      return;
    }
    abortRef.current?.abort();
    void terminateEncoder();
    fileToken.current += 1;
    analyzedToken.current = -1;
    durationDirty.current = false;
    const detected = detectStage(text);
    const guess = guessDurationFromCss(cssFromHtml(text));
    modeRef.current = "live";
    setMode("live");
    setError(null);
    setJob(null);
    setBusy(false);
    setFilename(name);
    setHtml(text);
    setStage(detected);
    setDuration(guess.seconds);
    setReason(guess.reason);
    setAspect("auto");
    setPreset(Math.max(detected.width, detected.height) >= 1400 ? 1080 : 720);
    setFps(30);
    setCustomW(detected.width);
    setCustomH(detected.height);
    setGen((value) => value + 1);
    replaceVideo(null);
  }

  async function takeFile(file: File) {
    const lower = file.name.toLowerCase();
    const ok = lower.endsWith(".html") || lower.endsWith(".htm") || file.type === "text/html";
    if (!ok) {
      setError("Only .html and .htm files can be converted.");
      return;
    }
    try {
      loadHtml(file.name, await file.text());
    } catch {
      setError("That file couldn't be read. Try another HTML document.");
    }
  }

  function onPreviewLoad(event: React.SyntheticEvent<HTMLIFrameElement>) {
    const frame = event.currentTarget;
    if (modeRef.current === "live") {
      const doc = frame.contentDocument;
      if (doc && analyzedToken.current !== fileToken.current) {
        analyzedToken.current = fileToken.current;
        const measured = measureDuration(doc);
        if (!durationDirty.current) {
          setDuration(measured.seconds);
          setReason(measured.reason);
        } else if (measured.reason && measured.reason !== "unspecified") {
          setReason(measured.reason);
        }
      }
    }
    const resolve = loadRef.current;
    loadRef.current = null;
    resolve?.(frame);
  }

  function waitForFrame(): Promise<HTMLIFrameElement> {
    return new Promise((resolve) => {
      loadRef.current = resolve;
    });
  }

  async function convert() {
    if (!html || !stage || !size || busy) return;
    if (frames > 3600) {
      setError(
        `That's ${frames} frames. Keep it under 60 mins — shorten the duration or use 30 FPS.`,
      );
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError(null);
    setJob({ label: "Analyzing HTML...", pct: 4 });
    modeRef.current = "capture";
    setMode("capture");
    const pending = waitForFrame();
    setGen((value) => value + 1);
    try {
      const frame = await pending;
      if (ctrl.signal.aborted) throw new DOMException("Aborted", "AbortError");
      const blob = await renderMp4({
        iframe: frame,
        fps,
        duration,
        srcW: stage.width,
        srcH: stage.height,
        outW: size.width,
        outH: size.height,
        signal: ctrl.signal,
        onProgress: (progress) => {
          if (ctrl.signal.aborted) return;
          setJob({ label: progress.label, pct: progress.pct });
        },
      });
      if (ctrl.signal.aborted) return;
      replaceVideo(URL.createObjectURL(blob), blob.size);
      setJob({ label: "Done", pct: 100 });
    } catch (err) {
      const text = messageOf(err);
      if (text) setError(text);
      if (!ctrl.signal.aborted) setJob(null);
    } finally {
      modeRef.current = "live";
      setMode("live");
      setGen((value) => value + 1);
      setBusy(false);
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  }

  function cancel() {
    abortRef.current?.abort();
    void terminateEncoder();
    setJob(null);
    setBusy(false);
  }

  function clearAll() {
    abortRef.current?.abort();
    void terminateEncoder();
    modeRef.current = "live";
    setMode("live");
    setHtml("");
    setFilename("");
    setStage(null);
    setError(null);
    setJob(null);
    setBusy(false);
    replaceVideo(null);
  }

  function download() {
    if (!videoUrl) return;
    const link = document.createElement("a");
    link.href = videoUrl;
    link.download = mp4Name(filename || "animation.html");
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  const slotW = stage ? Math.max(1, Math.round(stage.width * scale)) : 0;
  const slotH = stage ? Math.max(1, Math.round(stage.height * scale)) : 0;

  return (
    <main className="app">
      <header className="topbar">
        <div>
          <h1 className="brand-name">thisisummam</h1>
          <p className="brand-sub">Animated HTML to MP4</p>
        </div>
        <div className="controls">
          <span className="convert-label">Export</span>
          <div className="format-switch" aria-label="Conversion status">
            <span className={html ? "format-btn is-active" : "format-btn"}>HTML</span>
            <span className={videoUrl ? "format-btn is-active" : "format-btn"}>MP4</span>
          </div>
          <div className="theme-switch" role="group" aria-label="Theme">
            <button
              type="button"
              className={theme === "dark" ? "theme-btn is-active" : "theme-btn"}
              aria-label="Dark theme"
              aria-pressed={theme === "dark"}
              onClick={() => setTheme("dark")}
            >
              <Moon size={18} />
            </button>
            <button
              type="button"
              className={theme === "light" ? "theme-btn is-active" : "theme-btn"}
              aria-label="Light theme"
              aria-pressed={theme === "light"}
              onClick={() => setTheme("light")}
            >
              <Sun size={18} />
            </button>
          </div>
        </div>
      </header>

      {stage && size && (
        <section className="meta-bar" aria-label="Detected settings">
          <div className="meta-card">
            <p className="field-label">Detected</p>
            <div className="badges">
              <span className="badge">
                {stage.width}×{stage.height}
              </span>
              <span className="badge">{ratioName(stage.width, stage.height)}</span>
              <span className="badge">{sourceLabel(stage.source)}</span>
              <span className="badge">
                {size.width}×{size.height} out
              </span>
              <span className={frames > 300 ? "badge is-warn" : "badge"}>{frames} frames</span>
            </div>
            {note && <p className="info-note">{note}</p>}
          </div>
          <div className="meta-card">
            <p className="field-label">Overrides</p>
            <div className="settings-grid">
              <label className="field">
                <span className="field-label">Duration</span>
                <input
                  className="field-control"
                  type="number"
                  min={0.5}
                  max={60}
                  step={0.1}
                  value={duration}
                  disabled={busy}
                  aria-label="Duration in seconds"
                  onChange={(event) => {
                    durationDirty.current = true;
                    const next = Number(event.target.value);
                    if (!Number.isFinite(next)) return;
                    setDuration(Math.min(20, Math.max(0.5, next)));
                    setReason(null);
                  }}
                />
              </label>
              <label className="field">
                <span className="field-label">Aspect</span>
                <select
                  className="field-control"
                  value={aspect}
                  disabled={busy}
                  aria-label="Aspect ratio"
                  onChange={(event) => {
                    const next = event.target.value as AspectChoice;
                    if (next === "custom" && stage) {
                      setCustomW(stage.width);
                      setCustomH(stage.height);
                    }
                    setAspect(next);
                  }}
                >
                  <option value="auto">Lock detected</option>
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                  <option value="4:5">4:5</option>
                  <option value="4:3">4:3</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              <div className="field">
                <span className="field-label">Resolution</span>
                <div className="seg" role="group" aria-label="Resolution">
                  {([720, 1080] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={preset === value ? "format-btn is-active" : "format-btn"}
                      aria-pressed={preset === value}
                      disabled={busy}
                      onClick={() => setPreset(value)}
                    >
                      {value}p
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span className="field-label">Frame rate</span>
                <div className="seg" role="group" aria-label="Frame rate">
                  {([30, 60] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={fps === value ? "format-btn is-active" : "format-btn"}
                      aria-pressed={fps === value}
                      disabled={busy}
                      onClick={() => setFps(value)}
                    >
                      {value} FPS
                    </button>
                  ))}
                </div>
              </div>
              {aspect === "custom" && (
                <div className="field custom-span">
                  <span className="field-label">Custom ratio</span>
                  <div className="custom-size">
                    <input
                      className="field-control"
                      type="number"
                      min={2}
                      max={7680}
                      value={customW}
                      disabled={busy}
                      aria-label="Custom width"
                      onChange={(event) => setCustomW(Number(event.target.value) || 1)}
                    />
                    <span className="file-meta">×</span>
                    <input
                      className="field-control"
                      type="number"
                      min={2}
                      max={7680}
                      value={customH}
                      disabled={busy}
                      aria-label="Custom height"
                      onChange={(event) => setCustomH(Number(event.target.value) || 1)}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="stage">
        <div className={html ? "panel has-preview" : "panel"}>
          {html && stage ? (
            <>
              <div className="panel-head">
                <p className="file-meta panel-file">{filename}</p>
                <div className="panel-head-actions">
                  <button
                    type="button"
                    className="format-btn"
                    disabled={busy}
                    onClick={() => {
                      modeRef.current = "live";
                      setMode("live");
                      setGen((value) => value + 1);
                    }}
                  >
                    Replay
                  </button>
                  <button type="button" className="format-btn" disabled={busy} onClick={() => inputRef.current?.click()}>
                    Replace
                  </button>
                  <button type="button" className="format-btn" onClick={clearAll}>
                    Clear
                  </button>
                </div>
              </div>
              <div className="preview-fit" ref={fitRef}>
                <div className="preview-slot" style={{ width: slotW, height: slotH }}>
                  <iframe
                    key={`${mode}-${gen}`}
                    title={mode === "capture" ? "Capturing HTML" : "Source HTML preview"}
                    sandbox="allow-scripts allow-same-origin"
                    srcDoc={mode === "capture" ? steppedDoc : liveDoc}
                    onLoad={onPreviewLoad}
                    style={{
                      width: stage.width,
                      height: stage.height,
                      transform: `scale(${scale})`,
                    }}
                  />
                  {busy && <div className="capture-veil">Stepping frames</div>}
                </div>
              </div>
            </>
          ) : (
            <div
              className={hot ? "dropzone is-hot" : "dropzone"}
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setHot(true);
              }}
              onDragLeave={() => setHot(false)}
              onDrop={(event) => {
                event.preventDefault();
                setHot(false);
                const file = event.dataTransfer.files[0];
                if (file) void takeFile(file);
              }}
            >
              <div className="file-glyph" aria-hidden="true">
                <svg viewBox="0 0 74 78" width="74" height="78" fill="none">
                  <path
                    d="M16 8h28l16 16v42a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6V14a6 6 0 0 1 6-6z"
                    stroke="currentColor"
                    strokeWidth="2.5"
                  />
                  <path d="M44 8v16h16" stroke="currentColor" strokeWidth="2.5" />
                  <path
                    d="M24 42h26M24 54h18"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                </svg>
                <span className="plus-badge" aria-hidden="true">
                  <svg viewBox="0 0 12 12" width="12" height="12" fill="none">
                    <path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </span>
              </div>
              <p className="drop-title">Drop an HTML file</p>
              <p className="browse-line">or browse to upload</p>
              <button
                type="button"
                className="format-btn sample-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  loadHtml(SAMPLE_NAME, SAMPLE_HTML);
                }}
              >
                Load Sample Animated HTML
              </button>
              <p className="file-meta">.html or .htm — stays in your browser</p>
            </div>
          )}
          <input
            ref={inputRef}
            className="file-input"
            type="file"
            accept=".html,.htm,text/html"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void takeFile(file);
            }}
          />
        </div>

        <div className="panel">
          <div className={busy ? "output is-busy" : "output"}>
            <h2 className="output-title">MP4</h2>
            {videoUrl && size ? (
              <div className="output-frame">
                <video
                  key={videoUrl}
                  controls
                  playsInline
                  src={videoUrl}
                  style={{ aspectRatio: `${size.width} / ${size.height}` }}
                />
              </div>
            ) : (
              <div className="output-marks" aria-hidden="true">
                <div className="format-mark">HTML</div>
                <div className="format-mark">MP4</div>
              </div>
            )}
            <p className={error ? "output-caption is-error" : "output-caption"}>
              {error
                ? error
                : videoUrl
                  ? `${mp4Name(filename)} · ${formatBytes(videoBytes)}`
                  : busy && job
                    ? job.label
                    : "Your video will show up here"}
            </p>
          </div>
        </div>
      </section>

      {job && (
        <section className="progress-card" aria-live="polite">
          <div className="progress-row">
            <p className="progress-label">{job.label}</p>
            <div className="progress-actions">
              <span className="file-meta">{Math.round(job.pct)}%</span>
              {busy && (
                <button type="button" className="format-btn" onClick={cancel}>
                  Cancel
                </button>
              )}
            </div>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(job.pct)}
            aria-label={job.label}
          >
            <span className="progress-fill" style={{ width: `${Math.max(2, Math.min(100, job.pct))}%` }} />
          </div>
        </section>
      )}

      <div className="actions">
        <button
          type="button"
          className={busy ? "action action-convert is-busy" : "action action-convert"}
          disabled={!html || busy}
          onClick={() => void convert()}
        >
          {busy && <Loader2 className="spin" size={20} aria-hidden="true" />}
          {busy ? "Converting" : "Convert"}
        </button>
        <button
          type="button"
          className={videoUrl ? "action action-download is-ready" : "action action-download"}
          disabled={!videoUrl}
          onClick={download}
        >
          <Download size={20} aria-hidden="true" />
          Download MP4
        </button>
      </div>
    </main>
  );
}
