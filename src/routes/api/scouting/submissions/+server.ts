import type { RequestHandler } from "./$types";
import { and, desc, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingForms, scoutingSubmissions, users } from "$lib/server/db/schema";
import { canModerateScouting, requireScoutingPermission, scoutingId, validEventKey, validTeamNumber } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";

export const GET: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [
        Permission.scouting, Permission.scouting_perform, Permission.scouting_manage,
    ]);
    if (denied) return denied;
    const includeDeleted = url.searchParams.get("includeDeleted") === "true";
    if (includeDeleted && !canModerateScouting(locals.user)) {
        return Response.json({ error: "Scouting moderation permission required" }, { status: 403 });
    }
    const eventKey = url.searchParams.get("eventKey");
    const teamNumber = url.searchParams.get("teamNumber");
    if ((eventKey && !validEventKey(eventKey)) || (teamNumber && !validTeamNumber(teamNumber))) {
        return Response.json({ error: "Invalid event or team" }, { status: 400 });
    }
    const clauses = [
        includeDeleted ? undefined : eq(scoutingSubmissions.deleted, false),
        eventKey ? eq(scoutingSubmissions.eventKey, eventKey) : undefined,
        teamNumber ? eq(scoutingSubmissions.teamNumber, teamNumber) : undefined,
    ].filter(Boolean);
    const rows = await db.select({
        submission: scoutingSubmissions,
        authorUsername: users.username,
        authorFirstName: users.firstName,
        authorLastName: users.lastName,
    }).from(scoutingSubmissions)
        .leftJoin(users, eq(scoutingSubmissions.authorId, users.id))
        .where(clauses.length ? and(...clauses) : undefined)
        .orderBy(desc(scoutingSubmissions.createdAt));
    return Response.json(rows.map(({ submission, ...author }) => ({ ...submission, author })));
};

export const POST: RequestHandler = async ({ locals, request }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const body = await request.json().catch(() => null);
    if (!body || !scoutingId(body.id) || !scoutingId(body.formId) ||
        !validEventKey(body.eventKey) || !validTeamNumber(body.teamNumber) ||
        !body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) {
        return Response.json({ error: "Invalid scouting submission" }, { status: 400 });
    }

    const [form] = await db.select().from(scoutingForms)
        .where(and(eq(scoutingForms.id, body.formId), eq(scoutingForms.deleted, false)));
    if (!form) return Response.json({ error: "Form not found" }, { status: 404 });

    const questions = form.questions;
    const answerKeys = Object.keys(body.answers);
    if (answerKeys.some((key) => !questions.some((question) => question.id === key))) {
        return Response.json({ error: "Submission contains an unknown form field" }, { status: 400 });
    }
    const cleanAnswers: Record<string, string> = {};
    for (const question of questions) {
        const answer = body.answers[question.id];
        if (question.required && (answer === undefined || answer === "" || (typeof answer === "string" && !answer.trim()))) {
            return Response.json({ error: `${question.label} is required` }, { status: 400 });
        }
        if (answer === undefined || answer === "") continue;
        if (typeof answer !== "string" || answer.length > 10000) {
            return Response.json({ error: `Invalid response for ${question.label}` }, { status: 400 });
        }
        if (["choice", "dropdown"].includes(question.type) && !question.options?.includes(answer)) {
            return Response.json({ error: `Invalid response for ${question.label}` }, { status: 400 });
        }
        if (question.type === "image" && !/^\/api\/scouting\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(answer)) {
            return Response.json({ error: `Invalid image for ${question.label}` }, { status: 400 });
        }
        cleanAnswers[question.id] = answer;
    }

    const [existing] = await db.select({ id: scoutingSubmissions.id, authorId: scoutingSubmissions.authorId })
        .from(scoutingSubmissions)
        .where(eq(scoutingSubmissions.id, body.id));
    if (existing) {
        if (existing.authorId !== locals.user!.id) {
            return Response.json({ error: "Submission ID already exists" }, { status: 409 });
        }
        return Response.json({ success: true, id: body.id }, { status: 200 });
    }
    const [submission] = await db.insert(scoutingSubmissions).values({
        id: body.id, formId: body.formId, eventKey: body.eventKey,
        teamNumber: body.teamNumber, authorId: locals.user!.id, answers: cleanAnswers,
    } as typeof scoutingSubmissions.$inferInsert).returning({ id: scoutingSubmissions.id });
    return Response.json({ success: true, id: submission.id }, { status: 201 });
};

export const DELETE: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_moderate]);
    if (denied) return denied;
    const id = url.searchParams.get("id");
    if (!scoutingId(id)) return Response.json({ error: "Invalid submission id" }, { status: 400 });
    const [row] = await db.update(scoutingSubmissions).set({ deleted: true } as Partial<typeof scoutingSubmissions.$inferInsert>)
        .where(and(eq(scoutingSubmissions.id, id), eq(scoutingSubmissions.deleted, false)))
        .returning({ id: scoutingSubmissions.id });
    if (!row) return Response.json({ error: "Submission not found" }, { status: 404 });
    return Response.json({ success: true });
};
