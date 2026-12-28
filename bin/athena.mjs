#!/usr/bin/env node
// ATHENA CLI: `athena mcp`, `athena run <scenario.json>`, `athena console [runs_dir]`, `athena check`.

import fs from 'node:fs';
import path from 'node:path';
import { findChromeBinary } from '../src/cdp.mjs';
import { startConsoleServer } from '../src/console_server.mjs';
import { startMcpStdio } from '../src/mcp.mjs';
import { runScenario } from '../src/runner.mjs';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';

function flagVal(name, fallback = null) {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return fallback;
}

if (cmd === 'mcp') {
  startMcpStdio();
} else if (cmd === 'check') {
  const chrome = findChromeBinary();
  const nodeOk = Number(process.versions.node.split('.')[0]) >= 22;
  console.log(`ATHENA v0.1.0 environment check`);
  console.log(`  Node.js   : v${process.versions.node} (${nodeOk ? 'OK — native WebSocket available' : 'NEED >= 22'})`);
  console.log(`  Chrome    : ${chrome || 'NOT FOUND (set ATHENA_CHROME)'}`);
  if (!chrome || !nodeOk) process.exit(1);
} else if (cmd === 'run') {
  const scenarioPath = args[1];
  if (!scenarioPath) {
    console.error('usage: athena run <scenario.json> [--dir <path>] [--url <url>] [--runs <dir>]');
    process.exit(1);
  }
  const scenario = JSON.parse(fs.readFileSync(path.resolve(scenarioPath), 'utf8'));
  const dirOverride = flagVal('--dir');
  const urlOverride = flagVal('--url');
  const runsDir = flagVal('--runs', 'runs');
  const { report, runDir } = await runScenario(scenario, { dirOverride, urlOverride, runsDir });

  console.log(`[ATHENA] ${report.passed ? 'PASS' : 'FAIL'} — ${report.name} (${report.profile.name}, ${report.mode})`);
  console.log(`  Steps   : ${report.summary.passedSteps}/${report.summary.steps} passed`);
  console.log(`  Perf    : avg ${report.summary.avgFps} FPS | min ${report.summary.minFps} FPS | max p95 ${report.summary.maxP95Ms} ms`);
  console.log(`  Errors  : ${report.summary.totalErrors}`);
  if (report.fatalError) console.log(`  Fatal   : ${report.fatalError}`);
  for (const s of report.steps) {
    console.log(`  ${s.passed ? '✓' : '✗'} [${s.index + 1}] ${s.name} — ${s.telemetry.fps} FPS (${s.action})`);
    for (const c of s.checks) {
      if (!c.passed) console.log(`      FAIL ${c.label}: ${c.detail}`);
    }
  }
  console.log(`  Replay  : ${runDir}`);
  process.exit(report.passed ? 0 : 1);
} else if (cmd === 'console') {
  const runsDir = args[1] && !args[1].startsWith('--') ? args[1] : 'runs';
  const port = Number(flagVal('--port', '4321'));
  const srv = await startConsoleServer({ runsDir, port });
  console.log(`[ATHENA] Replay Console running at ${srv.url} (serving ${path.resolve(runsDir)})`);
} else {
  console.log(`ATHENA v0.1.0 — Autonomous Game Playtester & MCP Server

Usage:
  athena mcp                                  Start stdio MCP server (for Antigravity / Claude Code / Codex)
  athena run <scenario.json> [--dir <path>]   Run a flash/pro playtest & record replay frames
  athena console [runs_dir] [--port 4321]     Open Web Replay Console
  athena check                                Verify Node >= 22 & Chrome/Chromium availability`);
}
