import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { checkForBadWords } from "$lib/server/admin/badwords";
import { db } from "$lib/server/db";
import { announcementChannels, announcementMetadata, attachments, messages, messagesReactions, users } from "$lib/server/db/schema";
import { canViewAnnouncementChannel } from "$lib/server/announcements";
import { Permission } from "$lib/types/types";
import type { RequestHandler } from "./$types";
import { and, count, eq, inArray, isNull } from "drizzle-orm";

const MAX_ANNOUNCEMENT_LENGTH = 10000;
const MAX_ATTACHMENT_COUNT = 10;

export const GET: RequestHandler = async ({ locals }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }

    const channels = await db.query.announcementChannels.findMany({
        where: (table, { eq }) => eq(table.deleted, false),
    });
    const visibleChannels = channels.filter((channel) => canViewAnnouncementChannel(channel, locals.user!));
    const channelIds = visibleChannels.map((channel) => channel.id);
    if (channelIds.length === 0) return Response.json({ channels: [], announcements: [] });

    const rows = await db.select({
        metadata: announcementMetadata,
        message: messages,
    })
        .from(announcementMetadata)
        .innerJoin(messages, eq(messages.id, announcementMetadata.messageId))
        .where(and(inArray(announcementMetadata.channelId, channelIds), eq(messages.deleted, false)));
    const messageIds = rows.map(({ message }) => message.id);
    const authorIds = [...new Set(rows.flatMap(({ metadata, message }) => [message.author, metadata.lastEditedBy].filter(Boolean) as string[]))];
    const userRows = authorIds.length > 0
        ? await db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
            .from(users).where(inArray(users.id, authorIds))
        : [];
    const names = new Map(userRows.map((user) => [user.id, `${user.firstName} ${user.lastName}`]));
    const reactionRows = messageIds.length > 0
        ? await db.select().from(messagesReactions).where(inArray(messagesReactions.messageId, messageIds))
        : [];
    const reactionsByMessage = new Map<string, Record<string, string>>();
    for (const reaction of reactionRows) {
        const values = reactionsByMessage.get(reaction.messageId) ?? {};
        values[reaction.userId] = reaction.emoji;
        reactionsByMessage.set(reaction.messageId, values);
    }

    const canViewFiles = RequiresPermissions(locals, [Permission.attachment_view]);
    const allAttachmentUrls = canViewFiles
        ? [...new Set(rows.flatMap(({ message }) => message.attachments ?? []))]
        : [];
    const attachmentRows = allAttachmentUrls.length > 0
        ? await db.select({ url: attachments.url, filename: attachments.filename })
            .from(attachments).where(inArray(attachments.url, allAttachmentUrls))
        : [];
    const attachmentNameByUrl = new Map(attachmentRows.map((a) => [a.url, a.filename]));

    const commentCounts = messageIds.length > 0
        ? await db.select({ parentId: messages.replyToMessageId, total: count() })
            .from(messages)
            .where(and(inArray(messages.replyToMessageId, messageIds), eq(messages.deleted, false)))
            .groupBy(messages.replyToMessageId)
        : [];
    const commentCountById = new Map(commentCounts.map((c) => [c.parentId, Number(c.total)]));

    const channelById = new Map(visibleChannels.map((channel) => [channel.id, channel]));

    return Response.json({
        channels: visibleChannels.map(({ id, name, userIds, subteams, roles }) => ({ id, name, userIds, subteams, roles })),
        announcements: rows.map(({ metadata, message }) => ({
            id: message.id,
            channelId: metadata.channelId,
            channelName: channelById.get(metadata.channelId)?.name,
            author: message.author,
            authorName: names.get(message.author) ?? "Unknown user",
            content: message.content,
            attachments: canViewFiles ? message.attachments : [],
            attachmentMeta: canViewFiles
                ? (message.attachments ?? []).map((url) => ({
                    url,
                    filename: attachmentNameByUrl.get(url) ?? url.split("/").pop() ?? "attachment",
                }))
                : [],
            edited: message.edited,
            commentsEnabled: metadata.commentsEnabled,
            commentCount: commentCountById.get(message.id) ?? 0,
            lastEditedBy: metadata.lastEditedBy,
            editorName: metadata.lastEditedBy ? names.get(metadata.lastEditedBy) ?? "Unknown user" : null,
            reactions: reactionsByMessage.get(message.id) ?? {},
        })).sort((a, b) => BigInt(b.id) > BigInt(a.id) ? 1 : -1),
    });
};

