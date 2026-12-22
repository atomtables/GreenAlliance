<script lang="ts">
    import { onMount } from "svelte";
    import SidebarContent from "$lib/substructure/SidebarContent.svelte";
    import { confirm } from "$lib/components/Dialog.svelte";

    let { data } = $props();
    let inboxEmails = $state([]);
    let sentEmails = $state([]);
    let selectedEmail = $state(null);
    let requests = $state([]);
    let permissionUsers = $state([]);
    let mailboxError = $state("");
    let reviewError = $state("");
    let pageError = $state("");
    let loadingMailbox = $state(false);
    let loadingReviews = $state(false);
    let to = $state("");
    let subject = $state("");
    let body = $state("");
    let submissionMode = $state("send");
    let sending = $state(false);
    let savedUserId = $state("");

    const formatAddresses = (addresses = []) =>
        addresses.map((address) => address.name || address.address).filter(Boolean).join(", ");

    const loadMailbox = async (folder: "inbox" | "sent") => {
        loadingMailbox = true;
        mailboxError = "";
        try {
            const response = await fetch(`/api/email?folder=${folder}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load mailbox");
            if (folder === "inbox") inboxEmails = result.emails;
            else sentEmails = result.emails;
        } catch (error) {
            mailboxError = error.message || "Unable to load mailbox";
            if (folder === "inbox") inboxEmails = [];
            else sentEmails = [];
        } finally {
            loadingMailbox = false;
        }
    };

    const openEmail = async (email) => {
        mailboxError = "";
        try {
            const response = await fetch(`/api/email/${email.uid}?folder=${email.folder}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load email");
            selectedEmail = result.email;
        } catch (error) {
            mailboxError = error.message || "Unable to load email";
        }
    };

    const loadReviews = async () => {
        loadingReviews = true;
        reviewError = "";
        try {
            const response = await fetch("/api/email/reviews");
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load review requests");
            requests = result.requests;
        } catch (error) {
            reviewError = error.message || "Unable to load review requests";
            requests = [];
        } finally {
            loadingReviews = false;
        }
    };

    const deleteEmail = async (email) => {
        if (!(await confirm("Delete email", "Are you sure you want to delete this email?"))) return;
        const response = await fetch(
            `/api/email/${email.uid}?folder=${email.folder}`,
            { method: "DELETE" },
        );
        const result = await response.json();
        if (!response.ok) {
            mailboxError = result.error || "Unable to delete email";
            return;
        }
        await loadMailbox(email.folder);
    };

    const submitEmail = async () => {
        sending = true;
        pageError = "";
        try {
            const response = await fetch("/api/email", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: submissionMode,
                    to,
                    subject,
                    body,
                }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to submit email");
            to = "";
            subject = "";
            body = "";
            pageError = submissionMode === "request"
                ? "Email request sent for review."
                : "Email sent.";
        } catch (error) {
            pageError = error.message || "Unable to submit email";
        } finally {
            sending = false;
        }
    };

    const processRequest = async (
        id: string,
        action: "send" | "retry" | "confirm_sent" | "decline",
    ) => {
        reviewError = "";
        const response = await fetch("/api/email/reviews", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, action }),
        });
        const result = await response.json();
        if (!response.ok) {
            reviewError = result.error || "Unable to process request";
            return;
        }
        await loadReviews();
    };

    const loadPermissionUsers = async () => {
        const response = await fetch("/api/email/permissions");
        const result = await response.json();
        if (!response.ok) {
            pageError = result.error || "Unable to load email permissions";
            return;
        }
        permissionUsers = result.users;
    };

    const savePermissions = async (user) => {
        savedUserId = "";
        const response = await fetch("/api/email/permissions", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: user.id, emailPermissions: user.emailPermissions }),
        });
        const result = await response.json();
        if (!response.ok) {
            pageError = result.error || "Unable to update email permissions";
            return;
        }
        savedUserId = user.id;
    };

    onMount(() => {
        submissionMode = data.canSend ? "send" : "request";
        if (data.canRead || data.canDelete) {
            loadMailbox("inbox");
            loadMailbox("sent");
        }
        if (data.canSend) loadReviews();
        if (data.canManage) loadPermissionUsers();
    });
</script>

