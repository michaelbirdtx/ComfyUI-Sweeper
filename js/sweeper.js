
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

// ============================================================
// ComfyUI Sweeper v0.1
// ============================================================

const RUN_COUNTS = [1, 2, 4, 8, 16];
const SEED_NAMES = ["seed", "noise_seed"];
const PARAMETER_NAMES = [...SEED_NAMES, "cfg", "steps"];

const MAX_GENERATIONS = 256;
const PRECISION = 1000000;

const POSITION_KEY = "comfyui-sweeper-position";
const SETTINGS_KEY = "comfyui-sweeper-settings";
const COLLAPSED_KEY = "comfyui-sweeper-collapsed";

let running = false;
let stopping = false;
let submissionTask = null;
let lastRun = null;

let buttons = [];
let stopButton = null;
let seedInput = null;
let stepsInput = null;
let startInput = null;
let endInput = null;
let incrementInput = null;
let statusLabel = null;
let updateSeedInput = null;

// CFG is optional. The queued prompt, not a model name or preset, is authoritative.
let cfgMode = "unknown";
let inspectedGraph = null;
let inspectedWorkflow = null;
let inspectedVersion = null;
let inspectionDirty = true;
let inspectionPending = false;

function hasCFG(template) {
    return Object.values(template.output).some(
        node => Object.hasOwn(node.inputs ?? {}, "cfg")
    );
}

function markCFGDirty() {
    inspectionDirty = true;
}

async function refreshCFGAvailability() {
    syncWorkflow();
    if (!statusLabel || running || stopping || inspectionPending) return;
    const graph = app.graph;
    const workflow = activeOwner();
    const version = graph?._version;

    if (!inspectionDirty && graph === inspectedGraph &&
        workflow === inspectedWorkflow && version === inspectedVersion) return;

    inspectedGraph = graph;
    inspectedWorkflow = workflow;
    inspectedVersion = version;
    inspectionDirty = false;
    inspectionPending = true;
    cfgMode = "unknown";
    updateButtons();

    try {
        const template = await app.graphToPrompt();
        if (!running && !stopping && app.graph === graph &&
            activeOwner() === workflow &&
            graph?._version === version && !inspectionDirty) {
            cfgMode = hasCFG(template) ? "present" : "absent";
        } else {
            inspectionDirty = true;
        }
    } catch {
        // A workflow being edited may not serialize yet. Validate when queued.
    } finally {
        inspectionPending = false;
        if (!running && !stopping) updateButtons();
    }
}


// ============================================================
// CFG range calculation
// ============================================================

function buildCFGSweep(start, end, increment) {
    if (![start, end, increment].every(Number.isFinite)) {
        throw new Error("Invalid CFG sweep values.");
    }

    if (start < 0 || end < 0 || start > 100 || end > 100) {
        throw new Error("CFG values must be between 0 and 100.");
    }

    if (start === end) return [start];

    if (increment <= 0) {
        throw new Error("CFG increment must be greater than zero.");
    }

    const a = Math.round(start * PRECISION);
    const b = Math.round(end * PRECISION);
    const step = Math.round(increment * PRECISION);

    if (step < 1) {
        throw new Error("CFG increment is too small.");
    }

    const direction = b >= a ? 1 : -1;
    const count = Math.floor(Math.abs(b - a) / step) + 1;

    if (count > MAX_GENERATIONS) {
        throw new Error("CFG sweep exceeds the generation limit.");
    }

    return Array.from(
        { length: count },
        (_, i) => (a + i * step * direction) / PRECISION
    );
}

function getCFGValues() {
    if ([startInput, endInput, incrementInput].some(
        input => input.value.trim() === ""
    )) {
        throw new Error("Enter all CFG sweep values.");
    }

    return buildCFGSweep(
        Number(startInput.value),
                         Number(endInput.value),
                         Number(incrementInput.value)
    );
}

function getStartingSeed() {
    const value = seedInput.value.trim();
    const seed = Number(value);

    if (
        !/^\d+$/.test(value) ||
        !Number.isSafeInteger(seed) ||
        seed < 0
    ) {
        throw new Error(
            "Starting seed must be a non-negative safe integer."
        );
    }

    return seed;
}

