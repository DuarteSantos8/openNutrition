ALTER TABLE "supplement_ingredients" ADD COLUMN "names" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "supplement_ingredients" ADD COLUMN "form_names" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "supplements" ADD COLUMN "names" jsonb DEFAULT '{}'::jsonb NOT NULL;