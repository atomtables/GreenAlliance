import { error } from "@sveltejs/kit";
import { asc, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { subteams, users } from "$lib/server/db/schema";
import { cleanUserFromDatabase } from "$lib/server/auth";
import { allPermissions, normalizeTeamConfiguration } from "$lib/server/configuration";
import { Role } from "$lib/types/types";

export const load = async ({ locals }) => {
    if (locals.user?.role !== Role.administrator) error(404, "Not Found");
    const [teamSubteams, teamUsers] = await Promise.all([
        db.select().from(subteams).orderBy(asc(subteams.name)),
        db.select().from(users).orderBy(asc(users.firstName), asc(users.lastName)),
    ]);
    return {
        configuration: normalizeTeamConfiguration(locals.configuration),
        subteams: teamSubteams,
        users: teamUsers.map(cleanUserFromDatabase),
        permissions: allPermissions,
        roles: Object.values(Role).filter((value): value is Role => typeof value === "number"),
    };
};
