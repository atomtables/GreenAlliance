import type { RequestHandler } from "@sveltejs/kit";
import { asc, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingForms, scoutingMedia, scoutingNotes, scoutingPlans, scoutingSubmissions, scoutingSummaries, users } from "$lib/server/db/schema";
import { requireScoutingPermission } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";

export const GET: RequestHandler = async ({ locals }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_moderate]);
    if (denied) return denied;
    const [forms, submissions, notes, plans, summaries, media] = await Promise.all([
        db.select({
            item: scoutingForms, username: users.username,
        }).from(scoutingForms).leftJoin(users, eq(users.id, scoutingForms.createdBy)).orderBy(asc(scoutingForms.createdAt)),
        db.select({
            item: scoutingSubmissions, username: users.username,
        }).from(scoutingSubmissions).leftJoin(users, eq(users.id, scoutingSubmissions.authorId)).orderBy(asc(scoutingSubmissions.createdAt)),
        db.select({
            item: scoutingNotes, username: users.username,
        }).from(scoutingNotes).leftJoin(users, eq(users.id, scoutingNotes.authorId)).orderBy(asc(scoutingNotes.createdAt)),
        db.select({
            item: scoutingPlans, username: users.username,
        }).from(scoutingPlans).leftJoin(users, eq(users.id, scoutingPlans.authorId)).orderBy(asc(scoutingPlans.createdAt)),
        db.select().from(scoutingSummaries).orderBy(asc(scoutingSummaries.createdAt)),
        db.select({
            item: scoutingMedia, username: users.username,
        }).from(scoutingMedia).leftJoin(users, eq(users.id, scoutingMedia.authorId)).orderBy(asc(scoutingMedia.createdAt)),
    ]);
    return Response.json({ forms, submissions, notes, plans, summaries, media });
};
