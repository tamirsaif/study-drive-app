# Road Trip Study Simulator — Build Plan

Nov 13, 2026

## Overview

A browser-based study timer: you set a duration, sit in the driver's seat of a self-driving car, and ride through a stylized 3D city. The car arrives and parks exactly when the timer hits zero.

**The core experience, in order:**

1. Setup screen: pick a duration (e.g. 25, 50, 60, 90 min or custom), traffic, weather, time of day, route preference and radio station.
2. Press Start: you're in the driver's seat, looking out the windshield. The car pulls out and drives on its own.
3. The drive: calm, steady city driving. The dashboard GPS shows the route and the time left, which is the study timer.
4. Arrival: in the last minute the car slows, signals, and pulls into a parking spot right as the timer ends.
5. Trip complete: a summary (time studied, distance driven), then start another trip or take a break.

**Design principles (use these to settle arguments):**

- **Calm over exciting.** It runs in the background while you study. Nothing sudden, no near-misses, slow camera movement.
- **The arrival is the product.** Arriving exactly on time is the feature competitors don't have. It must always work.
- **Light on hardware.** It must run smoothly on a student laptop on battery with other tabs open.
- **Stylized, not realistic.** Low-poly with good lighting. Cheaper to build, faster to run, better mood.

**Goals for v1:**

- A deployed website anyone can open and use, with no account.
- Trips from 5 minutes to 3 hours that end within 2 seconds of the timer.
- 60 fps on a mid-range laptop with integrated graphics; 30 fps in low-power mode on weaker machines.
- Clean, well-tested code.

## Scope

The MVP is one city, one car and the timed trip, with enough atmosphere to feel good. Everything else waits until it's live and people are using it.

| Feature | MVP | Later |
| --- | --- | --- |
| Timer with exact arrival and parking | Yes |  |
| Driver's-seat camera with a simple interior | Yes | Chase cam, passenger window, top-down |
| Dashboard GPS showing route and time left | Yes |  |
| One procedurally laid-out city with a highway ring | Yes | More cities and styles |
| Route preference: normal / avoid highways / highways only | Yes |  |
| Traffic: off / light / heavy, with traffic lights | Yes | Pedestrians, buses |
| Weather: clear / rain / fog | Yes | Snow, thunderstorms |
| Time of day: morning / afternoon / sunset / night | Yes | Live day-night cycle during long trips |
| Ambient sound: engine, rain, wipers, turn signal | Yes |  |
| Built-in radio: 2-3 royalty-free stations | Yes | Spotify or YouTube linking |
| Pause / resume / end trip early | Yes |  |
| Trip history and totals saved in the browser | Yes | Accounts and cloud sync |
| Low-power mode | Yes |  |
| Pomodoro breaks as gas-station stops |  | Yes |
| Trip log map, streaks, achievements |  | Yes |
| Convoy mode with friends |  | Yes |
| Premium content, payments |  | Yes |

**Non-goals for the MVP:** manual driving, realistic physics, crashes, accounts or a backend, mobile-first design (it should load on a phone but desktop is the target), multiplayer, and photorealistic graphics.

## Tech stack

TypeScript, Vite and Three.js for the 3D world, with React only for the menus and overlays. It's all static files, so hosting is free.

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript (strict mode) | Catches bugs early; expected on resumes |
| Build tool | Vite | Fast dev server, simple config, good for static sites |
| 3D engine | Three.js | Most popular web 3D library; huge number of examples and docs |
| UI (menus, HUD overlay) | React | Industry-standard; keeps UI code separate from the 3D engine |
| Shared state between UI and engine | Zustand | Tiny store both React and plain TS can read and write |
| 3D assets | Kenney.nl low-poly city and car kits (CC0), loaded as .glb | Free, consistent style, no attribution needed |
| Audio | Web Audio API (directly, or the small Howler.js library) | Looping ambience, pitch changes, mixing |
| Tests | Vitest | Same config as Vite; fast |
| Linting and formatting | ESLint + Prettier | Clean, consistent code |
| Hosting | Cloudflare Pages, Vercel or Netlify (free tier) | Deploys automatically from GitHub |
| Analytics | Cloudflare Web Analytics or similar privacy-friendly option | Count users without cookie banners |

**Key rule: the engine doesn't depend on React.** The 3D simulation is plain TypeScript classes. React only renders menus and overlays and talks to the engine through the store. That keeps the simulation testable without a browser.

**Why not React Three Fiber?** It's great, but it mixes React and 3D code together. Keeping them separate is easier to reason about while you learn Three.js.

## Architecture

The app splits into a pure simulation (no graphics), a renderer that draws the simulation, and a React UI on top. The simulation is driven by the clock, not by frames.

**The layers:**

1. **Simulation (`src/sim/`)**: city layout, road graph, route planning, pacing, traffic, traffic lights. Pure TypeScript with no Three.js and no DOM. Given a seed, settings and a time, it says where everything is. Fully unit-testable in Node.
2. **Rendering (`src/render/`)**: Three.js scene, assets, camera, lighting, weather effects. Reads the simulation state each frame and draws it. Holds no game logic.
3. **Audio (`src/audio/`)**: ambience, car sounds and the radio. Reads simulation state (speed, weather, turn signal).
4. **UI (`src/ui/`)**: React components for setup, the overlay during a drive, and trip complete.
5. **State and storage (`src/state/`)**: the Zustand store plus localStorage for settings and trip history.

**Time-driven, not frame-driven.** The trip's progress is computed from the real clock (`performance.now()`), never by counting frames. Browsers slow or stop animation in background tabs, which students will do constantly. When the tab comes back, the car is simply where it should be by now and arrival still lands on time.

**Determinism.** Everything random takes a seeded random number generator. The same seed and settings always give the same city and route. That makes bugs reproducible and tests reliable.

**Suggested folder structure:**

