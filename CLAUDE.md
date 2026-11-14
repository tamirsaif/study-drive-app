# Road Trip Study Simulator

A browser study timer: you ride in the driver's seat of a self-driving car through a
stylized 3D city, and the car parks exactly when the timer ends.
Full plan: docs/PLAN.md. Work on one phase at a time.

## Stack

Vite, React, TypeScript (strict), Three.js, Zustand, Vitest, ESLint, Prettier.

## Architecture rules

- src/sim/ is pure TypeScript: no Three.js, no DOM, no React. It must run in Node tests.
- src/render/ draws sim state. No game logic in rendering code.
- src/ui/ is React only for menus and overlays; talk to the engine through the Zustand store.
- Trip progress is driven by the real clock (performance.now), never by counting frames.
- All randomness goes through the seeded RNG in src/sim/rng.ts.
- Units: meters, seconds, meters per second, radians. Convert only for display.

## Quality rules

- Every sim module gets Vitest tests. Pacing must park within ±2 s in all pacing tests.
- Run `npm run lint`, `npm run typecheck` and `npm test` before saying a task is done.
- Keep within the performance budget in docs/PLAN.md; keep the fps meter in dev builds.
- Prefer small, readable functions with short comments explaining the why.
- Don't add new dependencies without asking.

## Feel rules

- Calm over exciting: no sudden stops, sharp cut-ins or fast camera moves.
- Grounded, stylized realism: real proportions and physically based materials
  (wet asphalt, glass, concrete), with simple shapes. Detail comes from light,
  textures and shaders, not from triangles.
- Night is the hero look: neon, haze and wet reflections. Neon breathes slowly and
  never strobes or flashes.
- Effects must earn their cost: no full-screen effect beyond bloom, tone mapping
  and grading without a measurement in the lab (?lab=street).
