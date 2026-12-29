<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import SidebarContent from "$lib/substructure/SidebarContent.svelte";
    import Button from "$lib/components/Button.svelte";
    import Input from "$lib/components/Input.svelte";
    import { alert, confirm } from "$lib/components/Dialog.svelte";
    import Toast, { showToast } from "$lib/components/Toast.svelte";
    import {
        defaultPermissions,
        featureKeys,
        permissionDefaultKey,
        type FeatureSettings,
        type FeatureKey,
    } from "$lib/configuration";
    import { Permission, Role, type User } from "$lib/types/types";
    import { titleize } from "$lib/functions/code";

    let { data } = $props();
    const featureNames: Record<FeatureKey, string> = {
        chats: "Chats and message history",
        messageReactions: "Message reactions",
        messageAttachments: "Message attachments",
        calendar: "Meetings and calendar",
        userDirectory: "User directory and roster",
        registration: "New account registration",
    };
    const permissionNames = $derived(data.permissions.map((permission: Permission) => ({
        permission,
        name: Permission[permission].replaceAll("_", " "),
    })));

    const escapeHtml = (value: string) =>
        value
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");

    let features = $state<FeatureSettings>({
        chats: true,
        messageReactions: true,
        messageAttachments: true,
        calendar: true,
        userDirectory: true,
        registration: true,
    });
    let featuresDirty = $state(false);
    let selectedSubteamIndex = $state<number | string>(0);
    let selectedRoleIndex = $state<number | string>(0);
    let applyToExisting = $state(false);
    let saving = $state(false);
    let userIndex = $state<number | string>(0);
    let selectedUserRoleIndex = $state<number | string>(0);
    let useDefault = $state(false);
    let userPermissionChecks = $state<Record<number, boolean>>({});
    let defaultPermissionChecks = $state<Record<number, boolean>>({});
    let lastDefaultKey = $state("");
    let lastUserId = $state("");

    $effect(() => {
        if (!featuresDirty) {
            features = { ...data.configuration.features };
        }
    });

    const getCurrentSubteam = () => {
        if (selectedSubteamIndex === "" || selectedSubteamIndex === null || selectedSubteamIndex === undefined) return "";
        return data.subteams[Number(selectedSubteamIndex)]?.name ?? "";
    };
    const getCurrentRole = (): Role | null => {
        if (selectedRoleIndex === "" || selectedRoleIndex === null || selectedRoleIndex === undefined) return null;
        const value = data.roles[Number(selectedRoleIndex)];
        return typeof value === "number" ? value : null;
    };
    const currentUser = $derived(
        userIndex === "" || userIndex === null || userIndex === undefined
            ? undefined
            : (data.users[Number(userIndex)] as User | undefined),
    );
    const getSelectedUserRole = (): Role | null => {
        if (selectedUserRoleIndex === "" || selectedUserRoleIndex === null || selectedUserRoleIndex === undefined) return null;
        const value = data.roles[Number(selectedUserRoleIndex)];
        return typeof value === "number" ? value : null;
    };

    const affectedUsers = $derived.by(() => {
        const subteam = getCurrentSubteam();
        const role = getCurrentRole();
        if (!subteam || role === null) return [];
        return data.users.filter((user: User) =>
            user.subteam === subteam &&
            user.role === role &&
            !user.permissionsOverride,
        );
    });

    const syncDefaultChecks = (subteam: string, role: Role | null) => {
        const allowed = new Set(
            subteam && role !== null
                ? (data.configuration.permissionDefaults[permissionDefaultKey(subteam, role)] ?? defaultPermissions)
                : defaultPermissions,
        );
        defaultPermissionChecks = Object.fromEntries(data.permissions.map((p: Permission) => [p, allowed.has(p)]));
    };

    $effect(() => {
        const subteam = getCurrentSubteam();
        const role = getCurrentRole();
        const key = `${subteam}:${role ?? ""}`;
        if (key !== lastDefaultKey) {
            lastDefaultKey = key;
            syncDefaultChecks(subteam, role);
        }
    });

    $effect(() => {
        if (!currentUser || currentUser.id === lastUserId) return;
        lastUserId = currentUser.id;
        const idx = data.roles.indexOf(currentUser.role);
        selectedUserRoleIndex = idx >= 0 ? idx : 0;
        useDefault = !currentUser.permissionsOverride;
        const allowed = new Set(currentUser.permissions);
        userPermissionChecks = Object.fromEntries(data.permissions.map((p: Permission) => [p, allowed.has(p)]));
    });

    const selectedPermissions = (checks: Record<number, boolean>) =>
        data.permissions.filter((permission: Permission) => checks[permission]);

    const saveFeatures = async () => {
        saving = true;
        try {
            const response = await fetch("/api/admin/configuration", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "saveFeatures", features }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error ?? "Could not save feature settings.");
            featuresDirty = false;
            features = { ...result.configuration.features };
            await invalidateAll();
            showToast("Feature settings saved", { icon: "check" });
        } catch (e) {
            await alert("Could not save configuration", e instanceof Error ? e.message : "Please try again.");
        } finally {
            saving = false;
        }
    };

    const saveDefault = async () => {
        const subteam = getCurrentSubteam();
        const role = getCurrentRole();
        if (!subteam || role === null) {
            await alert("Select subteam and role", "Please choose both a valid subteam and role.");
            return;
        }
        const permissions = selectedPermissions(defaultPermissionChecks);
        if (applyToExisting) {
            const listHtml = affectedUsers.length
                ? `<ul class="list-disc pl-6 mt-2 font-normal text-sm">${affectedUsers.map((user: User) => `<li>${escapeHtml(titleize(`${user.firstName} ${user.lastName}`))} (${escapeHtml(user.username)})</li>`).join("")}</ul>`
                : `<p class="mt-2 font-normal text-sm">No users will be changed.</p>`;
            const approved = await confirm(
                "Change existing users?",
                `This will replace permissions for ${affectedUsers.length} user(s) without a personal override:${listHtml}`,
            );
            if (!approved) return;
        }

        saving = true;
        try {
            const response = await fetch("/api/admin/configuration", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "saveDefault",
                    subteam,
                    role,
                    permissions,
                    applyToExisting,
                    affectedUserIds: affectedUsers.map((user: User) => user.id),
                }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error ?? "Could not save permission defaults.");
            await invalidateAll();
            syncDefaultChecks(subteam, role);
            showToast(
                applyToExisting
                    ? `Defaults saved. Updated ${result.affectedCount} existing user(s).`
                    : "Defaults saved for new signups.",
                { icon: "check" },
            );
        } catch (e) {
            await alert("Could not save defaults", e instanceof Error ? e.message : "Please try again.");
        } finally {
            saving = false;
        }
    };

    const saveUser = async () => {
        if (!currentUser) return;
        const role = getSelectedUserRole();
        if (role === null) {
            await alert("Select a role", "Please choose a valid role for this user.");
            return;
        }
        saving = true;
        try {
            const response = await fetch("/api/admin/configuration", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "saveUser",
                    userId: currentUser.id,
                    role,
                    useDefault,
                    permissions: selectedPermissions(userPermissionChecks),
                }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error ?? "Could not save user permissions.");
            await invalidateAll();
            showToast(`Updated permissions for ${titleize(`${currentUser.firstName} ${currentUser.lastName}`)}`, { icon: "check" });
        } catch (e) {
            await alert("Could not save user permissions", e instanceof Error ? e.message : "Please try again.");
        } finally {
            saving = false;
        }
    };
