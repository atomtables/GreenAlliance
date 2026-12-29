import { json } from "@sveltejs/kit";
import { and, eq, inArray } from "drizzle-orm";
import type { RequestHandler } from "./$types";
import { db } from "$lib/server/db";
import { teamConfiguration, users, subteams } from "$lib/server/db/schema";
import {
    allPermissions,
    featureKeys,
    normalizeTeamConfiguration,
    permissionDefaultKey,
    permissionsForNewUser,
    type FeatureSettings,
} from "$lib/server/configuration";
import { Role } from "$lib/types/types";

const isAdmin = (user: App.Locals["user"]) => user?.role === Role.administrator;
const validPermissions = (value: unknown): value is number[] =>
    Array.isArray(value) &&
    value.every((permission) => typeof permission === "number" && allPermissions.includes(permission));

const dedupePermissions = (permissions: number[]) => Array.from(new Set(permissions));

export const PUT: RequestHandler = async ({ request, locals }) => {
    if (!isAdmin(locals.user)) return json({ error: "Not found" }, { status: 404 });

    let body: Record<string, unknown>;
    try {
        body = await request.json();
    } catch {
        return json({ error: "Invalid JSON body" }, { status: 400 });
    }

    if (body.action === "saveFeatures") {
        const rawFeatures = body.features;
        if (!rawFeatures || typeof rawFeatures !== "object" ||
            !featureKeys.every((key) => typeof (rawFeatures as Record<string, unknown>)[key] === "boolean")) {
            return json({ error: "Invalid feature settings" }, { status: 400 });
        }
        // Only persist known feature keys
        const cleanFeatures = Object.fromEntries(
            featureKeys.map((key) => [key, (rawFeatures as Record<string, boolean>)[key]]),
        ) as FeatureSettings;

        const configuration = await db.transaction(async (tx) => {
            const [row] = await tx.select().from(teamConfiguration)
                .where(eq(teamConfiguration.id, "team")).limit(1);
            const current = normalizeTeamConfiguration(row?.configuration ?? locals.configuration);
            current.features = cleanFeatures;
            await tx.insert(teamConfiguration)
                .values({ id: "team", configuration: current } as typeof teamConfiguration.$inferInsert)
                .onConflictDoUpdate({
                    target: teamConfiguration.id,
                    set: { configuration: current } as Partial<typeof teamConfiguration.$inferInsert>,
                });
            return current;
        });
        return json({ configuration });
    }

    if (body.action === "saveDefault") {
        const subteam = body.subteam;
        const role = body.role;
        const rawPermissions = body.permissions;
        if (typeof subteam !== "string" || typeof role !== "number" ||
            !Number.isInteger(role) || role < Role.member || role > Role.administrator ||
            !validPermissions(rawPermissions)) {
            return json({ error: "Invalid role permission defaults" }, { status: 400 });
        }
        const permissions = dedupePermissions(rawPermissions);
        const [existingSubteam] = await db.select().from(subteams).where(eq(subteams.name, subteam)).limit(1);
        if (!existingSubteam) return json({ error: "Unknown subteam" }, { status: 400 });

        const applyToExisting = body.applyToExisting === true;
        const requestedAffectedIds = body.affectedUserIds;
        if (applyToExisting && (!Array.isArray(requestedAffectedIds) ||
            requestedAffectedIds.some((id) => typeof id !== "string"))) {
            return json({ error: "Review the affected users before applying this change" }, { status: 400 });
        }

        const result = await db.transaction(async (tx) => {
            let affectedCount = 0;
            if (applyToExisting) {
                const affectedUsers = await tx.select({ id: users.id }).from(users).where(and(
                    eq(users.subteam, subteam),
                    eq(users.role, role),
                    eq(users.permissionsOverride, false),
                ));
                const affectedIds = affectedUsers.map(({ id }) => id).sort();
                const reviewedIds = [...new Set(requestedAffectedIds as string[])].sort();
                if (reviewedIds.length !== affectedIds.length ||
                    reviewedIds.some((id, index) => id !== affectedIds[index])) {
                    return { conflict: true as const, affectedCount: 0, configuration: null };
                }
                if (affectedIds.length > 0) {
                    const updated = await tx.update(users)
                        .set({ permissions } as Partial<typeof users.$inferInsert>)
                        .where(and(
                            inArray(users.id, affectedIds),
                            eq(users.subteam, subteam),
                            eq(users.role, role),
                            eq(users.permissionsOverride, false),
                        ))
                        .returning({ id: users.id });
                    affectedCount = updated.length;
                }
            }

            const [row] = await tx.select().from(teamConfiguration)
                .where(eq(teamConfiguration.id, "team")).limit(1);
            const configuration = normalizeTeamConfiguration(row?.configuration ?? locals.configuration);
            configuration.permissionDefaults[permissionDefaultKey(subteam, role)] = permissions;
            await tx.insert(teamConfiguration)
                .values({ id: "team", configuration } as typeof teamConfiguration.$inferInsert)
                .onConflictDoUpdate({
                    target: teamConfiguration.id,
                    set: { configuration } as Partial<typeof teamConfiguration.$inferInsert>,
                });
            return { conflict: false as const, affectedCount, configuration };
        });

        if (result.conflict) {
            return json({ error: "The affected user list changed. Review the current list and try again." }, { status: 409 });
        }
        return json({ configuration: result.configuration, affectedCount: result.affectedCount });
    }

    if (body.action === "saveUser") {
        const userId = body.userId;
        const useDefault = body.useDefault === true;
        const role = body.role;
        if (typeof userId !== "string" ||
            (role !== undefined && (typeof role !== "number" || !Number.isInteger(role) || role < Role.member || role > Role.administrator)) ||
            (!useDefault && !validPermissions(body.permissions))) {
            return json({ error: "Invalid user permission settings" }, { status: 400 });
        }

        const outcome = await db.transaction(async (tx) => {
            const [target] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
            if (!target) return { error: "User not found", status: 404 as const };

            const updatedRole = role === undefined ? target.role : Number(role);
            if (target.role === Role.administrator && updatedRole !== Role.administrator) {
                if (target.id === locals.user?.id) {
                    return { error: "You cannot remove administrator access from your own account.", status: 400 as const };
                }
                const admins = await tx.select({ id: users.id }).from(users).where(eq(users.role, Role.administrator));
                if (admins.length <= 1) {
                    return { error: "At least one administrator account must remain.", status: 400 as const };
                }
            }

            const [configRow] = await tx.select().from(teamConfiguration)
                .where(eq(teamConfiguration.id, "team")).limit(1);
            const freshConfig = normalizeTeamConfiguration(configRow?.configuration ?? locals.configuration);
            const permissions = useDefault
                ? permissionsForNewUser(freshConfig, target.subteam, updatedRole)
                : dedupePermissions(body.permissions as number[]);

            await tx.update(users).set({
                role: updatedRole,
                permissions,
                permissionsOverride: !useDefault,
            } as Partial<typeof users.$inferInsert>).where(eq(users.id, userId));

            return { status: 200 as const, role: updatedRole, permissions, permissionsOverride: !useDefault };
        });

        if ("error" in outcome) return json({ error: outcome.error }, { status: outcome.status });
        return json({ role: outcome.role, permissions: outcome.permissions, permissionsOverride: outcome.permissionsOverride });
    }

    return json({ error: "Unknown configuration action" }, { status: 400 });
};
