<script lang="ts">
    import Button from "$lib/components/Button.svelte";
    import Input from "$lib/components/Input.svelte";
    import Toast from "$lib/components/Toast.svelte";

    let { data } = $props();
    let announcements = $state<any[]>([]);
    let channels = $state<any[]>([]);
    let search = $state("");
    let showDeleted = $state(false);

    const visibleAnnouncements = $derived(announcements.filter((announcement: any) => {
        if (!showDeleted && announcement.deleted) return false;
        const query = search.toLowerCase().trim();
        return !query || [
            announcement.content,
            announcement.author.username,
            announcement.author.firstName,
            announcement.author.lastName,
            announcement.channelName,
        ].some((value) => String(value ?? "").toLowerCase().includes(query));
    }));

    const refresh = async () => {
        const response = await fetch("/api/announcements/admin");
        if (!response.ok) return;
        const result = await response.json();
        announcements = result.announcements;
        channels = result.channels;
    };

    $effect(() => {
        announcements = data.adminData.announcements;
        channels = data.adminData.channels;
    });
</script>

<div class="w-full h-full p-5 lg:p-10">
    <div class="w-full h-full border-2 border-gray-600 bg-gray-600/50 overflow-auto">
        <div class="w-full bg-green-700 font-bold text-xl flex items-center justify-between p-4 shadow-2xl">
            <span>ANNOUNCEMENT ADMIN</span>
            <Button transparent onclick={() => window.location.href = "/messages/announcements"}>Return to Announcements</Button>
        </div>
        <section class="p-5">
            <div class="bg-amber-900/30 shadow-md p-4 mb-5" role="alert">
                <strong class="text-amber-300">Administrator Privacy Notice</strong>
                <p class="text-sm text-amber-200">This view includes deleted announcements and audience restrictions. Use it only for legitimate administration. Deleted records remain stored for review.</p>
            </div>
            <div class="flex items-end gap-4 mb-6">
                <Input name="Search announcements" bind:value={search} />
                <Input type="checkbox" name="Show deleted" bind:value={showDeleted} />
                <Button transparent onclick={() => void refresh()}>Refresh</Button>
            </div>

            <h2 class="text-xl font-bold mb-3">Channels</h2>
            <div class="flex flex-col gap-2 mb-8">
                {#each channels as channel}
                    <div class="bg-gray-700 p-3">
                        <strong>{channel.name}</strong>{channel.deleted ? " · Deleted" : ""}
                        <div class="text-sm text-gray-300">Created by: {channel.createdBy}</div>
                        <div class="text-sm text-gray-300">People: {channel.userIds.length ? channel.userIds.join(", ") : "—"}</div>
                        <div class="text-sm text-gray-300">Subteams: {channel.subteams.length ? channel.subteams.join(", ") : "—"}</div>
                        <div class="text-sm text-gray-300">Roles: {channel.roles.length ? channel.roles.join(", ") : channel.userIds.length || channel.subteams.length ? "—" : "Everyone"}</div>
                    </div>
                {/each}
            </div>

            <h2 class="text-xl font-bold mb-3">Announcement Records</h2>
            {#if visibleAnnouncements.length === 0}
                <div class="text-gray-300 p-5">No announcements match this filter.</div>
            {:else}
                <div class="flex flex-col gap-3">
                    {#each visibleAnnouncements as announcement (announcement.id)}
                        <article class="bg-gray-700 p-4 shadow-md">
                            <div class="flex justify-between gap-3">
                                <div>
                                    <strong>{announcement.author.firstName} {announcement.author.lastName}</strong>
                                    <span class="text-gray-300"> ({announcement.author.username}) · {announcement.channelName}</span>
                                </div>
                                <span class={announcement.deleted ? "text-red-300" : "text-green-300"}>{announcement.deleted ? "Deleted (retained)" : "Active"}</span>
                            </div>
                            <p class="whitespace-pre-wrap break-words mt-3">{announcement.content}</p>
                            <div class="text-sm text-gray-300 mt-3">
                                Comments: {announcement.commentsEnabled ? "enabled" : "disabled"}
                                {#if announcement.editor}
                                    · Last edited by {announcement.editor.firstName} {announcement.editor.lastName} ({announcement.editor.username})
                                {/if}
                            </div>
                            {#if announcement.attachments.length > 0}
                                <div class="mt-2 text-sm text-gray-300">Attachments: {announcement.attachments.length}</div>
                            {/if}
                            <div class="mt-3">
                                <strong>Comments ({announcement.comments.length})</strong>
                                {#each announcement.comments as comment (comment.id)}
                                    <div class="bg-gray-600 p-3 mt-2">
                                        <div class="text-sm">
                                            <strong>{comment.author.firstName} {comment.author.lastName}</strong>
                                            <span class="text-gray-300"> ({comment.author.username})</span>
                                            {#if comment.deleted}<span class="text-red-300"> · Deleted (retained)</span>{/if}
                                            {#if comment.edited}<span class="text-gray-300"> · Edited</span>{/if}
                                        </div>
                                        <p class="whitespace-pre-wrap break-words mt-1">{comment.content}</p>
                                        {#if comment.attachments.length > 0}
                                            <div class="text-xs text-gray-300 mt-1">Attachments: {comment.attachments.length}</div>
                                        {/if}
                                    </div>
                                {/each}
                            </div>
                            {#if announcement.editHistory.length > 0}
                                <div class="mt-3">
                                    <strong class="text-green-300">Edit history ({announcement.editHistory.length})</strong>
                                    {#each announcement.editHistory as edit}
                                        <div class="border-l border-gray-500 pl-3 mt-2">
                                            <div class="text-xs text-gray-400">{edit.editedAt}</div>
                                            <p class="whitespace-pre-wrap break-words">{edit.content}</p>
                                        </div>
                                    {/each}
                                </div>
                            {/if}
                        </article>
                    {/each}
                </div>
            {/if}
        </section>
    </div>
</div>
<Toast />
