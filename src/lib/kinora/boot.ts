/** Virtual clock injected ahead of page scripts so rAF timelines can be seeked. */
export const CLOCK_SCRIPT = `(function(){
  var virtual = 0;
  var nativeRAF = window.requestAnimationFrame.bind(window);
  var origin = Date.now();
  var rafQ = new Map();
  var rafN = 1;
  var timers = new Map();
  var timerN = 1;
  window.requestAnimationFrame = function(cb){ var id = rafN++; rafQ.set(id, cb); return id; };
  window.cancelAnimationFrame = function(id){ rafQ.delete(id); };
  window.setTimeout = function(fn, delay){
    var args = Array.prototype.slice.call(arguments, 2);
    var id = timerN++;
    timers.set(id, { fn: fn, args: args, at: virtual + (delay || 0), every: 0 });
    return id;
  };
  window.setInterval = function(fn, delay){
    var args = Array.prototype.slice.call(arguments, 2);
    var id = timerN++;
    var every = Math.max(delay || 0, 1);
    timers.set(id, { fn: fn, args: args, at: virtual + every, every: every });
    return id;
  };
  window.clearTimeout = window.clearInterval = function(id){ timers.delete(id); };
  var perf = performance;
  perf.now = function(){ return virtual; };
  Date.now = function(){ return origin + virtual; };
  function drainTimers(until){
    var guard = 0;
    while (guard++ < 4000) {
      var best = null, bestAt = 1e15, bestId = 0;
      timers.forEach(function(t, id){
        if (t.at <= until + 0.01 && t.at < bestAt) { best = t; bestAt = t.at; bestId = id; }
      });
      if (!best) break;
      virtual = best.at;
      if (!best.every) timers.delete(bestId); else best.at = best.at + best.every;
      try { best.fn.apply(null, best.args); } catch (e) {}
    }
  }
  function drainRaf(){
    var batch = Array.from(rafQ.entries());
    rafQ.clear();
    for (var i = 0; i < batch.length; i++) { try { batch[i][1](virtual); } catch (e) {} }
  }
  function park(time){
    var list = document.getAnimations ? document.getAnimations() : [];
    for (var i = 0; i < list.length; i++) {
      try { list[i].pause(); list[i].currentTime = time; } catch (e) {}
    }
  }
  function advance(target){
    var step = 1000 / 60;
    while (virtual < target - 0.5) {
      var next = Math.min(target, virtual + step);
      drainTimers(next);
      virtual = next;
      drainRaf();
      drainTimers(virtual);
      park(virtual);
    }
    virtual = target;
    park(virtual);
  }
  function ready(){
    drainTimers(0);
    drainRaf();
    park(0);
    parent.postMessage({ source: "kinora", type: "ready" }, "*");
  }
  window.addEventListener("message", function(ev){
    var data = ev.data;
    if (!data || data.source !== "kinora-parent") return;
    if (data.type === "seek") {
      if (data.time > virtual + 0.5) advance(data.time); else park(virtual);
      parent.postMessage({ source: "kinora", type: "seeked", token: data.token }, "*");
    }
  });
  window.addEventListener("load", function(){
    var pending = document.fonts && document.fonts.ready;
    Promise.resolve(pending).then(function(){ nativeRAF(function(){ nativeRAF(ready); }); });
  });
})();`;
