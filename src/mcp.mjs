// Pure stdio JSON-RPC 2.0 MCP Server for ATHENA Game QA & Playtesting.
// Zero external dependencies. Never writes logs to stdout (strictly stderr!).

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { GameSession, evaluateAssertions } from './session.mjs';
import { runScenario } from './runner.mjs';
import { PROFILES } from './profiles.mjs';
import { analyzeRun } from './diagnostics.mjs';
import { buildAuditReport, compareReports, loadRuns, renderAuditMarkdown, renderCompareMarkdown, resolveReportInput, writeAuditReport } from './report.mjs';

const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'game_launch',
    description: 'Launch a web/WebGL2/Wasm game in headless Chrome with an optional hardware profile (desktop, mobile, potato).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Live HTTP URL of the game.' },
        dir: { type: 'string', description: 'Local folder to serve statically over HTTP (alternative to url).' },
        query: { type: 'string', description: 'Optional query string, e.g. "?preset=potato".' },
        profile: { type: 'string', enum: Object.keys(PROFILES), default: 'desktop' },
        size: { type: 'string', description: 'Optional viewport override in WxH format (e.g. "640x360").' },
        waitMs: { type: 'number', default: 1200 },
        waitForRendered: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'game_observe',
    description: 'Capture a live game screenshot (returned natively as an image) plus FPS, frame time, HUD text, console errors, and optional __ATHENA_STATE__().',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Optional sessionId; defaults to the active session.' },
        includeScreenshot: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'game_act',
    description: 'Execute real player input on the running game (hold_key, tap_key, click, click_selector, touch_tap, drag, wait, reset_metrics, eval) and return the resulting frame + telemetry.',
    inputSchema: {
      type: 'object',
      required: ['actions'],
      properties: {
        sessionId: { type: 'string' },
        actions: {
          type: 'array',
          items: {
            type: 'object',
            required: ['type'],
            properties: {
              type: { type: 'string', enum: ['wait', 'tap_key', 'hold_key', 'click', 'click_selector', 'touch_tap', 'drag', 'reset_metrics', 'eval'] },
              key: { type: 'string' },
              ms: { type: 'number' },
              x: { type: 'number' },
              y: { type: 'number' },
              fromX: { type: 'number' },
              fromY: { type: 'number' },
              toX: { type: 'number' },
              toY: { type: 'number' },
              steps: { type: 'number' },
              selector: { type: 'string' },
              code: { type: 'string' },
              afterMs: { type: 'number' },
            },
          },
        },
        captureScreenshot: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'game_assert',
    description: 'Evaluate structured game assertions (no_errors, canvas_present, non_blank, canvas_changed, fps_min, p95_max, hud_contains, hud_not_contains, state_eq, state_lt, state_gt) against the latest observation.',
    inputSchema: {
      type: 'object',
      required: ['assertions'],
      properties: {
        sessionId: { type: 'string' },
        assertions: { type: 'array', items: { type: 'object' } },
      },
    },
  },
  {
    name: 'game_playtest',
    description: 'Run a full multi-step flash or pro playtest scenario, record step screenshots and FPS telemetry to runs/<id>/run.json, and return PASS/FAIL summary.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioPath: { type: 'string', description: 'Path to a scenario JSON file.' },
        scenario: { type: 'object', description: 'Inline scenario object (alternative to scenarioPath).' },
        dir: { type: 'string', description: 'Optional directory override.' },
        url: { type: 'string', description: 'Optional URL override.' },
        profile: { type: 'string', enum: Object.keys(PROFILES), description: 'Optional profile override.' },
        size: { type: 'string', description: 'Optional viewport override (e.g. "640x360").' },
        runsDir: { type: 'string', default: 'runs' },
      },
    },
  },
  {
    name: 'game_profile',
    description: 'List available hardware profiles or run a 2-second FPS/frame-time benchmark on the active session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        sampleMs: { type: 'number', default: 2000 },
      },
    },
  },
  {
    name: 'game_replay_info',
    description: 'List recorded playtest runs in a runs directory and return their PASS/FAIL + FPS summaries.',
    inputSchema: {
      type: 'object',
      properties: {
        runsDir: { type: 'string', default: 'runs' },
      },
    },
  },
  {
    name: 'game_audit',
    description: 'Run a multi-screen audit matrix (default: desktop + potato), write agent-ready report.json and report.md with prioritized fix suggestions, and return native key screenshots plus the full report.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioPath: { type: 'string', description: 'Path to a scenario JSON file.' },
        scenario: { type: 'object', description: 'Inline scenario object (alternative to scenarioPath).' },
        dir: { type: 'string' },
        url: { type: 'string' },
        profiles: { type: 'array', items: { type: 'string', enum: Object.keys(PROFILES) }, default: ['desktop', 'potato'] },
        runsDir: { type: 'string', default: 'runs' },
        outDir: { type: 'string', description: 'Optional output directory for report.json + report.md (defaults to runsDir).' },
        title: { type: 'string' },
        includeScreenshots: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'game_report',
    description: 'Build and write agent-ready report.json and report.md from an existing runs directory, optionally returning key screenshots.',
    inputSchema: {
      type: 'object',
      properties: {
        runsDir: { type: 'string', default: 'runs' },
        outDir: { type: 'string' },
        title: { type: 'string' },
        includeScreenshots: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'game_compare',
    description: 'Compare baseline vs candidate audit reports (or runs directories) and return structured Before -> After deltas, improvements, and regressions.',
    inputSchema: {
      type: 'object',
      required: ['baseline', 'candidate'],
      properties: {
        baseline: { type: 'string', description: 'Path to baseline report.json or runs directory.' },
        candidate: { type: 'string', description: 'Path to candidate report.json or runs directory.' },
      },
    },
  },
  {
    name: 'game_close',
    description: 'Close a game session (or all active sessions) and clean up temporary Chrome profiles.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
      },
    },
  },
];

