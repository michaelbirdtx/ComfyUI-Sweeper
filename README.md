# ComfyUI Sweeper

A lightweight, workflow-independent seed and CFG sweep toolbar for ComfyUI.

Sweeper simplifies systematic image generation and parameter exploration without requiring additional nodes or modifications to your workflows.

**Current status:** Early development — v0.1.0.

## Features

- Floating, draggable toolbar.
- Sequential seed sweeps of 1, 2, 4, 8, or 16 seeds.
- Configurable CFG start, end, and increment values.
- Combined seed and CFG sweeps.
- Ascending and descending CFG ranges.
- Support for directly exposed subgraph widgets.
- Accurate per-generation seed and CFG metadata.
- One-click queue clearing and generation interruption.
- Restoration of original parameters on STOP.
- Persistent toolbar position and CFG settings.
- Generation count tooltips and submission progress.
- No additional dependencies or custom workflow nodes.

## Installation

From your ComfyUI installation directory:

```bash
cd custom_nodes
git clone https://github.com/michaelbirdtx/ComfyUI-Sweeper.git
```

Restart ComfyUI and refresh your browser.

The Sweeper toolbar will appear automatically.

## Usage

Set the desired starting seed and CFG range directly in the Sweeper toolbar. Sweeper maintains its own generation parameters independently of the workflow's sampler widgets.

| Control | Function |
|---|---|
| Seed | Starting seed for Sweeper generations |
| Start CFG | First CFG value |
| End CFG | Last CFG value, if reached by the increment |
| Increment | Difference between CFG values |
| Steps | Fixed sampling steps for all Sweeper generations |
| 1, 2, 4, 8, 16 | Number of sequential seeds |
| Update Seed | Update Sweeper's starting seed after submission |
| STOP | Clear the queue, interrupt generation, and restore original parameters |

Drag the Sweeper title to reposition the toolbar.

### Seed-only sweep

Set Start CFG and End CFG to the same value, then select the desired number of seeds.

### CFG-only sweep

Configure the desired CFG range and click the **1** seed button.

### Combined sweep

Configure the desired CFG range and select multiple seeds.

For example:

- Workflow seed: 100
- Start CFG: 1
- End CFG: 4
- Increment: 1
- Seed button: 4

This produces 16 generations:

| Seed | CFG values |
|---|---|
| 100 | 1, 2, 3, 4 |
| 101 | 1, 2, 3, 4 |
| 102 | 1, 2, 3, 4 |
| 103 | 1, 2, 3, 4 |

Each seed is processed through the complete CFG range before proceeding to the next seed.

## Parameter Behavior

## Parameter Behavior

Sweeper maintains its own starting seed and CFG settings, independent of the live workflow's sampler widgets.

When Update Seed is enabled, Sweeper's starting seed advances to the next unused value after submitting a sweep.

When disabled, Sweeper's starting seed remains unchanged, allowing repeated sweeps over the same set of seeds.

Individual seeds within a multi-seed sweep always increment sequentially, regardless of this setting.

All supported seed targets receive the same Sweeper seed. All supported CFG targets receive the current sweep CFG.

The live workflow's seed and CFG widgets are never modified by Sweeper. Standard ComfyUI runs remain unaffected.

Sweeper preserves the actual generation parameters in the execution prompt and corresponding workflow metadata.

The starting seed, CFG settings, and Update Seed setting persist across browser sessions.

## STOP Behavior

The STOP button:

- Cancels further Sweeper submissions.
- Clears the entire pending ComfyUI queue.
- Requests interruption of the active generation.
- Restores the original seed and CFG values from the most recent Sweeper batch.

**Important:** STOP affects the entire ComfyUI server queue, including jobs submitted outside Sweeper. Completed images are not deleted.

## Compatibility and Limitations

Sweeper currently supports directly editable widgets named `seed`, `noise_seed`, and `cfg`, including appropriately exposed subgraph widgets.

Parameters supplied through connected nodes, renamed widgets, or unsupported subgraph mappings may not be compatible.

Sweeper applies the selected CFG values to all detected CFG targets and advances detected seed targets relative to their individual starting values.

A maximum of 256 generations per batch is enforced to prevent accidental oversized queues.

This extension is in early development. Compatibility with all ComfyUI workflows and custom samplers has not yet been verified.

## Updating

From the extension directory:

```bash
git pull
```

Restart ComfyUI and refresh your browser.

## Uninstallation

Remove the `ComfyUI-Sweeper` directory from `custom_nodes` and restart ComfyUI.

Since Sweeper does not add custom workflow nodes, uninstalling it does not introduce missing-node dependencies into saved workflows.

## License

MIT License.

## Development Philosophy

Solve a specific problem, minimize dependencies, and stay out of the way of the creative process.

For Science!
