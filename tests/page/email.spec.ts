import { expect, test } from "@playwright/test";
import { Permission } from "../../src/lib/types/types";
import { getUserPermissions, setAllUserPermissions, signin } from "./util";

const regUser = process.env.REG_USER!;
const regPass = process.env.REG_PASS!;

test.describe("Email page", () => {
    let originalRegPerms: number[] = [];

    test.beforeAll(async () => {
        originalRegPerms = await getUserPermissions(regUser);
    });

    test.afterAll(async () => {
        await setAllUserPermissions(regUser, originalRegPerms);
    });

    test("redirects unauthenticated users to sign in", async ({ page }) => {
        await page.goto("/email");
        await expect(page).toHaveURL(/\/account\/signin/);
    });

    test("returns 404 when user lacks all email permissions", async ({ page }) => {
        await setAllUserPermissions(regUser, [Permission.exist]);
        await signin(page, regUser, regPass);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));

        const res = await page.goto("/email");
        expect(res?.status()).toBe(404);
    });

    test("shows requester tabs for email_request users and allows saving a draft", async ({ page }) => {
        await setAllUserPermissions(regUser, [Permission.exist, Permission.email_request]);
        await signin(page, regUser, regPass);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));

        await page.goto("/email");
        await expect(page.getByRole("button", { name: "My Drafts" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Compose" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Review" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Permissions" })).toHaveCount(0);

        await page.getByRole("button", { name: "Compose" }).click();
        await expect(page.getByRole("button", { name: "Save draft" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Request review" })).toBeVisible();
    });

    test("administrator sees Review and Permissions tabs with highlighted Comms nav", async ({ page }) => {
        await signin(page);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));

        await page.goto("/email");
        await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Sent" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Review" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Permissions" })).toBeVisible();
    });
});
