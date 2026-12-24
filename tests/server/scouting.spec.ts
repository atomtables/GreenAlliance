import { expect, test } from "@playwright/test";

test.describe("Scouting permission checks", () => {
    test("requires authentication to read event data", async ({ request }) => {
        const response = await request.get("/api/scouting/events");
        expect(response.status()).toBe(401);
    });

    test("requires authentication to create a scouting form", async ({ request }) => {
        const response = await request.post("/api/scouting/forms", {
            data: {
                title: "Unauthorized form",
                description: "",
                questions: [],
            },
        });
        expect(response.status()).toBe(401);
    });

    test("requires authentication to submit match notes", async ({ request }) => {
        const response = await request.post("/api/scouting/notes", {
            data: {
                id: "00000000-0000-4000-8000-000000000000",
                eventKey: "2026example",
                matchKey: "2026example_qm1",
                teamNumber: "1",
                content: "Unauthorized note",
            },
        });
        expect(response.status()).toBe(401);
    });
});
