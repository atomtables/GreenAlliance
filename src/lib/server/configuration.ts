import { eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { teamConfiguration } from "$lib/server/db/schema";
import {
    normalizeTeamConfiguration,
    type TeamConfiguration,
} from "$lib/configuration";

export * from "$lib/configuration";

export async function getTeamConfiguration(): Promise<TeamConfiguration> {
    const [row] = await db.select().from(teamConfiguration).where(eq(teamConfiguration.id, "team")).limit(1);
    return normalizeTeamConfiguration(row?.configuration);
}

export async function saveTeamConfiguration(configuration: TeamConfiguration): Promise<void> {
    await db.insert(teamConfiguration)
        .values({ id: "team", configuration } as typeof teamConfiguration.$inferSelect)
        .onConflictDoUpdate({
            target: teamConfiguration.id,
            set: { configuration } as typeof teamConfiguration.$inferSelect,
        });
}
