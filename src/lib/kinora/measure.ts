import { needsClock } from "@/lib/kinora/parse";
  chooseFps,
  describeRatio,
  fitOutput,
  parseDurationToken,
  parseExplicitDuration,
  parseStage,
  type StageBox,
  type StageSource,
} from "@/lib/kinora/parse";

export type DurationSource = "meta" | "animation" | "cycle" | "video" | "fallback" | "still";

export type VisualSpec = {
  width: number;
  height: number;
  outputWidth: number;
  outputHeight: number;
  zoom: number;
  ratio: string;
  durationMs: number;
  fps: number;
  frameCount: number;
  stageSource: StageSource;
  durationSource: DurationSource;
  warning?: string;
};

const MAX_DURATION = 12_000;

export async function inspectHtml(html: string): Promise<VisualSpec> {
  const hinted = parseStage(html);
  const explicit = parseExplicitDuration(html);
  const initial = hinted ?? { width: 1280, height: 720, source: "viewport" as const };
  let live = await measureFrame(html, initial.width, initial.height);

  if (
    !hinted &&
    live.stage &&
    (Math.abs(live.stage.width - initial.width) > 12 || Math.abs(live.stage.height - initial.height) > 12)
  ) {
    live = await measureFrame(html, live.stage.width, live.stage.height);
  }

  const stage = hinted ?? live.stage ?? initial;
  const fit = fitOutput(stage.width, stage.height);
  const duration = resolveDuration(explicit, live, needsClock(html));
  const fps = chooseFps(duration.ms, fit.width, fit.height);
  const frameCount = Math.max(1, Math.round((duration.ms / 1000) * fps));
  const warning = composeWarning(stage, duration, live.sawVideo);

  return {
    width: stage.width,
    height: stage.height,
    outputWidth: fit.width,
    outputHeight: fit.height,
    zoom: fit.zoom,
    ratio: describeRatio(stage.width, stage.height),
    durationMs: duration.ms,
    fps,
    frameCount,
    stageSource: stage.source,
    durationSource: duration.source,
    warning,
  };
}

function composeWarning(
  stage: StageBox,
  duration: { ms: number; source: DurationSource; capped: boolean },
  sawVideo: boolean,
): string | undefined {
  if (duration.capped) return "Durasi dipotong ke 12 detik supaya ekspor tetap ringan.";
  if (duration.source === "cycle") return "Animasi berulang — video memuat satu putaran penuh.";
  if (duration.source === "fallback") return "Durasi tidak tertulis di halaman — dipakai 5 detik.";
  if (duration.source === "still") {
    return sawVideo
      ? "Durasi video di dalam halaman belum terbaca — dipakai 3 detik."
      : "Tidak ada animasi — video diam selama 3 detik.";
  }
  if (stage.source === "viewport") return "Halaman mengisi jendela — rasio dipakai 16:9.";
  return undefined;
}

function resolveDuration(
  explicit: number | null,
  live: LiveMeasure,
  hasClock: boolean,
): { ms: number; source: DurationSource; capped: boolean } {
  let ms = 0;
  let source: DurationSource = "still";
  if (explicit && explicit > 0) {
    ms = explicit;
    source = "meta";
  } else if (live.finite > 0) {
    ms = live.finite;
    source = live.finiteFromVideo && live.videoMs >= live.finite ? "video" : "animation";
  } else if (live.cycle > 0) {
    ms = live.cycle;
    source = "cycle";
  } else if (hasClock) {
    ms = 5000;
    source = "fallback";
  } else {
    ms = 3000;
    source = "still";
  }
  ms = Math.max(400, ms);
  const capped = ms > MAX_DURATION;
  if (capped) ms = MAX_DURATION;
  return { ms, source, capped };
}

type LiveMeasure = {
  stage: StageBox | null;
  finite: number;
  cycle: number;
  finiteFromVideo: boolean;
  videoMs: number;
  hasFrameLoop: boolean;
  sawVideo: boolean;
};

