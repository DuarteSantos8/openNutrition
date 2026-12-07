CREATE TABLE "insulin_doses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"units" real NOT NULL,
	"kind" text NOT NULL,
	"insulin" text,
	"glucose" real,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "insulin_doses" ADD CONSTRAINT "insulin_doses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "insulin_doses_user_date_idx" ON "insulin_doses" USING btree ("user_id","date");