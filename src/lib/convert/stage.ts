import { cssFromHtml, extractCssBox, type CssBox } from "@/lib/convert/css-metrics";

export type StageSource = "stylesheet" | "element" | "canvas" | "fallback";

export type StageSize = CssBox & { source: StageSource };

function styleText(html: string): string {
  return cssFromHtml(html);
}

function inlineBox(html: string): CssBox | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const nodes = [
    doc.body,
    doc.body?.querySelector(":scope > div, :scope > main, :scope > section"),
    ...Array.from(doc.querySelectorAll("[style]")),
  ];
  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) continue;
    const width = px(node.style.width);
    const height = px(node.style.height);
    if (width && height && width >= 64 && height >= 64) {
      return { width, height };
    }
  }
  return null;
}

function px(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)px$/i.exec(value.trim());
  if (!match) return null;
  return Math.round(Number(match[1]));
}

function largestCanvas(html: string): CssBox | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  let best: CssBox | null = null;
  let area = 0;
  for (const canvas of doc.querySelectorAll("canvas")) {
    const width = Number(canvas.getAttribute("width"));
    const height = Number(canvas.getAttribute("height"));
    if (!Number.isFinite(width) || !Number.isFinite(height)) continue;
    if (width < 64 || height < 64 || width > 7680 || height > 7680) continue;
    const next = width * height;
    if (next > area) {
      area = next;
      best = { width, height };
    }
  }
  return best;
}

export function detectStage(html: string): StageSize {
  const css = extractCssBox(styleText(html));
  if (css && css.width >= 200 && css.height >= 200) {
    return { ...css, source: "stylesheet" };
  }
  const inline = inlineBox(html);
  if (inline && inline.width >= 200 && inline.height >= 200) {
    return { ...inline, source: "element" };
  }
  const canvas = largestCanvas(html);
  if (canvas && canvas.width >= 200 && canvas.height >= 200) {
    return { ...canvas, source: "canvas" };
  }
  if (css) return { ...css, source: "stylesheet" };
  if (inline) return { ...inline, source: "element" };
  if (canvas) return { ...canvas, source: "canvas" };
  return { width: 1280, height: 720, source: "fallback" };
}

export function sourceLabel(source: StageSource): string {
  switch (source) {
    case "stylesheet":
      return "Size from stylesheet";
    case "element":
      return "Size from element";
    case "canvas":
      return "Size from canvas";
    default:
      return "No explicit size — assumed 16:9";
  }
}
