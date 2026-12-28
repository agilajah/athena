// Injected page telemetry hook (`window.__ATHENA_PROBE__`).
// Measures rAF FPS, p95 frame time, dropped frames, JS heap, console/page/WebGL errors,
// canvas dimensions, and DOM HUD text snapshots without touching game logic.

export const PROBE_SCRIPT = `(() => {
  if (window.__ATHENA_PROBE__) return;
  const state = {
    startedAt: performance.now(),
    lastRaf: performance.now(),
    paused: 0,
    skipNextRaf: false,
    frameTimes: [],
    totalFrames: 0,
    droppedFrames: 0,
    consoleErrors: [],
    pageErrors: [],
    webglErrors: [],
    installedAt: Date.now(),
  };

  const origErr = console.error.bind(console);
  console.error = (...args) => {
    try {
      state.consoleErrors.push(args.map(a => (a && a.stack) ? a.stack : String(a)).join(' ').slice(0, 400));
      if (state.consoleErrors.length > 50) state.consoleErrors.shift();
    } catch {}
    return origErr(...args);
  };

  window.addEventListener('error', (ev) => {
    state.pageErrors.push(String(ev.message || ev.error || 'Unknown error').slice(0, 400));
    if (state.pageErrors.length > 50) state.pageErrors.shift();
  });
  window.addEventListener('unhandledrejection', (ev) => {
    state.pageErrors.push('UnhandledRejection: ' + String(ev.reason || '').slice(0, 400));
    if (state.pageErrors.length > 50) state.pageErrors.shift();
  });

  function tick(now) {
    if (state.paused) {
      state.lastRaf = now;
      requestAnimationFrame(tick);
      return;
    }
    if (state.skipNextRaf) {
      state.skipNextRaf = false;
      state.lastRaf = now;
      requestAnimationFrame(tick);
      return;
    }
    const dt = now - state.lastRaf;
    state.lastRaf = now;
    // Ignore sub-3ms coalesced rAF glitches right after resetMetrics so FPS never spikes to 500-5000.
    if (dt >= 3 && dt < 5000) {
      state.frameTimes.push(dt);
      if (state.frameTimes.length > 180) state.frameTimes.shift();
      state.totalFrames++;
      if (dt > 34) state.droppedFrames++;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  window.__ATHENA_PROBE__ = {
    pauseSampling() {
      state.paused = (Number(state.paused) || 0) + 1;
    },
    resumeSampling() {
      state.paused = Math.max(0, (Number(state.paused) || 0) - 1);
      if (state.paused === 0) {
        state.skipNextRaf = true;
        state.lastRaf = performance.now();
      }
    },
    resetMetrics() {
      state.frameTimes.length = 0;
      state.totalFrames = 0;
      state.droppedFrames = 0;
      state.skipNextRaf = true;
      state.lastRaf = performance.now();
    },
    snapshot() {
      const fts = state.frameTimes.slice().sort((a, b) => a - b);
      const count = fts.length;
      let avgMs = 0, p95Ms = 0, maxMs = 0, fps = 0;
      const insufficientSamples = count < 30;
      if (count > 0) {
        const sum = fts.reduce((a, b) => a + b, 0);
        avgMs = sum / count;
        p95Ms = fts[Math.min(count - 1, Math.floor(count * 0.95))];
        maxMs = fts[count - 1];
        fps = (count >= 5 && avgMs > 4) ? Math.min(240, 1000 / avgMs) : 0;
      }

      const canvas = document.querySelector('canvas');
      const canvasRect = canvas ? canvas.getBoundingClientRect() : null;
      let heapMB = null;
      if (performance.memory && performance.memory.usedJSHeapSize) {
        heapMB = Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2));
      }

      // Collect visible short HUD/text clues without dumping megabytes of DOM.
      const hud = {};
      for (const id of ['fps', 'meta', 'bossTitle', 'bossTag', 'hpNum', 'ultNum', 'ovTitle', 'subline']) {
        const el = document.getElementById(id);
        if (el) hud[id] = (el.textContent || '').trim().slice(0, 120);
      }
      const bodyText = (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 500);
      let gameState = null;
      if (typeof window.__ATHENA_STATE__ === 'function') {
        try { gameState = window.__ATHENA_STATE__(); } catch (e) { gameState = { error: String(e) }; }
      }

      return {
        url: location.href,
        title: document.title,
        fps: Number(fps.toFixed(1)),
        avgFrameMs: Number(avgMs.toFixed(2)),
        p95FrameMs: Number(p95Ms.toFixed(2)),
        maxFrameMs: Number(maxMs.toFixed(2)),
        samples: count,
        insufficientSamples,
        totalFrames: state.totalFrames,
        droppedFrames: state.droppedFrames,
        heapMB,
        viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 },
        canvas: canvas ? {
          width: canvas.width,
          height: canvas.height,
          cssWidth: Math.round(canvasRect.width),
          cssHeight: Math.round(canvasRect.height),
        } : null,
        hud,
        bodyText,
        gameState,
        consoleErrors: state.consoleErrors.slice(),
        pageErrors: state.pageErrors.slice(),
        webglErrors: state.webglErrors.slice(),
        errorCount: state.consoleErrors.length + state.pageErrors.length + state.webglErrors.length,
        renderedFlag: document.body ? document.body.dataset.rendered || null : null,
      };
    },
  };
})();`;
