/** Pure CSS sniffing for stage size and animation length. No DOM. */

export type CssBox = { width: number; height: number };

const TIME_RE = /^(-?\d+(?:\.\d+)?)(ms|s)$/i;

export function parseCssTime(value: string): number | null {
  const match = TIME_RE.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  return match[2].toLowerCase() === "ms" ? amount / 1000 : amount;
}

export function cssFromHtml(html: string): string {
  const chunks: string[] = [];
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    chunks.push(match[1] ?? "");
  }
  for (const match of html.matchAll(/\sstyle\s*=\s*(['"])([\s\S]*?)\1/gi)) {
    chunks.push(`inline{${match[2] ?? ""}}`);
  }
  return chunks.join("\n");
}

function readPx(body: string, prop: string): number | null {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)px\\b`, "i");
  const match = re.exec(body);
  if (!match) return null;
  const value = Math.round(Number(match[1]));
  if (!Number.isFinite(value)) return null;
  return value;
}

export function extractCssBox(css: string): CssBox | null {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = clean.matchAll(/([^{}]+)\{([^{}]*)\}/g);
  let best: { width: number; height: number; score: number } | null = null;
  for (const block of blocks) {
    const selector = block[1] ?? "";
    const body = block[2] ?? "";
    const width = readPx(body, "width");
    const height = readPx(body, "height");
    if (width == null || height == null) continue;
    if (width < 64 || height < 64 || width > 7680 || height > 7680) continue;
    let score = 1;
    if (/\bhtml\b/i.test(selector)) score += 4;
    if (/\bbody\b/i.test(selector)) score += 6;
    if (/\b(stage|root|app|screen|frame|wrap|container|canvas)\b/i.test(selector)) {
      score += 3;
    }
    if (!best || score > best.score) best = { width, height, score };
  }
  return best ? { width: best.width, height: best.height } : null;
}

export type DurationGuess = {
  seconds: number;
  /** Why the number is not a measured finite cycle. */
  reason: "infinite" | "unspecified" | "mixed" | "capped" | null;
};

function splitTop(value: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === separator && depth === 0) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function tokensOf(value: string): string[] {
  return splitTop(value.replace(/\s+/g, " "), " ").flatMap((part) =>
    part.includes("(") ? [part] : part.split(/\s+/),
  );
}

type AnimHit = { end: number; infinite: boolean };

function hitFromShorthand(value: string): AnimHit | null {
  const tokens = tokensOf(value);
  const times: number[] = [];
  let infinite = false;
  let iterations = 1;
  let sawIterations = false;
  for (const token of tokens) {
    const time = parseCssTime(token);
    if (time != null) {
      times.push(time);
      continue;
    }
    if (token.toLowerCase() === "infinite") {
      infinite = true;
      continue;
    }
    if (/^\d+(?:\.\d+)?$/.test(token)) {
      iterations = Number(token);
      sawIterations = true;
    }
  }
  if (times.length === 0) return null;
  const duration = times[0] ?? 0;
  const delay = times[1] ?? 0;
  if (duration <= 0) return null;
  if (infinite) return { end: 0, infinite: true };
  const count = sawIterations ? iterations : 1;
  if (!Number.isFinite(count) || count <= 0) return null;
  return { end: delay + duration * count, infinite: false };
}

function collect(css: string): AnimHit[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const hits: AnimHit[] = [];

  for (const match of clean.matchAll(/(?:^|[;{}\s])animation-duration\s*:\s*([^;}{]+)/gi)) {
    const durations = splitTop(match[1] ?? "", ",");
    for (const raw of durations) {
      const duration = parseCssTime(raw);
      if (duration != null && duration > 0) hits.push({ end: duration, infinite: false });
    }
  }

  for (const match of clean.matchAll(/(?:^|[;{}\s])animation\s*:\s*([^;}{]+)/gi)) {
    for (const part of splitTop(match[1] ?? "", ",")) {
      const hit = hitFromShorthand(part);
      if (hit) hits.push(hit);
    }
  }

  for (const match of clean.matchAll(
    /(?:^|[;{}\s])animation-iteration-count\s*:\s*([^;}{]+)/gi,
  )) {
    if (/\binfinite\b/i.test(match[1] ?? "")) hits.push({ end: 0, infinite: true });
  }

  return hits;
}

/** Best-effort duration from raw CSS before the document has painted. */
export function guessDurationFromCss(css: string): DurationGuess {
  const hits = collect(css);
  let max = 0;
  let finite = false;
  let infinite = false;
  for (const hit of hits) {
    if (hit.infinite) infinite = true;
    if (hit.end > 0) {
      finite = true;
      max = Math.max(max, hit.end);
    }
  }
  return settleDuration(max, finite, infinite);
}

export function settleDuration(
  maxSeconds: number,
  finite: boolean,
  infinite: boolean,
): DurationGuess {
  if (!finite) {
    return { seconds: 5, reason: infinite ? "infinite" : "unspecified" };
  }
  const rounded = Math.round(maxSeconds * 10) / 10;
  if (rounded > 20) return { seconds: 20, reason: "capped" };
  return {
    seconds: Math.max(0.5, rounded),
    reason: infinite ? "mixed" : null,
  };
}

export function ratioName(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "—";
  const ratio = width / height;
  const named: Array<[string, number]> = [
    ["16:9", 16 / 9],
    ["9:16", 9 / 16],
    ["1:1", 1],
    ["4:5", 4 / 5],
    ["4:3", 4 / 3],
    ["3:4", 3 / 4],
    ["3:2", 3 / 2],
    ["2:3", 2 / 3],
  ];
  let best = "";
  let bestGap = 0.045;
  for (const [name, value] of named) {
    const gap = Math.abs(ratio - value) / value;
    if (gap < bestGap) {
      bestGap = gap;
      best = name;
    }
  }
  return best || "Custom";
}

export type AspectChoice = "auto" | "16:9" | "9:16" | "1:1" | "4:5" | "4:3" | "custom";

export function outputSize(
  aspect: AspectChoice,
  srcW: number,
  srcH: number,
  customW: number,
  customH: number,
  preset: 720 | 1080,
): { width: number; height: number } {
  let rw = srcW;
  let rh = srcH;
  if (aspect === "custom") {
    rw = Math.max(1, customW);
    rh = Math.max(1, customH);
  } else if (aspect !== "auto") {
    const [a, b] = aspect.split(":").map(Number);
    rw = a || 16;
    rh = b || 9;
  }
  const short = preset;
  let width: number;
  let height: number;
  if (rw >= rh) {
    height = short;
    width = Math.round((short * rw) / rh);
  } else {
    width = short;
    height = Math.round((short * rh) / rw);
  }
  if (width % 2) width += 1;
  if (height % 2) height += 1;
  return { width: Math.max(2, width), height: Math.max(2, height) };
}