```
road-trip-study/
  CLAUDE.md               # instructions for Claude Code
  docs/PLAN.md            # this plan, exported
  public/
    models/               # .glb assets (city tiles, cars, interior)
    audio/                # ambience loops, radio tracks
  src/
    main.tsx              # entry point
    sim/
      rng.ts              # seeded random numbers
      city/               # city layout generator (grid, tiles, blocks)
      roads/              # road graph, lanes, intersections
      routing/            # A*, route builder, route preferences
      pacing/             # timer-to-distance pacing and arrival
      vehicle/            # car motion along a path, turn signals
      traffic/            # AI cars, car-following, traffic lights
      trip.ts             # one trip: ties planner, pacing and vehicle together
    render/
      scene.ts            # renderer, scene, render loop
      cityMesh.ts         # builds instanced meshes from the city layout
      carInterior.ts      # dashboard, steering wheel, GPS screen
      camera.ts           # driver camera, head sway, look-ahead
      environment/        # sky, lights, time of day, fog, rain, windshield
      gpsScreen.ts        # draws the GPS map onto the dashboard texture
    audio/
      mixer.ts
      ambience.ts
      radio.ts
    ui/
      SetupScreen.tsx
      DriveOverlay.tsx
      TripComplete.tsx
    state/
      store.ts
      persistence.ts
    debug/
      topDownView.ts      # 2D map view of the graph and route for debugging
  tests/                  # Vitest tests, mainly for sim/
```

## Core systems

Eight systems make up the app. The route planner and pacing system is the heart of it and gets built and tested first.

### 1. City layout and road network

- **Grid city from a seed.** Start with a grid of blocks, for example 16 × 16 blocks of about 80 m each, which is roughly 1.3 km across. Randomly remove some road segments and merge some blocks so it doesn't look like a perfect grid. Assign districts (downtown with tall buildings in the middle, shops and apartments around it, houses and a park near the edge).
- **Highway ring.** A divided highway loop around the city with 4–6 on-ramps and off-ramps. Higher speed limit (90 km/h vs 45–60 km/h in the city).
- **Road graph.** Nodes are intersections and ramp points. Edges are road segments with: length in meters, speed limit, road type (local, arterial, highway), lane count, and lane centerlines as polylines.
- **Turn paths.** At each intersection, precompute a smooth curve (a Bezier or arc) for each allowed movement: straight, left, right. Disallow U-turns.
- **Parking spots.** Mark curbside spots along local streets and a few parking lots. These are possible destinations.
- Rendering uses this same layout: road tiles, sidewalks, and buildings placed on blocks with instancing.

### 2. Route planning and timer pacing (the heart)

The goal: the car keeps driving for exactly the chosen duration and parks at 0:00, whatever the duration, traffic or interruptions.

**Distance budget.** Target distance = cruise speed × duration, minus expected time at lights. Example: 60 min at an average 35 km/h is about 35 km. The city is only a few km wide, so the route has to wander and loop. That's fine; it feels like a scenic drive.

**Lazy route building.** Don't plan the whole route up front. Keep a planned route about 2–3 minutes of driving ahead of the car, and extend it as the car goes:

1. While plenty of time remains, extend the route with a **weighted random walk**: at each intersection, pick the next road, avoiding roads used recently, preferring interesting roads (waterfront, downtown) and respecting the route preference (avoid highways / highways only / normal).
2. When the remaining time drops to a few minutes, **commit to the final leg**: pick a parking spot whose shortest-path distance (A\*) roughly matches the remaining distance, and plan the exact path there. If none fits, add a short loop first.
3. The final leg ends in a parking maneuver: slow down, signal, pull to the curb or into a spot, stop.

**Speed controller.** Every update, compute: required average speed = remaining route distance ÷ remaining time. Drive at that speed, clamped between about 70% and 115% of normal cruise, and also limited by speed limits, curves, traffic and red lights. Small delays get absorbed automatically by driving slightly faster later.

**Re-planning.** If the car falls too far behind or ahead (for example in heavy traffic), adjust the final leg: pick a closer or farther parking spot, or add or remove a short loop. Final-leg changes must happen before the last \~60 seconds, so the arrival always looks smooth.

**Arrival profile.** Over the last 30–60 seconds the speed follows a smooth slowdown curve that ends at zero speed, exactly at the spot, exactly at 0:00. Target: within ±2 seconds.

**Pause.** Pausing freezes the trip clock and the car (it stays where it is; later it could pull over). Resuming continues from the same point. Ending early just stops and shows the trip summary.

### 3. Vehicle motion and the driver's seat

- **Path following.** The car's state is "distance along the current path". Position and direction come from sampling the path (lane lines plus turn curves). No physics engine.
- **Speed limits from geometry.** Slow down before tight turns based on curvature, and ease speed changes so it never jerks.
- **Turn signals.** Start blinking about 5 seconds before a turn; the sound and the dashboard arrow match.
- **Interior.** A simple low-poly dashboard, steering wheel, mirrors and A-pillars, modeled in Blender or built from basic shapes. The steering wheel rotates with the path's curvature.
- **Camera.** Fixed at head height in the driver's seat. Gentle head sway from acceleration and braking, a slight look into turns, and optional mouse-drag to look around (limited range, springs back).
- **GPS screen.** A small canvas drawn to a texture on the dashboard: top-down roads, the route line, the car arrow, and big text for time remaining. This doubles as the study timer.

### 4. Traffic and traffic lights

- **Traffic lights** at major intersections with simple timed phases. The player car stops for red; the pacing system absorbs the delay.
- **AI cars** do their own random walks on the same road graph. They use a standard car-following model, the Intelligent Driver Model (IDM), to keep a safe distance and stop at lights.
- **The player car uses the same following model**, so it slows behind traffic naturally.
- **Density settings:** off (0 cars), light (\~30), heavy (\~120, with lower cruise speeds). Exact numbers get tuned in the performance phase.
- **Calm rule:** no AI car ever cuts in sharply or stops suddenly in front of the player.
- Cars only need to exist near the player. Keep a pool and recycle cars that get far away.

### 5. Environment: time of day and weather

- **Time of day:** presets for sky color, sun angle, light colors and fog. At night, building windows and streetlights glow (glowing materials plus a soft bloom effect, not hundreds of real lights).
- **Rain:** falling-rain particles near the camera, wet road shine (lower roughness, reflections), darker sky, and an animated windshield effect: droplets that streak, cleared by moving wipers.
- **Fog:** scene fog with a lower view distance. This also helps performance.
- **Settings are fixed for the MVP trip**. A gradual day-to-night change during long trips comes later.

### 6. Audio

