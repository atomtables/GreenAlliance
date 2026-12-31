import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { canViewAnnouncementChannel } from "$lib/server/announcements";
import { db } from "$lib/server/db";
import { announcementChannels, chats, subteams, users } from "$lib/server/db/schema";
import { Permission, Role } from "$lib/types/types";
import type { RequestHandler } from "./$types";
import { and, eq, inArray } from "drizzle-orm";

const parseList = (value: FormDataEntryValue | null) =>
    value?.toString().split(",").map((item) => item.trim()).filter(Boolean) ?? [];

export const GET: RequestHandler = async ({ locals }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }

    const rows = await db.query.announcementChannels.findMany({
        where: (channels, { eq }) => eq(channels.deleted, false),
    });
    const visible = rows.filter((channel) => canViewAnnouncementChannel(channel, locals.user!));
    return new Response(JSON.stringify({
        channels: visible.map(({ id, name, userIds, subteams: st, roles }) => ({
            id,
            name,
            userIds,
            subteams: st,
            roles,
        })),
    }), { status: 200 });
};

export const POST: RequestHandler = async ({ locals, request }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.ANNOUNCEMENTS_MODERATE]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }

    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }

    const name = form.get("name")?.toString().trim() ?? "";
    const userIds = [...new Set(parseList(form.get("userIds")))];
    const channelSubteams = [...new Set(parseList(form.get("subteams")))];
    const roleValues = [...new Set(parseList(form.get("roles")).map(Number))];
    const validRoles = new Set(Object.values(Role).filter((value): value is number => typeof value === "number"));

    if (!name || name.length > 120) {
        return new Response(JSON.stringify({ error: "Channel name must be between 1 and 120 characters" }), { status: 400 });
    }
    if (roleValues.some((role) => !Number.isInteger(role) || !validRoles.has(role))) {
        return new Response(JSON.stringify({ error: "One or more roles are invalid" }), { status: 400 });
    }
    if (userIds.length > 0) {
        const matches = await db.select({ id: users.id }).from(users).where(inArray(users.id, userIds));
        if (matches.length !== userIds.length) {
            return new Response(JSON.stringify({ error: "One or more user IDs are invalid" }), { status: 400 });
        }
    }
    if (channelSubteams.length > 0) {
        const matches = await db.select({ name: subteams.name }).from(subteams).where(inArray(subteams.name, channelSubteams));
        if (matches.length !== channelSubteams.length) {
            return new Response(JSON.stringify({ error: "One or more subteams are invalid" }), { status: 400 });
        }
    }

    try {
        const channel = await db.transaction(async (tx) => {
            const chat = await tx.insert(chats).values({
                isGroup: true,
                name: `Announcements: ${name}`,
            }).returning().then((rows) => rows[0]);
            return tx.insert(announcementChannels).values({
                chatId: chat.id,
                name,
                createdBy: locals.user!.id,
                userIds,
                subteams: channelSubteams,
                roles: roleValues,
            }).returning().then((rows) => rows[0]);
        });
        return new Response(JSON.stringify({
            channel: { id: channel.id, name: channel.name },
        }), { status: 201 });
    } catch (error) {
        console.error(`${request.url}: Error creating announcement channel:`, error);
        return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 });
    }
};

export const DELETE: RequestHandler = async ({ locals, url }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.ANNOUNCEMENTS_MODERATE]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const channelId = url.searchParams.get("channelId") ?? "";
    if (!channelId) {
        return new Response(JSON.stringify({ error: "Channel ID is required" }), { status: 400 });
    }
    const [updated] = await db.update(announcementChannels)
        .set({ deleted: true })
        .where(and(eq(announcementChannels.id, channelId), eq(announcementChannels.deleted, false)))
        .returning({ id: announcementChannels.id });
    if (!updated) {
        return new Response(JSON.stringify({ error: "Announcement channel not found" }), { status: 404 });
    }
    return new Response(null, { status: 204 });
};
