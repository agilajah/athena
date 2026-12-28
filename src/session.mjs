// High-level GameSession: real keyboard/mouse/touch actions, hardware profiles,
// WebGL2-safe CDP screenshot capture, SHA-256 visual diffing & assertion evaluator.

import crypto from 'node:crypto';
import { launchBrowser, startStaticServer } from './cdp.mjs';
import { PROBE_SCRIPT } from './probe.mjs';
import { resolveProfile } from './profiles.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SPECIAL_KEYS = {
  Space: { key: ' ', code: 'Space', vk: 32 },
  ' ': { key: ' ', code: 'Space', vk: 32 },
  Enter: { key: 'Enter', code: 'Enter', vk: 13 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Shift: { key: 'Shift', code: 'ShiftLeft', vk: 16 },
  ShiftLeft: { key: 'Shift', code: 'ShiftLeft', vk: 16 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
};

export function mapKeySpec(input) {
  if (SPECIAL_KEYS[input]) return SPECIAL_KEYS[input];
  const s = String(input);
  if (/^Key[A-Z]$/.test(s)) {
    const ch = s[3].toLowerCase();
    return { key: ch, code: s, vk: s.charCodeAt(3) };
  }
  if (/^Digit[0-9]$/.test(s)) {
    const d = s[5];
    return { key: d, code: s, vk: d.charCodeAt(0) };
  }
  if (s.length === 1 && /[a-zA-Z]/.test(s)) {
    const up = s.toUpperCase();
    return { key: s.toLowerCase(), code: `Key${up}`, vk: up.charCodeAt(0) };
  }
  if (s.length === 1 && /[0-9]/.test(s)) {
    return { key: s, code: `Digit${s}`, vk: s.charCodeAt(0) };
  }
  return { key: s, code: s, vk: 0 };
}

export function evaluateAssertions(assertions, obs, prevObs = null) {
  const results = [];
  for (const a of assertions || []) {
    const type = a.type;
    let passed = false;
    let detail = '';

    if (type === 'no_errors') {
      const total = obs.errorCount ?? 0;
      passed = total === 0;
      detail = passed
        ? '0 console/page/WebGL errors'
        : `${total} error(s): ${[...(obs.consoleErrors || []), ...(obs.pageErrors || [])].slice(0, 2).join(' | ')}`;
    } else if (type === 'canvas_present') {
      passed = Boolean(obs.canvas && obs.canvas.width > 0 && obs.canvas.height > 0);
      detail = passed ? `canvas ${obs.canvas.width}×${obs.canvas.height}` : 'no active canvas found';
    } else if (type === 'non_blank') {
      const bytes = obs.pngBytes ?? 0;
      const minBytes = a.minBytes ?? 2500;
      passed = bytes >= minBytes;
      detail = `screenshot ${bytes} B (min ${minBytes} B)`;
    } else if (type === 'canvas_changed') {
      if (!prevObs) {
        passed = true;
        detail = 'baseline frame captured';
      } else {
        passed = obs.frameHash !== prevObs.frameHash;
        detail = passed ? `frame changed (${obs.frameHash.slice(0, 8)} != ${prevObs.frameHash.slice(0, 8)})` : `frame unchanged (${obs.frameHash.slice(0, 8)})`;
      }
    } else if (type === 'fps_min') {
      const min = Number(a.value ?? a.min ?? 10);
      passed = (obs.fps ?? 0) >= min;
      detail = `fps=${obs.fps} (min ${min})`;
    } else if (type === 'p95_max') {
      const max = Number(a.value ?? a.max ?? 100);
      passed = (obs.p95FrameMs ?? 9999) <= max;
      detail = `p95=${obs.p95FrameMs} ms (max ${max} ms)`;
    } else if (type === 'hud_contains') {
      const needle = String(a.text || '').toLowerCase();
      const hay = (obs.bodyText || '').toLowerCase();
      passed = hay.includes(needle);
      detail = passed ? `found "${a.text}"` : `missing "${a.text}"`;
    } else if (type === 'hud_not_contains') {
      const needle = String(a.text || '').toLowerCase();
      const hay = (obs.bodyText || '').toLowerCase();
      passed = !hay.includes(needle);
      detail = passed ? `absent "${a.text}"` : `unexpectedly visible "${a.text}"`;
    } else if (type === 'state_eq') {
      const actual = getByPath(obs.gameState, a.path);
      passed = actual === a.value;
      detail = `state.${a.path}=${JSON.stringify(actual)} (expected ${JSON.stringify(a.value)})`;
    } else if (type === 'state_lt') {
      const actual = getByPath(obs.gameState, a.path);
      passed = typeof actual === 'number' && actual < Number(a.value);
      detail = `state.${a.path}=${actual} (expected < ${a.value})`;
    } else if (type === 'state_gt') {
      const actual = getByPath(obs.gameState, a.path);
      passed = typeof actual === 'number' && actual > Number(a.value);
      detail = `state.${a.path}=${actual} (expected > ${a.value})`;
    } else if (type === 'max_transfer_kb') {
      const max = Number(a.value ?? a.max ?? 2000);
      const actual = obs.network?.totalTransferKB ?? 0;
      passed = actual <= max;
      detail = `transfer=${actual} KB (max ${max} KB)`;
    } else if (type === 'no_failed_requests') {
      const failed = obs.network?.failedRequests ?? 0;
      passed = failed === 0;
      detail = passed ? '0 failed network requests' : `${failed} failed network request(s)`;
    } else {
      passed = false;
      detail = `unknown assertion type: ${type}`;
    }

    results.push({ type, label: a.label || type, passed, detail });
  }
  return results;
}

function getByPath(obj, dotPath) {
  if (!obj || !dotPath) return undefined;
  return String(dotPath).split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

function toUrlPath(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'data:' || u.protocol === 'blob:') return `${u.protocol}(inline)`;
    return u.pathname + (u.search && u.search.length < 40 ? u.search : '');
  } catch {
    return String(rawUrl || '').slice(0, 120);
  }
}