- Browsers block sound until the user clicks; the Start button unlocks audio.
- **Ambience:** engine hum (pitch follows speed), tire/road noise, rain on the roof, wipers, turn-signal click, a soft city background.
- **Radio:** 2–3 stations (for example lofi, jazz, ambient) of royalty-free tracks. Check each track's license and keep a credits file. Station switching on a dashboard button and in the overlay.
- **Mixer:** separate volume sliders for music and ambience, plus mute. Remember the levels.

### 7. UI screens

- **Setup screen:** duration (presets plus custom, 5–180 min), traffic, weather, time of day, route preference, radio station, and a Start button. A live 3D background of the parked car looks great here.
- **Drive overlay:** hidden by default and shown when the mouse moves. Shows pause/resume, end trip, volume, fullscreen and the time left. Keyboard shortcuts: Space to pause, F for fullscreen, M to mute.
- **Trip complete:** time studied, distance driven, a small map of the route, totals for today and this week, and buttons for a new trip or a 5-minute break.
- **Tab title** shows time left (for example "23:14 — Road Trip"), which is useful while studying in another tab.

### 8. Persistence

- **localStorage only** for the MVP: last-used settings, audio levels, trip history (date, duration, distance, completed or ended early) and totals.
- Store data with a version number so you can change the format later without breaking users' saved data.
- No accounts and no backend until there's a reason for them.

## Performance budget

The target is 60 fps on a laptop with integrated graphics, with a low-power mode for weaker machines and battery use. Measure from the first week, not at the end.

| Metric | Target |
| --- | --- |
| Frame rate (normal mode) | 60 fps on a mid-range laptop at 1080p |
| Frame rate (low-power mode) | Steady 30 fps |
| Draw calls per frame | Under 150 |
| Triangles on screen | Under 500k |
| First download | Under 15 MB, with a loading screen |
| Time to first frame | Under 5 seconds on a normal connection |
| Memory | Under 500 MB |

**How to hit it:**

- **Instancing and merged meshes:** draw all copies of a building, tree or streetlight in one draw call.
- **Only draw what's nearby:** hide or skip chunks of the city far behind the car; fog hides the cutoff.
- **Cap pixel ratio** at 1.5 (high-DPI screens otherwise render 4× the pixels).
- **One shadow-casting light** with a small shadow map that follows the car, or baked shadows.
- **Compress assets:** .glb with Draco or Meshopt compression, small shared textures.
- **Stop rendering in hidden tabs** (the simulation still follows the clock).
- **Low-power mode:** 30 fps cap, 75% resolution, no shadows, no bloom, fewer AI cars. Turn it on automatically if frame times stay slow for several seconds, and let the user toggle it.
- **Show an fps meter** (stats.js) in development builds from day one.

### Night street lab: results (November 2026)

**Question:** can the browser afford a grounded-realistic neon night city (wet streets, haze, tall towers, neon) instead of the stylized low-poly look? The lab at `?lab=street` builds one street that way: 480 m of four-lane road with two cross streets, about 70 buildings from 5 models, about 150 neon signs, lamps and props, a skyline, 15 moving cars, rain, bloom and colour grading. It reports its own cost on screen. The code is in `src/lab/street/` and isn't used by the real app.

**How it was measured:**
- **Machine and build:** an Apple M5 MacBook, production build (`npm run build`, then the `preview` launch config).
- **Screen size:** the viewport was set to 1920×1080. `?dpr=1` makes the lab behave like a plain 1080p laptop screen, and `?dpr=2` like a Retina screen.
- **Frame cost:** fps stops at the screen's 60 Hz, so it can't show headroom. Frame cost comes from `streetLab.benchmark()` in the browser console instead. It draws 60 frames back to back, waits until the GPU has finished, and divides. Each figure is the median of 3 runs.
- **Rejected method:** WebGL's GPU timer gave impossible numbers on Apple's Metal backend (21 ms per frame while holding 60 fps), so it isn't used.
- **Check:** at 2880×1620 with SSR, the benchmark says 21.7 ms per frame and the live counter showed 39 fps, which is consistent.

**Results at 1080p (`?dpr=1`), Apple M5:**

| Preset | Canvas | Reflections | ms / frame | Draw calls | Triangles | GPU memory (est.) |
| --- | --- | --- | --- | --- | --- | --- |
| high (MSAA 4×, 8 lights, grading) | 1920×1080 | off | 3.6 | 77 | 43k | 327 MB |
| high | 1920×1080 | fake streaks | 3.8 | 78 | 43k | 327 MB |
| high | 1920×1080 | SSR | 8.2 | 206 | 129k | 430 MB |
| medium (MSAA 2×, 4 lights, grading) | 1920×1080 | off | 2.3 | 77 | 43k | 232 MB |
| medium | 1920×1080 | fake streaks | 2.4 | 78 | 43k | 232 MB |
| medium | 1920×1080 | SSR | 6.5 | 206 | 129k | 335 MB |
| low (75% res, no MSAA, 2 lights, no grading, 30 fps cap) | 1440×810 | off | 0.7 | 76 | 43k | 97 MB |
| low | 1440×810 | fake streaks | 0.8 | 77 | 43k | 97 MB |
| low | 1440×810 | SSR | 2.7 | 175 | 119k | 155 MB |
| high, Retina screen (pixel ratio 1.5) | 2880×1620 | fake streaks | 8.1 | 78 | 43k | 662 MB |
| high, Retina screen | 2880×1620 | SSR | 21.7 (39 fps) | 206 | 129k | 893 MB |

**Other results:**
- **Rain:** it doesn't add measurable cost (the high, fake-streaks run with rain took 3.5 ms).
- **Download:** the lab adds 2.2 MB of assets: buildings.glb 0.33 MB, props.glb 0.02 MB and six WebP textures 1.9 MB. With the code (0.34 MB gzipped), the total is 2.6 MB.
  - The KTX2 decoder (0.25 MB) and the night HDRI (1.6 MB) are only downloaded if they're used, and by default they aren't.
- **Load time:** the first frame appears 0.6 s after opening the page from the local preview server. A 20 Mbit/s connection would add about 1 s for downloading.
- **GPU memory estimate:** it's a worst case, because WebP textures are unpacked to full size on the GPU. KTX2 would cut the texture share by about 4×.
  - Most of the 662 MB at Retina size is the half-float, multisampled render targets that the effects chain needs.

