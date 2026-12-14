import { readClock } from "@/lib/convert/clock";
import { encodeJpegFrames } from "@/lib/convert/encode";

export type CaptureProgress = {
  stage: "analyze" | "capture" | "encode" | "done";
  label: string;
  pct: number;
};

type Html2Canvas = (
  element: HTMLElement,
  options?: Record<string, unknown>,
) => Promise<HTMLCanvasElement>;

function contain(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(dstW / srcW, dstH / srcH);
  const w = Math.max(2, Math.round(srcW * scale));
  const h = Math.max(2, Math.round(srcH * scale));
  return {
    x: Math.round((dstW - w) / 2),
    y: Math.round((dstH - h) / 2),
    w: w % 2 ? w - 1 : w,
    h: h % 2 ? h - 1 : h,
  };
}

function isClear(color: string): boolean {
  return color === "transparent" || color === "rgba(0, 0, 0, 0)";
}

function pageBackground(doc: Document): string {
  const view = doc.defaultView;
  if (!view) return "#000000";
  const body = view.getComputedStyle(doc.body).backgroundColor;
  if (body && !isClear(body)) return body;
  const root = view.getComputedStyle(doc.documentElement).backgroundColor;
  if (root && !isClear(root)) return root;
  return "#000000";
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((file) => resolve(file), "image/jpeg", 0.92);
  });
  if (!blob) throw new Error("Could not encode a captured frame.");
  return new Uint8Array(await blob.arrayBuffer());
}

async function shoot(
  html2canvas: Html2Canvas,
  doc: Document,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  background: string,
): Promise<Uint8Array> {
  const fit = contain(srcW, srcH, outW, outH);
  const scale = fit.w / srcW;
  const target = doc.body || doc.documentElement;
  const shot = await html2canvas(target, {
    backgroundColor: background,
    scale,
    width: srcW,
    height: srcH,
    windowWidth: srcW,
    windowHeight: srcH,
    scrollX: 0,
    scrollY: 0,
    x: 0,
    y: 0,
    useCORS: true,
    allowTaint: false,
    logging: false,
    imageTimeout: 2500,
    foreignObjectRendering: false,
  });
  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Could not create the frame buffer.");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(shot, fit.x, fit.y, fit.w, fit.h);
  return canvasToJpeg(out);
}

export async function renderMp4(options: {
  iframe: HTMLIFrameElement;
  fps: number;
  duration: number;
  srcW: number;
  srcH: number;
  outW: number;
  outH: number;
  signal: AbortSignal;
  onProgress: (progress: CaptureProgress) => void;
}): Promise<Blob> {
  const { iframe, fps, duration, srcW, srcH, outW, outH, signal, onProgress } = options;
  const doc = iframe.contentDocument;
  if (!doc) throw new Error("The preview frame is blocked. Try the sample file.");
  const clock = readClock(iframe);
  const html2canvas = (await import("html2canvas")).default as Html2Canvas;

  if (doc.fonts?.ready) {
    await Promise.race([
      doc.fonts.ready.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
  }
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");

  clock.prepare();
  const total = Math.max(1, Math.round(duration * fps));
  const background = pageBackground(doc);
  const frames: Uint8Array[] = [];

  for (let index = 0; index < total; index++) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (index > 0) clock.stepTo((index * 1000) / fps);
    doc.documentElement.scrollTop = 0;
    if (doc.body) doc.body.scrollTop = 0;
    frames.push(await shoot(html2canvas, doc, srcW, srcH, outW, outH, background));
    onProgress({
      stage: "capture",
      label: `Capturing Frames (${index + 1} / ${total})...`,
      pct: 8 + ((index + 1) / total) * 74,
    });
    await yieldFrame();
  }

  onProgress({ stage: "encode", label: "Encoding MP4...", pct: 84 });
  const blob = await encodeJpegFrames(
    frames,
    fps,
    (ratio) => {
      onProgress({
        stage: "encode",
        label: "Encoding MP4...",
        pct: 84 + ratio * 15,
      });
    },
    signal,
  );
  onProgress({ stage: "done", label: "Done", pct: 100 });
  return blob;
}
