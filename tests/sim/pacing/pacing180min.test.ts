import { describePacingGrid } from './pacingSuite';

// Split by trip length so Vitest runs the grid in parallel across CPU cores.
describePacingGrid(180);
