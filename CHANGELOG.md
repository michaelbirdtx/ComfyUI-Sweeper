# Changelog

## [0.1.0] - Unreleased

### Added

- A standalone, draggable toolbar with a collapsible layout. STOP stays visible when collapsed.
- Sequential sweeps of 1, 2, 4, 8, or 16 seeds, ascending and descending CFG ranges, and combined seed and CFG sweeps.
- Independent starting seed and fixed Steps controls, plus an Update Seed toggle for repeatable runs.
- Automatic support for workflows without CFG, including Ideogram workflows with separate noise and scheduler nodes. Sweeper dims the CFG fields, displays **CFG: N/A**, and queues one job per seed.
- Per-workflow settings for seed, steps, CFG range, increment, and Update Seed. New workflows inherit the current settings on first use.
- Browser storage for shared startup defaults, toolbar position, and collapsed state.
- Support for directly editable parameters and matching exposed subgraph widgets.
- Per-job seed, steps, and applicable CFG values in the execution prompt and saved workflow metadata.
- Generation count tooltips, submission progress, and a 256-generation batch limit.
- One-click cancellation of further submissions, server-wide queue clearing, and interruption of the active generation.

### Changed

- Sweeper applies overrides to queued copies of the workflow. Live sampler widgets and standard ComfyUI runs retain their original settings.
- All supported seed inputs receive the same seed for each generation.
- With Update Seed enabled, every numbered button advances the toolbar to the next unused seed, including **1**. Disabling it leaves the starting seed unchanged between sweeps.
- STOP restores only the starting seed of the most recent sweep in its originating workflow, even when pressed from another tab.

### Fixed

- Registered queued jobs with their originating workflow on supported frontends to restore running-node highlights and output previews.
- Switched to full workflow paths when available so settings survive tab switches that recreate workflow objects.
- Kept seed advancement and restoration associated with the originating workflow when tabs change during submission.
- Made unavailable CFG controls visibly distinct by dimming their labels and fields and showing a disabled cursor.
