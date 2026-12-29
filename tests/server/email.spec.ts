import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import { emailSendRequests, users } from "../../src/lib/server/db/schema";
import { Permission } from "../../src/lib/types/types";
import { getUserPermissions, setAllUserPermissions } from "../page/util";
import { signin } from "./util";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const regUser = process.env.REG_USER!;
const regPass = process.env.REG_PASS!;
const modUser = process.env.MOD_USER!;
const modPass = process.env.MOD_PASS!;

test.describe("Email API", () => {
    let originalRegPerms: number[] = [];
    const createdRequestIds: string[] = [];

    test.beforeAll(async () => {
        originalRegPerms = await getUserPermissions(regUser);
    });

    test.afterAll(async () => {
        for (const id of createdRequestIds) {
            await db.delete(emailSendRequests).where(eq(emailSendRequests.id, id));
        }
        await setAllUserPermissions(regUser, originalRegPerms);
        await pool.end();
    });

    test("unauthenticated requests return 401 across email endpoints", async ({ request }) => {
        expect((await request.get("/api/email?folder=inbox")).status()).toBe(401);
        expect((await request.post("/api/email", { data: { action: "send" } })).status()).toBe(401);
        expect((await request.get("/api/email/1?folder=inbox")).status()).toBe(401);
        expect((await request.delete("/api/email/1?folder=inbox")).status()).toBe(401);
        expect((await request.get("/api/email/reviews")).status()).toBe(401);
        expect((await request.post("/api/email/reviews", { data: {} })).status()).toBe(401);
        expect((await request.get("/api/email/permissions")).status()).toBe(401);
        expect((await request.put("/api/email/permissions", { data: {} })).status()).toBe(401);
    });

    test("users without email permissions receive 403", async ({ request }) => {
        await setAllUserPermissions(regUser, [Permission.exist]);
        await signin(request, regUser, regPass);

        expect((await request.get("/api/email?folder=inbox")).status()).toBe(403);
        expect((await request.post("/api/email", {
            data: { action: "request", to: "team@example.com", subject: "Test", body: "Hello" },
        })).status()).toBe(403);
        expect((await request.post("/api/email", {
            data: { action: "send", to: "bad", subject: "", body: "" },
        })).status()).toBe(403);
        expect((await request.get("/api/email/reviews")).status()).toBe(403);
        expect((await request.get("/api/email/permissions")).status()).toBe(403);
    });

    test("draft, update, submit for review, and decline lifecycle works", async ({ playwright, baseURL }) => {
        const regCtx = await playwright.request.newContext({ baseURL });
        const modCtx = await playwright.request.newContext({ baseURL });
        try {
            await setAllUserPermissions(regUser, [Permission.exist, Permission.email_request]);
            await signin(regCtx, regUser, regPass);
            await signin(modCtx, modUser, modPass);

            // Reject control characters / header injection
            const injected = await regCtx.post("/api/email", {
                data: {
                    action: "request",
                    to: "team@example.com",
                    subject: "Hello\r\nBcc: evil@example.com",
                    body: "Body",
                },
            });
            expect(injected.status()).toBe(400);

            // Save draft (incomplete fields allowed for draft)
            const draftRes = await regCtx.post("/api/email", {
                data: {
                    action: "draft",
                    to: "team@example.com",
                    subject: "Draft Subject",
                    body: "Draft body",
                },
            });
            expect(draftRes.status()).toBe(201);
            const draftData = await draftRes.json();
            createdRequestIds.push(draftData.id);
            expect(draftData.status).toBe("draft");

            // Requester can view own draft in ?scope=mine
            const mineRes = await regCtx.get("/api/email/reviews?scope=mine");
            expect(mineRes.status()).toBe(200);
            const mine = await mineRes.json();
            expect(mine.requests.some((r: { id: string; status: string }) => r.id === draftData.id && r.status === "draft")).toBe(true);

            // Requester cannot see global review queue
            expect((await regCtx.get("/api/email/reviews")).status()).toBe(403);

            // Submit draft for review
            const submitRes = await regCtx.post("/api/email/reviews", {
                data: {
                    id: draftData.id,
                    action: "submit_draft",
                    to: "team@example.com",
                    subject: "Final Subject",
                    body: "Final body",
                },
            });
            expect(submitRes.status()).toBe(200);

            // Reviewer sees pending request and declines with reason
            const queueRes = await modCtx.get("/api/email/reviews");
            expect(queueRes.status()).toBe(200);
            const queue = await queueRes.json();
            expect(queue.requests.some((r: { id: string; status: string }) => r.id === draftData.id && r.status === "pending")).toBe(true);

            const declineRes = await modCtx.post("/api/email/reviews", {
                data: {
                    id: draftData.id,
                    action: "decline",
                    declineReason: "Please revise tone",
                },
            });
            expect(declineRes.status()).toBe(200);

            const historyRes = await modCtx.get("/api/email/reviews?includeHistory=true");
            const history = await historyRes.json();
            const declined = history.requests.find((r: { id: string }) => r.id === draftData.id);
            expect(declined?.status).toBe("declined");
            expect(declined?.declineReason).toBe("Please revise tone");
        } finally {
            await regCtx.dispose();
            await modCtx.dispose();
        }
    });

    test("UID validation rejects malformed UIDs", async ({ request }) => {
        await signin(request, modUser, modPass);
        expect((await request.get("/api/email/1e2?folder=inbox")).status()).toBe(400);
        expect((await request.get("/api/email/0x10?folder=inbox")).status()).toBe(400);
        expect((await request.delete("/api/email/999999999999?folder=inbox")).status()).toBe(400);
    });

    test("admin email permissions update preserves unrelated permissions", async ({ request }) => {
        await setAllUserPermissions(regUser, [Permission.exist, Permission.calendar, Permission.message]);
        await signin(request, modUser, modPass);

        const [target] = await db.select({ id: users.id }).from(users).where(eq(users.username, regUser));
        expect(target).toBeTruthy();

        const putRes = await request.put("/api/email/permissions", {
            data: {
                userId: target.id,
                emailPermissions: { read: true, send: false, request: true, delete: false },
            },
        });
        expect(putRes.status()).toBe(200);

        const updatedPerms = await getUserPermissions(regUser);
        expect(updatedPerms).toContain(Permission.exist);
        expect(updatedPerms).toContain(Permission.calendar);
        expect(updatedPerms).toContain(Permission.message);
        expect(updatedPerms).toContain(Permission.email);
        expect(updatedPerms).toContain(Permission.email_request);
        expect(updatedPerms).not.toContain(Permission.email_send);
        expect(updatedPerms).not.toContain(Permission.email_delete);
    });
});
