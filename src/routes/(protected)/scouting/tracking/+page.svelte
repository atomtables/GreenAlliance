<script lang="ts">
    import { onMount } from "svelte";
    import Button from "$lib/components/Button.svelte";
    import Input from "$lib/components/Input.svelte";

    type Team = { team_number: number; nickname: string; key: string };
    type Match = {
        key: string; comp_level: string; set_number: number; match_number: number;
        alliances: { red: { team_keys: string[]; score: number }; blue: { team_keys: string[]; score: number } };
        winning_alliance: string; time?: number; actual_time?: number | null;
        score_breakdown?: Record<string, unknown> | null;
    };
    type Note = {
        id: string; eventKey: string; matchKey: string; teamNumber: string; authorId: string;
        content: string; createdAt: string; author: { authorUsername?: string; authorFirstName?: string; authorLastName?: string };
    };
    type PendingNote = { id: string; eventKey: string; matchKey: string; teamNumber: string; content: string };
    type Summary = { id: string; quality: string; status: string; reasoning: string; citations: { id: string; matchKey: string }[]; createdAt: string } | null;

    let { data } = $props();
    let year = $state(new Date().getFullYear());
    let events: { key: string; name: string; start_date: string }[] = $state([]);
    let eventKey = $state("");
    let matches: Match[] = $state([]);
    let teams: Team[] = $state([]);
    let selectedMatchKey = $state("");
    let selectedTeamNumber = $state("");
    let matchNotes: Note[] = $state([]);
    let teamNotes: Note[] = $state([]);
    let teamSubmissions: any[] = $state([]);
    let summary: Summary = $state(null);
    let noteDraft = $state("");
    let pendingNotes: PendingNote[] = $state([]);
    let pendingKey = "";
    let syncing = false;
    let loading = $state(false);
    let errorMessage = $state("");
    let statusMessage = $state("");
    let aiEnabled = $state(true);

    const request = async (url: string, options?: RequestInit) => {
        const response = await fetch(url, options);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
        return result;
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
    const authorName = (note: Note) =>
        [note.author?.authorFirstName, note.author?.authorLastName].filter(Boolean).join(" ") || note.author?.authorUsername || "Team member";
    const matchNotesCacheKey = (event: string, match: string) => `scouting-match-notes-${event}-${match}`;
    const teamNotesCacheKey = (event: string, team: string) => `scouting-team-notes-${event}-${team}`;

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
            const cacheKey = `scouting-events-${year}`;
            try {
                events = await request(`/api/scouting/events?year=${year}`);
                localStorage.setItem(cacheKey, JSON.stringify(events));
            } catch (error) {
                const cached = localStorage.getItem(cacheKey);
                if (!cached) throw error;
                events = JSON.parse(cached);
                statusMessage = "Offline: showing previously loaded events.";
            }
            if (!events.some((event) => event.key === eventKey)) eventKey = events[0]?.key ?? "";
            await loadEventData();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load event data";
        } finally {
            loading = false;
        }
    }

    async function loadEventData() {
        if (!eventKey) return;
        const matchCacheKey = `scouting-matches-${eventKey}`;
        const teamCacheKey = `scouting-teams-${eventKey}`;
        const [eventMatches, eventTeams] = await Promise.all([
            request(`/api/scouting/events/${encodeURIComponent(eventKey)}/matches`).then((result) => {
                localStorage.setItem(matchCacheKey, JSON.stringify(result));
                return result;
            }).catch((error) => {
                const cached = localStorage.getItem(matchCacheKey);
                if (!cached) throw error;
                statusMessage = "Offline: showing the cached match schedule.";
                return JSON.parse(cached);
            }),
            request(`/api/scouting/events/${encodeURIComponent(eventKey)}/teams`).then((result) => {
                localStorage.setItem(teamCacheKey, JSON.stringify(result));
                return result;
            }).catch((error) => {
                const cached = localStorage.getItem(teamCacheKey);
                if (!cached) throw error;
                statusMessage = "Offline: showing cached event teams.";
                return JSON.parse(cached);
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
            const cached = localStorage.getItem(cacheKey);
            if (!cached) throw error;
            matchNotes = JSON.parse(cached);
            statusMessage = "Offline: showing previously synced match notes.";
        }
    }

    async function loadTeamHistory(teamNumber: string) {
        if (!eventKey || !teamNumber) return;
        const cacheKey = teamNotesCacheKey(eventKey, teamNumber);
        try {
            teamNotes = await request(`/api/scouting/notes?eventKey=${encodeURIComponent(eventKey)}&teamNumber=${encodeURIComponent(teamNumber)}`).then((result) => {
                localStorage.setItem(cacheKey, JSON.stringify(result));
                return result;
            }).catch((error) => {
                const cached = localStorage.getItem(cacheKey);
                if (!cached) throw error;
                statusMessage = "Offline: showing previously synced team notes.";
                return JSON.parse(cached);
            });
        } catch (error) {
            throw error;
        }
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

    async function syncQueue() {
        if (syncing || !navigator.onLine || pendingNotes.length === 0) return;
        syncing = true;
        try {
            for (const note of [...pendingNotes]) {
                await request("/api/scouting/notes", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(note),
                });
                pendingNotes = pendingNotes.filter((item) => item.id !== note.id);
                persistQueue();
            }
            statusMessage = "All locally saved notes are synced.";
            await Promise.all([loadMatchNotes(), selectedTeamNumber ? loadTeamHistory(selectedTeamNumber) : Promise.resolve()]);
        } catch (error) {
            errorMessage = `A note is saved on this device and will retry: ${error instanceof Error ? error.message : "sync failed"}`;
        } finally {
            syncing = false;
        }
    }

    function queueNote(teamNumber: string) {
        const content = noteDraft.trim();
        if (!content || !eventKey || !selectedMatchKey) return;
        const note: PendingNote = {
            id: crypto.randomUUID(), eventKey, matchKey: selectedMatchKey, teamNumber, content,
        };
        pendingNotes = [...pendingNotes, note];
        noteDraft = "";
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
    <div>
        <h1 class="text-3xl font-bold">Match Tracking</h1>
        <p class="text-sm text-gray-300 mt-2">Notes are written to this device before network sync. Each scout's notes remain separate.</p>
    </div>
    {#if errorMessage}<p role="alert" class="p-3 bg-red-900/50 border border-red-500">{errorMessage}</p>{/if}
    {#if statusMessage}<p role="status" class="p-3 bg-green-900/50 border border-green-500">{statusMessage}</p>{/if}

    <div class="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <aside class="border border-gray-600 bg-gray-700/40 p-3 space-y-3">
            <h2 class="text-lg font-bold">Event & Matchups</h2>
            <div class="flex gap-2 items-end">
                <label class="flex-1 text-sm">Year
                    <Input name="Year" type="number" min="1992" max={new Date().getFullYear() + 1} bind:value={year} />
                </label>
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
                    <Button transparent class="!justify-start !w-full text-left {selectedMatchKey === match.key ? '!bg-green-800/60' : ''}"
                        onclick={() => selectMatch(match.key)}>
                        <span class="block">{labelForMatch(match)}</span>
                        <span class="block text-xs text-gray-300">
                            Score: {match.alliances.red.score >= 0 && match.alliances.blue.score >= 0
                                ? `${match.alliances.red.score}–${match.alliances.blue.score}`
                                : "Not played"}{match.winning_alliance ? ` · ${match.winning_alliance} win` : ""}
                            <br />
                            R: {match.alliances.red.team_keys.map((team) => team.replace(/^frc/i, "")).join(" · ")}<br />
                            B: {match.alliances.blue.team_keys.map((team) => team.replace(/^frc/i, "")).join(" · ")}
                        </span>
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
                            : "Score not yet available"}
                            {selectedMatch.winning_alliance ? ` · ${selectedMatch.winning_alliance} alliance won` : " · Not played yet"}</p>
                    </div>
                    <div class="grid gap-4 md:grid-cols-2">
                        {#each teamsInMatch as matchTeam}
                            <article class="border border-gray-600 p-3 space-y-3 {matchTeam.alliance === 'red' ? 'border-l-4 border-l-red-600' : 'border-l-4 border-l-blue-600'}">
                                <div class="flex justify-between gap-2">
                                    <h3 class="font-bold">{matchTeam.alliance === "red" ? "Red" : "Blue"} Alliance · Team {matchTeam.teamNumber}</h3>
                                    <Button transparent onclick={() => selectTeam(matchTeam.teamNumber)}>Team History</Button>
                                </div>
                                <label class="block text-sm">Performance notes
                                    <textarea bind:value={noteDraft} rows="3" maxlength="5000" placeholder="What did this robot do during the match?"
                                        class="mt-2 w-full p-3 bg-gray-100 dark:bg-gray-900 border border-gray-600"></textarea>
                                </label>
                                {#if data.canPerform}<Button onclick={() => queueNote(matchTeam.teamNumber)} disabled={!noteDraft.trim()}>Save Note</Button>{/if}
                                <div class="space-y-2">
                                    {#each matchNotes.filter((note) => note.teamNumber === matchTeam.teamNumber) as note}
                                        <div class="bg-gray-800/70 p-3">
                                            <p class="whitespace-pre-wrap">{note.content}</p>
                                            <p class="text-xs text-gray-400 mt-2">{authorName(note)} · {new Date(note.createdAt).toLocaleString()}</p>
                                        </div>
                                    {/each}
                                    {#each pendingNotes.filter((note) => note.eventKey === eventKey && note.matchKey === selectedMatchKey && note.teamNumber === matchTeam.teamNumber) as note (note.id)}
                                        <div class="border border-amber-500/70 p-3">
                                            <p class="text-xs text-amber-300 mb-1">Saved locally · waiting to sync</p>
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
                            <article class="border-l-4 border-green-600 pl-3 py-2">
                                <p class="text-xs text-gray-400">{new Date(submission.createdAt).toLocaleString()}</p>
                                {#each Object.entries(submission.answers) as [questionId, answer]}
                                    <p class="text-sm"><span class="font-semibold">{questionId}:</span> {answer}</p>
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
