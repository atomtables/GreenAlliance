<script lang="ts">
    import { onMount } from "svelte";
    import SidebarContent from "$lib/substructure/SidebarContent.svelte";
    import Button from "$lib/components/Button.svelte";
    import Input from "$lib/components/Input.svelte";
    import Toast from "$lib/components/Toast.svelte";
    import { alert } from "$lib/components/Dialog.svelte";
    import { snowflakeToDate } from "$lib/functions/Snowflake";
    import { titleize } from "$lib/functions/code";

    let { data } = $props();
    let announcements = $state<any[]>([]);
    let channels = $state<any[]>([]);
    let search = $state("");
    let showDeleted = $state(false);

    const formatTimestamp = (id: string) => {
        try {
            return snowflakeToDate(id).toLocaleString();
        } catch {
            return "";
        }
    };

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

    onMount(() => {
        void alert(
            "Administrator Privacy Notice",
            "This view includes deleted announcements, comments, and audience restrictions. Use it only for legitimate administration.",
        );
    });
</script>

{#snippet recordsTab()}
    <div class="space-y-4 pb-8">
        <div class="flex flex-wrap items-center gap-4">
            <div class="flex-1 min-w-56">
                <Input id="admin-search-announcements" name="Search announcements" bind:value={search} />
            </div>
            <label class="flex items-center gap-2 cursor-pointer" for="admin-show-deleted">
                <Input type="checkbox" id="admin-show-deleted" class="w-min" bind:value={showDeleted} />
                <span>Show deleted</span>
            </label>
        </div>

        {#if visibleAnnouncements.length === 0}
            <div class="text-gray-300 p-5">No announcements match this filter.</div>
        {:else}
            <div class="flex flex-col gap-3">
                {#each visibleAnnouncements as announcement (announcement.id)}
                    <article class="bg-gray-700 p-4 shadow-md">
                        <div class="flex justify-between gap-3">
                            <div>
                                <strong>{titleize(`${announcement.author.firstName} ${announcement.author.lastName}`)}</strong>
                                <span class="text-gray-300"> ({announcement.author.username}) · {announcement.channelName} · {formatTimestamp(announcement.id)}</span>
                            </div>
                            <span class={announcement.deleted ? "text-red-300" : "text-green-300"}>{announcement.deleted ? "Deleted (retained)" : "Active"}</span>
                        </div>
                        <p class="whitespace-pre-wrap break-words mt-3">{announcement.content}</p>
                        <div class="text-sm text-gray-300 mt-3">
                            Comments: {announcement.commentsEnabled ? "enabled" : "disabled"}
                            {#if announcement.editor}
                                · Last edited by {titleize(`${announcement.editor.firstName} ${announcement.editor.lastName}`)} ({announcement.editor.username})
                            {/if}
                        </div>
                        {#if announcement.attachments.length > 0}
                            <div class="mt-2 flex flex-col gap-1">
                                {#each announcement.attachments as url}
                                    <a class="text-green-300 underline text-sm" href={url} target="_blank" rel="noreferrer">{url.split("/").pop() ?? "attachment"}</a>
                                {/each}
                            </div>
                        {/if}
                        <div class="mt-3">
                            <strong>Comments ({announcement.comments.length})</strong>
                            {#each announcement.comments as comment (comment.id)}
                                <div class="bg-gray-600 p-3 mt-2">
                                    <div class="text-sm">
                                        <strong>{titleize(`${comment.author.firstName} ${comment.author.lastName}`)}</strong>
                                        <span class="text-gray-300"> ({comment.author.username}) · {formatTimestamp(comment.id)}</span>
                                        {#if comment.deleted}<span class="text-red-300"> · Deleted (retained)</span>{/if}
                                        {#if comment.edited}<span class="text-gray-300"> · Edited</span>{/if}
                                    </div>
                                    <p class="whitespace-pre-wrap break-words mt-1">{comment.content}</p>
                                    {#if comment.attachments.length > 0}
                                        <div class="flex flex-col gap-1 mt-1">
                                            {#each comment.attachments as url}
                                                <a class="text-green-300 underline text-xs" href={url} target="_blank" rel="noreferrer">{url.split("/").pop() ?? "attachment"}</a>
                                            {/each}
                                        </div>
                                    {/if}
                                </div>
                            {/each}
                        </div>
                        {#if announcement.editHistory.length > 0}
                            <div class="mt-3">
                                <strong class="text-green-300">Edit history ({announcement.editHistory.length})</strong>
                                {#each announcement.editHistory as edit}
                                    <div class="border-l border-gray-500 pl-3 mt-2">
                                        <div class="text-xs text-gray-400">
                                            {new Date(edit.editedAt).toLocaleString()}{edit.editorName ? ` · ${titleize(edit.editorName)}` : ""}
                                        </div>
                                        <p class="whitespace-pre-wrap break-words">{edit.content}</p>
                                    </div>
                                {/each}
                            </div>
                        {/if}
                    </article>
                {/each}
            </div>
        {/if}
    </div>
{/snippet}

{#snippet channelsTab()}
    <div class="flex flex-col gap-3 pb-8">
        {#each channels as channel (channel.id)}
            <div class="bg-gray-700 p-4 shadow-md">
                <div class="flex justify-between gap-2">
                    <strong>{channel.name}</strong>
                    <span class={channel.deleted ? "text-red-300 text-sm" : "text-green-300 text-sm"}>{channel.deleted ? "Deleted (retained)" : "Active"}</span>
                </div>
                <div class="text-sm text-gray-300 mt-1">Created by: {channel.createdByName ?? channel.createdBy}</div>
                <div class="text-sm text-gray-300">People: {(channel.userNames ?? channel.userIds).length ? (channel.userNames ?? channel.userIds).join(", ") : "—"}</div>
                <div class="text-sm text-gray-300">Subteams: {channel.subteams.length ? channel.subteams.join(", ") : "—"}</div>
                <div class="text-sm text-gray-300">Roles: {(channel.roleNames ?? channel.roles).length ? (channel.roleNames ?? channel.roles).join(", ") : channel.userIds.length || channel.subteams.length ? "—" : "Everyone"}</div>
            </div>
        {/each}
    </div>
{/snippet}

<SidebarContent
    items={[
        {
            tabName: "Announcements",
            tabIcon: "campaign",
            title: "Announcement Log",
            description: "Inspect retained announcements, comments, attachments, and edit history.",
            content: recordsTab,
            shelf: [
                { name: "Refresh", action: refresh },
                { name: "Back to Announcements", action: () => window.location.href = "/messages/announcements" },
            ],
        },
        {
            tabName: "Channels",
            tabIcon: "forum",
            title: "Announcement Channels",
            description: "Review channel audiences and soft-deleted channels.",
            content: channelsTab,
            shelf: [{ name: "Refresh", action: refresh }],
        },
    ]}
    banner={"/banner1.jpg"}
    initial={0}
/>

<Toast />
