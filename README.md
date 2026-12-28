# <img src="docs/logo.svg" width="28" height="28" alt="ATHENA" align="absmiddle" /> ATHENA (`v0.1.0`)

**Autonomous multimodal game playtester, potato-phone profiler, replay console & MCP server** — inspired by [Google ARTEMIS](https://github.com/google/artemis), built for games.

**Zero npm dependencies.** Pure Node 22+ / Bun 1.4+ ESM using native `WebSocket` + Chrome DevTools Protocol (CDP).

- **Works with any web / WebGL2 / WebAssembly game** (Three.js, custom WebGL2, Godot Web, Defold, Phaser, Wasm SIMD128) — no engine lock-in!
- **Real player input & multimodal vision:** holds movement keys (`hold_key`), taps combos (`tap_key`), clicks buttons (`click_selector`), drags cameras (`drag`), taps touch controls (`touch_tap`), and returns **native MCP `image` screenshots + FPS + console errors + optional `window.__ATHENA_STATE__()`**.
- **Two execution modes (`flash` & `pro`):** fast observe-and-act checks or structured multi-step verified playtests with before/after SHA-256 visual frame-diff assertions.
- **Hardware profiles:** `desktop` (`1280×720`), `mobile` (`390×844` touch), and **`potato`** (`480×270`, touch, **`4×` CPU throttle**, `1.5 Mbps` / `180 ms` 3G network emulation).
- **Zero-dependency Studio QA Replay Workbench** (`athena console`) with `Frame` (`2×` zoom + automatic potato-phone hardware bezel), `Split` (draggable before/after wipe), and `Diff` (client-side pixel-delta heatmap with live `Δ%`), mechanical input keycap chips, full-width FPS + P95 frame-budget timeline, `Trace / Profiler / Matrix` tabs, Dark/Light themes, and one-click Markdown PR report copy.

![ATHENA Web Replay Console — live Golden Duel playtest with 754 damage combo, FPS timeline & PASS assertions](docs/console_replay.png)

_Showcase frame: local WebGL2 test demo ("Golden Duel") inspired by [@cabinw](https://x.com/cabinw)'s [Scarab King boss duel](https://x.com/cabinw/status/2136899851896139812) — original concept & art direction credit belongs to [@cabinw](https://x.com/cabinw)._

## Quick Start

Requires **Node.js `>= 22`** (or Bun `>= 1.4`) and **Chrome / Chromium**.

```sh
node bin/athena.mjs check                                       # verify Node & Chrome
npm test                                                        # 5/5 tests incl. live headless Chrome canvas game
node bin/athena.mjs run examples/golden-duel.json --dir ../golden-duel
node bin/athena.mjs run examples/golden-duel-potato.json --dir ../golden-duel
node bin/athena.mjs run examples/brooom-wasm.json --dir ../brooom/web/dist
node bin/athena.mjs console runs                                # open Replay Console at http://127.0.0.1:4321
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

### Exposed MCP Tools (`8`)

- `game_launch` — Boot a local folder (`dir`) or URL with a profile (`desktop` / `mobile` / `potato`) and return the first screenshot + telemetry.
- `game_observe` — Capture a fresh screenshot (`image` block) + FPS, p95 frame time, dropped frames, JS heap, HUD text, errors & `__ATHENA_STATE__()`.
- `game_act` — Send real player inputs (`hold_key`, `tap_key`, `click`, `click_selector`, `touch_tap`, `drag`, `wait`, `reset_metrics`, `eval`) and return the resulting frame + `frameChanged` check.
- `game_assert` — Evaluate `no_errors`, `canvas_present`, `non_blank`, `canvas_changed`, `fps_min`, `p95_max`, `hud_contains`, `hud_not_contains`, `state_eq`, `state_lt`, `state_gt`.
- `game_playtest` — Execute a full `flash` or `pro` scenario JSON and save step screenshots + `run.json` to `runs/`.
- `game_profile` — List hardware profiles or sample 2s of live frame timings.
- `game_replay_info` — List recorded playtest runs and summaries.
- `game_close` — Close active session(s) and clean up temp Chrome profiles.

## Scaling in the Cloud

ATHENA runs single sessions locally with zero setup. Want to run **dozens of parallel playtest sessions 24/7** without heating up your laptop? Run multiple `athena run` workers inside **Noosfera Cloud** sandboxes and pair with CPU-only WebGL/Vulkan renderers like [BROOOM](https://github.com/agilajah/brooom).

## Credits & Attribution

- **Showcase demo (`Golden Duel`):** The `examples/golden-duel*.json` scenarios and `docs/console_replay.png` showcase frame use a local WebGL2 test build inspired by [`@cabinw`](https://x.com/cabinw)'s [Scarab King / golden wheat duel](https://x.com/cabinw/status/2136899851896139812). All credit for the original boss-fight concept and visual direction goes to `@cabinw`.
- **Wasm showcase (`BROOOM v0.5`):** [agilajah/brooom](https://github.com/agilajah/brooom), inspired by [Google Vrooom](https://github.com/google/vrooom).
- **Architecture inspiration:** [Google ARTEMIS](https://github.com/google/artemis).

## License

Licensed under the [Apache License, Version 2.0](LICENSE). Copyright 2026 Febi Agil.