// ============================================================
// Parameter discovery
// ============================================================

function getSteps() {
    const value = stepsInput.value.trim();
    const steps = Number(value);

    if (!/^\d+$/.test(value) || !Number.isSafeInteger(steps) ||
        steps < 1 || steps > 10000) {
        throw new Error("Steps must be an integer between 1 and 10000.");
    }

    return steps;
}

function findParameterTargets(template) {
    const targets = [];
    const unsupported = [];

    for (const [id, promptNode] of Object.entries(template.output)) {
        const ownerId = id.split(":")[0];

        const graphNode = app.graph.getNodeById(Number(ownerId));

        const savedNode = template.workflow.nodes.find(
            n => String(n.id) === ownerId
        );

        for (const name of PARAMETER_NAMES) {
            if (!Object.hasOwn(promptNode.inputs ?? {}, name)) {
                continue;
            }

            const value = promptNode.inputs[name];

            const validValue = name === "cfg"
            ? typeof value === "number" && Number.isFinite(value)
            : Number.isSafeInteger(value) && value >= (name === "steps" ? 1 : 0);

            const widgetIndex = graphNode?.widgets?.findIndex(
                w => w.name === name
            ) ?? -1;

            const widget = graphNode?.widgets?.[widgetIndex];

            const validMapping =
            validValue &&
            graphNode &&
            savedNode &&
            widgetIndex >= 0 &&
            Array.isArray(savedNode.widgets_values) &&
            widget?.value === value &&
            savedNode.widgets_values[widgetIndex] === value;

            if (!validMapping) {
                unsupported.push(`${id}: ${name}`);
                continue;
            }

            targets.push({
                id,
                ownerId,
                name,
                widgetIndex
            });

            console.log(
                `[Sweeper] Found ${name}: ${value}`,
                `execution node: ${id}`,
                `widget owner: ${ownerId}`
            );
        }
    }

    // Avoid silently sweeping only part of a workflow.
    if (unsupported.length > 0) {
        throw new Error(
            "Unsupported parameter mappings:\n" +
            unsupported.join("\n") +
            "\n\nUse directly editable or exposed parameter widgets."
        );
    }

    return targets;
}


// ============================================================
// Settings persistence
// ============================================================

// Comfy tracks open tabs by full workflow path. A tab may be reloaded
// into a new object, and the canvas graph can be reused across tabs.
const tabSettings = new Map();
let displayedOwner = null;
let displayedSettings = null;

function readFields() {
    return {
        seed: seedInput.value,
        steps: stepsInput.value,
        start: startInput.value,
        end: endInput.value,
        increment: incrementInput.value,
        updateSeed: updateSeedInput.checked
    };
}

function activeWorkflow() {
    const manager = app.extensionManager;
    const store = manager?._p?._s?.get?.("workflow");
    return store?.activeWorkflow ?? manager?.workflow?.activeWorkflow;
}

function activeOwner(workflow = activeWorkflow()) {
    const path = typeof workflow === "string" ? workflow : workflow?.path;
    if (path) return "path:" + path;
    if (workflow?.key) return "key:" + workflow.key;
    if (workflow?.id) return "workflow:" + workflow.id;
    if (app.graph?.id) return "graph:" + app.graph.id;
    return workflow ?? app.graph;
}

function syncWorkflow() {
    if (!statusLabel || !updateSeedInput) return false;
    const owner = activeOwner();
    if (!owner || owner === displayedOwner) return false;

    const fields = readFields();
    if (displayedSettings) Object.assign(displayedSettings, fields);
    displayedOwner = owner;
    displayedSettings = tabSettings.get(owner);
    console.log("[Sweeper tabs] " + (displayedSettings ? "Restored" : "Initialized"),
        typeof owner === "string" ? owner : "(object fallback)");
    if (!displayedSettings) {
        displayedSettings = fields;
        tabSettings.set(owner, displayedSettings);
    } else {
        seedInput.value = displayedSettings.seed;
        stepsInput.value = displayedSettings.steps;
        startInput.value = displayedSettings.start;
        endInput.value = displayedSettings.end;
        incrementInput.value = displayedSettings.increment;
        updateSeedInput.checked = displayedSettings.updateSeed;
    }

    cfgMode = "unknown";
    markCFGDirty();
    updateButtons();
    return true;
}

