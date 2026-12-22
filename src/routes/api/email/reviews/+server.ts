import type { RequestHandler } from "@sveltejs/kit";
import { and, eq, inArray, lt } from "drizzle-orm";
import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { sendMail } from "$lib/server/email";
import { db } from "$lib/server/db";
import { emailSendRequests, users } from "$lib/server/db/schema";
import { Permission } from "$lib/types/types";

export const GET: RequestHandler = async ({ locals }) => {
    if (!RequiresPermissions(locals, [Permission.exist, Permission.email_send])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    try {
        await db.update(emailSendRequests)
            .set({ status: "uncertain" })
            .where(and(
                eq(emailSendRequests.status, "sending"),
                lt(emailSendRequests.reviewedAt, new Date(Date.now() - 5 * 60 * 1000)),
            ));

        const requests = await db
            .select({
                id: emailSendRequests.id,
                to: emailSendRequests.to,
                subject: emailSendRequests.subject,
                body: emailSendRequests.body,
                requestedAt: emailSendRequests.requestedAt,
                status: emailSendRequests.status,
                requester: users.firstName,
                requesterLastName: users.lastName,
            })
            .from(emailSendRequests)
            .innerJoin(users, eq(emailSendRequests.requesterId, users.id))
            .where(inArray(emailSendRequests.status, ["pending", "uncertain"]))
            .orderBy(emailSendRequests.requestedAt);
        return Response.json({ requests });
    } catch {
        return Response.json({ error: "Unable to load send requests" }, { status: 500 });
    }
};

export const POST: RequestHandler = async ({ locals, request }) => {
    if (!locals.user || !RequiresPermissions(locals, [Permission.exist, Permission.email_send])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (
        !body || typeof body.id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id) ||
        !["send", "retry", "confirm_sent", "decline"].includes(body.action)
    ) return Response.json({ error: "Invalid request" }, { status: 400 });

    if (body.action === "decline") {
        try {
            const updated = await db.update(emailSendRequests)
                .set({ status: "declined", reviewedAt: new Date(), reviewedBy: locals.user.id })
                .where(and(
                    eq(emailSendRequests.id, body.id),
                    inArray(emailSendRequests.status, ["pending", "uncertain"]),
                ))
                .returning({ id: emailSendRequests.id });
            if (!updated.length) return Response.json({ error: "Request is no longer pending" }, { status: 409 });
            return Response.json({ success: true });
        } catch {
            return Response.json({ error: "Unable to decline the request" }, { status: 500 });
        }
    }

    if (body.action === "confirm_sent") {
        try {
            const updated = await db.update(emailSendRequests)
                .set({ status: "sent", sentAt: new Date(), reviewedAt: new Date(), reviewedBy: locals.user.id })
                .where(and(eq(emailSendRequests.id, body.id), eq(emailSendRequests.status, "uncertain")))
                .returning({ id: emailSendRequests.id });
            if (!updated.length) return Response.json({ error: "Request is no longer awaiting review" }, { status: 409 });
            return Response.json({ success: true });
        } catch {
            return Response.json({ error: "Unable to update the request" }, { status: 500 });
        }
    }

    try {
        const expectedStatus = body.action === "retry" ? "uncertain" : "pending";
        const [claimed] = await db.update(emailSendRequests)
            .set({ status: "sending", reviewedAt: new Date(), reviewedBy: locals.user.id })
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
        } catch {
            await db.update(emailSendRequests)
                .set({ status: "uncertain" })
                .where(eq(emailSendRequests.id, claimed.id));
            return Response.json({
                error: "Delivery could not be confirmed. Check the Sent mailbox before retrying.",
            }, { status: 503 });
        }

        await db.update(emailSendRequests)
            .set({ status: "sent", sentAt: new Date() })
            .where(and(eq(emailSendRequests.id, claimed.id), eq(emailSendRequests.status, "sending")));
        return Response.json({ success: true });
    } catch {
        return Response.json({ error: "Unable to process the send request" }, { status: 500 });
    }
};
