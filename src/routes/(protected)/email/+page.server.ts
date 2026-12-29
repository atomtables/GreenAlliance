import { error } from "@sveltejs/kit";
import type { PageServerLoad } from "./$types";
import { Permission, Role } from "$lib/types/types";

export const load: PageServerLoad = ({ locals }) => {
    if (!locals.user) error(404, "Not Found");
    if (!locals.user.permissions.includes(Permission.exist)) error(404, "Not Found");

    const canRead = locals.user.permissions.includes(Permission.email);
    const canSend = locals.user.permissions.includes(Permission.email_send);
    const canRequest = locals.user.permissions.includes(Permission.email_request);
    const canDelete = locals.user.permissions.includes(Permission.email_delete);
    const canManage = locals.user.role === Role.administrator;

    if (!canRead && !canSend && !canRequest && !canDelete && !canManage) error(404, "Not Found");
    return { canRead, canSend, canRequest, canDelete, canManage };
};
