import type { RequestHandler } from "@sveltejs/kit";
import { requireScoutingPermission } from "$lib/server/scouting";
import { Permission } from "$lib/types/types";
import { scoutingMedia } from "$lib/server/db/schema";
import { db } from "$lib/server/db";
import { buildRelativePath, resolveSafePath, reencodeToPng, isSupportedImageBuffer, uploadRoot, uploadSubdirs } from "$lib/server/upload";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";

export const POST: RequestHandler = async ({ locals, request }) => {
    const denied = requireScoutingPermission(locals.user, [Permission.scouting_perform]);
    if (denied) return denied;
    const formData = await request.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Image file is required" }, { status: 400 });
    if (file.size < 1 || file.size > 5 * 1024 * 1024) {
        return Response.json({ error: "Images must be smaller than 5 MB" }, { status: 413 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!isSupportedImageBuffer(buffer)) {
        return Response.json({ error: "Only PNG, JPEG, GIF, and WebP images are supported" }, { status: 415 });
    }

    try {
        const id = crypto.randomUUID();
        const relativePath = buildRelativePath(uploadSubdirs.scouting, `${id}.png`);
        const absolutePath = resolveSafePath(uploadRoot, relativePath);
        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.writeFile(absolutePath, await reencodeToPng(buffer), { flag: "wx" });
        await db.insert(scoutingMedia).values({ id, authorId: locals.user!.id, filePath: relativePath });
        return Response.json({ id, url: `/api/scouting/media/${id}` }, { status: 201 });
    } catch (error) {
        console.error(`${request.url}: Error uploading scouting image`, error);
        return Response.json({ error: "Unable to save scouting image" }, { status: 500 });
    }
};
