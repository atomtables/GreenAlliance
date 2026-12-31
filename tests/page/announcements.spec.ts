import { expect, test } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { announcementChannels, announcementMetadata, chats, messages, messagesReactions, users } from "../../src/lib/server/db/schema";
import { Permission } from "../../src/lib/types/types";
import { signin as signinPage, setAllUserPermissions } from "./util";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);
const permissions = [
    Permission.exist,
    Permission.ANNOUNCEMENTS,
    Permission.ANNOUNCEMENTS_CREATE,
    Permission.ANNOUNCEMENTS_MODERATE,
    Permission.announcement_reply,
    Permission.announcement_react,
];
let originalPermissions: number[] = [];
let channelId = "";
let channelChatId = "";
let announcementId = "";
const channelName = `Announcement toggle ${Date.now()}`;

async function signinRequest(request: any, baseURL: string | undefined) {
    const response = await request.post("/api/users/signin", {
        headers: {
            ...(baseURL ? { Origin: baseURL } : {}),
            "Content-Type": "application/x-www-form-urlencoded",
        },
        data: new URLSearchParams({
            username: process.env.MOD_USER!,
            password: process.env.MOD_PASS!,
        }).toString(),
    });
    if (!response.ok()) throw new Error("Could not sign in for announcement UI test");
}

test.describe("Announcement comments toggle UI (isolated)", () => {
    test.beforeAll(async ({ request, baseURL }) => {
        const [moderator] = await db.select({ permissions: users.permissions })
            .from(users).where(eq(users.username, process.env.MOD_USER!));
        originalPermissions = [...(moderator?.permissions ?? [])];
        await setAllUserPermissions(process.env.MOD_USER!, permissions);
        await signinRequest(request, baseURL);
        const channelResponse = await request.post("/api/announcements/channels", {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { name: channelName },
        });
        if (!channelResponse.ok()) throw new Error("Could not create channel for announcement UI test");
        const channel = await channelResponse.json();
        channelId = channel.channel.id;
        const postResponse = await request.post("/api/announcements", {
            headers: baseURL ? { Origin: baseURL } : undefined,
            multipart: { channelId, content: "Comments are enabled by default" },
        });
        if (!postResponse.ok()) throw new Error("Could not create announcement for UI test");
        announcementId = (await postResponse.json()).id;
        channelChatId = (await db.select().from(announcementChannels).where(eq(announcementChannels.id, channelId)))[0].chatId;
    });

    test.afterAll(async () => {
        if (channelChatId) {
            const messageRows = await db.select({ id: messages.id }).from(messages).where(eq(messages.chatId, channelChatId));
            const messageIds = messageRows.map((row) => row.id);
            if (messageIds.length > 0) {
                await db.delete(messagesReactions).where(inArray(messagesReactions.messageId, messageIds));
                await db.delete(announcementMetadata).where(inArray(announcementMetadata.messageId, messageIds));
                await db.delete(messages).where(inArray(messages.id, messageIds));
            }
            await db.delete(announcementChannels).where(eq(announcementChannels.id, channelId));
            await db.delete(chats).where(eq(chats.id, channelChatId));
        }
        await setAllUserPermissions(process.env.MOD_USER!, originalPermissions);
        await pool.end();
    });

    test("toggles comments off and back on for the announcement author", async ({ page }) => {
        await signinPage(page, process.env.MOD_USER, process.env.MOD_PASS);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));
        await page.goto("/messages/announcements");
        await page.getByRole("button", { name: channelName }).click();
        await expect(page.getByText("Comments are enabled by default")).toBeVisible();

        await page.getByRole("button", { name: "Turn comments off" }).click();
        await expect(page.getByText("New comments are off")).toBeVisible();
        const readCommentsEnabled = async () => page.evaluate(async (id) => {
            const response = await fetch(`/api/announcements/${id}/comments`);
            return (await response.json()).commentsEnabled;
        }, announcementId);
        expect(await readCommentsEnabled()).toBe(false);

        await page.getByRole("button", { name: "Turn comments on" }).click();
        await expect(page.getByRole("button", { name: "Comments", exact: true })).toBeVisible();
        expect(await readCommentsEnabled()).toBe(true);
    });
});