function saveSettings() {
    const fields = readFields();
    if (displayedSettings) Object.assign(displayedSettings, fields);
    // Preserve the original single startup default across browser refreshes.
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(fields));
    } catch {
        // Per-tab settings still work without local storage.
    }
}

function writeRunSeed(run, seed) {
    // A queue response or STOP can arrive after the user switched tabs.
    syncWorkflow();
    run.settings.seed = String(seed);
    if (run.settings === displayedSettings) {
        seedInput.value = run.settings.seed;
        saveSettings();
    }
}

function restoreSettings() {
    try {
        const saved = JSON.parse(
            localStorage.getItem(SETTINGS_KEY)
        );

        if (!saved) return;

        if (saved.seed !== undefined) {
            seedInput.value = saved.seed;
        }

        if (saved.steps !== undefined) {
            stepsInput.value = saved.steps;
        }

        if (saved.start !== undefined) {
            startInput.value = saved.start;
        }

        if (saved.end !== undefined) {
            endInput.value = saved.end;
        }

        if (saved.increment !== undefined) {
            incrementInput.value = saved.increment;
        }
        if (typeof saved.updateSeed === "boolean") {
            updateSeedInput.checked = saved.updateSeed;
        }
    } catch {
        // Retain default settings.
    }
}


// ============================================================
// Toolbar state
// ============================================================

function updateButtons() {
    let cfgCount = 0;
    let startingSeed = 0;
    let valid = true;
    let validationError = "";

    try {
        startingSeed = getStartingSeed();
        getSteps();
        cfgCount = cfgMode === "present" ? getCFGValues().length : 1;
    } catch (error) {
        valid = false;
        validationError = error.message;
    }

    for (const button of buttons) {
        const count = Number(button.dataset.count);
        const total = count * cfgCount;

        const finalSeed = startingSeed +
        (updateSeedInput.checked ? count : count - 1);

        const validSeedRange =
        Number.isSafeInteger(finalSeed);

        button.disabled =
        running ||
        stopping ||
        inspectionPending ||
        !valid ||
        !validSeedRange ||
        total > MAX_GENERATIONS;

        button.style.opacity =
        button.disabled ? "0.5" : "1";

        button.title = !valid
        ? validationError
        : !validSeedRange
        ? "Seed range exceeds safe integer limit"
        : total > MAX_GENERATIONS
        ? `Exceeds ${MAX_GENERATIONS} generation limit`
        : cfgMode === "absent"
        ? `${count} seed(s) = ${count} generations (no CFG)`
        : cfgMode === "unknown"
        ? "CFG availability will be checked before queuing"
        : `${count} seed(s) × ${cfgCount} CFG value(s) = ${total} generations`;
    }

    for (const input of [
        seedInput,
        stepsInput,
         startInput,
         endInput,
         incrementInput,
         updateSeedInput
    ]) {
        const isCFG = [startInput, endInput, incrementInput].includes(input);
        input.disabled = running || stopping || (isCFG && cfgMode === "absent");
        if (isCFG) {
            // Explicit styling: ComfyUI's input theme may mask native disabled styling.
            const unavailable = cfgMode === "absent";
            input.parentElement.style.opacity = unavailable ? "0.4" : "1";
            input.style.cursor = unavailable ? "not-allowed" : "";
            input.title = cfgMode === "absent"
                ? "This workflow has no CFG input"
                : "";
        }
    }

    if (!running && !stopping) {
        statusLabel.textContent = valid
        ? cfgMode === "absent"
            ? "CFG: N/A"
            : cfgMode === "unknown"
            ? "CFG: Auto"
            : `${cfgCount} CFG value${cfgCount === 1 ? "" : "s"}`
        : "Invalid settings";
    }
}

