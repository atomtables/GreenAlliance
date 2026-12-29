<script lang="ts">
    import { onMount } from "svelte";
    import Button from "$lib/components/Button.svelte";
    import IconButton from "$lib/components/IconButton.svelte";
    import Input from "$lib/components/Input.svelte";
    import { confirm as confirmDialog } from "$lib/components/Dialog.svelte";
    import Toast, { showToast } from "$lib/components/Toast.svelte";
    import { randomUuid } from "$lib/client/uuid";

    type Question = { id: string; label: string; type: "short" | "long" | "choice" | "dropdown" | "image"; options?: string[]; required?: boolean };
    type ScoutingForm = { id: string; title: string; description: string; questions: Question[]; deleted: boolean };
    type TbaEvent = { key: string; name: string; start_date: string; city?: string; state_prov?: string };
    type Team = { key: string; team_number: number; nickname: string };

    let { data } = $props();
    let events: TbaEvent[] = $state([]);
    let teams: Team[] = $state([]);
    let forms: ScoutingForm[] = $state([]);
    let submissions: any[] = $state([]);
    let year = $state(new Date().getFullYear());
    let eventKey = $state("");
    let teamNumber = $state("");
    let selectedFormId = $state("");
    let answers: Record<string, string> = $state({});
    let draft: any = $state(null);
    let loading = $state(false);
    let message = $state("");
    let errorMessage = $state("");
    let fileInputEpoch = $state(0);

    const request = async (url: string, options?: RequestInit) => {
        const response = await fetch(url, options);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
        return result;
    };
    const selectedForm = $derived(forms.find((form) => form.id === selectedFormId) ?? null);
    const selectedEvent = $derived(events.find((event) => event.key === eventKey) ?? null);

    const isImageAnswer = (form: ScoutingForm | undefined, questionId: string, answer: unknown) => {
        if (typeof answer !== "string") return false;
        const q = form?.questions.find((item) => item.id === questionId);
        return q?.type === "image" || /^\/api\/scouting\/media\/[0-9a-f-]{36}$/i.test(answer);
    };

    async function loadForms() {
        try {
            forms = await request("/api/scouting/forms");
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load scouting forms";
        }
    }

    async function loadTeams() {
        if (!eventKey) {
            teams = [];
            return;
        }
        teams = await request(`/api/scouting/events/${encodeURIComponent(eventKey)}/teams`);
    }

    async function loadSubmissions() {
        if (!eventKey || !teamNumber) {
            submissions = [];
            return;
        }
        submissions = await request(
            `/api/scouting/submissions?eventKey=${encodeURIComponent(eventKey)}&teamNumber=${encodeURIComponent(teamNumber)}`,
        );
    }

    async function loadEvents() {
        errorMessage = "";
        loading = true;
        try {
            events = await request(`/api/scouting/events?year=${year}`);
            if (!events.some((event) => event.key === eventKey)) {
                eventKey = events[0]?.key ?? "";
                teamNumber = "";
            }
            await loadTeams();
            await loadSubmissions();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load scouting events";
        } finally {
            loading = false;
        }
    }

    async function selectEvent(value: string) {
        eventKey = value;
        teams = [];
        teamNumber = "";
        submissions = [];
        try {
            await loadTeams();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load event teams";
        }
    }

    async function selectTeam(value: string) {
        teamNumber = value;
        try {
            await loadSubmissions();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load team scouting data";
        }
    }

    function changeForm(formId: string) {
        selectedFormId = formId;
        answers = {};
        fileInputEpoch += 1;
    }

    function newDraft() {
        draft = { title: "", description: "", questions: [] };
    }

    function editDraft(form: ScoutingForm) {
        draft = {
            id: form.id,
            title: form.title,
            description: form.description,
            questions: form.questions.map((question) => ({
                ...question,
                optionsText: question.options?.join("\n") ?? "",
            })),
        };
    }

    function addQuestion(type: Question["type"]) {
        if (!draft) return;
        draft.questions.push({
            id: randomUuid(), label: "", type, required: false, options: [],
            optionsText: "",
        });
    }

    async function saveForm() {
        if (!draft) return;
        message = "";
        errorMessage = "";
        try {
            const body = {
                ...draft,
                questions: draft.questions.map((question: any) => ({
                    id: question.id,
                    label: question.label.trim(),
                    type: question.type,
                    required: Boolean(question.required),
                    ...(["choice", "dropdown"].includes(question.type)
                        ? { options: question.optionsText.split("\n").map((value: string) => value.trim()).filter(Boolean) }
                        : {}),
                })),
            };
            const saved = await request("/api/scouting/forms", {
                method: draft.id ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            message = "Form saved.";
            showToast("Form saved", { icon: "check" });
            draft = null;
            await loadForms();
            changeForm(saved.id);
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to save form";
        }
    }

    async function deleteForm(id: string) {
        if (!await confirmDialog("Delete form", "Delete this form? Existing submissions will be retained.")) return;
        try {
            await request(`/api/scouting/forms?id=${encodeURIComponent(id)}`, { method: "DELETE" });
            message = "Form deleted. Existing responses remain available.";
            if (selectedFormId === id) changeForm("");
            await loadForms();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to delete form";
        }
    }

    async function uploadAnswerImage(questionId: string, file?: File) {
        if (!file) return;
        const formData = new FormData();
        formData.set("file", file);
        try {
            const result = await request("/api/scouting/upload", { method: "POST", body: formData });
            answers[questionId] = result.url;
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to upload image";
        }
    }

    async function submitAnswers() {
        if (!selectedForm || !eventKey || !teamNumber) return;
        message = "";
        errorMessage = "";
        const filteredAnswers: Record<string, string> = {};
        for (const question of selectedForm.questions) {
            const val = answers[question.id];
            if (val !== undefined && val !== "") {
                filteredAnswers[question.id] = val;
            }
        }
        try {
            await request("/api/scouting/submissions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    id: randomUuid(), formId: selectedForm.id, eventKey, teamNumber, answers: filteredAnswers,
                }),
            });
            answers = {};
            fileInputEpoch += 1;
            message = "Scouting response submitted.";
            showToast("Scouting response submitted", { icon: "check" });
            await loadSubmissions();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to submit scouting data";
        }
    }

    async function exportScoutingData() {
        try {
            const query = eventKey ? `?eventKey=${encodeURIComponent(eventKey)}` : "";
            const response = await fetch(`/api/scouting/export${query}`);
            if (!response.ok) {
                const result = await response.json().catch(() => ({}));
                throw new Error(result.error ?? `Export failed (${response.status})`);
            }
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = `scouting-${eventKey || "all-events"}.json`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to export scouting data";
        }
    }

    onMount(() => {
        void loadForms();
        void loadEvents();
    });
