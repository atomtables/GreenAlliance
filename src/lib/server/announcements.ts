import { db } from "$lib/server/db";
import { announcementChannels } from "$lib/server/db/schema";
import { Permission, Role, type User } from "$lib/types/types";
import { and, eq } from "drizzle-orm";

type AudienceChannel = Pick<typeof announcementChannels.$inferSelect, "userIds" | "subteams" | "roles">;

export function isAnnouncementModerator(user: User | null | undefined): boolean {
    if (!user) return false;
    return user.role === Role.administrator || (
        user.permissions.includes(Permission.exist) &&
        user.permissions.includes(Permission.ANNOUNCEMENTS) &&
        user.permissions.includes(Permission.ANNOUNCEMENTS_MODERATE)
    );
}

/**
 * Granular audience matching:
 * - Moderators (ANNOUNCEMENTS_MODERATE / administrator) can view/moderate all non-deleted channels.
 * - Channels with empty userIds, subteams, and roles are global (everyone).
 * - Explicit userIds always grant access to those specific users.
 * - When BOTH subteams AND roles are specified, both must match (e.g., "mechanical leads" = Mechanical AND lead).
 * - When only subteams OR only roles is specified, that list must match.
 */
export function canViewAnnouncementChannel(channel: AudienceChannel, user: User): boolean {
    if (isAnnouncementModerator(user)) return true;

    const hasUsers = channel.userIds.length > 0;
    const hasSubteams = channel.subteams.length > 0;
    const hasRoles = channel.roles.length > 0;
    if (!hasUsers && !hasSubteams && !hasRoles) return true;

    if (hasUsers && channel.userIds.includes(user.id)) return true;
    if (hasSubteams && hasRoles) {
        return channel.subteams.includes(user.subteam) && channel.roles.includes(user.role);
    }
    if (hasSubteams) return channel.subteams.includes(user.subteam);
    if (hasRoles) return channel.roles.includes(user.role);
    return false;
}

export async function getVisibleAnnouncementChannel(channelId: string, user: User) {
    const channel = await db.query.announcementChannels.findFirst({
        where: and(eq(announcementChannels.id, channelId), eq(announcementChannels.deleted, false)),
    });
    return channel && canViewAnnouncementChannel(channel, user) ? channel : null;
}

export async function isAnnouncementChatId(chatId: string): Promise<boolean> {
    if (!chatId) return false;
    const found = await db.query.announcementChannels.findFirst({
        columns: { id: true },
        where: eq(announcementChannels.chatId, chatId),
    });
    return Boolean(found);
}
