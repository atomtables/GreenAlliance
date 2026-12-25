import { expect, test } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
    announcementChannels,
    announcementMetadata,
    attachments,
    chats,
    messages,
    messagesReactions,
    users,
} from "../../src/lib/server/db/schema";
import { Permission } from "../../src/lib/types/types";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);
const createdChannelIds: string[] = [];
const createdAttachmentUrls: string[] = [];
const originalPermissions = new Map<string, number[]>();
let moderatorId = "";
let regularId = "";
const testPermissions = [
    Permission.exist,
    Permission.ANNOUNCEMENTS,
    Permission.ANNOUNCEMENTS_CREATE,
    Permission.ANNOUNCEMENTS_MODERATE,
    Permission.announcement_reply,
    Permission.announcement_react,
    Permission.attachment_upload,
];

async function signin(request: any, username: string, password: string) {
    const response = await request.post("/api/users/signin", {
        headers: {
            Origin: "http://localhost:4173",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        data: new URLSearchParams({ username, password }).toString(),
    });
    expect(response.ok()).toBeTruthy();
}

async function setPermissions(username: string, permissions: number[]) {
    await db.update(users).set({ permissions: permissions as Permission[] }).where(eq(users.username, username));
}

async function createChannel(request: any, name: string, audience: { userIds?: string; subteams?: string; roles?: string } = {}) {
    const response = await request.post("/api/announcements/channels", {
        headers: { Origin: "http://localhost:4173" },
        multipart: {
            name,
            userIds: audience.userIds ?? "",
            subteams: audience.subteams ?? "",
            roles: audience.roles ?? "",
        },
    });
    const result = await response.json();
    if (response.ok()) createdChannelIds.push(result.channel.id);
    return { response, result };
}

async function createAnnouncement(request: any, channelId: string, commentsEnabled = true, content = "Test announcement") {
    return request.post("/api/announcements", {
        headers: { Origin: "http://localhost:4173" },
        multipart: { channelId, content, commentsEnabled: String(commentsEnabled) },
    });
}

test.describe("Announcement subsystem (isolated)", () => {
    test.beforeAll(async () => {
        const [moderator, regular] = await Promise.all([
            db.select().from(users).where(eq(users.username, process.env.MOD_USER!)).then((rows) => rows[0]),
            db.select().from(users).where(eq(users.username, process.env.REG_USER!)).then((rows) => rows[0]),
        ]);
        if (!moderator || !regular) throw new Error("Announcement tests require MOD_USER and REG_USER fixtures");
        moderatorId = moderator.id;
        regularId = regular.id;
        originalPermissions.set(moderator.username, [...moderator.permissions]);
        originalPermissions.set(regular.username, [...regular.permissions]);
        await Promise.all([
            setPermissions(moderator.username, testPermissions),
            setPermissions(regular.username, testPermissions.filter((permission) => permission !== Permission.ANNOUNCEMENTS_MODERATE)),
        ]);
    });

    test("an uploaded attachment can only be associated with one announcement", async ({ request }) => {
        await signin(request, process.env.MOD_USER, process.env.MOD_PASS);
        const { result: channelResult } = await createChannel(request, "Attachment ownership channel");
        const url = `/files/attachments/announcement-test-${Date.now()}.txt`;
        createdAttachmentUrls.push(url);
        await db.insert(attachments).values({
            author: moderatorId,
            filename: "announcement-test.txt",
            filesize: 1,
            url,
        });

        const first = await request.post("/api/announcements", {
            headers: { Origin: "http://localhost:4173" },
            multipart: { channelId: channelResult.channel.id, content: "First use", attachments: url },
        });
        expect(first.status()).toBe(201);
        const second = await request.post("/api/announcements", {
            headers: { Origin: "http://localhost:4173" },
            multipart: { channelId: channelResult.channel.id, content: "Second use", attachments: url },
        });
        expect(second.status()).toBe(400);
    });

    test.afterAll(async () => {
        const channelRows = createdChannelIds.length > 0
            ? await db.select().from(announcementChannels).where(inArray(announcementChannels.id, createdChannelIds))
            : [];
        const chatIds = channelRows.map((channel) => channel.chatId);
        if (createdAttachmentUrls.length > 0) {
            await db.delete(attachments).where(inArray(attachments.url, createdAttachmentUrls));
        }
        const messageRows = chatIds.length > 0
            ? await db.select({ id: messages.id }).from(messages).where(inArray(messages.chatId, chatIds))
            : [];
        const messageIds = messageRows.map((message) => message.id);
        if (messageIds.length > 0) {
            await db.delete(messagesReactions).where(inArray(messagesReactions.messageId, messageIds));
            await db.delete(announcementMetadata).where(inArray(announcementMetadata.messageId, messageIds));
            await db.delete(messages).where(inArray(messages.id, messageIds));
        }
        if (createdChannelIds.length > 0) {
            await db.delete(announcementChannels).where(inArray(announcementChannels.id, createdChannelIds));
            await db.delete(chats).where(inArray(chats.id, chatIds));
        }
        for (const [username, permissions] of originalPermissions) {
            await setPermissions(username, permissions);
        }
        await pool.end();
    });

    test.afterEach(async () => {
        await Promise.all([
            setPermissions(process.env.MOD_USER!, testPermissions),
            setPermissions(process.env.REG_USER!, testPermissions.filter((permission) => permission !== Permission.ANNOUNCEMENTS_MODERATE)),
        ]);
    });

    test("requires ANNOUNCEMENTS and restricts channel creation to moderators", async ({ request }) => {
        await setPermissions(process.env.REG_USER!, [Permission.exist]);
        await signin(request, process.env.REG_USER, process.env.REG_PASS);
        expect((await request.get("/api/announcements")).status()).toBe(403);

        await setPermissions(process.env.REG_USER!, [Permission.ANNOUNCEMENTS]);
        expect((await request.get("/api/announcements")).status()).toBe(403);

        await setPermissions(process.env.REG_USER!, [Permission.exist, Permission.ANNOUNCEMENTS]);
        const denied = await createChannel(request, "Should not be created");
        expect(denied.response.status()).toBe(403);
    });

    test("applies specific-user channel audiences", async ({ request }) => {
        await signin(request, process.env.MOD_USER, process.env.MOD_PASS);
        const { response, result } = await createChannel(request, "Private test channel", { userIds: moderatorId });
        expect(response.status()).toBe(201);

        await signin(request, process.env.REG_USER, process.env.REG_PASS);
        const channelsResponse = await request.get("/api/announcements/channels");
        const visible = await channelsResponse.json();
        expect(visible.channels.some((channel: { id: string }) => channel.id === result.channel.id)).toBe(false);
    });

    test("comments default on, can be toggled off/on, and enforce the setting", async ({ request }) => {
        await signin(request, process.env.MOD_USER, process.env.MOD_PASS);
        const { result: channelResult } = await createChannel(request, "Comments test channel");
        const channelId = channelResult.channel.id;
        const created = await createAnnouncement(request, channelId, false);
        expect(created.status()).toBe(201);
        const announcementId = (await created.json()).id;

        await signin(request, process.env.REG_USER, process.env.REG_PASS);
        const blocked = await request.post(`/api/announcements/${announcementId}/comments`, {
            headers: { Origin: "http://localhost:4173" },
            multipart: { content: "Should be blocked" },
        });
        expect(blocked.status()).toBe(403);

        await signin(request, process.env.MOD_USER, process.env.MOD_PASS);
        expect((await request.patch(`/api/announcements/${announcementId}`, {
            headers: { Origin: "http://localhost:4173" },
            multipart: { commentsEnabled: "true" },
        })).status()).toBe(204);

        await signin(request, process.env.REG_USER, process.env.REG_PASS);
        const allowed = await request.post(`/api/announcements/${announcementId}/comments`, {
            headers: { Origin: "http://localhost:4173" },
            multipart: { content: "Allowed comment" },
        });
        expect(allowed.status()).toBe(201);

        await signin(request, process.env.MOD_USER, process.env.MOD_PASS);
        expect((await request.patch(`/api/announcements/${announcementId}`, {
            headers: { Origin: "http://localhost:4173" },
            multipart: { commentsEnabled: "false" },
        })).status()).toBe(204);
        await signin(request, process.env.REG_USER, process.env.REG_PASS);
        const blockedAgain = await request.post(`/api/announcements/${announcementId}/comments`, {
            headers: { Origin: "http://localhost:4173" },
            multipart: { content: "Blocked again" },
        });
        expect(blockedAgain.status()).toBe(403);
    });

    test("moderators can edit another author's announcement and deletion is retained", async ({ request }) => {
        await signin(request, process.env.MOD_USER, process.env.MOD_PASS);
        const { result: channelResult } = await createChannel(request, "Moderation test channel");
        const channelId = channelResult.channel.id;

        await signin(request, process.env.REG_USER, process.env.REG_PASS);
        const created = await createAnnouncement(request, channelId, true, "Original announcement");
        expect(created.status()).toBe(201);
        const announcementId = (await created.json()).id;

        await signin(request, process.env.MOD_USER, process.env.MOD_PASS);
        expect((await request.patch(`/api/announcements/${announcementId}`, {
            headers: { Origin: "http://localhost:4173" },
            multipart: { content: "Moderated announcement" },
        })).status()).toBe(204);
        expect((await request.delete(`/api/announcements/${announcementId}`, {
            headers: { Origin: "http://localhost:4173" },
        })).status()).toBe(204);

        const [message] = await db.select().from(messages).where(eq(messages.id, announcementId));
        const [metadata] = await db.select().from(announcementMetadata).where(eq(announcementMetadata.messageId, announcementId));
        expect(message).toBeTruthy();
        expect(message.deleted).toBe(true);
        expect(message.author).toBe(regularId);
        expect(metadata.lastEditedBy).toBe(moderatorId);
    });
});
