# Graphics performance budget

These are proposed engineering ceilings, not measured device guarantees. Frame time is the release criterion; draw calls and triangles are diagnostic ceilings and depend on materials, shadows, screen coverage and device bandwidth.

| Tier | Reference device class | Sustained target | p95 frame time | p99 frame time | Draw calls/frame ceiling | Triangles/frame ceiling |
| --- | --- | --- | --- | --- | --- | --- |
| Low | Mid-range phone, native browser | 30 FPS | 33.3 ms | 50 ms | 200 | 250,000 |
| Medium | Integrated laptop GPU | 60 FPS | 16.7 ms | 33.3 ms | 400 | 600,000 |
| High | Discrete desktop GPU | 60 FPS | 16.7 ms | 33.3 ms | 700 | 1,200,000 |

Aim for fewer than 1% of frames over 50 ms after warmup. Count all render passes when evaluating GPU work, including shadows. A renderer's last-pass counters may undercount total work; record its reset/pass semantics before enforcing geometry ceilings. Geometry and texture counts are resource counts, not byte sizes. Establish a heap baseline on each reference device and investigate sustained growth across repeated runs.

## Run

From the repository root with dependencies installed and Chrome available:

```sh
npx tsx scripts/gfx-bench.ts --hardware --seconds=20 --bots=24 --quality=low,medium,high --out=work/gfx-baseline
npx tsx scripts/gfx-bench.ts --hardware --seconds=60 --bots=24 --quality=low --out=work/gfx-low-long
```

Set `CHROME_PATH` to a Chrome executable if it is not at the default Windows location. Omit `--hardware` for SwiftShader software rendering. `--hardware` leaves Chrome's GPU selection at its default: inspect the recorded renderer string to confirm actual hardware acceleration. SwiftShader is useful for rendering checks, not device performance certification. Default output is a unique directory in the OS temporary directory. Use a new output directory for each run; named report files are replaced on rerun.

Options: `--seconds=1..300` (default 20), `--bots=4..64` (default 24), `--quality=low,medium,high` (any nonduplicated subset), `--out=directory`, and `--hardware`. Four or more bots guarantee all factions participate.

Each tier starts a fresh real server, Vite instance, Chrome process and browser context. Ports are selected from unused ephemeral ports, excluding 5173, 5193 and 5196. Vite uses strict port binding. A private `AHOY_DATA_DIR` and Chrome profile live in `os.tmpdir()`; no existing server or profile is reused. Temporary directories are retained for troubleshooting. Owned processes and sockets are closed on success, failure, signals and the watchdog deadline. Every CDP call has a 10-second timeout; HTTP calls have a 2-second timeout.

## Workload and repeatability

This is a synthetic large-battle fixture, not an economy, navigation or combat-balance test. Like the existing screenshot harness, a child-only hook wraps the normal server's profile creation and ship insertion. Benchmark profiles receive gold and ship ownership. Bot captains launch through the real WebSocket protocol with `launch.npcCrew = crewCapacity - 1`; observer pledge and launch use the actual UI. The bot fleet cycles equally through skiffs, brigs and sovereigns and all four factions.

The insertion fixture places the fleet on three rings just offshore of the first faction's harbor, with the observer facing the fleet. It increases benchmark ships' hull and magazine capacities to avoid early attrition/ammo depletion. Flooding, reloads, movement, projectiles and hit effects still use the ordinary simulation. Bots steer toward orbit waypoints at sail level 1 and attempt both broadsides every two seconds, staggered by bot index; normal reload rules determine actual shots. Boats can still sink through flooding, so population loss invalidates the workload rather than silently producing a faster score. Normal world NPCs remain present.

Each tier waits until all bots have full crews and are inside the observer's interest snapshot. The camera receives three identical zoom-out wheel events. Settings are written to `ahoy.settings` before app initialization, and `autoquality=0` plus the existing debug flag disable automatic quality drops. After five seconds of warmup, a recorder installed with `Page.addScriptToEvaluateOnNewDocument` captures raw requestAnimationFrame intervals. Measurement includes the normal UI and roughly one read-only DOM probe per second. Screenshots and GPU queries occur after timing stops.

Identical inputs do not make the server deterministic: random world state, collisions, scheduling, Vite compilation, browser caches and thermal conditions introduce variation. Run each revision at least three times, compare median runs and retain the raw samples. Match bot count, quality, camera, viewport, device, Chrome version and GPU. Inspect screenshots and population/projectile samples before comparing. Run longer soak tests separately to evaluate thermal throttling and memory growth.

## Output and interpretation

