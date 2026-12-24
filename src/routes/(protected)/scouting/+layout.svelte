<script lang="ts">
    import HeaderTab from "$lib/components/HeaderTab.svelte";
    let { data, children } = $props();
</script>

<div class="h-full flex flex-col">
    <nav class="bg-green-700 dark:bg-green-900 flex flex-row overflow-x-auto">
        <HeaderTab name="Team Data" href="/scouting/team-data" activeUrl="/scouting/team-data" showOnAuth />
        <HeaderTab name="Tracking" href="/scouting/tracking" activeUrl="/scouting/tracking" showOnAuth />
        <HeaderTab name="Strategy" href="/scouting/strategy" activeUrl="/scouting/strategy" showOnAuth />
        {#if data.canModerate}
            <HeaderTab name="Admin" href="/scouting/admin" activeUrl="/scouting/admin" showOnAuth />
        {/if}
    </nav>
    <div class="min-h-0 flex-1 overflow-auto p-4 md:p-8">
        {@render children()}
    </div>
</div>
