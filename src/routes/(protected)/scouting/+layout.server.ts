import { error } from "@sveltejs/kit";
import { Permission, Role } from "$lib/types/types";

export const load = ({ locals }: any) => {
    const user = locals.user;
    if (!user) error(401, "Authentication required");
    const permissions = [
        Permission.scouting,
        Permission.scouting_perform,
        Permission.scouting_manage,
        Permission.scouting_moderate,
    ];
    if (user.role !== Role.administrator && !permissions.some((permission) => user.permissions.includes(permission))) {
        error(403, "Scouting permission required");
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
