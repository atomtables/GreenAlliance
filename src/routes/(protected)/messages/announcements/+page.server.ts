import { error } from "@sveltejs/kit";
import { Permission } from "$lib/types/types";

export const load = async ({ locals }) => {
    if (!locals.user?.permissions.includes(Permission.exist) || !locals.user.permissions.includes(Permission.ANNOUNCEMENTS)) {
        error(404, "Not Found");
    }
    return {
        user: locals.user,
    };
};
