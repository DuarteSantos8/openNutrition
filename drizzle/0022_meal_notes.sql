CREATE TABLE "meal_notes" (
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"meal_slot" text NOT NULL,
	"text" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meal_notes_user_id_date_meal_slot_pk" PRIMARY KEY("user_id","date","meal_slot")
);
--> statement-breakpoint
ALTER TABLE "meal_notes" ADD CONSTRAINT "meal_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;