// Agent-ready Audit Report generator & Before/After regression comparator.
// Zero dependencies. Works identically from CLI (`athena audit/report/compare`) and MCP.

import fs from 'node:fs';
import path from 'node:path';

const SEV_ORDER = { critical: 0, warn: 1, info: 2 };
const fmtKB = (kb) => (kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${Math.round(kb)} KB`);
const round1 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(1)) : 0);
const round2 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(2)) : 0);

function suggestedFixFor(diag) {
  if (diag.category === 'error') {
    return 'Fix console/page/WebGL runtime errors first so telemetry and gameplay state remain trustworthy.';
  }
  if (diag.category === 'freeze') {
    return 'Defer or split synchronous asset decoding, mesh/rig construction, or shader compilation across idle/multiple frames.';
  }
  if (diag.category === 'fps') {
    if (String(diag.title).toLowerCase().includes('p95')) {
      return 'Lower pixel ratio or shadow resolution on mobile/potato tiers, reduce draw calls, and avoid per-frame allocations.';
    }
    return 'Profile the active gameplay loop, cull off-screen objects, and scale particle/foliage counts on low-end tiers.';
  }
  if (diag.category === 'network') {
    if (String(diag.title).toLowerCase().includes('failed')) {
      return 'Fix missing asset paths or server routes causing HTTP >= 400 / network failures.';
    }
    if (String(diag.title).toLowerCase().includes('slow')) {
      return 'Compress or lazy-load the slow asset, and avoid blocking interactive UI on non-essential downloads.';
    }
    return 'Lazy-load secondary audio/models on demand, compress large assets (WebP/OGG/Opus/quantized binaries), and trim initial bundle weight.';
  }
  if (diag.category === 'asset') {
    return 'Split, stream, or re-encode this oversized file so 3G phones can load it without stalling.';
  }
  if (diag.category === 'memory') {
    return 'Dispose unused textures/geometries/audio buffers and pool short-lived objects to prevent GC pauses on low-RAM phones.';
  }
  return 'Investigate the reported metric and re-run `athena compare` after the fix.';
}

export function loadRuns(runsDir) {
  const abs = path.resolve(runsDir);
  if (!fs.existsSync(abs)) return [];
  const runs = [];
  for (const entry of fs.readdirSync(abs).sort().reverse()) {
    const rf = path.join(abs, entry, 'run.json');
    if (!fs.existsSync(rf)) continue;
    try {
      const r = JSON.parse(fs.readFileSync(rf, 'utf8'));
      runs.push({ ...r, _dir: path.join(abs, entry), _folder: entry });
    } catch {}
  }
  return runs;
}

function pickKeyStep(run) {
  const steps = (run.steps || []).filter((s) => s.screenshot);
  if (!steps.length) return null;
  // Prefer the last gameplay step (usually live action/combat), or any failed step first.
  const failed = steps.find((s) => !s.passed);
  return failed || steps[steps.length - 1];
}

export function buildAuditReport(runs = [], { title = 'ATHENA Game Audit Report' } = {}) {
  const list = runs.filter(Boolean);
  const matrix = [];
  const visualEvidence = [];
  const issueMap = new Map();
  const assetMap = new Map();

  let passedRuns = 0;
  let failedRuns = 0;
  let worstAvgFps = Infinity;
  let worstMinFps = Infinity;
  let worstP95Ms = 0;
  let worstFreezeMs = 0;
  let maxTransferKB = 0;
  let totalErrors = 0;
  let totalFailedRequests = 0;

  for (const r of list) {
    const s = r.summary || {};
    const p = r.profile || {};
    const net = r.network || null;
    const profileName = p.name || 'desktop';
    const maxFreeze = round1(
      typeof s.maxFrameMs === 'number'
        ? s.maxFrameMs
        : Math.max(0, ...(r.steps || []).map((st) => st.telemetry?.maxFrameMs || 0)),
    );
    const transferKB = round1(net?.totalTransferKB ?? s.transferKB ?? 0);
    const failedReq = net?.failedRequests ?? s.failedRequests ?? 0;
    const keyStep = pickKeyStep(r);
    const screenshotRel = keyStep && r._folder ? `${r._folder}/${keyStep.screenshot}` : (keyStep?.screenshot || null);
    const screenshotAbs = keyStep && r._dir ? path.join(r._dir, keyStep.screenshot) : null;

    if (r.passed) passedRuns += 1;
    else failedRuns += 1;

    if (typeof s.avgFps === 'number' && s.avgFps > 0) worstAvgFps = Math.min(worstAvgFps, s.avgFps);
    if (typeof s.minFps === 'number' && s.minFps > 0) worstMinFps = Math.min(worstMinFps, s.minFps);
    worstP95Ms = Math.max(worstP95Ms, s.maxP95Ms || 0);
    worstFreezeMs = Math.max(worstFreezeMs, maxFreeze);
    maxTransferKB = Math.max(maxTransferKB, transferKB);
    totalErrors += s.totalErrors || 0;
    totalFailedRequests += failedReq;

    matrix.push({
      id: r.id,
      name: r.name,
      profile: profileName,
      label: p.label || profileName,
      viewport: p.width && p.height ? `${p.width}×${p.height}` : '--',
      orientation: p.orientation || 'landscape',
      cpuThrottle: p.cpuThrottle || 1,
      networkLatencyMs: p.network?.latency || 0,
      passed: Boolean(r.passed),
      stepsPassed: s.passedSteps ?? 0,
      stepsTotal: s.steps ?? (r.steps?.length || 0),
      avgFps: round1(s.avgFps || 0),
      minFps: round1(s.minFps || 0),
      insufficientFpsSamples: Boolean(s.insufficientFpsSamples),
      maxP95Ms: round2(s.maxP95Ms || 0),
      maxFreezeMs: maxFreeze,
      transferKB,
      requests: net?.totalRequests ?? 0,
      failedRequests: failedReq,
      totalErrors: s.totalErrors || 0,
      durationMs: r.durationMs || 0,
      screenshot: screenshotRel,
    });

    if (keyStep && screenshotRel) {
      visualEvidence.push({
        profile: profileName,
        viewport: p.width && p.height ? `${p.width}×${p.height}` : '--',
        stepName: keyStep.name,
        passed: Boolean(keyStep.passed),
        fps: keyStep.telemetry?.fps ?? 0,
        screenshot: screenshotRel,
        absPath: screenshotAbs,
      });
    }

    // Deduplicate diagnostics across profiles by category + normalized base title (strip parenthesized metrics).
    for (const d of r.diagnostics || []) {
      const baseKey = `${d.category}:${String(d.title || '').replace(/\([^)]*\)/g, '').trim().toLowerCase()}`;
      const existing = issueMap.get(baseKey);
      if (!existing) {
        issueMap.set(baseKey, {
          severity: d.severity || 'info',
          category: d.category || 'other',
          title: d.title,
          detail: d.detail,
          metric: d.metric || '',
          affectedProfiles: [profileName],
          suggestedFix: suggestedFixFor(d),
        });
      } else {
        if ((SEV_ORDER[d.severity] ?? 9) < (SEV_ORDER[existing.severity] ?? 9)) {
          existing.severity = d.severity;
          existing.title = d.title;
          existing.detail = d.detail;
          existing.metric = d.metric || existing.metric;
        }
        if (!existing.affectedProfiles.includes(profileName)) {
          existing.affectedProfiles.push(profileName);
        }
      }
    }

    // Track heaviest/slowest unique assets across runs.
    for (const a of [...(net?.largestAssets || []), ...(net?.slowestAssets || [])]) {
      const k = a.urlPath;
      const cur = assetMap.get(k);
      if (!cur) {
        assetMap.set(k, {
          urlPath: a.urlPath,
          type: a.type || 'other',
          kb: round1(a.kb ?? (a.bytes || 0) / 1024),
          maxDurationMs: Math.round(a.durationMs || 0),
        });
      } else {
        cur.kb = Math.max(cur.kb, round1(a.kb ?? (a.bytes || 0) / 1024));
        cur.maxDurationMs = Math.max(cur.maxDurationMs, Math.round(a.durationMs || 0));
      }
    }
  }

  const issues = [...issueMap.values()].sort((a, b) => (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9));
  const topAssets = [...assetMap.values()].sort((a, b) => (b.kb - a.kb) || (b.maxDurationMs - a.maxDurationMs)).slice(0, 8);
  const criticalIssues = issues.filter((i) => i.severity === 'critical').length;
  const warnIssues = issues.filter((i) => i.severity === 'warn').length;

  const verdict = (failedRuns > 0 || totalErrors > 0 || totalFailedRequests > 0)
    ? 'FAIL'
    : (criticalIssues > 0 || warnIssues > 0)
      ? 'WARN'
      : 'PASS';

  return {
    schema: 'athena.audit.v1',
    generatedAt: new Date().toISOString(),
    title,
    verdict,
    summary: {
      runCount: list.length,
      passedRuns,
      failedRuns,
      worstAvgFps: Number.isFinite(worstAvgFps) ? round1(worstAvgFps) : 0,
      worstMinFps: Number.isFinite(worstMinFps) ? round1(worstMinFps) : 0,
      worstP95Ms: round2(worstP95Ms),
      worstFreezeMs: round1(worstFreezeMs),
      maxTransferKB: round1(maxTransferKB),
      totalErrors,
      totalFailedRequests,
      criticalIssues,
      warnIssues,
    },
    matrix,
    issues,
    topAssets,
    visualEvidence: visualEvidence.map(({ absPath: _omit, ...rest }) => rest),
  };
}

export function renderAuditMarkdown(report) {
  const s = report.summary || {};
  const lines = [
    `# ${report.title || 'ATHENA Game Audit Report'}`,
    '',
    `**Verdict:** \`${report.verdict}\` · **Runs:** ${s.passedRuns}/${s.runCount} passed · **Errors:** ${s.totalErrors} · **Max Freeze:** ${Math.round(s.worstFreezeMs || 0)} ms · **Max Transfer:** ${fmtKB(s.maxTransferKB || 0)}`,
    '',
    `_Generated by ATHENA at ${report.generatedAt} (schema: \`${report.schema}\`)._`,
    '',
    '## Screen & Performance Matrix',
    '',
    '| Profile | Viewport | Avg FPS | Min FPS | Max P95 | Max Freeze | Transfer | Req | Steps | Result |',
    '| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: | :---: |',
  ];

  for (const m of report.matrix || []) {
    const tr = m.transferKB > 0 ? fmtKB(m.transferKB) : '--';
    const cpu = m.cpuThrottle > 1 ? ` (${m.cpuThrottle}× CPU)` : '';
    lines.push(`| **${m.profile}**${cpu} | ${m.viewport} | ${m.avgFps} | ${m.minFps} | ${m.maxP95Ms} ms | ${Math.round(m.maxFreezeMs)} ms | ${tr} | ${m.requests} | ${m.stepsPassed}/${m.stepsTotal} | ${m.passed ? 'PASS' : 'FAIL'} |`);
  }

  lines.push('', '## Prioritized Fix Checklist', '');
  if (!report.issues?.length) {
    lines.push('- [x] **No bottlenecks or runtime errors detected.**');
  } else {
    for (const iss of report.issues) {
      const tag = iss.severity === 'critical' ? 'CRIT' : iss.severity === 'warn' ? 'WARN' : 'INFO';
      const profs = (iss.affectedProfiles || []).join(', ');
      lines.push(`- [ ] **[${tag}] ${iss.title}** (${profs})`);
      lines.push(`  - _Finding:_ ${iss.detail}`);
      lines.push(`  - _Fix:_ ${iss.suggestedFix}`);
    }
  }

  if (report.topAssets?.length) {
    lines.push('', '## Top Assets (Weight & Load Time)', '');
    lines.push('| Asset | Type | Size | Slowest Load |', '| :--- | :--- | ---: | ---: |');
    for (const a of report.topAssets) {
      const name = a.urlPath.split('/').pop() || a.urlPath;
      lines.push(`| \`${name}\` | ${a.type} | ${fmtKB(a.kb)} | ${a.maxDurationMs ? `${a.maxDurationMs} ms` : '--'} |`);
    }
  }

  if (report.visualEvidence?.length) {
    lines.push('', '## Visual Inspection Frames', '');
    for (const v of report.visualEvidence) {
      lines.push(`- **${v.profile}** (\`${v.viewport}\`, ${v.fps} FPS) — ${v.stepName}: \`${v.screenshot}\``);
    }
  }

  return lines.join('\n') + '\n';
}