export function createMcpHandler() {
  const sessions = new Map();
  let activeId = null;
  let seq = 1;

  function pickSession(id) {
    const key = id || activeId;
    const s = key ? sessions.get(key) : null;
    if (!s) throw new Error('No active game session. Call game_launch first.');
    return { id: key, session: s };
  }

  async function callTool(name, args = {}) {
    if (name === 'game_launch') {
      const id = `s${seq++}`;
      const session = await GameSession.launch({
        url: args.url || null,
        dir: args.dir || null,
        query: args.query || '',
        profileName: args.profile || 'desktop',
        profileOverrides: args.size ? { size: args.size } : {},
        waitMs: args.waitMs ?? 1200,
        waitForRendered: Boolean(args.waitForRendered),
      });
      sessions.set(id, session);
      activeId = id;
      const { obs, pngBase64 } = await session.observe({ captureScreenshot: true });
      return {
        content: [
          { type: 'image', data: pngBase64, mimeType: 'image/png' },
          { type: 'text', text: JSON.stringify({ sessionId: id, profile: session.profile, obs }, null, 2) },
        ],
      };
    }

    if (name === 'game_observe') {
      const { id, session } = pickSession(args.sessionId);
      const { obs, pngBase64 } = await session.observe({ captureScreenshot: args.includeScreenshot !== false });
      const content = [];
      if (pngBase64) content.push({ type: 'image', data: pngBase64, mimeType: 'image/png' });
      content.push({ type: 'text', text: JSON.stringify({ sessionId: id, obs }, null, 2) });
      return { content };
    }

    if (name === 'game_act') {
      const { id, session } = pickSession(args.sessionId);
      const prevObs = session.lastObs;
      for (const act of args.actions || []) {
        await session.act(act);
      }
      const { obs, pngBase64 } = await session.observe({ captureScreenshot: args.captureScreenshot !== false });
      const content = [];
      if (pngBase64) content.push({ type: 'image', data: pngBase64, mimeType: 'image/png' });
      content.push({
        type: 'text',
        text: JSON.stringify({
          sessionId: id,
          frameChanged: prevObs ? obs.frameHash !== prevObs.frameHash : null,
          obs,
        }, null, 2),
      });
      return { content };
    }

    if (name === 'game_assert') {
      const { session } = pickSession(args.sessionId);
      const obs = session.lastObs || (await session.observe({ captureScreenshot: true })).obs;
      const checks = evaluateAssertions(args.assertions || [], obs, null);
      const passed = checks.every((c) => c.passed);
      return {
        content: [{ type: 'text', text: JSON.stringify({ passed, checks }, null, 2) }],
      };
    }

    if (name === 'game_playtest') {
      let scenario = args.scenario;
      if (!scenario && args.scenarioPath) {
        scenario = JSON.parse(fs.readFileSync(path.resolve(args.scenarioPath), 'utf8'));
      }
      if (!scenario) throw new Error('game_playtest requires scenarioPath or scenario.');
      const { report, runDir } = await runScenario(scenario, {
        dirOverride: args.dir || null,
        urlOverride: args.url || null,
        profileOverride: args.profile || null,
        sizeOverride: args.size || null,
        runsDir: args.runsDir || 'runs',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify({ runDir, report }, null, 2) }],
      };
    }

    if (name === 'game_profile') {
      if (!args.sessionId && !activeId) {
        return { content: [{ type: 'text', text: JSON.stringify({ profiles: PROFILES }, null, 2) }] };
      }
      const { session } = pickSession(args.sessionId);
      await session.act({ type: 'reset_metrics' });
      await session.act({ type: 'wait', ms: Number(args.sampleMs ?? 2000) });
      const { obs } = await session.observe({ captureScreenshot: false });
      const network = await session.getNetworkReport();
      const diagnostics = analyzeRun({
        summary: { minFps: obs.fps, maxP95Ms: obs.p95FrameMs, totalErrors: obs.errorCount },
        steps: [{ index: 0, name: 'live-sample', telemetry: obs }],
        profile: session.profile,
        network,
      });
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            profile: session.profile,
            fps: obs.fps,
            avgFrameMs: obs.avgFrameMs,
            p95FrameMs: obs.p95FrameMs,
            maxFrameMs: obs.maxFrameMs,
            droppedFrames: obs.droppedFrames,
            heapMB: obs.heapMB,
            errorCount: obs.errorCount,
            network,
            diagnostics,
          }, null, 2),
        }],
      };
    }

    if (name === 'game_replay_info') {
      const runsDir = path.resolve(args.runsDir || 'runs');
      const items = [];
      if (fs.existsSync(runsDir)) {
        for (const entry of fs.readdirSync(runsDir).sort().reverse()) {
          const rf = path.join(runsDir, entry, 'run.json');
          if (!fs.existsSync(rf)) continue;
          const r = JSON.parse(fs.readFileSync(rf, 'utf8'));
          items.push({ id: r.id, name: r.name, profile: r.profile?.name, mode: r.mode, passed: r.passed, summary: r.summary });
        }
      }
      return { content: [{ type: 'text', text: JSON.stringify({ runsDir, runs: items }, null, 2) }] };
    }

    if (name === 'game_audit') {
      let scenario = args.scenario;
      if (!scenario && args.scenarioPath) {
        scenario = JSON.parse(fs.readFileSync(path.resolve(args.scenarioPath), 'utf8'));
      }
      if (!scenario) throw new Error('game_audit requires scenarioPath or scenario.');
      const profiles = Array.isArray(args.profiles) && args.profiles.length ? args.profiles : ['desktop', 'potato'];
      const runsDir = args.runsDir || 'runs';
      const outDir = args.outDir || runsDir;
      const collected = [];
      for (const prof of profiles) {
        const { report, runDir } = await runScenario(scenario, {
          dirOverride: args.dir || null,
          urlOverride: args.url || null,
          profileOverride: prof,
          runsDir,
        });
        collected.push({ ...report, _dir: runDir, _folder: path.basename(runDir) });
      }
      const audit = buildAuditReport(collected, { title: args.title || `${scenario.name || 'Game'} — Audit Report` });
      const { jsonPath, mdPath } = writeAuditReport(audit, outDir);
      const markdown = renderAuditMarkdown(audit);
      const content = [];
      if (args.includeScreenshots !== false) {
        for (const r of collected.slice(0, 4)) {
          const steps = (r.steps || []).filter((s) => s.screenshot);
          const pick = steps.find((s) => !s.passed) || steps[steps.length - 1];
          if (!pick) continue;
          const imgPath = path.join(r._dir, pick.screenshot);
          if (fs.existsSync(imgPath)) {
            content.push({ type: 'image', data: fs.readFileSync(imgPath).toString('base64'), mimeType: 'image/png' });
          }
        }
      }
      content.push({ type: 'text', text: JSON.stringify({ jsonPath, mdPath, report: audit, markdown }, null, 2) });
      return { content };
    }

    if (name === 'game_report') {
      const runsDir = args.runsDir || 'runs';
      const outDir = args.outDir || runsDir;
      const runs = loadRuns(runsDir);
      if (!runs.length) throw new Error(`No recorded runs found in ${path.resolve(runsDir)}`);
      const audit = buildAuditReport(runs, { title: args.title || 'ATHENA Game Audit Report' });
      const { jsonPath, mdPath } = writeAuditReport(audit, outDir);
      const markdown = renderAuditMarkdown(audit);
      const content = [];
      if (args.includeScreenshots) {
        for (const r of runs.slice(0, 4)) {
          const steps = (r.steps || []).filter((s) => s.screenshot);
          const pick = steps.find((s) => !s.passed) || steps[steps.length - 1];
          if (!pick) continue;
          const imgPath = path.join(r._dir, pick.screenshot);
          if (fs.existsSync(imgPath)) {
            content.push({ type: 'image', data: fs.readFileSync(imgPath).toString('base64'), mimeType: 'image/png' });
          }
        }
      }
      content.push({ type: 'text', text: JSON.stringify({ jsonPath, mdPath, report: audit, markdown }, null, 2) });
      return { content };
    }

    if (name === 'game_compare') {
      const base = resolveReportInput(args.baseline);
      const cand = resolveReportInput(args.candidate);
      const comparison = compareReports(base, cand);
      const markdown = renderCompareMarkdown(comparison);
      return { content: [{ type: 'text', text: JSON.stringify({ comparison, markdown }, null, 2) }] };
    }

    if (name === 'game_close') {
      if (args.sessionId) {
        const s = sessions.get(args.sessionId);
        if (s) { await s.close(); sessions.delete(args.sessionId); }
        if (activeId === args.sessionId) activeId = [...sessions.keys()].pop() || null;
        return { content: [{ type: 'text', text: JSON.stringify({ closed: args.sessionId }) }] };
      }
      for (const [, s] of sessions) await s.close();
      sessions.clear();
      activeId = null;
      return { content: [{ type: 'text', text: JSON.stringify({ closed: 'all' }) }] };
    }

    throw new Error(`Unknown tool: ${name}`);
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const { id, method, params } = msg;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'athena-game-qa', version: '0.3.0' },
        },
      };
    }
    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    }
    if (method === 'tools/call') {
      try {
        const result = await callTool(params?.name, params?.arguments || {});
        return { jsonrpc: '2.0', id, result };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `Error: ${err.message || err}` }],
          },
        };
      }
    }
    if (id !== undefined) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    }
    return null;
  }

  return { handleMessage, tools: TOOLS, closeAll: () => callTool('game_close', {}) };
}

export function startMcpStdio() {
  const handler = createMcpHandler();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch (err) {
      process.stderr.write(`[athena-mcp] Invalid JSON: ${err.message}\n`);
      return;
    }
    const resp = await handler.handleMessage(msg);
    if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
  });

  rl.on('close', async () => {
    await handler.closeAll();
    process.exit(0);
  });
}
