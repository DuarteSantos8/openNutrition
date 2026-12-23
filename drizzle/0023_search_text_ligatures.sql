-- Search keys now write "œ" as "oe" and "æ" as "ae" (src/modules/foods/text.ts). Before, both were dropped as
-- punctuation ("bœuf" -> "b uf"), so a search for "oeuf" or "boeuf" missed every name written with the ligature.
-- The rows with one of them get their key again, in front of the old one, which keeps its synonyms.
-- Idempotent, like 0021: an old key that already holds the new one stays. No other row changes.
WITH "food_candidates" AS (
  SELECT "id",
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize(replace(replace(replace(replace(concat_ws(' ', "name", "brand", (SELECT string_agg(v, ' ') FROM jsonb_each_text("names") AS t(k, v) WHERE v <> "name")), 'œ', 'oe'), 'Œ', 'oe'), 'æ', 'ae'), 'Æ', 'ae'), NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "new_key",
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize("search_text", NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "old_key"
  FROM "foods"
  WHERE concat_ws(' ', "name", "brand", "names"::text) ~ '[œŒæÆ]'
)
UPDATE "foods" AS f
SET "search_text" = left(
  CASE
    WHEN btrim(c."old_key") = '' OR position(' ' || btrim(c."old_key") || ' ' in ' ' || c."new_key" || ' ') > 0 THEN c."new_key"
    WHEN position(' ' || btrim(c."new_key") || ' ' in ' ' || btrim(c."old_key") || ' ') > 0 THEN c."old_key"
    ELSE btrim(c."new_key" || ' ' || c."old_key")
  END, 2000)
FROM "food_candidates" AS c
WHERE f."id" = c."id";
--> statement-breakpoint
WITH "supplement_candidates" AS (
  SELECT "id",
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize(replace(replace(replace(replace(concat_ws(' ', "name", "brand"), 'œ', 'oe'), 'Œ', 'oe'), 'æ', 'ae'), 'Æ', 'ae'), NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "new_key",
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize("search_text", NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "old_key"
  FROM "supplements"
  WHERE concat_ws(' ', "name", "brand") ~ '[œŒæÆ]'
)
UPDATE "supplements" AS s
SET "search_text" = left(
  CASE
    WHEN btrim(c."old_key") = '' OR position(' ' || btrim(c."old_key") || ' ' in ' ' || c."new_key" || ' ') > 0 THEN c."new_key"
    WHEN position(' ' || btrim(c."new_key") || ' ' in ' ' || btrim(c."old_key") || ' ') > 0 THEN c."old_key"
    ELSE btrim(c."new_key" || ' ' || c."old_key")
  END, 2000)
FROM "supplement_candidates" AS c
WHERE s."id" = c."id";