**Estimate for the weakest target (Intel Iris Xe), not yet measured:**
- **Basis:** a guess that the Iris Xe is roughly 3–5× slower than the M5 for this kind of fill-heavy scene.
- **Predicted cost:**
  - high with fake streaks: 11–19 ms
  - medium with fake streaks: 7–12 ms
  - low: 3–4 ms
  - SSR on high: 25–40 ms
- **What that would mean:** medium holds 60 fps, high is borderline, and SSR isn't usable.
- **To confirm:** open `?lab=street` on that laptop, switch presets in the panel, and run `streetLab.benchmark()` in the console.

**What we learned:**
1. **The look is affordable.** Geometry isn't the cost: 43k triangles and under 80 draw calls are far inside the budget, thanks to instancing (one draw call per model part, however many copies).
   - What costs time is pixels: resolution, multisampling and full-screen effects. The presets differ mainly in these.
2. **Fake wet reflections beat screen-space reflections (SSR).**
   - The streaks cost 0.1–0.25 ms. SSR adds 4–5 ms, triples the triangles and pushes draw calls to 206, over the 150 budget, because it redraws the reflective meshes into extra buffers.
   - SSR also can't reflect anything that's off screen, which is exactly where the neon above the street is. The fake streaks reflect every light.
3. **A reflection probe beats the downloaded HDRI.** Rendering our own street once at load gives reflections that match the scene, costs nothing per frame and downloads nothing.
   - The real night photo was far too bright for wet, shiny surfaces and washed the image out.
4. **Light pooling works.** 8 real lights shared among about 190 light sources looks fully lit, and handovers fade so lights never pop.
5. **High-DPI screens are the risk, not the scene.** The same high preset costs 2× the time and 2× the memory at pixel ratio 1.5. A pixel-ratio cap of 1.5 is still right, but high-DPI screens also need the memory budget below.

**Proposed budget update** (to replace the table above if we adopt this look):

| Metric | Current target | Proposed target | Lab result (M5, 1080p, medium) |
| --- | --- | --- | --- |
| Frame rate (normal mode) | 60 fps at 1080p | 60 fps at 1080p, **and under 12 ms per frame** with `benchmark()` on the target laptop (leaves room for the simulation, audio and garbage collection) | 2.4 ms |
| Frame rate (low-power mode) | Steady 30 fps | Unchanged | 0.8 ms per frame, capped at 30 fps |
| Draw calls per frame | Under 150 | Unchanged | 78 |
| Triangles on screen | Under 500k | **Under 300k** (the look comes from light and materials, not polygons) | 43k |
| First download | Under 15 MB | Unchanged; **street-scene assets under 5 MB** | 2.2 MB |
| Time to first frame | Under 5 s | Unchanged | 0.6 s (local) |
| Memory | Under 500 MB | Under 500 MB **at 1080p**. On high-DPI screens, drop MSAA to 2× when the canvas is above 1080p | 232 MB (est.) |
| Full-screen effects | Not set | **Bloom at half resolution, tone mapping and a LUT grade only; no SSR, SSAO or depth of field** | 3 passes |
| Real lights | Not set | **At most 8 pooled point lights plus the headlights**, with a constant count so shaders never recompile | 4 on medium |

**CLAUDE.md feel rules** (approved and applied in November 2026; they replace "Stylized low-poly, not realistic"):

```markdown
## Feel rules
- Calm over exciting: no sudden stops, sharp cut-ins or fast camera moves.
- Grounded, stylized realism: real proportions and physically based materials
  (wet asphalt, glass, concrete), with simple shapes. Detail comes from light,
  textures and shaders, not from triangles.
- Night is the hero look: neon, haze and wet reflections. Neon breathes slowly and
  never strobes or flashes.
- Effects must earn their cost: no full-screen effect beyond bloom, tone mapping
  and grading without a measurement in the lab (?lab=street).
```

**Default preset:** medium on integrated graphics, and high only if a first-run `benchmark()` comes in under 8 ms per frame. Switch to low automatically if frames stay slow for several seconds, as already planned.

### Bayside: the first ready-made city (November 2026)

A hand-designed night city you can pick on the setup screen ("Bayside"), next to the random city and your own. Its map is written out in `src/sim/city/presets/bayside.ts` in the same format the map editor uses, plus a few extras a random city doesn't have:

- **Water:** the sea to the north with a sandy cove, promenade, pier and lifeguard towers; a river to the south with a riverside walk.
- **The Skyline Bridge:** a tall bridge (14 m) from the highway straight up the main boulevard, with towers and cables framing the downtown skyline. Every trip of about 10 minutes or more drives in over it once (unless avoiding highways), so you always get that view.
- **Highway:** nine interchanges (three each on the south, east and west sides), forest on its outer side, exit signs over the lanes and speed-limit signs.
- **Details:** street-name signs at every crossing, blue signs to the landmarks, neon shop signs, shopfronts, benches and palms.
- **Look:** any time of day (morning, afternoon, sunset or night). Night is the neon look: thinner haze so the whole skyline shows, and no sun shadows (moonlight is too faint to show them). By day it uses the normal sun and sky with a 1400 m view.

Scenery is placed by the simulation (`src/sim/city/scenery/`, tested in `tests/sim/bayside.test.ts`) and drawn by `src/render/scenery/`. Measured in dev at 1280×720 on an Apple M5: the bridge view is 129 draw calls and 450k triangles; driving through town with light traffic, 124–144 draw calls.

### Cars and the driver's cabin (November 2026)

**Car types.** `src/sim/vehicles/catalog.ts` lists nine types (sedan, hatchback, crossover, SUV, pickup, van, luxury sedan, coupe, taxi) with real sizes, how common each is, and which of 15 paints each comes in. One random roll per car (`carStyleFromRoll`) fixes its type and paint, for parked cars and traffic alike.

**How they are drawn** (`src/render/cars/`):
- **Shape:** each type is a short table of cross-sections from nose to tail (`shapes.ts`). `carBody.ts` stretches a smooth skin over them and adds wheels, arches, lamps, grille, mirrors, window pillars, door gaps and a dark patch on the road underneath. About 550–700 triangles per car.
- **Far cars:** beyond about 130 m a car switches to a painted box with a glass box on top (under 40 triangles).
- **One draw call:** all types share a `THREE.BatchedMesh` (`fleet.ts`), which draws different shapes in a single call. Traffic costs 3 draw calls (bodies, tail lamps, headlamps) and all the parked cars cost 1, whatever the mix.
- **Paint and glass:** `carMaterial.ts` adds two things to the cheap matte material: only bodywork takes the car's paint colour, and shiny parts mirror the sky (a colour looked up from the direction a ray bounces, not a real reflection).

