# Study Drive roadmap

## Release checks

- Exercise email confirmation and password recovery on the intended deployment origin. Check expired links, cancellation and account switching.
- Verify isolation between two accounts after schema changes. Check that a failed save cannot be retried under another account.
- Test background timing and trip completion across Chrome, Firefox, Safari and Edge. Check the small-screen layout.
- Repeat the [rendering benchmarks](docs/PERFORMANCE.md) on integrated graphics. Track peak triangles, startup time, memory and draw calls.

## Future work

- Evaluate a low-power preset with a 30 fps cap, reduced resolution, fewer traffic vehicles and optional shadows and bloom.
- Investigate pagination for dashboards with more than 1,000 drives.
- Explore ambient audio synchronized with weather, wipers and turn signals. Verify redistribution rights before including recordings.
- Validate parking and route coverage before opening generated and edited cities in the main menu.
