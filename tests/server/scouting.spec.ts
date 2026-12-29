import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import crypto from "node:crypto";
import { scoutingForms, scoutingMedia, scoutingNotes, scoutingPlans, scoutingSubmissions } from "../../src/lib/server/db/schema";
import { Permission } from "../../src/lib/types/types";
import { getUserPermissions, setAllUserPermissions } from "../page/util";
import { signin } from "./util";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const regUser = process.env.REG_USER!;
const regPass = process.env.REG_PASS!;
const modUser = process.env.MOD_USER!;
const modPass = process.env.MOD_PASS!;

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
);

test.describe("Scouting API", () => {
    let originalRegPerms: number[] = [];
    const createdForms: string[] = [];
    const createdSubmissions: string[] = [];
    const createdNotes: string[] = [];
    const createdPlans: string[] = [];
    const createdMedia: string[] = [];

    test.beforeAll(async () => {
        originalRegPerms = await getUserPermissions(regUser);
    });

    test.afterAll(async () => {
        for (const id of createdSubmissions) await db.delete(scoutingSubmissions).where(eq(scoutingSubmissions.id, id));
        for (const id of createdNotes) await db.delete(scoutingNotes).where(eq(scoutingNotes.id, id));
        for (const id of createdPlans) await db.delete(scoutingPlans).where(eq(scoutingPlans.id, id));
        for (const id of createdMedia) await db.delete(scoutingMedia).where(eq(scoutingMedia.id, id));
        for (const id of createdForms) await db.delete(scoutingForms).where(eq(scoutingForms.id, id));
        await setAllUserPermissions(regUser, originalRegPerms);
        await pool.end();
    });

    test("requires authentication for scouting endpoints", async ({ request }) => {
        expect((await request.get("/api/scouting/events")).status()).toBe(401);
        expect((await request.post("/api/scouting/forms", { data: {} })).status()).toBe(401);
        expect((await request.post("/api/scouting/notes", { data: {} })).status()).toBe(401);
        expect((await request.delete(`/api/scouting/notes?id=${crypto.randomUUID()}`)).status()).toBe(401);
        expect((await request.delete("/api/scouting/notes?id=bad")).status()).toBe(401);
    });

    test("enforces scouting permission matrix for regular users", async ({ request }) => {
        await signin(request, regUser, regPass);

        // No scouting permissions -> 403
        await setAllUserPermissions(regUser, [Permission.exist]);
        expect((await request.get("/api/scouting/forms")).status()).toBe(403);
        expect((await request.get("/api/scouting/admin")).status()).toBe(403);

        // View only -> GET allowed, mutations/admin/export denied
        await setAllUserPermissions(regUser, [Permission.exist, Permission.scouting]);
        expect((await request.get("/api/scouting/forms")).status()).toBe(200);
        expect((await request.post("/api/scouting/forms", { data: {} })).status()).toBe(403);
        expect((await request.post("/api/scouting/notes", { data: {} })).status()).toBe(403);
        expect((await request.get("/api/scouting/export")).status()).toBe(403);
        expect((await request.get("/api/scouting/admin")).status()).toBe(403);

        // Manage -> can CRUD forms & export active, cannot includeDeleted or view admin
        await setAllUserPermissions(regUser, [Permission.exist, Permission.scouting_manage]);
        expect((await request.get("/api/scouting/export")).status()).toBe(200);
        expect((await request.get("/api/scouting/export?includeDeleted=true")).status()).toBe(403);
        expect((await request.get("/api/scouting/admin")).status()).toBe(403);

        // Banned user (no Permission.exist) denied even with scouting_moderate
        await setAllUserPermissions(regUser, [Permission.scouting_moderate]);
        expect((await request.get("/api/scouting/forms")).status()).toBe(403);
    });

    test("validates optional dropdowns, malformed plans, ownership, and soft-delete retention", async ({ playwright, baseURL }) => {
        const modCtx = await playwright.request.newContext({ baseURL });
        const regCtx = await playwright.request.newContext({ baseURL });
        try {
            await setAllUserPermissions(regUser, [Permission.exist, Permission.scouting_perform]);
            await signin(modCtx, modUser, modPass);
            await signin(regCtx, regUser, regPass);

            // Create form with optional dropdown
            const qId = crypto.randomUUID();
            const formRes = await modCtx.post("/api/scouting/forms", {
                data: {
                    title: "Test Scouting Form",
                    description: "Form desc",
                    questions: [{ id: qId, label: "Intake", type: "dropdown", required: false, options: ["Ground", "Source"] }],
                },
            });
            expect(formRes.status()).toBe(201);
            const form = await formRes.json();
            createdForms.push(form.id);

            // Optional dropdown submitted with empty string "" succeeds
            const subId = crypto.randomUUID();
            createdSubmissions.push(subId);
            const subRes = await regCtx.post("/api/scouting/submissions", {
                data: { id: subId, formId: form.id, eventKey: "2026test", teamNumber: "254", answers: { [qId]: "" } },
            });
            expect(subRes.status()).toBe(201);

            // Cross-user submission idempotency collision returns 409
            const collisionRes = await modCtx.post("/api/scouting/submissions", {
                data: { id: subId, formId: form.id, eventKey: "2026test", teamNumber: "254", answers: {} },
            });
            expect(collisionRes.status()).toBe(409);

            // Malformed plan with points: [null] returns 400 (not 500)
            const badPlanRes = await regCtx.post("/api/scouting/plans", {
                data: {
                    eventKey: "2026test",
                    matchKey: "2026test_qm1",
                    fieldImage: "/scouting/example-field.svg",
                    robots: [],
                    obstacles: [],
                    annotations: [{ tool: "pen", color: "#ff0000", points: [null] }],
                },
            });
            expect(badPlanRes.status()).toBe(400);

            // Valid plan created by regUser
            const planRes = await regCtx.post("/api/scouting/plans", {
                data: {
                    eventKey: "2026test",
                    matchKey: "2026test_qm1",
                    fieldImage: "/scouting/example-field.svg",
                    robots: [{ teamNumber: "254", alliance: "red", x: 0.2, y: 0.5 }],
                    obstacles: [],
                    annotations: [],
                },
            });
            expect(planRes.status()).toBe(201);
            const plan = await planRes.json();
            createdPlans.push(plan.id);

            // Moderator can update & soft-delete plan
            const modUpdate = await modCtx.post("/api/scouting/plans", {
                data: {
                    id: plan.id,
                    eventKey: "2026test",
                    matchKey: "2026test_qm1",
                    fieldImage: "/scouting/example-field.svg",
                    robots: [{ teamNumber: "254", alliance: "red", x: 0.4, y: 0.5 }],
                    obstacles: ["bump"],
                    annotations: [],
                },
            });
            expect(modUpdate.status()).toBe(200);

            // Upload media and confirm direct /files/scouting/ bypass is blocked
            const uploadRes = await regCtx.post("/api/scouting/upload", {
                multipart: { file: { name: "bot.png", mimeType: "image/png", buffer: TINY_PNG } },
            });
            expect(uploadRes.status()).toBe(201);
            const uploaded = await uploadRes.json();
            createdMedia.push(uploaded.id);

            expect((await regCtx.get(`/files/scouting/${uploaded.id}.png`)).status()).toBe(403);
            expect((await regCtx.get(`/api/scouting/media/${uploaded.id}`)).status()).toBe(200);

            // Soft-delete media: regular view gets 404, moderator with includeDeleted=true gets 200
            expect((await modCtx.delete(`/api/scouting/media/${uploaded.id}`)).status()).toBe(200);
            expect((await regCtx.get(`/api/scouting/media/${uploaded.id}`)).status()).toBe(404);
            expect((await regCtx.get(`/api/scouting/media/${uploaded.id}?includeDeleted=true`)).status()).toBe(404);
            expect((await modCtx.get(`/api/scouting/media/${uploaded.id}?includeDeleted=true`)).status()).toBe(200);

            // Admin payload includes creator username on forms and deleted media
            const adminRes = await modCtx.get("/api/scouting/admin");
            expect(adminRes.status()).toBe(200);
            const adminData = await adminRes.json();
            expect(adminData.forms.some((entry: any) => entry.item?.id === form.id && entry.username === modUser)).toBe(true);
            expect(adminData.media.some((entry: any) => entry.item?.id === uploaded.id && entry.item?.deleted === true)).toBe(true);

            // Non-moderator export strips internal filePath
            await setAllUserPermissions(regUser, [Permission.exist, Permission.scouting_manage]);
            const expRes = await regCtx.get("/api/scouting/export");
            expect(expRes.status()).toBe(200);
            const expData = await expRes.json();
            expect(expData.media.every((item: any) => !("filePath" in item))).toBe(true);

            // AI capability check works cleanly even when env keys are empty/unset
            const capRes = await modCtx.get("/api/scouting/ai?capabilities=true");
            expect(capRes.status()).toBe(200);
            expect(typeof (await capRes.json()).enabled).toBe("boolean");

            // Note soft-delete retains row and prevents non-owner delete
            const noteId = crypto.randomUUID();
            createdNotes.push(noteId);
            const noteRes = await modCtx.post("/api/scouting/notes", {
                data: { id: noteId, eventKey: "2026test", matchKey: "2026test_qm1", teamNumber: "254", content: "Fast cycle" },
            });
            expect(noteRes.status()).toBe(201);
            await setAllUserPermissions(regUser, [Permission.exist, Permission.scouting_perform]);
            expect((await regCtx.delete(`/api/scouting/notes?id=${noteId}`)).status()).toBe(403);
            expect((await modCtx.delete(`/api/scouting/notes?id=${noteId}`)).status()).toBe(200);
        } finally {
            await modCtx.dispose();
            await regCtx.dispose();
        }
    });
});