function setBusy(busy) {
    running = busy;
    syncWorkflow();
    updateButtons();
    if (!busy && inspectionDirty) void refreshCFGAvailability();
}


// ============================================================
// Combined seed and CFG sweep
// ============================================================


async function runSweep(seedCount) {
    if (running || stopping) return;
    syncWorkflow();
    if (inspectionPending || !displayedSettings) return;
    const settings = displayedSettings;
    const updateSeed = updateSeedInput.checked;

    setBusy(true);

    let queued = 0;
    let targets = [];
    let cfgValues = [];
    let startingSeed = 0;
    let run = null;

    submissionTask = (async () => {
        try {
            startingSeed = getStartingSeed();
            const steps = getSteps();
            const finalSeed = startingSeed +
            (updateSeed ? seedCount : seedCount - 1);

            if (!Number.isSafeInteger(finalSeed)) {
                throw new Error(
                    "Seed range exceeds JavaScript's safe integer limit."
                );
            }

            const graph = app.graph;

            // ComfyUI's frontend now routes progress and outputs to the
            // workflow that owns each queued job. Capture that owner before
            // any asynchronous submission; never use the active tab afterward.
            const workflow = activeWorkflow();
            const ownerKey = activeOwner(workflow);
            const executionStore = app.extensionManager?._p?._s?.get?.("execution");
            const canTrackJobs = workflow &&
                typeof executionStore?.storeJob === "function" &&
                typeof executionStore?.registerJobOwner === "function";
            const mode = workflow?.activeMode ?? workflow?.initialMode ?? "graph";

            const template = await app.graphToPrompt();

            if (stopping) return;

            if (app.graph !== graph ||
                activeOwner() !== ownerKey) {
                throw new Error(
                    "Workflow changed during preparation."
                );
            }

            cfgMode = hasCFG(template) ? "present" : "absent";
            targets = findParameterTargets(template);

            const seedTargets = targets.filter(
                target => SEED_NAMES.includes(target.name)
            );

            const cfgTargets = targets.filter(
                target => target.name === "cfg"
            );

            if (seedTargets.length === 0) {
                throw new Error(
                    "No supported seed widgets found."
                );
            }

            // One pass per seed when the prompt has no CFG input.
            // Unsupported CFG links still fail in findParameterTargets above.
            cfgValues = cfgTargets.length > 0 ? getCFGValues() : [null];

            const total = seedCount * cfgValues.length;
            if (total > MAX_GENERATIONS) {
                throw new Error(
                    `Batch exceeds the ${MAX_GENERATIONS} generation limit.`
                );
            }

            if (!targets.some(target => target.name === "steps")) {
                throw new Error("No supported steps widgets found.");
            }

            run = { startingSeed, settings };

            lastRun = run;

            // Seed is the outer loop.
            // CFG is the inner loop.
            sweep:
            for (let i = 0; i < seedCount; i++) {
                const seed = startingSeed + i;

                for (const cfg of cfgValues) {
                    if (stopping) break sweep;

                    if (app.graph !== graph ||
                        activeOwner() !== ownerKey) {
                        throw new Error(
                            "Workflow changed during submission."
                        );
                    }

                    const prompt = structuredClone(template);

                    for (const target of targets) {
                        const value = target.name === "cfg"
                        ? cfg
                        : target.name === "steps" ? steps : seed;

                        // Literal execution metadata.
                        prompt.output[target.id]
                        .inputs[target.name] = value;

                        // Matching graphical workflow metadata.
                        const savedNode = prompt.workflow.nodes.find(
                            n => String(n.id) === target.ownerId
                        );

                        savedNode.widgets_values[
                            target.widgetIndex
                        ] = value;
                    }

                    const startTime = performance.now();
                    const response = await api.queuePrompt(0, prompt);
                    const responseReceivedAt = performance.now();

                    queued++;

                    // Match the native Run button's job registration while
                    // retaining Sweeper's cloned prompt and workflow metadata.
                    // Pinia's store lookup is an internal frontend interface;
                    // if unavailable, submission still works as before.
                    if (canTrackJobs && response?.prompt_id) {
                        try {
                            executionStore.storeJob({
                                id: response.prompt_id,
                                nodes: Object.keys(prompt.output),
                                promptOutput: prompt.output,
                                startTime,
                                submissionAcceptedAt: responseReceivedAt,
                                workflow,
                                mode
                            });
                        } catch (error) {
                            console.warn(
                                "[Sweeper] Queued job could not be registered with its workflow.",
                                error
                            );
                        }
                    } else if (queued === 1 && !canTrackJobs) {
                        console.debug(
                            "[Sweeper] Workflow-specific execution tracking is unavailable."
                        );
                    }

                    statusLabel.textContent =
                    `Queuing ${queued}/${total}`;

                    console.log(
                        `[Sweeper] Queued ${queued}/${total}`,
                        `Seed: ${seed}`,
                        `CFG: ${cfg ?? "N/A"}`,
                        `Steps: ${steps}`
                    );
                }
            }

        } catch (error) {
            console.error("[Sweeper]", error);

            if (!stopping) {
                window.alert(
                    `Sweeper: ${error.message}\n` +
                    `Jobs already queued: ${queued}`
                );
            }

        } finally {
            // Update only Sweeper's starting seed.
            // Never modify live workflow widgets.
            if (
                !stopping &&
                updateSeed &&
                run &&
                queued > 0
            ) {
                const seedsUsed = Math.ceil(
                    queued / cfgValues.length
                );

                writeRunSeed(run, startingSeed + seedsUsed);
            }

            console.log(
                `[Sweeper] Submission finished: ${queued} jobs queued.`
            );
        }
    })();

    try {
        await submissionTask;
    } finally {
        submissionTask = null;

        if (!stopping) {
            setBusy(false);
        }
    }
}


