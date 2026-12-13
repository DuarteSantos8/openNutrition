CREATE TABLE "sync_log" (
	"user_id" uuid NOT NULL,
	"table_name" text NOT NULL,
	"row_key" text NOT NULL,
	"change_xid" bigint NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_log_user_id_table_name_row_key_pk" PRIMARY KEY("user_id","table_name","row_key")
);
--> statement-breakpoint
ALTER TABLE "body_measurements" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "body_weights" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "check_ins" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "favourite_foods" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "nutrition_targets" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "recent_searches" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "saved_meals" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "supplement_intakes" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "user_imports" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "user_servings" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "user_supplements" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "sync_log_user_xid_idx" ON "sync_log" USING btree ("user_id","change_xid");--> statement-breakpoint
-- Change tracking for syncing devices (issue #68), part 1: every user-owned table has updated_at, and
-- sync_log records which of a person's records changed or were deleted, and in which transaction.
-- Triggers do both, so every write path is covered: the API, imports and their undo, the openGym weight
-- sync, account deletion. The sync API (src/modules/sync/service.ts) reads sync_log for incremental pulls.
--
-- updated_at on the new columns starts as created_at. From now on it is stamped by the database on
-- every update that changes something. A sync that applies another device's change sets
-- opennutrition.sync_apply = 'on' for its transaction, so the device's own time is kept, and
-- opennutrition.sync_time to the time of the change on the device, which sync_log.changed_at then records.
UPDATE "body_measurements" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "body_weights" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "check_ins" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "favourite_foods" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "nutrition_targets" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "recent_searches" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "saved_meals" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "supplement_intakes" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "user_imports" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "user_servings" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "user_supplements" SET "updated_at" = "created_at";
--> statement-breakpoint
CREATE FUNCTION "sync_applying"() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('opennutrition.sync_apply', true), '') = 'on'
$$;
--> statement-breakpoint
CREATE FUNCTION "sync_log_write"(uid uuid, tbl text, k text, del boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF uid IS NULL OR k IS NULL THEN RETURN; END IF;
  -- the account itself is being deleted (cascade): nothing is left to sync
  IF del AND NOT EXISTS (SELECT 1 FROM "users" WHERE "id" = uid) THEN RETURN; END IF;
  INSERT INTO "sync_log" ("user_id", "table_name", "row_key", "change_xid", "deleted", "changed_at")
  VALUES (uid, tbl, k, pg_current_xact_id()::text::bigint, del,
          coalesce(nullif(current_setting('opennutrition.sync_time', true), '')::timestamptz, now()))
  ON CONFLICT ("user_id", "table_name", "row_key") DO UPDATE
    SET "change_xid" = EXCLUDED."change_xid", "deleted" = EXCLUDED."deleted", "changed_at" = EXCLUDED."changed_at";
END
$$;
--> statement-breakpoint
-- TG_ARGV: the owner column, the key column
CREATE FUNCTION "sync_log_row"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o jsonb; n jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); END IF;
  -- removed, or moved to another owner or key: the old one is gone
  IF o IS NOT NULL AND (n IS NULL OR (o ->> TG_ARGV[0]) IS DISTINCT FROM (n ->> TG_ARGV[0])
                        OR (o ->> TG_ARGV[1]) IS DISTINCT FROM (n ->> TG_ARGV[1])) THEN
    PERFORM "sync_log_write"((o ->> TG_ARGV[0])::uuid, TG_TABLE_NAME, o ->> TG_ARGV[1], true);
  END IF;
  IF n IS NOT NULL THEN
    PERFORM "sync_log_write"((n ->> TG_ARGV[0])::uuid, TG_TABLE_NAME, n ->> TG_ARGV[1], false);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "sync_touch"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT "sync_applying"() THEN NEW."updated_at" := now(); END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- An ingredient change is a change of its recipe or supplement. TG_ARGV: the parent table, the column