</script>

<svelte:head>
    <title>Scouting Team Data | The Green Alliance</title>
</svelte:head>

<div class="max-w-6xl mx-auto space-y-6">
    <div>
        <div class="flex flex-wrap items-end justify-between gap-3">
            <div>
                <h1 class="text-3xl font-bold">Team Data</h1>
                <p class="text-sm text-gray-300 mt-2">Create scouting forms and collect event- and team-specific responses.</p>
            </div>
            {#if data.canManage}<Button transparent onclick={exportScoutingData}>Export Scouting Data</Button>{/if}
        </div>
    </div>

    {#if errorMessage}<p role="alert" class="p-3 bg-red-900/50 border border-red-500">{errorMessage}</p>{/if}
    {#if message}<p role="status" class="p-3 bg-green-900/50 border border-green-500">{message}</p>{/if}

    <section class="p-4 border border-gray-600 bg-gray-700/40 space-y-4">
        <h2 class="text-xl font-bold">Competition</h2>
        <div class="grid gap-4 sm:grid-cols-3 items-end">
            <Input name="Year" type="number" min="1992" max={new Date().getFullYear() + 1} bind:value={year} />
            <div><Button onclick={loadEvents}>Load Events</Button></div>
            <label class="text-sm">TheBlueAlliance event
                <select class="mt-2 w-full px-3 py-3 bg-gray-100 dark:bg-gray-900 border border-gray-600"
                    value={eventKey} onchange={(event) => selectEvent(event.currentTarget.value)}>
                    <option value="">Select an event</option>
                    {#each events as event}
                        <option value={event.key}>{event.name} ({event.key})</option>
                    {/each}
                </select>
            </label>
        </div>
        {#if selectedEvent}<p class="text-sm text-gray-300">{selectedEvent.city}{selectedEvent.state_prov ? `, ${selectedEvent.state_prov}` : ""} · {selectedEvent.start_date}</p>{/if}
        {#if teams.length > 0}
            <label class="block text-sm">Team
                <select class="mt-2 w-full px-3 py-3 bg-gray-100 dark:bg-gray-900 border border-gray-600"
                    value={teamNumber} onchange={(event) => selectTeam(event.currentTarget.value)}>
                    <option value="">Select a team</option>
                    {#each teams as team}
                        <option value={String(team.team_number)}>{team.team_number} · {team.nickname}</option>
                    {/each}
                </select>
            </label>
        {/if}
    </section>

    {#if data.canManage}
        <section class="p-4 border border-gray-600 bg-gray-700/40 space-y-4">
            <div class="flex items-center justify-between gap-3">
                <h2 class="text-xl font-bold">Scouting Forms</h2>
                <Button onclick={newDraft}>Create Form</Button>
            </div>
            {#if forms.length}
                <div class="flex flex-wrap gap-2">
                    {#each forms as form}
                        <div class="flex items-center gap-1 bg-gray-800 px-2">
                            <Button transparent onclick={() => changeForm(form.id)}>{form.title}</Button>
                            <IconButton transparent title="Edit form" onclick={() => editDraft(form)}>edit</IconButton>
                            <IconButton transparent title="Soft-delete form" onclick={() => deleteForm(form.id)}>delete</IconButton>
                        </div>
                    {/each}
                </div>
            {/if}
            {#if draft}
                <div class="space-y-3 border-t border-gray-600 pt-4">
                    <h3 class="font-bold">{draft.id ? "Edit Form" : "New Form"}</h3>
                    <Input name="Form title" bind:value={draft.title} required maxlength={120} />
                    <label class="block text-sm">Description
                        <textarea bind:value={draft.description} rows="2" maxlength="1000"
                            class="mt-2 w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600"></textarea>
                    </label>
                    {#each draft.questions as question, index (question.id)}
                        <div class="grid gap-3 border border-gray-600 p-3 md:grid-cols-[1fr_12rem_auto] items-center">
                            <Input id={`q-label-${question.id}`} name={`Question ${index + 1}`} bind:value={question.label} required maxlength={200} />
                            <label class="text-sm">Answer type
                                <select bind:value={question.type} class="mt-2 w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600">
                                    <option value="short">Short answer</option>
                                    <option value="long">Long answer</option>
                                    <option value="choice">Multiple choice</option>
                                    <option value="dropdown">Dropdown</option>
                                    <option value="image">Upload picture</option>
                                </select>
                            </label>
                            <label class="flex items-center gap-2 text-sm cursor-pointer" for={`q-req-${question.id}`}>
                                <Input type="checkbox" id={`q-req-${question.id}`} class="w-min" bind:value={question.required} />
                                <span>Required</span>
                            </label>
                            {#if ["choice", "dropdown"].includes(question.type)}
                                <label class="text-sm md:col-span-3">Options (one per line)
                                    <textarea bind:value={question.optionsText} rows="3"
                                        class="mt-2 w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600"></textarea>
                                </label>
                            {/if}
                            <div class="md:col-span-3"><Button transparent onclick={() => draft.questions.splice(index, 1)}>Remove Question</Button></div>
                        </div>
                    {/each}
                    <div class="flex flex-wrap gap-2">
                        <Button transparent onclick={() => addQuestion("short")}>Add Short Answer</Button>
                        <Button transparent onclick={() => addQuestion("long")}>Add Long Answer</Button>
                        <Button transparent onclick={() => addQuestion("choice")}>Add Multiple Choice</Button>
                        <Button transparent onclick={() => addQuestion("dropdown")}>Add Dropdown</Button>
                        <Button transparent onclick={() => addQuestion("image")}>Add Picture Upload</Button>
                    </div>
                    <div class="flex gap-2"><Button onclick={saveForm}>Save Form</Button><Button transparent onclick={() => draft = null}>Cancel</Button></div>
                </div>
            {/if}
        </section>
    {/if}

    {#if data.canPerform}
        <section class="p-4 border border-gray-600 bg-gray-700/40 space-y-4">
            <h2 class="text-xl font-bold">Submit Team Scouting</h2>
            <label class="block text-sm">Form
                <select value={selectedFormId} onchange={(event) => changeForm(event.currentTarget.value)}
                    class="mt-2 w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600">
                    <option value="">Select a form</option>
                    {#each forms.filter((form) => !form.deleted) as form}
                        <option value={form.id}>{form.title}</option>
                    {/each}
                </select>
            </label>
            {#if selectedForm && teamNumber}
                {#if selectedForm.description}<p class="text-sm text-gray-300">{selectedForm.description}</p>{/if}
                {#each selectedForm.questions as question (question.id)}
                    <div class="space-y-2">
                        {#if question.type === "short"}
                            <Input id={`answer-${question.id}`} name={question.label} required={question.required} bind:value={answers[question.id]} maxlength={1000} />
                        {:else}
                            <label class="block font-semibold" for={`answer-${question.id}`}>{question.label}{question.required ? " *" : ""}</label>
                            {#if question.type === "long"}
                                <textarea id={`answer-${question.id}`} bind:value={answers[question.id]} rows="4" maxlength="10000"
                                    class="w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600"></textarea>
                            {:else if question.type === "dropdown"}
                                <select id={`answer-${question.id}`} bind:value={answers[question.id]}
                                    class="w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600">
                                    <option value="">Select an answer</option>
                                    {#each question.options ?? [] as option}<option value={option}>{option}</option>{/each}
                                </select>
                            {:else if question.type === "choice"}
                                <div class="flex flex-wrap gap-4">
                                    {#each question.options ?? [] as option}
                                        <label class="flex items-center gap-2"><input type="radio" name={`answer-${question.id}`}
                                            value={option} checked={answers[question.id] === option}
                                            onchange={() => answers[question.id] = option} />{option}</label>
                                    {/each}
                                </div>
                            {:else}
                                {#key fileInputEpoch}
                                    <input id={`answer-${question.id}`} type="file" accept="image/*"
                                        onchange={(event) => uploadAnswerImage(question.id, event.currentTarget.files?.[0])}
                                        class="block w-full text-sm" />
                                {/key}
                                {#if answers[question.id]}<img src={answers[question.id]} alt={`Uploaded for ${question.label}`} class="max-h-48 border border-gray-500" />{/if}
                            {/if}
                        {/if}
                    </div>
                {/each}
                <Button disabled={!eventKey || !teamNumber} onclick={submitAnswers}>Submit Scouting Data</Button>
            {:else}
                <p class="text-sm text-gray-300">Choose an event, team, and form to submit scouting data.</p>
            {/if}
        </section>
    {/if}

    {#if teamNumber}
        <section class="p-4 border border-gray-600 bg-gray-700/40 space-y-3">
            <h2 class="text-xl font-bold">Collected Data for Team {teamNumber}</h2>
            {#if submissions.length === 0}
                <p class="text-sm text-gray-300">No team form responses have been submitted for this event.</p>
            {:else}
                {#each submissions as submission}
                    {@const form = forms.find((item) => item.id === submission.formId)}
                    <article class="border-l-4 border-green-500 pl-4 py-2">
                        <h3 class="font-semibold">{form?.title ?? "Deleted form"}</h3>
                        <p class="text-xs text-gray-400">{submission.author?.authorFirstName} {submission.author?.authorLastName} · {new Date(submission.createdAt).toLocaleString()}</p>
                        <dl class="mt-2 space-y-2">
                            {#each Object.entries(submission.answers) as [questionId, answer]}
                                <div>
                                    <dt class="text-sm font-semibold">{form?.questions.find((question) => question.id === questionId)?.label ?? "Question"}</dt>
                                    {#if isImageAnswer(form, questionId, answer)}
                                        <dd class="mt-1"><img src={String(answer)} alt="Scouting submission upload" class="max-h-56 border border-gray-500" /></dd>
                                    {:else}
                                        <dd class="text-sm whitespace-pre-wrap">{answer}</dd>
                                    {/if}
                                </div>
                            {/each}
                        </dl>
                    </article>
                {/each}
            {/if}
        </section>
    {/if}

    {#if loading}<p role="status">Loading event data…</p>{/if}
</div>

<Toast />
