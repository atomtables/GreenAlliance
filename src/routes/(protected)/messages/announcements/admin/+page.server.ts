import { error } from "@sveltejs/kit";
import { Permission } from "$lib/types/types";

export const load = async ({ locals, fetch }) => {
    if (!locals.user?.permissions.includes(Permission.exist)
        || !locals.user.permissions.includes(Permission.ANNOUNCEMENTS)
        || !locals.user.permissions.includes(Permission.ANNOUNCEMENTS_MODERATE)) {
        error(404, "Not Found");
    }
    const response = await fetch("/api/announcements/admin");
    if (!response.ok) error(response.status, "Unable to inspect announcements");
    return {
        user: locals.user,
        adminData: await response.json(),
    };
};
