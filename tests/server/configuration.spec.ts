import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import { teamConfiguration, users } from "../../src/lib/server/db/schema";
import { defaultFeatureSettings } from "../../src/lib/configuration";
import { Permission, Role } from "../../src/lib/types/types";
import { getUserPermissions, setAllUserPermissions } from "../page/util";
import { signin } from "./util";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const regUser = process.env.REG_USER!;
const regPass = process.env.REG_PASS!;
const modUser = process.env.MOD_USER!;
const modPass = process.env.MOD_PASS!;

test.describe("Team Configuration API", () => {
    let originalRegPerms: number[] = [];
    let originalConfig: unknown = null;

    test.beforeAll(async () => {
        originalRegPerms = await getUserPermissions(regUser);
        const [row] = await db.select().from(teamConfiguration).where(eq(teamConfiguration.id, "team")).limit(1);
        originalConfig = row?.configuration ?? null;
    });

    test.afterAll(async () => {
        if (originalConfig) {
            await db.update(teamConfiguration)
                .set({ configuration: originalConfig } as Partial<typeof teamConfiguration.$inferInsert>)
                .where(eq(teamConfiguration.id, "team"));
        } else {
            await db.delete(teamConfiguration).where(eq(teamConfiguration.id, "team"));
        }
        await setAllUserPermissions(regUser, originalRegPerms);
        await db.update(users)
            .set({ permissionsOverride: false } as Partial<typeof users.$inferInsert>)
            .where(eq(users.username, regUser));
        await pool.end();
    });

    test("restricts configuration API to administrators (404 otherwise)", async ({ playwright, baseURL }) => {
        const anonCtx = await playwright.request.newContext({ baseURL });
        const regCtx = await playwright.request.newContext({ baseURL });
        try {
            expect((await anonCtx.put("/api/admin/configuration", { data: { action: "saveFeatures" } })).status()).toBe(404);
            await signin(regCtx, regUser, regPass);
            expect((await regCtx.put("/api/admin/configuration", { data: { action: "saveFeatures" } })).status()).toBe(404);
        } finally {
            await anonCtx.dispose();
            await regCtx.dispose();
        }
    });

    test("whitelists feature keys and enforces userDirectory/messageAttachments/registration toggles", async ({ request }) => {
        await signin(request, modUser, modPass);

        // Toggle off userDirectory, messageAttachments, registration + pass bogus extra key
        const saveRes = await request.put("/api/admin/configuration", {
            data: {
                action: "saveFeatures",
                features: {
                    ...defaultFeatureSettings,
                    userDirectory: false,
                    messageAttachments: false,
                    registration: false,
                    bogusExtraKey: true,
                },
            },
        });
        expect(saveRes.status()).toBe(200);
        const saved = await saveRes.json();
        expect("bogusExtraKey" in saved.configuration.features).toBe(false);

        // Disabled API returns JSON 404
        const dirRes = await request.get("/api/users/list");
        expect(dirRes.status()).toBe(404);
        expect((await dirRes.json()).error).toBe("Not Found");

        // Encoded / traversal path to attachments is still blocked
        expect((await request.get("/files/%61ttachments/test.txt")).status()).toBe(404);
        expect((await request.get("/files/files/../attachments/test.txt")).status()).toBe(404);
        expect((await request.post("/upload/attachments")).status()).toBe(404);

        // /messages/chat still loads cleanly when userDirectory is disabled!
        const chatPage = await request.get("/messages/chat");
        expect(chatPage.status()).toBe(200);

        // Restore all features
        const restoreRes = await request.put("/api/admin/configuration", {
            data: { action: "saveFeatures", features: defaultFeatureSettings },
        });
        expect(restoreRes.status()).toBe(200);
    });

    test("prevents self-demotion and preserves per-user overrides during bulk updates", async ({ request }) => {
        await signin(request, modUser, modPass);
        const [mod] = await db.select().from(users).where(eq(users.username, modUser));
        const [reg] = await db.select().from(users).where(eq(users.username, regUser));

        // Self-demotion blocked
        const demoteRes = await request.put("/api/admin/configuration", {
            data: {
                action: "saveUser",
                userId: mod.id,
                role: Role.member,
                useDefault: false,
                permissions: [Permission.exist],
            },
        });
        expect(demoteRes.status()).toBe(400);

        // Set override on regUser
        const overrideRes = await request.put("/api/admin/configuration", {
            data: {
                action: "saveUser",
                userId: reg.id,
                role: reg.role,
                useDefault: false,
                permissions: [Permission.exist, Permission.calendar],
            },
        });
        expect(overrideRes.status()).toBe(200);

        // Mismatched affectedUserIds triggers 409 conflict
        const conflictRes = await request.put("/api/admin/configuration", {
            data: {
                action: "saveDefault",
                subteam: reg.subteam,
                role: reg.role,
                permissions: [Permission.exist, Permission.users],
                applyToExisting: true,
                affectedUserIds: [reg.id],
            },
        });
        expect(conflictRes.status()).toBe(409);

        // Override user remains untouched
        expect(await getUserPermissions(regUser)).toEqual([Permission.exist, Permission.calendar]);
    });
});
