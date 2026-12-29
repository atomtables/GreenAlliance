import { expect, test } from "@playwright/test";
import { Permission } from "../../src/lib/types/types";
import { getUserPermissions, setAllUserPermissions, signin } from "./util";

const regUser = process.env.REG_USER!;
const regPass = process.env.REG_PASS!;

test.describe("Scouting pages", () => {
    let originalRegPerms: number[] = [];

    test.beforeAll(async () => {
        originalRegPerms = await getUserPermissions(regUser);
    });

    test.afterAll(async () => {
        await setAllUserPermissions(regUser, originalRegPerms);
    });

    test("redirects users without scouting permissions away from /scouting", async ({ page }) => {
        await setAllUserPermissions(regUser, [Permission.exist]);
        await signin(page, regUser, regPass);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));

        await page.goto("/scouting/team-data");
        await expect(page).toHaveURL(/\/home\?nopermission=true/);
    });

    test("scouting manager can open Team Data form builder even when TBA is unconfigured", async ({ page }) => {
        await setAllUserPermissions(regUser, [Permission.exist, Permission.scouting_manage]);
        await signin(page, regUser, regPass);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));

        await page.goto("/scouting/team-data");
        await expect(page.getByRole("heading", { name: "Scouting Forms" })).toBeVisible();
        await page.getByRole("button", { name: "Create Form" }).click();
        await page.getByRole("button", { name: "Add Short Answer" }).click();
        await expect(page.getByRole("heading", { name: "New Form" })).toBeVisible();
    });

    test("administrator can access Scouting Admin panel and switch categories", async ({ page }) => {
        await signin(page);
        await page.waitForURL((url) => !url.pathname.includes("/account/signin"));

        await page.goto("/scouting/admin");
        await expect(page.getByRole("heading", { name: "Scouting Administration" })).toBeVisible();
        await page.getByRole("button", { name: /Uploaded Images/ }).click();
        await expect(page.getByRole("heading", { name: "Uploaded Images" })).toBeVisible();
    });
});
