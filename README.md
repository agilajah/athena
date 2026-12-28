# <img src="docs/logo.svg" width="28" height="28" alt="ATHENA" align="absmiddle" /> ATHENA (`v0.3.0`)

**Autonomous multimodal game playtester, potato-phone profiler, replay console & MCP server** — inspired by [Google ARTEMIS](https://github.com/google/artemis), built for games.

**Zero npm dependencies.** Pure Node 22+ / Bun 1.4+ ESM using native `WebSocket` + Chrome DevTools Protocol (CDP).

- **Works with any web / WebGL2 / WebAssembly game** (Three.js, custom WebGL2, Godot Web, Defold, Phaser, Wasm SIMD128) — no engine lock-in!
- **Real player input & multimodal vision:** holds movement keys (`hold_key`), taps combos (`tap_key`), clicks buttons (`click_selector`), drags cameras (`drag`), taps touch controls (`touch_tap`), and returns **native MCP `image` screenshots + FPS + console errors + optional `window.__ATHENA_STATE__()`**.
- **Two execution modes (`flash` & `pro`):** fast observe-and-act checks or structured multi-step verified playtests with before/after SHA-256 visual frame-diff assertions.
- **9 real-world screen & hardware profiles** (`desktop`, `desktop-fhd`, `tablet`, `mobile`, `mobile-landscape`, `iphone-se`, `android-mid`, `potato`, `potato-portrait`) plus custom `--size WxH` overrides — with CPU throttling (`2×`–`4×`), touch emulation, and `4G` / `3G` network shaping.
- **CDP network & automatic bottleneck profiler:** captures total transfer size, per-category asset breakdown (`audio`, `binary`, `script`, `image`, `style`, `font`), slowest/largest assets, failed requests, navigation timings, and automatic optimization insights (freeze spikes, heavy transfer, oversized files, P95 budget overruns).
- **Zero-dependency Studio QA Replay Workbench** (`athena console`) with `Frame` (`2×` zoom + landscape/portrait phone & tablet hardware bezels), `Split` (draggable before/after wipe), and `Diff` (client-side pixel-delta heatmap with live `Δ%`), mechanical input keycap chips, full-width FPS + P95 frame-budget timeline, `Trace / Profiler / Matrix` tabs, Dark/Light themes, and one-click Markdown PR report copy.

![ATHENA Web Replay Console — live Golden Duel playtest with 754 damage combo, FPS timeline & PASS assertions](docs/console_replay.png)

_Showcase frame: local WebGL2 test demo ("Golden Duel") inspired by [@cabinw](https://x.com/cabinw)'s [Scarab King boss duel](https://x.com/cabinw/status/2136899851896139812) — original concept & art direction credit belongs to [@cabinw](https://x.com/cabinw)._

## Showcase Gallery

Real multi-screen audit captures from **Kampoeng Foetsal** ([mabarr.id](https://mabarr.pages.dev/futsal), Three.js WebGL2) running through ATHENA `v0.2.0`:

| Desktop Pro (`1280×720`) — Rain Match & Trace | Potato Phone (`480×270`, `4× CPU · 3G`) & Multi-Screen Matrix |
| :---: | :---: |
| ![Kampoeng Foetsal Desktop Pro audit in ATHENA](docs/gallery_futsal_desktop.png) | ![Kampoeng Foetsal Potato Phone bezel and multi-screen Matrix in ATHENA](docs/gallery_futsal_potato.png) |

**Diff Heatmap + Network & Bottleneck Profiler (`Profiler` tab):**
ATHENA caught a `767 ms` main-thread hitch during team selection, `5.16 MB` total transfer (`audio 2.22 MB`, `binary 1.65 MB`, `script 895 KB`), and cramped `480×270` mobile HUD controls before a single line of game code was changed.

![Kampoeng Foetsal Diff Heatmap and Network/Bottleneck Profiler in ATHENA](docs/gallery_futsal_profiler.png)

## Agent Audit Loop (CLI & MCP)

Give any coding agent (Claude Code, Codex, Antigravity, Cursor) a tight **Audit → Fix → Compare** loop:

1. Run **`athena audit`** (or MCP **`game_audit`**) across multiple screen profiles — ATHENA writes **`report.json`** + **`report.md`** with prioritized issues, concrete `Fix:` hints, top heavy assets, and key screenshots.
2. The coding agent reads the report (and inspects the screenshots natively via MCP `image` blocks) and fixes the game.
3. Re-run **`athena audit`** and call **`athena compare`** (or MCP **`game_compare`**) to verify **Before → After** improvements and catch any FPS, P95, freeze, or bundle-size regressions.

```sh
node bin/athena.mjs audit examples/golden-duel.json --dir ../golden-duel --profiles desktop,potato --out runs_before
# ... agent fixes HUD / freeze spikes / asset sizes ...
node bin/athena.mjs audit examples/golden-duel.json --dir ../golden-duel --profiles desktop,potato --out runs_after
node bin/athena.mjs compare runs_before runs_after --out compare.md
node bin/athena.mjs report runs_before --title "Baseline Audit"
```

## Quick Start

Requires **Node.js `>= 22`** (or Bun `>= 1.4`) and **Chrome / Chromium**.

```sh
node bin/athena.mjs check                                       # verify Node & Chrome
node bin/athena.mjs profiles                                    # list all 9 built-in screen/hardware profiles
npm test                                                        # unit + live headless Chrome E2E tests
node bin/athena.mjs run examples/golden-duel.json --dir ../golden-duel
node bin/athena.mjs run examples/golden-duel-potato.json --dir ../golden-duel
node bin/athena.mjs run examples/brooom-wasm.json --dir ../brooom/web/dist
node bin/athena.mjs run my-game.json --dir ./dist --profile iphone-se --size 667x375
node bin/athena.mjs console runs                                # open Replay Workbench at http://127.0.0.1:4321
```

## Real Dogfood Results (Apple M1 Pro, headless Chrome)

| Game / Scenario | Profile | Steps | Avg FPS | Min FPS | Max P95 | Errors |
|---|---|---:|---:|---:|---:|---:|
| **Golden Duel — Boss Fight** | `desktop` | **`6/6 PASS`** | `45.3` | `31.3` | `16.8 ms` | **`0`** |
| **Golden Duel — Potato Phone** | `potato` (`4×` CPU) | **`3/3 PASS`** | `48.2` | `34.7` | `50.0 ms` | **`0`** |
| **BROOOM v0.5 — Multi-Core Wasm** | `desktop` (`4T` Workers) | **`4/4 PASS`** | `59.7`\* | `59.3` | `16.8 ms` | **`0`** |

_\*rAF loop ticks at ~60 Hz while `shot=1` pauses continuous orbit; per-frame Wasm render time is shown in the in-game HUD pill._

## MCP Setup (Antigravity / Claude Code / Codex / Cursor)

Add ATHENA to your MCP config so AI coding agents can launch, play, inspect, and debug games autonomously:

```json
{
  "mcpServers": {
    "athena": {
      "command": "node",
      "args": ["/path/to/athena/bin/athena.mjs", "mcp"]
    }
  }
}
```

### Exposed MCP Tools (`11`)

- `game_launch` — Boot a local folder (`dir`) or URL with any built-in screen profile (`desktop`, `desktop-fhd`, `tablet`, `mobile`, `mobile-landscape`, `iphone-se`, `android-mid`, `potato`, `potato-portrait`) or custom `size` (`WxH`) and return the first screenshot + telemetry.
- `game_observe` — Capture a fresh screenshot (`image` block) + FPS, p95 frame time, dropped frames, JS heap, HUD text, errors & `__ATHENA_STATE__()`.
- `game_act` — Send real player inputs (`hold_key`, `tap_key`, `click`, `click_selector`, `touch_tap`, `drag`, `wait`, `reset_metrics`, `eval`) and return the resulting frame + `frameChanged` check.
- `game_assert` — Evaluate `no_errors`, `canvas_present`, `non_blank`, `canvas_changed`, `fps_min`, `p95_max`, `hud_contains`, `hud_not_contains`, `state_eq`, `state_lt`, `state_gt`, `max_transfer_kb`, `no_failed_requests`.
- `game_playtest` — Execute a full `flash` or `pro` scenario JSON and save step screenshots + `run.json` to `runs/`.
- `game_profile` — List hardware profiles or sample 2s of live frame timings.
- `game_replay_info` — List recorded playtest runs in a runs directory and return their PASS/FAIL + FPS summaries.
- `game_audit` — Run a multi-screen audit matrix (`desktop`, `potato`, etc.), write agent-ready `report.json` + `report.md` with prioritized fix hints, and return native key screenshots + the full report.
- `game_report` — Build and write `report.json` + `report.md` from an existing `runs` directory (with optional key screenshots).
- `game_compare` — Compare baseline vs candidate reports/runs and return structured Before → After deltas, improvements, and regressions.
- `game_close` — Close active session(s) and clean up temp Chrome profiles.

## Scaling in the Cloud

ATHENA runs single sessions locally with zero setup. Want to run **dozens of parallel playtest sessions 24/7** without heating up your laptop? Run multiple `athena run` workers inside ephemeral Linux cloud sandboxes or CI runners (for example: Docker, Firecracker microVMs, E2B, Fly.io, or GitHub Actions) and pair with CPU-only WebGL/Vulkan renderers like [BROOOM](https://github.com/agilajah/brooom).

## Credits & Attribution

- **Showcase demo (`Golden Duel`):** The `examples/golden-duel*.json` scenarios and `docs/console_replay.png` showcase frame use a local WebGL2 test build inspired by [`@cabinw`](https://x.com/cabinw)'s [Scarab King / golden wheat duel](https://x.com/cabinw/status/2136899851896139812). All credit for the original boss-fight concept and visual direction goes to `@cabinw`.
- **Multi-screen audit gallery (`Kampoeng Foetsal`):** The `docs/gallery_futsal_*.png` audit captures feature **Kampoeng Foetsal** on [mabarr.id](https://mabarr.pages.dev/futsal).
- **Wasm showcase (`BROOOM v0.5`):** [agilajah/brooom](https://github.com/agilajah/brooom), inspired by [Google Vrooom](https://github.com/google/vrooom).
- **Architecture inspiration:** [Google ARTEMIS](https://github.com/google/artemis).

## License

Licensed under the [Apache License, Version 2.0](LICENSE). Copyright 2026 Febi Agil.
