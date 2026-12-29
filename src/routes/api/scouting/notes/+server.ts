import type { RequestHandler } from "./$types";
import { and, asc, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingNotes, users } from "$lib/server/db/schema";
import { canModerateScouting, requireScoutingPermission, scoutingId, validEventKey, validMatchKey, validTeamNumber } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";

export const GET: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [
        Permission.scouting, Permission.scouting_perform, Permission.scouting_manage,
    ]);
    if (denied) return denied;
    const eventKey = url.searchParams.get("eventKey");
    const matchKey = url.searchParams.get("matchKey");
    const teamNumber = url.searchParams.get("teamNumber");
    if ((eventKey && !validEventKey(eventKey)) ||
        (teamNumber && !validTeamNumber(teamNumber)) ||
        (matchKey && !validMatchKey(matchKey))) {
        return Response.json({ error: "Invalid event, match, or team" }, { status: 400 });
    }
    const clauses = [
        eq(scoutingNotes.deleted, false),
        eventKey ? eq(scoutingNotes.eventKey, eventKey) : undefined,
        matchKey ? eq(scoutingNotes.matchKey, matchKey) : undefined,
        teamNumber ? eq(scoutingNotes.teamNumber, teamNumber) : undefined,
    ].filter(Boolean);
    const rows = await db.select({
        note: scoutingNotes,
        authorUsername: users.username,
        authorFirstName: users.firstName,
        authorLastName: users.lastName,
    }).from(scoutingNotes).leftJoin(users, eq(scoutingNotes.authorId, users.id))
        .where(and(...clauses))
        .orderBy(asc(scoutingNotes.createdAt));
    return Response.json(rows.map(({ note, ...author }) => ({ ...note, author })));
};

export const POST: RequestHandler = async ({ locals, request }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const body = await request.json().catch(() => null);
    if (!body || !scoutingId(body.id) || !validEventKey(body.eventKey) ||
        !validMatchKey(body.matchKey) || !body.matchKey.startsWith(`${body.eventKey}_`) ||
        !validTeamNumber(body.teamNumber) || typeof body.content !== "string" ||
        !body.content.trim() || body.content.length > 5000) {
        return Response.json({ error: "Invalid match note" }, { status: 400 });
    }
    const [existing] = await db.select({ id: scoutingNotes.id, authorId: scoutingNotes.authorId })
        .from(scoutingNotes)
        .where(eq(scoutingNotes.id, body.id));
    if (existing) {
        if (existing.authorId !== locals.user!.id) {
            return Response.json({ error: "Note ID already exists" }, { status: 409 });
        }
        return Response.json({ success: true, id: body.id });
    }
    const [note] = await db.insert(scoutingNotes).values({
        id: body.id, eventKey: body.eventKey, matchKey: body.matchKey,
        teamNumber: body.teamNumber, authorId: locals.user!.id, content: body.content.trim(),
    } as typeof scoutingNotes.$inferInsert).returning({ id: scoutingNotes.id });
    return Response.json({ success: true, id: note.id }, { status: 201 });
};

export const DELETE: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const id = url.searchParams.get("id");
    if (!scoutingId(id)) return Response.json({ error: "Invalid note id" }, { status: 400 });
    const moderate = canModerateScouting(locals.user);
    const [note] = await db.select({ authorId: scoutingNotes.authorId }).from(scoutingNotes)
        .where(and(eq(scoutingNotes.id, id), eq(scoutingNotes.deleted, false)));
    if (!note) return Response.json({ error: "Note not found" }, { status: 404 });
    if (!moderate && note.authorId !== locals.user!.id) {
        return Response.json({ error: "You can only delete your own notes" }, { status: 403 });
    }
    await db.update(scoutingNotes).set({ deleted: true } as Partial<typeof scoutingNotes.$inferInsert>)
        .where(and(eq(scoutingNotes.id, id), eq(scoutingNotes.deleted, false)));
    return Response.json({ success: true });
};
