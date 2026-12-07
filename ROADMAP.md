# ROADMAP.md: remaining work in priority order

See [HANDOFF.md](HANDOFF.md) for the current state and [AGENTS.md](AGENTS.md) for the rules.
The priorities below follow the owner's plan in [docs/PLAN.md](docs/PLAN.md) and the most
recent direction (accounts and a dashboard). The owner steers the details, so confirm
the next task with them before starting a large item.

Each task must end with `npm run lint`, `npm run typecheck`, `npm run format:check` and
`npm test` passing, plus a browser check for anything visible.

## Recommended immediate next steps

1. **Connect real Supabase (owner + agent).** The owner creates the project, runs
   `supabase/schema.sql` and fills in `.env.local`; never do these for them. Then
   test the real flow end to end: sign up (with email confirmation), sign in, a
   sped-up drive (`?speed=100`), the dashboard, sign out, and a second account that
   can't see the first one's drives. Set the same two env vars on Vercel and redeploy.
2. **Finish password reset** (task A2): without it, a "Forgot password?" link leads nowhere.
3. **Tidy the docs:** tick Phase 7 in `docs/PLAN.md` and note the accounts decision
   there (PLAN still says "no accounts for the MVP").
4. Then ask the owner which major track comes next: audio (Phase 6) or performance
   and low-power mode (Phase 8). Both are needed before launch.

## Track A: Accounts and dashboard (in progress)

| #   | Task                                                                                                                                                                          | Depends on                      | Priority |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | -------- |
| A1  | Verify the Supabase backend against a real project; fix anything found                                                                                                        | Owner creates the project       | High     |
| A2  | "Choose a new password" screen after the reset email (handle the `PASSWORD_RECOVERY` event, call `auth.updateUser`)                                                           | A1                              | High     |
| A3  | Set the Supabase env vars on Vercel, then verify on the live site                                                                                                             | A1                              | High     |
| A4  | Delete a drive, and delete your account (the RLS delete policy already exists; account deletion needs a Supabase Edge Function or RPC, since the anon key can't delete users) | A1                              | Medium   |
| A5  | Sync settings to the account, so favourites follow you across devices (new table or `user_metadata`)                                                                          | A1                              | Medium   |
| A6  | Server-side totals for heavy users (a SQL view or RPC) to remove the 1,000-drive limit                                                                                        | A1                              | Low      |
| A7  | Sign in with Google or Apple                                                                                                                                                  | A1; owner sets up the providers | Low      |
| A8  | Keep a signed-out drive across a reload (sessionStorage) until the user signs in or dismisses it                                                                              | none                            | Low      |

**Acceptance criteria for accounts (A1–A3):**

- A new user can sign up, confirm their email if the project requires it, sign in, and
  see their name in the account button.
- Every finished drive of 60 s or more appears in the dashboard within a few seconds,
  and is still there after a reload and on another browser signed into the same account.
- A second user never sees the first user's drives (check RLS with two accounts).
- Wrong password, existing email, weak password and rate limits show plain-language
  messages.
- Password reset works from the email link to signing in with the new password.
- No keys in git; the live site shows accounts once the Vercel env vars are set.

## Track B: Audio (Phase 6, not started)

| #   | Task                                                                                                                             | Depends on                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| B1  | Audio engine in `src/audio/`: Web Audio mixer, unlocked by the Start button, using the existing `volume` / `muted` settings      | Owner OK on Howler.js, or plain Web Audio with no dependency |
| B2  | Ambience: engine hum with pitch from speed, road noise, rain on the roof, wipers, turn-signal click                              | B1                                                           |
| B3  | Radio: 2–3 royalty-free stations (lo-fi, jazz, ambient) with license checks and a credits file; station switching in the overlay | B1; the owner picks the tracks and approves the licenses     |
| B4  | Remove the "Coming soon" cards for Radio and Car sounds                                                                          | B2, B3                                                       |

**Acceptance:** a rainy night drive with the radio on "feels cozy". The sounds follow the
sim (signal clicks match the dashboard arrow, wipers match their animation), there are
no clicks or pops, sound keeps playing in a hidden tab, M mutes, and levels are remembered.

## Track C: Performance and polish (Phase 8, not started)

| #   | Task                                                                                                                                                                                                                      | Depends on |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| C1  | Trim triangle peaks under 500k (start with city-wide instanced props: draw only nearby chunks)                                                                                                                            | none       |
| C2  | Low-power mode: 30 fps cap, 75% resolution, no shadows or bloom, fewer AI cars; automatic switch when frames are slow for several seconds; user toggle. Reuse the street lab's preset ideas (`src/lab/street/quality.ts`) | none       |
| C3  | Measure on a weak laptop (Intel Iris Xe class) with `?explore` and the fps meter; record in PLAN.md                                                                                                                       | C1, C2     |
| C4  | Loading screen; split the >500 kB main chunk (dynamic imports)                                                                                                                                                            | none       |
| C5  | Cross-browser checks: Chrome, Firefox, Safari, Edge; the page at least loads on a phone                                                                                                                                   | C2         |

**Acceptance:** every budget target in PLAN.md is met on the weakest test machine: 60 fps
normal / 30 fps low-power, under 150 draw calls, under 500k triangles, first download
under 15 MB, first frame under 5 s and memory under 500 MB. Pacing tests still pass.

## Track D: Launch (Phase 9, not started)

Depends on B and C being good enough, and on A if accounts are part of the launch.

- D1: Domain, favicon, page title and a social preview image (the name is already Study Drive).
- D2: Privacy-friendly analytics (trips started and completed, hours studied) and a
  feedback link. Ask the owner before adding a service or dependency.
- D3: README with a GIF, how it works and the stack. Rename the README title from
  "Road Trip Study Simulator".
- D4: Clips of the arrival at 0:00 and a rainy night drive; launch posts.

**Acceptance:** strangers use it on the public URL, and the owner has usage numbers.

## Track E: After launch (from PLAN.md "After the MVP")

In rough order, guided by user requests:

1. Pomodoro breaks as gas-station stops ("Coffee breaks", shown as Coming soon). The
   pacing must still land on time for each leg.
2. Trip log map and achievements (building on account drives from Track A).
3. Re-open more cities: the random city and "My city" from the map editor. The code exists;
   add them to `OPEN_CITIES` after a polish pass. New city presets come after that.
4. More camera views (passenger window, top-down); a live day-night cycle on long trips.
5. Convoy mode (needs accounts and realtime; Supabase Realtime is a candidate).
6. Freemium: a single `isUnlocked()` check for content, payments, cosmetics. Ads only on
   menus and trip complete, never during a drive.

## Dependencies at a glance

```
A1 ──► A2, A3, A4, A5, A6, A7
B1 ──► B2, B3 ──► B4
C1, C2 ──► C3 ;  C2 ──► C5
(B, C, and A if accounts launch) ──► D
A ──► E2, E5, E6
```
