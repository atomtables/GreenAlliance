<script lang="ts">
    import { onMount } from "svelte";
    import Button from "$lib/components/Button.svelte";
    import Input from "$lib/components/Input.svelte";
    import { confirm as confirmDialog } from "$lib/components/Dialog.svelte";
    import Toast, { showToast } from "$lib/components/Toast.svelte";

    type Category = "forms" | "submissions" | "notes" | "plans" | "summaries" | "media";
    let { data } = $props();
    let payload: Record<Category, any[]> = $state({ forms: [], submissions: [], notes: [], plans: [], summaries: [], media: [] });
    let category: Category = $state("submissions");
    let search = $state("");
    let loading = $state(false);
    let errorMessage = $state("");
    let statusMessage = $state("");
    const categories: { key: Category; title: string }[] = [
        { key: "forms", title: "Forms" },
        { key: "submissions", title: "Team Data" },
        { key: "notes", title: "Match Notes" },
        { key: "plans", title: "Strategy Plans" },
        { key: "summaries", title: "AI Summaries" },
        { key: "media", title: "Uploaded Images" },
    ];
    const request = async (url: string, options?: RequestInit) => {
        const response = await fetch(url, options);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
        return result;
    };
    const records = $derived((payload[category] ?? []).filter((row) =>
        JSON.stringify(row).toLowerCase().includes(search.toLowerCase())));
    const itemData = (item: any) => item.item ?? item;
    const titleFor = (item: any) => {
        const row = itemData(item);
        if (category === "forms") return row.title;
        if (category === "submissions") return `${row.teamNumber} · ${row.eventKey}`;
        if (category === "notes") return `${row.teamNumber} · ${row.matchKey}`;
        if (category === "plans") return row.matchKey;
        if (category === "media") return `Image ${row.id}`;
        return `${row.teamNumber} · ${row.eventKey} · ${row.status}`;
    };

    async function loadData() {
        loading = true;
        errorMessage = "";
        try {
            payload = await request("/api/scouting/admin");
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to load scouting records";
        } finally {
            loading = false;
        }
    }

    async function softDelete(item: any) {
        const row = itemData(item);
        if (!await confirmDialog("Mark deleted", "Mark this record as deleted? It remains stored and visible in this panel.")) return;
        const route = category === "forms" ? "forms" : category === "submissions" ? "submissions" :
            category === "notes" ? "notes" : category === "plans" ? "plans" : "ai";
        const endpoint = category === "media" ? `media/${encodeURIComponent(row.id)}` : `${route}?id=${encodeURIComponent(row.id)}`;
        try {
            await request(`/api/scouting/${endpoint}`, { method: "DELETE" });
            statusMessage = "Record marked deleted. It remains available for inspection.";
            showToast("Record marked deleted", { icon: "delete" });
            await loadData();
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to moderate record";
        }
    }

    async function exportAll() {
        try {
            const response = await fetch("/api/scouting/export?includeDeleted=true");
            if (!response.ok) {
                const result = await response.json().catch(() => ({}));
                throw new Error(result.error ?? `Export failed (${response.status})`);
            }
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = "scouting-admin-export.json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unable to export scouting data";
        }
    }

    onMount(loadData);
</script>

<svelte:head>
    <title>Scouting Administration | The Green Alliance</title>
</svelte:head>

<div class="max-w-[1500px] mx-auto space-y-5">
    <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
            <h1 class="text-3xl font-bold">Scouting Administration</h1>
            <p class="text-sm text-gray-300 mt-2">Inspect scouting records across users, including records marked deleted.</p>
        </div>
        {#if data.canManage}<Button onclick={exportAll}>Export All Records</Button>{/if}
    </div>
    {#if errorMessage}<p role="alert" class="p-3 bg-red-900/50 border border-red-500">{errorMessage}</p>{/if}
    {#if statusMessage}<p role="status" class="p-3 bg-green-900/50 border border-green-500">{statusMessage}</p>{/if}
    <div class="grid min-h-[60vh] border-2 border-gray-600 md:grid-cols-[14rem_minmax(0,1fr)]">
        <aside class="bg-gray-700">
            {#each categories as item}
                <Button transparent class="!w-full !justify-start !py-4 {category === item.key ? '!bg-neutral-500/50' : ''}"
                    onclick={() => category = item.key}>{item.title} <span class="ml-auto text-xs">{payload[item.key].length}</span></Button>
            {/each}
        </aside>
        <main class="bg-gray-600/50 min-w-0 p-4 space-y-4">
            <div class="flex flex-wrap items-end justify-between gap-2">
                <h2 class="text-xl font-bold">{categories.find((item) => item.key === category)?.title}</h2>
                <div class="flex gap-2 items-end">
                    <div class="w-64">
                        <Input name="Filter records" bind:value={search} />
                    </div>
                    <Button transparent onclick={loadData}>Refresh</Button>
                </div>
            </div>
            {#if loading}<p role="status">Loading records…</p>{/if}
            {#if records.length === 0 && !loading}<p class="text-sm text-gray-300">No matching records.</p>{/if}
            <div class="space-y-3">
                {#each records as item (itemData(item).id)}
                    {@const row = itemData(item)}
                    <article class="border border-gray-600 bg-gray-800/60 p-3 space-y-2 {row.deleted ? 'opacity-75' : ''}">
                        <div class="flex flex-wrap justify-between gap-3">
                            <div>
                                <h3 class="font-semibold">{titleFor(item)} {#if row.deleted}<span class="text-xs text-red-300">(deleted)</span>{/if}</h3>
                                <p class="text-xs text-gray-400">
                                    {item.username ?? row.author?.authorUsername ?? `Author ${row.authorId ?? row.createdBy ?? "unknown"}`}
                                    · {row.createdAt ? new Date(row.createdAt).toLocaleString() : ""}
                                    {#if row.id} · ID {row.id}{/if}
                                </p>
                            </div>
                            {#if !row.deleted}<Button transparent onclick={() => softDelete(item)}>Mark Deleted</Button>{/if}
                        </div>
                        {#if category === "media"}
                            <img src={`/api/scouting/media/${row.id}${row.deleted ? "?includeDeleted=true" : ""}`} alt="Scouting upload preview" class="max-h-72 max-w-full border border-gray-600" />
                        {/if}
                        <details>
                            <summary class="cursor-pointer text-sm">Inspect record</summary>
                            <pre class="mt-2 overflow-auto whitespace-pre-wrap break-all bg-black/20 p-3 text-xs">{JSON.stringify(item, null, 2)}</pre>
                        </details>
                    </article>
                {/each}
            </div>
        </main>
    </div>
</div>

<Toast />
