import type { RequestHandler } from "./$types";
import { and, asc, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingForms } from "$lib/server/db/schema";
import { canModerateScouting, requireScoutingPermission, sanitizeScoutingQuestions, scoutingId } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";

export const GET: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [
        Permission.scouting, Permission.scouting_perform, Permission.scouting_manage,
    ]);
    if (denied) return denied;

    const showDeleted = url.searchParams.get("includeDeleted") === "true";
    if (showDeleted && !canModerateScouting(locals.user)) {
        return Response.json({ error: "Scouting moderation permission required" }, { status: 403 });
    }
    const conditions = showDeleted ? undefined : eq(scoutingForms.deleted, false);
    return Response.json(await db.select().from(scoutingForms).where(conditions).orderBy(asc(scoutingForms.createdAt)));
};

export const POST: RequestHandler = async ({ locals, request }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_manage]);
    if (denied) return denied;

    const body = await request.json().catch(() => null);
    const questions = body ? sanitizeScoutingQuestions(body.questions) : null;
    if (!body || typeof body.title !== "string" || !body.title.trim() || body.title.length > 120 ||
        typeof body.description !== "string" || body.description.length > 1000 || !questions) {
        return Response.json({ error: "Invalid scouting form" }, { status: 400 });
    }

    const id = crypto.randomUUID();
    const [form] = await db.insert(scoutingForms).values({
        id, title: body.title.trim(), description: body.description.trim(),
        questions, createdBy: locals.user!.id,
    } as typeof scoutingForms.$inferInsert).returning();
    return Response.json(form, { status: 201 });
};

export const PUT: RequestHandler = async ({ locals, request }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_manage]);
    if (denied) return denied;
    const body = await request.json().catch(() => null);
    const questions = body ? sanitizeScoutingQuestions(body.questions) : null;
    if (!body || !scoutingId(body.id) || typeof body.title !== "string" || !body.title.trim() ||
        body.title.length > 120 || typeof body.description !== "string" || body.description.length > 1000 ||
        !questions) {
        return Response.json({ error: "Invalid scouting form" }, { status: 400 });
    }
    const [form] = await db.update(scoutingForms).set({
        title: body.title.trim(), description: body.description.trim(),
        questions, updatedAt: new Date(),
    } as Partial<typeof scoutingForms.$inferInsert>)
        .where(and(eq(scoutingForms.id, body.id), eq(scoutingForms.deleted, false))).returning();
    if (!form) return Response.json({ error: "Form not found" }, { status: 404 });
    return Response.json(form);
};

export const DELETE: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_manage]);
    if (denied) return denied;
    const id = url.searchParams.get("id");
    if (!scoutingId(id)) return Response.json({ error: "Invalid form id" }, { status: 400 });
    const [form] = await db.update(scoutingForms).set({ deleted: true, updatedAt: new Date() } as Partial<typeof scoutingForms.$inferInsert>)
        .where(and(eq(scoutingForms.id, id), eq(scoutingForms.deleted, false))).returning({ id: scoutingForms.id });
    if (!form) return Response.json({ error: "Form not found" }, { status: 404 });
    return Response.json({ success: true });
};
