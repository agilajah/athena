import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveProfile, listProfiles } from '../src/profiles.mjs';
import { mapKeySpec, evaluateAssertions } from '../src/session.mjs';
import { createMcpHandler } from '../src/mcp.mjs';
import { analyzeRun } from '../src/diagnostics.mjs';
import { buildAuditReport, compareReports, renderAuditMarkdown, renderCompareMarkdown } from '../src/report.mjs';
import { runScenario } from '../src/runner.mjs';

test('profiles include screen presets and support WxH custom overrides', () => {
  const all = listProfiles();
  assert.ok(all.length >= 9);
  const p = resolveProfile('potato');
  assert.equal(p.cpuThrottle, 4);
  assert.equal(p.touch, true);
  assert.equal(p.width, 480);
  assert.equal(p.orientation, 'landscape');
  const pp = resolveProfile('potato-portrait');
  assert.equal(pp.orientation, 'portrait');
  assert.equal(pp.cpuThrottle, 4);
  const custom = resolveProfile('640x360');
  assert.equal(custom.width, 640);
  assert.equal(custom.height, 360);
  const overridden = resolveProfile('iphone-se', { size: '700x320' });
  assert.equal(overridden.width, 700);
  assert.equal(overridden.height, 320);
  const d = resolveProfile('unknown-name');
  assert.equal(d.name, 'desktop');
  assert.equal(d.width, 1280);
});

test('analyzeRun flags freeze spikes, heavy network transfer, failed requests, and oversized assets', () => {
  const diags = analyzeRun({
    summary: { minFps: 24, maxP95Ms: 42, totalErrors: 1 },
    steps: [{ index: 0, name: 'Open shop', telemetry: { maxFrameMs: 920, heapMB: 95 } }],
    profile: resolveProfile('potato'),
    network: {
      totalRequests: 12,
      failedRequests: 1,
      totalTransferKB: 2400,
      byType: { audio: { bytes: 1500 * 1024 }, script: { bytes: 500 * 1024 } },
      largestAssets: [{ urlPath: '/audio/voice.ogg', type: 'audio', bytes: 700 * 1024 }],
      slowestAssets: [{ urlPath: '/models/hero.bin', durationMs: 2100 }],
      failures: [{ urlPath: '/missing.png', status: 404 }],
    },
  });
  const cats = new Set(diags.map((d) => d.category));
  assert.ok(cats.has('error'));
  assert.ok(cats.has('freeze'));
  assert.ok(cats.has('network'));
  assert.ok(cats.has('asset'));
  assert.ok(cats.has('memory'));
  assert.equal(diags[0].severity, 'critical');
});

test('mapKeySpec maps game keys accurately', () => {
  assert.deepEqual(mapKeySpec('KeyW'), { key: 'w', code: 'KeyW', vk: 87 });
  assert.deepEqual(mapKeySpec('j'), { key: 'j', code: 'KeyJ', vk: 74 });
  assert.deepEqual(mapKeySpec('Space'), { key: ' ', code: 'Space', vk: 32 });
  assert.deepEqual(mapKeySpec('Digit3'), { key: '3', code: 'Digit3', vk: 51 });
});

test('evaluateAssertions verifies error, fps, hud, canvas_changed, and state rules', () => {
  const prev = { frameHash: 'aaaa1111' };
  const obs = {
    errorCount: 0,
    fps: 58.2,
    p95FrameMs: 18.5,
    pngBytes: 12000,
    frameHash: 'bbbb2222',
    canvas: { width: 640, height: 360 },
    bodyText: 'SCARAB KING HP 80',
    gameState: { boss: { hp: 80 }, phase: 'play' },
  };
  const checks = evaluateAssertions([
    { type: 'no_errors' },
    { type: 'canvas_present' },
    { type: 'non_blank' },
    { type: 'canvas_changed' },
    { type: 'fps_min', value: 45 },
    { type: 'p95_max', value: 25 },
    { type: 'hud_contains', text: 'scarab king' },
    { type: 'state_eq', path: 'phase', value: 'play' },
    { type: 'state_lt', path: 'boss.hp', value: 100 },
  ], obs, prev);
  assert.equal(checks.every((c) => c.passed), true);

  const fail = evaluateAssertions([{ type: 'fps_min', value: 90 }], obs, prev);
  assert.equal(fail[0].passed, false);
});

