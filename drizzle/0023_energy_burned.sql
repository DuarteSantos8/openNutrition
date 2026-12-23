CREATE TABLE "energy_burned" (
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"active_kcal" real,
	"basal_kcal" real,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "energy_burned_user_id_date_pk" PRIMARY KEY("user_id","date")
);
--> statement-breakpoint
ALTER TABLE "energy_burned" ADD CONSTRAINT "energy_burned_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;