</script>

<svelte:head>
    <title>Team configuration</title>
</svelte:head>

{#snippet featuresTab()}
    <div class="space-y-4 pb-8">
        <p class="text-sm text-gray-300">Disabled features are unavailable in navigation and their server routes reject direct requests.</p>
        <div class="space-y-2 bg-gray-800 p-4 shadow-md">
            {#each featureKeys as key (key)}
                <label class="flex items-center gap-3 cursor-pointer py-1" for={`feature-${key}`}>
                    <Input
                        type="checkbox"
                        id={`feature-${key}`}
                        class="w-min"
                        bind:value={features[key]}
                        action={() => featuresDirty = true}
                    />
                    <span>{featureNames[key]}</span>
                </label>
            {/each}
        </div>
        <Button disabled={saving} onclick={saveFeatures}>Save feature settings</Button>
    </div>
{/snippet}

{#snippet defaultsTab()}
    <div class="space-y-4 pb-8">
        <p class="text-sm text-gray-300">Defaults are applied to new signups. Existing users are changed only when you explicitly review and confirm the list below.</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
                type="dropdown"
                id="default-subteam"
                name="Subteam"
                elements={data.subteams.map((team: { name: string }) => team.name)}
                bind:value={selectedSubteamIndex}
            />
            <Input
                type="dropdown"
                id="default-role"
                name="Role"
                elements={data.roles.map((role: Role) => Role[role])}
                bind:value={selectedRoleIndex}
            />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-gray-800 p-4 shadow-md">
            {#each permissionNames as item (item.permission)}
                <label class="flex items-center gap-2 cursor-pointer py-0.5 text-sm" for={`default-perm-${item.permission}`}>
                    <Input
                        type="checkbox"
                        id={`default-perm-${item.permission}`}
                        class="w-min"
                        bind:value={defaultPermissionChecks[item.permission]}
                    />
                    <span class="capitalize">{item.name}</span>
                </label>
            {/each}
        </div>
        <label class="flex items-center gap-3 cursor-pointer" for="apply-to-existing">
            <Input type="checkbox" id="apply-to-existing" class="w-min" bind:value={applyToExisting} />
            <span>Also update existing users without a personal override</span>
        </label>
        {#if applyToExisting}
            <div class="border border-gray-500 bg-gray-800 p-3">
                <div class="font-bold mb-2">Users who will be changed ({affectedUsers.length})</div>
                {#if affectedUsers.length}
                    <ul class="list-disc pl-6 text-sm space-y-0.5">
                        {#each affectedUsers as user (user.id)}
                            <li>{titleize(`${user.firstName} ${user.lastName}`)} ({user.username})</li>
                        {/each}
                    </ul>
                {:else}
                    <p class="text-sm text-gray-300">No users currently match this subteam and role without a personal override.</p>
                {/if}
            </div>
        {/if}
        <Button disabled={saving || !getCurrentSubteam() || getCurrentRole() === null} onclick={saveDefault}>
            Save role defaults
        </Button>
    </div>
{/snippet}

{#snippet usersTab()}
    <div class="space-y-4 pb-8">
        {#if data.users.length}
            <Input
                type="dropdown"
                id="config-user-select"
                name="User"
                elements={data.users.map((user: User) => `${titleize(`${user.firstName} ${user.lastName}`)} (${user.username})`)}
                bind:value={userIndex}
            />
            {#if currentUser}
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                    <p class="text-sm text-gray-300">
                        {currentUser.subteam} · {useDefault ? "No personal permission override" : "Personal permission override"}
                    </p>
                    <Input
                        type="dropdown"
                        id="user-role-select"
                        name="Role"
                        elements={data.roles.map((role: Role) => Role[role])}
                        bind:value={selectedUserRoleIndex}
                    />
                </div>
                {#if getSelectedUserRole() === Role.administrator}
                    <div class="border border-amber-500 bg-amber-900/40 p-3 text-sm text-amber-100">
                        Administrators automatically receive all permissions at runtime regardless of individual checkboxes.
                    </div>
                {/if}
                <label class="flex items-center gap-3 cursor-pointer" for="user-use-default">
                    <Input type="checkbox" id="user-use-default" class="w-min" bind:value={useDefault} />
                    <span>Use the role/subteam defaults</span>
                </label>
                {#if !useDefault}
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-gray-800 p-4 shadow-md">
                        {#each permissionNames as item (item.permission)}
                            <label class="flex items-center gap-2 cursor-pointer py-0.5 text-sm" for={`user-perm-${item.permission}`}>
                                <Input
                                    type="checkbox"
                                    id={`user-perm-${item.permission}`}
                                    class="w-min"
                                    bind:value={userPermissionChecks[item.permission]}
                                />
                                <span class="capitalize">{item.name}</span>
                            </label>
                        {/each}
                    </div>
                {/if}
                <Button disabled={saving || getSelectedUserRole() === null} onclick={saveUser}>
                    Save user permissions
                </Button>
            {/if}
        {:else}
            <p class="text-sm text-gray-300">No users are available.</p>
        {/if}
    </div>
{/snippet}

<SidebarContent
    items={[
        {
            tabName: "Features",
            tabIcon: "toggle_on",
            title: "Team Features",
            description: "Control which sections and capabilities are enabled across the app.",
            content: featuresTab,
        },
        {
            tabName: "Defaults",
            tabIcon: "tune",
            title: "Default Permissions",
            description: "Assign default permissions by subteam and role for new signups.",
            content: defaultsTab,
        },
        {
            tabName: "Users",
            tabIcon: "manage_accounts",
            title: "User Overrides",
            description: "Update an individual user's role and permission overrides.",
            content: usersTab,
        },
    ]}
    banner={"/banner1.jpg"}
    initial={0}
/>

<Toast />
