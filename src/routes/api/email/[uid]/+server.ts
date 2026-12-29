import type { RequestHandler } from "./$types";
import { RequiresPermissions } from "$lib/functions/requirePermissions";
import { deleteMail, EmailTooLargeError, readMail, type MailFolder } from "$lib/server/email";
import { Permission } from "$lib/types/types";

const getFolder = (value: string | null): MailFolder | null =>
    value === "inbox" || value === "sent" ? value : null;

const getUid = (value: string): number | null => {
    if (!/^[1-9]\d*$/.test(value)) return null;
    const uid = Number(value);
    return Number.isSafeInteger(uid) && uid > 0 && uid <= 0xffffffff ? uid : null;
};

export const GET: RequestHandler = async ({ locals, params, url }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (!RequiresPermissions(locals, [Permission.exist, Permission.email])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const uid = getUid(params.uid);
    const folder = getFolder(url.searchParams.get("folder"));
    if (!uid || !folder) return Response.json({ error: "Invalid email" }, { status: 400 });

    try {
        const email = await readMail(folder, uid);
        if (!email) return Response.json({ error: "Email not found" }, { status: 404 });
        return Response.json({ email });
    } catch (error) {
        if (error instanceof EmailTooLargeError) {
            return Response.json({ error: error.message }, { status: 413 });
        }
        console.error("[GET /api/email/[uid]]", error);
        return Response.json({ error: "Unable to load the email" }, { status: 503 });
    }
};

export const DELETE: RequestHandler = async ({ locals, params, url }) => {
    if (!locals.user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (!RequiresPermissions(locals, [Permission.exist, Permission.email_delete])) {
        return Response.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const uid = getUid(params.uid);
    const folder = getFolder(url.searchParams.get("folder"));
    if (!uid || !folder) return Response.json({ error: "Invalid email" }, { status: 400 });

    try {
        const deleted = await deleteMail(folder, uid);
        if (!deleted) return Response.json({ error: "Email not found" }, { status: 404 });
        console.info(`[email audit] user=${locals.user.id} action=delete folder=${folder} uid=${uid}`);
        return Response.json({ success: true });
    } catch (error) {
        console.error("[DELETE /api/email/[uid]]", error);
        return Response.json({ error: "Unable to delete the email" }, { status: 503 });
    }
};
