# Road Trip Study Simulator

A browser study timer: you ride in the driver's seat of a self-driving car through a stylized 3D
city, and the car parks exactly when the timer ends. See [docs/PLAN.md](docs/PLAN.md) for the full plan.

## Development

```bash
npm install
npm run dev        # dev server with fps meter
npm test           # Vitest
npm run lint       # ESLint
npm run typecheck  # TypeScript
npm run build      # production build into dist/
```

## Accounts (Supabase)

Accounts, sign-in and the dashboard use [Supabase](https://supabase.com). To turn them on:

1. Create a free Supabase project.
2. In its SQL Editor, run `supabase/schema.sql` (it creates the `drives` table and the
   rules that keep each person's drives private).
3. Copy `.env.example` to `.env.local` and fill in the project URL and the public
   `anon` key from Project Settings → API. Never commit `.env.local` or use the
   `service_role` key.
4. Restart `npm run dev`. For deployment, set the same two variables on the host.

Without these settings, `npm run dev` uses demo accounts kept in this browser only, so
the screens can be tried out; a production build without them hides the account button.

## Deployment

Static site on Vercel, deployed automatically from GitHub (Vite preset: build command `npm run build`,
output directory `dist`).
