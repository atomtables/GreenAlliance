import type { RequestHandler } from "./$types";
import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { listMail, sendMail, type MailFolder } from "$lib/server/email";
import { db } from "$lib/server/db";
import { emailSendRequests } from "$lib/server/db/schema";
import { Permission } from "$lib/types/types";

const isMailFolder = (value: string | null): value is MailFolder =>
    value === "inbox" || value === "sent";

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

const parseMessage = (body: unknown, allowEmpty = false) => {
    if (!body || typeof body !== "object") return null;
    const raw = body as Record<string, unknown>;
    const toRaw = typeof raw.to === "string" ? raw.to.trim() : "";
    const recipients = toRaw ? toRaw.split(",").map((address) => address.trim()).filter(Boolean) : [];
    const subject = typeof raw.subject === "string" ? raw.subject.trim() : "";
    const text = typeof raw.body === "string" ? raw.body : "";
    const validAddress = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

    if (CONTROL_CHARS.test(toRaw) || CONTROL_CHARS.test(subject)) return null;
    if (toRaw.length > 2000 || recipients.length > 20 || subject.length > 255 || text.length > 50_000) {
        return null;
    }
    if (recipients.some((address) => address.length > 254 || !validAddress.test(address))) {
        return null;
    }
    if (!allowEmpty && (recipients.length === 0 || !subject || !text.trim())) {
        return null;
    }
    return { to: recipients.join(", "), subject, text };
};

export const GET: RequestHandler = async ({ locals, url }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (
        !RequiresPermissions(locals, [Permission.exist]) ||
        (!RequiresPermissions(locals, [Permission.email]) &&
            !RequiresPermissions(locals, [Permission.email_delete]))
    ) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const folder = url.searchParams.get("folder");
    if (!isMailFolder(folder)) return Response.json({ error: "Invalid mailbox" }, { status: 400 });

    try {
        return Response.json({ emails: await listMail(folder) });
    } catch (error) {
        console.error("[GET /api/email]", error);
        return Response.json({ error: "Unable to connect to the mailbox" }, { status: 503 });
    }
};

export const POST: RequestHandler = async ({ locals, request }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (!RequiresPermissions(locals, [Permission.exist])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    const action = body && typeof body === "object" ? (body as Record<string, unknown>).action : null;

    if (action === "draft" || action === "request") {
        if (!RequiresPermissions(locals, [Permission.email_request])) {
            return Response.json({ error: "Insufficient permissions" }, { status: 403 });
        }
        const message = parseMessage(body, action === "draft");
        if (!message) {
            return Response.json({
                error: action === "draft"
                    ? "Enter valid recipient addresses, subject, and message lengths"
                    : "Enter valid recipients, a subject, and a message",
            }, { status: 400 });
        }
        try {
            const [created] = await db
                .insert(emailSendRequests)
                .values({
                    to: message.to,
                    subject: message.subject,
                    body: message.text,
                    requesterId: locals.user.id,
                    status: action === "draft" ? "draft" : "pending",
                } as typeof emailSendRequests.$inferInsert)
                .returning({ id: emailSendRequests.id, status: emailSendRequests.status });
            return Response.json({ success: true, id: created.id, status: created.status }, { status: 201 });
        } catch (error) {
            console.error("[POST /api/email draft/request]", error);
            return Response.json({ error: "Unable to save the email" }, { status: 500 });
        }
    }

    if (action === "send") {
        if (!RequiresPermissions(locals, [Permission.email_send])) {
            return Response.json({ error: "Insufficient permissions" }, { status: 403 });
        }
        const message = parseMessage(body, false);
        if (!message) {
            return Response.json({ error: "Enter valid recipients, a subject, and a message" }, { status: 400 });
        }
        try {
            await sendMail(message.to, message.subject, message.text);
            console.info(`[email audit] user=${locals.user.id} action=send to="${message.to}" subject="${message.subject}"`);
            return Response.json({ success: true });
        } catch (error) {
            console.error("[POST /api/email send]", error);
            return Response.json({ error: "Unable to send the email" }, { status: 503 });
        }
    }

    return Response.json({ error: "Invalid action" }, { status: 400 });
};
