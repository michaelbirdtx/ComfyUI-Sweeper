
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

// ============================================================
// ComfyUI Sweeper v0.1
// ============================================================

const RUN_COUNTS = [1, 2, 4, 8, 16];
const SEED_NAMES = ["seed", "noise_seed"];
const PARAMETER_NAMES = [...SEED_NAMES, "cfg"];

const MAX_GENERATIONS = 256;
const PRECISION = 1000000;

const POSITION_KEY = "comfyui-sweeper-position";
const SETTINGS_KEY = "comfyui-sweeper-settings";

let running = false;
let stopping = false;
let submissionTask = null;
let lastRun = null;

let buttons = [];
let stopButton = null;
let startInput = null;
let endInput = null;
let incrementInput = null;
let statusLabel = null;
let updateSeedInput = null;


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


// ============================================================
// Parameter discovery
// ============================================================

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
            : Number.isSafeInteger(value) && value >= 0;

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
                original: value,
                graphNode,
                widgetIndex,
                widget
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

function saveSettings() {
    try {
        localStorage.setItem(
            SETTINGS_KEY,
            JSON.stringify({
                start: startInput.value,
                end: endInput.value,
                increment: incrementInput.value,
                updateSeed: updateSeedInput.checked
            })
        );
    } catch {
        // Sweeper remains functional without local storage.
    }
}

function restoreSettings() {
    try {
        const saved = JSON.parse(
            localStorage.getItem(SETTINGS_KEY)
        );

        if (!saved) return;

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
    let valid = true;

    try {
        cfgCount = getCFGValues().length;
    } catch {
        valid = false;
    }

    for (const button of buttons) {
        const count = Number(button.dataset.count);
        const total = count * cfgCount;

        button.disabled =
        running ||
        stopping ||
        !valid ||
        total > MAX_GENERATIONS;

        button.style.opacity = button.disabled ? "0.5" : "1";

        button.title = !valid
        ? "Invalid CFG settings"
        : total > MAX_GENERATIONS
        ? `Exceeds ${MAX_GENERATIONS} generation limit`
        : `${count} seed(s) × ${cfgCount} CFG value(s) = ${total} generations`;
    }

    for (const input of [startInput, endInput, incrementInput]) {
        input.disabled = running || stopping;
    }

    updateSeedInput.disabled = running || stopping;

    if (!running && !stopping) {
        statusLabel.textContent = valid
        ? `${cfgCount} CFG value${cfgCount === 1 ? "" : "s"}`
        : "Invalid CFG range";
    }
}

function setBusy(busy) {
    running = busy;
    updateButtons();
}


// ============================================================
// Live widget handling
// ============================================================

function targetStillExists(target, graph) {
    if (app.graph !== graph) return false;

    const currentNode = app.graph.getNodeById(
        Number(target.ownerId)
    );

    return (
        currentNode === target.graphNode &&
        currentNode.widgets?.includes(target.widget)
    );
}

function restoreOriginalParameters(run) {
    if (!run || run.graph !== app.graph) return;

    for (const target of run.targets) {
        if (!targetStillExists(target, run.graph)) continue;

        target.widget.value = target.original;

        console.log(
            `[Sweeper] Restored ${target.name} to ${target.original}`
        );
    }

    app.graph.setDirtyCanvas(true, true);
}


// ============================================================
// Combined seed and CFG sweep
// ============================================================

async function runSweep(seedCount) {
    if (running || stopping) return;

    const updateSeed = updateSeedInput.checked;

    setBusy(true);

    let queued = 0;
    let targets = [];
    let cfgValues = [];
    let run = null;

    submissionTask = (async () => {
        try {
            cfgValues = getCFGValues();

            const total = seedCount * cfgValues.length;

            if (total > MAX_GENERATIONS) {
                throw new Error(
                    `Batch exceeds the ${MAX_GENERATIONS} generation limit.`
                );
            }

            const graph = app.graph;
            const template = await app.graphToPrompt();

            if (stopping) return;

            if (app.graph !== graph) {
                throw new Error("Workflow changed during preparation.");
            }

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

            if (cfgTargets.length === 0) {
                throw new Error(
                    "No supported CFG widgets found."
                );
            }

            for (const target of seedTargets) {
                const finalSeed = target.original +
                    (updateSeed ? seedCount : seedCount - 1);
                if (!Number.isSafeInteger(finalSeed)) {
                    throw new Error(
                        "Seed range exceeds JavaScript's safe integer limit."
                    );
                }
            }

            run = {
                graph,
                targets
            };

            lastRun = run;

            // Seed is the outer loop.
            // CFG is the inner loop.
            sweep:
            for (let i = 0; i < seedCount; i++) {
                for (const cfg of cfgValues) {
                    if (stopping) break sweep;

                    if (app.graph !== graph) {
                        throw new Error(
                            "Workflow changed during submission."
                        );
                    }

                    const prompt = structuredClone(template);

                    for (const target of targets) {
                        const value = target.name === "cfg"
                        ? cfg
                        : target.original + i;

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

                    await api.queuePrompt(0, prompt);

                    queued++;

                    statusLabel.textContent =
                    `Queuing ${queued}/${total}`;

                    console.log(
                        `[Sweeper] Queued ${queued}/${total}`,
                        `seed offset: ${i}`,
                        `CFG: ${cfg}`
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
            // Advance to the next unused seed.
            // Leave the visible CFG unchanged.
            if (
                !stopping &&
                updateSeed &&
                run &&
                queued > 0
            ) {
                const seedsUsed = Math.ceil(
                    queued / cfgValues.length
                );

                for (const target of targets) {
                    if (!SEED_NAMES.includes(target.name)) {
                        continue;
                    }

                    if (!targetStillExists(target, run.graph)) {
                        continue;
                    }

                    target.widget.value =
                    target.original + seedsUsed;
                }

                if (app.graph === run.graph) {
                    app.graph.setDirtyCanvas(true, true);
                }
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

        restoreOriginalParameters(lastRun);

        lastRun = null;

        console.log(
            "[Sweeper] Queue cleared, interrupt requested, parameters restored."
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

    setup() {
        if (document.getElementById("sweeper-toolbar")) {
            return;
        }

        const toolbar = document.createElement("div");

        toolbar.id = "sweeper-toolbar";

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

        toolbar.appendChild(header);

        // ----------------------------------------------------
        // CFG controls
        // ----------------------------------------------------

        const cfgRow = createRow();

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

        updateSeedLabel.title =
        "Update the workflow seed to the next unused seed after a sweep";

            updateSeedInput.addEventListener("change", saveSettings);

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

        buttonRow.appendChild(stopButton);
        toolbar.appendChild(buttonRow);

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

        restoreSettings();
        makeDraggable(toolbar, title);
        updateButtons();

        console.log("[Sweeper] v0.1 loaded.");
    }
});
