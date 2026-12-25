# Study Drive

**[Launch the live demo ↗](https://study-drive-orcin.vercel.app) · [View CI runs](https://github.com/tamirsaif/study-drive-app/actions/workflows/ci.yml) · [Performance report](docs/PERFORMANCE.md)**

Study Drive turns a 5–180 minute focus timer into a self-driving trip through a 3D city. Choose how long you want to study. The car plans a route through Bayside and aims to park as your timer reaches zero.

[![From the driver's seat, a lit skyline rises beyond the bridge. The dashboard GPS shows the route and remaining study time.](docs/screenshots/cockpit.jpg)](https://study-drive-orcin.vercel.app)

**TypeScript · Three.js · React · Zustand · Web Workers · Supabase · Vitest**

**752 passing tests** across 55 files · **1,200 simulated trips** · **0.40 s** maximum absolute parking error in the [pacing report](#timer-accuracy)

## From study goal to trip report

| Choose a drive                                                                            | Set the timer                                                                                  |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| ![Study Drive home screen with a collage of Bayside locations](docs/screenshots/home.jpg) | ![Session setup with a 25-minute timer and night driving selected](docs/screenshots/setup.jpg) |
| Start in Bayside and choose the time of day, weather and traffic.                         | Set a duration on the dial, then pick city streets, highways or a mix.                         |

### Follow the route

The cockpit GPS traces the drive while traffic lights, pedestrians and other cars affect the pace. Switch tabs to study and the timer keeps running. When the car parks, the trip report shows the route you took, the distance covered and the time you studied.

![Completed 25-minute session with the driven route plotted across Bayside](docs/screenshots/study-drive-trip-complete.jpg)

### See your study patterns

Sign in to track daily and weekly study time, compare the last seven days and revisit past drives. The dashboard calculates streaks and lets you reuse your most common settings. Supabase Auth identifies the driver, and [Postgres row-level security](supabase/schema.sql) limits access to each person's saved drives.

![Study dashboard with weekly activity, streaks, preferred settings and a history of fictional drives](docs/screenshots/dashboard.jpg)

_The dashboard uses fictional records in a local demo account. The trip report comes from an accelerated simulation._

## How do you park on a deadline?

Most route planners start with a destination. Study Drive starts with a duration. A seeded, weighted walk extends the drive while time remains. The planner then uses A\* to reach a parking spot, and the speed controller adjusts to the distance and time left.

[![Procedural road network with intersections, highway ramps and parking locations](docs/screenshots/study-drive-road-graph.jpg)](https://study-drive-orcin.vercel.app/?debug=map&seed=7)

[Explore the road graph ↗](https://study-drive-orcin.vercel.app/?debug=map&seed=7) · The simulator can generate repeatable cities from seeds. The main study experience uses the Bayside preset.

| Layer                          | Responsibility                                                                                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Simulation](src/sim)          | Pure TypeScript for the seeded city and road graph, route planning, traffic, parking clearance, and pacing. Its tests run in Node without a browser or Three.js.                 |
| [Session and state](src/state) | A monotonic clock drives study time, excluding pauses. A Web Worker asks the session to catch up when animation frames are unavailable, while React reads state through Zustand. |
| [Rendering](src/render)        | Three.js draws the city, driver's cockpit, GPS, traffic, and weather from simulation state. Static geometry uses merged or instanced batches.                                    |
| [Interface](src/ui)            | React handles setup, drive controls, the trip summary, and optional account screens.                                                                                             |

The simulation advances in fixed steps, so a late frame can catch up without changing the outcome. A Web Worker wakes the session while the tab is hidden. The clock measures elapsed study time even when the browser stops drawing frames.

## Engineering results

| Measurement               | Result                         | Scope                                               |
| ------------------------- | ------------------------------ | --------------------------------------------------- |
| Parking accuracy          | **1,200 of 1,200** within ±2 s | Headless simulation with seeded stops               |
| Submitted triangles       | **8.4% fewer**                 | Skyline Bridge at night, four additional draw calls |
| Median atlas capture time | **13.4% lower**                | 16 map tiles, three cold-load rounds on SwiftShader |

### Timer accuracy

`npm run pacing:report` replayed **1,200 trips** across four durations (5, 25, 60, and 180 minutes), three route preferences, and 100 seeds spread over 10 generated cities. All 1,200 parked within ±2 seconds. The worst absolute error was **0.40 s**, the 95th percentile was **0.20 s**, and the mean signed error was **+0.19 s** (late).

The report measures simulated arrival time with seeded forced stops. The final minute is clear by design. The report does not measure browser scheduling or live traffic, which have separate checks. The session tests cover pause/resume, delayed updates without a renderer, and single delivery of a completed drive.

### Rendering audit

The renderer groups lane markings into 600 m map cells, so Three.js can skip off-screen paint. At the same bridge viewpoint, the total fell from **344,916 to 316,092 submitted triangles** (8.4% fewer), while draw calls rose from 57 to 61. The atlas renderer also skips shadow passes for its top-down tiles.

Across three interleaved cold-load rounds on cloud Chromium, median atlas capture fell from **29.27 s to 25.35 s**. Median time to the first WebGL draw went from 7.27 s to 7.08 s.

See the [benchmark results and reproduction steps](docs/PERFORMANCE.md) for draw calls, triangle counts, frame intervals, and loading measurements. The runs used Chromium with SwiftShader in the cloud. Frame intervals varied across views. Hardware GPU performance and full home collage readiness remain unmeasured.

For implementation details, see the [design history](docs/PLAN.md), [development notes](HANDOFF.md) and [roadmap](ROADMAP.md).

## Development

Use Node.js 22, as pinned in `.nvmrc`.

```sh
npm ci
npm run dev
```

Open the app at localhost port 5173. Use `/?speed=100` for a quick end-to-end drive or `/?explore` for the free camera and draw-call and triangle readout.

## Validation

[GitHub Actions](.github/workflows/ci.yml) uses the lockfile and the Node version in `.nvmrc`. It runs these checks on pushes and pull requests:

```sh
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

## Accounts and deployment

The app can run locally without credentials or an external database. In development, demo accounts stay in that browser. Production builds without Supabase settings hide account controls.

To enable cloud accounts for a project you own, apply [the schema](supabase/schema.sql) in that project's SQL Editor, copy [.env.example](.env.example) to `.env.local`, and supply the project URL and public anon key. Set the same two variables in the deployment environment. Keep `.env.local` out of Git and use only the public anon key in the browser.

Vite builds the static site into `dist/` for deployment on Vercel.

## Third-party credits

The optional street lab (`/?lab=street`) uses the unmodified [Basis Universal v1.50.0 transcoder](https://github.com/BinomialLLC/basis_universal/tree/v1_50_0/webgl/transcoder/build) supplied by Three.js r187. The [credits](public/lab/street/basis/THIRD-PARTY.txt), [Apache 2.0 license](public/lab/street/basis/LICENSE.txt) and [Zstandard BSD license](public/lab/street/basis/ZSTD-LICENSE.txt) ship alongside the decoder.

The lab uses [Poly Haven](https://polyhaven.com/license) assets under CC0. The night sky is Modern Buildings Night. The surface textures are Asphalt 02, Concrete Pavement and Concrete Panels. The [asset script](scripts/lab/fetchStreetAssets.ts) lists the source files. Building and street furniture geometry comes from [procedural shapes](src/lab/street/shapes.ts).
