import type { Chat } from "$lib/types/messages";
import { Permission, type User } from "$lib/types/types.js";

export const load = async ({ locals, fetch, depends }) => {
    depends("messages:chats");

    const messagesData = fetch('/api/messages').then((res) => res.ok ? res.json() : { chats: [], allowedUsers: [], users: {} });

    const hasUserListPerm = locals.user?.permissions?.includes(Permission.users) ?? false;
    const canFetchUserList = hasUserListPerm && locals.configuration.features.userDirectory;

    return {
        features: locals.configuration.features,
        chats: messagesData.then((data) => (data.chats ?? []) as Chat[]),
        // If the user has the "users" permission and userDirectory is enabled, fetch the full user list.
        // Otherwise, merge allowedUsers (who they can message) with chat participant users
        // (for name resolution in existing chats) from the messages endpoint.
        users: canFetchUserList
            ? fetch('/api/users/list').then(async (res) => res.ok ? (await res.json()).users as User[] : [])
            : messagesData.then((data) => {
                const allowed = (data.allowedUsers || []) as User[];
                const involved = Object.values(data.users || {}) as User[];
                const map = new Map<string, User>();
                for (const u of allowed) map.set(u.id, u);
                for (const u of involved) map.set(u.id, u);
                return Array.from(map.values());
            }),
        // The list of users this user is allowed to create new chats with,
        // always sourced from the messages endpoint (permission-filtered).
        allowedUsers: messagesData.then((data) => (data.allowedUsers || []) as User[]),
    };
}