// ============================================================
// STOP: cancel, clear, interrupt, restore
// ============================================================

async function stopSweep() {
    if (stopping) return;

    stopping = true;
    setBusy(true);

    stopButton.disabled = true;
    stopButton.textContent = "Stopping...";
    statusLabel.textContent = "Stopping";

    try {
        // Prevent an outstanding submission from re-entering
        // the queue after it has been cleared.
        if (submissionTask) {
            await submissionTask;
        }

        const errors = [];

        // Attempt both operations even if one fails.
        try {
            const response = await api.fetchApi("/queue", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ clear: true })
            });

            if (!response.ok) {
                throw new Error("Failed to clear the queue.");
            }
        } catch (error) {
            errors.push(error.message);
        }

        try {
            const response = await api.fetchApi("/interrupt", {
                method: "POST"
            });

            if (!response.ok) {
                throw new Error("Failed to interrupt generation.");
            }
        } catch (error) {
            errors.push(error.message);
        }

        if (errors.length > 0) {
            throw new Error(errors.join("\n"));
        }

        if (lastRun) {
            writeRunSeed(lastRun, lastRun.startingSeed);

            console.log(
                `[Sweeper] Restored starting seed to ${lastRun.startingSeed}`
            );
        }

        lastRun = null;

        console.log(
            "[Sweeper] Queue cleared and interrupt requested."
        );

    } catch (error) {
        console.error("[Sweeper STOP]", error);

        window.alert(`Sweeper STOP: ${error.message}`);

    } finally {
        stopping = false;

        stopButton.disabled = false;
        stopButton.textContent = "STOP";

        setBusy(false);
    }
}


// ============================================================
// Draggable toolbar
// ============================================================

