<script lang="ts">
    import { onMount } from "svelte";
    import Button from "$lib/components/Button.svelte";
    import Dropdown from "$lib/components/Dropdown.svelte";
    import Input from "$lib/components/Input.svelte";
    import { confirm as confirmDialog } from "$lib/components/Dialog.svelte";

    type Match = {
        key: string; comp_level: string; set_number: number; match_number: number;
        alliances: { red: { team_keys: string[] }; blue: { team_keys: string[] } };
    };
    type Robot = { teamNumber: string; x: number; y: number; alliance: "red" | "blue" };
    type Annotation = { tool: "pen" | "laser" | "highlighter"; color: string; points: { x: number; y: number }[] };
    type Plan = {
        id: string; eventKey: string; matchKey: string; authorId: string; fieldImage: string;
        robots: Robot[]; obstacles: string[]; annotations: Annotation[];
        createdAt: string; updatedAt: string;
        author?: { authorUsername?: string; authorFirstName?: string; authorLastName?: string };
    };

    let { data } = $props();
    let year = $state(new Date().getFullYear());
    let events: { key: string; name: string }[] = $state([]);
    let eventKey = $state("");
    let matches: Match[] = $state([]);
    let selectedMatchKey = $state("");
    let plans: Plan[] = $state([]);
    let selectedPlanId = $state("");
    let fieldImage = $state("/scouting/example-field.svg");
    let robots: Robot[] = $state([]);
    let obstaclesText = $state("");
    let annotations: Annotation[] = $state([]);
    let selectedTool: Annotation["tool"] = $state("pen");
    let selectedColor = $state("#facc15");
    let keyboardRobot = $state("");
    let fieldWrapper: HTMLDivElement | null = $state(null);
    let canvas: HTMLCanvasElement | null = $state(null);
    let currentStroke: Annotation | null = $state(null);
    let movingTeam: string | null = $state(null);
    let errorMessage = $state("");
    let statusMessage = $state("");
    let loading = $state(false);

    const request = async (url: string, options?: RequestInit) => {
        const response = await fetch(url, options);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
        return result;
    };
    const selectedMatch = $derived(matches.find((match) => match.key === selectedMatchKey) ?? null);
    const selectedPlan = $derived(plans.find((plan) => plan.id === selectedPlanId) ?? null);
    const ownPlan = $derived(plans.find((plan) => plan.authorId === data.user.id) ?? null);
    const canEdit = $derived(Boolean(
        data.canModerate ||
        (data.canPerform && (!selectedPlan || selectedPlan.authorId === data.user.id)),
    ));
    const obstacles = $derived(obstaclesText.split("\n").map((item) => item.trim().slice(0, 100)).filter(Boolean).slice(0, 40));
    const labelForMatch = (match: Match) => {
        const label = match.comp_level === "qm" ? "Qual" : match.comp_level.toUpperCase();
        return `${label} ${match.set_number > 1 ? `${match.set_number}-` : ""}${match.match_number}`;
    };

    function defaultsForMatch(match: Match) {
        const red = match.alliances.red.team_keys.map((key, index) => ({
            teamNumber: key.replace(/^frc/i, ""), x: 0.12 + index * 0.12, y: 0.25 + (index % 2) * 0.5, alliance: "red" as const,
        }));
        const blue = match.alliances.blue.team_keys.map((key, index) => ({
            teamNumber: key.replace(/^frc/i, ""), x: 0.88 - index * 0.12, y: 0.25 + (index % 2) * 0.5, alliance: "blue" as const,
        }));
        return [...red, ...blue];
    }

    async function loadEvents() {
        errorMessage = "";
        loading = true;
        try {
            events = await request(`/api/scouting/events?year=${year}`);
            if (!events.some((event) => event.key === eventKey)) eventKey = events[0]?.key ?? "";
            await loadEventMatches();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load competition events";
        } finally {
            loading = false;
        }
    }

    async function loadEventMatches() {
        if (!eventKey) {
            matches = [];
            selectedMatchKey = "";
            plans = [];
            selectedPlanId = "";
            robots = [];
            annotations = [];
            obstaclesText = "";
            return;
        }
        matches = await request(`/api/scouting/events/${encodeURIComponent(eventKey)}/matches`);
        if (!matches.some((match) => match.key === selectedMatchKey)) selectedMatchKey = matches[0]?.key ?? "";
        await loadPlans();
    }

    const localDraftKey = (event: string, match: string) => `scouting-plan-${data.user.id}-${event}-${match}`;

    async function loadPlans(preferPlanId?: string) {
        if (!eventKey || !selectedMatchKey) return;
        plans = await request(`/api/scouting/plans?eventKey=${encodeURIComponent(eventKey)}&matchKey=${encodeURIComponent(selectedMatchKey)}`);
        const preferred = preferPlanId ? plans.find((plan) => plan.id === preferPlanId) : null;
        const own = preferred ?? plans.find((plan) => plan.authorId === data.user.id) ?? null;
        if (own) {
            selectedPlanId = own.id;
            showPlan(own);
        } else {
            selectedPlanId = "";
            resetDraft();
        }
        const key = localDraftKey(eventKey, selectedMatchKey);
        try {
            const localValue = localStorage.getItem(key);
            if (localValue) {
                const localPlan = JSON.parse(localValue);
                if (localPlan.synced) return;
                const savedAt = new Date(localPlan.savedAt).getTime();
                const serverUpdatedAt = own ? new Date(own.updatedAt).getTime() : 0;
                if (Number.isFinite(savedAt) && savedAt > serverUpdatedAt) {
                    selectedPlanId = localPlan.id ?? own?.id ?? "";
                    fieldImage = localPlan.fieldImage;
                    robots = localPlan.robots;
                    keyboardRobot = robots[0]?.teamNumber ?? "";
                    obstaclesText = localPlan.obstacles.join("\n");
                    annotations = localPlan.annotations;
                    statusMessage = "Showing your unsynced local strategy draft.";
                }
            }
        } catch (error) {
            errorMessage = `Unable to read the local strategy draft: ${error instanceof Error ? error.message : "invalid data"}`;
        }
    }

    function resetDraft() {
        if (!selectedMatch) return;
        fieldImage = "/scouting/example-field.svg";
        robots = defaultsForMatch(selectedMatch);
        keyboardRobot = robots[0]?.teamNumber ?? "";
        obstaclesText = "";
        annotations = [];
    }

    function showPlan(plan: Plan) {
        selectedPlanId = plan.id;
        fieldImage = plan.fieldImage;
        robots = structuredClone(plan.robots);
        keyboardRobot = robots[0]?.teamNumber ?? "";
        obstaclesText = plan.obstacles.join("\n");
        annotations = structuredClone(plan.annotations);
    }

    async function selectMatch(matchKey: string) {
        selectedMatchKey = matchKey;
        try {
            await loadPlans();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load match strategy";
        }
    }

    async function persistPlan(createCopy = false) {
        if (!selectedMatch || !eventKey || (!data.canPerform && !data.canModerate)) return;
        const body: Partial<Plan> & { eventKey: string; matchKey: string; fieldImage: string; robots: Robot[]; obstacles: string[]; annotations: Annotation[] } = {
            eventKey, matchKey: selectedMatch.key, fieldImage, robots, obstacles, annotations,
        };
        if (!createCopy && selectedPlan && (selectedPlan.authorId === data.user.id || data.canModerate)) {
            body.id = selectedPlan.id;
        }
        const key = localDraftKey(eventKey, selectedMatch.key);
        const localDraft = { ...body, authorId: data.user.id, savedAt: new Date().toISOString(), synced: false };
        try {
            localStorage.setItem(key, JSON.stringify(localDraft));
        } catch (error) {
            errorMessage = `Unable to save a local copy: ${error instanceof Error ? error.message : "storage unavailable"}`;
            return;
        }
        statusMessage = "Strategy saved on this device.";
        if (!navigator.onLine) {
            statusMessage = "Strategy saved locally; it will sync when you are online.";
            return;
        }
        errorMessage = "";
        try {
            const result = await request("/api/scouting/plans", {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
            });
            // Remove unsynced local draft so clock skew never re-triggers draft restore/re-POST loops
            localStorage.removeItem(key);
            statusMessage = "Strategy saved to the server.";
            await loadPlans(result.id);
        } catch (error) {
            errorMessage = `Strategy remains saved locally; server sync failed: ${error instanceof Error ? error.message : "request failed"}`;
        }
    }

    async function syncLocalPlan() {
        if (!navigator.onLine || !selectedMatch || !data.canPerform) return;
        const key = localDraftKey(eventKey, selectedMatch.key);
        const saved = localStorage.getItem(key);
        if (!saved) return;
        const localPlan = JSON.parse(saved);
        if (localPlan.synced) return;
        const targetId = localPlan.id ?? ownPlan?.id;
        const result = await request("/api/scouting/plans", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                eventKey: localPlan.eventKey,
                matchKey: localPlan.matchKey,
                fieldImage: localPlan.fieldImage,
                robots: localPlan.robots,
                obstacles: localPlan.obstacles,
                annotations: localPlan.annotations,
                ...(targetId ? { id: targetId } : {}),
            }),
        });
        localStorage.removeItem(key);
        statusMessage = "Your locally saved strategy is synced.";
        await loadPlans(result.id ?? targetId);
    }

    function pointFromEvent(event: PointerEvent) {
        const bounds = fieldWrapper!.getBoundingClientRect();
        return {
            x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
            y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
        };
    }

    function pointerDown(event: PointerEvent) {
        if (!canEdit || !fieldWrapper) return;
        const robotElement = (event.target as HTMLElement).closest("[data-robot]");
        if (robotElement) {
            movingTeam = robotElement.getAttribute("data-robot");
            fieldWrapper.setPointerCapture(event.pointerId);
            event.preventDefault();
            return;
        }
        if (annotations.length >= 100) {
            errorMessage = "Maximum of 100 annotation strokes reached. Clear drawings to continue.";
            return;
        }
        const point = pointFromEvent(event);
        currentStroke = { tool: selectedTool, color: selectedColor, points: [point] };
        annotations = [...annotations, currentStroke];
        fieldWrapper.setPointerCapture(event.pointerId);
    }

    function pointerMove(event: PointerEvent) {
        if (!fieldWrapper || (!currentStroke && !movingTeam)) return;
        const point = pointFromEvent(event);
        if (movingTeam) {
            robots = robots.map((robot) => robot.teamNumber === movingTeam ? { ...robot, ...point } : robot);
        } else if (currentStroke) {
            currentStroke.points.push(point);
            annotations = [...annotations.slice(0, -1), { ...currentStroke, points: [...currentStroke.points] }];
        }
    }

    function pointerUp() {
        movingTeam = null;
        currentStroke = null;
    }

    function keyboardField(event: KeyboardEvent) {
        if (!canEdit || !keyboardRobot || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const step = event.shiftKey ? 0.05 : 0.01;
        robots = robots.map((robot) => robot.teamNumber !== keyboardRobot ? robot : {
            ...robot,
            x: Math.min(1, Math.max(0, robot.x + (event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0))),
            y: Math.min(1, Math.max(0, robot.y + (event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0))),
        });
    }

    function drawAnnotations(context: CanvasRenderingContext2D, width: number, height: number, list: Annotation[], scale = 1) {
        for (const annotation of list) {
            if (!annotation.points.length) continue;
            context.save();
            context.strokeStyle = annotation.color;
            context.fillStyle = annotation.color;
            context.lineCap = "round";
            context.lineJoin = "round";
            if (annotation.tool === "highlighter") {
                context.globalAlpha = 0.3;
                context.lineWidth = 18 * scale;
            } else if (annotation.tool === "laser") {
                context.globalAlpha = 0.9;
                context.lineWidth = 4 * scale;
                context.shadowColor = annotation.color;
                context.shadowBlur = 12 * scale;
                context.setLineDash([8 * scale, 6 * scale]);
            } else {
                context.globalAlpha = 1;
                context.lineWidth = 3 * scale;
            }
            if (annotation.points.length === 1) {
                const p = annotation.points[0];
                context.beginPath();
                context.arc(p.x * width, p.y * height, Math.max(2, context.lineWidth / 2), 0, Math.PI * 2);
                context.fill();
            } else {
                context.beginPath();
                context.moveTo(annotation.points[0].x * width, annotation.points[0].y * height);
                for (const point of annotation.points.slice(1)) context.lineTo(point.x * width, point.y * height);
                context.stroke();
            }
            context.restore();
        }
    }

    function redraw() {
        if (!canvas || !fieldWrapper) return;
        const bounds = fieldWrapper.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = bounds.width * ratio;
        canvas.height = bounds.height * ratio;
        const context = canvas.getContext("2d");
        if (!context) return;
        context.scale(ratio, ratio);
        drawAnnotations(context, bounds.width, bounds.height, annotations, 1);
    }

    async function uploadFieldImage(file?: File) {
        if (!file) return;
        const formData = new FormData();
        formData.set("file", file);
        try {
            const result = await request("/api/scouting/upload", { method: "POST", body: formData });
            fieldImage = result.url;
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to upload field image";
        }
    }

    function exportPlan(plan: Plan, format: "json" | "png") {
        if (format === "json") {
            const blob = new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" });
            download(blob, `scouting-${plan.matchKey}-${plan.authorId}.json`);
            return;
        }
        const image = new Image();
        image.onload = () => {
            const exportCanvas = document.createElement("canvas");
            exportCanvas.width = 1600;
            exportCanvas.height = 800;
            const context = exportCanvas.getContext("2d");
            if (!context) {
                errorMessage = "Unable to export strategy image";
                return;
            }
            context.drawImage(image, 0, 0, exportCanvas.width, exportCanvas.height);
            drawAnnotations(context, exportCanvas.width, exportCanvas.height, plan.annotations, 1.7);
            for (const robot of plan.robots) {
                context.beginPath();
                context.arc(robot.x * exportCanvas.width, robot.y * exportCanvas.height, 28, 0, Math.PI * 2);
                context.fillStyle = robot.alliance === "red" ? "#b91c1c" : "#1d4ed8";
                context.fill();
                context.lineWidth = 4;
                context.strokeStyle = "white";
                context.stroke();
                context.font = "bold 20px sans-serif";
                context.textAlign = "center";
                context.fillStyle = "white";
                context.fillText(robot.teamNumber, robot.x * exportCanvas.width, robot.y * exportCanvas.height + 7);
            }
            context.font = "bold 18px sans-serif";
            context.textAlign = "left";
            plan.obstacles.forEach((obstacle, index) => {
                context.fillStyle = "rgba(0,0,0,.7)";
                context.fillRect(12, 12 + index * 32, Math.min(500, context.measureText(obstacle).width + 20), 28);
                context.fillStyle = "white";
                context.fillText(obstacle, 20, 32 + index * 32);
            });
            exportCanvas.toBlob((blob) => {
                if (blob) download(blob, `scouting-${plan.matchKey}-${plan.authorId}.png`);
                else errorMessage = "Unable to export strategy image";
            }, "image/png");
        };
        image.onerror = () => errorMessage = "Unable to load field image for export";
        image.src = plan.fieldImage;
    }

    function download(blob: Blob, filename: string) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function deletePlan(plan: Plan) {
        if (!await confirmDialog("Delete strategy", `Soft-delete ${plan.authorId === data.user.id ? "your" : "this"} strategy? It remains available to moderators.`)) return;
        try {
            await request(`/api/scouting/plans?id=${encodeURIComponent(plan.id)}`, { method: "DELETE" });
            if (plan.authorId === data.user.id) {
                localStorage.removeItem(localDraftKey(eventKey, plan.matchKey));
            }
            statusMessage = "Strategy marked deleted.";
            await loadPlans();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to delete strategy";
        }
    }

    function planActions(plan: Plan) {
        const actions: string[] = [];
        if (data.canPerform || data.canModerate) actions.push("Create a copy");
        actions.push("Export as JSON", "Export as PNG");
        if (plan.authorId === data.user.id || data.canModerate) actions.push("Delete");
        return actions;
    }

    async function handlePlanAction(plan: Plan, index: number) {
        const action = planActions(plan)[index];
        if (action === "Create a copy") {
            showPlan(plan);
            await persistPlan(true);
        } else if (action === "Export as JSON") exportPlan(plan, "json");
        else if (action === "Export as PNG") exportPlan(plan, "png");
        else if (action === "Delete") await deletePlan(plan);
    }

    $effect(() => {
        annotations;
        if (canvas && fieldWrapper) requestAnimationFrame(redraw);
    });

    $effect(() => {
        const el = fieldWrapper;
        if (!el) return;
        const observer = new ResizeObserver(() => redraw());
        observer.observe(el);
        return () => observer.disconnect();
    });

    onMount(() => {
        const onOnline = () => void syncLocalPlan().catch((error) =>
            errorMessage = error instanceof Error ? error.message : "Unable to sync local strategy");
        window.addEventListener("online", onOnline);
        void loadEvents().then(() => syncLocalPlan()).catch((error) =>
            errorMessage = error instanceof Error ? error.message : "Unable to sync local strategy");
        return () => {
            window.removeEventListener("online", onOnline);
        };
    });
</script>

<svelte:head>
    <title>Scouting Strategy | The Green Alliance</title>
</svelte:head>

<div class="max-w-[1500px] mx-auto space-y-5">
    <div>
        <h1 class="text-3xl font-bold">Match Strategy</h1>
        <p class="text-sm text-gray-300 mt-2">Review matchup data, reposition robots, and save personal strategy annotations.</p>
    </div>
    {#if errorMessage}<p role="alert" class="p-3 bg-red-900/50 border border-red-500">{errorMessage}</p>{/if}
    {#if statusMessage}<p role="status" class="p-3 bg-green-900/50 border border-green-500">{statusMessage}</p>{/if}
    <div class="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <aside class="border border-gray-600 bg-gray-700/40 p-3 space-y-3">
            <h2 class="text-lg font-bold">Incoming Match</h2>
            <div class="flex gap-2 items-end">
                <div class="flex-1">
                    <Input name="Year" type="number" min="1992" max={new Date().getFullYear() + 1} bind:value={year} />
                </div>
                <Button onclick={loadEvents}>Load</Button>
            </div>
            <label class="block text-sm">Event
                <select class="mt-2 w-full p-2 bg-gray-100 dark:bg-gray-900 border border-gray-600" bind:value={eventKey}
                    onchange={() => { selectedMatchKey = ""; void loadEventMatches().catch((error) => errorMessage = error.message); }}>
                    <option value="">Select event</option>
                    {#each events as event}<option value={event.key}>{event.name}</option>{/each}
                </select>
            </label>
            <div class="max-h-[55vh] overflow-y-auto space-y-1">
                {#each matches as match (match.key)}
                    <Button transparent class="!justify-start !w-full !text-left !normal-case !font-normal {selectedMatchKey === match.key ? '!bg-green-800/60' : ''}"
                        onclick={() => selectMatch(match.key)}>
                        <div class="w-full text-left">
                            <span class="block font-bold">{labelForMatch(match)}</span>
                            <span class="block text-xs text-gray-300">
                                R: {match.alliances.red.team_keys.map((team) => team.replace(/^frc/i, "")).join(" · ")}<br />
                                B: {match.alliances.blue.team_keys.map((team) => team.replace(/^frc/i, "")).join(" · ")}
                            </span>
                        </div>
                    </Button>
                {/each}
            </div>
        </aside>

        <main class="space-y-4 min-w-0">
            {#if loading}<p role="status">Loading event schedule…</p>{/if}
            {#if selectedMatch}
                <section class="border border-gray-600 bg-gray-700/40 p-4 space-y-4">
                    <div class="flex flex-wrap justify-between gap-3">
                        <div>
                            <h2 class="text-2xl font-bold">{events.find((event) => event.key === eventKey)?.name ?? eventKey} · {labelForMatch(selectedMatch)}</h2>
                            <p class="text-sm text-gray-300">Robots default to their TBA alliance starting locations; drag them to plan.</p>
                        </div>
                        {#if plans.length}
                            <label class="text-sm">View a scout's plan
                                <select class="mt-2 p-2 bg-gray-100 dark:bg-gray-900 border border-gray-600"
                                    value={selectedPlanId} onchange={(event) => {
                                        const plan = plans.find((item) => item.id === event.currentTarget.value);
                                        if (plan) showPlan(plan);
                                        else {
                                            selectedPlanId = "";
                                            resetDraft();
                                        }
                                    }}>
                                    <option value="">New personal plan</option>
                                    {#each plans as plan}
                                        <option value={plan.id}>{plan.author?.authorFirstName} {plan.author?.authorLastName} · {plan.id.slice(0, 8)}</option>
                                    {/each}
                                </select>
                            </label>
                        {/if}
                    </div>

                    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
                        <div class="space-y-3">
                            <div bind:this={fieldWrapper} class="relative w-full aspect-[2/1] overflow-hidden border-2 border-gray-400 touch-none select-none"
                                role="button" aria-label="Interactive field for dragging robots and drawing strategy annotations"
                                tabindex="0" onkeydown={keyboardField} onpointerdown={pointerDown} onpointermove={pointerMove}
                                onpointerup={pointerUp} onpointercancel={pointerUp}>
                                <img src={fieldImage} alt="Competition field for strategy planning" class="absolute inset-0 w-full h-full object-fill pointer-events-none" onload={redraw} />
                                <canvas bind:this={canvas} class="absolute inset-0 w-full h-full pointer-events-none"></canvas>
                                {#each robots as robot (robot.teamNumber)}
                                    <div data-robot={robot.teamNumber}
                                        class="absolute z-10 grid h-10 w-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white text-xs font-bold text-white shadow-lg {canEdit ? 'cursor-move' : 'cursor-default'} {robot.alliance === 'red' ? 'bg-red-700' : 'bg-blue-700'}"
                                        style={`left:${robot.x * 100}%;top:${robot.y * 100}%`}>
                                        {robot.teamNumber}
                                    </div>
                                {/each}
                                {#each obstacles as obstacle, index}
                                    <span class="absolute left-2 z-20 bg-black/65 px-2 py-1 text-xs text-white"
                                        style={`top:${Math.min(90, index * 8 + 2)}%`}>{obstacle}</span>
                                {/each}
                            </div>
                            <div class="flex flex-wrap items-center gap-2">
                                <span class="text-sm font-semibold">Tool:</span>
                                <Button transparent disabled={!canEdit} class={selectedTool === "pen" ? "!bg-neutral-400/50" : ""} onclick={() => selectedTool = "pen"}>Pen</Button>
                                <Button transparent disabled={!canEdit} class={selectedTool === "laser" ? "!bg-neutral-400/50" : ""} onclick={() => selectedTool = "laser"}>Laser</Button>
                                <Button transparent disabled={!canEdit} class={selectedTool === "highlighter" ? "!bg-neutral-400/50" : ""} onclick={() => selectedTool = "highlighter"}>Highlighter</Button>
                                <input type="color" aria-label="Annotation color" bind:value={selectedColor} disabled={!canEdit} class="h-10 w-12 bg-transparent disabled:opacity-40" />
                                <Button transparent disabled={!canEdit} onclick={() => annotations = []}>Clear Drawings</Button>
                            </div>
                            {#if robots.length}
                                <label class="text-sm">Keyboard robot position
                                    <select bind:value={keyboardRobot} disabled={!canEdit} class="ml-2 p-2 bg-gray-100 dark:bg-gray-900 border border-gray-600 disabled:opacity-50">
                                        {#each robots as robot}<option value={robot.teamNumber}>{robot.alliance} · {robot.teamNumber}</option>{/each}
                                    </select>
                                    <span class="ml-2 text-xs text-gray-300">Focus the field and use arrow keys; Shift moves farther.</span>
                                </label>
                            {/if}
                        </div>
                        <aside class="space-y-3 border border-gray-600 p-3">
                            <h3 class="font-bold">Field Setup</h3>
                            <label class="block text-sm">Field image (default example included)
                                <input type="file" accept="image/*" onchange={(event) => uploadFieldImage(event.currentTarget.files?.[0])}
                                    class="mt-2 block w-full text-xs" disabled={!canEdit} />
                            </label>
                            <label class="block text-sm">Obstacles and setup notes (one per line)
                                <textarea bind:value={obstaclesText} rows="5" maxlength="4000" disabled={!canEdit}
                                    placeholder="Describe obstacles and field setup"
                                    class="mt-2 w-full p-2 bg-gray-100 dark:bg-gray-900 border border-gray-600"></textarea>
                            </label>
                            <p class="text-xs text-gray-300">Robot positions are editable by dragging markers on the field.</p>
                            {#if canEdit}
                                <div class="flex flex-wrap gap-2">
                                    <Button onclick={() => persistPlan()}>Save Plan</Button>
                                    <Button transparent onclick={() => persistPlan(true)}>Save a Copy</Button>
                                </div>
                            {:else}
                                <p class="text-xs text-amber-300">This plan belongs to another scout and is read-only.</p>
                            {/if}
                        </aside>
                    </div>
                </section>
            {/if}

            {#if plans.length}
                <section class="border border-gray-600 bg-gray-700/40 p-4 space-y-3">
                    <h2 class="text-xl font-bold">Saved Match Annotations</h2>
                    {#each plans as plan (plan.id)}
                        <article class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-600 py-2">
                            <div>
                                <p class="font-semibold">{plan.author?.authorFirstName} {plan.author?.authorLastName}</p>
                                <p class="text-xs text-gray-400">{plan.author?.authorUsername} · {new Date(plan.createdAt).toLocaleString()}</p>
                            </div>
                            <div class="flex gap-2">
                                <Button transparent onclick={() => showPlan(plan)}>View</Button>
                                <Dropdown items={planActions(plan)} onselect={(index: number) => handlePlanAction(plan, index)} buttonText="Actions" direction="right" />
                            </div>
                        </article>
                    {/each}
                </section>
            {/if}
        </main>
    </div>
</div>
