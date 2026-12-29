import { index, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";

export const emailSendRequests = pgTable("email_send_requests", {
    id: uuid("id").defaultRandom().primaryKey(),
    to: text("to").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    requesterId: varchar("requester_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    requestedAt: timestamp("requested_at", { mode: "date" }).defaultNow().notNull(),
    reviewedAt: timestamp("reviewed_at", { mode: "date" }),
    reviewedBy: varchar("reviewed_by", { length: 36 }).references(() => users.id, { onDelete: "set null" }),
    sentAt: timestamp("sent_at", { mode: "date" }),
    declineReason: text("decline_reason"),
}, (table) => [
    index("email_send_requests_status_requested_idx").on(table.status, table.requestedAt),
    index("email_send_requests_requester_idx").on(table.requesterId),
]);
