<script lang="ts">
    import { onMount, type ComponentProps } from "svelte";
    import SidebarContent from "$lib/substructure/SidebarContent.svelte";
    import Button from "$lib/components/Button.svelte";
    import IconButton from "$lib/components/IconButton.svelte";
    import Input from "$lib/components/Input.svelte";
    import Spinner from "$lib/components/Spinner.svelte";
    import Dialog, { confirm, prompt } from "$lib/components/Dialog.svelte";
    import Toast, { showToast } from "$lib/components/Toast.svelte";
    import { titleize } from "$lib/functions/code";

    type MailFolder = "inbox" | "sent";
    type MailAddress = { name: string; address: string };
    type MailSummary = {
        uid: number;
        folder: MailFolder;
        subject: string;
        from: MailAddress[];
        to: MailAddress[];
        date: string;
        unread: boolean;
    };
    type MailDetail = {
        uid: number;
        folder: MailFolder;
        subject: string;
        from: MailAddress[];
        to: MailAddress[];
        date: string;
        text: string;
    };
    type EmailRequestItem = {
        id: string;
        to: string;
        subject: string;
        body: string;
        requestedAt: string;
        reviewedAt?: string | null;
        sentAt?: string | null;
        status: string;
        declineReason?: string | null;
        requester?: string;
        requesterLastName?: string;
    };
    type EmailPermissionFlags = {
        read: boolean;
        send: boolean;
        request: boolean;
        delete: boolean;
    };
    type PermissionUser = {
        id: string;
        firstName: string;
        lastName: string;
        email: string;
        role: number;
        emailPermissions: EmailPermissionFlags;
    };

    let { data } = $props();

    let inboxEmails = $state<MailSummary[]>([]);
    let sentEmails = $state<MailSummary[]>([]);
    let mailboxLoading = $state<Record<MailFolder, boolean>>({ inbox: false, sent: false });
    let mailboxErrors = $state<Record<MailFolder, string>>({ inbox: "", sent: "" });

    let selectedEmail = $state<MailDetail | null>(null);
    let emailDialogOpen = $state(false);
    let loadingEmail = $state(false);

    let requests = $state<EmailRequestItem[]>([]);
    let myRequests = $state<EmailRequestItem[]>([]);
    let includeReviewHistory = $state(false);
    let loadingReviews = $state(false);
    let loadingMyRequests = $state(false);
    let reviewError = $state("");
    let myRequestsError = $state("");

    let permissionUsers = $state<PermissionUser[]>([]);
    let loadingPermissions = $state(false);
    let permissionsError = $state("");
    let savedUserId = $state("");

    let editingDraftId = $state<string | null>(null);
    let to = $state("");
    let subject = $state("");
    let body = $state("");
    let submissionModeOverride = $state<"send" | "request" | null>(null);
    let submissionMode = $derived(submissionModeOverride ?? (data.canSend ? "send" : "request"));
    let composeError = $state("");
    let composeSuccess = $state("");
    let sending = $state(false);

    const permissionOptions: { key: keyof EmailPermissionFlags; label: string }[] = [
        { key: "read", label: "Read email" },
        { key: "send", label: "Send email" },
        { key: "request", label: "Request review" },
        { key: "delete", label: "Delete email" },
    ];

    const getErrorMessage = (error: unknown, fallback: string) =>
        error instanceof Error ? error.message : fallback;

    const formatAddresses = (addresses: MailAddress[] = []) =>
        addresses.map((address) => address.name || address.address).filter(Boolean).join(", ");

    const formatFullName = (first = "", last = "") =>
        titleize(`${first} ${last}`.trim()) || "Unknown User";

    const statusBadgeClass = (status: string) => {
        switch (status) {
            case "sent":
                return "bg-green-800 text-green-100";
            case "declined":
                return "bg-red-900 text-red-100";
            case "uncertain":
                return "bg-orange-800 text-orange-100";
            case "draft":
                return "bg-gray-700 text-gray-200";
            default:
                return "bg-blue-900 text-blue-100";
        }
    };

    const loadMailbox = async (folder: MailFolder) => {
        mailboxLoading[folder] = true;
        mailboxErrors[folder] = "";
        try {
            const response = await fetch(`/api/email?folder=${folder}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load mailbox");
            if (folder === "inbox") inboxEmails = result.emails;
            else sentEmails = result.emails;
        } catch (error) {
            mailboxErrors[folder] = getErrorMessage(error, "Unable to load mailbox");
            if (folder === "inbox") inboxEmails = [];
            else sentEmails = [];
        } finally {
            mailboxLoading[folder] = false;
        }
    };

    const openEmail = async (email: MailSummary) => {
        if (!data.canRead) return;
        mailboxErrors[email.folder] = "";
        loadingEmail = true;
        try {
            const response = await fetch(`/api/email/${email.uid}?folder=${email.folder}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load email");
            selectedEmail = result.email;
            emailDialogOpen = true;
        } catch (error) {
            const msg = getErrorMessage(error, "Unable to load email");
            mailboxErrors[email.folder] = msg;
            showToast(msg, { icon: "error" });
        } finally {
            loadingEmail = false;
        }
    };

    const deleteEmail = async (email: { uid: number; folder: MailFolder }) => {
        if (!(await confirm("Delete email", "Move this email to trash?"))) return;
        try {
            const response = await fetch(
                `/api/email/${email.uid}?folder=${email.folder}`,
                { method: "DELETE" },
            );
            const result = await response.json();
            if (!response.ok) {
                const msg = result.error || "Unable to delete email";
                mailboxErrors[email.folder] = msg;
                showToast(msg, { icon: "error" });
                return;
            }
            if (selectedEmail && selectedEmail.uid === email.uid && selectedEmail.folder === email.folder) {
                selectedEmail = null;
                emailDialogOpen = false;
            }
            showToast("Email moved to trash", { icon: "delete" });
            await loadMailbox(email.folder);
        } catch (error) {
            const msg = getErrorMessage(error, "Unable to delete email");
            mailboxErrors[email.folder] = msg;
            showToast(msg, { icon: "error" });
        }
    };

    const loadReviews = async () => {
        loadingReviews = true;
        reviewError = "";
        try {
            const response = await fetch(`/api/email/reviews?includeHistory=${includeReviewHistory}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load review requests");
            requests = result.requests;
        } catch (error) {
            reviewError = getErrorMessage(error, "Unable to load review requests");
            requests = [];
        } finally {
            loadingReviews = false;
        }
    };

    const loadMyRequests = async () => {
        loadingMyRequests = true;
        myRequestsError = "";
        try {
            const response = await fetch("/api/email/reviews?scope=mine");
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load your requests");
            myRequests = result.requests;
        } catch (error) {
            myRequestsError = getErrorMessage(error, "Unable to load your requests");
            myRequests = [];
        } finally {
            loadingMyRequests = false;
        }
    };

    const resetCompose = () => {
        editingDraftId = null;
        to = "";
        subject = "";
        body = "";
        composeError = "";
    };

    const loadDraftIntoCompose = (draft: EmailRequestItem) => {
        editingDraftId = draft.id;
        to = draft.to;
        subject = draft.subject;
        body = draft.body;
        submissionModeOverride = "request";
        composeError = "";
        composeSuccess = "Loaded draft for editing.";
        showToast("Draft loaded in Compose tab", { icon: "edit" });
    };

    const submitEmail = async (modeOverride?: "draft" | "request" | "send") => {
        sending = true;
        composeError = "";
        composeSuccess = "";
        const targetAction = modeOverride ?? submissionMode;
        try {
            let response: Response;
            if (editingDraftId && (targetAction === "draft" || targetAction === "request")) {
                response = await fetch("/api/email/reviews", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        id: editingDraftId,
                        action: targetAction === "draft" ? "update_draft" : "submit_draft",
                        to,
                        subject,
                        body,
                    }),
                });
            } else {
                response = await fetch("/api/email", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        action: targetAction,
                        to,
                        subject,
                        body,
                    }),
                });
            }
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to submit email");

            const msg = targetAction === "draft"
                ? "Draft saved."
                : targetAction === "request"
                    ? "Email request sent for review."
                    : "Email sent.";
            composeSuccess = msg;
            showToast(msg, { icon: "check" });
            if (targetAction !== "draft") {
                resetCompose();
            } else if (result.id) {
                editingDraftId = result.id;
            }
            if (data.canRequest) await loadMyRequests();
            if (data.canSend && targetAction === "request") await loadReviews();
            if (data.canSend && targetAction === "send" && (data.canRead || data.canDelete)) {
                await loadMailbox("sent");
            }
        } catch (error) {
            composeError = getErrorMessage(error, "Unable to submit email");
        } finally {
            sending = false;
        }
    };

    const withdrawMyRequest = async (req: EmailRequestItem) => {
        if (!(await confirm("Withdraw email", "Are you sure you want to withdraw this draft or request?"))) return;
        try {
            const response = await fetch("/api/email/reviews", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: req.id, action: "withdraw" }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to withdraw request");
            if (editingDraftId === req.id) resetCompose();
            showToast("Request withdrawn", { icon: "check" });
            await loadMyRequests();
            if (data.canSend) await loadReviews();
        } catch (error) {
            myRequestsError = getErrorMessage(error, "Unable to withdraw request");
        }
    };

    const processRequest = async (
        id: string,
        action: "send" | "retry" | "confirm_sent" | "decline",
    ) => {
        reviewError = "";
        let declineReason: string | undefined;
        if (action === "decline") {
            const reason = await prompt("Decline request", "Optional reason for declining this email:", {
                promptValue: "Reason",
            });
            if (reason === null) return;
            declineReason = reason;
        }
        try {
            const response = await fetch("/api/email/reviews", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id, action, ...(declineReason ? { declineReason } : {}) }),
            });
            const result = await response.json();
            if (!response.ok) {
                reviewError = result.error || "Unable to process request";
                showToast(reviewError, { icon: "error" });
                // Always refresh reviews so status transitions like "uncertain" show immediately
                await loadReviews();
                return;
            }
            showToast(
                action === "decline"
                    ? "Request declined"
                    : action === "confirm_sent"
                        ? "Marked as sent"
                        : "Email sent",
                { icon: "check" },
            );
            await loadReviews();
            if ((action === "send" || action === "retry") && (data.canRead || data.canDelete)) {
                await loadMailbox("sent");
            }
            if (data.canRequest) await loadMyRequests();
        } catch (error) {
            reviewError = getErrorMessage(error, "Unable to process request");
            await loadReviews();
        }
    };

    const loadPermissionUsers = async () => {
        loadingPermissions = true;
        permissionsError = "";
        try {
            const response = await fetch("/api/email/permissions");
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load email permissions");
            permissionUsers = result.users;
        } catch (error) {
            permissionsError = getErrorMessage(error, "Unable to load email permissions");
        } finally {
            loadingPermissions = false;
        }
    };

    const savePermissions = async (user: PermissionUser) => {
        savedUserId = "";
        permissionsError = "";
        try {
            const response = await fetch("/api/email/permissions", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: user.id, emailPermissions: user.emailPermissions }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to update email permissions");
            savedUserId = user.id;
            showToast(`Saved permissions for ${formatFullName(user.firstName, user.lastName)}`, { icon: "check" });
        } catch (error) {
            permissionsError = getErrorMessage(error, "Unable to update email permissions");
            showToast(permissionsError, { icon: "error" });
        }
    };

    const sidebarItems = $derived(
        [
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
                shelf: [
                    { name: "Refresh", action: loadReviews },
                    {
                        name: includeReviewHistory ? "Hide History" : "Show History",
                        action: async () => {
                            includeReviewHistory = !includeReviewHistory;
                            await loadReviews();
                        },
                    },
                ],
            },
            data.canRequest && {
                tabName: "My Drafts",
                tabIcon: "drafts",
                title: "My Drafts & Requests",
                description: "Edit drafts, submit them for review, or check the status of your requests.",
                content: myRequestsContent,
                shelf: [{ name: "Refresh", action: loadMyRequests }],
            },
            (data.canSend || data.canRequest) && {
                tabName: "Compose",
                tabIcon: "edit",
                title: "Compose Email",
                description: "Send from the shared mailbox or save a draft / request review.",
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
        ].filter(Boolean) as ComponentProps<typeof SidebarContent>["items"],
    );

    onMount(() => {
        if (data.canRead || data.canDelete) {
            loadMailbox("inbox");
            loadMailbox("sent");
        }
        if (data.canSend) loadReviews();
        if (data.canRequest) loadMyRequests();
        if (data.canManage) loadPermissionUsers();
    });
</script>

{#snippet mailboxContent(folder: MailFolder, mailboxEmails: MailSummary[])}
    <div class="space-y-3 pb-6">
        {#if mailboxErrors[folder]}
            <div class="bg-red-900/50 p-3 text-red-200">{mailboxErrors[folder]}</div>
        {/if}
        {#if mailboxLoading[folder]}
            <div class="flex items-center justify-center gap-2 p-6 text-neutral-300">
                <Spinner size={24} />
                <span>Loading email…</span>
            </div>
        {:else if mailboxEmails.length === 0}
            <div class="p-4 text-center text-neutral-300">No emails in this mailbox.</div>
        {:else}
            <div class="space-y-2">
                {#each mailboxEmails as email (`${folder}-${email.uid}`)}
                    <div class="bg-gray-800 p-3 shadow-md flex items-start justify-between gap-3">
                        <div class="min-w-0 flex-1">
                            {#if data.canRead}
                                <Button
                                    transparent
                                    class="w-full !justify-start !text-left !px-2 !py-1 !normal-case !font-normal"
                                    onclick={() => openEmail(email)}
                                >
                                    <div class="w-full min-w-0 text-left">
                                        <div class="flex items-center justify-between gap-3">
                                            <span class="truncate font-bold flex items-center gap-2">
                                                {#if email.unread}
                                                    <span class="inline-block w-2 h-2 bg-green-400 shrink-0" title="Unread"></span>
                                                {/if}
                                                {email.subject}
                                            </span>
                                            <span class="shrink-0 text-xs text-neutral-300">
                                                {new Date(email.date).toLocaleString()}
                                            </span>
                                        </div>
                                        <div class="text-sm text-neutral-300 truncate">
                                            {folder === "inbox" ? "From" : "To"}: {formatAddresses(
                                                folder === "inbox" ? email.from : email.to,
                                            )}
                                        </div>
                                    </div>
                                </Button>
                            {:else}
                                <div class="px-2 py-1">
                                    <div class="flex items-center justify-between gap-3">
                                        <span class="truncate font-bold flex items-center gap-2">
                                            {#if email.unread}
                                                <span class="inline-block w-2 h-2 bg-green-400 shrink-0" title="Unread"></span>
                                            {/if}
                                            {email.subject}
                                        </span>
                                        <span class="shrink-0 text-xs text-neutral-300">
                                            {new Date(email.date).toLocaleString()}
                                        </span>
                                    </div>
                                    <div class="text-sm text-neutral-300 truncate">
                                        {folder === "inbox" ? "From" : "To"}: {formatAddresses(
                                            folder === "inbox" ? email.from : email.to,
                                        )}
                                    </div>
                                </div>
                            {/if}
                        </div>
                        {#if data.canDelete}
                            <IconButton
                                transparent
                                title="Delete email"
                                class="text-red-300 hover:bg-red-900/40 shrink-0"
                                onclick={() => deleteEmail(email)}
                            >
                                delete
                            </IconButton>
                        {/if}
                    </div>
                {/each}
            </div>
        {/if}
        {#if loadingEmail}
            <div class="flex items-center justify-center gap-2 p-2 text-neutral-300">
                <Spinner size={20} />
                <span>Opening message…</span>
            </div>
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
            <div class="flex items-center justify-center gap-2 p-6 text-neutral-300">
                <Spinner size={24} />
                <span>Loading requests…</span>
            </div>
        {:else if requests.length === 0}
            <div class="p-4 text-center text-neutral-300">There are no email requests to review.</div>
        {:else}
            {#each requests as request (request.id)}
                <article class="bg-gray-800 p-4 shadow-md">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <h2 class="break-words text-lg font-bold flex items-center gap-2">
                            {request.subject}
                            <span class="px-2 py-0.5 text-xs uppercase font-bold {statusBadgeClass(request.status)}">
                                {request.status}
                            </span>
                        </h2>
                        <span class="text-xs text-neutral-300">{new Date(request.requestedAt).toLocaleString()}</span>
                    </div>
                    <div class="mt-1 text-sm text-neutral-300">
                        Requested by {formatFullName(request.requester, request.requesterLastName)}
                    </div>
                    <div class="text-sm text-neutral-300">To: {request.to}</div>
                    {#if request.declineReason}
                        <div class="mt-1 text-sm text-red-300">Reason: {request.declineReason}</div>
                    {/if}
                    <pre class="my-3 whitespace-pre-wrap break-words bg-gray-900 p-3 font-sans text-sm">{request.body}</pre>
                    {#if request.status === "uncertain"}
                        <div class="mb-3 bg-orange-900/50 p-3 text-orange-200 text-sm">
                            Delivery is unconfirmed. Check the Sent mailbox before retrying; the message may already have been delivered.
                        </div>
                        <div class="flex flex-wrap gap-2">
                            <Button
                                onclick={async () => {
                                    if (await confirm("Retry email", "Only retry after checking the Sent mailbox. This may send a duplicate.")) {
                                        await processRequest(request.id, "retry");
                                    }
                                }}
                            >Retry after checking</Button>
                            <Button transparent onclick={() => processRequest(request.id, "confirm_sent")}>
                                Mark as sent
                            </Button>
                            <Button transparent class="text-red-300" onclick={() => processRequest(request.id, "decline")}>
                                Decline
                            </Button>
                        </div>
                    {:else if request.status === "pending"}
                        <div class="flex flex-wrap gap-2">
                            <Button onclick={() => processRequest(request.id, "send")}>Send</Button>
                            <Button transparent class="text-red-300" onclick={() => processRequest(request.id, "decline")}>
                                Decline
                            </Button>
                        </div>
                    {/if}
                </article>
            {/each}
        {/if}
    </div>
{/snippet}

{#snippet myRequestsContent()}
    <div class="space-y-3 pb-6">
        {#if myRequestsError}
            <div class="bg-red-900/50 p-3 text-red-200">{myRequestsError}</div>
        {/if}
        {#if loadingMyRequests}
            <div class="flex items-center justify-center gap-2 p-6 text-neutral-300">
                <Spinner size={24} />
                <span>Loading drafts &amp; requests…</span>
            </div>
        {:else if myRequests.length === 0}
            <div class="p-4 text-center text-neutral-300">You have no drafts or sent requests yet.</div>
        {:else}
            {#each myRequests as item (item.id)}
                <article class="bg-gray-800 p-4 shadow-md">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <h2 class="break-words text-lg font-bold flex items-center gap-2">
                            {item.subject || "(untitled draft)"}
                            <span class="px-2 py-0.5 text-xs uppercase font-bold {statusBadgeClass(item.status)}">
                                {item.status}
                            </span>
                        </h2>
                        <span class="text-xs text-neutral-300">{new Date(item.requestedAt).toLocaleString()}</span>
                    </div>
                    <div class="text-sm text-neutral-300">To: {item.to || "(no recipient)"}</div>
                    {#if item.declineReason}
                        <div class="mt-1 text-sm text-red-300">Reason: {item.declineReason}</div>
                    {/if}
                    <pre class="my-3 whitespace-pre-wrap break-words bg-gray-900 p-3 font-sans text-sm">{item.body}</pre>
                    <div class="flex flex-wrap gap-2">
                        {#if item.status === "draft"}
                            <Button onclick={() => loadDraftIntoCompose(item)}>Edit in Compose</Button>
                        {/if}
                        {#if item.status === "draft" || item.status === "pending"}
                            <Button transparent class="text-red-300" onclick={() => withdrawMyRequest(item)}>
                                Withdraw
                            </Button>
                        {/if}
                    </div>
                </article>
            {/each}
        {/if}
    </div>
{/snippet}

{#snippet composeContent()}
    <form
        class="space-y-4 pb-6"
        onsubmit={(event) => {
            event.preventDefault();
            submitEmail();
        }}
    >
        {#if editingDraftId}
            <div class="flex items-center justify-between bg-gray-800 p-3 text-sm shadow-md">
                <span>Editing saved draft.</span>
                <Button transparent onclick={resetCompose}>Cancel edit</Button>
            </div>
        {/if}
        {#if data.canSend && data.canRequest}
            <Input
                type="dropdown"
                name="Send method"
                id="email-send-mode"
                elements={["Send now", "Request review"]}
                value={submissionMode === "send" ? 0 : 1}
                onchange={(event: Event) => {
                    const target = event.currentTarget as HTMLSelectElement;
                    submissionModeOverride = target.value === "1" ? "request" : "send";
                }}
            />
        {/if}
        <Input
            id="email-to"
            name="To"
            bind:value={to}
            required
            maxlength={2000}
            placeholder="recipient@example.com"
        />
        <Input
            id="email-subject"
            name="Subject"
            bind:value={subject}
            required
            maxlength={255}
        />
        <div class="relative py-2 -my-2 w-full">
            <label class="block text-xs text-gray-400 mb-1 px-1" for="email-body">
                Message <span class="text-red-300">*</span>
            </label>
            <textarea
                id="email-body"
                bind:value={body}
                required
                maxlength="50000"
                rows="10"
                class="w-full px-3 py-2 bg-gray-100 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded text-base focus:outline-none focus:ring-2 focus:ring-green-500 transition-all"
            ></textarea>
        </div>
        {#if composeError}
            <div class="bg-red-900/50 p-3 text-red-200">{composeError}</div>
        {/if}
        {#if composeSuccess}
            <div class="bg-green-900/50 p-3 text-green-200">{composeSuccess}</div>
        {/if}
        <div class="flex flex-wrap gap-2">
            <Button type="submit" disabled={sending}>
                {submissionMode === "request" ? "Request review" : "Send email"}
            </Button>
            {#if data.canRequest}
                <Button transparent disabled={sending} onclick={() => submitEmail("draft")}>
                    {editingDraftId ? "Update draft" : "Save draft"}
                </Button>
            {/if}
        </div>
    </form>
{/snippet}

{#snippet permissionsContent()}
    <div class="space-y-3 pb-6">
        {#if permissionsError}
            <div class="bg-red-900/50 p-3 text-red-200">{permissionsError}</div>
        {/if}
        {#if loadingPermissions}
            <div class="flex items-center justify-center gap-2 p-6 text-neutral-300">
                <Spinner size={24} />
                <span>Loading users…</span>
            </div>
        {:else if permissionUsers.length === 0}
            <div class="p-4 text-center text-neutral-300">No non-administrator users found.</div>
        {:else}
            {#each permissionUsers as user (user.id)}
                <article class="bg-gray-800 p-4 shadow-md">
                    <div class="mb-3">
                        <div class="font-bold">{formatFullName(user.firstName, user.lastName)}</div>
                        <div class="text-sm text-neutral-300">{user.email}</div>
                    </div>
                    <div class="grid grid-cols-2 gap-3">
                        {#each permissionOptions as permission (permission.key)}
                            <label class="flex items-center gap-2 cursor-pointer" for={`perm-${user.id}-${permission.key}`}>
                                <Input
                                    type="checkbox"
                                    id={`perm-${user.id}-${permission.key}`}
                                    class="w-min"
                                    bind:value={user.emailPermissions[permission.key]}
                                />
                                <span>{permission.label}</span>
                            </label>
                        {/each}
                    </div>
                    <div class="mt-4 flex items-center gap-3">
                        <Button onclick={() => savePermissions(user)}>Save permissions</Button>
                        {#if savedUserId === user.id}
                            <span class="text-sm text-green-300">Saved</span>
                        {/if}
                    </div>
                </article>
            {/each}
        {/if}
    </div>
{/snippet}

<SidebarContent
    items={sidebarItems}
    banner={"/banner1.jpg"}
    initial={0}
/>

<Dialog
    bind:open={emailDialogOpen}
    title={selectedEmail?.subject ?? "Email"}
    actions={[
        ...(data.canDelete && selectedEmail
            ? [{
                  name: "Delete",
                  action: () => selectedEmail && deleteEmail(selectedEmail),
                  primary: false,
                  close: false,
              }]
            : []),
        { name: "Close", action: () => {}, primary: true, close: true },
    ]}
>
    {#if selectedEmail}
        <div class="space-y-1 text-sm text-neutral-300">
            <div>From: {formatAddresses(selectedEmail.from)}</div>
            <div>To: {formatAddresses(selectedEmail.to)}</div>
            <div>{new Date(selectedEmail.date).toLocaleString()}</div>
        </div>
        <pre class="mt-4 whitespace-pre-wrap break-words bg-gray-900 p-3 font-sans text-sm">{selectedEmail.text || "No plain-text message body."}</pre>
    {/if}
</Dialog>

<Toast />
