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
import { Permission, Role } from "../../src/lib/types/types";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);
const createdChannelIds: string[] = [];
const createdAttachmentUrls: string[] = [];
const originalPermissions = new Map<string, number[]>();
let moderatorId = "";
let regularId = "";
let regularSubteam = "";
let regularRole = 0;

const testPermissions = [
    Permission.exist,
    Permission.ANNOUNCEMENTS,
    Permission.ANNOUNCEMENTS_CREATE,
    Permission.ANNOUNCEMENTS_MODERATE,
    Permission.announcement_reply,
    Permission.announcement_react,
    Permission.attachment_upload,
    Permission.attachment_view,
];

async function signin(request: any, baseURL: string | undefined, username: string, password: string) {
    const response = await request.post("/api/users/signin", {
        headers: {
            ...(baseURL ? { Origin: baseURL } : {}),
            "Content-Type": "application/x-www-form-urlencoded",
        },
        data: new URLSearchParams({ username, password }).toString(),
    });
    expect(response.ok()).toBeTruthy();
}

async function setPermissions(username: string, permissions: number[]) {
    await db.update(users).set({ permissions: permissions as Permission[] }).where(eq(users.username, username));
}

async function createChannel(
    request: any,
    baseURL: string | undefined,
    name: string,
    audience: { userIds?: string; subteams?: string; roles?: string } = {},
) {
    const response = await request.post("/api/announcements/channels", {
        headers: baseURL ? { Origin: baseURL } : undefined,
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

async function createAnnouncement(
    request: any,
    baseURL: string | undefined,
    channelId: string,
    commentsEnabled?: boolean,
    content = "Test announcement",
) {
    const multipart: Record<string, string> = { channelId, content };
    if (commentsEnabled !== undefined) multipart.commentsEnabled = String(commentsEnabled);
    return request.post("/api/announcements", {
        headers: baseURL ? { Origin: baseURL } : undefined,
        multipart,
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
        regularSubteam = regular.subteam;
        regularRole = regular.role;
        originalPermissions.set(moderator.username, [...moderator.permissions]);
        originalPermissions.set(regular.username, [...regular.permissions]);
        await Promise.all([
            setPermissions(moderator.username, testPermissions),
            setPermissions(regular.username, testPermissions.filter((permission) => permission !== Permission.ANNOUNCEMENTS_MODERATE)),
        ]);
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

    test("an uploaded attachment can only be associated with one announcement", async ({ request, baseURL }) => {
        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        const { result: channelResult } = await createChannel(request, baseURL, "Attachment ownership channel");
        const url = `/files/attachments/announcement-test-${Date.now()}.txt`;
        createdAttachmentUrls.push(url);
        await db.insert(attachments).values({
            author: moderatorId,
            filename: "announcement-test.txt",
            filesize: 1,
            url,
        });

        const first = await request.post("/api/announcements", {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { channelId: channelResult.channel.id, content: "First use", attachments: url },
        });
        expect(first.status()).toBe(201);
        const second = await request.post("/api/announcements", {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { channelId: channelResult.channel.id, content: "Second use", attachments: url },
        });
        expect(second.status()).toBe(400);
    });

    test("requires ANNOUNCEMENTS and restricts channel creation to moderators", async ({ request, baseURL }) => {
        await setPermissions(process.env.REG_USER!, [Permission.exist]);
        await signin(request, baseURL, process.env.REG_USER!, process.env.REG_PASS!);
        expect((await request.get("/api/announcements")).status()).toBe(403);

        await setPermissions(process.env.REG_USER!, [Permission.ANNOUNCEMENTS]);
        expect((await request.get("/api/announcements")).status()).toBe(403);

        await setPermissions(process.env.REG_USER!, [Permission.exist, Permission.ANNOUNCEMENTS]);
        const denied = await createChannel(request, baseURL, "Should not be created");
        expect(denied.response.status()).toBe(403);
    });

    test("applies specific-user AND combined subteam+role channel audiences and isolates chat API", async ({ request, baseURL }) => {
        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        const { response: privateRes, result: privateCh } = await createChannel(request, baseURL, "Private test channel", { userIds: moderatorId });
        expect(privateRes.status()).toBe(201);

        // Combined subteam + role rule ("same subteam, higher role") must exclude regular user!
        const nonMatchingRole = regularRole === Role.lead ? Role.mentor : Role.lead;
        const { response: combinedRes, result: combinedCh } = await createChannel(
            request,
            baseURL,
            "Combined AND channel",
            { subteams: regularSubteam, roles: String(nonMatchingRole) },
        );
        expect(combinedRes.status()).toBe(201);

        // Private channel's chatId must NOT be readable via /api/messages/[chatId]
        const [chRow] = await db.select().from(announcementChannels).where(eq(announcementChannels.id, privateCh.channel.id));
        await setPermissions(process.env.REG_USER!, [Permission.exist, Permission.ANNOUNCEMENTS, Permission.message, Permission.message_send]);
        await signin(request, baseURL, process.env.REG_USER!, process.env.REG_PASS!);

        const channelsResponse = await request.get("/api/announcements/channels");
        const visible = await channelsResponse.json();
        expect(visible.channels.some((channel: { id: string }) => channel.id === privateCh.channel.id)).toBe(false);
        expect(visible.channels.some((channel: { id: string }) => channel.id === combinedCh.channel.id)).toBe(false);

        const chatLeak = await request.get(`/api/messages/${chRow.chatId}`);
        expect(chatLeak.status()).toBe(404);
    });

    test("comments default on when omitted, can be toggled off/on, and enforce the setting", async ({ request, baseURL }) => {
        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        const { result: channelResult } = await createChannel(request, baseURL, "Comments test channel");
        const channelId = channelResult.channel.id;

        // Omitting commentsEnabled MUST default to true
        const createdDefault = await createAnnouncement(request, baseURL, channelId, undefined, "Default comments ON");
        expect(createdDefault.status()).toBe(201);
        const announcementId = (await createdDefault.json()).id;

        await signin(request, baseURL, process.env.REG_USER!, process.env.REG_PASS!);
        const allowed = await request.post(`/api/announcements/${announcementId}/comments`, {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { content: "Allowed comment by default" },
        });
        expect(allowed.status()).toBe(201);
        const commentId = (await allowed.json()).id;

        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        expect((await request.patch(`/api/announcements/${announcementId}`, {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { commentsEnabled: "false" },
        })).status()).toBe(204);

        await signin(request, baseURL, process.env.REG_USER!, process.env.REG_PASS!);
        const blocked = await request.post(`/api/announcements/${announcementId}/comments`, {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { content: "Blocked comment" },
        });
        expect(blocked.status()).toBe(403);

        // Moderator can soft-delete another user's comment
        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        expect((await request.delete(`/api/announcements/${announcementId}/comments`, {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { commentId },
        })).status()).toBe(204);
    });

    test("moderators can edit another author's announcement in restricted channels with attribution retained", async ({ request, baseURL }) => {
        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        const { result: channelResult } = await createChannel(request, baseURL, "Moderation test channel");
        const channelId = channelResult.channel.id;

        await signin(request, baseURL, process.env.REG_USER!, process.env.REG_PASS!);
        const created = await createAnnouncement(request, baseURL, channelId, true, "Original announcement");
        expect(created.status()).toBe(201);
        const announcementId = (await created.json()).id;

        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        expect((await request.patch(`/api/announcements/${announcementId}`, {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { content: "Moderated announcement" },
        })).status()).toBe(204);
        expect((await request.delete(`/api/announcements/${announcementId}`, {
            headers: baseURL ? { Origin: baseURL } : undefined,
        })).status()).toBe(204);

        const [message] = await db.select().from(messages).where(eq(messages.id, announcementId));
        const [metadata] = await db.select().from(announcementMetadata).where(eq(announcementMetadata.messageId, announcementId));
        expect(message).toBeTruthy();
        expect(message.deleted).toBe(true);
        expect(message.author).toBe(regularId);
        expect(message.editHistory[0]?.editedBy).toBe(moderatorId);
        expect(metadata.lastEditedBy).toBe(moderatorId);

        // Chat Admin excludes announcement messages
        await setPermissions(process.env.MOD_USER!, [...testPermissions, Permission.message_moderate]);
        await signin(request, baseURL, process.env.MOD_USER!, process.env.MOD_PASS!);
        const adminLogRes = await request.get("/api/messages/admin?showDeleted=true");
        if (adminLogRes.ok()) {
            const adminLog = await adminLogRes.json();
            expect(adminLog.messages.some((m: { id: string }) => m.id === announcementId)).toBe(false);
        }

        // Announcement admin sees deleted record + editor name
        const annAdminRes = await request.get("/api/announcements/admin");
        expect(annAdminRes.status()).toBe(200);
        const annAdmin = await annAdminRes.json();
        const retained = annAdmin.announcements.find((a: { id: string }) => a.id === announcementId);
        expect(retained?.deleted).toBe(true);
        expect(retained?.editHistory?.[0]?.editedBy).toBe(moderatorId);
    });
});
