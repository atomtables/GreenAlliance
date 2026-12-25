import { sql } from "drizzle-orm";
import { jsonb, pgTable, text } from "drizzle-orm/pg-core";
import type { TeamConfiguration } from "$lib/configuration";

export const teamConfiguration = pgTable("team_configuration", {
    id: text("id").primaryKey(),
    configuration: jsonb("configuration").$type<TeamConfiguration>().notNull().default(sql`'{}'::jsonb`),
});
