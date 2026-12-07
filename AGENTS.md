# AGENTS.md: Study Drive

Instructions for any coding agent working in this repository (Codex, Claude Code or
others). Read this first, then [HANDOFF.md](HANDOFF.md) for the current state and
[ROADMAP.md](ROADMAP.md) for what to do next. The full design plan and the measured
history of each feature are in [docs/PLAN.md](docs/PLAN.md). [CLAUDE.md](CLAUDE.md) holds the
same rules for Claude Code; keep the two in step if you change either.

## What this project is

**Study Drive** (the repo and npm package are still called `road-trip-study`) is a
browser study timer. You set a study time, then ride in the driver's seat of a
self-driving car through a 3D city. The car parks exactly when the timer ends
(within ±2 seconds). It's meant to run calmly in the background while you study.

Keep explanations concise and code readable.

## Technology stack

| Layer                    | Choice                                                                 |
| ------------------------ | ---------------------------------------------------------------------- |
| Language                 | TypeScript, strict mode (`typescript ~6.0`)                            |
| Build / dev server       | Vite 8                                                                 |
| 3D                       | Three.js 0.187 (no React Three Fiber)                                  |
| UI                       | React 19, only for menus and overlays                                  |
| Shared state             | Zustand 5 (`zustand/vanilla` stores, read in React with `useStore`)    |
| Accounts and cloud data  | Supabase (`@supabase/supabase-js` 2.119.0, pinned exactly)             |
| Tests                    | Vitest 5, running in plain Node (`environment: 'node'`)                |
| Lint / format            | ESLint 10 (typescript-eslint, react-hooks, react-refresh) + Prettier 3 |
| Dev fps meter            | stats.js                                                               |
| Asset tooling (dev only) | `@gltf-transform/*` for the street lab's assets                        |
| Hosting                  | Vercel, auto-deploys from `main` on GitHub (static site, `dist/`)      |
| CI                       | GitHub Actions (`.github/workflows/ci.yml`)                            |
| Node                     | 22 or newer (`.nvmrc` = 22)                                            |

## Commands

```bash
npm install          # install dependencies
npm run dev          # dev server on http://localhost:5173 (fps meter shown)
npm test             # all Vitest tests (~750 tests, ~40 s locally)
npm run lint         # ESLint
npm run typecheck    # tsc -b --noEmit
npm run format       # Prettier, rewrite files
npm run format:check # Prettier, check only (CI runs this)
npm run build        # type-check + production build into dist/
npm run preview      # serve the production build
npm run pacing:report  # long pacing report (vitest.report.config.ts, tests/report/)
npm run lab:fetch      # download raw street-lab assets into assets-src/ (ignored by git)
npm run lab:build      # build them into public/lab/
```

CI runs, in order: `npm ci`, `lint`, `format:check`, `typecheck`, `test`, `build`.
All must pass. Some heavy sim tests have hit CI's time limit before (see the git log).
Keep new tests fast: use fewer seeds or shorter trips, and put long sweeps in
`tests/report/`.

**Before saying a task is done**, run `npm run lint`, `npm run typecheck` and
`npm test`, plus `npm run format:check`. For anything visible, check it in the
browser too.

### Useful URLs (dev server)

| URL            | What it opens                                                                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`            | The study app: home → setup → drive → trip complete → break                                                                                                     |
| `/?speed=100`  | Runs trip time 100× faster (1–600 allowed), for testing whole trips                                                                                             |
| `/?seed=7`     | Seed for the random city (only used if the random city is chosen; it's currently closed, see HANDOFF)                                                           |
| `/?debug=map`  | 2D top-down debug map of the road graph and a trip (allowed in production)                                                                                      |
| `/?editor`     | Map editor for designing your own city (lazy-loaded)                                                                                                            |
| `/?explore`    | Explorer: fly around the whole city with no trip, with a draw-call/triangle readout                                                                             |
| `/?lab=street` | Night street lab: performance experiment, not used by the real app. `?dpr=1/2` sets the pixel ratio; `streetLab.benchmark()` in the console measures frame cost |

## Architecture

```
src/
  sim/        Pure TypeScript simulation: city, roads, routing, pacing, traffic,
              pedestrians, weather timing. No Three.js, no DOM, no React. Runs in Node.
    rng.ts            seeded random numbers (ALL randomness goes through this)
    geometry.ts       vectors, polylines, roundCorners
    city/             city generator, Bayside preset (presets/bayside.ts), scenery,
                      billboards, stands, park paths, city plans from the editor
    roads/            road graph, highway ring and flyovers, bridges, turns,
                      parking spots and lots, crosswalks
    routing/          A*, weighted random walk, route planner, parking clearance
    pacing/           speed controller that makes the car arrive on time
    trip/             Trip (ties everything together), TripClock, headless simulator
    traffic/          AI cars (IDM car-following), junctions, traffic lights, TrafficWorld
    pedestrians/      sidewalk network and walkers
    vehicle/, vehicles/  pose along a path, turn signals, car catalog
    weather/          windshield drops and wiper timing
  render/     Three.js: draws sim state. No game logic. scene.ts is the main engine.
  ui/         React screens and overlays (HomeScreen, DriveOverlay, TripComplete,
              BreakScreen, FullMap, CityEditor, Explorer, DebugMap, StreetLab)
    account/  account menu, sign-in/sign-up dialog, dashboard
  state/      Zustand stores and app wiring
    session.ts        the app flow (setup → driving → complete → break), clocks, saving settings
    app.ts            creates the one session for the page (city, clocks, ticker, tab title)
    persistence.ts    localStorage settings, versioned (SAVE_VERSION = 1)
    account/          accounts: backend interface, Supabase + demo backends, store, stats
  editor/     map editor logic
  lab/street/ night street lab (experiment, isolated from the app)
  debug/      top-down debug view
  lib/        formatting helpers
