import { db } from "$lib/server/db";
import { announcementChannels } from "$lib/server/db/schema";
import type { User } from "$lib/types/types";
import { and, eq } from "drizzle-orm";

type AudienceChannel = Pick<typeof announcementChannels.$inferSelect, "userIds" | "subteams" | "roles">;

export function canViewAnnouncementChannel(channel: AudienceChannel, user: User): boolean {
    const hasAudienceRules = channel.userIds.length > 0 || channel.subteams.length > 0 || channel.roles.length > 0;
    if (!hasAudienceRules) return true;

    return channel.userIds.includes(user.id)
        || channel.subteams.includes(user.subteam)
        || channel.roles.includes(user.role);
}

export async function getVisibleAnnouncementChannel(channelId: string, user: User) {
    const channel = await db.query.announcementChannels.findFirst({
        where: and(eq(announcementChannels.id, channelId), eq(announcementChannels.deleted, false)),
    });
    return channel && canViewAnnouncementChannel(channel, user) ? channel : null;
}