export const POST: RequestHandler = async ({ locals, request }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.ANNOUNCEMENTS_CREATE]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }

    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }

    const channelId = form.get("channelId")?.toString() ?? "";
    const content = form.get("content")?.toString().trim() ?? "";
    const commentsEnabled = form.get("commentsEnabled") !== "false";
    const attachmentUrls = [...new Set(form.getAll("attachments").map((value) => value.toString().trim()).filter(Boolean))];
    if (!channelId || !content) {
        return new Response(JSON.stringify({ error: "Please provide a channel and announcement content" }), { status: 400 });
    }
    if (content.length > MAX_ANNOUNCEMENT_LENGTH) {
        return new Response(JSON.stringify({ error: `Announcement content exceeds ${MAX_ANNOUNCEMENT_LENGTH} characters` }), { status: 400 });
    }
    if (attachmentUrls.length > MAX_ATTACHMENT_COUNT) {
        return new Response(JSON.stringify({ error: `An announcement may have at most ${MAX_ATTACHMENT_COUNT} attachments` }), { status: 400 });
    }
    if (checkForBadWords(content).length > 0) {
        return new Response(JSON.stringify({ error: "Your announcement contains words that are not allowed.", badWords: true }), { status: 400 });
    }

    const channel = await db.query.announcementChannels.findFirst({
        where: and(eq(announcementChannels.id, channelId), eq(announcementChannels.deleted, false)),
    });
    if (!channel || !canViewAnnouncementChannel(channel, locals.user)) {
        return new Response(JSON.stringify({ error: "Announcement channel not found" }), { status: 404 });
    }

    if (attachmentUrls.length > 0) {
        if (!RequiresPermissions(locals, [Permission.attachment_upload])) {
            return new Response(JSON.stringify({ error: "Insufficient permissions to attach files" }), { status: 403 });
        }
        const ownedAttachments = await db.select({ url: attachments.url })
            .from(attachments)
            .where(and(
                eq(attachments.author, locals.user.id),
                inArray(attachments.url, attachmentUrls),
                isNull(attachments.messageId),
            ));
        if (new Set(ownedAttachments.map((item) => item.url)).size !== attachmentUrls.length) {
            return new Response(JSON.stringify({ error: "One or more attachments are invalid" }), { status: 400 });
        }
    }

    try {
        const message = await db.transaction(async (tx) => {
            const inserted = await tx.insert(messages).values({
                chatId: channel.chatId,
                author: locals.user!.id,
                content,
                attachments: attachmentUrls,
            }).returning().then((items) => items[0]);
            await tx.insert(announcementMetadata).values({
                messageId: inserted.id,
                channelId: channel.id,
                commentsEnabled,
            });
            if (attachmentUrls.length > 0) {
                const linked = await tx.update(attachments).set({ messageId: inserted.id })
                    .where(and(
                        eq(attachments.author, locals.user!.id),
                        inArray(attachments.url, attachmentUrls),
                        isNull(attachments.messageId),
                    ))
                    .returning({ url: attachments.url });
                if (new Set(linked.map((item) => item.url)).size !== attachmentUrls.length) {
                    throw new Error("ATTACHMENT_ALREADY_USED");
                }
            }
            return inserted;
        });
        return Response.json({ id: message.id }, { status: 201 });
    } catch (error) {
        if (error instanceof Error && error.message === "ATTACHMENT_ALREADY_USED") {
            return new Response(JSON.stringify({ error: "One or more attachments are invalid or already used" }), { status: 400 });
        }
        console.error(`${request.url}: Error creating announcement:`, error);
        return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 });
    }
};