**The car you ride in** (`src/render/carInterior.ts`): a sedan built the same way, with a cabin that fits inside it: dashboard, a digital instrument cluster behind the wheel, a large centre screen showing the GPS and the timer, console, doors, pillars, roof and soft accent lighting. The fixed parts are glued into one mesh, so the cabin is about 6 draw calls (it was over 20).

**Measured** (dev build, 1280×720, Apple M5, light traffic, clear weather):

| View | Draw calls | Triangles |
| --- | --- | --- |
| Random city, afternoon, in town | 57–100 | 345k–400k |
| Bayside, night with rain, in town | 78 | 357k |
| Bayside, afternoon, whole 25-minute trip | at most 107 | 390k on average, 485k at the worst spot |
| Bayside, sunset, downtown | 124 | 446k |

**Shadows that only draw what's nearby** (`src/render/shadowCasters.ts`). To make shadows, the scene is drawn a second time from the sun, but only the area within 90 m of the car is used. Buildings, trees and traffic-light poles are instanced meshes, which are all-or-nothing: one nearby building meant all 1,500 were drawn again. Now those meshes don't cast shadows themselves. Each has a stand-in that holds only the copies whose shadow can reach the car's area, refreshed every 20 m of driving, on a layer that only the sun sees. Before this, Bayside by day peaked at 560k triangles on the approach to the Skyline Bridge (466k on average); the table above is after.

### Driving, parking and the map: polish (November 2026)

- **Parking without touching anyone.** `src/sim/routing/clearance.ts` sweeps the car's outline along each parking path and checks it against every parked car. Trips only start from, or end in, spots whose way in or out is clear. Forward parking into a curb gap needs the spot behind it empty, as in real life.
- **Parking lots.** Lots are laid out like real ones: a front lane along the street, then lanes going in with nose-in bays on both sides, painted lines, a surface at road level and a gap in the sidewalk for the driveway. About 3 trips in 10 may end in a lot. The car turns in, drives the lanes at 3.5 m/s and pulls into a free bay, with rounded turns (`roundCorners` in `geometry.ts`).
- **Steady steering.** Highway bends are chains of short straight pieces. The car's heading is now averaged over 6 m around it (`poseAt`), so the wheel holds one steady angle through a bend instead of twitching at each joint. Within a bend, the wheel's largest jump over 2 m fell from 1.4 to 0.2 radians.
- **More exploring.** The random walk drifts toward a far, little-visited part of the city and avoids streets it has already driven many times. In an hour's trip, repeated streets fell from about 35% to 24%.
- **A little faster.** Speed limits: local streets 45, arterials 60, highway 90, ramps 55 km/h. Allowed sideways acceleration in curves went from 3 to 3.5 m/s².
- **GPS and map.** The dashboard GPS redraws 30 times a second from a pre-drawn road picture (under 1 ms), and turns smoothly. The full map (Map button or G) shows the whole city, the road driven, the route ahead, the parking spot and the car live.
- **Bayside details.** By day, neon shop signs show their coloured glass letters instead of a black panel. Fountains have a visible pool, a jet, falling water and slow rings on the pool.

### Home screen, billboards and road polish (November 2026)

- **Study Drive home screen** (`src/ui/HomeScreen.tsx`). The app is now called Study Drive. It opens on the name and a Begin now button over a collage of pictures of the city. Begin now opens the setup on the same background:
  - a big timer dial (drag round the ring, the − and + buttons, arrow keys, or a preset), with the time you'll park;
  - the city, each choice with a little map of it (`src/ui/cityThumbnails.ts`);
  - the time of day, each with a picture of the skyline at that time;
  - route, traffic and weather, and cards for what's still coming (radio, car sounds, coffee breaks);
  - a Start bar that is always in reach.
- **Pictures from the city itself.** There are no image files: once per page, the 3D engine takes about a dozen pictures of the current city (`takePhotos` in `scene.ts`, viewpoints in `src/render/photoSpots.ts`) and hands them to React through `src/state/photos.ts`. That takes a moment while the home screen fades in.
- **Billboards** (`src/sim/city/billboards.ts`, drawn by `src/render/billboards.ts`): lit adverts for made-up brands, on flat roofs along the main streets and in V-shaped pairs on posts beside the highway, at least 150 m apart. Two draw calls for all of them.
- **Stadium.** Ribs round the wall, four gates, "BAY STADIUM" on the upper wall, a made-up home team (the Mariners) over the main gates, team banners and four floodlight towers.
- **Cars.**
  - The black rectangle under every car is now a soft shadow that fades out past the car's outline.
  - Windows are tinted see-through glass, with a simple cabin behind them (door panels, seats, headliner, dashboard).
  - Moving cars' wheels spin with their speed, and the front ones steer. The player's car does the same (visible in the chase view).
  - The glass, the shadows and the wheels are separate meshes, so traffic costs 5 draw calls (was 3) and parked cars 2 (was 1).
- **Turning like a car.** Other cars point from their rear axle to their front axle, both on the path (`TrackTable.pose`). Through a corner they swing round instead of spinning on the spot, and they tilt nose-up or nose-down on ramps.
- **Flyover ramps.** Ramps to the far side of the highway used to start climbing in the median and crossed the other carriageway only 1–4 m up, so cars drove through them. Now they leave from the right lane, climb beside the highway, and cross it at full height (`flyoverLine` in `highway.ts`, tested in `tests/sim/flyovers.test.ts`). Their decks are solid concrete with barriers, on piers that never stand on a road.
- **Steady steering on the big highway corners.** The corners were made of 33 m straight pieces, longer than the steering's 6 m smoothing, so the wheel rocked. They are now 4 m pieces, and the rocking fell from 0.26 to 0.02 radians.
- **Parking straight.** The heading smoothing used to reach back into the pull-in curve, leaving parked cars about 6.6° crooked. Now it shrinks near either end of the route, and pull-ins end with a short straight piece.
- **Measured** (dev build, Apple M5, Bayside, night, light traffic, a whole 25-minute trip): at most 145 draw calls, 392k triangles on average, and a peak of 504k on a few frames downtown and on the bridge approach (it was about 485k before). That's just over the 500k budget; the new parts add about 15–20k (ramp decks 8k, billboards 3k, traffic wheels 2k, stadium 1k).

