import type { RequestHandler } from "./$types";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "$lib/server/db";
import { users } from "$lib/server/db/schema";
import { Permission, Role } from "$lib/types/types";

const isAdministrator = (user: App.Locals["user"]) => user?.role === Role.administrator;
const emailPermissions = [
    Permission.email,
    Permission.email_send,
    Permission.email_request,
    Permission.email_delete,
];

export const GET: RequestHandler = async ({ locals }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (!isAdministrator(locals.user)) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    try {
        const records = await db.query.users.findMany({
            columns: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                role: true,
                permissions: true,
            },
            where: ne(users.role, Role.administrator),
            orderBy: [asc(users.lastName), asc(users.firstName)],
        });
        return Response.json({
            users: records.map((user) => ({
                id: user.id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                role: user.role,
                emailPermissions: {
                    read: user.permissions.includes(Permission.email),
                    send: user.permissions.includes(Permission.email_send),
                    request: user.permissions.includes(Permission.email_request),
                    delete: user.permissions.includes(Permission.email_delete),
                },
            })),
        });
    } catch (error) {
        console.error("[GET /api/email/permissions]", error);
        return Response.json({ error: "Unable to load email permissions" }, { status: 500 });
    }
};

export const PUT: RequestHandler = async ({ locals, request }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (!isAdministrator(locals.user)) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (
        !body || typeof body.userId !== "string" ||
        typeof body.emailPermissions !== "object" || body.emailPermissions === null ||
        ["read", "send", "request", "delete"].some(
            (key) => typeof body.emailPermissions[key] !== "boolean",
        )
    ) return Response.json({ error: "Invalid permission settings" }, { status: 400 });

    try {
        const user = await db.query.users.findFirst({
            columns: { id: true, role: true },
            where: eq(users.id, body.userId),
        });
        if (!user || user.role === Role.administrator) {
            return Response.json({ error: "User not found" }, { status: 404 });
        }

        const granted = emailPermissions.filter((permission) => {
            if (permission === Permission.email) return body.emailPermissions.read;
            if (permission === Permission.email_send) return body.emailPermissions.send;
            if (permission === Permission.email_request) return body.emailPermissions.request;
            return body.emailPermissions.delete;
        });
        const permissionJson = sql.join(
            emailPermissions.map((permission) => sql`${JSON.stringify(permission)}::jsonb`),
            sql`, `,
        );

        await db.update(users).set({
            permissions: sql<Permission[]>`(
                SELECT coalesce(jsonb_agg(existing_permission), '[]'::jsonb)
                FROM jsonb_array_elements(${users.permissions}) AS current_permissions(existing_permission)
                WHERE existing_permission NOT IN (${permissionJson})
            ) || ${JSON.stringify(granted)}::jsonb`,
        } as Partial<typeof users.$inferInsert>).where(and(
            eq(users.id, user.id),
            ne(users.role, Role.administrator),
        ));
        return Response.json({ success: true });
    } catch (error) {
        console.error("[PUT /api/email/permissions]", error);
        return Response.json({ error: "Unable to update email permissions" }, { status: 500 });
    }
};
