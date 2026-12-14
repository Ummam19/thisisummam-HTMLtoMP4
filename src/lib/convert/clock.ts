const ISOLATE = `(() => {
  try {
    Object.defineProperty(window, "parent", { configurable: false, get: function () { return window; } });
    Object.defineProperty(window, "top", { configurable: false, get: function () { return window; } });
  } catch (err) {}
})();`;

const CLOCK = `(() => {
  if (window.__FRAME_CLOCK) return;
  var nativeGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") {
      var next = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
      return nativeGetContext.call(this, type, next);
    }
    return nativeGetContext.call(this, type, attrs);
  };
  var state = { time: 0, raf: [], nextId: 1, timers: [], intervals: [] };
  var origins = new WeakMap();
  function syncCss(now) {
    var list = document.getAnimations ? document.getAnimations() : [];
    for (var i = 0; i < list.length; i++) {
      var anim = list[i];
      var origin = origins.get(anim);
      if (origin === undefined) {
        origin = now;
        origins.set(anim, now);
      }
      try {
        anim.pause();
        anim.currentTime = Math.max(0, now - origin);
      } catch (err) {}
    }
  }
  function flushRaf() {
    var batch = state.raf.splice(0, state.raf.length);
    for (var i = 0; i < batch.length; i++) {
      try { batch[i].cb(state.time); } catch (err) {}
    }
  }
  function fireDue(limit) {
    var guard = 0;
    var zeros = 0;
    while (guard++ < 4000) {
      var best = null;
      var kind = "";
      for (var i = 0; i < state.timers.length; i++) {
        var t = state.timers[i];
        if (t.at <= limit && (!best || t.at < best.at)) { best = t; kind = "timeout"; }
      }
      for (var j = 0; j < state.intervals.length; j++) {
        var n = state.intervals[j];
        if (n.next <= limit && (!best || n.next < best.at)) { best = n; kind = "interval"; }
      }
      if (!best) break;
      var at = kind === "timeout" ? best.at : best.next;
      if (at <= state.time + 0.0001) {
        zeros++;
        if (zeros > 30) break;
      } else {
        zeros = 0;
        state.time = at;
      }
      if (kind === "timeout") {
        state.timers = state.timers.filter(function (item) { return item !== best; });
        try { best.cb.apply(null, best.args); } catch (err) {}
      } else {
        best.next = at + best.delay;
        try { best.cb.apply(null, best.args); } catch (err) {}
      }
    }
  }
  function stepTo(target) {
    target = Math.max(0, Number(target) || 0);
    if (target < state.time - 0.01) {
      syncCss(target);
      return;
    }
    var step = 1000 / 60;
    var guard = 0;
    while (state.time + 0.01 < target && guard++ < 8000) {
      var next = Math.min(target, state.time + step);
      fireDue(next);
      state.time = next;
      flushRaf();
    }
    state.time = target;
    syncCss(target);
  }
  window.requestAnimationFrame = function (cb) {
    var id = state.nextId++;
    state.raf.push({ id: id, cb: cb });
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    state.raf = state.raf.filter(function (item) { return item.id !== id; });
  };
  window.setTimeout = function (cb, delay) {
    var id = state.nextId++;
    var args = Array.prototype.slice.call(arguments, 2);
    var d = Math.max(0, Number(delay) || 0);
    state.timers.push({ id: id, at: state.time + d, cb: cb, args: args });
    return id;
  };
  window.setInterval = function (cb, delay) {
    var id = state.nextId++;
    var args = Array.prototype.slice.call(arguments, 2);
    var d = Math.max(1, Number(delay) || 1);
    state.intervals.push({ id: id, delay: d, next: state.time + d, cb: cb, args: args });
    return id;
  };
  var clearHandle = function (id) {
    state.timers = state.timers.filter(function (item) { return item.id !== id; });
    state.intervals = state.intervals.filter(function (item) { return item.id !== id; });
  };
  window.clearTimeout = clearHandle;
  window.clearInterval = clearHandle;
  var dateOrigin = Date.now();
  try { Date.now = function () { return dateOrigin + state.time; }; } catch (err) {}
  try {
    Object.defineProperty(performance, "now", {
      configurable: true,
      value: function () { return state.time; },
    });
  } catch (err) {}
  window.__FRAME_CLOCK = {
    prepare: function () {
      flushRaf();
      syncCss(0);
    },
    stepTo: stepTo,
  };
})();`;

function inject(html: string, code: string): string {
  const tag = `<script data-kinetic>${code}<\/script>`;
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (match) => `${match}${tag}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, (match) => `${match}<head>${tag}</head>`);
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${tag}</head><body>${html}</body></html>`;
}

/** Preview document: scripts stay live, but cannot reach the parent UI. */
export function isolateHtml(html: string): string {
  return inject(html, ISOLATE);
}

/** Capture document: virtual clock so CSS, Web Animations, and rAF can be stepped. */
export function clockHtml(html: string): string {
  return inject(html, `${ISOLATE}\n${CLOCK}`);
}

export type FrameClock = {
  prepare: () => void;
  stepTo: (ms: number) => void;
};

export function readClock(frame: HTMLIFrameElement): FrameClock {
  const view = frame.contentWindow as (Window & { __FRAME_CLOCK?: FrameClock }) | null;
  const clock = view?.__FRAME_CLOCK;
  if (!clock) {
    throw new Error("Could not start the animation clock. Check that the HTML allows scripts.");
  }
  return clock;
}