### Ramps, bridge slope and building detail (November 2026)

- **No more driving through flyovers.** A flyover used to start climbing as soon as it left the highway, while it still overlapped the right lane, so cars drove through its rising deck. Now it stays at road level until its deck is clear of the lanes (`flatStart` / `flatEnd` on each edge, set by `setFlyoverFlats` in `highway.ts`, height from `liftAt` in `bridges.ts`), climbs beside the highway, and only crosses once a van fits underneath. `tests/sim/flyovers.test.ts` now checks the whole deck and its walls against every lane and turn, not just the ramp's middle line.
- **Proper flyover structure.** A thicker deck (1.5 m), a low concrete wall on each side with a kerb at its foot and a pale cap, and hammerhead piers. Walls are left out only where the ramp is still at road level beside other lanes. All in one draw call, about 12k triangles for Bayside's 18 flyovers (about 3k more than before).
- **Smooth bridge slopes.** On the Skyline Bridge and the flyovers, each lane dash used to lie flat, so the dashes stepped down the slope like stairs, and each 4 m piece of road was shaded on its own. Dashes now follow the slope, and the road surface gets smooth normals.
- **Building detail, all in the shader** (`buildingMaterial.ts`, no new triangles or textures): lap siding on houses, brick on apartments, stone panels on shops and offices, cladding lines on towers; window frames, sills, glazing bars and some curtains; rain streaks under sills, grime near the street and soft patches; and glass that mirrors the current sky, more strongly at a glancing angle. Fine detail fades with distance so nothing shimmers. At night the reflection is turned down so the lit rooms lead.

### People on the sidewalks (November 2026)

- **Pedestrians** (`src/sim/pedestrians/`). Up to 110 people walk the sidewalks near the car: more downtown and by shops and landmarks, fewer in the suburbs, a bit fewer in the morning and at night, and far fewer in rain or fog (`crowdFor` in `session.ts`). They keep to two lanes of the sidewalk (away from lamp posts and trees), turn round block corners, slow behind slower walkers, and sometimes stop for a while. Like the cars, they only exist round the player and appear out of sight.
- **Crossing the street.** At a zebra they sometimes cross: they step up to the curb, wait, then walk over. At a traffic light they only go when the cars on that street have red, with enough red left to reach the far side. Everywhere, no car may be on the zebra, booked to drive over it, or about to arrive (the traffic world answers this, `crossingClear` in `world.ts`). Once people are on a zebra, every car that would drive over it waits at its stop line, the player's car too, so nobody is ever driven into or braked hard for. In the final minutes the player's next turns are kept free, so the car still parks on time.
- **Zebras moved just past the stop line.** Zebras used to be painted where cars stop, so waiting cars stood on them. They now sit just past the end of the lanes, by the block's corner, behind a new white stop line (`src/sim/roads/crosswalks.ts`). Cars stop exactly where they did before, so traffic timing is unchanged.
- **How they look** (`src/render/people/`). Bodies are built in code from smooth rings with real proportions: about 1,750 triangles near the camera and about 300 further away. One shared shape plus a shader gives everyone their own build (shoulders, hips, girth, height) and outfit: T-shirts, shirts, hoodies, open jackets, coats and dresses; jeans, trousers, shorts and skirts; stripes, checks and printed tops; short or long hair, ponytails, buzz cuts, caps and beanies; backpacks and bags; trainers or dark shoes; and umbrellas in the rain. The walk (hips, knees, ankles, arm swing and a small bob) is animated in the vertex shader, standing people breathe and glance round, faces have a hint of eyes, brows and lips, and a soft shadow sits under each person. At night a warm fill keeps them from going black.
- **Cost.** 3 draw calls in all. People behind the camera or more than 140 m away aren't drawn. Measured on Bayside at night in heavy traffic (dev build, Apple M5): people added about 2k triangles on average and 7.8k at most; at most 135 draw calls. The city alone already peaks at about 509k on that drive, so the 500k budget still needs trimming elsewhere (city-wide instanced props, plants and traffic lights are drawn in full even when off-screen).
- **Tests.** `tests/sim/pedestrians.test.ts` checks every person at every step: on a sidewalk or zebra, never touched by a car, never crossing a street that has green. `tests/sim/pacing/trafficPedestrians.test.ts` re-runs the pacing promises (on time within ±2 s, calm late stops) with busy sidewalks. `tests/render/people.test.ts` covers the shapes and the mix of clothes.

### Natural walking, street stands and the explorer (November 2026)

- **People walk naturally.** The turning code had its angle the wrong way round, so people turned away from where they were going and ended up walking backwards; the corner arcs curled into the block and then jumped. Both are fixed. People now look a little ahead along their path, slow down and turn before a sharp change of direction (they never walk sideways or backwards), curve onto and off the zebras instead of turning on the spot, carry on the way they were going after crossing, and step back onto the sidewalk on a slant if they give up waiting. `tests/sim/pedestrians.test.ts` checks every step: no jumps, no spins, and always facing roughly the way they move.
- **Late-trip fixes found on the way.** From 20 s before the final minutes, people no longer start across the player's next turns, and the player's next light starts turning green (`soonUrgent` in `trip.ts`), so neither a crossing nor a red light begun just before can hold the car up once the final minutes start. In the final minutes people also don't start across a street that a car on the player's road ahead is about to use.
- **Street stands** (`src/sim/city/stands.ts`, drawn by `src/render/stands.ts`). Hot dog, coffee, ice cream and pretzel carts under striped umbrellas, green newsstands, flower and fruit stalls, café tables with parasols, bike racks and litter bins. Most are downtown and on shopping streets, some in parks and squares, a few cafés and bike racks on residential streets, none on suburban streets. They stand on the strip between the sidewalk and the buildings, facing the street, so the sidewalk stays free for walkers. Menu boards, kiosk windows and little bulbs glow warmly at night and never flicker. Tested in `tests/sim/stands.test.ts` (on their lot, clear of buildings, landmarks and each other, facing the street, same every time).
- **Cost.** All stands are one BatchedMesh plus one for their lit parts: 2 draw calls. Detailed shapes within 65 m, a few boxes up to 220 m (bins and bikes hide past 90 m). Measured in Bayside downtown at night (dev build): about 1–2k triangles on screen.
- **The explorer** (`?explore`, or "Explore the city (dev)" on the home screen in dev builds). The whole city with no trip: fly with W A S D / arrows, Q / E for down and up, drag to look, scroll to glide, Shift faster, Alt slower. The panel switches city, time of day, weather and people; jumps to street level, rooftops or an overview; flies to downtown, each landmark and the home screen's viewpoints; has a mini-map you click to fly to; and shows the camera's position (click to copy, for describing a spot to fix) and the frame's draw calls and triangles against the budget. Lights follow their schedule and people walk round the view (crossing on red only); there's no traffic.