function classifyAssetType(url, resourceType = '', mimeType = '') {
  const pathOnly = String(url || '').split('?')[0].toLowerCase();
  const rt = String(resourceType || '').toLowerCase();
  const mt = String(mimeType || '').toLowerCase();
  if (/\.(bin|glb|gltf|wasm)$/.test(pathOnly) || mt.includes('wasm') || mt.includes('gltf')) return 'binary';
  if (/\.(mp3|ogg|m4a|wav|aac|flac)$/.test(pathOnly) || rt === 'media' || mt.startsWith('audio/')) return 'audio';
  if (/\.(png|jpg|jpeg|webp|gif|svg|avif|ico)$/.test(pathOnly) || rt === 'image' || mt.startsWith('image/')) return 'image';
  if (/\.(js|mjs)$/.test(pathOnly) || rt === 'script' || mt.includes('javascript')) return 'script';
  if (/\.css$/.test(pathOnly) || rt === 'stylesheet' || mt.includes('css')) return 'style';
  if (/\.(woff2?|ttf|otf)$/.test(pathOnly) || rt === 'font' || mt.startsWith('font/')) return 'font';
  if (/\.html?$/.test(pathOnly) || rt === 'document' || mt.includes('text/html')) return 'document';
  return 'other';
}

export class GameSession {
  constructor({ browser, cdp, server, profile, url }) {
    this.browser = browser;
    this.cdp = cdp;
    this.server = server;
    this.profile = profile;
    this.url = url;
    this.lastObs = null;
    this.hostErrors = [];
    this.netRequests = new Map();
  }