test('buildAuditReport and compareReports produce agent-ready markdown and detect improvements/regressions', () => {
  const baseRuns = [
    {
      id: 'run-desk',
      name: 'Game Desktop',
      _folder: 'run-desk',
      profile: resolveProfile('desktop'),
      passed: true,
      durationMs: 12000,
      summary: { steps: 3, passedSteps: 3, avgFps: 45, minFps: 30, maxP95Ms: 35, maxFrameMs: 900, transferKB: 4200, totalErrors: 0 },
      network: {
        totalRequests: 20,
        failedRequests: 0,
        totalTransferKB: 4200,
        largestAssets: [{ urlPath: '/audio/komentator.ogg', type: 'audio', kb: 729, durationMs: 220 }],
        slowestAssets: [],
      },
      diagnostics: [
        { severity: 'critical', category: 'freeze', title: 'Main-thread hitch (900 ms)', detail: 'Step 2 hitch', metric: '900 ms' },
        { severity: 'warn', category: 'network', title: 'Heavy initial transfer (4.10 MB)', detail: 'Too heavy', metric: '4.10 MB' },
      ],
      steps: [{ index: 0, name: 'Play', passed: true, screenshot: 'step_00.png', telemetry: { fps: 45, maxFrameMs: 900 } }],
    },
  ];
  const report = buildAuditReport(baseRuns, { title: 'Test Audit' });
  assert.equal(report.verdict, 'WARN');
  assert.equal(report.issues.length, 2);
  assert.ok(report.issues[0].suggestedFix.length > 10);
  const md = renderAuditMarkdown(report);
  assert.ok(md.includes('## Screen & Performance Matrix'));
  assert.ok(md.includes('## Prioritized Fix Checklist'));
  assert.ok(md.includes('komentator.ogg'));

  const improved = buildAuditReport([{
    ...baseRuns[0],
    summary: { steps: 3, passedSteps: 3, avgFps: 58, minFps: 50, maxP95Ms: 16.8, maxFrameMs: 80, transferKB: 1800, totalErrors: 0 },
    network: { totalRequests: 12, failedRequests: 0, totalTransferKB: 1800, largestAssets: [], slowestAssets: [] },
    diagnostics: [],
  }], { title: 'After Fix' });
  const cmpGood = compareReports(report, improved);
  assert.equal(cmpGood.verdict, 'IMPROVED');
  assert.ok(cmpGood.improvements.length >= 3);
  assert.equal(cmpGood.regressions.length, 0);
  assert.ok(renderCompareMarkdown(cmpGood).includes('## Improvements'));

  const regressed = buildAuditReport([{
    ...baseRuns[0],
    passed: false,
    summary: { steps: 3, passedSteps: 2, avgFps: 28, minFps: 15, maxP95Ms: 55, maxFrameMs: 1300, transferKB: 5600, totalErrors: 1 },
  }], { title: 'Bad Change' });
  const cmpBad = compareReports(report, regressed);
  assert.equal(cmpBad.verdict, 'REGRESSED');
  assert.ok(cmpBad.regressions.length >= 3);
});

test('MCP handler supports initialize, tools/list, and safe errors', async () => {
  const mcp = createMcpHandler();
  const init = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.serverInfo.name, 'athena-game-qa');

  const list = await mcp.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = list.result.tools.map((t) => t.name);
  assert.ok(names.includes('game_launch'));
  assert.ok(names.includes('game_observe'));
  assert.ok(names.includes('game_act'));
  assert.ok(names.includes('game_playtest'));
  assert.ok(names.includes('game_audit'));
  assert.ok(names.includes('game_report'));
  assert.ok(names.includes('game_compare'));
  assert.equal(names.length, 11);

  const bad = await mcp.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'game_observe', arguments: {} } });
  assert.equal(bad.result.isError, true);

  const unknown = await mcp.handleMessage({ jsonrpc: '2.0', id: 4, method: 'no/such/method' });
  assert.equal(unknown.error.code, -32601);
});

