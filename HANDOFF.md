# HANDOFF.md: project state as of 6 December 2026

This is a hand-over from Claude Code sessions to the next coding agent. It describes
what exists, what works, what doesn't and why things are the way they are. Rules and
commands are in [AGENTS.md](AGENTS.md); next steps are in [ROADMAP.md](ROADMAP.md).

The labels used below:

- **Verified**: tested by automated tests and/or checked by hand in the browser in a past session.
- **Untested**: the code exists but hasn't been run in this situation.
- **Planned**: not built.

## Update — 24 December 2026

- Multi-account isolation was checked manually.
- Password recovery now handles the Supabase recovery event and provides a new-password
  and confirmation form, with validation and cancellation. Store tests cover success,
  failure and account switching. The live recovery email round-trip still needs testing.
- Drive reads and writes now carry the expected user ID. Failed saves are discarded
  on account switching rather than carried into another account.
- The historical notes below reflect the earlier 6 December handoff; where they conflict,
  use this update.

## 1. Vision and intended functionality

From [docs/PLAN.md](docs/PLAN.md) (written 13 Nov 2026):

1. **Setup:** pick a study time (5–180 min), city, time of day, weather, traffic and
   route. A radio station was also planned.
2. **Drive:** sit in the driver's seat of a self-driving car that drives calmly through
   a 3D city. The dashboard GPS shows the route and the time left, which is the study timer.
3. **Arrival:** in the final minute the car slows, signals and parks **exactly when the
   timer hits 0:00** (within ±2 s). This is the core selling point and must always work.
4. **Trip complete:** time studied, distance, a map of the route, then a new trip or a
   5-minute break.

Design principles: calm over exciting; the arrival is the product; light on hardware
(student laptops on battery); clean, testable code.

Later ideas (after the MVP): Pomodoro breaks as gas-station stops, trip log and streaks,
more cities, more camera views, a live day-night cycle, accounts and cloud sync, convoy
mode with friends, and a freemium model (premium cities, cars and stations, cosmetics,
ads only on menus).

The plan's original scope said "no accounts or backend for the MVP". **The owner has
since chosen to add accounts with Supabase** (see section 6).

## 2. Fully implemented features

All of these were verified by tests and checked in the browser in past sessions, unless
a note says otherwise. Plan phases 0–5 and 7 are done. Phase 7's checkboxes in
PLAN.md are not ticked, but the work is complete (commit `3a70b58`).

**Simulation (`src/sim/`)**

- Seeded city generator: grid with removed segments, merged blocks, districts, a
  highway ring with ramps, flyovers that clear traffic, and bridges.
- Road graph with lengths, speed limits (local 45, arterial 60, highway 90, ramps
  55 km/h), lane centerlines and turn curves.
- Parking: curb spots and parking lots with bays. A clearance check sweeps the car's
  outline, so the car never touches parked cars.
- Route planning: A\*, a weighted random walk that drifts toward unexplored areas,
  lazy route extension, a final-leg commit to a parking spot, and route preferences
  (Mixed, City only, Highway).
- **Pacing:** a speed controller plus re-planning makes every trip park within ±2 s.
  This is tested over many seeds, durations (5–180 min), traffic levels and injected
  delays. A headless trip simulator runs whole trips in milliseconds.
- Traffic (Phase 7): AI cars using IDM car-following, junction booking (no cut-ins),
  timed traffic lights with a green wave, and off / light (30) / heavy (120) levels.
  Final-minutes rules: in the last ~150 s the player's lights are pre-empted to green
  and its turns are reserved, so nothing holds the car up at the end.
- Pedestrians: up to 160 people on sidewalks and park paths. They cross at zebras
  only when it's safe, and cars wait for them. Their numbers vary by district, time of
  day and weather.
- **Bayside**, a hand-designed preset city (`src/sim/city/presets/bayside.ts`): beach,
  pier, river, the Skyline Bridge, stadium, Ferris wheel, fountains, nine highway
  interchanges, signs, billboards and street stands.
- Rain and fog timing for the windshield drops and wipers.

**Rendering (`src/render/`)**

- Driver's-seat camera with head sway and look-ahead, drag to look around, and a chase view.
- A modern sedan cabin: rotating steering wheel, instrument cluster, and a centre screen
  showing the GPS map and timer. It turns smoothly and draws over a satellite picture.
