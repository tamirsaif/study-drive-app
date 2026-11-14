import { describeTrafficGrid } from './pacingSuite';

// Short trips: the final leg (where traffic can make the car late) is most of the trip,
// so many seeds here test the final-minute rules from many different traffic states.
describeTrafficGrid(5, 'heavy', 30);