function makeDraggable(toolbar, handle) {
    function setPosition(x, y) {
        const maxX = Math.max(
            0, window.innerWidth - toolbar.offsetWidth
        );

        const maxY = Math.max(
            0, window.innerHeight - toolbar.offsetHeight
        );

        toolbar.style.left =
        `${Math.max(0, Math.min(x, maxX))}px`;

        toolbar.style.top =
        `${Math.max(0, Math.min(y, maxY))}px`;

        toolbar.style.right = "auto";
    }

    try {
        const saved = JSON.parse(
            localStorage.getItem(POSITION_KEY)
        );

        if (
            saved &&
            Number.isFinite(saved.x) &&
            Number.isFinite(saved.y)
        ) {
            setPosition(saved.x, saved.y);
        }
    } catch {
        // Use default position.
    }

    handle.style.cursor = "grab";
    handle.style.touchAction = "none";
    handle.title = "Drag to reposition Sweeper";

    let drag = null;

    handle.addEventListener("pointerdown", event => {
        if (event.button !== 0 || drag) return;

        const rect = toolbar.getBoundingClientRect();

        drag = {
            pointerId: event.pointerId,
            offsetX: event.clientX - rect.left,
            offsetY: event.clientY - rect.top
        };

        handle.setPointerCapture(event.pointerId);
        handle.style.cursor = "grabbing";

        event.preventDefault();
        event.stopPropagation();
    });

    handle.addEventListener("pointermove", event => {
        if (!drag || event.pointerId !== drag.pointerId) {
            return;
        }

        setPosition(
            event.clientX - drag.offsetX,
            event.clientY - drag.offsetY
        );
    });

    function stopDragging(event) {
        if (!drag || event.pointerId !== drag.pointerId) {
            return;
        }

        drag = null;
        handle.style.cursor = "grab";

        const rect = toolbar.getBoundingClientRect();

        try {
            localStorage.setItem(
                POSITION_KEY,
                JSON.stringify({
                    x: rect.left,
                    y: rect.top
                })
            );
        } catch {
            // Dragging remains functional.
        }
    }

    handle.addEventListener("pointerup", stopDragging);
    handle.addEventListener("pointercancel", stopDragging);
    handle.addEventListener("lostpointercapture", stopDragging);

    window.addEventListener("resize", () => {
        const rect = toolbar.getBoundingClientRect();
        setPosition(rect.left, rect.top);
    });
}


// ============================================================
// UI helpers
// ============================================================

function createRow() {
    const row = document.createElement("div");

    Object.assign(row.style, {
        display: "flex",
        alignItems: "center",
        gap: "5px"
    });

    return row;
}

function createLabel(text) {
    const label = document.createElement("span");

    label.textContent = text;

    Object.assign(label.style, {
        fontSize: "11px",
        color: "var(--fg-color, #ddd)",
                  userSelect: "none"
    });

    return label;
}

function createNumberField(labelText, defaultValue, min, max) {
    const container = document.createElement("label");

    Object.assign(container.style, {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        gap: "5px",
        flexShrink: "0",
        whiteSpace: "nowrap"
    });

    const label = createLabel(labelText);
    const input = document.createElement("input");

    input.type = "number";
    input.value = defaultValue;
    input.min = min;
    input.max = max;
    input.step = "0.1";

    Object.assign(input.style, {
        width: "60px",
        minWidth: "0",
        height: "27px",
        boxSizing: "border-box",
        padding: "2px 5px",
        borderRadius: "4px",
        border: "1px solid var(--border-color, #555)",
                  background: "var(--comfy-input-bg, #333)",
                  color: "var(--fg-color, #ddd)",
                  fontSize: "12px"
    });

    // Prevent ComfyUI keyboard shortcuts while editing.
    for (const eventName of [
        "keydown",
         "keyup",
         "keypress"
    ]) {
        input.addEventListener(
            eventName,
            event => event.stopPropagation()
        );
    }

    input.addEventListener("input", () => {
        saveSettings();
        updateButtons();
    });

    container.appendChild(label);
    container.appendChild(input);

    return { container, input };
}

function createButton(text) {
    const button = document.createElement("button");

    button.type = "button";
    button.textContent = text;

    Object.assign(button.style, {
        minWidth: "32px",
        height: "28px",
        padding: "0 6px",
        borderRadius: "4px",
        border: "1px solid var(--border-color, #555)",
                  background: "var(--comfy-input-bg, #333)",
                  color: "var(--fg-color, #ddd)",
                  fontSize: "12px",
                  cursor: "pointer"
    });

    return button;
}


