import { error } from "@sveltejs/kit";

export const load = async ({ parent }: any) => {
    const data = await parent();
    if (!data.canModerate) error(403, "Scouting moderation permission required");
    return {};
};
