import { publicAsset } from "@/lib/convert/assets";

type FFmpegInstance = {
  load: (config?: {
    coreURL?: string;
    wasmURL?: string;
  }) => Promise<boolean>;
  writeFile: (path: string, data: Uint8Array) => Promise<boolean>;
  readFile: (path: string) => Promise<Uint8Array | string>;
  deleteFile: (path: string) => Promise<boolean>;
  createDir: (path: string) => Promise<boolean>;
  deleteDir: (path: string) => Promise<boolean>;
  exec: (args: string[], timeout?: number, options?: { signal?: AbortSignal }) => Promise<number>;
  on: (event: "progress" | "log", callback: (payload: { progress?: number; message?: string }) => void) => void;
  off: (event: "progress" | "log", callback: (payload: { progress?: number; message?: string }) => void) => void;
  terminate: () => void;
};

let ffmpeg: FFmpegInstance | null = null;
let loading: Promise<FFmpegInstance> | null = null;

export async function terminateEncoder(): Promise<void> {
  const current = ffmpeg;
  ffmpeg = null;
  loading = null;
  try {
    current?.terminate();
  } catch {
    /* worker already gone */
  }
}

async function getEncoder(): Promise<FFmpegInstance> {
  if (ffmpeg) return ffmpeg;
  if (!loading) {
    loading = (async () => {
      const { FFmpeg } = await import("@ffmpeg/ffmpeg");
      const { toBlobURL } = await import("@ffmpeg/util");
      const instance = new FFmpeg() as unknown as FFmpegInstance;
      // Single-thread core: no SharedArrayBuffer, no COOP/COEP.
      const coreURL = await toBlobURL(publicAsset("/ffmpeg/ffmpeg-core.js"), "text/javascript");
      const wasmURL = await toBlobURL(publicAsset("/ffmpeg/ffmpeg-core.wasm"), "application/wasm");
      await instance.load({ coreURL, wasmURL });
      ffmpeg = instance;
      return instance;
    })().catch((error: unknown) => {
      loading = null;
      ffmpeg = null;
      throw error;
    });
  }
  return loading;
}

function frameName(dir: string, index: number): string {
  return `${dir}/frame${String(index).padStart(5, "0")}.jpg`;
}

export async function encodeJpegFrames(
  frames: Uint8Array[],
  fps: number,
  onProgress: (ratio: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  if (frames.length === 0) throw new Error("No frames were captured.");
  const encoder = await getEncoder();
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");

  const dir = `job${Date.now()}`;
  const logs: string[] = [];
  const onLog = (payload: { message?: string }) => {
    if (!payload.message) return;
    logs.push(payload.message);
    if (logs.length > 40) logs.shift();
  };
  const onEncode = (payload: { progress?: number }) => {
    const ratio = payload.progress ?? 0;
    if (Number.isFinite(ratio)) onProgress(Math.max(0, Math.min(1, ratio)));
  };
  encoder.on("log", onLog);
  encoder.on("progress", onEncode);

  try {
    await encoder.createDir(dir);
    for (let index = 0; index < frames.length; index++) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const frame = frames[index];
      if (!frame) continue;
      await encoder.writeFile(frameName(dir, index), frame);
    }
    const code = await encoder.exec(
      [
        "-framerate",
        String(fps),
        "-start_number",
        "0",
        "-i",
        `${dir}/frame%05d.jpg`,
        "-frames:v",
        String(frames.length),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "ultrafast",
        "-crf",
        "18",
        "-movflags",
        "+faststart",
        `${dir}/out.mp4`,
      ],
      -1,
      { signal },
    );
    if (code !== 0) {
      const tail = logs.slice(-4).join(" ").trim();
      throw new Error(tail ? `MP4 encoder failed. ${tail}` : "MP4 encoder failed.");
    }
    const raw = await encoder.readFile(`${dir}/out.mp4`);
    if (typeof raw === "string" || raw.byteLength < 32) {
      throw new Error("Encoder produced an empty MP4.");
    }
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    return new Blob([copy], { type: "video/mp4" });
  } finally {
    encoder.off("log", onLog);
    encoder.off("progress", onEncode);
    if (signal.aborted) return;
    for (let index = 0; index < frames.length; index++) {
      try {
        await encoder.deleteFile(frameName(dir, index));
      } catch {
        /* already gone */
      }
    }
    try {
      await encoder.deleteFile(`${dir}/out.mp4`);
    } catch {
      /* no output yet */
    }
    try {
      await encoder.deleteDir(dir);
    } catch {
      /* directory not empty */
    }
  }
}
