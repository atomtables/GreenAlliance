<script lang="ts">
    import { onMount } from "svelte";
    import Button from "$lib/components/Button.svelte";
    import Input from "$lib/components/Input.svelte";
    import { confirm as confirmDialog } from "$lib/components/Dialog.svelte";
    import { randomUuid } from "$lib/client/uuid";

    type Team = { team_number: number; nickname: string; key: string };
    type Match = {
        key: string; comp_level: string; set_number: number; match_number: number;
        alliances: { red: { team_keys: string[]; score: number }; blue: { team_keys: string[]; score: number } };
        winning_alliance: string; time?: number; actual_time?: number | null;
        score_breakdown?: Record<string, unknown> | null;
    };
    type Question = { id: string; label: string; type: "short" | "long" | "choice" | "dropdown" | "image" };
    type ScoutingForm = { id: string; title: string; questions: Question[] };
    type Note = {
        id: string; eventKey: string; matchKey: string; teamNumber: string; authorId: string;
        content: string; createdAt: string; author: { authorUsername?: string; authorFirstName?: string; authorLastName?: string };
    };
    type PendingNote = { id: string; eventKey: string; matchKey: string; teamNumber: string; content: string; failedReason?: string };
    type Summary = { id: string; quality: string; status: string; reasoning: string; citations: { id: string; matchKey: string }[]; createdAt: string } | null;

    let { data } = $props();
    let year = $state(new Date().getFullYear());
    let events: { key: string; name: string; start_date: string }[] = $state([]);
    let forms: ScoutingForm[] = $state([]);
    let eventKey = $state("");
    let matches: Match[] = $state([]);
    let teams: Team[] = $state([]);
    let selectedMatchKey = $state("");
    let selectedTeamNumber = $state("");
    let matchNotes: Note[] = $state([]);
    let teamNotes: Note[] = $state([]);
    let teamSubmissions: any[] = $state([]);
    let summary: Summary = $state(null);
    let noteDrafts = $state<Record<string, string>>({});
    let pendingNotes: PendingNote[] = $state([]);
    let pendingKey = "";
    let syncing = false;
    let resyncRequested = false;
    let loading = $state(false);
    let errorMessage = $state("");
    let statusMessage = $state("");
    let aiEnabled = $state(true);

    const request = async (url: string, options?: RequestInit) => {
        const response = await fetch(url, options);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            const err = new Error(result.error ?? `Request failed (${response.status})`) as Error & { status?: number };
            err.status = response.status;
            throw err;
        }
        return result;
    };

    const safeReadCache = <T,>(key: string): T | null => {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) as T : null;
        } catch {
            return null;
        }
    };

    const selectedMatch = $derived(matches.find((match) => match.key === selectedMatchKey) ?? null);
    const selectedTeam = $derived(teams.find((team) => String(team.team_number) === selectedTeamNumber) ?? null);
    const selectedEventName = $derived(events.find((event) => event.key === eventKey)?.name ?? eventKey);
    const teamsInMatch = $derived(selectedMatch ? [
        ...selectedMatch.alliances.red.team_keys.map((key) => ({ teamNumber: key.replace(/^frc/i, ""), alliance: "red" })),
        ...selectedMatch.alliances.blue.team_keys.map((key) => ({ teamNumber: key.replace(/^frc/i, ""), alliance: "blue" })),
    ] : []);
    const selectedTeamMatches = $derived(
        selectedTeamNumber ? matches.filter((match) => [
            ...match.alliances.red.team_keys, ...match.alliances.blue.team_keys,
        ].includes(`frc${selectedTeamNumber}`)) : [],
    );

    const labelForMatch = (match: Match) => {
        const label = match.comp_level === "qm" ? "Qual" : match.comp_level.toUpperCase();
        return `${label} ${match.set_number > 1 ? `${match.set_number}-` : ""}${match.match_number}`;
    };
    const labelForMatchKey = (matchKey: string) => {
        const match = matches.find((item) => item.key === matchKey);
        return match ? labelForMatch(match) : matchKey;
    };
    const matchOutcomeText = (match: Match) => {
        const played = match.alliances.red.score >= 0 && match.alliances.blue.score >= 0;
        if (!played) return "Not played yet";
        if (match.winning_alliance) return `${match.winning_alliance} alliance won`;
        return "Tie";
    };
    const authorName = (note: Note) =>
        [note.author?.authorFirstName, note.author?.authorLastName].filter(Boolean).join(" ") || note.author?.authorUsername || "Team member";
    const questionFor = (formId: string, questionId: string) =>
        forms.find((f) => f.id === formId)?.questions.find((q) => q.id === questionId);
    const isImageAnswer = (formId: string, questionId: string, answer: unknown) =>
        typeof answer === "string" && (
            questionFor(formId, questionId)?.type === "image" ||
            /^\/api\/scouting\/media\/[0-9a-f-]{36}$/i.test(answer)
        );

    const cachePrefix = () => `scouting-u-${data.user.id}`;
    const matchNotesCacheKey = (event: string, match: string) => `${cachePrefix()}-match-notes-${event}-${match}`;
    const teamNotesCacheKey = (event: string, team: string) => `${cachePrefix()}-team-notes-${event}-${team}`;
    const draftKey = (teamNumber: string) => `${selectedMatchKey}:${teamNumber}`;

    async function loadEvents() {
        errorMessage = "";
        loading = true;
        try {
            try {
                const capabilities = await request("/api/scouting/ai?capabilities=true");
                aiEnabled = capabilities.enabled;
            } catch {
                aiEnabled = false;
            }
            try {
                forms = await request("/api/scouting/forms");
            } catch {
                forms = [];
            }
            const cacheKey = `${cachePrefix()}-events-${year}`;
            try {
                events = await request(`/api/scouting/events?year=${year}`);
                localStorage.setItem(cacheKey, JSON.stringify(events));
            } catch (error) {
                const status = (error as { status?: number })?.status;
                const cached = status === 401 || status === 403 ? null : safeReadCache<typeof events>(cacheKey);
                if (!cached) throw error;
                events = cached;
                statusMessage = "Offline: showing previously loaded events.";
            }
            if (!events.some((event) => event.key === eventKey)) {
                eventKey = events[0]?.key ?? "";
                selectedMatchKey = "";
                selectedTeamNumber = "";
            }
            await loadEventData();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load event data";
        } finally {
            loading = false;
        }
    }

    async function loadEventData() {
        if (!eventKey) {
            matches = [];
            teams = [];
            matchNotes = [];
            teamNotes = [];
            teamSubmissions = [];
            summary = null;
            selectedMatchKey = "";
            selectedTeamNumber = "";
            return;
        }
        const matchCacheKey = `${cachePrefix()}-matches-${eventKey}`;
        const teamCacheKey = `${cachePrefix()}-teams-${eventKey}`;
        const [eventMatches, eventTeams] = await Promise.all([
            request(`/api/scouting/events/${encodeURIComponent(eventKey)}/matches`).then((result) => {
                localStorage.setItem(matchCacheKey, JSON.stringify(result));
                return result;
            }).catch((error) => {
                const status = (error as { status?: number })?.status;
                const cached = status === 401 || status === 403 ? null : safeReadCache<Match[]>(matchCacheKey);
                if (!cached) throw error;
                statusMessage = "Offline: showing the cached match schedule.";
                return cached;
            }),
            request(`/api/scouting/events/${encodeURIComponent(eventKey)}/teams`).then((result) => {
                localStorage.setItem(teamCacheKey, JSON.stringify(result));
                return result;
            }).catch((error) => {
                const status = (error as { status?: number })?.status;
                const cached = status === 401 || status === 403 ? null : safeReadCache<Team[]>(teamCacheKey);
                if (!cached) throw error;
                statusMessage = "Offline: showing cached event teams.";
                return cached;
            }),
        ]);
        matches = eventMatches;
        teams = eventTeams;
        if (!matches.some((match: Match) => match.key === selectedMatchKey)) selectedMatchKey = matches[0]?.key ?? "";
        await Promise.all([loadMatchNotes(), selectedTeamNumber ? loadTeamHistory(selectedTeamNumber) : Promise.resolve()]);
    }

    async function loadMatchNotes() {
        if (!eventKey || !selectedMatchKey) {
            matchNotes = [];
            return;
        }
        const cacheKey = matchNotesCacheKey(eventKey, selectedMatchKey);
        try {
            matchNotes = await request(`/api/scouting/notes?eventKey=${encodeURIComponent(eventKey)}&matchKey=${encodeURIComponent(selectedMatchKey)}`);
            localStorage.setItem(cacheKey, JSON.stringify(matchNotes));
        } catch (error) {
            const status = (error as { status?: number })?.status;
            const cached = status === 401 || status === 403 ? null : safeReadCache<Note[]>(cacheKey);
            if (!cached) throw error;
            matchNotes = cached;
            statusMessage = "Offline: showing previously synced match notes.";
        }
    }

    async function loadTeamHistory(teamNumber: string) {
        if (!eventKey || !teamNumber) return;
        const cacheKey = teamNotesCacheKey(eventKey, teamNumber);
        teamNotes = await request(`/api/scouting/notes?eventKey=${encodeURIComponent(eventKey)}&teamNumber=${encodeURIComponent(teamNumber)}`).then((result) => {
            localStorage.setItem(cacheKey, JSON.stringify(result));
            return result;
        }).catch((error) => {
            const status = (error as { status?: number })?.status;
            const cached = status === 401 || status === 403 ? null : safeReadCache<Note[]>(cacheKey);
            if (!cached) throw error;
            statusMessage = "Offline: showing previously synced team notes.";
            return cached;
        });
        try {
            const [submissions, latestSummary] = await Promise.all([
                request(`/api/scouting/submissions?eventKey=${encodeURIComponent(eventKey)}&teamNumber=${encodeURIComponent(teamNumber)}`),
                request(`/api/scouting/ai?eventKey=${encodeURIComponent(eventKey)}&teamNumber=${encodeURIComponent(teamNumber)}`),
            ]);
            teamSubmissions = submissions;
            summary = latestSummary;
        } catch {
            teamSubmissions = [];
            summary = null;
            statusMessage = "Some team records are not available offline; cached match notes are shown.";
        }
    }

    async function selectMatch(matchKey: string) {
        selectedMatchKey = matchKey;
        try {
            await loadMatchNotes();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load match notes";
        }
    }

    async function selectTeam(teamNumber: string) {
        selectedTeamNumber = teamNumber;
        errorMessage = "";
        try {
            await loadTeamHistory(teamNumber);
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load team history";
        }
    }

    function persistQueue() {
        localStorage.setItem(pendingKey, JSON.stringify(pendingNotes));
    }

    async function syncQueue(retryFailed = false) {
        if (!navigator.onLine) return;
        if (syncing) {
            resyncRequested = true;
            return;
        }
        if (retryFailed) {
            pendingNotes = pendingNotes.map(({ failedReason: _reason, ...rest }) => rest);
            persistQueue();
        }
        if (!pendingNotes.some((note) => !note.failedReason)) return;
        syncing = true;
        try {
            let hadNetworkError = false;
            do {
                resyncRequested = false;
                for (const note of [...pendingNotes]) {
                    if (note.failedReason) continue;
                    try {
                        await request("/api/scouting/notes", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                id: note.id,
                                eventKey: note.eventKey,
                                matchKey: note.matchKey,
                                teamNumber: note.teamNumber,
                                content: note.content,
                            }),
                        });
                        pendingNotes = pendingNotes.filter((item) => item.id !== note.id);
                        persistQueue();
                    } catch (error) {
                        const status = (error as { status?: number })?.status;
                        const reason = error instanceof Error ? error.message : "sync failed";
                        if (status && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429) {
                            // Quarantine permanent client errors so subsequent notes still sync
                            pendingNotes = pendingNotes.map((item) =>
                                item.id === note.id ? { ...item, failedReason: reason } : item,
                            );
                            persistQueue();
                            errorMessage = `A note could not be synced (${reason}). Other queued notes continued.`;
                        } else {
                            hadNetworkError = true;
                            errorMessage = `A note is saved on this device and will retry: ${reason}`;
                            break;
                        }
                    }
                }
            } while (resyncRequested && !hadNetworkError && pendingNotes.some((note) => !note.failedReason));
            if (!hadNetworkError && !pendingNotes.some((note) => note.failedReason)) {
                statusMessage = "All locally saved notes are synced.";
            }
            await Promise.all([loadMatchNotes(), selectedTeamNumber ? loadTeamHistory(selectedTeamNumber) : Promise.resolve()]);
        } finally {
            syncing = false;
        }
    }

    function queueNote(teamNumber: string) {
        const key = draftKey(teamNumber);
        const content = (noteDrafts[key] ?? "").trim();
        if (!content || !eventKey || !selectedMatchKey) return;
        const note: PendingNote = {
            id: randomUuid(), eventKey, matchKey: selectedMatchKey, teamNumber, content,
        };
        pendingNotes = [...pendingNotes, note];
        noteDrafts[key] = "";
        errorMessage = "";
        try {
            persistQueue();
            statusMessage = "Note saved on this device first.";
            void syncQueue();
        } catch (error) {
            errorMessage = `The note is kept for this page session, but device storage failed: ${error instanceof Error ? error.message : "storage unavailable"}`;
        }
    }

    function removePending(id: string) {
        pendingNotes = pendingNotes.filter((note) => note.id !== id);
        try {
            persistQueue();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to update local note queue";
        }
    }

    async function deleteNote(note: Note) {
        if (!await confirmDialog("Delete note", "Mark this note as deleted? Moderators can still inspect it.")) return;
        try {
            await request(`/api/scouting/notes?id=${encodeURIComponent(note.id)}`, { method: "DELETE" });
            statusMessage = "Note marked deleted.";
            await Promise.all([loadMatchNotes(), selectedTeamNumber ? loadTeamHistory(selectedTeamNumber) : Promise.resolve()]);
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to delete note";
        }
    }

    async function generateSummary() {
        if (!selectedTeam || !eventKey) return;
        errorMessage = "";
        try {
            summary = await request("/api/scouting/ai", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ eventKey, teamNumber: selectedTeamNumber }),
            });
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to generate team summary";
        }
    }

    onMount(() => {
        pendingKey = `scouting-pending-notes-${data.user.id}`;
        try {
            const stored = localStorage.getItem(pendingKey);
            if (stored) {
                const parsed = JSON.parse(stored);
                if (!Array.isArray(parsed) || parsed.some((note) => !note?.id || !note?.eventKey || !note?.matchKey || !note?.teamNumber || !note?.content)) {
                    throw new Error("Local scouting queue is invalid");
                }
                pendingNotes = parsed;
            }
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to read local scouting notes";
        }
        const onOnline = () => void syncQueue();
        window.addEventListener("online", onOnline);
        void loadEvents();
        if (navigator.onLine) void syncQueue();
        return () => window.removeEventListener("online", onOnline);
    });
