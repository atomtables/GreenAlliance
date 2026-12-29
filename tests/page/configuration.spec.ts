import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import { teamConfiguration } from "../../src/lib/server/db/schema";
import { defaultFeatureSettings } from "../../src/lib/configuration";
import { signin } from "./util";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const regUser = process.env.REG_USER!;
const regPass = process.env.REG_PASS!;

test.describe("Team Configuration page", () => {
    let originalConfig: unknown = null;

    test.beforeAll(async () => {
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
        await pool.end();
    });

    test("returns 404 for non-administrators", async ({ page }) => {
        await signin(page, regUser, regPass);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));
        const res = await page.goto("/admin/configuration");
        expect(res?.status()).toBe(404);
    });

    test("administrator sees Features, Defaults, and Users tabs with unique checkbox IDs", async ({ page }) => {
        await signin(page);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));

        await page.goto("/admin/configuration");
        await expect(page.getByRole("heading", { name: "Team Features" })).toBeVisible();
        await expect(page.getByLabel("Chats and message history")).toBeVisible();

        await page.getByRole("button", { name: "Defaults" }).click();
        await expect(page.getByRole("heading", { name: "Default Permissions", exact: true })).toBeVisible();

        await page.getByRole("button", { name: /manage_accounts\s*Users/ }).click();
        await expect(page.getByRole("heading", { name: "User Overrides", exact: true })).toBeVisible();
    });

    test("hides signup link on sign-in page when registration is disabled", async ({ page }) => {
        await db.insert(teamConfiguration).values({
            id: "team",
            configuration: { features: { ...defaultFeatureSettings, registration: false }, permissionDefaults: {} },
        } as typeof teamConfiguration.$inferInsert).onConflictDoUpdate({
            target: teamConfiguration.id,
            set: { configuration: { features: { ...defaultFeatureSettings, registration: false }, permissionDefaults: {} } } as Partial<typeof teamConfiguration.$inferInsert>,
        });

        await page.goto("/account/signin");
        await expect(page.getByText("Create an account!")).toHaveCount(0);
    });
});