### Park paths, satellite maps and a clean highway (November 2026)

- **Footpaths in every park** (`src/sim/city/parkPaths.ts`, drawn by `src/render/parkPaths.ts`). Parks, the pond park, the Ferris wheel's park and the fountain plazas each get a loop round the middle (round the pond, the wheel or the fountain), paths in from the middle of each side (two on long sides), and in big plain parks an S-shaped path across. Gravel with a stone edge (pale stone on plazas), round junctions, benches, and post lamps whose lanterns glow steadily at night. Trees and stands keep off the paths. One BatchedMesh for the paths, benches and posts plus one for the lanterns (2 draw calls); parks more than 350 m away aren't drawn.
- **People in the parks** (`walkers.ts`). Passing a way in, people may turn in, stroll the paths keeping right, stop at the path's edge to look at the fountain, pond or wheel, and leave by a way out after a while. Fountain plazas draw a crowd (about 30 people at once), and people linger there longest. The pool of people grew from 110 to 160. In the explorer, people now refill round the view after a fly-to.
- **Lights and zebras.** A light turning green early for the player (final minutes) now waits until people already on its zebra are across, and people don't start across a street whose light is being turned early. Found by the new tests.
- **Satellite maps** (`takeSatellite` in `scene.ts`, `src/state/satellite.ts`). Once per city, a moment after the page shows, the engine photographs the city straight down in clear afternoon light, tile by tile (about 2 pixels per meter, up to 4096 pixels). The full map (Map button or G), the explorer's mini-map and the dashboard GPS draw it under the route, with a dark outline round the route so it stands out. The GPS dims it a little.
- **A clean highway** (`cityMesh.ts`). The highway is now one continuous surface round the whole ring. Before, each direction stopped short at every on- and off-ramp, leaving strips of grass in the middle and on the shoulders. Ramps use the same asphalt (no lighter patches). A concrete barrier runs down the middle (the lamps stand on it), with a solid yellow line each side of it and a solid white line along the outer edge, broken where ramps join. Ramp decks no longer reach below the ground. `tests/sim/highwayMedian.test.ts` checks that nothing at road level crosses the barrier.
- **Dashboard.** The battery gauge reads 100% (500 km).
- **Measured** (dev build, Apple M5, Bayside, night, heavy traffic, a whole 25-minute trip at 10× speed): at most 133 draw calls, 455k triangles on average, peak 482k. Before the paths and barrier were trimmed, another night drive peaked at 557k, so some routes may still go over the 500k budget. The known trim candidate stays the same: city-wide instanced props (about 110k triangles in that frame, shadow pass included).

### Rendering audit

The browser audit grouped lane markings into 600 m cells for frustum culling and removed the shadow pass from satellite-map capture. At the fixed Skyline Bridge viewpoint, submitted triangles fell from 344,916 to 316,092 and draw calls rose from 57 to 61. The [audit measurements](PERFORMANCE.md) include two downtown viewpoints, frame intervals, loading, and reproduction steps. The headless SwiftShader results describe software rendering on the cloud machine. The laptop GPU targets still need hardware measurements.

## Build phases

Ten phases, each ending in something you can run and see. Each phase is one or a few Claude Code sessions plus your review.

### Phase 0: Project setup

- [x] Create the GitHub repo and the Vite + React + TypeScript project
- [x] Add Three.js, Zustand, Vitest, ESLint, Prettier
- [x] Create the folder structure from the Architecture section
- [x] Add CLAUDE.md and docs/PLAN.md
- [x] Render a spinning cube with an fps meter
- [x] Connect the repo to Vercel so every push deploys

**Done when:** the cube shows on a public URL.

### Phase 1: City layout and road graph

- [x] Seeded random number generator
- [x] Grid city generator with removed segments, merged blocks and districts
- [x] Highway ring with ramps
- [x] Road graph with lengths, speed limits, road types and lane centerlines
- [x] Intersection turn curves
- [x] Parking spots
- [x] Debug top-down 2D view showing roads, nodes and parking spots
- [x] Tests: graph is fully connected, no dead ends, the same seed gives the same city

**Done when:** the debug view shows a believable city map, and tests pass.

### Phase 2: Route planning and pacing (the most important phase)

- [x] A\* shortest path on the road graph
- [x] Weighted random walk with route preferences and avoiding recent roads
- [x] Lazy route extension and the final-leg commit
- [x] Speed controller and arrival slowdown curve
- [x] Re-planning when too far ahead or behind
- [x] Headless trip simulator that runs a whole trip in milliseconds (fake clock)
- [x] Tests: across 100 seeds and durations of 5, 25, 60 and 180 min, every trip parks within ±2 s, with each route preference, with random delays injected
- [x] Debug view animates a dot driving the route at 60× speed

**Done when:** all pacing tests pass and the debug dot always parks on time.

### Phase 3: Driving in 3D

- [x] Grey-box 3D city built from the layout (simple boxes and flat roads)
- [x] Car follows the route in 3D with smooth turns
- [x] Driver camera with head sway and look-ahead
- [x] Simple interior with a rotating steering wheel
- [x] Turn signals (visual)

**Done when:** you can watch a full 5-minute trip from the driver's seat, ending parked.

### Phase 4: Timer, screens and saving

- [x] Setup screen with all MVP settings
- [x] Drive overlay with pause, resume, end, fullscreen and shortcuts
- [x] GPS screen on the dashboard with route and time left
- [x] Tab title countdown
- [x] Trip complete screen with stats and route map
- [x] localStorage for settings, audio levels and trip history
- [x] Correct behaviour when the tab is hidden for minutes, then shown again

