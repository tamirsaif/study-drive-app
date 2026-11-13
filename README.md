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

## Deployment

Static site on Vercel, deployed automatically from GitHub (Vite preset: build command `npm run build`,
output directory `dist`).
