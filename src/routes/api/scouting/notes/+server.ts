import type { RequestHandler } from "@sveltejs/kit";
import { and, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingNotes, users } from "$lib/server/db/schema";
import { requireScoutingPermission, scoutingId, validEventKey, validTeamNumber } from "$lib/server/scouting";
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
        (matchKey && !/^\d{4}[a-z0-9_-]+_[a-z]+\d+(?:m\d+)?$/i.test(matchKey))) {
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
        .where(and(...clauses));
    return Response.json(rows.map(({ note, ...author }) => ({ ...note, author })));
};

export const POST: RequestHandler = async ({ locals, request }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const body = await request.json().catch(() => null);
    if (!body || !scoutingId(body.id) || !validEventKey(body.eventKey) ||
        typeof body.matchKey !== "string" ||
        !/^\d{4}[a-z0-9_-]+_[a-z]+\d+(?:m\d+)?$/i.test(body.matchKey) ||
        !body.matchKey.startsWith(`${body.eventKey}_`) ||
        !validTeamNumber(body.teamNumber) || typeof body.content !== "string" ||
        !body.content.trim() || body.content.length > 5000) {
        return Response.json({ error: "Invalid match note" }, { status: 400 });
    }
    const [existing] = await db.select({ id: scoutingNotes.id }).from(scoutingNotes)
        .where(eq(scoutingNotes.id, body.id));
    if (existing) return Response.json({ success: true, id: body.id });
    const [note] = await db.insert(scoutingNotes).values({
        id: body.id, eventKey: body.eventKey, matchKey: body.matchKey,
        teamNumber: body.teamNumber, authorId: locals.user!.id, content: body.content.trim(),
    } as typeof scoutingNotes.$inferInsert).returning({ id: scoutingNotes.id });
    return Response.json({ success: true, id: note.id }, { status: 201 });
};

export const DELETE: RequestHandler = async ({ locals, url }) => {
    const id = url.searchParams.get("id");
    if (!scoutingId(id)) return Response.json({ error: "Invalid note id" }, { status: 400 });
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    const moderate = locals.user.role === 5 || locals.user.permissions.includes(Permission.scouting_moderate);
    const permission = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (permission) return permission;
    const [note] = await db.select({ authorId: scoutingNotes.authorId }).from(scoutingNotes)
        .where(eq(scoutingNotes.id, id));
    if (!note) return Response.json({ error: "Note not found" }, { status: 404 });
    if (!moderate && note.authorId !== locals.user.id) {
        return Response.json({ error: "You can only delete your own notes" }, { status: 403 });
    }
    await db.update(scoutingNotes).set({ deleted: true } as Partial<typeof scoutingNotes.$inferInsert>)
        .where(and(eq(scoutingNotes.id, id), eq(scoutingNotes.deleted, false)));
    return Response.json({ success: true });
};