  static async launch({ url = null, dir = null, query = '', profileName = 'desktop', profileOverrides = {}, headless = true, waitMs = 1200, waitForSelector = null, waitForRendered = false } = {}) {
    const profile = resolveProfile(profileName, profileOverrides);
    let server = null;
    let targetUrl = url;
    if (!targetUrl && dir) {
      server = await startStaticServer(dir);
      const q = query ? (query.startsWith('?') ? query : `?${query}`) : '';
      targetUrl = `${server.url}/${q}`;
    }
    if (!targetUrl) throw new Error('GameSession.launch requires either `url` or `dir`.');

    const browser = await launchBrowser({ width: profile.width, height: profile.height, headless });
    const { cdp } = browser;
    const session = new GameSession({ browser, cdp, server, profile, url: targetUrl });

    try {
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Network.enable');

      cdp.on('Runtime.exceptionThrown', (p) => {
        const msg = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception';
        session.hostErrors.push(String(msg).slice(0, 400));
      });

      // Capture real CDP network timings, bytes, MIME types, and failures.
      cdp.on('Network.requestWillBeSent', (p) => {
        if (!p.requestId) return;
        const rawUrl = p.request?.url || '';
        if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return;
        session.netRequests.set(p.requestId, {
          urlPath: toUrlPath(rawUrl),
          type: classifyAssetType(rawUrl, p.type, ''),
          status: 0,
          bytes: 0,
          startTs: p.timestamp ?? 0,
          endTs: 0,
          failed: false,
          errorText: '',
        });
      });
      cdp.on('Network.responseReceived', (p) => {
        const entry = session.netRequests.get(p.requestId);
        if (!entry) return;
        entry.status = p.response?.status || 0;
        entry.type = classifyAssetType(p.response?.url || entry.urlPath, p.type, p.response?.mimeType || '');
        entry.contentEncoding = String(p.response?.headers?.['content-encoding'] || p.response?.headers?.['Content-Encoding'] || '').toLowerCase();
        const hdrLen = Number(p.response?.headers?.['content-length'] || p.response?.headers?.['Content-Length'] || 0);
        const enc = Number(p.response?.encodedDataLength || 0);
        if (enc > 0) entry.bytes = Math.max(entry.bytes, enc);
        else if (hdrLen > 0) entry.bytes = Math.max(entry.bytes, hdrLen);
        if (entry.status >= 400) entry.failed = true;
      });
      cdp.on('Network.loadingFinished', (p) => {
        const entry = session.netRequests.get(p.requestId);
        if (!entry) return;
        const enc = Number(p.encodedDataLength || 0);
        if (enc > 0) entry.bytes = enc;
        entry.endTs = p.timestamp ?? entry.startTs;
      });
      cdp.on('Network.loadingFailed', (p) => {
        const entry = session.netRequests.get(p.requestId);
        if (!entry) return;
        if (p.canceled) {
          session.netRequests.delete(p.requestId);
          return;
        }
        entry.failed = true;
        entry.errorText = p.errorText || 'failed';
        entry.endTs = p.timestamp ?? entry.startTs;
      });

      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: profile.width,
        height: profile.height,
        deviceScaleFactor: profile.deviceScaleFactor,
        mobile: profile.mobile,
      });
      if (profile.touch) {
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      }
      if (profile.cpuThrottle && profile.cpuThrottle > 1) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuThrottle });
      }
      if (profile.network) {
        await cdp.send('Network.emulateNetworkConditions', profile.network);
      }

      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE_SCRIPT });
      await cdp.send('Page.navigate', { url: targetUrl });

      // Wait for load + optional readiness condition.
      await sleep(Math.max(400, waitMs));
      await cdp.send('Runtime.evaluate', { expression: PROBE_SCRIPT });

      if (waitForSelector) {
        await session.waitFor(`Boolean(document.querySelector(${JSON.stringify(waitForSelector)}))`, 10000);
      }
      if (waitForRendered) {
        await session.waitFor(`document.body && document.body.dataset.rendered === '1'`, 15000);
      }

      return session;
    } catch (err) {
      await session.close();
      throw err;
    }
  }

  async waitFor(jsExpr, timeoutMs = 10000, pollMs = 150) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const r = await this.cdp.send('Runtime.evaluate', { expression: jsExpr, returnByValue: true });
        if (r.result?.value) return true;
      } catch {}
      await sleep(pollMs);
    }
    return false;
  }

  async eval(jsExpr) {
    const r = await this.cdp.send('Runtime.evaluate', {
      expression: jsExpr,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`Eval error: ${r.exceptionDetails.text || 'unknown'}`);
    }
    return r.result?.value;
  }

  async act(action) {
    const type = action.type;
    if (type === 'wait') {
      await sleep(Number(action.ms ?? 500));
    } else if (type === 'tap_key') {
      await this.holdKey(action.key, Number(action.ms ?? 90));
    } else if (type === 'hold_key') {
      await this.holdKey(action.key, Number(action.ms ?? 500));
    } else if (type === 'click') {
      await this.click(Number(action.x), Number(action.y));
    } else if (type === 'click_selector') {
      await this.clickSelector(action.selector);
    } else if (type === 'touch_tap') {
      await this.touchTap(Number(action.x), Number(action.y));
    } else if (type === 'drag') {
      await this.drag(action.fromX, action.fromY, action.toX, action.toY, Number(action.steps ?? 10), Number(action.ms ?? 350));
    } else if (type === 'wait_for_selector') {
      const ok = await this.waitFor(
        `Boolean(document.querySelector(${JSON.stringify(action.selector)}))`,
        Number(action.timeoutMs ?? 15000),
        Number(action.pollMs ?? 150),
      );
      if (!ok && !action.optional) {
        throw new Error(`Timed out waiting for selector: ${action.selector}`);
      }
    } else if (type === 'reset_metrics') {
      await this.eval('window.__ATHENA_PROBE__ && window.__ATHENA_PROBE__.resetMetrics()');
    } else if (type === 'eval') {
      await this.eval(action.code || action.expr);
    } else {
      throw new Error(`Unknown action type: ${type}`);
    }
    if (action.afterMs) await sleep(Number(action.afterMs));
  }

  async holdKey(keyName, durationMs = 500) {
    const spec = mapKeySpec(keyName);
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.vk,
      nativeVirtualKeyCode: spec.vk,
    });
    if (spec.key.length === 1) {
      await this.cdp.send('Input.dispatchKeyEvent', {
        type: 'char',
        text: spec.key,
        key: spec.key,
        code: spec.code,
        windowsVirtualKeyCode: spec.vk,
      });
    }
    await sleep(Math.max(20, durationMs));
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.vk,
      nativeVirtualKeyCode: spec.vk,
    });
  }

  async click(x, y) {
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(60);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async clickSelector(selector) {
    const box = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    })()`);
    if (!box || box.w === 0 || box.h === 0) {
      throw new Error(`Selector not visible: ${selector}`);
    }
    await this.click(box.x, box.y);
  }

  async touchTap(x, y) {
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, radiusX: 8, radiusY: 8, force: 1 }],
    });
    await sleep(70);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async drag(fromX, fromY, toX, toY, steps = 10, durationMs = 350) {
    const stepMs = Math.max(10, Math.round(durationMs / Math.max(1, steps)));
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fromX, y: fromY });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fromX, y: fromY, button: 'left', clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = fromX + (toX - fromX) * t;
      const y = fromY + (toY - fromY) * t;
      await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 1 });
      await sleep(stepMs);
    }
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toX, y: toY, button: 'left', clickCount: 1 });
  }

  async observe({ captureScreenshot = true } = {}) {
    const snap = (await this.eval('window.__ATHENA_PROBE__ ? window.__ATHENA_PROBE__.snapshot() : null')) || {};
    let pngBase64 = null;
    let pngBuffer = null;
    let frameHash = null;
    let pngBytes = 0;

    if (captureScreenshot) {
      await this.eval('window.__ATHENA_PROBE__?.pauseSampling?.(); window.__ATHENA_PRO__?.pauseSampling?.()');
      try {
        const shot = await this.cdp.send('Page.captureScreenshot', { format: 'png' });
        pngBase64 = shot.data;
        pngBuffer = Buffer.from(pngBase64, 'base64');
        pngBytes = pngBuffer.length;
        frameHash = crypto.createHash('sha256').update(pngBuffer).digest('hex');
      } finally {
        await this.eval('window.__ATHENA_PROBE__?.resumeSampling?.(); window.__ATHENA_PRO__?.resumeSampling?.()');
      }
    }

    const obs = {
      timestamp: Date.now(),
      profile: this.profile.name,
      ...snap,
      consoleErrors: snap.consoleErrors || [],
      pageErrors: [...(snap.pageErrors || []), ...this.hostErrors],
      webglErrors: snap.webglErrors || [],
      errorCount: (snap.consoleErrors?.length || 0) + (snap.pageErrors?.length || 0) + (snap.webglErrors?.length || 0) + this.hostErrors.length,
      frameHash,
      pngBytes,
    };
    this.lastObs = obs;
    return { obs, pngBase64, pngBuffer };
  }

  async getNetworkReport() {
    const byType = {};
    const items = [];
    const failures = [];
    let totalTransferBytes = 0;

    for (const entry of this.netRequests.values()) {
      const durationMs = entry.endTs > entry.startTs ? Math.round((entry.endTs - entry.startTs) * 1000) : 0;
      const item = {
        urlPath: entry.urlPath,
        type: entry.type,
        status: entry.status,
        bytes: entry.bytes,
        kb: Number((entry.bytes / 1024).toFixed(1)),
        durationMs,
        failed: entry.failed,
        errorText: entry.errorText || null,
      };
      items.push(item);
      totalTransferBytes += item.bytes;
      if (!byType[item.type]) byType[item.type] = { count: 0, bytes: 0, kb: 0 };
      byType[item.type].count += 1;
      byType[item.type].bytes += item.bytes;
      byType[item.type].kb = Number((byType[item.type].bytes / 1024).toFixed(1));
      if (item.failed) failures.push({ urlPath: item.urlPath, status: item.status, errorText: item.errorText });
    }

    let timing = { ttfbMs: null, domContentLoadedMs: null, loadEventMs: null };
    try {
      const nav = await this.eval(`(() => {
        const n = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        if (!n) return null;
        return {
          ttfbMs: Math.round(Math.max(0, n.responseStart - n.requestStart)),
          domContentLoadedMs: Math.round(Math.max(0, n.domContentLoadedEventEnd - n.startTime)),
          loadEventMs: n.loadEventEnd > 0 ? Math.round(Math.max(0, n.loadEventEnd - n.startTime)) : null,
        };
      })()`);
      if (nav) timing = nav;
    } catch {}

    const largestAssets = [...items].sort((a, b) => b.bytes - a.bytes).slice(0, 8);
    const slowestAssets = [...items].sort((a, b) => b.durationMs - a.durationMs).slice(0, 8);
    const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost|\[\:\:1\])/i.test(String(this.url || ''));
    const scriptBytes = (byType.script?.bytes || 0) + (byType.style?.bytes || 0);
    const compressedTextCount = [...this.netRequests.values()].filter((e) => (e.type === 'script' || e.type === 'style') && /(gzip|br|deflate|zstd)/.test(e.contentEncoding || '')).length;
    const uncompressedLocal = Boolean(isLocalUrl && scriptBytes > 100 * 1024 && compressedTextCount === 0);

    return {
      totalRequests: items.length,
      failedRequests: failures.length,
      totalTransferBytes,
      totalTransferKB: Number((totalTransferBytes / 1024).toFixed(1)),
      totalTransferMB: Number((totalTransferBytes / (1024 * 1024)).toFixed(2)),
      uncompressedLocal,
      byType,
      largestAssets,
      slowestAssets,
      failures,
      timing,
    };
  }

  async close() {
    await this.browser?.close();
    await this.server?.close();
  }
}
