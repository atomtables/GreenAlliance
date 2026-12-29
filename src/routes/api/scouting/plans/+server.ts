import type { RequestHandler } from "./$types";
import { and, desc, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingPlans, users } from "$lib/server/db/schema";
import { canModerateScouting, requireScoutingPermission, scoutingId, validEventKey, validMatchKey } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";

const validPlan = (body: any) => {
    if (!body || !validEventKey(body.eventKey) || !validMatchKey(body.matchKey)) return false;
    if (typeof body.fieldImage !== "string" ||
        (body.fieldImage !== "/scouting/example-field.svg" &&
            !/^\/api\/scouting\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.fieldImage))) {
        return false;
    }
    if (!Array.isArray(body.robots) || body.robots.length > 12) return false;
    const seenTeams = new Set<string>();
    for (const robot of body.robots) {
        if (!robot || typeof robot !== "object" || typeof robot.teamNumber !== "string" ||
            !/^\d{1,6}$/.test(robot.teamNumber) || seenTeams.has(robot.teamNumber) ||
            !["red", "blue"].includes(robot.alliance) || !Number.isFinite(robot.x) || !Number.isFinite(robot.y) ||
            robot.x < 0 || robot.x > 1 || robot.y < 0 || robot.y > 1) return false;
        seenTeams.add(robot.teamNumber);
    }
    if (!Array.isArray(body.obstacles) || body.obstacles.length > 40 ||
        body.obstacles.some((item: unknown) => typeof item !== "string" || item.length > 100)) {
        return false;
    }
    if (!Array.isArray(body.annotations) || body.annotations.length > 100) return false;
    for (const annotation of body.annotations) {
        if (!annotation || typeof annotation !== "object" ||
            !["pen", "laser", "highlighter"].includes(annotation.tool) ||
            typeof annotation.color !== "string" || !/^#[0-9a-f]{6}$/i.test(annotation.color) ||
            !Array.isArray(annotation.points) || annotation.points.length > 5000) return false;
        for (const point of annotation.points) {
            if (!point || typeof point !== "object" || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
                point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return false;
        }
    }
    return true;
};

export const GET: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [
        Permission.scouting, Permission.scouting_perform, Permission.scouting_manage,
    ]);
    if (denied) return denied;
    const eventKey = url.searchParams.get("eventKey");
    const matchKey = url.searchParams.get("matchKey");
    if (!validEventKey(eventKey) || !validMatchKey(matchKey) || !matchKey.startsWith(`${eventKey}_`)) {
        return Response.json({ error: "Invalid event or match" }, { status: 400 });
    }
    const rows = await db.select({
        plan: scoutingPlans,
        authorUsername: users.username,
        authorFirstName: users.firstName,
        authorLastName: users.lastName,
    }).from(scoutingPlans).leftJoin(users, eq(scoutingPlans.authorId, users.id))
        .where(and(eq(scoutingPlans.eventKey, eventKey), eq(scoutingPlans.matchKey, matchKey), eq(scoutingPlans.deleted, false)))
        .orderBy(desc(scoutingPlans.updatedAt));
    return Response.json(rows.map(({ plan, ...author }) => ({ ...plan, author })));
};

export const POST: RequestHandler = async ({ locals, request }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const body = await request.json().catch(() => null);
    if (!validPlan(body) || !body.matchKey.startsWith(`${body.eventKey}_`)) {
        return Response.json({ error: "Invalid strategy plan" }, { status: 400 });
    }
    if (body.id !== undefined && !scoutingId(body.id)) {
        return Response.json({ error: "Invalid plan id" }, { status: 400 });
    }
    if (body.id) {
        const [existing] = await db.select({
            id: scoutingPlans.id,
            authorId: scoutingPlans.authorId,
            eventKey: scoutingPlans.eventKey,
            matchKey: scoutingPlans.matchKey,
        }).from(scoutingPlans).where(and(eq(scoutingPlans.id, body.id), eq(scoutingPlans.deleted, false)));
        if (!existing) return Response.json({ error: "Plan not found" }, { status: 404 });
        if (!canModerateScouting(locals.user) && existing.authorId !== locals.user!.id) {
            return Response.json({ error: "Plan not owned by you" }, { status: 403 });
        }
        if (existing.eventKey !== body.eventKey || existing.matchKey !== body.matchKey) {
            return Response.json({ error: "Cannot move plan to a different event or match" }, { status: 400 });
        }
        const [plan] = await db.update(scoutingPlans).set({
            fieldImage: body.fieldImage, robots: body.robots, obstacles: body.obstacles,
            annotations: body.annotations, updatedAt: new Date(),
        } as Partial<typeof scoutingPlans.$inferInsert>)
            .where(eq(scoutingPlans.id, existing.id))
            .returning({ id: scoutingPlans.id, updatedAt: scoutingPlans.updatedAt });
        return Response.json({ success: true, id: plan.id, updatedAt: plan.updatedAt });
    }

    const id = crypto.randomUUID();
    const [plan] = await db.insert(scoutingPlans).values({
        id, eventKey: body.eventKey, matchKey: body.matchKey, authorId: locals.user!.id,
        fieldImage: body.fieldImage, robots: body.robots, obstacles: body.obstacles,
        annotations: body.annotations,
    } as typeof scoutingPlans.$inferInsert).returning({ id: scoutingPlans.id, updatedAt: scoutingPlans.updatedAt });
    return Response.json({ success: true, id: plan.id, updatedAt: plan.updatedAt }, { status: 201 });
};

export const DELETE: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const id = url.searchParams.get("id");
    if (!scoutingId(id)) return Response.json({ error: "Invalid plan id" }, { status: 400 });
    const [existing] = await db.select({ id: scoutingPlans.id, authorId: scoutingPlans.authorId })
        .from(scoutingPlans).where(and(eq(scoutingPlans.id, id), eq(scoutingPlans.deleted, false)));
    if (!existing) return Response.json({ error: "Plan not found" }, { status: 404 });
    if (!canModerateScouting(locals.user) && existing.authorId !== locals.user!.id) {
        return Response.json({ error: "You can only delete your own plans" }, { status: 403 });
    }
    await db.update(scoutingPlans).set({ deleted: true, updatedAt: new Date() } as Partial<typeof scoutingPlans.$inferInsert>)
        .where(and(eq(scoutingPlans.id, existing.id), eq(scoutingPlans.deleted, false)));
    return Response.json({ success: true });
};
