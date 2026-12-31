# ComfyUI Sweeper

Sweeper adds a floating toolbar to ComfyUI for comparing seeds and CFG values. Set the sampling steps once, then queue a single image or a batch. Your workflow keeps its original widget values, and ComfyUI's regular **Run** button works as usual.

**Current status:** Early development · v0.1.0 (unreleased)

## Installation

From your ComfyUI installation directory, run the following commands.

```bash
cd custom_nodes
git clone https://github.com/michaelbirdtx/ComfyUI-Sweeper.git
```

Restart ComfyUI and refresh your browser. The toolbar appears automatically. Sweeper requires no additional packages or workflow nodes.

## Quick start

1. Open a workflow with editable seed and steps controls.
2. Enter a starting **Seed** and **Steps** in Sweeper.
3. If the workflow has CFG, set **Start CFG** and **End CFG** to the same value for a seed-only sweep, or enter a range and a positive **Increment**.
4. Hover over a numbered button to preview the job count. Click it to queue that many **seeds**.

For example, set **Seed** to 42 and **Steps** to 12 in an Ideogram workflow without CFG. Click **4** to queue seeds 42, 43, 44, and 45 at 12 steps each. With **Update Seed** checked, the toolbar advances to 46 after submission.

> **STOP affects the entire ComfyUI server.** It clears all pending jobs and requests interruption of the active generation, including jobs submitted outside Sweeper.

## Toolbar controls

| Control | What it does |
|---|---|
| Seed | Sets the first seed for the sweep. Zero is valid. |
| Start CFG / End CFG | Sets the range in either direction. Equal values use a single CFG. |
| Increment | Sets the distance between CFG values. Use a positive value even for descending ranges. |
| Steps | Sets a fixed sampling step count for every job in the sweep. |
| 1, 2, 4, 8, 16 | Queues the selected number of sequential seeds, each with the full CFG range if available. |
| Update Seed | Advances the toolbar to the next unused seed after submission, including when using **1**. Turn it off to repeat the same seeds. |
| STOP | Cancels further submissions, clears the server queue, requests an interrupt, and resets the last sweep's starting seed in its originating tab. |

Drag the **Sweeper** title to move the toolbar. Click the arrow beside it to collapse or expand the controls. **STOP** remains available while collapsed, including during ordinary ComfyUI runs.

## Sweep examples

### Compare CFG values at one seed

Set **Start CFG** to 4, **End CFG** to 2, and **Increment** to 0.5. Click **1** to queue five generations at the same seed using CFG values 4, 3.5, 3, 2.5, and 2. Turn off **Update Seed** if you want to repeat the comparison after editing your prompt.

The range stops before it would pass the endpoint. A range from 1 to 4 with an increment of 2 produces 1 and 3.

### Compare multiple seeds and CFG values

Set Sweeper's **Seed** to 100, **Steps** to 40, **Start CFG** to 1, **End CFG** to 4, and **Increment** to 1. Click **4** to queue 16 jobs in this order.

| Seed | CFG values | Steps per job |
|---|---|---|
| 100 | 1, 2, 3, 4 | 40 |
| 101 | 1, 2, 3, 4 | 40 |
| 102 | 1, 2, 3, 4 | 40 |
| 103 | 1, 2, 3, 4 | 40 |

Sweeper completes the CFG range for each seed before moving to the next. With **Update Seed** enabled, the next starting seed is 104. The toolbar shows submission progress while it queues jobs.

### Workflows without CFG

When the execution prompt has no `cfg` input, Sweeper dims and disables the three CFG controls and displays **CFG: N/A**. Each seed produces one job. Stored CFG values are retained and ignored for that sweep. An unsupported connected CFG input still produces a mapping error.

## Switching workflows

Each workflow remembers its own seed, steps, CFG range, increment, and **Update Seed** setting during the browser session. For example, you can leave Qwen at 40 steps and Ideogram at 12 and switch between them.

- The first time Sweeper sees a workflow, it copies the current toolbar settings. Subsequent edits stay with that workflow.
- Sweeper uses the full workflow path when available. Renaming a workflow or using **Save As** can give it a new settings entry.
- Refreshing the page clears the per-workflow settings. If browser storage is available, Sweeper keeps one shared set of startup defaults, the toolbar position, and the collapsed state.
- Wait for submission to finish before switching tabs. A workflow change during submission can stop the rest of the batch. Jobs already queued remain in the queue.

## Queue, metadata, and STOP

Sweeper writes the actual seed, steps, and applicable CFG value into each queued prompt and its corresponding workflow metadata. All supported seed inputs receive the same seed for that job. The same rule applies to steps and CFG. This can also affect auxiliary nodes with matching inputs.

On supported ComfyUI frontends, Sweeper registers each job with its originating workflow so running-node highlights and output previews appear in the correct tab. If frontend tracking is unavailable, jobs can still run without those visual updates.

**STOP** works from any tab. After the queue clear and interrupt requests succeed, Sweeper restores the toolbar seed for the most recent sweep in the workflow that launched it. CFG, steps, and live workflow widgets remain unchanged. Completed images stay on disk.

## Compatibility and limits

- Sweeper requires at least one supported `seed` or `noise_seed` input and one `steps` input. The `cfg` input is optional. Seed and steps can be on separate nodes.
- Directly editable widgets and matching exposed subgraph widgets are supported. If a detected parameter cannot be mapped to its saved widget, Sweeper stops before queuing. Check for linked inputs, renamed controls, or unexposed subgraph widgets.
- Each batch is limited to **256 generations**. The total is the number of seeds multiplied by the number of CFG values, or simply the seed count when CFG is absent.
- Seeds must be non-negative JavaScript safe integers. Steps must be whole numbers from 1 to 10,000. CFG endpoints must be between 0 and 100. Individual nodes may have narrower limits.

## Updating

From the extension directory, run `git pull`. Restart ComfyUI and refresh the browser. If the old toolbar still appears, try a hard refresh with **Ctrl+Shift+R**.

## Uninstallation

Remove the `ComfyUI-Sweeper` directory from `custom_nodes` and restart ComfyUI. Saved workflows have no Sweeper node dependencies.

## License

MIT License.

## Development Philosophy

Solve a specific problem, minimize dependencies, and stay out of the way of the creative process.

For Science!
