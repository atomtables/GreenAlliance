import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { checkForBadWords } from "$lib/server/admin/badwords";
import { getVisibleAnnouncementChannel, isAnnouncementModerator } from "$lib/server/announcements";
import { db } from "$lib/server/db";
import { announcementMetadata, attachments, messages, messagesReactions, users } from "$lib/server/db/schema";
import { Permission } from "$lib/types/types";
import type { RequestHandler } from "./$types";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

const MAX_COMMENT_LENGTH = 10000;
const MAX_ATTACHMENT_COUNT = 10;
const allowedEmojis = ["👍", "👎", "❤️", "❗", "❓", "🔥", "💀", "🙂"];

async function getAnnouncement(messageId: string) {
    const rows = await db.select({
        metadata: announcementMetadata,
        message: messages,
    })
        .from(announcementMetadata)
        .innerJoin(messages, eq(messages.id, announcementMetadata.messageId))
        .where(eq(announcementMetadata.messageId, messageId));
    return rows[0] ?? null;
}

async function verifyAnnouncement(messageId: string, user: NonNullable<App.Locals["user"]>) {
    const found = await getAnnouncement(messageId);
    if (!found || found.message.deleted || !(await getVisibleAnnouncementChannel(found.metadata.channelId, user))) return null;
    return found;
}

export const GET: RequestHandler = async ({ locals, params }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const announcement = await verifyAnnouncement(params.announcementId ?? "", locals.user);
    if (!announcement) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });

    const comments = await db.query.messages.findMany({
        where: and(
            eq(messages.replyToMessageId, announcement.message.id),
            eq(messages.deleted, false),
        ),
        orderBy: (table) => [sql`${table.id}::bigint ASC`],
        with: { reactions: true },
    });
    const authorIds = [...new Set(comments.map((comment) => comment.author))];
    const authorRows = authorIds.length > 0
        ? await db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
            .from(users).where(inArray(users.id, authorIds))
        : [];
    const names = new Map(authorRows.map((user) => [user.id, `${user.firstName} ${user.lastName}`]));
    const canViewFiles = RequiresPermissions(locals, [Permission.attachment_view]);
    return Response.json({
        comments: comments.map((comment) => ({
            id: comment.id,
            author: comment.author,
            authorName: names.get(comment.author) ?? "Unknown user",
            content: comment.content,
            attachments: canViewFiles ? comment.attachments : [],
            edited: comment.edited,
            reactions: Object.fromEntries((comment.reactions ?? []).map((reaction) => [reaction.userId, reaction.emoji])),
        })),
        commentsEnabled: announcement.metadata.commentsEnabled,
    });
};

