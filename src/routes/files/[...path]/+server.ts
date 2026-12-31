import type { RequestHandler } from "@sveltejs/kit";
import { db } from "$lib/server/db";
import {
    announcementChannels,
    announcementMetadata,
    attachments,
    chatParticipants,
    messages,
    profilePictureTokens,
} from "$lib/server/db/schema";
import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { hasAdminAccess } from "$lib/server/admin/access";
import { canViewAnnouncementChannel, isAnnouncementModerator } from "$lib/server/announcements";
import { Permission } from "$lib/types/types";
import { and, eq } from "drizzle-orm";
import { buildFileUrl, resolveSafePath, uploadPublicAccess, uploadRoot, uploadSubdirs } from "$lib/server/upload";
import fs from "node:fs/promises";
import path from "node:path";

const contentTypeFor = (ext: string) => {
    switch (ext.toLowerCase()) {
        case ".png":
            return "image/png";
        case ".jpg":
        case ".jpeg":
            return "image/jpeg";
        case ".gif":
            return "image/gif";
        case ".webp":
            return "image/webp";
        case ".pdf":
            return "application/pdf";
        case ".json":
            return "application/json";
        case ".txt":
            return "text/plain";
        default:
            return "application/octet-stream";
    }
};

export const GET: RequestHandler = async ({ params, locals }) => {
    if (!uploadPublicAccess && !locals.user) {
        return new Response(JSON.stringify({ error: "Access denied" }), { status: 403 });
    }

    const rawPath = params.path;
    if (!rawPath) {
        return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
    }

    let decodedSegments: string[];
    try {
        decodedSegments = rawPath.split("/").map((segment) => decodeURIComponent(segment));
    } catch (e) {
        return new Response(JSON.stringify({ error: "Invalid file path" }), { status: 400 });
    }

    let relativePath = decodedSegments.join("/");
    if (decodedSegments[0] === uploadSubdirs.profilePictures) {
        if (decodedSegments.length !== 2) {
            return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
        }
        const token = decodedSegments[1];
        const record = await db
            .select()
            .from(profilePictureTokens)
            .where(eq(profilePictureTokens.token, token))
            .limit(1)
            .then((res) => res[0]);
        if (!record) {
            return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
        }
        relativePath = record.filePath;
    } else if (decodedSegments[0] === uploadSubdirs.attachments) {
        if (!locals.user || !RequiresPermissions(locals, [Permission.exist, Permission.attachment_view])) {
            return new Response(JSON.stringify({ error: "Access denied" }), { status: 403 });
        }
        const record = await db.query.attachments.findFirst({
            where: eq(attachments.url, buildFileUrl(relativePath)),
        });
        if (!record) return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
        if (!record.messageId) {
            if (record.author !== locals.user.id) {
                return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
            }
        } else {
            const message = await db.query.messages.findFirst({
                where: eq(messages.id, record.messageId),
            });
            if (!message) {
                return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
            }

            let announcementId = message.id;
            let parentDeleted = false;
            if (message.replyToMessageId) {
                announcementId = message.replyToMessageId;
                const parent = await db.query.messages.findFirst({
                    where: eq(messages.id, announcementId),
                });
                if (!parent) {
                    return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
                }
                parentDeleted = parent.deleted;
            }
            const metadata = await db.query.announcementMetadata.findFirst({
                where: eq(announcementMetadata.messageId, announcementId),
            });
            if (metadata) {
                const moderator = isAnnouncementModerator(locals.user);
                if ((message.deleted || parentDeleted) && !moderator) {
                    return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
                }
                if (!moderator) {
                    const channel = await db.query.announcementChannels.findFirst({
                        where: and(
                            eq(announcementChannels.id, metadata.channelId),
                            eq(announcementChannels.deleted, false),
                        ),
                    });
                    if (!channel
                        || !RequiresPermissions(locals, [Permission.ANNOUNCEMENTS])
                        || !canViewAnnouncementChannel(channel, locals.user)) {
                        return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
                    }
                }
            } else {
                const chatAdmin = hasAdminAccess(locals.user);
                if (message.deleted && !chatAdmin) {
                    return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
                }
                if (!chatAdmin) {
                    const isParticipant = await db.query.chatParticipants.findFirst({
                        where: and(
                            eq(chatParticipants.chatId, message.chatId),
                            eq(chatParticipants.userId, locals.user.id),
                        ),
                    });
                    if (!isParticipant || !RequiresPermissions(locals, [Permission.message])) {
                        return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
                    }
                }
            }
        }
    } else if (decodedSegments[0] === uploadSubdirs.files) {
        if (!uploadPublicAccess && !RequiresPermissions(locals, [Permission.exist])) {
            return new Response(JSON.stringify({ error: "Access denied" }), { status: 403 });
        }
    } else {
        return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
    }

    let absolutePath: string;
    try {
        absolutePath = resolveSafePath(uploadRoot, relativePath);
    } catch (e) {
        return new Response(JSON.stringify({ error: "Invalid file path" }), { status: 400 });
    }

    try {
        const buffer = await fs.readFile(absolutePath);
        const contentType = contentTypeFor(path.extname(absolutePath));
        return new Response(buffer, { status: 200, headers: { "Content-Type": contentType } });
    } catch (e: any) {
        if (e?.code === "ENOENT") {
            return new Response(JSON.stringify({ error: "File not found" }), { status: 404 });
        }
        console.error(`${params.path}: Error reading file`, e);
        return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 });
    }
};
