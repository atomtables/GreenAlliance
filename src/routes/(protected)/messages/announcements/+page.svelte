<script lang="ts">
    import { onMount } from "svelte";
    import Button from "$lib/components/Button.svelte";
    import IconButton from "$lib/components/IconButton.svelte";
    import Input from "$lib/components/Input.svelte";
    import Spinner from "$lib/components/Spinner.svelte";
    import Toast, { showToast } from "$lib/components/Toast.svelte";
    import { alert, confirm, prompt } from "$lib/components/Dialog.svelte";
    import { snowflakeToDate } from "$lib/functions/Snowflake";
    import { titleize } from "$lib/functions/code";
    import { Permission, Role, type User } from "$lib/types/types";

    type AttachmentMeta = { url: string; filename: string };
    type Announcement = {
        id: string;
        channelId: string;
        channelName: string;
        author: string;
        authorName: string;
        content: string;
        attachments: string[];
        attachmentMeta?: AttachmentMeta[];
        edited: boolean;
        commentsEnabled: boolean;
        commentCount?: number;
        lastEditedBy: string | null;
        editorName: string | null;
        reactions: Record<string, string>;
    };
    type Comment = {
        id: string;
        author: string;
        authorName: string;
        content: string;
        attachments: string[];
        edited: boolean;
        reactions: Record<string, string>;
    };
    type Channel = { id: string; name: string };

    let { data }: { data: { user: User } } = $props();
    let channels: Channel[] = $state([]);
    let announcements: Announcement[] = $state([]);
    let selectedChannel = $state("");
    let loading = $state(true);
    let content = $state("");
    let commentsEnabled = $state(true);
    let pendingAttachments: { id: string; name: string; url: string | null; uploading: boolean; error?: string }[] = $state([]);
    let attachmentInput: HTMLInputElement | null = $state(null);
    let comments: Record<string, Comment[]> = $state({});
    let expandedComments: Record<string, boolean> = $state({});
    let commentDrafts: Record<string, string> = $state({});
    let channelName = $state("");
    let targetUserIds = $state("");
    let targetSubteams = $state("");
    let targetRoles = $state("");

    const canCreate = $derived(data.user.permissions.includes(Permission.ANNOUNCEMENTS_CREATE));
    const canModerate = $derived(data.user.permissions.includes(Permission.ANNOUNCEMENTS_MODERATE));
    const canReact = $derived(data.user.permissions.includes(Permission.announcement_react));
    const canReply = $derived(data.user.permissions.includes(Permission.announcement_reply));
    const canUpload = $derived(data.user.permissions.includes(Permission.attachment_upload));
    const canViewAttachments = $derived(data.user.permissions.includes(Permission.attachment_view));
    const emojis = ["👍", "👎", "❤️", "❗", "❓", "🔥", "💀", "🙂"];
    const visibleAnnouncements = $derived(
        announcements.filter((announcement) => !selectedChannel || announcement.channelId === selectedChannel)
    );

    const makeTempId = () =>
        typeof globalThis.crypto?.randomUUID === "function"
            ? globalThis.crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const formatTimestamp = (id: string) => {
        try {
            return snowflakeToDate(id).toLocaleString();
        } catch {
            return "";
        }
    };

    const loadData = async () => {
        loading = true;
        const response = await fetch("/api/announcements");
        if (response.ok) {
            const result = await response.json();
            channels = result.channels;
            announcements = result.announcements;
            if ((!selectedChannel || !channels.some((c) => c.id === selectedChannel)) && channels.length > 0) {
                selectedChannel = channels[0].id;
            }
        } else {
            await alert("Announcements", "Unable to load announcements.");
        }
        loading = false;
    };

    onMount(loadData);

    const uploadAttachment = async (file: File, id: string) => {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/upload/attachments", { method: "POST", body: form });
        const result = await response.json().catch(() => ({}));
        pendingAttachments = pendingAttachments.map((item) =>
            item.id === id
                ? { ...item, uploading: false, url: response.ok ? result.url : null, error: response.ok ? undefined : result.error }
                : item
        );
        if (!response.ok) showToast(result.error || "Attachment upload failed", { icon: "error" });
    };

    const handleAttachmentSelection = (event: Event) => {
        const target = event.currentTarget as HTMLInputElement;
        const files = Array.from(target.files ?? []);
        target.value = "";
        for (const file of files) {
            const id = makeTempId();
            pendingAttachments = [...pendingAttachments, { id, name: file.name, url: null, uploading: true }];
            void uploadAttachment(file, id);
        }
    };

    const publishAnnouncement = async () => {
        if (!selectedChannel || !content.trim()) return;
        if (pendingAttachments.some((item) => item.uploading)) {
            showToast("Attachments are still uploading.", { icon: "upload" });
            return;
        }
        const form = new FormData();
        form.append("channelId", selectedChannel);
        form.append("content", content.trim());
        form.append("commentsEnabled", String(commentsEnabled));
        for (const attachment of pendingAttachments) {
            if (attachment.url) form.append("attachments", attachment.url);
        }
        const response = await fetch("/api/announcements", { method: "POST", body: form });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            await alert("Unable to publish", result.error || "The announcement could not be published.");
            return;
        }
        content = "";
        commentsEnabled = true;
        pendingAttachments = [];
        await loadData();
    };

    const createChannel = async () => {
        const form = new FormData();
        form.append("name", channelName);
        form.append("userIds", targetUserIds);
        form.append("subteams", targetSubteams);
        form.append("roles", targetRoles);
        const response = await fetch("/api/announcements/channels", { method: "POST", body: form });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            await alert("Unable to create channel", result.error || "The channel could not be created.");
            return;
        }
        channelName = "";
        targetUserIds = "";
        targetSubteams = "";
        targetRoles = "";
        await loadData();
        selectedChannel = result.channel.id;
        showToast("Announcement channel created", { icon: "check" });
    };

    const deleteChannel = async (channel: Channel) => {
        if (!(await confirm("Delete channel", `Hide "${channel.name}" while retaining its data for administrator review?`))) return;
        const response = await fetch(`/api/announcements/channels?channelId=${encodeURIComponent(channel.id)}`, { method: "DELETE" });
        if (response.ok) {
            if (selectedChannel === channel.id) selectedChannel = "";
            showToast("Channel deleted", { icon: "check" });
            await loadData();
        } else {
            showToast("Unable to delete channel", { icon: "error" });
        }
    };

    const canEdit = (announcement: Announcement) =>
        canModerate || (canCreate && announcement.author === data.user.id);

    const editAnnouncement = async (announcement: Announcement) => {
        const updated = await prompt("Edit announcement", "Update the announcement content:", {
            startingValue: announcement.content,
            promptValue: "Announcement",
        });
        if (updated === null || !updated.trim() || updated.trim() === announcement.content) return;
        const form = new FormData();
        form.append("content", updated.trim());
        const response = await fetch(`/api/announcements/${announcement.id}`, { method: "PATCH", body: form });
        if (response.ok) await loadData();
        else showToast("Unable to edit announcement", { icon: "error" });
    };

    const toggleComments = async (announcement: Announcement) => {
        const form = new FormData();
        form.append("commentsEnabled", String(!announcement.commentsEnabled));
        const response = await fetch(`/api/announcements/${announcement.id}`, { method: "PATCH", body: form });
        if (response.ok) {
            announcement.commentsEnabled = !announcement.commentsEnabled;
            showToast(announcement.commentsEnabled ? "Comments enabled" : "Comments disabled", { icon: "check" });
        } else showToast("Unable to update comments", { icon: "error" });
    };

    const deleteAnnouncement = async (announcement: Announcement) => {
        if (!(await confirm("Delete announcement", "This will hide the announcement while retaining it for administrator review."))) return;
        const response = await fetch(`/api/announcements/${announcement.id}`, { method: "DELETE" });
        if (response.ok) {
            announcements = announcements.filter((item) => item.id !== announcement.id);
            showToast("Announcement deleted", { icon: "check" });
        } else showToast("Unable to delete announcement", { icon: "error" });
    };

    const refreshComments = async (announcement: Announcement) => {
        const response = await fetch(`/api/announcements/${announcement.id}/comments`);
        if (response.ok) {
            const result = await response.json();
            comments[announcement.id] = result.comments;
            announcement.commentCount = result.comments.length;
        }
    };

    const toggleCommentsList = async (announcement: Announcement) => {
        if (expandedComments[announcement.id]) {
            expandedComments[announcement.id] = false;
            return;
        }
        await refreshComments(announcement);
        expandedComments[announcement.id] = true;
    };

    const postComment = async (announcement: Announcement) => {
        const text = commentDrafts[announcement.id]?.trim();
        if (!text) return;
        const form = new FormData();
        form.append("content", text);
        const response = await fetch(`/api/announcements/${announcement.id}/comments`, { method: "POST", body: form });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            await alert("Unable to comment", result.error || "Your comment could not be posted.");
            return;
        }
        commentDrafts[announcement.id] = "";
        await refreshComments(announcement);
    };

    const editComment = async (announcement: Announcement, comment: Comment) => {
        const updated = await prompt("Edit comment", "Update your comment:", {
            startingValue: comment.content,
            promptValue: "Comment",
        });
        if (updated === null || !updated.trim() || updated.trim() === comment.content) return;
        const form = new FormData();
        form.append("commentId", comment.id);
        form.append("content", updated.trim());
        const response = await fetch(`/api/announcements/${announcement.id}/comments`, { method: "PATCH", body: form });
        if (response.ok) await refreshComments(announcement);
        else showToast("Unable to edit comment", { icon: "error" });
    };

    const deleteComment = async (announcement: Announcement, comment: Comment) => {
        if (!(await confirm("Delete comment", "This will hide the comment while retaining it for administrator review."))) return;
        const form = new FormData();
        form.append("commentId", comment.id);
        const response = await fetch(`/api/announcements/${announcement.id}/comments`, { method: "DELETE", body: form });
        if (response.ok) {
            await refreshComments(announcement);
            showToast("Comment deleted", { icon: "check" });
        } else {
            showToast("Unable to delete comment", { icon: "error" });
        }
    };

    const react = async (announcement: Announcement, emoji: string) => {
        const form = new FormData();
        form.append("emoji", emoji);
        const response = await fetch(`/api/announcements/${announcement.id}`, { method: "PUT", body: form });
        if (response.ok) announcement.reactions = (await response.json()).reactions;
        else showToast("Unable to react", { icon: "error" });
    };

    const reactComment = async (announcement: Announcement, comment: Comment, emoji: string) => {
        const form = new FormData();
        form.append("commentId", comment.id);
        if (comment.reactions[data.user.id] === emoji) {
            form.append("action", "remove");
        } else {
            form.append("emoji", emoji);
        }
        const response = await fetch(`/api/announcements/${announcement.id}/comments`, { method: "PUT", body: form });
        if (response.ok) await refreshComments(announcement);
        else showToast("Unable to react to comment", { icon: "error" });
    };

    const removeReaction = async (announcement: Announcement) => {
        const form = new FormData();
        form.append("action", "remove");
        const response = await fetch(`/api/announcements/${announcement.id}`, { method: "PUT", body: form });
        if (response.ok) announcement.reactions = (await response.json()).reactions;
    };

    const reactionCount = (reactions: Record<string, string>, emoji: string) =>
        Object.values(reactions).filter((value) => value === emoji).length;

    const formatRoleTargets = () => Object.values(Role)
        .filter((role): role is number => typeof role === "number")
        .map((role) => `${role}=${Role[role]}`)
        .join(", ");
