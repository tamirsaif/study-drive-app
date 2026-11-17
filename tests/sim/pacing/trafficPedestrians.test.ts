import { ROUTE_PREFERENCES } from '../../../src/sim/routing/randomWalk';
import { describeTrafficGrid } from './pacingSuite';

// Busy sidewalks on top of heavy traffic: cars (the player's included) wait for people
// on zebra crossings, and the car must still park on time with calm late stops.
describeTrafficGrid(5, 'heavy', 12, ROUTE_PREFERENCES, 1.5);
describeTrafficGrid(12, 'light', 4, ROUTE_PREFERENCES, 1.5);
