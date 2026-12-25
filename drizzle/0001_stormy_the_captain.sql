CREATE TABLE "announcement_channels" (
	"id" varchar(21) PRIMARY KEY NOT NULL,
	"chat_id" varchar(21) NOT NULL,
	"name" text NOT NULL,
	"created_by" varchar(36) NOT NULL,
	"user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subteams" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "announcement_metadata" (
	"message_id" varchar(21) PRIMARY KEY NOT NULL,
	"channel_id" varchar(21) NOT NULL,
	"comments_enabled" boolean DEFAULT true NOT NULL,
	"last_edited_by" varchar(36)
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "reply_to_message_id" varchar(21);--> statement-breakpoint
ALTER TABLE "announcement_channels" ADD CONSTRAINT "announcement_channels_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_channels" ADD CONSTRAINT "announcement_channels_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_metadata" ADD CONSTRAINT "announcement_metadata_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_metadata" ADD CONSTRAINT "announcement_metadata_channel_id_announcement_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."announcement_channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_metadata" ADD CONSTRAINT "announcement_metadata_last_edited_by_users_id_fk" FOREIGN KEY ("last_edited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcement_channels_chat_idx" ON "announcement_channels" USING btree ("chat_id");--> statement-breakpoint
CREATE INDEX "announcement_channels_creator_idx" ON "announcement_channels" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "announcement_metadata_channel_idx" ON "announcement_metadata" USING btree ("channel_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_to_message_id_messages_id_fk" FOREIGN KEY ("reply_to_message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_index_reply_to" ON "messages" USING btree ("reply_to_message_id");