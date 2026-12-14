import encoderUrl from "h264-mp4-encoder/embuild/dist/h264-mp4-encoder.web.js?url";
import { CLOCK_SCRIPT } from "@/lib/kinora/boot";
import type { VisualSpec } from "@/lib/kinora/measure";
import { injectAtHead, needsClock } from "@/lib/kinora/parse";

type Encoder = {
  width: number;
  height: number;
  frameRate: number;
  quantizationParameter: number;
  speed: number;
  groupOfPictures: number;
  outputFilename: string;
  initialize: () => void;
  addFrameRgba: (buffer: Uint8Array) => void;
  finalize: () => void;
  delete: () => void;
  FS: { readFile: (path: string) => Uint8Array };
};

type EncoderModule = {
  createH264MP4Encoder: () => Promise<Encoder>;
};

declare global {
  interface Window {
    HME?: EncoderModule;
  }
}

let encoderLoader: Promise<EncoderModule> | null = null;

export async function recordMp4(
  html: string,
  spec: VisualSpec,
  onProgress: (frame: number, total: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const clock = needsClock(html);
  const zoom = spec.zoom < 0.985 ? `<style data-kinora-fit>html{zoom:${spec.zoom}}</style>` : "";
  const boot = clock ? `<script data-kinora-boot>${CLOCK_SCRIPT}</script>` : "";
  const fitted = injectAtHead(html, `${zoom}${boot}`);
  const iframe = mountFrame(fitted, spec.outputWidth, spec.outputHeight);
  const encoder = await createEncoder();
  try {
    if (clock) await waitForReady(iframe, signal);
    else await waitForLoad(iframe, signal);
    const doc = iframe.contentDocument;
    if (!doc?.body) throw new Error("Halaman HTML kosong.");
    if (doc.fonts?.ready) await Promise.race([doc.fonts.ready, wait(1000)]);
    const background = readBackground(doc);
    encoder.width = spec.outputWidth;
    encoder.height = spec.outputHeight;
    encoder.frameRate = spec.fps;
    encoder.quantizationParameter = 18;
    encoder.speed = 8;
    encoder.groupOfPictures = Math.max(1, spec.fps);
    encoder.initialize();

    const total = spec.frameCount;
    for (let index = 0; index < total; index += 1) {
      if (signal.aborted) throw new DOMException("Dibatalkan", "AbortError");
      const time = Math.min(spec.durationMs, (index * 1000) / spec.fps);
      if (clock) await seekClock(iframe, time, signal);
      seekCss(doc, time);
      doc.body.getBoundingClientRect();
      const pixels = await rasterize(doc, spec.outputWidth, spec.outputHeight, background);
      encoder.addFrameRgba(pixels);
      onProgress(index + 1, total);
      await wait(0);
    }
    encoder.finalize();
    const bytes = encoder.FS.readFile(encoder.outputFilename);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy], { type: "video/mp4" });
  } finally {
    try {
      encoder.delete();
    } catch {
      /* encoder may already be finalized */
    }
    iframe.remove();
  }
}

async function rasterize(doc: Document, width: number, height: number, background: string): Promise<Uint8Array> {
  const { domToCanvas } = await import("modern-screenshot");
  const canvas = await domToCanvas(doc.documentElement, {
    width,
    height,
    scale: 1,
    backgroundColor: background,
  });
  const direct = canvas.getContext("2d", { willReadFrequently: true });
  if (canvas.width === width && canvas.height === height && direct) {
    return new Uint8Array(direct.getImageData(0, 0, width, height).data);
  }
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Kanvas gagal dibuat.");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(canvas, 0, 0, width, height);
  return new Uint8Array(ctx.getImageData(0, 0, width, height).data);
}

function seekCss(doc: Document, timeMs: number) {
  for (const svg of doc.querySelectorAll("svg")) {
    const timed = svg as SVGSVGElement;
    if (typeof timed.setCurrentTime === "function") {
      try {
        timed.setCurrentTime(timeMs / 1000);
      } catch {
        /* SMIL timeline may be inactive */
      }
    }
  }
  for (const anim of doc.getAnimations()) {
    try {
      anim.pause();
      anim.currentTime = timeMs;
    } catch {
      /* detached animation */
    }
  }
}

function readBackground(doc: Document): string {
  const view = doc.defaultView;
  if (!view || !doc.body) return "#000000";
  const body = view.getComputedStyle(doc.body).backgroundColor;
  if (body && body !== "rgba(0, 0, 0, 0)" && body !== "transparent") return body;
  const root = view.getComputedStyle(doc.documentElement).backgroundColor;
  if (root && root !== "rgba(0, 0, 0, 0)" && root !== "transparent") return root;
  return "#000000";
}

function mountFrame(html: string, width: number, height: number): HTMLIFrameElement {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
  iframe.setAttribute("title", "Perekam visual");
  iframe.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;transform:translate(-160vw,-160vh);pointer-events:none;`;
  iframe.srcdoc = html;
  document.body.appendChild(iframe);
  return iframe;
}

function waitForLoad(iframe: HTMLIFrameElement, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new Error("Halaman HTML terlalu lama dimuat.")), 8000);
    const onAbort = () => finish(new DOMException("Dibatalkan", "AbortError"));
    const onLoad = () => finish(null);
    const finish = (error: Error | null) => {
      window.clearTimeout(timer);
      iframe.removeEventListener("load", onLoad);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    signal.addEventListener("abort", onAbort);
    iframe.addEventListener("load", onLoad);
    if (iframe.contentDocument?.readyState === "complete") onLoad();
  });
}

function waitForReady(iframe: HTMLIFrameElement, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => finish(null), 2500);
    const onAbort = () => finish(new DOMException("Dibatalkan", "AbortError"));
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow) return;
      const data = event.data as { source?: string; type?: string } | null;
      if (data?.source === "kinora" && data.type === "ready") finish(null);
    };
    const finish = (error: Error | null) => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    signal.addEventListener("abort", onAbort);
    window.addEventListener("message", onMessage);
  });
}

function seekClock(iframe: HTMLIFrameElement, time: number, signal: AbortSignal): Promise<void> {
  const token = `${time}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => finish(null), 4000);
    const onAbort = () => finish(new DOMException("Dibatalkan", "AbortError"));
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow) return;
      const data = event.data as { source?: string; type?: string; token?: string } | null;
      if (data?.source === "kinora" && data.type === "seeked" && data.token === token) finish(null);
    };
    const finish = (error: Error | null) => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    signal.addEventListener("abort", onAbort);
    window.addEventListener("message", onMessage);
    iframe.contentWindow?.postMessage({ source: "kinora-parent", type: "seek", time, token }, "*");
  });
}

async function createEncoder(): Promise<Encoder> {
  const module = await loadEncoder();
  return module.createH264MP4Encoder();
}

function loadEncoder(): Promise<EncoderModule> {
  if (window.HME) return Promise.resolve(window.HME);
  if (!encoderLoader) {
    encoderLoader = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = encoderUrl;
      script.async = true;
      script.onload = () => {
        if (window.HME) resolve(window.HME);
        else reject(new Error("Encoder video tidak siap."));
      };
      script.onerror = () => reject(new Error("Encoder video gagal dimuat."));
      document.head.appendChild(script);
    });
  }
  return encoderLoader;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
