import { parseCssTime, settleDuration, type DurationGuess } from "@/lib/convert/css-metrics";

function list(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Measure one full cycle from CSS animations, transitions, and Web Animations. */
export function measureDuration(doc: Document): DurationGuess {
  const view = doc.defaultView;
  let maxMs = 0;
  let finite = false;
  let infinite = false;

  const anims = doc.getAnimations?.() ?? [];
  for (const anim of anims) {
    const effect = anim.effect;
    if (!effect || !("getComputedTiming" in effect)) continue;
    const timing = effect.getComputedTiming();
    const iterations = timing.iterations;
    const end = Number(timing.endTime);
    if (iterations === Infinity || !Number.isFinite(end)) {
      infinite = true;
      continue;
    }
    if (end > 0) {
      finite = true;
      maxMs = Math.max(maxMs, end);
    }
  }

  if (view) {
    const nodes = doc.querySelectorAll("*");
    for (const node of nodes) {
      const style = view.getComputedStyle(node);
      const durations = list(style.animationDuration);
      const delays = list(style.animationDelay);
      const iters = list(style.animationIterationCount);
      durations.forEach((raw, index) => {
        const duration = parseCssTime(raw);
        if (!duration || duration <= 0) return;
        const iterRaw = (iters[index] ?? iters[0] ?? "1").trim();
        const delay = parseCssTime(delays[index] ?? delays[0] ?? "0s") ?? 0;
        if (iterRaw === "infinite") {
          infinite = true;
          return;
        }
        const count = Number(iterRaw);
        if (!Number.isFinite(count) || count <= 0) return;
        finite = true;
        maxMs = Math.max(maxMs, (delay + duration * count) * 1000);
      });

      const transitionDurations = list(style.transitionDuration);
      const transitionDelays = list(style.transitionDelay);
      transitionDurations.forEach((raw, index) => {
        const duration = parseCssTime(raw);
        if (!duration || duration < 0.8) return;
        const delay = parseCssTime(transitionDelays[index] ?? transitionDelays[0] ?? "0s") ?? 0;
        finite = true;
        maxMs = Math.max(maxMs, (delay + duration) * 1000);
      });
    }
  }

  return settleDuration(maxMs / 1000, finite, infinite);
}

export function durationNote(reason: DurationGuess["reason"]): string | null {
  switch (reason) {
    case "infinite":
      return "Infinite animation detected — duration defaulted to 5 seconds. Change it if you want a longer clip.";
    case "unspecified":
      return "No fixed CSS duration (script or canvas driven) — duration defaulted to 5 seconds.";
    case "mixed":
      return "An infinite loop is also running — duration follows the finite animation cycle.";
    case "capped":
      return "Detected duration was over 20 seconds — capped so the browser can finish encoding.";
    default:
      return null;
  }
}
