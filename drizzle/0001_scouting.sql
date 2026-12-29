CREATE TABLE "scouting_forms" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" varchar(36) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scouting_media" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"author_id" varchar(36) NOT NULL,
	"file_path" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scouting_notes" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"event_key" text NOT NULL,
	"match_key" text NOT NULL,
	"team_number" text NOT NULL,
	"author_id" varchar(36) NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scouting_plans" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"event_key" text NOT NULL,
	"match_key" text NOT NULL,
	"author_id" varchar(36) NOT NULL,
	"field_image" text DEFAULT '/scouting/example-field.svg' NOT NULL,
	"robots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"obstacles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"annotations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scouting_submissions" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"form_id" varchar(36) NOT NULL,
	"event_key" text NOT NULL,
	"team_number" text NOT NULL,
	"author_id" varchar(36) NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scouting_summaries" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"event_key" text NOT NULL,
	"team_number" text NOT NULL,
	"quality" text NOT NULL,
	"status" text NOT NULL,
	"reasoning" text NOT NULL,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scouting_forms" ADD CONSTRAINT "scouting_forms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_media" ADD CONSTRAINT "scouting_media_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_notes" ADD CONSTRAINT "scouting_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_plans" ADD CONSTRAINT "scouting_plans_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_submissions" ADD CONSTRAINT "scouting_submissions_form_id_scouting_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."scouting_forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_submissions" ADD CONSTRAINT "scouting_submissions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scouting_forms_deleted_idx" ON "scouting_forms" USING btree ("deleted");--> statement-breakpoint
CREATE INDEX "scouting_media_author_idx" ON "scouting_media" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "scouting_notes_event_match_idx" ON "scouting_notes" USING btree ("event_key","match_key");--> statement-breakpoint
CREATE INDEX "scouting_notes_event_team_idx" ON "scouting_notes" USING btree ("event_key","team_number");--> statement-breakpoint
CREATE INDEX "scouting_notes_author_idx" ON "scouting_notes" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "scouting_plans_event_match_idx" ON "scouting_plans" USING btree ("event_key","match_key");--> statement-breakpoint
CREATE INDEX "scouting_plans_author_idx" ON "scouting_plans" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "scouting_submissions_event_team_idx" ON "scouting_submissions" USING btree ("event_key","team_number");--> statement-breakpoint
CREATE INDEX "scouting_submissions_author_idx" ON "scouting_submissions" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "scouting_summaries_event_team_idx" ON "scouting_summaries" USING btree ("event_key","team_number");