import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { db } from "$lib/server/db";
import { announcementChannels, announcementMetadata, messages, users } from "$lib/server/db/schema";
import { Permission, Role } from "$lib/types/types";
import type { RequestHandler } from "./$types";
import { inArray, eq } from "drizzle-orm";

export const GET: RequestHandler = async ({ locals }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.ANNOUNCEMENTS_MODERATE])) {
        return new Response("Not Found", { status: 404 });
    }

    const channels = await db.select().from(announcementChannels);
    const rows = await db.select({
        metadata: announcementMetadata,
        message: messages,
    })
        .from(announcementMetadata)
        .innerJoin(messages, eq(messages.id, announcementMetadata.messageId));
    const announcementIds = rows.map(({ message }) => message.id);
    const comments = announcementIds.length > 0
        ? await db.select().from(messages).where(inArray(messages.replyToMessageId, announcementIds))
        : [];

    const userIds = [...new Set([
        ...channels.flatMap((ch) => [ch.createdBy, ...(ch.userIds ?? [])]),
        ...rows.flatMap(({ metadata, message }) => [
            message.author,
            metadata.lastEditedBy,
            ...(message.editHistory ?? []).map((h) => h.editedBy),
        ].filter(Boolean) as string[]),
        ...comments.map((comment) => comment.author),
    ])];
    const userRows = userIds.length > 0
        ? await db.select({ id: users.id, username: users.username, firstName: users.firstName, lastName: users.lastName })
            .from(users).where(inArray(users.id, userIds))
        : [];
    const userById = new Map(userRows.map((user) => [user.id, user]));
    const channelById = new Map(channels.map((channel) => [channel.id, channel]));
    const commentsByAnnouncement = new Map<string, typeof comments>();
    for (const comment of comments) {
        if (!comment.replyToMessageId) continue;
        const parentComments = commentsByAnnouncement.get(comment.replyToMessageId) ?? [];
        parentComments.push(comment);
        commentsByAnnouncement.set(comment.replyToMessageId, parentComments);
    }

    const canViewFiles = RequiresPermissions(locals, [Permission.attachment_view]);

    const formatUser = (id: string) => {
        const u = userById.get(id);
        return u ? `${u.firstName} ${u.lastName} (${u.username})` : id;
    };

    return Response.json({
        channels: channels.map((channel) => ({
            id: channel.id,
            name: channel.name,
            createdBy: channel.createdBy,
            createdByName: formatUser(channel.createdBy),
            userIds: channel.userIds,
            userNames: channel.userIds.map(formatUser),
            subteams: channel.subteams,
            roles: channel.roles,
            roleNames: channel.roles.map((r) => Role[r] ?? String(r)),
            deleted: channel.deleted,
            createdAt: channel.createdAt,
        })),
        announcements: rows.map(({ metadata, message }) => ({
            id: message.id,
            channelId: metadata.channelId,
            channelName: channelById.get(metadata.channelId)?.name ?? "Unknown channel",
            author: userById.get(message.author) ?? { id: message.author, username: "unknown", firstName: "Unknown", lastName: "user" },
            editor: metadata.lastEditedBy ? userById.get(metadata.lastEditedBy) ?? null : null,
            content: message.content,
            attachments: canViewFiles ? message.attachments : [],
            edited: message.edited,
            editHistory: (message.editHistory ?? []).map((entry) => ({
                ...entry,
                editorName: entry.editedBy ? formatUser(entry.editedBy) : null,
            })),
            deleted: message.deleted,
            commentsEnabled: metadata.commentsEnabled,
            comments: (commentsByAnnouncement.get(message.id) ?? []).map((comment) => ({
                id: comment.id,
                author: userById.get(comment.author) ?? { id: comment.author, username: "unknown", firstName: "Unknown", lastName: "user" },
                content: comment.content,
                attachments: canViewFiles ? comment.attachments : [],
                edited: comment.edited,
                editHistory: comment.editHistory,
                deleted: comment.deleted,
            })),
        })).sort((a, b) => BigInt(b.id) > BigInt(a.id) ? 1 : -1),
    });
};
