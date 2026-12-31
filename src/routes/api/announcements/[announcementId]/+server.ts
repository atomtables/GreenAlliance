import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { checkForBadWords } from "$lib/server/admin/badwords";
import { getVisibleAnnouncementChannel, isAnnouncementModerator } from "$lib/server/announcements";
import { db } from "$lib/server/db";
import { announcementChannels, announcementMetadata, messages, messagesReactions } from "$lib/server/db/schema";
import { Permission } from "$lib/types/types";
import type { RequestHandler } from "./$types";
import { and, eq } from "drizzle-orm";

const MAX_ANNOUNCEMENT_LENGTH = 10000;
const allowedEmojis = ["👍", "👎", "❤️", "❗", "❓", "🔥", "💀", "🙂"];

async function findAnnouncement(messageId: string) {
    return db.select({
        metadata: announcementMetadata,
        message: messages,
    })
        .from(announcementMetadata)
        .innerJoin(messages, eq(messages.id, announcementMetadata.messageId))
        .where(eq(announcementMetadata.messageId, messageId))
        .then((rows) => rows[0] ?? null);
}

function canModifyAnnouncement(locals: App.Locals, authorId: string): boolean {
    if (isAnnouncementModerator(locals.user)) return true;
    return locals.user?.id === authorId && RequiresPermissions(locals, [Permission.ANNOUNCEMENTS_CREATE]);
}

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }

    const found = await findAnnouncement(params.announcementId ?? "");
    if (!found || found.message.deleted) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });

    const moderator = isAnnouncementModerator(locals.user);
    const channel = moderator
        ? await db.query.announcementChannels.findFirst({
            where: and(eq(announcementChannels.id, found.metadata.channelId), eq(announcementChannels.deleted, false)),
        })
        : await getVisibleAnnouncementChannel(found.metadata.channelId, locals.user);
    if (!channel) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });
    if (!canModifyAnnouncement(locals, found.message.author)) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }

    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }
    const contentValue = form.get("content");
    const content = contentValue === null ? undefined : contentValue.toString().trim();
    const commentsValue = form.get("commentsEnabled");
    const commentsEnabled = commentsValue === null ? undefined : commentsValue.toString() === "true";
    if (content !== undefined && (!content || content.length > MAX_ANNOUNCEMENT_LENGTH)) {
        return new Response(JSON.stringify({ error: "Announcement content is invalid" }), { status: 400 });
    }
    if (content && checkForBadWords(content).length > 0) {
        return new Response(JSON.stringify({ error: "Your announcement contains words that are not allowed.", badWords: true }), { status: 400 });
    }
    if (content === undefined && commentsEnabled === undefined) {
        return new Response(JSON.stringify({ error: "No announcement changes provided" }), { status: 400 });
    }

    await db.transaction(async (tx) => {
        if (content !== undefined) {
            const editHistory = [
                ...(found.message.editHistory ?? []),
                {
                    content: found.message.content,
                    editedAt: new Date().toISOString(),
                    editedBy: locals.user!.id,
                },
            ];
            await tx.update(messages).set({
                content,
                edited: true,
                editHistory,
            }).where(eq(messages.id, found.message.id));
            await tx.update(announcementMetadata).set({
                lastEditedBy: locals.user!.id,
            }).where(eq(announcementMetadata.messageId, found.message.id));
        }
        if (commentsEnabled !== undefined) {
            await tx.update(announcementMetadata).set({ commentsEnabled })
                .where(eq(announcementMetadata.messageId, found.message.id));
        }
    });
    return new Response(null, { status: 204 });
};

export const DELETE: RequestHandler = async ({ locals, params }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const found = await findAnnouncement(params.announcementId ?? "");
    if (!found || found.message.deleted) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });

    const moderator = isAnnouncementModerator(locals.user);
    const channel = moderator
        ? await db.query.announcementChannels.findFirst({
            where: and(eq(announcementChannels.id, found.metadata.channelId), eq(announcementChannels.deleted, false)),
        })
        : await getVisibleAnnouncementChannel(found.metadata.channelId, locals.user);
    if (!channel) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });
    if (!canModifyAnnouncement(locals, found.message.author)) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }

    await db.update(messages).set({ deleted: true }).where(eq(messages.id, found.message.id));
    return new Response(null, { status: 204 });
};

export const PUT: RequestHandler = async ({ locals, params, request }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.announcement_react]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const found = await findAnnouncement(params.announcementId ?? "");
    if (!found || found.message.deleted || !(await getVisibleAnnouncementChannel(found.metadata.channelId, locals.user))) {
        return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });
    }

    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }
    const emoji = form.get("emoji")?.toString() ?? "";
    const action = form.get("action")?.toString();
    if (action !== "remove" && !allowedEmojis.includes(emoji)) {
        return new Response(JSON.stringify({ error: "Invalid emoji reaction" }), { status: 400 });
    }
    if (action === "remove") {
        await db.delete(messagesReactions).where(and(
            eq(messagesReactions.messageId, found.message.id),
            eq(messagesReactions.userId, locals.user.id),
        ));
    } else {
        await db.insert(messagesReactions).values({
            messageId: found.message.id,
            userId: locals.user.id,
            emoji,
        }).onConflictDoUpdate({
            target: [messagesReactions.messageId, messagesReactions.userId],
            set: { emoji },
        });
    }
    const reactions = await db.select().from(messagesReactions)
        .where(eq(messagesReactions.messageId, found.message.id))
        .then((rows) => Object.fromEntries(rows.map((row) => [row.userId, row.emoji])));
    return Response.json({ reactions }, { status: 201 });
};