- Nine car types drawn with a BatchedMesh, with spinning and steering wheels, and soft
  shadows under cars.
- Time of day (morning, afternoon, sunset, night), bloom, lit windows, neon, shader-based
  building detail, rain (particles, wet roads, windshield drops and wipers) and fog.
- People with shader-animated walking and varied outfits, all in 3 draw calls.
- Home-screen photos and satellite maps taken by the engine itself. There are no
  image files.

**UI and app flow (`src/ui/`, `src/state/`)**

- Home screen ("Study Drive", Begin now), then the setup: timer dial, city cards, time
  of day, route, traffic and weather, and a Start bar.
- Drive overlay with pause/resume, end trip (with confirm), fullscreen, the full map
  (Map button or G) and shortcuts (Space, F, M, G). The tab title shows the time left.
- Trip complete (stats and route map), and a 5-minute break screen.
- Hidden tabs: a Web Worker ticks the session about once a second, so trips finish on
  time while you're in another tab.
- Settings are saved in localStorage (`roadTripStudy` key, version 1).
- Dev tools: `?debug=map`, `?explore`, `?lab=street`, `?speed=N`.
- Map editor (`?editor`): design your own city, saved in localStorage. It is verified
  in older sessions, but driving your own city is currently closed (see section 3).

**Accounts and dashboard (commit `2c2cdc1`)**

- Sign up (name, email, password of 8+ characters), sign in, sign out, and a password
  reset email (Supabase only).
- An account button in the top-right of the home screen, with a menu: My dashboard,
  Sign out.
- Finished drives of 60 s or more are saved to the signed-in account. A drive finished
  while signed out is kept in memory and saved if you sign in from the trip-complete
  screen. It's lost on page reload.
- Dashboard: study time today, this week and all time; current and best streak (a day
  counts with ≥5 min studied); bars for the last 7 days; "your usual drive" (most-used
  settings, with a "Use these" button that applies them); and the 30 most recent drives.
- **Verified with the demo backend only** (browser test, 26 Nov 2026): sign-up with
  validation, a sped-up 25-min drive saved, the dashboard correct, sign-out working,
  no console errors. Covered by `tests/state/account/*` (11 tests) and a session test.
- **Untested against a real Supabase project.** No project has been created and no keys
  have been set up. The Supabase code follows the documented supabase-js v2 API, but it
  has never run.

## 3. Partially implemented

- **City choice.** The code supports three cities: `bayside`, `random` (seeded grid) and
  `mine` (from the editor). Since commit `2608779`, **only Bayside is open**
  (`OPEN_CITIES` in `src/state/app.ts`). The other two show "Coming soon" on the setup
  screen, and a saved choice of another city falls back to Bayside. The code for them
  still works; this was a product decision, not a bug.
- **Map editor** (`?editor`, `src/editor/`, `src/ui/CityEditor.tsx`). It exists and
  saves a plan, but it isn't reachable from the app's UI while "My city" is closed.
- **Audio settings with no audio.** `Settings` has `radio`, `volume` and `muted`, and the
  M key toggles `muted`, but no sound plays. `src/audio/`, `public/audio/` and
  `public/models/` are empty. The setup screen shows Radio and Car sounds as
  "Coming soon".
- **Old trip history in localStorage.** `persistence.ts` still has the `history`
  field and `TripRecord` type. `createSession` clears any saved history on load, and
  nothing writes to it. History now lives only in accounts (`DriveRecord`). Don't
  revive the localStorage history without asking (see section 6).
- **Performance budget.** Draw calls are under 150. Triangles average about 390–455k but
  **peak at 482–557k** on some Bayside night drives, over the 500k target. The known trim
  candidate is city-wide instanced props (about 110k triangles in a bad frame, including
  the shadow pass). Measured only on an Apple M5; never on a weak laptop.

## 4. Not started (planned)

- Phase 6 audio: engine, road, rain, wipers and turn-signal sounds; a radio with 2–3
  royalty-free stations and a credits file; a volume mixer.