async function measureFrame(html: string, width: number, height: number): Promise<LiveMeasure> {
  const iframe = mountFrame(html, width, height);
  try {
    await waitForLoad(iframe);
    const doc = iframe.contentDocument;
    if (!doc) throw new Error("Halaman HTML tidak bisa dibaca.");
    if (doc.fonts?.ready) {
      await Promise.race([doc.fonts.ready, wait(1200)]);
    }
    await nextFrame();
    await nextFrame();
    return readDocument(doc, width, height);
  } finally {
    iframe.remove();
  }
}

function readDocument(doc: Document, viewportW: number, viewportH: number): LiveMeasure {
  const timing = scanTiming(doc);
  const hasFrameLoop = Boolean((doc.defaultView as Window & { __kinoraLoop?: boolean } | null)?.__kinoraLoop);
  return {
    stage: detectStage(doc, viewportW, viewportH),
    finite: timing.finite,
    cycle: timing.cycle,
    finiteFromVideo: timing.fromVideo,
    videoMs: timing.videoMs,
    hasFrameLoop,
    sawVideo: timing.sawVideo,
  };
}

function detectStage(doc: Document, viewportW: number, viewportH: number): StageBox | null {
  const view = doc.defaultView;
  if (!view) return null;
  const found: { width: number; height: number; score: number; source: StageSource }[] = [];

  for (const sheet of [...doc.styleSheets]) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    walkRules(rules, found);
  }

  for (const canvas of doc.querySelectorAll("canvas")) {
    if (canvas.width < 160 || canvas.height < 160) continue;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 32) continue;
    pushBox(found, canvas.width, canvas.height, canvas.width * canvas.height * 1.2, "canvas");
  }

  for (const svg of doc.querySelectorAll("svg")) {
    const box = svg.viewBox?.baseVal;
    if (!box || box.width < 160 || box.height < 160) continue;
    const rect = svg.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 32) continue;
    pushBox(found, box.width, box.height, box.width * box.height * 1.05, "svg");
  }

  let bestAspect: { width: number; height: number; area: number } | null = null;
  for (const el of doc.body?.querySelectorAll("*") ?? []) {
    const ratio = view.getComputedStyle(el).aspectRatio;
    if (!ratio || ratio === "auto" || !ratio.includes("/")) continue;
    const [aw, ah] = ratio.split("/").map((part) => parseFloat(part));
    if (!aw || !ah) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 160 || rect.height < 160) continue;
    const fills =
      rect.width > viewportW * 0.92 && rect.height > viewportH * 0.92;
    if (fills) continue;
    const area = rect.width * rect.height;
    if (!bestAspect || area > bestAspect.area) {
      bestAspect = { width: Math.round(rect.width), height: Math.round(rect.height), area };
    }
  }
  if (bestAspect) pushBox(found, bestAspect.width, bestAspect.height, bestAspect.area, "aspect");

  found.sort((a, b) => b.score - a.score);
  const best = found[0];
  if (!best) return { width: viewportW, height: viewportH, source: "viewport" };
  return { width: best.width, height: best.height, source: best.source };
}

function walkRules(
  rules: CSSRuleList,
  found: { width: number; height: number; score: number; source: StageSource }[],
) {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      const selector = rule.selectorText || "";
      if (/^(from|to|\d+%)\b/i.test(selector.trim())) continue;
      const width = pxValue(rule.style.getPropertyValue("width"));
      const height = pxValue(rule.style.getPropertyValue("height"));
      if (!width || !height) continue;
      const boost = /\b(html|body)\b/i.test(selector) ? 4 : /(stage|artboard|poster|scene|screen|frame|root)/i.test(selector) ? 2.6 : 1;
      pushBox(found, width, height, width * height * boost, "explicit");
    } else if ("cssRules" in rule && rule.cssRules) {
      walkRules(rule.cssRules as CSSRuleList, found);
    }
  }
}

