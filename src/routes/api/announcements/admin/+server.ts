import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { db } from "$lib/server/db";
import { announcementChannels, announcementMetadata, messages, users } from "$lib/server/db/schema";
import { Permission } from "$lib/types/types";
import type { RequestHandler } from "@sveltejs/kit";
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
    const userIds = [...new Set(rows.flatMap(({ metadata, message }) =>
        [message.author, metadata.lastEditedBy].filter(Boolean) as string[]
    ))];
    const userRows = userIds.length > 0
        ? await db.select({ id: users.id, username: users.username, firstName: users.firstName, lastName: users.lastName })
            .from(users).where(inArray(users.id, userIds))
        : [];
    const userById = new Map(userRows.map((user) => [user.id, user]));
    const channelById = new Map(channels.map((channel) => [channel.id, channel]));

    return Response.json({
        channels: channels.map((channel) => ({
            id: channel.id,
            name: channel.name,
            createdBy: channel.createdBy,
            userIds: channel.userIds,
            subteams: channel.subteams,
            roles: channel.roles,
            deleted: channel.deleted,
        })),
        announcements: rows.map(({ metadata, message }) => ({
            id: message.id,
            channelId: metadata.channelId,
            channelName: channelById.get(metadata.channelId)?.name ?? "Unknown channel",
            author: userById.get(message.author) ?? { id: message.author, username: "unknown", firstName: "Unknown", lastName: "user" },
            editor: metadata.lastEditedBy ? userById.get(metadata.lastEditedBy) ?? null : null,
            content: message.content,
            attachments: message.attachments,
            edited: message.edited,
            editHistory: message.editHistory,
            deleted: message.deleted,
            commentsEnabled: metadata.commentsEnabled,
        })).sort((a, b) => BigInt(b.id) > BigInt(a.id) ? 1 : -1),
    });
};