- Phase 8: profiling on a weak laptop, low-power mode with automatic switching (it
  exists only in the street lab's presets, not in the app), a loading screen, asset
  compression, cross-browser checks (Chrome, Firefox, Safari, Edge) and a phone check.
- Phase 9: domain, social preview image, analytics, feedback link, README GIF, clips and
  launch posts.
- After the MVP: Pomodoro / gas-station breaks ("Coffee breaks" shows as Coming soon),
  a trip-log map, achievements, more cities, more camera views, a live day-night cycle,
  convoy mode and payments.
- Account extras: syncing settings to the account, deleting your account or drives
  in the UI, signing in with Google and similar providers, and a "choose a new password"
  page after the reset email (see section 5).

## 5. Known bugs and issues

- **Password reset is incomplete.** `sendPasswordReset` emails a link back to the site
  (`redirectTo: window.location.origin`). The app has no screen to set a new password
  after following the link; it would need to handle Supabase's `PASSWORD_RECOVERY`
  auth event and call `auth.updateUser({ password })`. Untested.
- **Email confirmation.** If the Supabase project requires email confirmation (the
  default), sign-up shows "Check your email…" and you must confirm before signing in.
  This path is handled in code but untested.
- **Signed-out drives are lost on reload.** By design, a drive finished while signed out
  is kept only in memory. There's no offline queue: if saving fails, the trip-complete
  screen offers "Try again", but a reload loses the drive.
- **Dashboard history limit.** `listDrives` fetches at most 1,000 drives. All-time
  totals and streaks are worked out on the client from those, so they'd be undercounted
  for very heavy users.
- **Demo accounts are not secure.** Without Supabase settings, `npm run dev` stores demo
  accounts (SHA-256 password hashes) and their drives in localStorage under
  `studyDrive.demoAccounts`. A production build with no Supabase env vars hides the
  account button.
- **Production deployment has no Supabase env vars** (assumed: nobody has set them on
  Vercel), so accounts are hidden on the live site.
- **Triangle budget peaks** over 500k (see section 3).
- **Brief hard braking in heavy traffic.** A few low-speed braking steps (2–7 m/s) of up
  to 2.2 m/s² while creeping in queues. This is within the comfort limit, but it was
  noted.
- **The weakest target is unmeasured** (Intel Iris Xe). The estimates in PLAN.md are guesses.
- **PLAN.md checkboxes are out of date:** Phase 7 is done but not ticked.
- `npm install` warns that `fsevents` has install scripts not yet allowed (a macOS-only
  optional dependency). This is harmless.

## 6. Important decisions and why

| Decision                                                                                  | Reasoning                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sim, render and UI kept strictly separate; sim is pure TS                                 | The sim is testable in Node, the pacing can be proven by headless tests                                                             |
| Clock-driven, not frame-driven                                                            | Students hide the tab. The car must be in the right place and park on time regardless of frames                                                                                         |
| Seeded RNG everywhere                                                                     | Bugs are reproducible and tests deterministic                                                                                                                                           |
| Lazy route + final-leg commit + speed controller                                          | The city is small, so long trips must wander. Pacing absorbs delays so arrival lands at ±2 s                                                                                            |
| Final-minutes rules (green lights, reserved turns, no new crossings)                      | Nothing may hold the car in the last minutes, or the on-time promise breaks                                                                                                             |
| Plain Three.js, no React Three Fiber                                                      | Keeps 3D and React apart                                                                                                                                |
| Built in code, not Kenney models                                                          | The art pass found code-built, instanced and shader-detailed geometry fits the look and budget better                                                                                   |
| "Grounded stylized realism", night as the hero look                                       | The night street lab (`?lab=street`) proved the neon look affordable. The feel rules in CLAUDE.md were updated in Nov 2026                                                              |
| Fake wet-road streaks, not SSR                                                            | SSR cost 4–5 ms, broke the draw-call budget and can't reflect off-screen neon                                                                                                           |
| Only Bayside is open for now                                                              | Product focus on the polished city. The random city and editor cities return later                                                                                                      |
| Study history removed from localStorage (commit `2608779`), then brought back on accounts | The owner didn't want unsaved, device-bound history. History belongs to an account                                                                                                      |
| **Supabase** for accounts (chosen over Firebase and local-only profiles)                  | Real email/password auth, Postgres with row-level security, a small free tier, one dependency. Local profiles can't be secure or sync. Firebase's SDK is heavier with no advantage here |
| Account code behind an `AccountBackend` interface with a demo backend                     | Tests and the dev preview work with no network or keys. Supabase is swappable                                                                                                           |
| Drives under 60 s aren't saved; streak days need ≥5 min                                   | Avoids clutter from accidental starts and keeps streaks meaningful                                                                                                                      |
| supabase-js pinned to 2.119.0 (not latest)                                                | It had been out about 3 weeks at install time; very new releases were avoided                                                                                                           |

## 7. Database and external integrations

**Supabase** (not yet created; the owner must make the project).

- **Auth:** email and password. The user's display name is stored in `user_metadata.name`.
- **Table `public.drives`** (created by [supabase/schema.sql](supabase/schema.sql), run once
  in the Supabase SQL Editor):

| Column            | Type        | Notes                                                        |
| ----------------- | ----------- | ------------------------------------------------------------ |
| `id`              | uuid PK     | `gen_random_uuid()`                                          |
| `user_id`         | uuid        | defaults to `auth.uid()`, FK to `auth.users`, cascade delete |
| `started_at`      | timestamptz | when the drive started                                       |
| `planned_minutes` | integer     | 1–600                                                        |
| `studied_seconds` | integer     | ≥ 0, paused time excluded                                    |
| `distance_km`     | real        | ≥ 0                                                          |
| `completed`       | boolean     | parked on time vs ended early                                |
| `city`            | text        | `bayside` / `random` / `mine`                                |
| `time_of_day`     | text        | `morning` / `afternoon` / `sunset` / `night`                 |
| `weather`         | text        | `clear` / `rain` / `fog`                                     |
| `traffic`         | text        | `off` / `light` / `heavy`                                    |
| `route`           | text        | `normal` / `avoidHighways` / `preferHighways`                |
| `created_at`      | timestamptz | `now()`                                                      |

It has an index on `(user_id, started_at desc)`. Row-level security is on, with
policies that let a user select, insert and delete only their own rows. There is no
update policy.

- **Client mapping:** `src/state/account/supabaseBackend.ts` maps rows to `DriveRecord`
  (`src/state/account/drives.ts`; times in ms, camelCase).

**Other integrations:** Vercel (auto-deploy from `main`) and GitHub Actions CI. There is
no analytics, no payments and no other external service.

**Browser storage keys:** `roadTripStudy` (settings), `roadTripStudy.cityPlan` and
`roadTripStudy.city` (editor plan and city choice), `studyDrive.demoAccounts` (dev demo
accounts only), and `studyDrive.resume` in sessionStorage (return to setup after a reload).

## 8. Environment variables

Set these in `.env.local` for development, and in Vercel's project settings for production.

| Name                     | Meaning                                                             |
| ------------------------ | ------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`      | The Supabase project URL                                            |
| `VITE_SUPABASE_ANON_KEY` | The Supabase public "anon" key (safe in the browser because of RLS) |

Both are optional. Without them, dev uses demo accounts and production hides accounts.
Types are declared in `src/env.d.ts`. Never use the `service_role` key here.

## 9. Current development status

- Plan phases 0–5 and 7 are done. Phase 6 is half done (weather yes, audio no). Phases
  8 and 9 haven't started. Accounts and dashboard are built but not yet connected to a
  real Supabase project.
- `npm run lint`, `typecheck`, `format:check`, all 746 tests in 55 files and `npm run
build` passed on 26 Nov 2026, with the accounts work in place, just before it was
  committed. This file was written on 6 Dec 2026 without re-running them.
- The build warns that the main JS chunk is over 500 kB. Only the editor is lazy-loaded.

## 10. Things another agent might misunderstand

- The product name is **Study Drive**. "Road Trip Study Simulator" (README title, package
  name, storage key `roadTripStudy`) is the old working name. Don't rename the storage
  keys, or users lose their saved settings.
- `CLAUDE.md` and `docs/PLAN.md` mention Claude Code; the rules apply to any agent.
  PLAN.md's starter CLAUDE.md and folder structure are historical; the real layout is in
  AGENTS.md.
- PLAN.md says "no accounts or backend for the MVP". That has been superseded by the
  owner's choice of Supabase.
- `persistence.ts` still defines `history`/`TripRecord`, but **account drives
  (`DriveRecord`) are the only real history**. Don't re-enable local history without asking.
- The **random city and "My city" code works; they're deliberately closed** via
  `OPEN_CITIES`. Don't delete them.
- `src/lab/street/` is an isolated experiment used for performance decisions; the real
  app doesn't import it.
- The demo account backend exists for development and tests only. It isn't a fallback
  for production.
- "Coming soon" cards on the setup screen (Radio, Car sounds, Coffee breaks, Random city,
  My city, Design a city) are deliberate placeholders.
