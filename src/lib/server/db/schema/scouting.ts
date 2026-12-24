import { index, jsonb, pgTable, text, timestamp, varchar, boolean } from "drizzle-orm/pg-core";
import { users } from "./users";

export type ScoutingQuestion = {
    id: string;
    label: string;
    type: "short" | "long" | "choice" | "dropdown" | "image";
    options?: string[];
    required?: boolean;
};

export const scoutingForms = pgTable("scouting_forms", {
    id: varchar("id", { length: 36 }).primaryKey(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    questions: jsonb("questions").$type<ScoutingQuestion[]>().notNull().default([]),
    createdBy: varchar("created_by", { length: 36 }).notNull().references(() => users.id),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).defaultNow().notNull(),
    deleted: boolean("deleted").notNull().default(false),
}, (table) => [
    index("scouting_forms_deleted_idx").on(table.deleted),
]);

export const scoutingSubmissions = pgTable("scouting_submissions", {
    id: varchar("id", { length: 36 }).primaryKey(),
    formId: varchar("form_id", { length: 36 }).notNull().references(() => scoutingForms.id),
    eventKey: text("event_key").notNull(),
    teamNumber: text("team_number").notNull(),
    authorId: varchar("author_id", { length: 36 }).notNull().references(() => users.id),
    answers: jsonb("answers").$type<Record<string, string | string[]>>().notNull().default({}),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    deleted: boolean("deleted").notNull().default(false),
}, (table) => [
    index("scouting_submissions_event_team_idx").on(table.eventKey, table.teamNumber),
    index("scouting_submissions_author_idx").on(table.authorId),
]);

export const scoutingNotes = pgTable("scouting_notes", {
    id: varchar("id", { length: 36 }).primaryKey(),
    eventKey: text("event_key").notNull(),
    matchKey: text("match_key").notNull(),
    teamNumber: text("team_number").notNull(),
    authorId: varchar("author_id", { length: 36 }).notNull().references(() => users.id),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    deleted: boolean("deleted").notNull().default(false),
}, (table) => [
    index("scouting_notes_event_match_idx").on(table.eventKey, table.matchKey),
    index("scouting_notes_event_team_idx").on(table.eventKey, table.teamNumber),
    index("scouting_notes_author_idx").on(table.authorId),
]);

export const scoutingPlans = pgTable("scouting_plans", {
    id: varchar("id", { length: 36 }).primaryKey(),
    eventKey: text("event_key").notNull(),
    matchKey: text("match_key").notNull(),
    authorId: varchar("author_id", { length: 36 }).notNull().references(() => users.id),
    fieldImage: text("field_image").notNull().default("/scouting/example-field.svg"),
    robots: jsonb("robots").$type<Array<{ teamNumber: string; x: number; y: number; alliance: "red" | "blue" }>>().notNull().default([]),
    obstacles: jsonb("obstacles").$type<string[]>().notNull().default([]),
    annotations: jsonb("annotations").$type<Array<{ tool: "pen" | "laser" | "highlighter"; color: string; points: Array<{ x: number; y: number }> }>>().notNull().default([]),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).defaultNow().notNull(),
    deleted: boolean("deleted").notNull().default(false),
}, (table) => [
    index("scouting_plans_event_match_idx").on(table.eventKey, table.matchKey),
    index("scouting_plans_author_idx").on(table.authorId),
]);

export const scoutingSummaries = pgTable("scouting_summaries", {
    id: varchar("id", { length: 36 }).primaryKey(),
    eventKey: text("event_key").notNull(),
    teamNumber: text("team_number").notNull(),
    quality: text("quality").notNull(),
    status: text("status").notNull(),
    reasoning: text("reasoning").notNull(),
    citations: jsonb("citations").$type<Array<{ id: string; matchKey: string }>>().notNull().default([]),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    deleted: boolean("deleted").notNull().default(false),
}, (table) => [
    index("scouting_summaries_event_team_idx").on(table.eventKey, table.teamNumber),
]);

export const scoutingMedia = pgTable("scouting_media", {
    id: varchar("id", { length: 36 }).primaryKey(),
    authorId: varchar("author_id", { length: 36 }).notNull().references(() => users.id),
    filePath: text("file_path").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    deleted: boolean("deleted").notNull().default(false),
}, (table) => [
    index("scouting_media_author_idx").on(table.authorId),
]);
