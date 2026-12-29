import type { RequestHandler } from "@sveltejs/kit";
import { Permission } from "$lib/types/types";
import { fetchTba, requireScoutingPermission, tbaError } from "$lib/server/scouting";

export const GET: RequestHandler = async ({ locals, url }) => {
    const denied = requireScoutingPermission(locals.user, [
        Permission.scouting, Permission.scouting_perform, Permission.scouting_manage,
    ]);
    if (denied) return denied;

    const year = Number(url.searchParams.get("year") ?? new Date().getFullYear());
    if (!Number.isInteger(year) || year < 1992 || year > new Date().getFullYear() + 1) {
        return Response.json({ error: "Invalid event year" }, { status: 400 });
    }

    try {
        const events = await fetchTba<Array<{ key: string; name: string; start_date: string; city?: string; state_prov?: string; country?: string }>>(`/events/${year}/simple`);
        return Response.json(events);
    } catch (error) {
        return tbaError(error);
    }
};
