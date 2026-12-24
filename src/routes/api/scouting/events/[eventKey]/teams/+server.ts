import type { RequestHandler } from "@sveltejs/kit";
import { Permission } from "$lib/types/types";
import { fetchTba, requireScoutingPermission, tbaError, validEventKey } from "$lib/server/scouting";

export const GET: RequestHandler = async ({ locals, params }) => {
    const denied = requireScoutingPermission(locals.user, [
        Permission.scouting, Permission.scouting_perform, Permission.scouting_manage,
    ]);
    if (denied) return denied;
    if (!validEventKey(params.eventKey)) return Response.json({ error: "Invalid event key" }, { status: 400 });

    try {
        const teams = await fetchTba<Array<{ key: string; team_number: number; nickname: string }>>(
            `/event/${encodeURIComponent(params.eventKey)}/teams/simple`,
        );
        return Response.json(teams);
    } catch (error) {
        return tbaError(error);
    }
};