// ============================================================
// Extension registration
// ============================================================

app.registerExtension({
    name: "Custom.Sweeper",

    afterConfigureGraph() {
        markCFGDirty();
        syncWorkflow();
    },

    setup() {
        if (document.getElementById("sweeper-toolbar")) {
            return;
        }

        const toolbar = document.createElement("div");

        toolbar.id = "sweeper-toolbar";
        toolbar.dataset.sweeperTabs = "path-v2";

        Object.assign(toolbar.style, {
            position: "fixed",
            top: "65px",
            right: "12px",
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: "12px",
            padding: "6px 8px",
            width: "max-content",
            boxSizing: "border-box",
            borderRadius: "8px",
            border: "1px solid var(--border-color, #555)",
                      background: "var(--comfy-menu-bg, #222)",
                      boxShadow: "0 2px 8px rgba(0,0,0,0.25)",
                      zIndex: "1000"
        });

        // ----------------------------------------------------
        // Header and drag handle
        // ----------------------------------------------------

        const header = createRow();

        const title = createLabel("⠿ Sweeper");

        Object.assign(title.style, {
            fontSize: "13px",
            fontWeight: "bold",
            flex: "1",
            padding: "2px 0",
            whitespace: "nowrap"
        });

        statusLabel = createLabel("");

        statusLabel.style.opacity = "0.7";

        header.appendChild(title);

        const collapseButton = createButton("‹");

        Object.assign(collapseButton.style, {
            minWidth: "20px",
            width: "20px",
            height: "24px",
            padding: "0",
            fontSize: "16px"
        });

        header.appendChild(collapseButton);

        toolbar.appendChild(header);

        // ----------------------------------------------------
        // CFG controls
        // ----------------------------------------------------

        const cfgRow = createRow();

        const seedField = createNumberField(
            "Seed",
            "0",
            "0",
            String(Number.MAX_SAFE_INTEGER)
        );

        seedInput = seedField.input;

        Object.assign(seedInput.style, {
            width: "150px"
        });

        seedInput.step = "1";

        seedInput.title =
        "Starting seed for Sweeper generations";

        cfgRow.appendChild(seedField.container);

        const startField = createNumberField(
            "Start CFG", "4", "0", "100"
        );

        const endField = createNumberField(
            "End CFG", "4", "0", "100"
        );

        const incrementField = createNumberField(
            "Increment", "0.5", "0", "100"
        );

        startInput = startField.input;
        endInput = endField.input;
        incrementInput = incrementField.input;

        cfgRow.appendChild(startField.container);
        cfgRow.appendChild(endField.container);
        cfgRow.appendChild(incrementField.container);

        const stepsField = createNumberField("Steps", "40", "1", "10000");
        stepsInput = stepsField.input;
        stepsInput.step = "1";
        stepsInput.title = "Fixed number of sampling steps for every Sweeper generation";
        cfgRow.appendChild(stepsField.container);

        toolbar.appendChild(cfgRow);

        // ----------------------------------------------------
        // Seed buttons
        // ----------------------------------------------------

        const buttonRow = createRow();

        const seedLabel = createLabel("Seeds");

        seedLabel.style.marginRight = "2px";

        buttonRow.appendChild(seedLabel);

        for (const count of RUN_COUNTS) {
            const button = createButton(String(count));

            button.dataset.count = String(count);

            button.addEventListener(
                "click",
                () => runSweep(count)
            );

            buttons.push(button);
            buttonRow.appendChild(button);
        }

        // ----------------------------------------------------
        // Update Seed checkbox
        // ----------------------------------------------------

        const updateSeedLabel = document.createElement("label");

        Object.assign(updateSeedLabel.style, {
            display: "flex",
            alignItems: "center",
            gap: "4px",
            marginLeft: "6px",
            marginRight: "4px",
            whiteSpace: "nowrap",
            cursor: "pointer"
        });

        updateSeedInput = document.createElement("input");
        updateSeedInput.type = "checkbox";
        updateSeedInput.checked = true;

        Object.assign(updateSeedInput.style, {
            margin: "0",
            cursor: "pointer"
        });

        updateSeedInput.addEventListener("change", () => {
            saveSettings();
            updateButtons();
        });



        updateSeedLabel.appendChild(updateSeedInput);
        updateSeedLabel.appendChild(createLabel("Update Seed"));

        buttonRow.appendChild(updateSeedLabel);

        // ----------------------------------------------------
        // STOP button
        // ----------------------------------------------------

        stopButton = createButton("STOP");

        stopButton.title =
        "Clear queue, interrupt generation, and restore original parameters";

        Object.assign(stopButton.style, {
            minWidth: "52px",
            marginLeft: "auto",
            border: "1px solid #c34a4e",
            background: "#a62d32",
            color: "#ffffff",
            fontWeight: "bold"
        });

        stopButton.addEventListener("click", stopSweep);

        toolbar.appendChild(buttonRow);

        // Keep STOP outside the collapsible rows so the same button remains
        // accessible during ordinary Comfy runs or Sweeper runs.
        toolbar.appendChild(stopButton);

        Object.assign(statusLabel.style, {
            whiteSpace: "nowrap",
            minWidth: "90px",
            textAlign: "right"
        });

        toolbar.appendChild(statusLabel);

        // ----------------------------------------------------
        // Initialize
        // ----------------------------------------------------

        document.body.appendChild(toolbar);

        // ----------------------------------------------------
        // Collapsible toolbar
        // ----------------------------------------------------

        let collapsed = false;

        function setCollapsed(value, reposition = true) {
            const rect = toolbar.getBoundingClientRect();
            collapsed = value;

            cfgRow.style.display = collapsed ? "none" : "flex";
            buttonRow.style.display = collapsed ? "none" : "flex";
            statusLabel.style.display = collapsed ? "none" : "";

            collapseButton.textContent = collapsed ? "›" : "‹";
            collapseButton.title = collapsed
                ? "Expand Sweeper"
                : "Collapse Sweeper";
            collapseButton.setAttribute("aria-label", collapseButton.title);
            collapseButton.setAttribute("aria-expanded", String(!collapsed));

            if (reposition) {
                toolbar.style.left = `${Math.max(0, Math.min(
                    rect.left, window.innerWidth - toolbar.offsetWidth
                ))}px`;
                toolbar.style.top = `${Math.max(0, Math.min(
                    rect.top, window.innerHeight - toolbar.offsetHeight
                ))}px`;
                toolbar.style.right = "auto";
            }
        }

        collapseButton.addEventListener("click", () => {
            setCollapsed(!collapsed);

            try {
                localStorage.setItem(COLLAPSED_KEY, String(collapsed));
                const rect = toolbar.getBoundingClientRect();
                localStorage.setItem(POSITION_KEY, JSON.stringify({
                    x: rect.left,
                    y: rect.top
                }));
            } catch {
                // Collapsing remains functional without local storage.
            }
        });

        try {
            setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "true", false);
        } catch {
            setCollapsed(false, false);
        }

        restoreSettings();
        syncWorkflow();
        // Catch interactions immediately after a tab change, even before the
        // next workflow check. Do not trigger serialization from pointer events.
        toolbar.addEventListener("pointerdown", syncWorkflow, true);
        toolbar.addEventListener("focusin", syncWorkflow, true);
        makeDraggable(toolbar, title);
        updateButtons();

        // Workflow switches and structural edits can change CFG availability.
        // Only serialize when the active graph/version changes or an edit is
        // reported, not on every timer tick.
        api.addEventListener?.("graphChanged", markCFGDirty);
        void refreshCFGAvailability();
        let ticks = 0;
        window.setInterval(() => {
            // Cheap identity check. Retain the 500 ms cadence for graph edits.
            if (syncWorkflow() || ++ticks >= 5) {
                ticks = 0;
                void refreshCFGAvailability();
            }
        }, 100);

        console.log("[Sweeper tabs] Path-based settings loaded.");
    }
});
