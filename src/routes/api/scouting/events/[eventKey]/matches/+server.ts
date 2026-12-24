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
        const matches = await fetchTba<Array<{
            key: string; comp_level: string; set_number: number; match_number: number;
            alliances: { red: { team_keys: string[]; score: number }; blue: { team_keys: string[]; score: number } };
            winning_alliance: string; time?: number; actual_time?: number | null;
            score_breakdown?: Record<string, unknown> | null;
        }>>(`/event/${encodeURIComponent(params.eventKey)}/matches`);
        return Response.json(matches);
    } catch (error) {
        return tbaError(error);
    }
};