</script>

<svelte:head>
    <title>Scouting Tracking | The Green Alliance</title>
</svelte:head>

<div class="max-w-[1500px] mx-auto space-y-5">
    <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
            <h1 class="text-3xl font-bold">Match Tracking</h1>
            <p class="text-sm text-gray-300 mt-2">Notes are written to this device before network sync. Each scout's notes remain separate.</p>
        </div>
        {#if pendingNotes.length > 0}
            <div class="flex items-center gap-3 bg-amber-900/40 border border-amber-500/70 px-3 py-2 text-sm">
                <span>{pendingNotes.length} queued local note{pendingNotes.length === 1 ? "" : "s"}</span>
                <Button transparent onclick={() => syncQueue(true)}>Retry Sync</Button>
            </div>
        {/if}
    </div>
    {#if errorMessage}<p role="alert" class="p-3 bg-red-900/50 border border-red-500">{errorMessage}</p>{/if}
    {#if statusMessage}<p role="status" class="p-3 bg-green-900/50 border border-green-500">{statusMessage}</p>{/if}

    <div class="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <aside class="border border-gray-600 bg-gray-700/40 p-3 space-y-3">
            <h2 class="text-lg font-bold">Event & Matchups</h2>
            <div class="flex gap-2 items-end">
                <div class="flex-1">
                    <Input name="Year" type="number" min="1992" max={new Date().getFullYear() + 1} bind:value={year} />
                </div>
                <Button onclick={loadEvents}>Load</Button>
            </div>
            <label class="block text-sm">Event
                <select class="mt-2 w-full p-2 bg-gray-100 dark:bg-gray-900 border border-gray-600" bind:value={eventKey}
                    onchange={() => { selectedMatchKey = ""; void loadEventData().catch((error) => errorMessage = error.message); }}>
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
                                Score: {match.alliances.red.score >= 0 && match.alliances.blue.score >= 0
                                    ? `${match.alliances.red.score}–${match.alliances.blue.score}`
                                    : "Not played"}{match.winning_alliance ? ` · ${match.winning_alliance} win` : (match.alliances.red.score >= 0 && match.alliances.blue.score >= 0 ? " · Tie" : "")}
                                <br />
                                R: {match.alliances.red.team_keys.map((team) => team.replace(/^frc/i, "")).join(" · ")}<br />
                                B: {match.alliances.blue.team_keys.map((team) => team.replace(/^frc/i, "")).join(" · ")}
                            </span>
                        </div>
                    </Button>
                {/each}
            </div>
        </aside>

        <main class="space-y-4 min-w-0">
            {#if loading}<p role="status">Loading official event matchups…</p>{/if}
            {#if selectedMatch}
                <section class="border border-gray-600 bg-gray-700/40 p-4 space-y-4">
                    <div>
                        <h2 class="text-2xl font-bold">{selectedEventName} · {labelForMatch(selectedMatch)}</h2>
                        <p class="text-xs text-gray-300">Match key: {selectedMatch.key}</p>
                        <p class="text-sm text-gray-300">{selectedMatch.alliances.red.score >= 0 && selectedMatch.alliances.blue.score >= 0
                            ? `Red ${selectedMatch.alliances.red.score} · Blue ${selectedMatch.alliances.blue.score}`
                            : "Score not yet available"} · {matchOutcomeText(selectedMatch)}</p>
                    </div>
                    <div class="grid gap-4 md:grid-cols-2">
                        {#each teamsInMatch as matchTeam (matchTeam.teamNumber)}
                            {@const key = draftKey(matchTeam.teamNumber)}
                            <article class="border border-gray-600 p-3 space-y-3 {matchTeam.alliance === 'red' ? 'border-l-4 border-l-red-600' : 'border-l-4 border-l-blue-600'}">
                                <div class="flex justify-between gap-2">
                                    <h3 class="font-bold">{matchTeam.alliance === "red" ? "Red" : "Blue"} Alliance · Team {matchTeam.teamNumber}</h3>
                                    <Button transparent onclick={() => selectTeam(matchTeam.teamNumber)}>Team History</Button>
                                </div>
                                {#if data.canPerform}
                                    <label class="block text-sm">Performance notes
                                        <textarea bind:value={noteDrafts[key]} rows="3" maxlength="5000" placeholder="What did this robot do during the match?"
                                            class="mt-2 w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600"></textarea>
                                    </label>
                                    <Button onclick={() => queueNote(matchTeam.teamNumber)} disabled={!(noteDrafts[key] ?? "").trim()}>Save Note</Button>
                                {/if}
                                <div class="space-y-2">
                                    {#each matchNotes.filter((note) => note.teamNumber === matchTeam.teamNumber) as note (note.id)}
                                        <div class="bg-gray-800/70 p-3">
                                            <p class="whitespace-pre-wrap">{note.content}</p>
                                            <div class="flex flex-wrap items-center justify-between gap-2 mt-2">
                                                <p class="text-xs text-gray-400">{authorName(note)} · {new Date(note.createdAt).toLocaleString()}</p>
                                                {#if data.canPerform && (note.authorId === data.user.id || data.canModerate)}
                                                    <Button transparent class="!text-xs !py-1 !px-2 text-red-300" onclick={() => deleteNote(note)}>Delete</Button>
                                                {/if}
                                            </div>
                                        </div>
                                    {/each}
                                    {#each pendingNotes.filter((note) => note.eventKey === eventKey && note.matchKey === selectedMatchKey && note.teamNumber === matchTeam.teamNumber) as note (note.id)}
                                        <div class="border {note.failedReason ? 'border-red-500/80' : 'border-amber-500/70'} p-3">
                                            <p class="text-xs {note.failedReason ? 'text-red-300' : 'text-amber-300'} mb-1">
                                                {note.failedReason ? `Sync failed: ${note.failedReason}` : "Saved locally · waiting to sync"}
                                            </p>
                                            <p class="whitespace-pre-wrap">{note.content}</p>
                                            <Button transparent onclick={() => removePending(note.id)}>Remove Local Draft</Button>
                                        </div>
                                    {/each}
                                </div>
                            </article>
                        {/each}
                    </div>
                </section>
            {:else}
                <section class="border border-gray-600 p-6"><p>Select an event and matchup to record scouting notes.</p></section>
            {/if}

            {#if selectedTeam}
                <section class="border border-gray-600 bg-gray-700/40 p-4 space-y-4">
                    <h2 class="text-xl font-bold">Team {selectedTeam.team_number} · {selectedTeam.nickname}</h2>
                    <h3 class="font-semibold">Matchups and team notes</h3>
                    {#if selectedTeamMatches.length === 0}<p class="text-sm text-gray-300">No matchups found for this team in the selected event.</p>{/if}
                    <div class="flex flex-wrap gap-2">
                        {#each selectedTeamMatches as match}
                            <Button transparent onclick={() => selectMatch(match.key)}>{labelForMatch(match)}</Button>
                        {/each}
                    </div>
                    {#each selectedTeamMatches as match (match.key)}
                        <article class="border-t border-gray-600 pt-3">
                            <h4 class="font-semibold">{labelForMatch(match)}</h4>
                            {#if teamNotes.filter((note) => note.matchKey === match.key).length === 0}
                                <p class="text-sm text-gray-400">No notes for this matchup.</p>
                            {:else}
                                {#each teamNotes.filter((note) => note.matchKey === match.key) as note}
                                    <div class="bg-gray-800/60 p-3 my-2">
                                        <p class="whitespace-pre-wrap">{note.content}</p>
                                        <p class="text-xs text-gray-400 mt-2">{authorName(note)} · {new Date(note.createdAt).toLocaleString()}</p>
                                    </div>
                                {/each}
                            {/if}
                        </article>
                    {/each}
                    {#if teamSubmissions.length}
                        <h3 class="font-semibold pt-2">Team form responses</h3>
                        {#each teamSubmissions as submission}
                            {@const form = forms.find((item) => item.id === submission.formId)}
                            <article class="border-l-4 border-green-600 pl-3 py-2 space-y-1">
                                <p class="font-semibold text-sm">{form?.title ?? "Deleted form"}</p>
                                <p class="text-xs text-gray-400">{new Date(submission.createdAt).toLocaleString()}</p>
                                {#each Object.entries(submission.answers) as [questionId, answer]}
                                    {@const q = questionFor(submission.formId, questionId)}
                                    <div class="text-sm">
                                        <span class="font-semibold">{q?.label ?? "Question"}:</span>
                                        {#if isImageAnswer(submission.formId, questionId, answer)}
                                            <img src={String(answer)} alt="Scouting submission upload" class="mt-1 max-h-48 border border-gray-500" />
                                        {:else}
                                            <span> {answer}</span>
                                        {/if}
                                    </div>
                                {/each}
                            </article>
                        {/each}
                    {/if}
                    <div class="border-t border-gray-600 pt-3">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <h3 class="font-semibold">Team Status (optional AI summary)</h3>
                            {#if data.canPerform && aiEnabled}<Button transparent onclick={generateSummary}>Generate Summary</Button>{/if}
                        </div>
                        {#if summary}
                            <div class="mt-3 border border-gray-600 p-3 space-y-2">
                                <p class="font-bold uppercase">Status: <span class={summary.status === "green" ? "text-green-400" : summary.status === "red" ? "text-red-400" : summary.status === "yellow" ? "text-amber-400" : "text-gray-400"}>{summary.status}</span></p>
                                <p class="text-sm">Characteristic: {summary.quality}</p>
                                <p class="text-sm">{summary.reasoning}</p>
                                <div class="flex flex-wrap gap-2 text-xs">
                                    {#each summary.citations as citation}
                                        <Button transparent class="!text-xs" onclick={() => selectMatch(citation.matchKey)}>{labelForMatchKey(citation.matchKey)} citation</Button>
                                    {/each}
                                </div>
                            </div>
                        {/if}
                        <p class="text-xs text-gray-400 mt-2">Generated summaries are advisory, cite underlying notes, and never replace direct scouting.</p>
                    </div>
                </section>
            {/if}
        </main>
    </div>
</div>