</script>

<div class="w-full h-full lg:p-10">
    <div class="w-full h-full flex flex-row flex-nowrap border-2 border-gray-600">
        <aside class="shadow-[25px_-5px_20px_-12px_rgb(0_0_0/0.25)] w-64 lg:w-96 bg-gray-600 shrink-0 overflow-y-auto">
            <div class="w-full bg-green-700 font-bold text-xl py-3 px-4 shadow-2xl">ANNOUNCEMENTS</div>
            <div class="p-3 flex flex-col gap-2">
                {#each channels as channel (channel.id)}
                    <div class="flex items-center gap-1">
                        <Button transparent class="flex-1 justify-start text-left {selectedChannel === channel.id ? 'bg-neutral-500/50' : ''}" onclick={() => selectedChannel = channel.id}>
                            {channel.name}
                        </Button>
                        {#if canModerate}
                            <IconButton transparent title="Delete channel" onclick={() => void deleteChannel(channel)}>delete</IconButton>
                        {/if}
                    </div>
                {/each}
                {#if channels.length === 0 && !loading}
                    <div class="text-gray-300 p-3">No announcement channels are available.</div>
                {/if}
            </div>
            {#if canModerate}
                <div class="border-t border-gray-500 p-4 flex flex-col gap-2">
                    <h2 class="font-bold">Create Channel</h2>
                    <Input id="new-channel-name" name="Channel name" bind:value={channelName} maxlength={120} />
                    <Input id="new-channel-users" name="User IDs (comma-separated)" bind:value={targetUserIds} />
                    <Input id="new-channel-subteams" name="Subteams (comma-separated)" bind:value={targetSubteams} />
                    <Input id="new-channel-roles" name="Role IDs (comma-separated)" bind:value={targetRoles} />
                    <p class="text-xs text-gray-300">Role IDs: {formatRoleTargets()}. Providing both subteams and roles matches users with BOTH (e.g. Mechanical leads). Leave all empty for everyone.</p>
                    <Button disabled={!channelName.trim()} onclick={() => void createChannel()}>Create Channel</Button>
                </div>
            {/if}
            {#if canModerate}
                <div class="p-4 border-t border-gray-500">
                    <Button transparent class="w-full" onclick={() => window.location.href = "/messages/announcements/admin"}>Announcement Admin</Button>
                </div>
            {/if}
        </aside>

        <main class="bg-gray-600/50 flex-1 overflow-auto">
            <div class="w-full bg-green-700 font-medium text-xl flex justify-between items-center p-3 shadow-2xl">
                <span>{channels.find((channel) => channel.id === selectedChannel)?.name ?? "Announcements"}</span>
                <IconButton onclick={() => void loadData()} title="Refresh announcements">refresh</IconButton>
            </div>
            {#if canCreate && selectedChannel}
                <section class="m-5 p-4 bg-gray-700 shadow-md flex flex-col gap-3">
                    <h2 class="font-bold text-lg">Create Announcement</h2>
                    <Input id="new-announcement-content" name="Announcement" bind:value={content} maxlength={10000} />
                    <label class="flex items-center gap-2 cursor-pointer" for="new-announcement-comments">
                        <Input type="checkbox" id="new-announcement-comments" class="w-min" bind:value={commentsEnabled} />
                        <span>Allow comments</span>
                    </label>
                    <div class="flex flex-wrap gap-2">
                        {#if canUpload}
                            <IconButton onclick={() => attachmentInput?.click()} title="Attach file">attach_file</IconButton>
                            <input bind:this={attachmentInput} type="file" class="hidden" multiple onchange={handleAttachmentSelection} />
                        {/if}
                        <Button disabled={!content.trim()} onclick={() => void publishAnnouncement()}>Publish</Button>
                    </div>
                    {#if pendingAttachments.length > 0}
                        <div class="flex flex-wrap gap-2">
                            {#each pendingAttachments as attachment (attachment.id)}
                                <div class="bg-gray-600 px-2 py-1 text-sm flex items-center gap-1">
                                    <span>{attachment.name} · {attachment.uploading ? "Uploading…" : attachment.error ?? "Ready"}</span>
                                    <IconButton transparent onclick={() => pendingAttachments = pendingAttachments.filter((item) => item.id !== attachment.id)}>close</IconButton>
                                </div>
                            {/each}
                        </div>
                    {/if}
                </section>
            {/if}

            <div class="p-5 flex flex-col gap-4">
                {#if loading}
                    <div class="flex items-center justify-center gap-2 text-gray-300 p-8">
                        <Spinner size={24} />
                        <span>Loading announcements…</span>
                    </div>
                {:else if visibleAnnouncements.length === 0}
                    <div class="text-center text-gray-300 p-8">No announcements in this channel yet.</div>
                {:else}
                    {#each visibleAnnouncements as announcement (announcement.id)}
                        <article class="bg-gray-700 shadow-md p-4 flex flex-col gap-3">
                            <div class="flex items-start justify-between gap-3">
                                <div>
                                    <h2 class="font-bold text-lg">{titleize(announcement.authorName)}</h2>
                                    <p class="text-xs text-gray-300">
                                        {announcement.channelName} · {formatTimestamp(announcement.id)}{announcement.edited ? " · Edited" : ""}{announcement.lastEditedBy && announcement.lastEditedBy !== announcement.author && announcement.editorName ? ` by ${titleize(announcement.editorName)}` : ""}
                                    </p>
                                </div>
                                {#if canEdit(announcement)}
                                    <div class="flex gap-1">
                                        <IconButton transparent onclick={() => void editAnnouncement(announcement)} title="Edit announcement">edit</IconButton>
                                        <IconButton transparent onclick={() => void deleteAnnouncement(announcement)} title="Delete announcement">delete</IconButton>
                                    </div>
                                {/if}
                            </div>
                            <p class="whitespace-pre-wrap break-words">{announcement.content}</p>
                            {#if (announcement.attachmentMeta?.length || announcement.attachments.length) > 0 && canViewAttachments}
                                <div class="flex flex-col gap-1">
                                    {#each announcement.attachmentMeta ?? announcement.attachments.map((url) => ({ url, filename: url.split("/").pop() ?? "attachment" })) as attachment}
                                        <a class="text-green-300 underline text-sm" href={attachment.url} target="_blank" rel="noreferrer">{attachment.filename}</a>
                                    {/each}
                                </div>
                            {/if}
                            <div class="flex flex-wrap gap-1 items-center border-t border-gray-600 pt-2">
                                {#if canReact}
                                    {#each emojis as emoji}
                                        <Button transparent class="!px-2 !py-1" onclick={() => void react(announcement, emoji)}>
                                            {emoji}{reactionCount(announcement.reactions, emoji) > 0 ? ` ${reactionCount(announcement.reactions, emoji)}` : ""}
                                        </Button>
                                    {/each}
                                    {#if announcement.reactions[data.user.id]}
                                        <IconButton transparent onclick={() => void removeReaction(announcement)} title="Remove reaction">close</IconButton>
                                    {/if}
                                {:else}
                                    {#each emojis.filter((emoji) => reactionCount(announcement.reactions, emoji) > 0) as emoji}
                                        <span class="px-2 py-1 text-sm bg-gray-600">{emoji} {reactionCount(announcement.reactions, emoji)}</span>
                                    {/each}
                                {/if}
                                <Button transparent onclick={() => void toggleCommentsList(announcement)}>
                                    {expandedComments[announcement.id] ? "Hide comments" : announcement.commentsEnabled ? "Comments" : "View comments"}{announcement.commentCount ? ` (${announcement.commentCount})` : ""}
                                </Button>
                                {#if !announcement.commentsEnabled}
                                    <span class="text-sm text-gray-300">New comments are off</span>
                                {/if}
                                {#if canEdit(announcement)}
                                    <Button transparent onclick={() => void toggleComments(announcement)}>
                                        Turn comments {announcement.commentsEnabled ? "off" : "on"}
                                    </Button>
                                {/if}
                            </div>
                            {#if expandedComments[announcement.id]}
                                <div class="border-t border-gray-600 pt-3 flex flex-col gap-3">
                                    {#each comments[announcement.id] ?? [] as comment (comment.id)}
                                        <div class="bg-gray-600 p-3 flex flex-col gap-1">
                                            <div class="flex items-start justify-between gap-2">
                                                <div class="text-sm">
                                                    <span class="font-bold">{titleize(comment.authorName)}</span>
                                                    <span class="text-xs text-gray-300"> · {formatTimestamp(comment.id)}{comment.edited ? " · Edited" : ""}</span>
                                                </div>
                                                {#if (canReply && comment.author === data.user.id) || canModerate}
                                                    <div class="flex gap-1">
                                                        {#if canReply && comment.author === data.user.id}
                                                            <IconButton transparent title="Edit comment" onclick={() => void editComment(announcement, comment)}>edit</IconButton>
                                                        {/if}
                                                        <IconButton transparent title="Delete comment" onclick={() => void deleteComment(announcement, comment)}>delete</IconButton>
                                                    </div>
                                                {/if}
                                            </div>
                                            <p class="whitespace-pre-wrap break-words">{comment.content}</p>
                                            {#if comment.attachments.length > 0 && canViewAttachments}
                                                {#each comment.attachments as attachment}
                                                    <a class="text-green-300 underline text-sm" href={attachment} target="_blank" rel="noreferrer">{attachment.split("/").pop() ?? "attachment"}</a>
                                                {/each}
                                            {/if}
                                            <div class="flex flex-wrap gap-1 pt-1">
                                                {#if canReact}
                                                    {#each emojis as emoji}
                                                        <Button transparent class="!px-1.5 !py-0.5 !text-xs" onclick={() => void reactComment(announcement, comment, emoji)}>
                                                            {emoji}{reactionCount(comment.reactions, emoji) > 0 ? ` ${reactionCount(comment.reactions, emoji)}` : ""}
                                                        </Button>
                                                    {/each}
                                                {:else}
                                                    {#each emojis.filter((emoji) => reactionCount(comment.reactions, emoji) > 0) as emoji}
                                                        <span class="px-1.5 py-0.5 text-xs bg-gray-700">{emoji} {reactionCount(comment.reactions, emoji)}</span>
                                                    {/each}
                                                {/if}
                                            </div>
                                        </div>
                                    {/each}
                                    {#if canReply && announcement.commentsEnabled}
                                        <div class="flex items-center gap-2">
                                            <Input id={`comment-${announcement.id}`} name="Comment" bind:value={commentDrafts[announcement.id]} />
                                            <Button disabled={!commentDrafts[announcement.id]?.trim()} onclick={() => void postComment(announcement)}>Comment</Button>
                                        </div>
                                    {:else if !announcement.commentsEnabled}
                                        <div class="text-sm text-gray-300">Comments are read-only.</div>
                                    {/if}
                                </div>
                            {/if}
                        </article>
                    {/each}
                {/if}
            </div>
        </main>
    </div>
</div>
<Toast />