export function writeAuditReport(report, outDir) {
  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });
  const jsonPath = path.join(absOut, 'report.json');
  const mdPath = path.join(absOut, 'report.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  fs.writeFileSync(mdPath, renderAuditMarkdown(report));
  return { jsonPath, mdPath };
}

export function resolveReportInput(targetPath) {
  const abs = path.resolve(targetPath);
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    const embedded = path.join(abs, 'report.json');
    if (fs.existsSync(embedded)) {
      return JSON.parse(fs.readFileSync(embedded, 'utf8'));
    }
    return buildAuditReport(loadRuns(abs), { title: path.basename(abs) });
  }
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

export function compareReports(baseline, candidate) {
  const bMatrix = baseline?.matrix || [];
  const cMatrix = candidate?.matrix || [];
  const bByProfile = new Map(bMatrix.map((m) => [m.profile, m]));
  const rows = [];
  const improvements = [];
  const regressions = [];

  cMatrix.forEach((curr, idx) => {
    const prev = bByProfile.get(curr.profile) || bMatrix[idx];
    if (!prev) return;

    const dAvgFps = round1(curr.avgFps - prev.avgFps);
    const dMinFps = round1(curr.minFps - prev.minFps);
    const dP95Ms = round2(curr.maxP95Ms - prev.maxP95Ms);
    const dFreezeMs = round1(curr.maxFreezeMs - prev.maxFreezeMs);
    const dTransferKB = round1(curr.transferKB - prev.transferKB);
    const dErrors = (curr.totalErrors || 0) - (prev.totalErrors || 0);

    rows.push({
      profile: curr.profile,
      viewport: curr.viewport,
      before: prev,
      after: curr,
      delta: { avgFps: dAvgFps, minFps: dMinFps, maxP95Ms: dP95Ms, maxFreezeMs: dFreezeMs, transferKB: dTransferKB, totalErrors: dErrors },
    });

    // Regressions
    if (prev.passed && !curr.passed) regressions.push(`${curr.profile}: run regressed from PASS to FAIL`);
    if (dErrors > 0) regressions.push(`${curr.profile}: +${dErrors} new runtime error(s)`);
    if (!prev.insufficientFpsSamples && !curr.insufficientFpsSamples && prev.avgFps > 0 && curr.avgFps < prev.avgFps * 0.85) {
      regressions.push(`${curr.profile}: Avg FPS dropped ${prev.avgFps} → ${curr.avgFps} (${dAvgFps})`);
    }
    if (curr.maxP95Ms > 20 && prev.maxP95Ms > 0 && curr.maxP95Ms > prev.maxP95Ms * 1.25) regressions.push(`${curr.profile}: P95 worsened ${prev.maxP95Ms} ms → ${curr.maxP95Ms} ms (+${dP95Ms} ms)`);
    if (curr.transferKB > 200 && prev.transferKB > 0 && curr.transferKB > prev.transferKB * 1.2) regressions.push(`${curr.profile}: Transfer increased ${fmtKB(prev.transferKB)} → ${fmtKB(curr.transferKB)}`);
    if (curr.maxFreezeMs >= 250 && curr.maxFreezeMs > prev.maxFreezeMs * 1.25 + 50) regressions.push(`${curr.profile}: Max freeze worsened ${Math.round(prev.maxFreezeMs)} ms → ${Math.round(curr.maxFreezeMs)} ms`);

    // Improvements
    if (!prev.passed && curr.passed) improvements.push(`${curr.profile}: run fixed (FAIL → PASS)`);
    if (dErrors < 0) improvements.push(`${curr.profile}: ${Math.abs(dErrors)} fewer runtime error(s)`);
    if (dAvgFps >= 3) improvements.push(`${curr.profile}: Avg FPS improved ${prev.avgFps} → ${curr.avgFps} (+${dAvgFps})`);
    if (prev.maxP95Ms > 0 && dP95Ms <= -3) improvements.push(`${curr.profile}: P95 faster ${prev.maxP95Ms} ms → ${curr.maxP95Ms} ms (${dP95Ms} ms)`);
    if (prev.maxFreezeMs >= 250 && dFreezeMs <= -100) improvements.push(`${curr.profile}: Max freeze cut ${Math.round(prev.maxFreezeMs)} ms → ${Math.round(curr.maxFreezeMs)} ms (${Math.round(dFreezeMs)} ms)`);
    if (prev.transferKB > 200 && dTransferKB <= -100) improvements.push(`${curr.profile}: Transfer reduced ${fmtKB(prev.transferKB)} → ${fmtKB(curr.transferKB)}`);
  });

  const verdict = regressions.length > 0 ? 'REGRESSED' : improvements.length > 0 ? 'IMPROVED' : 'UNCHANGED';
  return {
    schema: 'athena.compare.v1',
    generatedAt: new Date().toISOString(),
    verdict,
    baselineTitle: baseline?.title || 'Baseline',
    candidateTitle: candidate?.title || 'Candidate',
    rows,
    improvements,
    regressions,
  };
}