**Done when:** a full study session works end to end, including background tabs.

### Phase 5: Art pass

- [x] Replace grey boxes with low-poly buildings, props and parked cars (built in code instead of Kenney models; see Phase 5 notes in the commit)
- [x] Improved interior model
- [x] Sky, sun, lighting and fog presets for each time of day
- [x] Night: lit windows, streetlights, headlights, soft bloom
- [x] Instancing and chunk hiding so performance stays on budget (day: 60 fps, 85 draw calls, 290k triangles; bloom cost at sunset/night still to be measured in Phase 8)

**Done when:** a screenshot looks good enough to post.

### Phase 6: Weather and audio

- [x] Rain particles, wet roads, windshield droplets and wipers
- [x] Fog preset
- [ ] Ambience: engine, road, rain, wipers, signal click
- [ ] Radio with 2–3 stations, credits file, volume mixer

**Done when:** a rainy night drive with the radio on feels cozy.

### Phase 7: Traffic

- [ ] Traffic lights with timed phases
- [ ] AI cars with random walks and IDM car-following, pooled and recycled
- [ ] Player car follows and stops at lights; pacing still lands on time
- [ ] Off / light / heavy settings
- [ ] Tests: pacing still parks within ±2 s in heavy traffic
- [ ] Final-minute rule from Phase 2: nothing may stop the player car in the last 60 s (lights stay green for it, AI cars never block it), and stops in the last 2.5 min are kept short. Pacing can absorb any delay before that, but not a long stop at the very end without speeding.

**Done when:** heavy traffic looks believable and arrival is still exact.

### Phase 8: Performance and polish

- [ ] Profile on a weak laptop; hit the performance budget
- [ ] Low-power mode with automatic switching
- [ ] Loading screen and asset compression
- [ ] Check on Chrome, Firefox, Safari and Edge, and that it at least loads on a phone
- [ ] Small details: smoother camera, sound fades, settings remembered

**Done when:** all budget targets are met on your weakest test machine.

### Phase 9: Launch

- [ ] Name, domain, favicon, page title and a social preview image
- [ ] Analytics and a simple feedback link
- [ ] README with a GIF, how it works, and the tech stack
- [ ] Record 15–30 second clips (the arrival at 0:00 is the best one)
- [ ] Post to Reddit communities and TikTok; collect feedback

**Done when:** strangers are using it and you have numbers for your resume.

## Testing

Automated tests cover the simulation, where correctness matters most; visuals are checked by eye with a short checklist.

- **Unit tests (Vitest)** for `src/sim/`: random generator, city generator, road graph, A\*, random walk, speed controller.
- **Pacing tests:** the headless trip simulator runs hundreds of full trips with a fake clock across seeds, durations (5–180 min), route preferences, traffic levels and injected delays (pauses, long red lights, a hidden tab). Every trip must park within ±2 s. These run on every push.
- **Determinism tests:** the same seed and settings produce the same city and the same route.
- **Manual checklist before each deploy:** start a 5-min trip, pause and resume, hide the tab for 2 minutes, switch weather and time of day, change radio and volume, end early, check the trip-complete screen.
- **Performance check:** the fps meter on your weakest machine after every art or traffic change.
- **CI:** a GitHub Actions workflow runs lint, type-check and tests on every push; deployment only happens if they pass.

## Deployment and launch

The site is static files on a free host, deployed automatically from GitHub; the only likely cost is a domain at about $10–20 a year.

- **Hosting:** Cloudflare Pages, Vercel or Netlify, connected to the GitHub repo. Every push to `main` deploys; other branches get preview links.
- **Domain:** buy one once you've chosen a name. Keep it short and easy to say.
- **Caching:** long cache times for models and audio (file names include a content hash), so return visits load almost instantly.
- **Analytics:** a privacy-friendly tool to count visitors, trips started and trips completed. Completed trips and total hours studied are your best resume numbers.
- **Feedback:** a small "Send feedback" link to a form.
- **Launch:** post short clips of the arrival moment and a rainy night drive. Good places to share: r/GetStudying, r/productivity, r/InternetIsBeautiful, r/threejs (for the tech crowd), TikTok and YouTube Shorts. Reply to every comment in the first few days and keep a list of requests.

## Open decisions for you

These are your calls. The plan assumes the defaults shown; change any you disagree with before starting.

| Decision | Default in this plan | Alternatives |
| --- | --- | --- |
| Product name | Not chosen yet | Pick before Phase 9 |
| UI framework | React for menus only | No framework (plain TS), or React Three Fiber for everything |
| City style for v1 | Mixed: downtown, shops, houses, park | Neon night city, small coastal town |
| Duration range | 5–180 min | Cap at 120 min for the MVP |
| Pause behaviour | Car freezes in place | Car pulls over to the curb |
| Radio source | 2–3 royalty-free stations | Ambient only for the MVP; add music later |
| Mobile | Loads, not optimized | Fully supported from launch |

## After the MVP

Once people are using it, add features in roughly this order, guided by what users ask for.

1. **Pomodoro breaks as gas-station stops:** the car pulls into a station for the break, then drives on.
2. **Trip log and streaks:** a map of every route you've driven, weekly hours, streaks.
3. **More cities and vibes:** neon night city, coastal town, snowy mountain village.
4. **More camera views:** passenger window, chase cam, top-down.
5. **Live day-night cycle** during long trips.
6. **Accounts and cloud sync** (needed for paid features and multiple devices).
7. **Convoy mode:** study with friends, driving together.

**Monetization (later, but plan for it now):**

- **Freemium:** the core stays free; premium unlocks extra cities, weather, cars, radio stations, full stats and custom Pomodoro settings.
- **Cosmetics:** car models, interior decorations and dashboard items as small one-time purchases.
- **Ads only on menus and the trip-complete screen, never during a drive.**
- **Sponsorships:** a car brand's model, a sponsored city, study-related brands.
- **Desktop version** (for example on Steam) with offline mode and higher graphics.

**Hooks to build into the MVP so this is easy later:** store cities, cars, weather and stations as data definitions rather than hard-coded logic, keep a single `isUnlocked()` check for content, and keep the saved-data format versioned.
