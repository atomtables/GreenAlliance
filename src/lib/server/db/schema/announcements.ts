// this stores announcements, since these are made
// by trusted users these can be stored with less security lmao

import { pgTable, text, timestamp, varchar, boolean, index, integer } from 'drizzle-orm/pg-core';
import { users } from './users';
import { json } from './common';
import { Snowflake } from '$lib/functions/Snowflake';
import { chats, messages } from './messages';

export const announcements = pgTable('announcements', {
    id: varchar('id', { length: 21 }).primaryKey().$default(() => Snowflake()),
    author: varchar('author', { length: 36 }).notNull().references(() => users.id),
    content: text('content').notNull(),
    directedToSubteams: json<string[]>('directed_to_subteams').notNull().default([]),
    directedToRoles: json<string[]>('directed_to_roles').notNull().default([]),
    attachments: json<string[]>('attachments').notNull().default([]),
    edited: boolean('edited').notNull().default(false),
    deleted: boolean('deleted').notNull().default(false),
}, (table) => [
    // index by author for easy retrieval of user announcements
    index('announcement_index_author').on(table.author),
]);

export const announcementChannels = pgTable('announcement_channels', {
    id: varchar('id', { length: 21 }).primaryKey().$default(() => Snowflake()),
    chatId: varchar('chat_id', { length: 21 }).notNull().references(() => chats.id),
    name: text('name').notNull(),
    createdBy: varchar('created_by', { length: 36 }).notNull().references(() => users.id),
    userIds: json<string[]>('user_ids').notNull().default([]),
    subteams: json<string[]>('subteams').notNull().default([]),
    roles: json<number[]>('roles').notNull().default([]),
    deleted: boolean('deleted').notNull().default(false),
    createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => [
    index('announcement_channels_chat_idx').on(table.chatId),
    index('announcement_channels_creator_idx').on(table.createdBy),
]);

export const announcementMetadata = pgTable('announcement_metadata', {
    messageId: varchar('message_id', { length: 21 }).primaryKey().references(() => messages.id),
    channelId: varchar('channel_id', { length: 21 }).notNull().references(() => announcementChannels.id),
    commentsEnabled: boolean('comments_enabled').notNull().default(true),
    lastEditedBy: varchar('last_edited_by', { length: 36 }).references(() => users.id),
}, (table) => [
    index('announcement_metadata_channel_idx').on(table.channelId),
]);