tests/        Vitest tests, mirroring src/ (sim/, state/, render/, editor/, lab/, lib/)
  report/     long reports run by `npm run pacing:report`, not by `npm test`
supabase/schema.sql  database table and row-level security for drives
docs/PLAN.md         the full plan, measurements and feature notes
public/              favicon, street-lab assets (public/models and public/audio are empty)
scripts/lab/         street-lab asset download and build scripts
```

**How a drive runs:** `state/app.ts` builds one `Session` per page. The session owns a
`Trip` from `src/sim/trip/trip.ts` and a `TripClock`. A Web Worker ticks the session
about once a second, even in hidden tabs. That's what finishes trips and keeps the tab
title counting while you study in another tab. The renderer (`render/scene.ts`) asks
the session for the trip time every frame and draws the sim state for that time.
React screens read `session.store` and call session actions.

## Rules you must follow

### Architecture rules

- `src/sim/` is pure TypeScript: no Three.js, no DOM, no React. It must run in Node tests.
- `src/render/` draws sim state. No game logic in rendering code.
- `src/ui/` is React only for menus and overlays. It talks to the engine through Zustand
  stores (`session.store`, `account.store`, `driveStore`, `photoStore`), not directly.
- Trip progress is driven by the real clock (`performance.now`), never by counting frames.
- All randomness goes through the seeded RNG in `src/sim/rng.ts`. The same seed and
  settings must always give the same city and route.
- Units: meters, seconds, meters per second, radians. Convert only for display.
- Keep saved data versioned and parse everything read back field by field, falling back
  to defaults (see `persistence.ts`).

### Quality rules

- Every sim module gets Vitest tests. Pacing must park within ±2 s in all pacing tests.
- Run lint, typecheck and tests before saying a task is done.
- Stay within the performance budget in `docs/PLAN.md`: under 150 draw calls and under
  500k triangles per frame, 60 fps on a mid-range laptop. Keep the fps meter in dev
  builds. When you change visuals or traffic, measure with the explorer (`?explore`)
  and write the numbers in `docs/PLAN.md`.
- Prefer small, readable functions with short comments that explain _why_.
- **Don't add new dependencies without asking the owner.** Pin new ones to a version
  that has been out for at least two weeks.

### Feel rules

- Calm over exciting: no sudden stops, sharp cut-ins or fast camera moves.
- Grounded, stylized realism: real proportions and physically based materials (wet
  asphalt, glass, concrete), with simple shapes. Detail comes from light, textures and
  shaders, not from triangles.
- Night is the hero look: neon, haze and wet reflections. Neon breathes slowly and never
  strobes or flashes.
- Effects must earn their cost: no full-screen effect beyond bloom, tone mapping and
  grading without a measurement in the lab (`?lab=street`).

### Secrets and accounts

- Never commit real credentials. Supabase settings go in `.env.local` (ignored by git);
  `.env.example` lists the names with empty values.
- Only the public `anon` key may be used in the browser. Never use or ask for the
  `service_role` key in this app.
- Never create external accounts (Supabase, Vercel, analytics) yourself. Ask the owner.

### Working with the owner

- **Commit or push only when asked.**
- Work one feature or phase at a time. Propose a short plan in plain language before
  large changes, and wait for their choice when there's a real decision to make.
- Report honestly: say what you checked in the browser, what you only tested, and what
  you didn't verify.
- Use the conventions you see: commit messages are a short summary line, then a
  bulleted body in plain English.

## Things that are easy to get wrong

- **The pacing promise is the product.** Any change to routing, traffic, pedestrians,
  speeds or parking can break "park within ±2 s". Run the pacing tests
  (`tests/sim/pacing/`) and keep the final-minutes rules: nothing may hold the
  player's car in the last minutes.
- **Tests run in Node.** Nothing under `src/sim/` or `src/state/` that tests import may
  touch `window` at import time. Browser-only wiring lives in `state/app.ts` and
  `state/account/accountApp.ts`.
- **Hidden tabs.** Browsers throttle timers and stop drawing frames in hidden tabs. The
  Web Worker ticker and clock-driven sim handle this; don't move trip logic into the
  render loop.
- **Instanced and batched meshes** are how the budget is met. Adding a separate mesh
  per object will blow the draw-call budget.
- **React Compiler lint rules** are on (`react-hooks` v7, e.g. `react-hooks/purity`).
  Don't call `Date.now()` during render; use a `useState` initializer or an effect.