export const POST: RequestHandler = async ({ locals, params, request }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.announcement_reply]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const announcement = await verifyAnnouncement(params.announcementId ?? "", locals.user);
    if (!announcement) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });
    if (!announcement.metadata.commentsEnabled) {
        return new Response(JSON.stringify({ error: "Comments are disabled for this announcement" }), { status: 403 });
    }

    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }
    const content = form.get("content")?.toString().trim() ?? "";
    const attachmentUrls = [...new Set(form.getAll("attachments").map((value) => value.toString().trim()).filter(Boolean))];
    if (!content || content.length > MAX_COMMENT_LENGTH) {
        return new Response(JSON.stringify({ error: "Comment content is invalid" }), { status: 400 });
    }
    if (attachmentUrls.length > MAX_ATTACHMENT_COUNT) {
        return new Response(JSON.stringify({ error: `A comment may have at most ${MAX_ATTACHMENT_COUNT} attachments` }), { status: 400 });
    }
    if (checkForBadWords(content).length > 0) {
        return new Response(JSON.stringify({ error: "Your comment contains words that are not allowed.", badWords: true }), { status: 400 });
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

    let comment: typeof messages.$inferSelect;
    try {
        comment = await db.transaction(async (tx) => {
            const inserted = await tx.insert(messages).values({
                chatId: announcement.message.chatId,
                author: locals.user!.id,
                content,
                attachments: attachmentUrls,
                replyToMessageId: announcement.message.id,
            }).returning().then((rows) => rows[0]);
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
    } catch (error) {
        if (error instanceof Error && error.message === "ATTACHMENT_ALREADY_USED") {
            return new Response(JSON.stringify({ error: "One or more attachments are invalid or already used" }), { status: 400 });
        }
        console.error(`${request.url}: Error creating announcement comment:`, error);
        return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 });
    }
    return Response.json({ id: comment.id }, { status: 201 });
};

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.announcement_reply]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const announcement = await verifyAnnouncement(params.announcementId ?? "", locals.user);
    if (!announcement) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });
    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }
    const commentId = form.get("commentId")?.toString() ?? "";
    const content = form.get("content")?.toString().trim() ?? "";
    if (!commentId || !content || content.length > MAX_COMMENT_LENGTH) {
        return new Response(JSON.stringify({ error: "Comment ID and valid content are required" }), { status: 400 });
    }
    const comment = await db.query.messages.findFirst({
        where: and(
            eq(messages.id, commentId),
            eq(messages.replyToMessageId, announcement.message.id),
            eq(messages.deleted, false),
        ),
    });
    if (!comment) {
        return new Response(JSON.stringify({ error: "Comment not found" }), { status: 404 });
    }
    if (comment.author !== locals.user.id) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    if (checkForBadWords(content).length > 0) {
        return new Response(JSON.stringify({ error: "Your comment contains words that are not allowed.", badWords: true }), { status: 400 });
    }
    await db.update(messages).set({
        content,
        edited: true,
        editHistory: [...(comment.editHistory ?? []), { content: comment.content, editedAt: new Date().toISOString(), editedBy: locals.user.id }],
    }).where(eq(messages.id, comment.id));
    return new Response(null, { status: 204 });
};

export const DELETE: RequestHandler = async ({ locals, params, request }) => {
    const moderator = isAnnouncementModerator(locals.user);
    if (!locals.user || (!moderator && !RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.announcement_reply]))) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const announcement = await verifyAnnouncement(params.announcementId ?? "", locals.user);
    if (!announcement) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });
    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }
    const commentId = form.get("commentId")?.toString() ?? "";
    const comment = await db.query.messages.findFirst({
        where: and(
            eq(messages.id, commentId),
            eq(messages.replyToMessageId, announcement.message.id),
            eq(messages.deleted, false),
        ),
    });
    if (!comment) {
        return new Response(JSON.stringify({ error: "Comment not found" }), { status: 404 });
    }
    if (!moderator && comment.author !== locals.user.id) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    await db.update(messages).set({ deleted: true }).where(eq(messages.id, comment.id));
    return new Response(null, { status: 204 });
};

export const PUT: RequestHandler = async ({ locals, params, request }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.announcement_react]) || !locals.user) {
        return new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 });
    }
    const announcement = await verifyAnnouncement(params.announcementId ?? "", locals.user);
    if (!announcement) return new Response(JSON.stringify({ error: "Announcement not found" }), { status: 404 });
    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return new Response(JSON.stringify({ error: "Invalid form data" }), { status: 400 });
    }
    const commentId = form.get("commentId")?.toString() ?? "";
    const emoji = form.get("emoji")?.toString() ?? "";
    const action = form.get("action")?.toString();
    if (!commentId || (action !== "remove" && !allowedEmojis.includes(emoji))) {
        return new Response(JSON.stringify({ error: "Comment ID and valid reaction are required" }), { status: 400 });
    }
    const comment = await db.query.messages.findFirst({
        where: and(
            eq(messages.id, commentId),
            eq(messages.replyToMessageId, announcement.message.id),
            eq(messages.deleted, false),
        ),
    });
    if (!comment) return new Response(JSON.stringify({ error: "Comment not found" }), { status: 404 });
    if (action === "remove") {
        await db.delete(messagesReactions).where(and(
            eq(messagesReactions.messageId, commentId),
            eq(messagesReactions.userId, locals.user.id),
        ));
    } else {
        await db.insert(messagesReactions).values({
            messageId: commentId,
            userId: locals.user.id,
            emoji,
        }).onConflictDoUpdate({
            target: [messagesReactions.messageId, messagesReactions.userId],
            set: { emoji },
        });
    }
    return Response.json({ success: true }, { status: 201 });
};
