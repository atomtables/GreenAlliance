import type { RequestHandler } from "@sveltejs/kit";
import { and, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingPlans, users } from "$lib/server/db/schema";
import { requireScoutingPermission, scoutingId, validEventKey } from "$lib/server/scouting";
import { Permission, Role } from "$lib/types/types";

const validMatchKey = (value: unknown): value is string =>
    typeof value === "string" && /^\d{4}[a-z0-9_-]+_[a-z]+\d+(?:m\d+)?$/i.test(value);

const validPlan = (body: any) =>
    body && validEventKey(body.eventKey) && validMatchKey(body.matchKey) &&
    typeof body.fieldImage === "string" &&
    (body.fieldImage === "/scouting/example-field.svg" ||
        /^\/api\/scouting\/media\/[0-9a-f-]{36}$/i.test(body.fieldImage)) &&
    Array.isArray(body.robots) && body.robots.length <= 12 &&
    body.robots.every((robot: any) => robot && /^\d{1,6}$/.test(robot.teamNumber) &&
        ["red", "blue"].includes(robot.alliance) && Number.isFinite(robot.x) && Number.isFinite(robot.y) &&
        robot.x >= 0 && robot.x <= 1 && robot.y >= 0 && robot.y <= 1) &&
    Array.isArray(body.obstacles) && body.obstacles.length <= 40 &&
    body.obstacles.every((item: unknown) => typeof item === "string" && item.length <= 100) &&
    Array.isArray(body.annotations) && body.annotations.length <= 100 &&
    body.annotations.every((annotation: any) => annotation && ["pen", "laser", "highlighter"].includes(annotation.tool) &&
        /^#[0-9a-f]{6}$/i.test(annotation.color) && Array.isArray(annotation.points) &&
        annotation.points.length <= 5000 && annotation.points.every((point: any) =>
            Number.isFinite(point.x) && Number.isFinite(point.y) &&
            point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1));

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
        .where(and(eq(scoutingPlans.eventKey, eventKey), eq(scoutingPlans.matchKey, matchKey), eq(scoutingPlans.deleted, false)));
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
        const [plan] = await db.update(scoutingPlans).set({
            fieldImage: body.fieldImage, robots: body.robots, obstacles: body.obstacles,
            annotations: body.annotations, updatedAt: new Date(),
        } as Partial<typeof scoutingPlans.$inferInsert>).where(and(
            eq(scoutingPlans.id, body.id), eq(scoutingPlans.authorId, locals.user!.id),
            eq(scoutingPlans.deleted, false),
        )).returning({ id: scoutingPlans.id });
        if (!plan) return Response.json({ error: "Plan not found or not owned by you" }, { status: 403 });
        return Response.json({ success: true, id: plan.id });
    }

    const id = crypto.randomUUID();
    const [plan] = await db.insert(scoutingPlans).values({
        id, eventKey: body.eventKey, matchKey: body.matchKey, authorId: locals.user!.id,
        fieldImage: body.fieldImage, robots: body.robots, obstacles: body.obstacles,
        annotations: body.annotations,
    } as typeof scoutingPlans.$inferInsert).returning({ id: scoutingPlans.id });
    return Response.json({ success: true, id: plan.id }, { status: 201 });
};

export const DELETE: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const id = url.searchParams.get("id");
    if (!scoutingId(id)) return Response.json({ error: "Invalid plan id" }, { status: 400 });
    const isModerator = locals.user!.role === Role.administrator ||
        locals.user!.permissions.includes(Permission.scouting_moderate);
    const condition = isModerator
        ? eq(scoutingPlans.id, id)
        : and(eq(scoutingPlans.id, id), eq(scoutingPlans.authorId, locals.user!.id));
    const [plan] = await db.update(scoutingPlans).set({ deleted: true, updatedAt: new Date() } as Partial<typeof scoutingPlans.$inferInsert>)
        .where(and(condition, eq(scoutingPlans.deleted, false))).returning({ id: scoutingPlans.id });
    if (!plan) return Response.json({ error: "Plan not found or not owned by you" }, { status: 404 });
    return Response.json({ success: true });
};
