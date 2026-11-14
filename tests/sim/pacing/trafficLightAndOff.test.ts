import { describeTrafficGrid } from './pacingSuite';

// The other two settings: light traffic, and lights only ("off" means no other cars).
describeTrafficGrid(10, 'light', 15);
describeTrafficGrid(10, 'off', 15);
