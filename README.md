# Study Drive

Study Drive is a browser-based study timer set in a 3D city. Choose a 5–180 minute session, then ride through Bayside while a self-driving car plans a route and aims to park when the timer ends. The trip ends with a route map, distance, and time studied.

![Night view of Bayside with the Explorer controls visible](docs/screenshots/study-drive-explorer.jpg)

![Completed study drive showing 25 minutes studied and the route taken](docs/screenshots/study-drive-trip-complete.jpg)

## Development

Use Node.js 22, as pinned in `.nvmrc`.

```sh
npm ci
npm run dev
```

Open the app at localhost port 5173. Use `/?speed=100` for a quick end-to-end drive or `/?explore` for the free camera and draw-call and triangle readout.

## How it works

| Layer                          | Responsibility                                                                                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Simulation](src/sim)          | Pure TypeScript for the seeded city and road graph, route planning, traffic, parking clearance, and pacing. Its tests run in Node without a browser or Three.js.                 |
| [Session and state](src/state) | A monotonic clock drives study time, excluding pauses. A Web Worker asks the session to catch up when animation frames are unavailable, while React reads state through Zustand. |
| [Rendering](src/render)        | Three.js draws the city, driver's cockpit, GPS, traffic, and weather from simulation state. Static geometry uses merged or instanced batches.                                    |
| [Interface](src/ui)            | React handles setup, drive controls, the trip summary, and optional account screens.                                                                                             |

The route planner extends trips with a seeded weighted walk, then commits to an A* route toward a parking spot. The speed controller adjusts to the remaining route and time. Simulation time advances in fixed steps so a late render frame can catch up without changing the result.

![Seeded road graph with lanes, nodes, highway interchanges, and parking](docs/screenshots/study-drive-road-graph.jpg)

## Validation

[GitHub Actions](.github/workflows/ci.yml) uses the lockfile and the Node version in `.nvmrc`. It runs these checks on pushes and pull requests:

```sh
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

### Timer accuracy

`npm run pacing:report` replayed **1,200 trips** across four durations (5, 25, 60, and 180 minutes), three route preferences, and 100 seeds spread over 10 generated cities. All 1,200 parked within ±2 seconds. The worst absolute error was **0.40 s**, the 95th percentile was **0.20 s**, and the mean signed error was **+0.19 s** (late).

The report measures simulated arrival time with seeded forced stops. The final minute is clear by design. The report does not measure browser scheduling or live traffic, which have separate checks. The session tests cover pause/resume, delayed updates without a renderer, and single delivery of a completed drive.

### Rendering audit

The renderer groups lane markings by map cell, so Three.js can skip off-screen paint. At the same bridge viewpoint, the total fell from **344,916 to 316,092 submitted triangles** (8.4% fewer), while draw calls rose from 57 to 61. The atlas renderer also skips shadow passes for its top-down tiles.

Across three interleaved cold-load rounds on cloud Chromium, median atlas capture fell from **29.27 s to 25.35 s**. Median time to the first WebGL draw went from 7.27 s to 7.08 s.

See the [benchmark results and reproduction steps](docs/PERFORMANCE.md) for draw calls, triangle counts, frame intervals, and loading measurements. The runs used Chromium with SwiftShader in the cloud. Hardware GPU performance still needs a separate measurement.

## Accounts and deployment

The app can run locally without credentials or an external database. In development, demo accounts stay in that browser. Production builds without Supabase settings hide account controls.

To enable cloud accounts for a project you own, apply [the schema](supabase/schema.sql) in that project's SQL Editor, copy [.env.example](.env.example) to `.env.local`, and supply the project URL and public anon key. Set the same two variables in the deployment environment. Keep `.env.local` out of Git and use only the public anon key in the browser.

Vite builds the static site into `dist/` for deployment on Vercel.

## Third-party credits

The optional street lab (`/?lab=street`) uses the unmodified [Basis Universal v1.50.0 transcoder](https://github.com/BinomialLLC/basis_universal/tree/v1_50_0/webgl/transcoder/build) supplied by Three.js r187. The [credits](public/lab/street/basis/THIRD-PARTY.txt), [Apache 2.0 license](public/lab/street/basis/LICENSE.txt) and [Zstandard BSD license](public/lab/street/basis/ZSTD-LICENSE.txt) ship alongside the decoder.

The lab uses [Poly Haven](https://polyhaven.com/license) assets under CC0. The night sky is Modern Buildings Night. The surface textures are Asphalt 02, Concrete Pavement and Concrete Panels. The [asset script](scripts/lab/fetchStreetAssets.ts) lists the source files. Building and street furniture geometry comes from [procedural shapes](src/lab/street/shapes.ts).
