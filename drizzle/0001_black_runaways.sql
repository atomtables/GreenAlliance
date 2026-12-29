CREATE TABLE "email_send_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"to" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"requester_id" varchar(36) NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"requested_at" timestamp DEFAULT now() NOT NULL,
	"reviewed_at" timestamp,
	"reviewed_by" varchar(36),
	"sent_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "email_send_requests" ADD CONSTRAINT "email_send_requests_requester_id_users_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_send_requests" ADD CONSTRAINT "email_send_requests_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_send_requests_status_requested_idx" ON "email_send_requests" USING btree ("status","requested_at");--> statement-breakpoint
CREATE INDEX "email_send_requests_requester_idx" ON "email_send_requests" USING btree ("requester_id");