function scanTiming(doc: Document): { finite: number; cycle: number; fromVideo: boolean; videoMs: number; sawVideo: boolean } {
  let finite = 0;
  let cycle = 0;
  let fromVideo = false;
  for (const anim of doc.getAnimations()) {
    const timing = anim.effect?.getComputedTiming?.();
    if (!timing) continue;
    const dur = typeof timing.duration === "number" ? timing.duration : 0;
    if (dur <= 0) continue;
    const delay = typeof timing.delay === "number" ? timing.delay : 0;
    if (timing.iterations === Infinity || timing.endTime === Infinity) {
      cycle = Math.max(cycle, delay + dur);
    } else if (typeof timing.endTime === "number") {
      finite = Math.max(finite, timing.endTime);
    }
  }

  const computed = scanComputed(doc);
  finite = Math.max(finite, computed.finite);
  cycle = Math.max(cycle, computed.cycle);

  let sawVideo = false;
  let videoMs = 0;
  for (const video of doc.querySelectorAll("video")) {
    sawVideo = true;
    if (Number.isFinite(video.duration) && video.duration > 0 && video.duration < 600) {
      videoMs = Math.max(videoMs, video.duration * 1000);
    }
  }
  if (videoMs > finite) {
    finite = videoMs;
    fromVideo = true;
  }
  return { finite, cycle, fromVideo, videoMs, sawVideo };
}

function scanComputed(doc: Document): { finite: number; cycle: number } {
  const view = doc.defaultView;
  if (!view || !doc.body) return { finite: 0, cycle: 0 };
  let finite = 0;
  let cycle = 0;
  const nodes: Element[] = [doc.documentElement, doc.body, ...doc.body.querySelectorAll("*")];
  const list = nodes.length > 2000 ? nodes.slice(0, 2000) : nodes;
  for (const el of list) {
    for (const pseudo of [undefined, "::before", "::after"] as const) {
      const style = view.getComputedStyle(el, pseudo);
      if (!style.animationName || style.animationName === "none") continue;
      const durations = style.animationDuration.split(",");
      const delays = style.animationDelay.split(",");
      const iterations = style.animationIterationCount.split(",");
      durations.forEach((item, index) => {
        const dur = parseDurationToken(item.trim(), false);
        if (!dur) return;
        const delay = parseDurationToken((delays[index] ?? delays[0] ?? "0s").trim(), false) ?? 0;
        const iter = (iterations[index] ?? iterations[0] ?? "1").trim();
        if (iter === "infinite") cycle = Math.max(cycle, delay + dur);
        else finite = Math.max(finite, delay + dur * (Number.parseFloat(iter) || 1));
      });
    }
  }
  return { finite, cycle };
}

function pushBox(
  found: { width: number; height: number; score: number; source: StageSource }[],
  width: number,
  height: number,
  score: number,
  source: StageSource,
) {
  const w = Math.round(width);
  const h = Math.round(height);
  if (w < 160 || h < 160 || w > 7680 || h > 7680) return;
  const ratio = w / h;
  if (ratio > 6 || ratio < 1 / 6) return;
  found.push({ width: w, height: h, score, source });
}

function pxValue(value: string): number | null {
  const match = value.trim().match(/^(\d+(?:\.\d+)?)px$/i);
  if (!match) return null;
  return parseFloat(match[1]);
}

function mountFrame(html: string, width: number, height: number): HTMLIFrameElement {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
  iframe.setAttribute("title", "Pengukur visual");
  iframe.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;transform:translate(-160vw,-160vh);pointer-events:none;`;
  iframe.srcdoc = html;
  document.body.appendChild(iframe);
  return iframe;
}

function waitForLoad(iframe: HTMLIFrameElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("Halaman HTML terlalu lama dimuat."));
    }, 8000);
    const done = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      iframe.removeEventListener("load", done);
    };
    iframe.addEventListener("load", done);
    if (iframe.contentDocument?.readyState === "complete") done();
  });
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