{#snippet mailboxContent(folder, mailboxEmails)}
    <div class="space-y-3 pb-6">
        {#if mailboxError}
            <div class="bg-red-900/50 p-3 text-red-200">{mailboxError}</div>
        {/if}
        {#if loadingMailbox}
            <div class="p-4 text-center text-neutral-300">Loading email…</div>
        {:else if mailboxEmails.length === 0}
            <div class="p-4 text-center text-neutral-300">No emails in this mailbox.</div>
        {:else}
            <div class="space-y-2">
                {#each mailboxEmails as email (email.uid)}
                    <div class="rounded-md bg-gray-800 p-3">
                        {#if data.canRead}
                            <button
                                class="block w-full text-left hover:bg-gray-700"
                                onclick={() => openEmail(email)}
                            >
                                <div class="flex justify-between gap-3">
                                    <span class="font-bold">{email.subject}</span>
                                    <span class="shrink-0 text-sm text-neutral-300">
                                        {new Date(email.date).toLocaleString()}
                                    </span>
                                </div>
                                <div class="text-sm text-neutral-300">
                                    {folder === "inbox" ? "From" : "To"}: {formatAddresses(
                                        folder === "inbox" ? email.from : email.to,
                                    )}
                                </div>
                            </button>
                        {:else}
                            <div>
                                <div class="flex justify-between gap-3">
                                    <span class="font-bold">{email.subject}</span>
                                    <span class="shrink-0 text-sm text-neutral-300">
                                        {new Date(email.date).toLocaleString()}
                                    </span>
                                </div>
                                <div class="text-sm text-neutral-300">
                                    {folder === "inbox" ? "From" : "To"}: {formatAddresses(
                                        folder === "inbox" ? email.from : email.to,
                                    )}
                                </div>
                            </div>
                        {/if}
                        {#if data.canDelete}
                            <button
                                class="mt-2 bg-red-800 px-3 py-1 text-sm font-bold uppercase hover:bg-red-700"
                                onclick={() => deleteEmail(email)}
                            >Delete email</button>
                        {/if}
                    </div>
                {/each}
            </div>
        {/if}

        {#if selectedEmail?.folder === folder}
            <article class="mt-4 rounded-md bg-gray-800 p-4">
                <h2 class="break-words text-xl font-bold">{selectedEmail.subject}</h2>
                <div class="mt-2 text-sm text-neutral-300">From: {formatAddresses(selectedEmail.from)}</div>
                <div class="text-sm text-neutral-300">To: {formatAddresses(selectedEmail.to)}</div>
                <div class="text-sm text-neutral-300">{new Date(selectedEmail.date).toLocaleString()}</div>
                <pre class="mt-4 whitespace-pre-wrap break-words font-sans">{selectedEmail.text || "No plain-text message body."}</pre>
                {#if data.canDelete}
                    <button
                        class="mt-4 bg-red-800 px-4 py-2 font-bold uppercase hover:bg-red-700"
                        onclick={() => deleteEmail(selectedEmail)}
                    >Delete email</button>
                {/if}
            </article>
        {/if}
    </div>
{/snippet}

{#snippet inboxContent()}
    {@render mailboxContent("inbox", inboxEmails)}
{/snippet}

{#snippet sentContent()}
    {@render mailboxContent("sent", sentEmails)}
{/snippet}

{#snippet reviewContent()}
    <div class="space-y-3 pb-6">
        {#if reviewError}
            <div class="bg-red-900/50 p-3 text-red-200">{reviewError}</div>
        {/if}
        {#if loadingReviews}
            <div class="p-4 text-center text-neutral-300">Loading requests…</div>
        {:else if requests.length === 0}
            <div class="p-4 text-center text-neutral-300">There are no email requests to review.</div>
        {:else}
            {#each requests as request (request.id)}
                <article class="rounded-md bg-gray-800 p-4">
                    <div class="flex flex-wrap justify-between gap-2">
                        <h2 class="break-words text-lg font-bold">{request.subject}</h2>
                        <span class="text-sm text-neutral-300">{new Date(request.requestedAt).toLocaleString()}</span>
                    </div>
                    <div class="mt-1 text-sm text-neutral-300">
                        Requested by {request.requester} {request.requesterLastName}
                    </div>
                    <div class="text-sm text-neutral-300">To: {request.to}</div>
                    <pre class="my-3 whitespace-pre-wrap break-words font-sans">{request.body}</pre>
                    {#if request.status === "uncertain"}
                        <div class="mb-3 bg-orange-900/50 p-3 text-orange-200">
                            Delivery is unconfirmed. Check the Sent mailbox before retrying; the message may already have been delivered.
                        </div>
                        <div class="flex flex-wrap gap-2">
                            <button
                                class="bg-green-700 px-4 py-2 font-bold uppercase hover:bg-green-600"
                                onclick={async () => {
                                    if (await confirm("Retry email", "Only retry after checking the Sent mailbox. This may send a duplicate.")) {
                                        await processRequest(request.id, "retry");
                                    }
                                }}
                            >Retry after checking</button>
                            <button
                                class="bg-gray-700 px-4 py-2 font-bold uppercase hover:bg-gray-600"
                                onclick={() => processRequest(request.id, "confirm_sent")}
                            >Mark as sent</button>
                            <button
                                class="bg-gray-700 px-4 py-2 font-bold uppercase hover:bg-gray-600"
                                onclick={() => processRequest(request.id, "decline")}
                            >Decline</button>
                        </div>
                    {:else}
                        <div class="flex flex-wrap gap-2">
                            <button
                                class="bg-green-700 px-4 py-2 font-bold uppercase hover:bg-green-600"
                                onclick={() => processRequest(request.id, "send")}
                            >Send</button>
                            <button
                                class="bg-gray-700 px-4 py-2 font-bold uppercase hover:bg-gray-600"
                                onclick={() => processRequest(request.id, "decline")}
                            >Decline</button>
                        </div>
                    {/if}
                </article>
            {/each}
        {/if}
    </div>
{/snippet}

{#snippet composeContent()}
    <form
        class="space-y-3 pb-6"
        onsubmit={(event) => {
            event.preventDefault();
            submitEmail();
        }}
    >
        {#if data.canSend && data.canRequest}
            <label class="block text-sm font-bold" for="email-send-mode">Send method</label>
            <select
                id="email-send-mode"
                bind:value={submissionMode}
                class="w-full rounded border border-gray-600 bg-gray-900 px-3 py-2"
            >
                <option value="send">Send now</option>
                <option value="request">Request review</option>
            </select>
        {/if}
        <label class="block text-sm font-bold" for="email-to">To</label>
        <input
            id="email-to"
            bind:value={to}
            required
            maxlength="2000"
            placeholder="recipient@example.com"
            class="w-full rounded border border-gray-600 bg-gray-900 px-3 py-2"
        />
        <label class="block text-sm font-bold" for="email-subject">Subject</label>
        <input
            id="email-subject"
            bind:value={subject}
            required
            maxlength="255"
            class="w-full rounded border border-gray-600 bg-gray-900 px-3 py-2"
        />
        <label class="block text-sm font-bold" for="email-body">Message</label>
        <textarea
            id="email-body"
            bind:value={body}
            required
            maxlength="50000"
            rows="10"
            class="w-full rounded border border-gray-600 bg-gray-900 px-3 py-2"
        ></textarea>
        {#if pageError}
            <div class="text-green-300">{pageError}</div>
        {/if}
        <button
            type="submit"
            disabled={sending}
            class="bg-green-700 px-4 py-2 font-bold uppercase hover:bg-green-600 disabled:opacity-50"
        >{submissionMode === "request" ? "Request review" : "Send email"}</button>
    </form>
{/snippet}

{#snippet permissionsContent()}
    <div class="space-y-3 pb-6">
        {#if pageError}
            <div class="bg-red-900/50 p-3 text-red-200">{pageError}</div>
        {/if}
        {#each permissionUsers as user (user.id)}
            <article class="rounded-md bg-gray-800 p-3">
                <div class="mb-2">
                    <div class="font-bold">{user.firstName} {user.lastName}</div>
                    <div class="text-sm text-neutral-300">{user.email}</div>
                </div>
                <div class="grid grid-cols-2 gap-2">
                    {#each [
                        { key: "read", label: "Read email" },
                        { key: "send", label: "Send email" },
                        { key: "request", label: "Request review" },
                        { key: "delete", label: "Delete email" },
                    ] as permission}
                        <label class="flex items-center gap-2">
                            <input
                                type="checkbox"
                                bind:checked={user.emailPermissions[permission.key]}
                                class="accent-green-600"
                            />
                            {permission.label}
                        </label>
                    {/each}
                </div>
                <div class="mt-3 flex items-center gap-3">
                    <button
                        class="bg-green-700 px-4 py-2 font-bold uppercase hover:bg-green-600"
                        onclick={() => savePermissions(user)}
                    >Save permissions</button>
                    {#if savedUserId === user.id}
                        <span class="text-sm text-green-300">Saved</span>
                    {/if}
                </div>
            </article>
        {/each}
    </div>
{/snippet}

<SidebarContent
    items={[
        (data.canRead || data.canDelete) && {
            tabName: "Inbox",
            tabIcon: "inbox",
            title: "Email Inbox",
            description: "Messages received by the shared mailbox.",
            content: inboxContent,
            shelf: [{ name: "Refresh", action: () => loadMailbox("inbox") }],
        },
        (data.canRead || data.canDelete) && {
            tabName: "Sent",
            tabIcon: "send",
            title: "Sent Email",
            description: "Messages sent by the shared mailbox.",
            content: sentContent,
            shelf: [{ name: "Refresh", action: () => loadMailbox("sent") }],
        },
        data.canSend && {
            tabName: "Review",
            tabIcon: "rate_review",
            title: "Email Requests",
            description: "Review drafts requested by team members before sending.",
            content: reviewContent,
            shelf: [{ name: "Refresh", action: loadReviews }],
        },
        (data.canSend || data.canRequest) && {
            tabName: "Compose",
            tabIcon: "edit",
            title: "Compose Email",
            description: "Send from the shared mailbox or request review from an authorized sender.",
            content: composeContent,
        },
        data.canManage && {
            tabName: "Permissions",
            tabIcon: "admin_panel_settings",
            title: "Email Permissions",
            description: "Choose who can read, send, request review, or delete shared mailbox email.",
            content: permissionsContent,
            shelf: [{ name: "Refresh", action: loadPermissionUsers }],
        },
    ]}
    banner={"/banner1.jpg"}
    initial={0}
/>
