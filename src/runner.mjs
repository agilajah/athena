// Scenario playtest runner supporting `flash` (fast observe-act) and `pro` (pre-check, act, post-verify) modes.
// Writes runs/<runId>/run.json + step PNGs for inspection in the ATHENA Web Replay Console.

import fs from 'node:fs';
import path from 'node:path';
import { GameSession, evaluateAssertions } from './session.mjs';
import { analyzeRun } from './diagnostics.mjs';

function makeRunId(name) {
  const slug = String(name || 'playtest').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'playtest';
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `${ts}_${slug}`;
}

export async function runScenario(scenario, { dirOverride = null, urlOverride = null, profileOverride = null, sizeOverride = null, runsDir = 'runs', headless = true } = {}) {
  const mode = scenario.mode || 'pro';
  const profileName = profileOverride || scenario.profile || 'desktop';
  const profileOverrides = sizeOverride ? { size: sizeOverride } : {};
  const runId = makeRunId(`${scenario.name || 'playtest'}-${profileName}`);
  const runDir = path.resolve(runsDir, runId);
  fs.mkdirSync(runDir, { recursive: true });

  const resolvedDir = dirOverride ? path.resolve(dirOverride) : (scenario.dir ? path.resolve(scenario.dir) : null);
  const resolvedUrl = urlOverride || scenario.url || null;

  const startedAt = new Date().toISOString();
  const t0 = Date.now();

  let session = null;
  const stepsLog = [];
  let allPassed = true;
  let fatalError = null;
  let prevObs = null;

  try {
    session = await GameSession.launch({
      url: resolvedUrl,
      dir: resolvedDir,
      query: scenario.query || '',
      profileName,
      profileOverrides,
      headless,
      waitMs: scenario.waitMs ?? 1200,
      waitForSelector: scenario.waitForSelector || null,
      waitForRendered: Boolean(scenario.waitForRendered),
    });

    const steps = scenario.steps || [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const stepT0 = Date.now();
      const idxStr = String(i).padStart(2, '0');
      let stepError = null;
      let actionSummary = null;

      try {
        if (step.actions && step.actions.length > 0) {
          for (const act of step.actions) {
            await session.act(act);
          }
          actionSummary = step.actions.map((a) => (a.type === 'hold_key' || a.type === 'tap_key') ? `${a.type}(${a.key}${a.ms ? `,${a.ms}ms` : ''})` : a.type === 'click_selector' ? `click(${a.selector})` : a.type === 'drag' ? `drag(${a.fromX},${a.fromY}->${a.toX},${a.toY})` : a.type).join(' → ');
        } else if (step.action) {
          await session.act(step.action);
          actionSummary = step.action.type;
        }
      } catch (err) {
        stepError = String(err.message || err);
      }

      const capture = step.capture !== false;
      const { obs, pngBuffer } = await session.observe({ captureScreenshot: capture });
      const fileName = pngBuffer ? `step_${idxStr}.png` : null;
      if (pngBuffer && fileName) {
        fs.writeFileSync(path.join(runDir, fileName), pngBuffer);
      }

      // In `pro` mode, evaluate assertions explicitly declared on the step plus implicit no_errors check when requested.
      const assertionsToCheck = step.assert || (mode === 'pro' ? [{ type: 'no_errors' }] : []);
      const checks = evaluateAssertions(assertionsToCheck, obs, prevObs);
      const stepPassed = !stepError && checks.every((c) => c.passed);
      if (!stepPassed) allPassed = false;

      stepsLog.push({
        index: i,
        name: step.name || `Step ${i + 1}`,
        action: actionSummary || 'observe',
        durationMs: Date.now() - stepT0,
        screenshot: fileName,
        passed: stepPassed,
        error: stepError,
        checks,
        telemetry: {
          fps: obs.fps,
          avgFrameMs: obs.avgFrameMs,
          p95FrameMs: obs.p95FrameMs,
          maxFrameMs: obs.maxFrameMs,
          droppedFrames: obs.droppedFrames,
          heapMB: obs.heapMB,
          errorCount: obs.errorCount,
          pngBytes: obs.pngBytes,
          frameHash: obs.frameHash ? obs.frameHash.slice(0, 12) : null,
          canvas: obs.canvas,
          hud: obs.hud,
          gameState: obs.gameState,
          consoleErrors: obs.consoleErrors,
          pageErrors: obs.pageErrors,
        },
      });
      prevObs = obs;
    }

    // Capture network report before closing session & evaluate final scenario-level assertions.
    const network = await session.getNetworkReport();
    const finalObs = prevObs ? { ...prevObs, network } : { errorCount: 0, network };
    const finalChecks = evaluateAssertions(scenario.finalAssert || [], finalObs, null);
    if (finalChecks.some((c) => !c.passed)) allPassed = false;

    const fpsSamples = stepsLog.map((s) => s.telemetry.fps).filter((v) => v > 0);
    const avgFps = fpsSamples.length ? Number((fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length).toFixed(1)) : 0;
    const minFps = fpsSamples.length ? Number(Math.min(...fpsSamples).toFixed(1)) : 0;
    const maxP95 = stepsLog.reduce((m, s) => Math.max(m, s.telemetry.p95FrameMs || 0), 0);
    const maxFrameMs = stepsLog.reduce((m, s) => Math.max(m, s.telemetry.maxFrameMs || 0), 0);

    const summary = {
      steps: stepsLog.length,
      passedSteps: stepsLog.filter((s) => s.passed).length,
      failedSteps: stepsLog.filter((s) => !s.passed).length,
      avgFps,
      minFps,
      maxP95Ms: Number(maxP95.toFixed(2)),
      maxFrameMs: Number(maxFrameMs.toFixed(1)),
      transferKB: network.totalTransferKB,
      failedRequests: network.failedRequests,
      totalErrors: prevObs?.errorCount ?? 0,
    };
    const diagnostics = analyzeRun({ summary, steps: stepsLog, profile: session.profile, network });
    summary.diagnosticCount = diagnostics.length;

    const report = {
      id: runId,
      name: scenario.name || 'Unnamed Playtest',
      mode,
      profile: session.profile,
      targetUrl: session.url,
      startedAt,
      durationMs: Date.now() - t0,
      passed: allPassed,
      fatalError: null,
      summary,
      network,
      diagnostics,
      finalChecks,
      steps: stepsLog,
    };
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(report, null, 2));
    return { report, runDir };
  } catch (err) {
    fatalError = String(err.message || err);
    const report = {
      id: runId,
      name: scenario.name || 'Unnamed Playtest',
      mode,
      profile: { name: profileName },
      targetUrl: resolvedUrl || resolvedDir,
      startedAt,
      durationMs: Date.now() - t0,
      passed: false,
      fatalError,
      summary: { steps: stepsLog.length, passedSteps: 0, failedSteps: 1, avgFps: 0, minFps: 0, maxP95Ms: 0, totalErrors: 1 },
      finalChecks: [],
      steps: stepsLog,
    };
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(report, null, 2));
    return { report, runDir };
  } finally {
    await session?.close();
  }
}
