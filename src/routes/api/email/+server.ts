import type { RequestHandler } from "@sveltejs/kit";
import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { listMail, sendMail, type MailFolder } from "$lib/server/email";
import { db } from "$lib/server/db";
import { emailSendRequests } from "$lib/server/db/schema";
import { Permission } from "$lib/types/types";

const isMailFolder = (value: string | null): value is MailFolder =>
    value === "inbox" || value === "sent";

const parseMessage = (body: any) => {
    if (!body || typeof body !== "object") return null;
    const to = typeof body.to === "string" ? body.to.trim() : "";
    const recipients = to.split(",").map((address) => address.trim());
    const subject = typeof body.subject === "string" ? body.subject.trim() : "";
    const text = typeof body.body === "string" ? body.body : "";
    const validAddress = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
    if (
        !to || to.length > 2000 || recipients.length > 20 ||
        recipients.some((address) => address.length > 254 || !validAddress.test(address)) ||
        !subject || subject.length > 255 || /[\r\n]/.test(subject) ||
        !text.trim() || text.length > 50_000
    ) return null;
    return { to, subject, text };
};

export const GET: RequestHandler = async ({ locals, url }) => {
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
    } catch {
        return Response.json({ error: "Unable to connect to the mailbox" }, { status: 503 });
    }
};

export const POST: RequestHandler = async ({ locals, request }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });

    const body = await request.json().catch(() => null);
    const message = parseMessage(body);
    if (!message) return Response.json({ error: "Enter valid recipients, a subject, and a message" }, { status: 400 });

    if (body.action === "request") {
        if (!RequiresPermissions(locals, [Permission.exist, Permission.email_request])) {
            return Response.json({ error: "Insufficient permissions" }, { status: 403 });
        }
        try {
            const [created] = await db
                .insert(emailSendRequests)
                .values({
                    to: message.to,
                    subject: message.subject,
                    body: message.text,
                    requesterId: locals.user.id,
                })
                .returning({ id: emailSendRequests.id });
            return Response.json({ success: true, id: created.id }, { status: 201 });
        } catch {
            return Response.json({ error: "Unable to save the send request" }, { status: 500 });
        }
    }

    if (body.action === "send") {
        if (!RequiresPermissions(locals, [Permission.exist, Permission.email_send])) {
            return Response.json({ error: "Insufficient permissions" }, { status: 403 });
        }
        try {
            await sendMail(message.to, message.subject, message.text);
            return Response.json({ success: true });
        } catch {
            return Response.json({ error: "Unable to send the email" }, { status: 503 });
        }
    }

    return Response.json({ error: "Invalid action" }, { status: 400 });
};
