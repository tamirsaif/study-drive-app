# Rendering and timer audit

The baseline is commit `69404fe`. The optimized build uses the same simulation, city, materials, and paint geometry. Lane markings are grouped in 600 m map cells so Three.js can reject an off-screen batch using its actual geometry bounds. This trades some draw calls for fewer submitted triangles. Satellite-map capture retains its afternoon lighting and skips shadow maps for its top-down tiles.

## Measured rendering results

Chromium 156.0.8078.79 on Linux x86-64, using ANGLE with Vulkan SwiftShader. The browser was pinned to the same three cloud vCPUs for both runs. Each cell shows baseline → optimized.

| Bayside Explorer viewpoint | Draw calls | Submitted triangles | Lane-paint triangles | Median frame interval |   p95 frame interval |
| -------------------------- | ---------: | ------------------: | -------------------: | --------------------: | -------------------: |
| Downtown, night            |  108 → 119 |   409,922 → 405,556 |      38,700 → 34,334 |  1,300.0 → 1,083.2 ms | 3,266.5 → 5,066.4 ms |
| Skyline Bridge, night      |    57 → 61 |   344,916 → 316,092 |       38,700 → 9,876 |      683.3 → 883.2 ms | 3,216.6 → 1,933.3 ms |
| Downtown, afternoon        |   94 → 105 |   430,720 → 426,354 |      38,700 → 34,334 |  2,158.2 → 2,449.9 ms | 3,533.2 → 5,583.2 ms |

The bridge view submitted 28,824 fewer triangles in total (8.4%), with four extra calls. The two downtown views submitted 4,366 fewer triangles each with 11 extra calls. The full set of lane-paint geometry still contains 38,700 triangles. The mixed software frame intervals and small samples support a geometry-work reduction, with hardware performance still unmeasured. All three sampled viewpoints stayed under the project's 150-draw-call and 500,000-triangle targets.

### Cold production loading

The first audit recorded a slower single sample, with the home first draw rising from 6.528 s to 11.253 s and atlas capture from 34.545 s to 39.584 s. The pre-PR check repeated the comparison over three interleaved rounds with no test workload running. It used the same pinned three cloud vCPUs, a fresh browser context for each page, and the same 640 × 400 viewport and DPR 1. The browser process was reused and the build order rotated each round.

| Metric                             |                 Baseline |        Lane culling only | Lane culling + atlas shadow removal |
| ---------------------------------- | -----------------------: | -----------------------: | ----------------------------------: |
| Home to first WebGL submission     |    7.271 s (6.689–7.365) |    5.490 s (4.885–7.669) |               7.084 s (4.881–7.198) |
| Explorer to last atlas tile        | 31.587 s (30.086–32.810) | 29.199 s (28.482–35.072) |            27.873 s (26.979–29.140) |
| Atlas capture, 16 tiles            | 29.270 s (27.930–30.017) | 27.358 s (25.561–32.123) |            25.346 s (24.657–26.937) |
| Initial JS and CSS response bodies |            356,679 bytes |            356,744 bytes |                       356,744 bytes |

Times are medians with full observed ranges in parentheses. The combined build completed the atlas faster than both alternatives in every round. Compared with lane culling alone, removing the shadow pass saved 0.904–5.186 s per atlas capture. It also completed the first draw sooner than baseline in all three rounds. The first-draw comparisons between the lane-only and combined builds varied by round, and the atlas path runs after the measured first draw. These runs did not reproduce the earlier cold-load regression.

Both rendering changes are retained. Lane culling reduces submitted geometry in the sampled views, and the atlas shadow removal reduces capture time on SwiftShader. Hardware GPU performance and full home collage readiness remain unmeasured in this comparison. Vite still warns that the main minified JavaScript chunk exceeds 500 kB.

## How to reproduce

1. Use a clean copy of the baseline and a copy of the optimized source. In each copy, use Node 22 and install the lockfile with `npm ci`.
2. Run `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort` in one terminal. In another, run `npm run build` and then `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`.
3. Run the audit version of [the benchmark script](../scripts/render_benchmark.py) against each copy. It uses Python Playwright and the installed Chromium executable. These are benchmark tools and the app has no runtime dependency on them.

   ```sh
   python scripts/render_benchmark.py --runs 1 --output /tmp/study-drive-benchmark.json
   ```

The script also accepts `--dev`, `--production`, and `--chromium`. Run the two versions with the same CPU affinity, browser configuration, viewport and other workloads. Save the output to a separate JSON file for each version.

