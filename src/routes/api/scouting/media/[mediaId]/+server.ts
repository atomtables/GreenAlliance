import type { RequestHandler } from "./$types";
import { and, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { scoutingMedia } from "$lib/server/db/schema";
import { resolveSafePath, uploadRoot } from "$lib/server/upload";
import { canModerateScouting, requireScoutingPermission, scoutingId } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";
import fs from "node:fs/promises";

export const GET: RequestHandler = async ({ locals, params, url }) => {
    const denied = requireScoutingPermission(locals.user, [
        Permission.scouting, Permission.scouting_perform, Permission.scouting_manage,
    ]);
    if (denied) return denied;
    if (!scoutingId(params.mediaId)) return Response.json({ error: "Invalid media id" }, { status: 400 });
    const includeDeleted = url.searchParams.get("includeDeleted") === "true" && canModerateScouting(locals.user);
    const [media] = await db.select().from(scoutingMedia)
        .where(eq(scoutingMedia.id, params.mediaId));
    if (!media || (media.deleted && !includeDeleted)) return Response.json({ error: "Image not found" }, { status: 404 });
    try {
        const image = await fs.readFile(resolveSafePath(uploadRoot, media.filePath));
        return new Response(image, {
            headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" },
        });
    } catch (error) {
        console.error("Unable to read scouting image", error);
        return Response.json({ error: "Unable to read scouting image" }, { status: 500 });
    }
};

export const DELETE: RequestHandler = async ({ locals, params }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_moderate]);
    if (denied) return denied;
    if (!scoutingId(params.mediaId)) return Response.json({ error: "Invalid media id" }, { status: 400 });
    const [media] = await db.update(scoutingMedia).set({ deleted: true } as Partial<typeof scoutingMedia.$inferInsert>)
        .where(and(eq(scoutingMedia.id, params.mediaId), eq(scoutingMedia.deleted, false)))
        .returning({ id: scoutingMedia.id });
    if (!media) return Response.json({ error: "Image not found" }, { status: 404 });
    return Response.json({ success: true });
};
