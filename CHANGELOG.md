# Changelog

## [0.1.0] - Unreleased

### Added

- Standalone floating Sweeper toolbar.
- Sequential seed sweeps with 1, 2, 4, 8, and 16 seeds.
- Configurable ascending and descending CFG sweeps.
- Combined seed and CFG parameter sweeps.
- Support for directly exposed subgraph widgets.
- Per-generation seed and CFG metadata.
- One-click queue clearing and generation interruption.
- Original parameter restoration on STOP.
- Persistent toolbar position and CFG settings.
- Maximum batch size of 256 generations.
- Generation count tooltips and submission progress.
- All seed buttons now advance to the next unused seed, including single-seed sweeps.
- Persistent Update Seed toggle for repeatable parameter sweeps.
- Persistent starting seed field in the Sweeper toolbar.

### Changed

- Sweeper now maintains seed and CFG settings independently of live workflow parameters.
- Update Seed now updates the toolbar's starting seed.
- STOP restores the toolbar's starting seed instead of modifying workflow widgets.
- All supported seed targets receive the same Sweeper seed.
- Removed live workflow widget modification and restoration.
- Persistent Steps field independent of workflow sampler settings.
