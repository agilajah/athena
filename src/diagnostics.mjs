// Automatic bottleneck & optimization diagnostics derived from frame, memory, and CDP network telemetry.

const fmtKB = (kb) => (kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${Math.round(kb)} KB`);

export function analyzeRun({ summary = {}, steps = [], profile = {}, network = null } = {}) {
  const items = [];
  const isConstrained = Boolean(profile?.mobile || (profile?.cpuThrottle || 1) > 1 || profile?.network);

  // 1. Console / page / WebGL errors
  if ((summary.totalErrors || 0) > 0) {
    items.push({
      severity: 'critical',
      category: 'error',
      title: `${summary.totalErrors} runtime error${summary.totalErrors > 1 ? 's' : ''}`,
      detail: 'Console, page, or WebGL errors occurred during the playtest.',
      metric: `${summary.totalErrors} err`,
    });
  }

  // 2. Failed network requests
  if (network && (network.failedRequests || 0) > 0) {
    const sample = (network.failures || [])
      .slice(0, 2)
      .map((f) => `${f.urlPath} (${f.status || f.errorText || 'failed'})`)
      .join(', ');
    items.push({
      severity: 'critical',
      category: 'network',
      title: `${network.failedRequests} failed network request${network.failedRequests > 1 ? 's' : ''}`,
      detail: sample || 'One or more assets failed to load.',
      metric: `${network.failedRequests} failed`,
    });
  }

  // 3. Freeze / hitch spikes (worst maxFrameMs across steps)
  let worstStep = null;
  for (const s of steps || []) {
    const ms = s.telemetry?.maxFrameMs || 0;
    if (!worstStep || ms > (worstStep.telemetry?.maxFrameMs || 0)) worstStep = s;
  }
  const maxFreeze = worstStep?.telemetry?.maxFrameMs || 0;
  if (maxFreeze >= 250) {
    items.push({
      severity: maxFreeze >= 800 ? 'critical' : 'warn',
      category: 'freeze',
      title: `Main-thread hitch (${Math.round(maxFreeze)} ms)`,
      detail: `Worst spike on Step ${worstStep.index + 1} (${worstStep.name}). Likely sync decode, asset parse, or shader compile.`,
      metric: `${Math.round(maxFreeze)} ms`,
    });
  }

  // 4. Low FPS & P95 frame budget overrun
  if ((summary.minFps || 0) > 0 && summary.minFps < 30) {
    items.push({
      severity: summary.minFps < 20 ? 'critical' : 'warn',
      category: 'fps',
      title: `Low minimum FPS (${summary.minFps})`,
      detail: 'Frame rate dipped below 30 FPS during gameplay or transitions.',
      metric: `${summary.minFps} fps`,
    });
  }
  if ((summary.maxP95Ms || 0) > 33.5) {
    items.push({
      severity: summary.maxP95Ms > 50 ? 'critical' : 'warn',
      category: 'fps',
      title: `P95 frame budget overrun (${summary.maxP95Ms} ms)`,
      detail: 'Exceeds the 33.3 ms (30 FPS) frame budget; reduce draw calls, pixel ratio, or overdraw.',
      metric: `${summary.maxP95Ms} ms`,
    });
  }

  // 5. Heavy total network transfer
  if (network && (network.totalTransferKB || 0) > 0) {
    const limitKB = isConstrained ? 1500 : 3000;
    if (network.totalTransferKB >= limitKB) {
      const topTypes = Object.entries(network.byType || {})
        .filter(([, v]) => v.bytes > 0)
        .sort((a, b) => b[1].bytes - a[1].bytes)
        .slice(0, 2)
        .map(([k, v]) => `${k} ${fmtKB(v.bytes / 1024)}`)
        .join(', ');
      const compNote = network.uncompressedLocal ? ' (uncompressed local server — gzip/br production transfer will be ~3× smaller)' : '';
      items.push({
        severity: network.totalTransferKB >= limitKB * 2 ? 'critical' : 'warn',
        category: 'network',
        title: `Heavy initial transfer (${fmtKB(network.totalTransferKB)})`,
        detail: `${network.totalRequests} requests${topTypes ? ` — biggest: ${topTypes}` : ''}.${compNote} Defer or compress for 3G phones.`,
        metric: fmtKB(network.totalTransferKB),
      });
    }

    // 6. Single oversized asset (>= 400 KB)
    const big = (network.largestAssets || []).find((a) => (a.bytes || 0) >= 400 * 1024);
    if (big) {
      items.push({
        severity: big.bytes >= 1024 * 1024 ? 'warn' : 'info',
        category: 'asset',
        title: `Large asset: ${big.urlPath.split('/').pop() || big.urlPath} (${fmtKB(big.bytes / 1024)})`,
        detail: `Single ${big.type} file weighs ${fmtKB(big.bytes / 1024)}. Consider splitting, streaming, or re-encoding.`,
        metric: fmtKB(big.bytes / 1024),
      });
    }

    // 7. Slow asset (>= 1500 ms)
    const slow = (network.slowestAssets || []).find((a) => (a.durationMs || 0) >= 1500);
    if (slow) {
      items.push({
        severity: 'warn',
        category: 'network',
        title: `Slow load: ${slow.urlPath.split('/').pop() || slow.urlPath} (${Math.round(slow.durationMs)} ms)`,
        detail: `Took ${(slow.durationMs / 1000).toFixed(2)}s to finish downloading on ${profile?.name || 'current'} profile.`,
        metric: `${Math.round(slow.durationMs)} ms`,
      });
    }
  }

  // 8. High JS heap
  const peakHeap = Math.max(0, ...(steps || []).map((s) => s.telemetry?.heapMB || 0));
  if (peakHeap >= 80) {
    items.push({
      severity: peakHeap >= 150 ? 'warn' : 'info',
      category: 'memory',
      title: `Elevated JS heap (${peakHeap.toFixed(1)} MB)`,
      detail: 'High JavaScript heap usage may trigger GC stalls on low-RAM phones.',
      metric: `${peakHeap.toFixed(1)} MB`,
    });
  }

  // Sort critical -> warn -> info
  const order = { critical: 0, warn: 1, info: 2 };
  items.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  return items;
}
