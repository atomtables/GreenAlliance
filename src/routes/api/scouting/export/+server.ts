import type { RequestHandler } from "@sveltejs/kit";
import { and, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingForms, scoutingMedia, scoutingNotes, scoutingPlans, scoutingSubmissions, scoutingSummaries } from "$lib/server/db/schema";
import { canModerateScouting, requireScoutingPermission, validEventKey } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";

export const GET: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_manage]);
    if (denied) return denied;
    const eventKey = url.searchParams.get("eventKey");
    const includeDeleted = url.searchParams.get("includeDeleted") === "true";
    if (eventKey && !validEventKey(eventKey)) return Response.json({ error: "Invalid event key" }, { status: 400 });
    if (includeDeleted && !canModerateScouting(locals.user)) {
        return Response.json({ error: "Scouting moderation permission required" }, { status: 403 });
    }
    const [forms, submissions, notes, plans, summaries, media] = await Promise.all([
        db.select().from(scoutingForms).where(includeDeleted ? undefined : eq(scoutingForms.deleted, false)),
        db.select().from(scoutingSubmissions).where(and(
            includeDeleted ? undefined : eq(scoutingSubmissions.deleted, false),
            eventKey ? eq(scoutingSubmissions.eventKey, eventKey) : undefined,
        )),
        db.select().from(scoutingNotes).where(and(
            includeDeleted ? undefined : eq(scoutingNotes.deleted, false),
            eventKey ? eq(scoutingNotes.eventKey, eventKey) : undefined,
        )),
        db.select().from(scoutingPlans).where(and(
            includeDeleted ? undefined : eq(scoutingPlans.deleted, false),
            eventKey ? eq(scoutingPlans.eventKey, eventKey) : undefined,
        )),
        db.select().from(scoutingSummaries).where(and(
            includeDeleted ? undefined : eq(scoutingSummaries.deleted, false),
            eventKey ? eq(scoutingSummaries.eventKey, eventKey) : undefined,
        )),
        db.select().from(scoutingMedia).where(includeDeleted ? undefined : eq(scoutingMedia.deleted, false)),
    ]);
    const isModerator = canModerateScouting(locals.user);
    const exportedMedia = isModerator
        ? media
        : media.map(({ filePath: _filePath, ...rest }) => ({ ...rest, url: `/api/scouting/media/${rest.id}` }));
    const payload = JSON.stringify({ exportedAt: new Date().toISOString(), eventKey, forms, submissions, notes, plans, summaries, media: exportedMedia }, null, 2);
    return new Response(payload, {
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="scouting-${eventKey ?? "all-events"}.json"`,
        },
    });
};