-- pointing at it, the parent's owner column (catalogue supplements have none and are left alone).
CREATE FUNCTION "sync_touch_parent"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[]; uid uuid; pid uuid;
BEGIN
  ids := ARRAY[CASE WHEN TG_OP <> 'INSERT' THEN (to_jsonb(OLD) ->> TG_ARGV[1])::uuid END,
               CASE WHEN TG_OP <> 'DELETE' THEN (to_jsonb(NEW) ->> TG_ARGV[1])::uuid END];
  IF "sync_applying"() THEN
    FOR uid, pid IN EXECUTE format('SELECT %I, "id" FROM %I WHERE "id" = ANY($1) AND %I IS NOT NULL', TG_ARGV[2], TG_ARGV[0], TG_ARGV[2]) USING ids LOOP
      PERFORM "sync_log_write"(uid, TG_ARGV[0], pid::text, false);
    END LOOP;
  ELSE
    -- fires the parent's own triggers, which stamp and log it
    EXECUTE format('UPDATE %I SET "updated_at" = now() WHERE "id" = ANY($1) AND %I IS NOT NULL', TG_ARGV[0], TG_ARGV[2]) USING ids;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "sync_forget_user"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "sync_log" WHERE "user_id" = OLD."id";
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "users_sync_touch" BEFORE UPDATE ON "users" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "users_sync_log_insert" AFTER INSERT ON "users" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('id', 'id');
--> statement-breakpoint
CREATE TRIGGER "users_sync_log_update" AFTER UPDATE ON "users" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('id', 'id');
--> statement-breakpoint
CREATE TRIGGER "users_sync_log_delete" AFTER DELETE ON "users" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('id', 'id');
--> statement-breakpoint
CREATE TRIGGER "nutrition_targets_sync_touch" BEFORE UPDATE ON "nutrition_targets" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "nutrition_targets_sync_log_insert" AFTER INSERT ON "nutrition_targets" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "nutrition_targets_sync_log_update" AFTER UPDATE ON "nutrition_targets" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "nutrition_targets_sync_log_delete" AFTER DELETE ON "nutrition_targets" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "check_ins_sync_touch" BEFORE UPDATE ON "check_ins" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "check_ins_sync_log_insert" AFTER INSERT ON "check_ins" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "check_ins_sync_log_update" AFTER UPDATE ON "check_ins" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "check_ins_sync_log_delete" AFTER DELETE ON "check_ins" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "foods_sync_touch" BEFORE UPDATE ON "foods" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.* AND NEW."source" = 'user') EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "foods_sync_log_insert" AFTER INSERT ON "foods" FOR EACH ROW WHEN (NEW."source" = 'user') EXECUTE FUNCTION "sync_log_row"('created_by', 'id');
--> statement-breakpoint
CREATE TRIGGER "foods_sync_log_update" AFTER UPDATE ON "foods" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.* AND NEW."source" = 'user') EXECUTE FUNCTION "sync_log_row"('created_by', 'id');
--> statement-breakpoint
CREATE TRIGGER "foods_sync_log_delete" AFTER DELETE ON "foods" FOR EACH ROW WHEN (OLD."source" = 'user') EXECUTE FUNCTION "sync_log_row"('created_by', 'id');
--> statement-breakpoint
CREATE TRIGGER "favourite_foods_sync_touch" BEFORE UPDATE ON "favourite_foods" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "favourite_foods_sync_log_insert" AFTER INSERT ON "favourite_foods" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'food_id');
--> statement-breakpoint
CREATE TRIGGER "favourite_foods_sync_log_update" AFTER UPDATE ON "favourite_foods" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'food_id');
--> statement-breakpoint
CREATE TRIGGER "favourite_foods_sync_log_delete" AFTER DELETE ON "favourite_foods" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'food_id');
--> statement-breakpoint
CREATE TRIGGER "user_servings_sync_touch" BEFORE UPDATE ON "user_servings" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "user_servings_sync_log_insert" AFTER INSERT ON "user_servings" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_servings_sync_log_update" AFTER UPDATE ON "user_servings" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_servings_sync_log_delete" AFTER DELETE ON "user_servings" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "recent_searches_sync_touch" BEFORE UPDATE ON "recent_searches" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "recent_searches_sync_log_insert" AFTER INSERT ON "recent_searches" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "recent_searches_sync_log_update" AFTER UPDATE ON "recent_searches" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "recent_searches_sync_log_delete" AFTER DELETE ON "recent_searches" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "recipes_sync_touch" BEFORE UPDATE ON "recipes" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "recipes_sync_log_insert" AFTER INSERT ON "recipes" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "recipes_sync_log_update" AFTER UPDATE ON "recipes" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "recipes_sync_log_delete" AFTER DELETE ON "recipes" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_imports_sync_touch" BEFORE UPDATE ON "user_imports" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "user_imports_sync_log_insert" AFTER INSERT ON "user_imports" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_imports_sync_log_update" AFTER UPDATE ON "user_imports" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_imports_sync_log_delete" AFTER DELETE ON "user_imports" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "diary_entries_sync_touch" BEFORE UPDATE ON "diary_entries" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "diary_entries_sync_log_insert" AFTER INSERT ON "diary_entries" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "diary_entries_sync_log_update" AFTER UPDATE ON "diary_entries" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "diary_entries_sync_log_delete" AFTER DELETE ON "diary_entries" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "saved_meals_sync_touch" BEFORE UPDATE ON "saved_meals" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "saved_meals_sync_log_insert" AFTER INSERT ON "saved_meals" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "saved_meals_sync_log_update" AFTER UPDATE ON "saved_meals" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "saved_meals_sync_log_delete" AFTER DELETE ON "saved_meals" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "supplements_sync_touch" BEFORE UPDATE ON "supplements" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.* AND NEW."owner_id" IS NOT NULL) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "supplements_sync_log_insert" AFTER INSERT ON "supplements" FOR EACH ROW WHEN (NEW."owner_id" IS NOT NULL) EXECUTE FUNCTION "sync_log_row"('owner_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "supplements_sync_log_update" AFTER UPDATE ON "supplements" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.* AND NEW."owner_id" IS NOT NULL) EXECUTE FUNCTION "sync_log_row"('owner_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "supplements_sync_log_delete" AFTER DELETE ON "supplements" FOR EACH ROW WHEN (OLD."owner_id" IS NOT NULL) EXECUTE FUNCTION "sync_log_row"('owner_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_supplements_sync_touch" BEFORE UPDATE ON "user_supplements" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "user_supplements_sync_log_insert" AFTER INSERT ON "user_supplements" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_supplements_sync_log_update" AFTER UPDATE ON "user_supplements" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "user_supplements_sync_log_delete" AFTER DELETE ON "user_supplements" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "supplement_intakes_sync_touch" BEFORE UPDATE ON "supplement_intakes" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "supplement_intakes_sync_log_insert" AFTER INSERT ON "supplement_intakes" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "supplement_intakes_sync_log_update" AFTER UPDATE ON "supplement_intakes" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "supplement_intakes_sync_log_delete" AFTER DELETE ON "supplement_intakes" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "body_weights_sync_touch" BEFORE UPDATE ON "body_weights" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "body_weights_sync_log_insert" AFTER INSERT ON "body_weights" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "body_weights_sync_log_update" AFTER UPDATE ON "body_weights" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "body_weights_sync_log_delete" AFTER DELETE ON "body_weights" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "day_notes_sync_touch" BEFORE UPDATE ON "day_notes" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "day_notes_sync_log_insert" AFTER INSERT ON "day_notes" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'date');
--> statement-breakpoint
CREATE TRIGGER "day_notes_sync_log_update" AFTER UPDATE ON "day_notes" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'date');
--> statement-breakpoint
CREATE TRIGGER "day_notes_sync_log_delete" AFTER DELETE ON "day_notes" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'date');
--> statement-breakpoint
CREATE TRIGGER "body_measurements_sync_touch" BEFORE UPDATE ON "body_measurements" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch"();
--> statement-breakpoint
CREATE TRIGGER "body_measurements_sync_log_insert" AFTER INSERT ON "body_measurements" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "body_measurements_sync_log_update" AFTER UPDATE ON "body_measurements" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "body_measurements_sync_log_delete" AFTER DELETE ON "body_measurements" FOR EACH ROW EXECUTE FUNCTION "sync_log_row"('user_id', 'id');
--> statement-breakpoint
CREATE TRIGGER "recipe_ingredients_sync_parent" AFTER INSERT OR DELETE ON "recipe_ingredients" FOR EACH ROW EXECUTE FUNCTION "sync_touch_parent"('recipes', 'recipe_id', 'user_id');
--> statement-breakpoint
CREATE TRIGGER "recipe_ingredients_sync_parent_update" AFTER UPDATE ON "recipe_ingredients" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch_parent"('recipes', 'recipe_id', 'user_id');
--> statement-breakpoint
CREATE TRIGGER "supplement_ingredients_sync_parent" AFTER INSERT OR DELETE ON "supplement_ingredients" FOR EACH ROW EXECUTE FUNCTION "sync_touch_parent"('supplements', 'supplement_id', 'owner_id');
--> statement-breakpoint
CREATE TRIGGER "supplement_ingredients_sync_parent_update" AFTER UPDATE ON "supplement_ingredients" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "sync_touch_parent"('supplements', 'supplement_id', 'owner_id');
--> statement-breakpoint
CREATE TRIGGER "users_sync_forget" AFTER DELETE ON "users" FOR EACH ROW EXECUTE FUNCTION "sync_forget_user"();
