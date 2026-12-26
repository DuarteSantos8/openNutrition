-- 0022 adds Cyrillic to search_text (#161). searchKey() used to drop every character outside
-- a-z, Han and a few punctuation marks, so a Russian or Ukrainian name («Творог», «Курица»,
-- «Борщ») folded to an empty key and no Cyrillic search could match anything. This rebuilds
-- search_text for the foods and supplements whose name, brand, aliases or old key contain
-- Cyrillic, and keeps any Latin alias that is already there.
--
-- The ranges mirror src/modules/foods/scripts.ts: scriptSqlClass(['han', 'cyrillic']).
-- NFD and the combining-mark strip fold ё to е (and й to и), so «свёкла» and «свекла» get the
-- same key. Ukrainian ї, є, і and ґ stay in the key (ї decomposes to і plus a mark).
--
-- Idempotent: the CASE keeps an old key that already contains the new key, so a second run
-- does not duplicate aliases.
WITH "food_candidates" AS (
  SELECT "id",
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize(concat_ws(' ', "name", "brand", (SELECT string_agg(v, ' ') FROM jsonb_each_text("names") AS t(k, v) WHERE v <> "name")), NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯Ѐ-ӿ]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "new_key",
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize("search_text", NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯Ѐ-ӿ]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "old_key"
  FROM "foods"
  WHERE concat_ws(' ', "name", "brand", "names"::text) ~ '[Ѐ-ӿ]'
     OR "search_text" ~ '[Ѐ-ӿ]'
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
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize(concat_ws(' ', "name", "brand"), NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯Ѐ-ӿ]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "new_key",
    btrim(regexp_replace(regexp_replace(translate(replace(lower(regexp_replace(normalize("search_text", NFD),
      '[̀-ͯ]', '', 'g')), 'ß', 'ss'), 'đĐ', 'dd'),
      '[^a-z0-9%.,+ 々㐀-䶿一-鿿豈-﫿𠀀-𲎯Ѐ-ӿ]+', ' ', 'g'), '[[:space:]]+', ' ', 'g')) AS "old_key"
  FROM "supplements"
  WHERE concat_ws(' ', "name", "brand") ~ '[Ѐ-ӿ]'
     OR "search_text" ~ '[Ѐ-ӿ]'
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