`benchmark.json` contains device/CPU metadata, viewport, options, tier results and any harness failure. Each tier also writes `<quality>.json`, `<quality>.png`, `<quality>-errors.json` and `<quality>-process.log`. JSON includes unsorted raw frame intervals, interval count and measured interval duration, mean FPS (`1000 / mean interval`), nearest-rank p50/p95/p99, count of intervals strictly over 50 ms, and JS heap bytes. The first RAF establishes the time origin; its partial interval is excluded. Slow-frame tails are retained. A hidden page or insufficient samples fails the run.

GPU vendor/renderer comes from the existing world canvas using `WEBGL_debug_renderer_info`, with the masked WebGL identifiers as fallback. Drawing-buffer dimensions are recorded alongside the requested CSS viewport and DPR. FPS is RAF cadence, not a GPU timer or proof that every frame reached the display; it can be refresh-rate capped.

The current client does **not** expose its Three.js renderer on `window`. Consequently `rendererInfo` is normally `null`, not zero. The harness can read `window.__ahoy.renderer` or `window.__ahoyRenderer` if a future client explicitly exposes one. It never patches Three.js/WebGL rendering or invents draw-call, triangle, geometry or texture counts. `Performance.getMetrics` records available CDP metrics before and after measurement, including JSHeapUsedSize/JSHeapTotalSize, TaskDuration, ScriptDuration, LayoutDuration and RecalcStyleDuration when Chrome supplies them. Duration counters are cumulative: subtract before from after. These CPU/heap metrics do **not** replace GPU draw-call or triangle counters; those budget columns remain unverified until renderer instrumentation is available.

`samples[].visibleShipLabels` counts on-screen DOM ship labels matched to the current snapshot. This is the available visibility proxy, **not an exact count of drawn hulls**: low/medium/high cap labels at 10/22/60, and distance/opacity rules hide others. `interestShips` counts all ships in the network interest snapshot; `battleShips` counts live benchmark bots; `crewFigures`, `projectiles` and `events` describe that snapshot. No renderer/frustum state is publicly exposed, so exact visible mesh counts are unavailable. Projectile/event samples are instantaneous, not cumulative totals.

Population drops, absent sampled projectiles, absence of other visible ship labels, and console/protocol errors produce warnings and a nonzero exit status. Timing budget misses are reported for review, not automatically failed: the script cannot infer whether the host represents the intended tier. A screenshot timeout also fails the run while retaining the tier JSON. Partial successful tiers remain in the aggregate report.

## Phones and release checks

Low quality on desktop Chrome is a reproducible regression test, not a phone benchmark. This harness launches local desktop headless Chrome; it does not attach to Android/iOS devices. The default DPR 1 viewport does not exercise high-DPI pixel-ratio caps; use the options below for emulation. Before claiming mobile support, measure on named physical mid-range phones in their shipping browser at native viewport/DPR, with the same dense battle, fixed quality, five-second warmup and at least 60 seconds of sustained sampling. Record OS/browser/GPU, resolution, power mode and thermal state. Repeat after a longer session. Mobile emulation or CPU throttling alone cannot reproduce mobile GPU, memory or thermal behavior.

For each visual change, retain before/after JSON and screenshots on the same host. Investigate a repeatable >10% p95 regression even if the tier still meets budget. Approve against real reference-device frame-time targets only after workload and rendering evidence are valid.

## Phone benchmark

Phones default to low quality. Phone render pixel-ratio caps are 1.25 (low), 1.5 (medium), and 2 (high). `--viewport=WxH` defaults to 1280x800, `--dpr=N` to 1, and `--cpu-throttle=N` to 1 (no slowdown). `--mobile` enables CDP mobile/touch emulation and forces touch controls on. JSON and the printed table include these settings and the actual canvas drawing-buffer dimensions.

```sh
npx tsx scripts/gfx-bench.ts --hardware --mobile --viewport=844x390 --dpr=3 --bots=8 --seconds=20 --quality=low,medium,high --warmup-runs=1 --out=work/gfx-phone
npx tsx scripts/gfx-bench.ts --hardware --mobile --viewport=844x390 --dpr=3 --cpu-throttle=4 --bots=8 --seconds=20 --quality=low,medium --warmup-runs=1 --out=work/gfx-phone-cpu4
```

`--warmup-runs=N` repeats the first requested quality before measured runs and discards those results (default 1 with `--mobile`, otherwise 0). Each run still uses a fresh browser/profile and the existing five-second in-run warmup; discarded runs warm host/driver caches but do not guarantee warm browser caches. Warmup failures stop the harness; warmup scores and workload warnings are excluded from measured results.

Earlier desktop emulation at 844x390, DPR 3 on Intel UHD 630 reportedly measured approximately 48/44/15 FPS at low/medium/high; 4x CPU throttling reduced low/medium to approximately 10.5/6.8 FPS. These supplied measurements indicate strong CPU sensitivity in this workload, not verified performance on physical phones. Recheck on named phones before making device performance claims.
