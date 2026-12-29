import type { RequestHandler } from "./$types";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { sendMail } from "$lib/server/email";
import { db } from "$lib/server/db";
import { emailSendRequests, users } from "$lib/server/db/schema";
import { Permission } from "$lib/types/types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;
const VALID_ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const parseDraftUpdate = (raw: Record<string, unknown>, allowEmpty: boolean) => {
    const toRaw = typeof raw.to === "string" ? raw.to.trim() : "";
    const recipients = toRaw ? toRaw.split(",").map((address) => address.trim()).filter(Boolean) : [];
    const subject = typeof raw.subject === "string" ? raw.subject.trim() : "";
    const text = typeof raw.body === "string" ? raw.body : "";
    if (CONTROL_CHARS.test(toRaw) || CONTROL_CHARS.test(subject)) return null;
    if (toRaw.length > 2000 || recipients.length > 20 || subject.length > 255 || text.length > 50_000) return null;
    if (recipients.some((address) => address.length > 254 || !VALID_ADDRESS.test(address))) return null;
    if (!allowEmpty && (recipients.length === 0 || !subject || !text.trim())) return null;
    return { to: recipients.join(", "), subject, text };
};

export const GET: RequestHandler = async ({ locals, url }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    const scope = url.searchParams.get("scope");

    if (scope === "mine") {
        if (!RequiresPermissions(locals, [Permission.exist, Permission.email_request])) {
            return Response.json({ error: "Insufficient permissions" }, { status: 403 });
        }
        try {
            const requests = await db
                .select({
                    id: emailSendRequests.id,
                    to: emailSendRequests.to,
                    subject: emailSendRequests.subject,
                    body: emailSendRequests.body,
                    requestedAt: emailSendRequests.requestedAt,
                    reviewedAt: emailSendRequests.reviewedAt,
                    sentAt: emailSendRequests.sentAt,
                    status: emailSendRequests.status,
                    declineReason: emailSendRequests.declineReason,
                })
                .from(emailSendRequests)
                .where(eq(emailSendRequests.requesterId, locals.user.id))
                .orderBy(desc(emailSendRequests.requestedAt));
            return Response.json({ requests });
        } catch (error) {
            console.error("[GET /api/email/reviews?scope=mine]", error);
            return Response.json({ error: "Unable to load your email requests" }, { status: 500 });
        }
    }

    if (!RequiresPermissions(locals, [Permission.exist, Permission.email_send])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    try {
        await db.update(emailSendRequests)
            .set({ status: "uncertain" } as Partial<typeof emailSendRequests.$inferInsert>)
            .where(and(
                eq(emailSendRequests.status, "sending"),
                lt(emailSendRequests.reviewedAt, new Date(Date.now() - 5 * 60 * 1000)),
            ));

        const includeHistory = url.searchParams.get("includeHistory") === "true";
        const statuses = includeHistory
            ? ["pending", "uncertain", "sent", "declined"]
            : ["pending", "uncertain"];

        const requests = await db
            .select({
                id: emailSendRequests.id,
                to: emailSendRequests.to,
                subject: emailSendRequests.subject,
                body: emailSendRequests.body,
                requestedAt: emailSendRequests.requestedAt,
                reviewedAt: emailSendRequests.reviewedAt,
                sentAt: emailSendRequests.sentAt,
                status: emailSendRequests.status,
                declineReason: emailSendRequests.declineReason,
                requester: users.firstName,
                requesterLastName: users.lastName,
            })
            .from(emailSendRequests)
            .innerJoin(users, eq(emailSendRequests.requesterId, users.id))
            .where(inArray(emailSendRequests.status, statuses))
            .orderBy(emailSendRequests.requestedAt);
        return Response.json({ requests });
    } catch (error) {
        console.error("[GET /api/email/reviews]", error);
        return Response.json({ error: "Unable to load send requests" }, { status: 500 });
    }
};

export const POST: RequestHandler = async ({ locals, request }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (!RequiresPermissions(locals, [Permission.exist])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (
        !body || typeof body.id !== "string" || !UUID_REGEX.test(body.id) ||
        typeof body.action !== "string"
    ) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
    }

    // Requester-owned draft/withdrawal actions
    if (["update_draft", "submit_draft", "withdraw"].includes(body.action)) {
        if (!RequiresPermissions(locals, [Permission.email_request])) {
            return Response.json({ error: "Insufficient permissions" }, { status: 403 });
        }
        try {
            if (body.action === "withdraw") {
                const [updated] = await db.update(emailSendRequests)
                    .set({ status: "declined", declineReason: "Withdrawn by requester" } as Partial<typeof emailSendRequests.$inferInsert>)
                    .where(and(
                        eq(emailSendRequests.id, body.id),
                        eq(emailSendRequests.requesterId, locals.user.id),
                        inArray(emailSendRequests.status, ["draft", "pending"]),
                    ))
                    .returning({ id: emailSendRequests.id });
                if (!updated) return Response.json({ error: "Draft or request cannot be withdrawn" }, { status: 409 });
                return Response.json({ success: true });
            }

            const isSubmitting = body.action === "submit_draft";
            const parsed = parseDraftUpdate(body, !isSubmitting);
            if (!parsed) {
                return Response.json({
                    error: isSubmitting
                        ? "Enter valid recipients, a subject, and a message before submitting for review"
                        : "Enter valid recipient addresses, subject, and message lengths",
                }, { status: 400 });
            }

            const [updated] = await db.update(emailSendRequests)
                .set({
                    to: parsed.to,
                    subject: parsed.subject,
                    body: parsed.text,
                    ...(isSubmitting ? { status: "pending", requestedAt: new Date() } : {}),
                } as Partial<typeof emailSendRequests.$inferInsert>)
                .where(and(
                    eq(emailSendRequests.id, body.id),
                    eq(emailSendRequests.requesterId, locals.user.id),
                    eq(emailSendRequests.status, "draft"),
                ))
                .returning({ id: emailSendRequests.id, status: emailSendRequests.status });
            if (!updated) return Response.json({ error: "Draft not found or already submitted" }, { status: 409 });
            return Response.json({ success: true, status: updated.status });
        } catch (error) {
            console.error("[POST /api/email/reviews requester action]", error);
            return Response.json({ error: "Unable to update draft" }, { status: 500 });
        }
    }

    // Reviewer actions
    if (!RequiresPermissions(locals, [Permission.email_send])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }
    if (!["send", "retry", "confirm_sent", "decline"].includes(body.action)) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
    }

    if (body.action === "decline") {
        const declineReason = typeof body.declineReason === "string"
            ? body.declineReason.trim().slice(0, 500) || null
            : null;
        try {
            const updated = await db.update(emailSendRequests)
                .set({
                    status: "declined",
                    reviewedAt: new Date(),
                    reviewedBy: locals.user.id,
                    declineReason,
                } as Partial<typeof emailSendRequests.$inferInsert>)
                .where(and(
                    eq(emailSendRequests.id, body.id),
                    inArray(emailSendRequests.status, ["pending", "uncertain"]),
                ))
                .returning({ id: emailSendRequests.id });
            if (!updated.length) return Response.json({ error: "Request is no longer pending" }, { status: 409 });
            return Response.json({ success: true });
        } catch (error) {
            console.error("[POST /api/email/reviews decline]", error);
            return Response.json({ error: "Unable to decline the request" }, { status: 500 });
        }
    }

    if (body.action === "confirm_sent") {
        try {
            const updated = await db.update(emailSendRequests)
                .set({
                    status: "sent",
                    sentAt: new Date(),
                    reviewedAt: new Date(),
                    reviewedBy: locals.user.id,
                } as Partial<typeof emailSendRequests.$inferInsert>)
                .where(and(eq(emailSendRequests.id, body.id), eq(emailSendRequests.status, "uncertain")))
                .returning({ id: emailSendRequests.id });
            if (!updated.length) return Response.json({ error: "Request is no longer awaiting review" }, { status: 409 });
            return Response.json({ success: true });
        } catch (error) {
            console.error("[POST /api/email/reviews confirm_sent]", error);
            return Response.json({ error: "Unable to update the request" }, { status: 500 });
        }
    }

    try {
        const expectedStatus = body.action === "retry" ? "uncertain" : "pending";
        const [claimed] = await db.update(emailSendRequests)
            .set({
                status: "sending",
                reviewedAt: new Date(),
                reviewedBy: locals.user.id,
            } as Partial<typeof emailSendRequests.$inferInsert>)
            .where(and(eq(emailSendRequests.id, body.id), eq(emailSendRequests.status, expectedStatus)))
            .returning({
                id: emailSendRequests.id,
                to: emailSendRequests.to,
                subject: emailSendRequests.subject,
                body: emailSendRequests.body,
            });
        if (!claimed) return Response.json({ error: "Request is no longer pending" }, { status: 409 });

        try {
            await sendMail(claimed.to, claimed.subject, claimed.body);
        } catch (sendErr) {
            console.error("[POST /api/email/reviews sendMail]", sendErr);
            await db.update(emailSendRequests)
                .set({ status: "uncertain" } as Partial<typeof emailSendRequests.$inferInsert>)
                .where(eq(emailSendRequests.id, claimed.id));
            return Response.json({
                error: "Delivery could not be confirmed. Check the Sent mailbox before retrying.",
            }, { status: 503 });
        }

        await db.update(emailSendRequests)
            .set({ status: "sent", sentAt: new Date() } as Partial<typeof emailSendRequests.$inferInsert>)
            .where(and(eq(emailSendRequests.id, claimed.id), eq(emailSendRequests.status, "sending")));
        console.info(`[email audit] user=${locals.user.id} action=approve_send requestId=${claimed.id} to="${claimed.to}"`);
        return Response.json({ success: true });
    } catch (error) {
        console.error("[POST /api/email/reviews]", error);
        return Response.json({ error: "Unable to process the send request" }, { status: 500 });
    }
};