test('live headless Chrome plays an in-memory HTML5 canvas game end-to-end', async () => {
  const tmpGame = fs.mkdtempSync(path.join(os.tmpdir(), 'athena-game-test-'));
  const tmpRuns = fs.mkdtempSync(path.join(os.tmpdir(), 'athena-runs-test-'));
  fs.writeFileSync(path.join(tmpGame, 'index.html'), `<!doctype html>
    <html><body style="margin:0;background:#101624;color:#fff;font-family:sans-serif">
    <div id="hud">SCORE: <span id="score">0</span></div>
    <button id="start" style="position:fixed;top:40px;left:20px;padding:12px 24px">PLAY</button>
    <canvas id="c" width="320" height="200" style="display:block;margin-top:90px"></canvas>
    <script>
      const ctx = document.getElementById('c').getContext('2d');
      let started = false, x = 40, score = 0;
      document.getElementById('start').onclick = () => { started = true; document.getElementById('start').remove(); };
      window.addEventListener('keydown', (e) => {
        if (!started) return;
        if (e.code === 'KeyD') { x += 40; score += 10; document.getElementById('score').textContent = score; }
      });
      window.__ATHENA_STATE__ = () => ({ started, x, score });
      function draw() {
        ctx.fillStyle = '#0f203a'; ctx.fillRect(0, 0, 320, 200);
        ctx.fillStyle = started ? '#ffb248' : '#38e0ff'; ctx.fillRect(x, 80, 48, 48);
        requestAnimationFrame(draw);
      }
      draw();
    </script></body></html>`);

  try {
    const { report, runDir } = await runScenario({
      name: 'In-Memory Canvas Smoke',
      mode: 'pro',
      profile: 'desktop',
      waitMs: 500,
      steps: [
        {
          name: 'Start game',
          actions: [{ type: 'click_selector', selector: '#start', afterMs: 200 }],
          assert: [{ type: 'canvas_present' }, { type: 'state_eq', path: 'started', value: true }, { type: 'no_errors' }],
        },
        {
          name: 'Move right with D',
          actions: [{ type: 'tap_key', key: 'KeyD', ms: 80, afterMs: 200 }],
          assert: [{ type: 'canvas_changed' }, { type: 'state_gt', path: 'score', value: 0 }, { type: 'no_errors' }],
        },
      ],
    }, { dirOverride: tmpGame, runsDir: tmpRuns });

    assert.equal(report.passed, true, JSON.stringify(report.steps, null, 2));
    assert.ok(report.network && report.network.totalRequests > 0);
    assert.ok(report.network.totalTransferBytes > 0);
    assert.ok(Array.isArray(report.diagnostics));
    assert.ok(fs.existsSync(path.join(runDir, 'run.json')));
    assert.ok(fs.existsSync(path.join(runDir, 'step_00.png')));
    assert.ok(fs.existsSync(path.join(runDir, 'step_01.png')));
  } finally {
    fs.rmSync(tmpGame, { recursive: true, force: true });
    fs.rmSync(tmpRuns, { recursive: true, force: true });
  }
});

test('v0.4.0 supports android-bar, WxH@DPR:touch custom syntax, and wait_for_selector action', async () => {
  const { resolveProfile } = await import('../src/profiles.mjs');
  const ab = resolveProfile('android-bar');
  assert.equal(ab.width, 800);
  assert.equal(ab.height, 330);
  assert.equal(ab.deviceScaleFactor, 2.625);
  assert.equal(ab.touch, true);

  const custom = resolveProfile('800x330@2.625:touch:cpu2');
  assert.equal(custom.width, 800);
  assert.equal(custom.height, 330);
  assert.equal(custom.deviceScaleFactor, 2.625);
  assert.equal(custom.touch, true);
  assert.equal(custom.mobile, true);
  assert.equal(custom.cpuThrottle, 2);

  const tmpGame = fs.mkdtempSync(path.join(os.tmpdir(), 'athena-wait-game-'));
  const tmpRuns = fs.mkdtempSync(path.join(os.tmpdir(), 'athena-wait-runs-'));
  fs.writeFileSync(path.join(tmpGame, 'index.html'), `<!doctype html><html><body>
    <canvas width="320" height="200"></canvas>
    <script>setTimeout(() => { const b = document.createElement('button'); b.id = 'lateBtn'; b.textContent = 'Ready'; document.body.appendChild(b); }, 450);</script>
  </body></html>`);
  try {
    const { report } = await runScenario({
      name: 'Wait For Selector Test',
      profile: 'desktop',
      waitMs: 100,
      steps: [{
        name: 'Wait and click late button',
        actions: [
          { type: 'wait_for_selector', selector: '#lateBtn', timeoutMs: 3000 },
          { type: 'click_selector', selector: '#lateBtn', afterMs: 100 },
        ],
        assert: [{ type: 'no_errors' }],
      }],
    }, { dirOverride: tmpGame, runsDir: tmpRuns });
    assert.equal(report.passed, true, JSON.stringify(report.steps, null, 2));
  } finally {
    fs.rmSync(tmpGame, { recursive: true, force: true });
    fs.rmSync(tmpRuns, { recursive: true, force: true });
  }
});
