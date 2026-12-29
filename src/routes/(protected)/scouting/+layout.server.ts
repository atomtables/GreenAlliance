import { redirect } from "@sveltejs/kit";
import type { LayoutServerLoad } from "./$types";
import { Permission, Role } from "$lib/types/types";

export const load: LayoutServerLoad = ({ locals }) => {
    const user = locals.user;
    if (!user) return redirect(302, "/account/signin");
    if (!user.permissions.includes(Permission.exist)) {
        return redirect(302, "/home?nopermission=true");
    }
    const permissions = [
        Permission.scouting,
        Permission.scouting_perform,
        Permission.scouting_manage,
        Permission.scouting_moderate,
    ];
    if (user.role !== Role.administrator && !permissions.some((permission) => user.permissions.includes(permission))) {
        return redirect(302, "/home?nopermission=true");
    }
    return {
        user,
        canView: user.role === Role.administrator || user.permissions.some((permission) =>
            [Permission.scouting, Permission.scouting_perform, Permission.scouting_manage, Permission.scouting_moderate].includes(permission)),
        canPerform: user.role === Role.administrator || user.permissions.some((permission) =>
            [Permission.scouting_perform, Permission.scouting_moderate].includes(permission)),
        canManage: user.role === Role.administrator || user.permissions.some((permission) =>
            [Permission.scouting_manage, Permission.scouting_moderate].includes(permission)),
        canModerate: user.role === Role.administrator || user.permissions.includes(Permission.scouting_moderate),
    };
};
