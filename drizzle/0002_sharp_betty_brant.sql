ALTER TABLE "email_send_requests" DROP CONSTRAINT "email_send_requests_reviewed_by_users_id_fk";
--> statement-breakpoint
ALTER TABLE "email_send_requests" ADD COLUMN "decline_reason" text;--> statement-breakpoint
ALTER TABLE "email_send_requests" ADD CONSTRAINT "email_send_requests_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;