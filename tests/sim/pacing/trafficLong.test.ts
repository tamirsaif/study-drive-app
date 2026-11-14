import { describeTrafficGrid } from './pacingSuite';

// Long trips check heavy traffic stays healthy for hours: no jams, the pool keeps
// recycling, and the arrival is still exact. They are slow, so only a few run.
describeTrafficGrid(60, 'heavy', 1);
describeTrafficGrid(180, 'heavy', 1, ['normal']);
