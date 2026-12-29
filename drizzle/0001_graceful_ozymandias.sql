CREATE TABLE "team_configuration" (
	"id" text PRIMARY KEY NOT NULL,
	"configuration" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "permissions_override" boolean DEFAULT false NOT NULL;