For the repeated cold-load check, serve three production builds. Use commit `69404fe` for baseline, apply only the [lane-culling change](../src/render/cityMesh.ts) for the second build, and add the [atlas change](../src/render/scene.ts) for the third.

```sh
python scripts/render_benchmark.py --runs 3 --output /tmp/study-drive-load.json \
  --compare-production baseline=http://127.0.0.1:4181 \
  --compare-production lane=http://127.0.0.1:4182 \
  --compare-production combined=http://127.0.0.1:4183
```

The render cases use the app's Explorer renderer and fixed Explorer viewpoints in clear Bayside with people disabled at 640 × 400 CSS pixels and DPR 1. A minimal page hosts the canvas and renders one frame per animation callback. This isolates the renderer from the Explorer panel and scheduled asset captures. Each viewpoint gets six warm-up frames and 16 measured intervals. Draw and triangle counts come from Three.js render statistics and include any active shadow and postprocessing passes. Frame intervals include CPU work and browser scheduling. The benchmarks run on headless cloud Chromium with SwiftShader software rendering. They cannot establish frame rate on integrated or discrete GPUs, and the fixed viewpoints do not cover all routes, weather, or traffic.

Cold production loading uses fresh browser contexts over localhost. First draw measures navigation to the first WebGL draw submitted to the app canvas. It does not measure presentation on the display. The interleaved comparison postpones the home's scheduled collage and atlas captures to isolate first draw. JS and CSS bytes are response-body bytes at first draw. Atlas capture runs separately on the production Explorer, from atlas canvas setup through the last tile copy, with the Explorer's own capture scheduling intact.

## Pacing and timer checks

`npm run pacing:report` simulated 1,350 hours across 1,200 scenarios in 532.5 s of report time. Each of the 12 duration/preference pairs ran 100 seeds across 10 generated cities.

| Duration | Trips | Worst absolute arrival error | p95 absolute arrival error |
| -------- | ----: | ---------------------------: | -------------------------: |
| 5 min    |   300 |                       0.40 s |                     0.20 s |
| 25 min   |   300 |                       0.40 s |                     0.20 s |
| 60 min   |   300 |                       0.20 s |                     0.20 s |
| 180 min  |   300 |                       0.20 s |                     0.20 s |

All scenarios met the ±2-second target. Mean signed error was +0.19 s (late). The grid uses forced stops on generated city layouts and leaves the final minute clear. It measures simulation time. It does not model browser throttling or exercise the real-time AI traffic and pedestrian workloads. The separate Node test suite covers Bayside, traffic, and condition-specific pacing.

The isolated session tests use a fake monotonic clock with no renderer. The new regression pauses for ten minutes without updates, resumes to one second before the planned end, then delivers a late tick and a duplicate tick. It asserts preserved study time, a completed parking result within tolerance, and exactly one completion callback. A browser may defer worker messages while a page or device is suspended. The isolated checks verify catch-up when a tick is delivered.

A separate Chromium check ran the real session and Web Worker with the renderer absent. The title held at `Paused 5:00 — Study Drive` across worker messages and reached `Trip complete — Study Drive` after resume. Headless Chromium reported the page as visible even after switching tabs, so this check verifies worker-driven completion independently of rendering. The fake-clock regression covers delayed background updates.

## Check results

- Lint, formatting, TypeScript, and the production build passed on Node 22.24.0.
- The full rerun passed 747 tests across 55 files with `npm test -- --maxWorkers=1 --testTimeout=90000`. The first run reported 726 passes and 21 five-second timeouts during concurrent cloud work.
- The focused session and clock rerun passed all 13 tests across two files.
- The existing GitHub Actions workflow runs lockfile installation, lint, formatting, TypeScript, tests, and the production build on pushes and pull requests. The longer pacing report is a separate command.
- The first pre-PR run used the workflow's plain `npm test` command with the browser comparisons idle. It reported 737 passes and 10 timeouts at Vitest's five-second limit. The affected city, editor, and traffic tests took about 5.1–11.7 s. The [test configuration](../vitest.config.ts) now allows 30 seconds per test. The workflow, test cases, assertions, and worker defaults are unchanged.
- The final pre-PR run passed every workflow command locally on Node 22.24.0 with `CI=true`. Plain `npm test` passed 747 tests in 55 files in 370.09 s without CLI test overrides, and the production build passed.
- A Chromium smoke test against the combined production build passed the home and setup flow, cockpit rendering, pause, resume, and five-minute trip completion at 8× speed. The test deferred scheduled photos and atlas capture. The load comparison separately exercised all 16 atlas tiles on every run.
