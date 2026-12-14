export type StageSource = "meta" | "explicit" | "canvas" | "svg" | "aspect" | "viewport";

export type StageBox = {
  width: number;
  height: number;
  source: StageSource;
};

const KNOWN_RATIOS: [number, number, string][] = [
  [1, 1, "1:1"],
  [16, 9, "16:9"],
  [9, 16, "9:16"],
  [4, 5, "4:5"],
  [5, 4, "5:4"],
  [4, 3, "4:3"],
  [3, 4, "3:4"],
  [3, 2, "3:2"],
  [2, 3, "2:3"],
  [21, 9, "21:9"],
  [9, 21, "9:21"],
];

export function describeRatio(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "—";
  const ratio = width / height;
  for (const [a, b, label] of KNOWN_RATIOS) {
    if (Math.abs(ratio - a / b) < 0.02) return label;
  }
  const g = gcd(Math.round(width), Math.round(height));
  const a = Math.round(width) / g;
  const b = Math.round(height) / g;
  if (a <= 24 && b <= 24) return `${a}:${b}`;
  return `${ratio.toFixed(2)}∶1`;
}

export function even(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

export function fitOutput(width: number, height: number): { width: number; height: number; zoom: number } {
  const maxLong = 1280;
  const long = Math.max(width, height);
  const zoom = long > maxLong ? maxLong / long : 1;
  const outW = even(width * zoom);
  const outH = even(height * zoom);
  return { width: outW, height: outH, zoom: outW / width };
}

export function formatSeconds(ms: number): string {
  const seconds = ms / 1000;
  const text = seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(1);
  return `${text} dtk`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function mp4Name(filename: string): string {
  const base = filename.replace(/\.html?$/i, "").trim() || "video";
  return `${base}.mp4`;
}

export function chooseFps(durationMs: number, width: number, height: number): number {
  const pixels = width * height;
  if (pixels > 900_000) return durationMs > 7000 ? 10 : 12;
  if (durationMs > 8000) return 15;
  return 24;
}

export function parseExplicitDuration(html: string): number | null {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const name = readAttr(tag, "name");
    if (!name || !/^(duration|kinora:duration)$/i.test(name)) continue;
    const content = readAttr(tag, "content");
    const ms = content ? parseDurationToken(content, true) : null;
    if (ms && ms > 0) return ms;
  }
  const body = html.match(/<body\b[^>]*\bdata-duration\s*=\s*["']([^"']+)["']/i);
  if (body) {
    const ms = parseDurationToken(body[1], true);
    if (ms && ms > 0) return ms;
  }
  return null;
}

export function parseStage(html: string): StageBox | null {
  const found: { width: number; height: number; score: number; source: StageSource }[] = [];

  const metasW = readMeta(html, "kinora:width") ?? readMeta(html, "video-width");
  const metasH = readMeta(html, "kinora:height") ?? readMeta(html, "video-height");
  if (metasW && metasH) {
    consider(found, Number(metasW), Number(metasH), 1e12, "meta");
  }

  const css = stripNoise(collectCss(html));
  const block = /([^{}@]+)\{([^{}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = block.exec(css))) {
    const selector = match[1].trim();
    if (!selector || /^\s*(from|to|\d+%)\b/i.test(selector)) continue;
    if (/^@/.test(selector)) continue;
    const body = match[2];
    const width = pxDecl(body, "width");
    const height = pxDecl(body, "height");
    if (!width || !height) continue;
    consider(found, width, height, width * height * selectorBoost(selector), "explicit");
  }

  const styleAttrs = html.match(/style\s*=\s*["'][^"']+["']/gi) ?? [];
  for (const attr of styleAttrs) {
    const body = attr.replace(/^style\s*=\s*["']/i, "").replace(/["']$/, "");
    const width = pxDecl(body, "width");
    const height = pxDecl(body, "height");
    if (!width || !height) continue;
    consider(found, width, height, width * height * 1.4, "explicit");
  }

  const canvases = html.match(/<canvas\b[^>]*>/gi) ?? [];
  for (const tag of canvases) {
    const width = Number(readAttr(tag, "width"));
    const height = Number(readAttr(tag, "height"));
    if (!width || !height) continue;
    consider(found, width, height, width * height * 1.15, "canvas");
  }

  const views = html.matchAll(/viewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/gi);
  for (const view of views) {
    const width = Math.round(parseFloat(view[1]));
    const height = Math.round(parseFloat(view[2]));
    consider(found, width, height, width * height * 1.05, "svg");
  }

  found.sort((a, b) => b.score - a.score);
  const best = found[0];
  if (!best) return null;
  return { width: best.width, height: best.height, source: best.source };
}

export function needsClock(html: string): boolean {
  return /requestAnimationFrame\s*\(|setInterval\s*\(|\bgsap\b|\banime\s*\(/.test(html);
}

export function injectAtHead(html: string, snippet: string): string {
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (open) => `${open}${snippet}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (open) => `${open}<head>${snippet}</head>`);
  }
  return `<!DOCTYPE html><html><head>${snippet}</head><body>${html}</body></html>`;
}

export function rewriteAssets(html: string, files: { path: string; url: string }[]): string {
  let out = html;
  const sorted = [...files].sort((a, b) => b.path.length - a.path.length);
  for (const file of sorted) {
    const rel = file.path.replace(/\\/g, "/").replace(/^\.\//, "");
    const base = rel.split("/").pop() ?? rel;
    const keys = new Set([rel, `./${rel}`, `/${rel}`]);
    if (base.length >= 4 && base.includes(".") && base !== rel) keys.add(base);
    if (base.length >= 4 && base.includes(".")) keys.add(base);
    const unique = [...keys].sort((a, b) => b.length - a.length);
    for (const key of unique) {
      const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`((?:src|href|poster)\\s*=\\s*['"]|url\\(\\s*['"]?)${escaped}(?=['"\\)])`, "gi");
      out = out.replace(re, `$1${file.url}`);
    }
  }
  return out;
}

function consider(
  found: { width: number; height: number; score: number; source: StageSource }[],
  width: number,
  height: number,
  score: number,
  source: StageSource,
) {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return;
  const w = Math.round(width);
  const h = Math.round(height);
  if (w < 160 || h < 160 || w > 7680 || h > 7680) return;
  const ratio = w / h;
  if (ratio > 6 || ratio < 1 / 6) return;
  found.push({ width: w, height: h, score, source });
}

function selectorBoost(selector: string): number {
  const text = selector.toLowerCase();
  if (/\b(html|body)\b/.test(text)) return 4;
  if (/(stage|artboard|poster|scene|screen|frame|viewport|canvas|root)/.test(text)) return 2.6;
  return 1;
}

function collectCss(html: string): string {
  const blocks = html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) ?? [];
  return blocks.map((block) => block.replace(/<\/?style\b[^>]*>/gi, "")).join("\n");
}

function stripNoise(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function pxDecl(body: string, prop: string): number | null {
  const re = new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)px\\b`, "i");
  const match = body.match(re);
  if (!match) return null;
  return parseFloat(match[1]);
}

function readMeta(html: string, name: string): string | null {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const metaName = readAttr(tag, "name");
    if (!metaName || metaName.toLowerCase() !== name.toLowerCase()) continue;
    return readAttr(tag, "content");
  }
  return null;
}

function readAttr(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"));
  return match ? match[1] : null;
}

export function parseDurationToken(token: string, bareFlexible: boolean): number | null {
  const text = token.trim().toLowerCase();
  const match = text.match(/^(\d+(?:\.\d+)?)(ms|s|m)?$/);
  if (!match) return null;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  const unit = match[2];
  if (!unit) {
    if (!bareFlexible) return null;
    return value >= 100 ? value : value * 1000;
  }
  if (unit === "ms") return value;
  if (unit === "m") return value * 60_000;
  return value * 1000;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x || 1;
}
