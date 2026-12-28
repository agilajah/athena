#!/usr/bin/env node
// ATHENA CLI: `athena mcp`, `athena run <scenario.json>`, `athena console [runs_dir]`, `athena check`.

import fs from 'node:fs';
import path from 'node:path';
import { findChromeBinary } from '../src/cdp.mjs';
import { startConsoleServer } from '../src/console_server.mjs';
import { startMcpStdio } from '../src/mcp.mjs';
import { listProfiles } from '../src/profiles.mjs';
import { buildAuditReport, compareReports, loadRuns, renderCompareMarkdown, resolveReportInput, writeAuditReport } from '../src/report.mjs';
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
} else if (cmd === 'profiles') {
  console.log(`ATHENA v0.3.0 — built-in screen & hardware profiles\n`);
  console.log('  NAME               SIZE       DPR  CPU  NET   TYPE');
  console.log('  ' + '-'.repeat(62));
  for (const p of listProfiles()) {
    const size = `${p.width}×${p.height}`.padEnd(10);
    const net = p.network?.latency ? `${p.network.latency}ms` : '-';
    console.log(`  ${p.name.padEnd(18)} ${size} ${String(p.deviceScaleFactor + '×').padEnd(4)} ${String(p.cpuThrottle + '×').padEnd(4)} ${net.padEnd(5)} ${p.formFactor}/${p.orientation}`);
  }
  console.log('\n  Custom size: pass --size 640x360 to `athena run`.');
} else if (cmd === 'check') {
  const chrome = findChromeBinary();
  const nodeOk = Number(process.versions.node.split('.')[0]) >= 22;
  console.log(`ATHENA v0.3.0 environment check`);
  console.log(`  Node.js   : v${process.versions.node} (${nodeOk ? 'OK — native WebSocket available' : 'NEED >= 22'})`);
  console.log(`  Chrome    : ${chrome || 'NOT FOUND (set ATHENA_CHROME)'}`);
  if (!chrome || !nodeOk) process.exit(1);
} else if (cmd === 'run') {
  const scenarioPath = args[1];
  if (!scenarioPath) {
    console.error('usage: athena run <scenario.json> [--dir <path>] [--url <url>] [--profile <name>] [--size <WxH>] [--runs <dir>]');
    process.exit(1);
  }
  const scenario = JSON.parse(fs.readFileSync(path.resolve(scenarioPath), 'utf8'));
  const dirOverride = flagVal('--dir');
  const urlOverride = flagVal('--url');
  const profileOverride = flagVal('--profile');
  const sizeOverride = flagVal('--size');
  const runsDir = flagVal('--runs', 'runs');
  const { report, runDir } = await runScenario(scenario, { dirOverride, urlOverride, profileOverride, sizeOverride, runsDir });

  console.log(`[ATHENA] ${report.passed ? 'PASS' : 'FAIL'} — ${report.name} (${report.profile.name} ${report.profile.width}×${report.profile.height}, ${report.mode})`);
  console.log(`  Steps    : ${report.summary.passedSteps}/${report.summary.steps} passed`);
  console.log(`  Perf     : avg ${report.summary.avgFps} FPS | min ${report.summary.minFps} FPS | max p95 ${report.summary.maxP95Ms} ms | max spike ${Math.round(report.summary.maxFrameMs || 0)} ms`);
  if (report.network) {
    const netSize = report.network.totalTransferKB >= 1024 ? `${report.network.totalTransferMB} MB` : `${report.network.totalTransferKB} KB`;
    console.log(`  Transfer : ${netSize} (${report.network.totalRequests} req, ${report.network.failedRequests} failed)`);
  }
  console.log(`  Errors   : ${report.summary.totalErrors}`);
  if (report.fatalError) console.log(`  Fatal    : ${report.fatalError}`);
  for (const s of report.steps) {
    console.log(`  ${s.passed ? '✓' : '✗'} [${s.index + 1}] ${s.name} — ${s.telemetry.fps} FPS (${s.action})`);
    for (const c of s.checks) {
      if (!c.passed) console.log(`      FAIL ${c.label}: ${c.detail}`);
    }
  }
  if (report.diagnostics?.length) {
    console.log(`  Insights :`);
    for (const d of report.diagnostics.slice(0, 4)) {
      const tag = d.severity === 'critical' ? 'CRIT' : d.severity === 'warn' ? 'WARN' : 'INFO';
      console.log(`    [${tag}] ${d.title}`);
    }
  }
  console.log(`  Replay   : ${runDir}`);
  process.exit(report.passed ? 0 : 1);
} else if (cmd === 'audit') {
  const scenarioPath = args[1];
  if (!scenarioPath) {
    console.error('usage: athena audit <scenario.json> [--dir <path>] [--url <url>] [--profiles desktop,potato] [--runs <dir>] [--out <dir>] [--title <name>]');
    process.exit(1);
  }
  const scenario = JSON.parse(fs.readFileSync(path.resolve(scenarioPath), 'utf8'));
  const dirOverride = flagVal('--dir');
  const urlOverride = flagVal('--url');
  const profiles = flagVal('--profiles', 'desktop,potato').split(',').map((s) => s.trim()).filter(Boolean);
  const runsDir = flagVal('--runs', 'runs');
  const outDir = flagVal('--out', runsDir);
  const title = flagVal('--title', `${scenario.name || 'Game'} — Audit Report`);

  const collected = [];
  for (const prof of profiles) {
    const { report, runDir } = await runScenario(scenario, { dirOverride, urlOverride, profileOverride: prof, runsDir });
    collected.push({ ...report, _dir: runDir, _folder: path.basename(runDir) });
    console.log(`[ATHENA] ${report.passed ? 'PASS' : 'FAIL'} ${prof} (${report.profile.width}×${report.profile.height}) — avg ${report.summary.avgFps} FPS | max freeze ${Math.round(report.summary.maxFrameMs || 0)} ms | ${report.summary.transferKB || 0} KB`);
  }
  const audit = buildAuditReport(collected, { title });
  const { jsonPath, mdPath } = writeAuditReport(audit, outDir);
  console.log(`\n[ATHENA AUDIT] Verdict: ${audit.verdict} (${audit.summary.passedRuns}/${audit.summary.runCount} passed, ${audit.issues.length} insight(s))`);
  for (const iss of audit.issues.slice(0, 5)) {
    const tag = iss.severity === 'critical' ? 'CRIT' : iss.severity === 'warn' ? 'WARN' : 'INFO';
    console.log(`  [${tag}] ${iss.title} — ${iss.suggestedFix}`);
  }
  console.log(`  Report JSON : ${jsonPath}`);
  console.log(`  Report MD   : ${mdPath}`);
  process.exit(audit.summary.failedRuns > 0 ? 1 : 0);
} else if (cmd === 'report') {
  const runsDir = args[1] && !args[1].startsWith('--') ? args[1] : 'runs';
  const outDir = flagVal('--out', runsDir);
  const title = flagVal('--title', 'ATHENA Game Audit Report');
  const runs = loadRuns(runsDir);
  if (!runs.length) {
    console.error(`No recorded runs found in ${path.resolve(runsDir)}`);
    process.exit(1);
  }
  const audit = buildAuditReport(runs, { title });
  const { jsonPath, mdPath } = writeAuditReport(audit, outDir);
  console.log(`[ATHENA REPORT] Verdict: ${audit.verdict} (${audit.summary.passedRuns}/${audit.summary.runCount} passed, ${audit.issues.length} insight(s))`);
  console.log(`  Report JSON : ${jsonPath}`);
  console.log(`  Report MD   : ${mdPath}`);
} else if (cmd === 'compare') {
  const basePath = args[1];
  const candPath = args[2];
  if (!basePath || !candPath) {
    console.error('usage: athena compare <baseline_dir_or_report.json> <candidate_dir_or_report.json> [--out <file.md>]');
    process.exit(1);
  }
  const base = resolveReportInput(basePath);
  const cand = resolveReportInput(candPath);
  const cmp = compareReports(base, cand);
  const md = renderCompareMarkdown(cmp);
  const outFile = flagVal('--out');
  if (outFile) fs.writeFileSync(path.resolve(outFile), md);
  console.log(md);
  if (cmp.verdict === 'REGRESSED') process.exit(1);
} else if (cmd === 'console') {
  const runsDir = args[1] && !args[1].startsWith('--') ? args[1] : 'runs';
  const port = Number(flagVal('--port', '4321'));
  const srv = await startConsoleServer({ runsDir, port });
  console.log(`[ATHENA] Replay Console running at ${srv.url} (serving ${path.resolve(runsDir)})`);
} else {
  console.log(`ATHENA v0.3.0 — Autonomous Game Playtester & Agent QA Engine

Usage:
  athena mcp                                    Start stdio MCP server (11 tools for coding agents)
  athena audit <scenario.json> [flags]          Run multi-screen audit & write report.json + report.md
  athena report [runs_dir] [--out <dir>]        Generate agent-ready report.json + report.md from runs
  athena compare <base> <cand> [--out file.md]  Compare before/after runs or reports for regressions
  athena run <scenario.json> [flags]            Run a single playtest (--dir, --url, --profile, --size WxH)
  athena profiles                               List built-in screen & hardware emulation profiles
  athena console [runs_dir] [--port 4321]       Open Web Replay Workbench
  athena check                                  Verify Node >= 22 & Chrome/Chromium availability`);
}