export function renderCompareMarkdown(cmp) {
  const fmtD = (v, unit = '') => `${v > 0 ? '+' : ''}${v}${unit}`;
  const lines = [
    `# ATHENA Before → After Comparison`,
    '',
    `**Verdict:** \`${cmp.verdict}\` · **Baseline:** ${cmp.baselineTitle} → **Candidate:** ${cmp.candidateTitle}`,
    '',
    '| Profile | Avg FPS | Max P95 | Max Freeze | Transfer | Errors | Result |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
  ];
  for (const r of cmp.rows || []) {
    lines.push(`| **${r.profile}** | ${r.before.avgFps} → ${r.after.avgFps} (${fmtD(r.delta.avgFps)}) | ${r.before.maxP95Ms} → ${r.after.maxP95Ms} ms | ${Math.round(r.before.maxFreezeMs)} → ${Math.round(r.after.maxFreezeMs)} ms | ${fmtKB(r.before.transferKB)} → ${fmtKB(r.after.transferKB)} | ${r.before.totalErrors} → ${r.after.totalErrors} | ${r.after.passed ? 'PASS' : 'FAIL'} |`);
  }
  if (cmp.improvements?.length) {
    lines.push('', '## Improvements', ...cmp.improvements.map((x) => `- ✅ ${x}`));
  }
  if (cmp.regressions?.length) {
    lines.push('', '## Regressions', ...cmp.regressions.map((x) => `- ❌ ${x}`));
  }
  return lines.join('\n') + '\n';
}
