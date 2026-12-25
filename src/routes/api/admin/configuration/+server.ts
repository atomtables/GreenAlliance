import { json } from "@sveltejs/kit";
import { and, eq, inArray } from "drizzle-orm";
import type { RequestHandler } from "@sveltejs/kit";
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

export const PUT: RequestHandler = async ({ request, locals }) => {
    if (!isAdmin(locals.user)) return json({ error: "Not found" }, { status: 404 });

    let body: Record<string, unknown>;
    try {
        body = await request.json();
    } catch {
        return json({ error: "Invalid JSON body" }, { status: 400 });
    }

    if (body.action === "saveFeatures") {
        const features = body.features;
        if (!features || typeof features !== "object" ||
            !featureKeys.every((key) => typeof (features as Record<string, unknown>)[key] === "boolean")) {
            return json({ error: "Invalid feature settings" }, { status: 400 });
        }
        const configuration = await db.transaction(async (tx) => {
            const [row] = await tx.select().from(teamConfiguration)
                .where(eq(teamConfiguration.id, "team")).limit(1);
            const current = normalizeTeamConfiguration(row?.configuration ?? locals.configuration);
            current.features = features as FeatureSettings;
            await tx.insert(teamConfiguration).values({ id: "team", configuration: current } as typeof teamConfiguration.$inferSelect)
                .onConflictDoUpdate({ target: teamConfiguration.id, set: { configuration: current } as typeof teamConfiguration.$inferSelect });
            return current;
        });
        return json({ configuration });
    }

    if (body.action === "saveDefault") {
        const subteam = body.subteam;
        const role = body.role;
        const permissions = body.permissions;
        if (typeof subteam !== "string" || typeof role !== "number" ||
            !Number.isInteger(role) || role < Role.member || role > Role.administrator ||
            !validPermissions(permissions)) {
            return json({ error: "Invalid role permission defaults" }, { status: 400 });
        }
        const [existingSubteam] = await db.select().from(subteams).where(eq(subteams.name, subteam)).limit(1);
        if (!existingSubteam) return json({ error: "Unknown subteam" }, { status: 400 });

        const applyToExisting = body.applyToExisting === true;
        const requestedAffectedIds = body.affectedUserIds;
        if (applyToExisting && (!Array.isArray(requestedAffectedIds) ||
            requestedAffectedIds.some((id) => typeof id !== "string"))) {
            return json({ error: "Review the affected users before applying this change" }, { status: 400 });
        }

        const affectedUsers = applyToExisting
            ? await db.select({ id: users.id }).from(users).where(and(
                eq(users.subteam, subteam),
                eq(users.role, role),
                eq(users.permissionsOverride, false),
            ))
            : [];
        const affectedIds = affectedUsers.map(({ id }) => id).sort();
        if (applyToExisting) {
            const reviewedIds = [...requestedAffectedIds as string[]].sort();
            if (reviewedIds.length !== affectedIds.length ||
                reviewedIds.some((id, index) => id !== affectedIds[index])) {
                return json({ error: "The affected user list changed. Review the current list and try again." }, { status: 409 });
            }
        }

        await db.transaction(async (tx) => {
            const [row] = await tx.select().from(teamConfiguration)
                .where(eq(teamConfiguration.id, "team")).limit(1);
            const configuration = normalizeTeamConfiguration(row?.configuration ?? locals.configuration);
            configuration.permissionDefaults[permissionDefaultKey(subteam, role)] = permissions;
            await tx.insert(teamConfiguration).values({ id: "team", configuration } as typeof teamConfiguration.$inferSelect)
                .onConflictDoUpdate({ target: teamConfiguration.id, set: { configuration } as typeof teamConfiguration.$inferSelect });
            if (applyToExisting && affectedIds.length > 0) {
                await tx.update(users).set({ permissions } as typeof users.$inferSelect)
                    .where(and(
                        inArray(users.id, affectedIds),
                        eq(users.subteam, subteam),
                        eq(users.role, role),
                        eq(users.permissionsOverride, false),
                    ));
            }
        });

        const [savedRow] = await db.select().from(teamConfiguration)
            .where(eq(teamConfiguration.id, "team")).limit(1);
        return json({ configuration: normalizeTeamConfiguration(savedRow?.configuration), affectedCount: affectedIds.length });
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
        const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
        if (!target) return json({ error: "User not found" }, { status: 404 });
        const updatedRole = role === undefined ? target.role : Number(role);
        const permissions = useDefault
            ? permissionsForNewUser(locals.configuration, target.subteam, updatedRole)
            : body.permissions as number[];
        await db.update(users).set({
            role: updatedRole,
            permissions,
            permissionsOverride: !useDefault,
        } as typeof users.$inferSelect).where(eq(users.id, userId));
        return json({ role: updatedRole, permissions, permissionsOverride: !useDefault });
    }

    return json({ error: "Unknown configuration action" }, { status: 400 });
};
