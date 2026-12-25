import { db } from '$lib/server/db';
import * as schema from "$lib/server/db/schema.js" 

export const load = async ({ locals }) => {
    return {
        user: locals?.user,
        session: locals?.session,
        configuration: locals.configuration,
        subteams: await db.select().from(schema.subteams),
    };
}
