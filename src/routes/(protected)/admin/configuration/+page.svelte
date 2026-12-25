<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import Button from "$lib/components/Button.svelte";
    import Input from "$lib/components/Input.svelte";
    import { alert, confirm } from "$lib/components/Dialog.svelte";
    import {
        defaultPermissions,
        featureKeys,
        permissionDefaultKey,
        type FeatureSettings,
        type FeatureKey,
    } from "$lib/configuration";
    import { Permission, Role, type User } from "$lib/types/types";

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

    let features = $state<FeatureSettings>({ ...data.configuration.features });
    let selectedSubteamIndex = $state(0);
    let selectedRoleIndex = $state(Role.member);
    let applyToExisting = $state(false);
    let saving = $state(false);
    let userIndex = $state(0);
    let selectedUserRole = $state(Role.member);
    let useDefault = $state(false);
    let userPermissionChecks = $state<Record<number, boolean>>({});
    let defaultPermissionChecks = $state<Record<number, boolean>>({});

    $effect(() => {
        features = { ...data.configuration.features };
    });

    const getCurrentSubteam = () => data.subteams[Number(selectedSubteamIndex)]?.name ?? "";
    const getCurrentRole = () => Number(selectedRoleIndex);
    const getDefaultPermissions = () =>
        data.configuration.permissionDefaults[permissionDefaultKey(getCurrentSubteam(), getCurrentRole())]
        ?? defaultPermissions;
    const refreshDefaultChecks = () => {
        const allowed = new Set(getDefaultPermissions());
        defaultPermissionChecks = Object.fromEntries(data.permissions.map((p: Permission) => [p, allowed.has(p)]));
    };
    const currentUser = $derived(data.users[Number(userIndex)] as User | undefined);
    const affectedUsers = $derived(data.users.filter((user: User) =>
        user.subteam === getCurrentSubteam() &&
        user.role === getCurrentRole() &&
        !user.permissionsOverride
    ));

    $effect(() => {
        getCurrentSubteam();
        getCurrentRole();
        refreshDefaultChecks();
    });

    $effect(() => {
        if (!currentUser) return;
        selectedUserRole = currentUser.role;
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
            if (!response.ok) throw new Error((await response.json()).error ?? "Could not save feature settings.");
            await invalidateAll();
            await alert("Configuration saved", "Feature settings have been updated.");
        } catch (e) {
            await alert("Could not save configuration", e instanceof Error ? e.message : "Please try again.");
        } finally {
            saving = false;
        }
    };

    const saveDefault = async () => {
        const permissions = selectedPermissions(defaultPermissionChecks);
        const names = affectedUsers.map((user: User) => `${user.firstName} ${user.lastName} (${user.username})`);
        if (applyToExisting) {
            const approved = await confirm(
                "Change existing users?",
                `This will replace permissions for ${names.length} user(s) without a personal override:\n\n${names.length ? names.join("\n") : "No users will be changed."}\n\nContinue?`,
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
                    subteam: getCurrentSubteam(),
                    role: getCurrentRole(),
                    permissions,
                    applyToExisting,
                    affectedUserIds: affectedUsers.map((user: User) => user.id),
                }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error ?? "Could not save permission defaults.");
            await invalidateAll();
            await alert(
                "Permission defaults saved",
                applyToExisting
                    ? `Defaults saved. Permissions were updated for ${result.affectedCount} existing user(s).`
                    : "Defaults will apply to new signups only.",
            );
        } catch (e) {
            await alert("Could not save defaults", e instanceof Error ? e.message : "Please try again.");
        } finally {
            saving = false;
        }
    };

    const saveUser = async () => {
        if (!currentUser) return;
        saving = true;
        try {
            const response = await fetch("/api/admin/configuration", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "saveUser",
                    userId: currentUser.id,
                    role: Number(selectedUserRole),
                    useDefault,
                    permissions: selectedPermissions(userPermissionChecks),
                }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error ?? "Could not save user permissions.");
            await invalidateAll();
            await alert("User permissions saved", `Permissions updated for ${currentUser.firstName} ${currentUser.lastName}.`);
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

<div class="p-10 max-w-5xl m-auto space-y-8">
    <div>
        <h1 class="text-4xl font-bold mb-2">Team configuration</h1>
        <p>Control enabled features and the permissions assigned to team members.</p>
    </div>

    <section class="space-y-4">
        <h2 class="text-2xl font-bold">Features</h2>
        <p>Disabled features are unavailable in navigation and their server routes reject direct requests.</p>
        {#each featureKeys as key}
            <Input type="checkbox" name={featureNames[key]} bind:value={features[key]} />
        {/each}
        <Button disabled={saving} onclick={saveFeatures}>Save feature settings</Button>
    </section>

    <section class="space-y-4">
        <h2 class="text-2xl font-bold">Default permissions by subteam and role</h2>
        <p>Defaults are applied to new signups. Existing users are changed only when you explicitly review and confirm the list below.</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
                type="dropdown"
                name="Subteam"
                elements={data.subteams.map((team: { name: string }) => team.name)}
                bind:value={selectedSubteamIndex}
            />
            <Input
                type="dropdown"
                name="Role"
                elements={data.roles.map((role: Role) => Role[role])}
                bind:value={selectedRoleIndex}
            />
        </div>
        <div class="grid grid-cols-2 md:grid-cols-3 gap-x-4">
            {#each permissionNames as item}
                <Input type="checkbox" name={item.name} bind:value={defaultPermissionChecks[item.permission]} />
            {/each}
        </div>
        <Input type="checkbox" name="Also update existing users without a personal override" bind:value={applyToExisting} />
        {#if applyToExisting}
            <div class="border border-gray-500 p-3">
                <div class="font-bold mb-2">Users who will be changed ({affectedUsers.length})</div>
                {#if affectedUsers.length}
                    <ul class="list-disc pl-6">
                        {#each affectedUsers as user (user.id)}
                            <li>{user.firstName} {user.lastName} ({user.username})</li>
                        {/each}
                    </ul>
                {:else}
                    <p>No users currently match this subteam and role without a personal override.</p>
                {/if}
            </div>
        {/if}
        <Button disabled={saving || selectedSubteamIndex < 0} onclick={saveDefault}>Save role defaults</Button>
    </section>

    <section class="space-y-4">
        <h2 class="text-2xl font-bold">Permissions for a specific user</h2>
        {#if data.users.length}
            <Input
                type="dropdown"
                name="User"
                elements={data.users.map((user: User) => `${user.firstName} ${user.lastName} (${user.username})`)}
                bind:value={userIndex}
            />
            {#if currentUser}
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <p>{currentUser.subteam} · {useDefault ? "No personal permission override" : "Personal permission override"}</p>
                    <Input
                        type="dropdown"
                        name="Role"
                        elements={data.roles.map((role: Role) => Role[role])}
                        bind:value={selectedUserRole}
                    />
                </div>
                <Input type="checkbox" name="Use the role/subteam defaults" bind:value={useDefault} />
                {#if !useDefault}
                    <div class="grid grid-cols-2 md:grid-cols-3 gap-x-4">
                        {#each permissionNames as item}
                            <Input type="checkbox" name={item.name} bind:value={userPermissionChecks[item.permission]} />
                        {/each}
                    </div>
                {/if}
                <Button disabled={saving} onclick={saveUser}>Save user permissions</Button>
            {/if}
        {:else}
            <p>No users are available.</p>
        {/if}
    </section>
</div>
