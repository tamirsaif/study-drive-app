# Study Drive development notes

Start with the [README](README.md) for setup and the [architecture guide](AGENTS.md) for module boundaries. The [design plan](docs/PLAN.md) records the original targets and measurements. The [performance report](docs/PERFORMANCE.md) explains how to reproduce the rendering benchmarks.

## Timing and rendering

The session clock drives the simulation. A worker keeps it advancing while the browser suspends rendering in a hidden tab. Preserve the final approach rules when changing traffic, routing or pedestrian behavior. Run the pacing tests and confirm parking stays within two seconds of the target.

Bayside is the active city. The editor and random generator remain available for development. The experimental night street lab has a separate renderer and asset pipeline. Keep the decoder licenses with the assets when rebuilding them.

## Account behavior

Cloud accounts are optional. Apply the schema once in a fresh Supabase project. Configure the site URL and allowed redirects for each intended origin. Recovery links return to the site origin, where the app handles the recovery event and allows a password change.

Drive reads and writes carry the expected account ID. Switching accounts discards pending saves. A signed-out drive or a failed save can be lost on reload. The dashboard computes statistics from up to 1,000 drives. Demo accounts use browser storage and are for development only. Use test credentials.

## Verification

Automated tests cover recovery form state, account switching and drive ownership. Live email delivery and redirect behavior require a separate end-to-end check. Performance on integrated graphics also needs hardware measurements.
